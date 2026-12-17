use anyhow::{Context, Result, bail, ensure};
use std::{
    env, fs,
    io::{self, Read, Write},
    net::{Ipv4Addr, SocketAddrV4, TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU16, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tempfile::Builder as TempDirBuilder;
use url::Url;
use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
use zip::ZipArchive;

mod windows;
use windows::Instance;

const PRODUCT: &str = "Video Download Manager";
const PRODUCT_VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_ARCHIVE_BYTES: usize = 1_500_000_000;
const MAX_EXPANDED_BYTES: u64 = 4_000_000_000;
const MAX_ARCHIVE_ENTRIES: usize = 120_000;
const STARTUP_TIMEOUT: Duration = Duration::from_secs(55);
const GRACEFUL_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(18);

#[derive(Debug)]
enum StartupEvent {
    Status(&'static str),
    ServerReady {
        port: u16,
        child: Child,
        job: windows::JobHandle,
    },
    Failed(String),
    ServerExited(Option<i32>),
}

struct Desktop {
    window: tao::window::Window,
    webview: wry::WebView,
    _web_context: wry::WebContext,
    state_root: PathBuf,
    signal_path: PathBuf,
    cancel_startup: Arc<AtomicBool>,
    startup_finished: bool,
    server_started: bool,
    closing: bool,
    job: Option<windows::JobHandle>,
}

fn application_data_directory(override_path: Option<PathBuf>) -> Result<PathBuf> {
    if let Some(path) = override_path {
        return Ok(path);
    }
    let base = dirs::data_local_dir().context("无法定位 Windows 本地应用数据目录")?;
    Ok(base.join("VideoDownloadManager"))
}

fn normalize_data_directory(path: &Path) -> Result<PathBuf> {
    fs::create_dir_all(path).with_context(|| format!("无法创建数据目录：{}", path.display()))?;
    let canonical =
        fs::canonicalize(path).with_context(|| format!("无法解析数据目录：{}", path.display()))?;
    ensure!(
        canonical.parent().is_some(),
        "不能将 Windows 磁盘根目录用作应用数据目录"
    );
    Ok(canonical)
}

fn distribution_directory(state_root: &Path) -> PathBuf {
    state_root
        .join("app")
        .join(format!("distribution-{PRODUCT_VERSION}"))
}

fn is_ready_distribution(root: &Path) -> bool {
    [
        "package.json",
        ".env.example",
        "server/dist/index.js",
        "web/dist/index.html",
        "runtime/node.exe",
    ]
    .iter()
    .all(|relative| root.join(relative).is_file())
}

fn safe_archive_path(name: &str) -> Result<Option<PathBuf>> {
    ensure!(!name.is_empty(), "客户端压缩包中包含空文件路径");
    ensure!(
        !name.starts_with('/')
            && !name.contains('\\')
            && !name.contains(':')
            && !name.contains('\0'),
        "客户端压缩包中包含不安全的文件路径"
    );
    let is_directory = name.ends_with('/');
    let relative = name.trim_end_matches('/');
    let mut output = PathBuf::new();
    for component in relative.split('/') {
        ensure!(
            !component.is_empty() && component != "." && component != "..",
            "客户端压缩包中包含目录穿越路径"
        );
        output.push(component);
    }
    ensure!(
        !output.as_os_str().is_empty(),
        "客户端压缩包中包含无效的根目录路径"
    );
    if is_directory {
        ensure!(!name.contains("//"), "客户端压缩包中包含无效的目录路径");
        Ok(None)
    } else {
        Ok(Some(output))
    }
}

fn deploy_distribution(state_root: &Path, cancelled: &AtomicBool) -> Result<PathBuf> {
    let final_root = distribution_directory(state_root);
    if is_ready_distribution(&final_root) {
        return Ok(final_root);
    }
    ensure!(
        !final_root.exists(),
        "发现不完整的客户端文件：{}。请备份后移除此目录，再重新启动。",
        final_root.display()
    );

    let archive = windows::archive()?;
    ensure!(
        archive.len() <= MAX_ARCHIVE_BYTES,
        "客户端内置资源超出安全大小限制"
    );
    let install_parent = final_root.parent().context("无法解析客户端安装目录")?;
    fs::create_dir_all(install_parent).context("无法创建客户端安装目录")?;
    let staging = TempDirBuilder::new()
        .prefix(".vdm-install-")
        .tempdir_in(install_parent)
        .context("无法创建安全的客户端临时安装目录")?;
    let mut package =
        ZipArchive::new(io::Cursor::new(archive)).context("客户端内置文件校验失败")?;
    ensure!(
        !package.is_empty() && package.len() <= MAX_ARCHIVE_ENTRIES,
        "客户端文件清单无效"
    );
    let mut expanded_bytes = 0u64;

    for index in 0..package.len() {
        if cancelled.load(Ordering::Acquire) {
            bail!("客户端启动已取消");
        }
        let mut entry = package.by_index(index).context("无法读取客户端文件清单")?;
        let raw_name = entry.name().to_owned();
        let Some(relative) = safe_archive_path(&raw_name)? else {
            continue;
        };
        if entry
            .unix_mode()
            .is_some_and(|mode| mode & 0o170000 == 0o120000)
        {
            bail!("客户端文件清单中包含不安全的符号链接");
        }
        expanded_bytes = expanded_bytes
            .checked_add(entry.size())
            .context("客户端文件清单大小溢出")?;
        ensure!(
            expanded_bytes <= MAX_EXPANDED_BYTES,
            "客户端展开文件超出安全大小限制"
        );
        let destination = staging.path().join(&relative);
        ensure!(
            destination.starts_with(staging.path()),
            "客户端文件路径超出了安全的临时安装目录"
        );
        if raw_name.ends_with('/') {
            fs::create_dir_all(&destination).context("无法创建客户端资源目录")?;
            continue;
        }
        let parent = destination.parent().context("客户端资源缺少父目录")?;
        fs::create_dir_all(parent).context("无法创建客户端资源目录")?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .with_context(|| format!("无法写入客户端文件：{}", relative.display()))?;
        let copied = io::copy(&mut entry, &mut output).context("解包客户端文件时发生错误")?;
        ensure!(
            copied == entry.size(),
            "客户端文件长度校验失败：{}",
            relative.display()
        );
        output.flush().context("无法保存客户端文件")?;
    }
    ensure!(
        is_ready_distribution(staging.path()),
        "客户端内置文件缺少服务、网页或下载工具；请重新构建完整的 Windows 客户端。"
    );
    if cancelled.load(Ordering::Acquire) {
        bail!("客户端启动已取消");
    }
    let staging_path = staging.keep();
    if let Err(error) = fs::rename(&staging_path, &final_root) {
        let _ = fs::remove_dir_all(&staging_path);
        return Err(error).with_context(|| format!("无法完成客户端安装：{}", final_root.display()));
    }
    Ok(final_root)
}
fn read_preferred_port(environment_file: &Path) -> Result<u16> {
    if !environment_file.exists() {
        return Ok(4000);
    }
    let content = fs::read_to_string(environment_file)
        .with_context(|| format!("无法读取应用设置：{}", environment_file.display()))?;
    let value = content
        .lines()
        .filter_map(|line| line.trim().strip_prefix("PORT=").map(str::trim))
        .next_back();
    let Some(value) = value else {
        return Ok(4000);
    };
    let value = value.split('#').next().unwrap_or("").trim();
    value
        .trim_matches(|character| character == '\'' || character == '"')
        .parse::<u16>()
        .context(".env 中 PORT 必须是 1 到 65535 之间的整数")
}

fn port_is_available(port: u16) -> bool {
    TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port)).is_ok()
}

fn select_port(preferred: u16) -> Result<u16> {
    if port_is_available(preferred) {
        return Ok(preferred);
    }
    for offset in 1..=1000u16 {
        let candidate = preferred.wrapping_add(offset);
        if candidate != 0 && port_is_available(candidate) {
            return Ok(candidate);
        }
    }
    let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0))
        .context("没有可用的本地端口，请关闭占用下载服务端口的程序后重试")?;
    let port = listener.local_addr()?.port();
    drop(listener);
    Ok(port)
}

fn choose_download_directory(state_root: &Path, test_mode: bool) -> PathBuf {
    if test_mode {
        return state_root.join("downloads");
    }
    dirs::download_dir()
        .or_else(|| dirs::home_dir().map(|home| home.join("Downloads")))
        .unwrap_or_else(|| state_root.join("downloads"))
        .join("VideoDownloadManager")
}

fn append_log_file(state_root: &Path) -> Result<fs::File> {
    let logs = state_root.join("logs");
    fs::create_dir_all(&logs).context("无法创建日志目录")?;
    fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(logs.join("server.log"))
        .context("无法打开服务日志文件")
}

fn make_shutdown_signal(state_root: &Path) -> Result<PathBuf> {
    let run = state_root.join("run");
    fs::create_dir_all(&run).context("无法创建服务状态目录")?;
    Ok(run.join(format!("desktop-{}.shutdown", std::process::id())))
}

fn load_or_create_user_config(state_root: &Path, distribution: &Path) -> Result<PathBuf> {
    let destination = state_root.join(".env");
    if !destination.exists() {
        let source = distribution.join(".env.example");
        ensure!(source.is_file(), "缺少示例配置文件：{}", source.display());
        let mut input = fs::File::open(&source).context("无法读取默认设置文件")?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .context("无法创建用户设置文件")?;
        io::copy(&mut input, &mut output).context("无法复制默认设置")?;
        output.sync_all().context("无法保存默认设置")?;
    }
    Ok(destination)
}

fn next_api_token() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)
        .map_err(|error| anyhow::anyhow!("无法生成用于保护本地服务的随机凭证：{error:?}"))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

struct ServerLaunch<'a> {
    distribution: &'a Path,
    state_root: &'a Path,
    config_file: &'a Path,
    downloads_dir: &'a Path,
    signal_path: &'a Path,
    port: u16,
    smoke_test: bool,
    api_token: &'a str,
}

fn spawn_server(launch: ServerLaunch<'_>) -> Result<(Child, windows::JobHandle)> {
    let ServerLaunch {
        distribution,
        state_root,
        config_file,
        downloads_dir,
        signal_path,
        port,
        smoke_test,
        api_token,
    } = launch;
    let executable = distribution.join("runtime/node.exe");
    let entry = distribution.join("server/dist/index.js");
    ensure!(
        executable.is_file(),
        "内置 Node.js 运行时缺失：{}",
        executable.display()
    );
    ensure!(entry.is_file(), "下载服务程序缺失：{}", entry.display());
    let current_path = env::var_os("PATH").unwrap_or_default();
    let mut search_paths = env::split_paths(&current_path).collect::<Vec<_>>();
    search_paths.insert(0, distribution.join("bin"));
    search_paths.insert(0, distribution.join("runtime"));
    let search_path = env::join_paths(search_paths).context("无法初始化下载工具的运行路径")?;
    let mut command = Command::new(&executable);
    command
        .arg("server/dist/index.js")
        .current_dir(distribution)
        .stdin(Stdio::null())
        .env("NODE_ENV", "production")
        .env("HOST", "127.0.0.1")
        .env("PORT", port.to_string())
        .env("API_TOKEN", api_token)
        .env("DATABASE_PATH", state_root.join("data/vdm.db"))
        .env("DOWNLOAD_DIR", downloads_dir)
        .env("ENABLE_FILE_MANAGER", "true")
        .env("VDM_ENV_FILE", config_file)
        .env("VDM_SHUTDOWN_SIGNAL_FILE", signal_path)
        .env("PATH", search_path);
    let bundled_tools = distribution.join("bin");
    let bundled_ytdlp = bundled_tools.join("yt-dlp.exe");
    if bundled_ytdlp.is_file() {
        command.env("YTDLP_PATH", bundled_ytdlp);
    }
    if bundled_tools.join("ffmpeg.exe").is_file() {
        command.env("FFMPEG_PATH", bundled_tools);
    }
    if smoke_test {
        command.env("DOWNLOADER_MODE", "simulator");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let log = append_log_file(state_root)?;
    let error_log = log.try_clone().context("无法连接服务错误日志")?;
    command
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(error_log));
    let child = command.spawn().context("无法启动内置的下载服务")?;
    let job = match windows::supervise(&child) {
        Ok(job) => job,
        Err(error) => {
            let mut child = child;
            let _ = child.kill();
            let _ = child.wait();
            bail!("无法安全托管下载服务进程：{error}");
        }
    };
    Ok((child, job))
}

fn probe_health(port: u16, api_token: &str) -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(
        &SocketAddrV4::new(Ipv4Addr::LOCALHOST, port).into(),
        Duration::from_millis(350),
    ) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
    let request = format!(
        "GET /api/settings/system HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {api_token}\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut response = Vec::new();
    stream.take(16 * 1024).read_to_end(&mut response).is_ok()
        && response.starts_with(b"HTTP/1.1 200")
        && response
            .windows(b"\"downloadDirStatus\":".len())
            .any(|window| window == b"\"downloadDirStatus\":")
}

fn signal_server_to_stop(child: &mut Child, signal_path: &Path) {
    let _ = fs::write(signal_path, b"shutdown");
    let deadline = Instant::now() + GRACEFUL_SHUTDOWN_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(_)) | Err(_) => return,
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return;
            }
            Ok(None) => thread::sleep(Duration::from_millis(150)),
        }
    }
}
fn startup_worker(
    proxy: tao::event_loop::EventLoopProxy<StartupEvent>,
    state_root: PathBuf,
    signal_path: PathBuf,
    downloads_dir: PathBuf,
    cancelled: Arc<AtomicBool>,
    chosen_port: Arc<AtomicU16>,
    api_token: String,
) {
    let result = (|| -> Result<(u16, Child, windows::JobHandle)> {
        let _ = proxy.send_event(StartupEvent::Status("正在准备客户端资源…"));
        let distribution = deploy_distribution(&state_root, &cancelled)?;
        if cancelled.load(Ordering::Acquire) {
            bail!("客户端启动已取消");
        }
        let _ = proxy.send_event(StartupEvent::Status("正在初始化下载设置…"));
        fs::create_dir_all(state_root.join("data")).context("无法创建下载数据库目录")?;
        fs::create_dir_all(&downloads_dir)
            .with_context(|| format!("无法创建下载目录：{}", downloads_dir.display()))?;
        let config_file = load_or_create_user_config(&state_root, &distribution)?;
        let signal_path = make_shutdown_signal(&state_root)?;
        if signal_path.exists() {
            let _ = fs::remove_file(&signal_path);
        }
        let port = select_port(read_preferred_port(&config_file)?)?;
        chosen_port.store(port, Ordering::Release);
        if cancelled.load(Ordering::Acquire) {
            bail!("客户端启动已取消");
        }
        let _ = proxy.send_event(StartupEvent::Status("正在启动本地下载服务…"));
        let (mut child, job) = spawn_server(ServerLaunch {
            distribution: &distribution,
            state_root: &state_root,
            config_file: &config_file,
            downloads_dir: &downloads_dir,
            signal_path: &signal_path,
            port,
            smoke_test: false,
            api_token: &api_token,
        })?;
        let deadline = Instant::now() + STARTUP_TIMEOUT;
        while Instant::now() < deadline {
            if cancelled.load(Ordering::Acquire) {
                signal_server_to_stop(&mut child, &signal_path);
                bail!("客户端启动已取消");
            }
            if let Some(status) = child.try_wait().context("无法检查下载服务启动状态")?
            {
                bail!(
                    "下载服务未能启动（退出代码 {}）。详情见 {}",
                    status
                        .code()
                        .map(|code| code.to_string())
                        .unwrap_or_else(|| "未知".to_owned()),
                    state_root.join("logs/server.log").display()
                );
            }
            if probe_health(port, &api_token) {
                return Ok((port, child, job));
            }
            thread::sleep(Duration::from_millis(250));
        }
        signal_server_to_stop(&mut child, &signal_path);
        bail!(
            "下载服务等待 55 秒后仍未就绪。详情见 {}",
            state_root.join("logs/server.log").display()
        )
    })();

    match result {
        Ok((port, child, job)) => {
            if let Err(closed) = proxy.send_event(StartupEvent::ServerReady { port, child, job })
                && let StartupEvent::ServerReady { mut child, .. } = closed.0
            {
                signal_server_to_stop(&mut child, &signal_path);
            }
        }
        Err(error) if !cancelled.load(Ordering::Acquire) => {
            let _ = proxy.send_event(StartupEvent::Failed(format!(
                "{error:#}\n\n用户数据：{}\n启动日志：{}",
                state_root.display(),
                state_root.join("logs/server.log").display()
            )));
        }
        Err(_) => {
            let _ = proxy.send_event(StartupEvent::ServerExited(None));
        }
    }
}

fn run_server_smoke_test(state_root: &Path, requested_port: Option<u16>) -> Result<()> {
    let distribution = distribution_directory(state_root);
    ensure!(
        is_ready_distribution(&distribution),
        "EXE 烟雾测试缺少完整的客户端运行文件"
    );
    fs::create_dir_all(state_root.join("data")).context("无法创建烟雾测试数据库目录")?;
    let downloads = choose_download_directory(state_root, true);
    fs::create_dir_all(&downloads).context("无法创建烟雾测试下载目录")?;
    let config = load_or_create_user_config(state_root, &distribution)?;
    let port = select_port(requested_port.unwrap_or(read_preferred_port(&config)?))?;
    let signal = make_shutdown_signal(state_root)?;
    if signal.exists() {
        let _ = fs::remove_file(&signal);
    }
    let smoke_token = next_api_token()?;
    let (mut child, _job) = spawn_server(ServerLaunch {
        distribution: &distribution,
        state_root,
        config_file: &config,
        downloads_dir: &downloads,
        signal_path: &signal,
        port,
        smoke_test: true,
        api_token: &smoke_token,
    })?;
    let deadline = Instant::now() + STARTUP_TIMEOUT;
    while Instant::now() < deadline {
        if let Some(status) = child.try_wait().context("无法检查烟雾测试服务状态")? {
            bail!(
                "内置下载服务烟雾测试失败（退出代码 {:?}）；请查看 {}",
                status.code(),
                state_root.join("logs/server.log").display()
            );
        }
        // The per-run API token prevents a different local process from impersonating the service.
        // The health probe uses the authentication header configured for this child process.
        if probe_health(port, &smoke_token) {
            break;
        }
        thread::sleep(Duration::from_millis(250));
    }
    ensure!(
        probe_health(port, &smoke_token),
        "下载服务未能通过健康检查；请查看 {}",
        state_root.join("logs/server.log").display()
    );
    signal_server_to_stop(&mut child, &signal);
    ensure!(
        state_root.join("data/vdm.db").is_file(),
        "烟雾测试没有创建 SQLite 数据库"
    );
    ensure!(child.try_wait()?.is_some(), "烟雾测试服务未能安全退出");
    let _ = fs::remove_file(signal);
    Ok(())
}

fn is_internal_url(candidate: &str, port: u16) -> bool {
    let Ok(url) = Url::parse(candidate) else {
        return false;
    };
    url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && port != 0
        && url.port() == Some(port)
        && url.username().is_empty()
        && url.password().is_none()
}

fn open_external_link(candidate: &str) {
    let Ok(url) = Url::parse(candidate) else {
        return;
    };
    if !matches!(url.scheme(), "https" | "http") || url.host_str().is_none() {
        return;
    }
    let target = windows::wide(candidate);
    let verb = windows::wide("open");
    unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        );
    }
}

fn startup_page() -> &'static str {
    r#"<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>在线视频下载管理器</title><style>
*{box-sizing:border-box}html,body{height:100%;margin:0}body{font-family:"Segoe UI","Microsoft YaHei UI",sans-serif;color:#172033;background:#f7f8fb;display:grid;place-items:center;-webkit-font-smoothing:antialiased}.launch{width:min(100% - 48px,540px);background:#fff;border:1px solid #e8eaf0;border-radius:18px;padding:34px 36px;box-shadow:0 18px 48px #18223a0b}.brand{display:flex;align-items:center;gap:13px}.mark{width:46px;height:46px;border-radius:12px;background:#4f46e5;display:grid;place-items:center;color:#fff}.name{font-size:16px;font-weight:700;letter-spacing:.01em}.en{margin-top:4px;color:#9298a7;font-size:11px;letter-spacing:.04em}.rule{height:1px;background:#eff0f4;margin:28px 0 24px}.statusrow{display:flex;align-items:center;gap:12px;min-height:24px}.spinner{width:16px;height:16px;border-radius:50%;border:2px solid #e2e4f6;border-top-color:#4f46e5;animation:spin .8s linear infinite}.status{font-size:13px;font-weight:550;color:#364154}.hint{font-size:12px;line-height:1.7;color:#9197a5;margin:12px 0 0 28px}.actions{display:none;gap:10px;margin:22px 0 0 28px}.actions.visible{display:flex}.actions button{border:1px solid #e2e4ee;background:#fff;border-radius:8px;padding:8px 12px;color:#394258;font:inherit;font-size:12px;cursor:pointer}.actions button:hover{background:#f7f7fb}.error{display:none;margin:12px 0 0 28px;white-space:pre-wrap;font-size:12px;line-height:1.7;color:#b42332}.error.visible{display:block}.spinner.failed{display:none}@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.spinner{animation:none}}
</style></head><body><main class="launch"><div class="brand"><div class="mark"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5"/><path d="M5 16v3.2c0 1 .8 1.8 1.8 1.8h10.4c1 0 1.8-.8 1.8-1.8V16"/></svg></div><div><div class="name">在线视频下载管理器</div><div class="en">VIDEO DOWNLOAD MANAGER</div></div></div><div class="rule"></div><div class="statusrow"><div id="spinner" class="spinner"></div><div id="status" class="status" aria-live="polite">正在启动客户端…</div></div><p class="hint">首次启动需要准备本地运行环境，请稍候。您的配置和下载记录将保存在本机。</p><pre id="error" class="error"></pre><div id="actions" class="actions"><button onclick="window.ipc.postMessage('open-logs')">查看启动日志</button><button onclick="window.ipc.postMessage('quit')">退出客户端</button></div></main></body></html>"#
}

fn startup_script(token: &str) -> Result<String> {
    let token = serde_json::to_string(token).context("无法初始化本地服务凭证")?;
    Ok(format!(
        "Object.defineProperty(window,'__VDM_API_TOKEN__',{{value:{token},writable:false,configurable:false,enumerable:false}});"
    ))
}

fn set_startup_status(webview: &wry::WebView, message: &str) {
    if let Ok(message) = serde_json::to_string(message) {
        let _ = webview.evaluate_script(&format!(
            "document.getElementById('status').textContent={message}"
        ));
    }
}

fn show_startup_error(webview: &wry::WebView, message: &str) {
    if let Ok(message) = serde_json::to_string(message) {
        let _ = webview.evaluate_script(&format!(
            "document.getElementById('spinner').classList.add('failed');document.getElementById('error').textContent={message};document.getElementById('error').classList.add('visible');document.getElementById('actions').classList.add('visible')"
        ));
    }
}
fn start_child_monitor(
    mut child: Child,
    signal_path: PathBuf,
    closing: Arc<AtomicBool>,
    proxy: tao::event_loop::EventLoopProxy<StartupEvent>,
) {
    thread::spawn(move || {
        let mut shutdown_deadline = None;
        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    let _ = proxy.send_event(StartupEvent::ServerExited(status.code()));
                    break;
                }
                Err(_) => {
                    let _ = proxy.send_event(StartupEvent::ServerExited(None));
                    break;
                }
                Ok(None) => {}
            }
            if closing.load(Ordering::Acquire) {
                let deadline = *shutdown_deadline.get_or_insert_with(|| {
                    let _ = fs::write(&signal_path, b"shutdown");
                    Instant::now() + GRACEFUL_SHUTDOWN_TIMEOUT
                });
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = proxy.send_event(StartupEvent::ServerExited(None));
                    break;
                }
            }
            thread::sleep(Duration::from_millis(200));
        }
    });
}

fn request_close(desktop: &mut Desktop) {
    if desktop.closing {
        return;
    }
    desktop.closing = true;
    desktop.cancel_startup.store(true, Ordering::Release);
    desktop.window.set_visible(false);
    if desktop.server_started {
        let _ = fs::write(&desktop.signal_path, b"shutdown");
    } else if desktop.startup_finished {
        std::process::exit(0);
    }
}

fn start_desktop(state_root: PathBuf, instance: Instance) -> Result<()> {
    use tao::{
        event::{Event, WindowEvent},
        event_loop::{ControlFlow, EventLoopBuilder},
        platform::windows::WindowBuilderExtWindows,
        window::WindowBuilder,
    };
    use wry::{NewWindowResponse, WebViewBuilder, WebViewBuilderExtWindows};

    let state_root = normalize_data_directory(&state_root)?;
    let signal_path = make_shutdown_signal(&state_root)?;
    if signal_path.exists() {
        let _ = fs::remove_file(&signal_path);
    }
    let downloads_dir = choose_download_directory(&state_root, false);
    let event_loop = EventLoopBuilder::<StartupEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let monitor_proxy = proxy.clone();
    let chosen_port = Arc::new(AtomicU16::new(0));
    let navigation_port = chosen_port.clone();
    let webview_token = next_api_token()?;
    let window = WindowBuilder::new()
        .with_window_classname(instance.class.clone())
        .with_title(PRODUCT)
        .with_inner_size(tao::dpi::LogicalSize::new(1160.0, 760.0))
        .with_min_inner_size(tao::dpi::LogicalSize::new(820.0, 560.0))
        .with_window_icon(Some(
            tao::window::Icon::from_rgba(include_bytes!("../app-icon-32.rgba").to_vec(), 32, 32)
                .context("无法加载应用图标")?,
        ))
        .build(&event_loop)
        .context("无法创建客户端窗口")?;
    let mut web_context = wry::WebContext::new(Some(state_root.join("webview2")));
    let webview = WebViewBuilder::new_with_web_context(&mut web_context)
        .with_html(startup_page())
        .with_initialization_script(startup_script(&webview_token)?)
        .with_navigation_handler(move |target| {
            if is_internal_url(&target, navigation_port.load(Ordering::Acquire)) {
                true
            } else {
                open_external_link(&target);
                false
            }
        })
        .with_new_window_req_handler(|target, _| {
            open_external_link(&target);
            NewWindowResponse::Deny
        })
        .with_ipc_handler({
            let logs = state_root.join("logs/server.log");
            let downloads = downloads_dir.clone();
            move |request| match request.body().as_str() {
                "open-logs" => windows::open_path(&logs),
                "open-downloads" => windows::open_path(&downloads),
                "quit" => {},
                _ => {}
            }
        })
        .with_download_started_handler({
            let downloads = downloads_dir.clone();
            move |_url, path| {
                let Some(name) = path.file_name().filter(|name| !name.is_empty() && *name != "." && *name != "..") else {
                    return false;
                };
                *path = downloads.join(name);
                true
            }
        })
        .with_clipboard(true)
        .with_browser_accelerator_keys(false)
        .with_default_context_menus(true)
        .build(&window)
        .context("无法启动 Microsoft Edge WebView2。请在 Windows 安装或更新 Microsoft Edge WebView2 Runtime，再重新启动。")?;
    let cancelled = Arc::new(AtomicBool::new(false));
    let mut desktop = Desktop {
        window,
        webview,
        _web_context: web_context,
        state_root: state_root.clone(),
        signal_path: signal_path.clone(),
        cancel_startup: cancelled.clone(),
        startup_finished: false,
        server_started: false,
        closing: false,
        job: None,
    };

    let startup_state = state_root;
    let startup_signal = signal_path;
    thread::Builder::new()
        .name("vdm-startup".to_owned())
        .spawn(move || {
            startup_worker(
                proxy,
                startup_state,
                startup_signal,
                downloads_dir,
                cancelled,
                chosen_port,
                webview_token,
            )
        })
        .context("无法创建客户端启动工作线程")?;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => request_close(&mut desktop),
            Event::UserEvent(StartupEvent::Status(status)) => {
                if !desktop.closing { set_startup_status(&desktop.webview, status); }
            }
            Event::UserEvent(StartupEvent::ServerReady { port, child, job }) => {
                desktop.startup_finished = true;
                desktop.server_started = true;
                desktop.job = Some(job);
                start_child_monitor(child, desktop.signal_path.clone(), desktop.cancel_startup.clone(), monitor_proxy.clone());
                if desktop.closing {
                    let _ = fs::write(&desktop.signal_path, b"shutdown");
                } else if desktop.webview.load_url(&format!("http://127.0.0.1:{port}/")).is_err() {
                    show_startup_error(&desktop.webview, "本地下载服务已就绪，但无法载入管理界面。请查看启动日志。");
                } else {
                    desktop.window.set_title(PRODUCT);
                }
            }
            Event::UserEvent(StartupEvent::Failed(error)) => {
                desktop.startup_finished = true;
                if desktop.closing { *control_flow = ControlFlow::Exit; }
                else { show_startup_error(&desktop.webview, &error); }
            }
            Event::UserEvent(StartupEvent::ServerExited(code)) => {
                desktop.job.take();
                desktop.server_started = false;
                desktop.startup_finished = true;
                if desktop.closing {
                    *control_flow = ControlFlow::Exit;
                } else {
                    show_startup_error(&desktop.webview, &format!(
                        "本地下载服务已退出（代码：{}）。您的记录和下载文件仍保留在本机。请查看启动日志后重新打开客户端。\n\n数据目录：{}\n日志目录：{}",
                        code.map(|value| value.to_string()).unwrap_or_else(|| "未知".to_owned()),
                        desktop.state_root.display(), desktop.state_root.join("logs/server.log").display(),
                    ));
                }
            }
            Event::LoopDestroyed => {
                desktop.cancel_startup.store(true, Ordering::Release);
                if desktop.server_started { let _ = fs::write(&desktop.signal_path, b"shutdown"); }
            }
            _ => {}
        }
    });
}

fn run_smoke_test(data_directory: Option<PathBuf>, port: Option<u16>) -> Result<()> {
    let state_root = normalize_data_directory(&application_data_directory(data_directory)?)?;
    let _instance =
        Instance::acquire(&state_root)?.context("烟雾测试数据目录已被另一个客户端占用")?;
    deploy_distribution(&state_root, &AtomicBool::new(false))?;
    run_server_smoke_test(&state_root, port)
}

fn parse_arguments() -> Result<(bool, Option<PathBuf>, Option<u16>)> {
    let mut smoke_test = false;
    let mut data_directory = None;
    let mut port = None;
    let mut args = env::args_os().skip(1);
    while let Some(argument) = args.next() {
        match argument.to_string_lossy().as_ref() {
            "--smoke-test" => smoke_test = true,
            "--data-dir" => {
                data_directory = Some(PathBuf::from(
                    args.next().context("--data-dir 后缺少目录路径")?,
                ))
            }
            "--port" => {
                let value = args.next().context("--port 后缺少端口号")?;
                let parsed: u16 = value
                    .to_string_lossy()
                    .parse()
                    .context("--port 必须是 1 到 65535 之间的整数")?;
                ensure!(parsed != 0, "--port 不能为 0");
                port = Some(parsed);
            }
            other => bail!("无法识别的启动选项：{other}"),
        }
    }
    Ok((smoke_test, data_directory, port))
}

fn main_inner() -> Result<()> {
    let (smoke_test, data_directory, port) = parse_arguments()?;
    let state_root = normalize_data_directory(&application_data_directory(data_directory)?)?;
    if smoke_test {
        return run_smoke_test(Some(state_root), port);
    }
    let Some(instance) = Instance::acquire(&state_root)? else {
        return Ok(());
    };
    start_desktop(state_root, instance)
}

fn show_error(error: &anyhow::Error, state_root: Option<&Path>) {
    let details = state_root
        .map(|root| {
            format!(
                "\n\n数据目录：{}\n日志目录：{}",
                root.display(),
                root.join("logs").display()
            )
        })
        .unwrap_or_default();
    windows::alert(&format!("{error:#}{details}"));
}

fn main() {
    if let Err(error) = main_inner() {
        let smoke_test = env::args_os().any(|argument| argument == "--smoke-test");
        let data = env::args_os()
            .skip_while(|argument| argument != "--data-dir")
            .nth(1)
            .map(PathBuf::from);
        let root = data.and_then(|path| fs::create_dir_all(&path).ok().map(|_| path));
        if smoke_test {
            if let Some(root) = root.as_deref()
                && let Ok(mut log) = append_log_file(root)
            {
                let _ = writeln!(log, "[desktop smoke-test] {error:#}");
            }
        } else {
            show_error(&error, root.as_deref());
        }
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_entries_cannot_escape_the_private_install_directory() {
        for name in [
            "../outside.txt",
            "app/../../outside.txt",
            "/absolute.txt",
            "C:/outside.txt",
            "app\\outside.txt",
            "app//empty.txt",
        ] {
            assert!(
                safe_archive_path(name).is_err(),
                "unsafe entry unexpectedly accepted: {name}"
            );
        }
    }

    #[test]
    fn ordinary_application_archive_files_and_folders_are_accepted() {
        assert_eq!(
            safe_archive_path("server/dist/index.js").unwrap().unwrap(),
            PathBuf::from("server/dist/index.js")
        );
        assert_eq!(safe_archive_path("server/dist/").unwrap(), None);
    }

    #[test]
    fn navigation_only_allows_the_exact_private_application_origin() {
        assert!(is_internal_url("http://127.0.0.1:4000/downloads", 4000));
        assert!(!is_internal_url("http://127.0.0.1:4001/", 4000));
        assert!(!is_internal_url("https://127.0.0.1:4000/", 4000));
        assert!(!is_internal_url(
            "http://127.0.0.1:4000@evil.example/",
            4000
        ));
        assert!(!is_internal_url("javascript:alert(1)", 4000));
    }

    #[test]
    fn environment_file_port_is_read_without_interpreting_shell_syntax() {
        let folder = tempfile::tempdir().unwrap();
        let config = folder.path().join(".env");
        assert_eq!(read_preferred_port(&config).unwrap(), 4000);
        fs::write(&config, "# PORT=4321\nPORT='4322' # desktop\n").unwrap();
        assert_eq!(read_preferred_port(&config).unwrap(), 4322);
        fs::write(&config, "PORT=$(anything)\n").unwrap();
        assert!(read_preferred_port(&config).is_err());
    }
}
