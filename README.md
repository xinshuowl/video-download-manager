# 在线视频下载管理器

> 统一管理你的在线视频下载任务。

一个功能完整、界面现代的在线视频下载管理器。粘贴公开视频链接，自动识别平台、解析视频信息、加入下载队列，支持多任务并发、暂停/继续/取消/重试、任务恢复、下载历史、数据统计 Dashboard 与完整的设置页。

---

## ⚠️ 使用与合规声明

- 本工具仅用于下载**你拥有下载权或已获得授权**的公开视频资源。
- **不实现** DRM 破解，**不绕过**付费墙、登录限制、访问控制或其他平台安全机制。
- 若某平台因官方限制无法下载，应用会给出**清晰的错误提示**，而不会尝试绕过限制。
- 请遵守目标平台的服务条款与当地法律法规，下载内容仅供个人合法使用。

---

## 功能特性

- **多平台解析**：YouTube、Bilibili、Vimeo、X (Twitter)、TikTok、抖音 (Douyin)、Instagram。
- **视频预览卡片**：标题、缩略图、平台、作者、时长、可用分辨率、可用格式、文件大小。
- **高帧率画质**：精确识别并选择 `2160p60`、`1440p60`、`1080p60`、`720p60`，显式画质不可用时不会静默降级。
- **任务队列**：并发限制（1/2/3/5/10，默认 3）、状态持久化（SQLite）、自动调度下一个任务。
- **任务控制**：暂停、继续、取消、重试、删除；下载失败给出明确中文原因。
- **任务恢复**：服务重启后自动恢复 `downloading/parsing/waiting` 任务，`completed` 任务不重复下载。
- **下载历史**：搜索、按平台/状态筛选、按时间/大小排序、分页、删除记录。
- **Dashboard**：今日任务、已完成、下载中、失败、累计下载、累计任务、各平台分布、每日下载量、成功率。
- **设置页**：下载质量/格式、并发数、保存目录、限速、超时、重试次数、主题（浅色/深色/系统）、系统状态。
- **文件管理**：浏览器下载文件、在支持的本机图形环境中打开文件夹、删除文件（与「删除记录」严格区分）。
- **响应式设计**：桌面 / 平板 / 手机自适应，移动端无横向滚动。
- **安全默认值**：仅监听本机；远程/Docker 访问必须配置强 API 令牌，包含来源校验、安全响应头、认证失败限流和解析并发保护。
- **Docker 部署**：多阶段、非 root 镜像，内置 yt-dlp、FFmpeg 与 Chromium，端口仅绑定宿主机回环地址。

---

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React 18 · TypeScript · Vite 5 · Tailwind CSS 3 · React Router |
| 后端 | Node.js 22.13+ (22.x) / 24.x · TypeScript · Express 4 |
| 数据 | SQLite（Node 内置 `node:sqlite`） |
| 下载引擎 | [yt-dlp](https://github.com/yt-dlp/yt-dlp) + ffmpeg（真实下载），内置模拟引擎（演示/测试） |
| 工程 | pnpm workspace · Docker · docker-compose |

> 后端使用 Node 22+ 内置的 `node:sqlite`，无需编译原生模块。

---

## 目录结构

```
video-download-manager/
├── server/                 # 后端（Express + TypeScript）
│   └── src/
│       ├── index.ts        # 入口：启动 HTTP、任务恢复、优雅关闭
│       ├── app.ts          # Express 应用装配、静态托管、SPA 回退
│       ├── config.ts       # 环境变量加载与校验
│       ├── types.ts        # 领域类型
│       ├── lib/            # db / errors / logger / format / disk
│       ├── platforms/      # URL 校验与平台识别
│       ├── downloader/     # 提取器、yt-dlp 引擎、模拟引擎
│       ├── queue/          # 并发任务队列与 worker
│       ├── services/       # task / history / stats / settings
│       ├── routes/         # parse / tasks / history / stats / settings / files
│       └── middleware/     # 错误处理、异步包装
├── web/                    # 前端（React + Vite + Tailwind）
│   └── src/
│       ├── components/     # ui 组件库、布局、任务项、图表
│       ├── pages/          # Home / Downloads / History / Dashboard / Settings
│       ├── hooks/          # useTheme / usePolling
│       ├── context/        # Toast
│       └── lib/            # api 客户端、类型、格式化
├── scripts/                # 自动化测试脚本（api-test / browser-test / recovery-test）
├── packaging/windows/      # Windows EXE 启动器源码
├── Dockerfile
├── docker-compose.yml
├── .env.example
└── README.md
```

---

## 安装方法

### 前置要求

- Node.js **22.13+ 的 22.x，或 24.x**（内置 `node:sqlite`；不支持奇数版本和 Node 25+）
- Corepack 与 pnpm **11.21.0**（项目已锁定版本；不支持用 npm 代替 workspace 命令）
- 默认 `ytdlp` 真实下载模式必须安装 Python 3 + yt-dlp（或独立 `yt-dlp` 可执行文件）和 FFmpeg
- `simulator` 演示模式不需要 yt-dlp/FFmpeg；`auto` 仅在找不到 yt-dlp 时回退演示模式
- Chromium/Chrome/Edge 为抖音网页五档提取及交互式登录所需，本机缺少时其他下载仍可使用

### 安装依赖

```bash
corepack install
corepack pnpm install --frozen-lockfile
```

### 获取 yt-dlp（三选一）

```bash
# 方式一：pip 安装（TikTok/抖音等短视频平台建议包含 curl-cffi 浏览器指纹支持）
python -m pip install -U "yt-dlp[default,curl-cffi]"

# 方式二：通过 Python 模块运行（配合环境变量）
python -m pip install --target ./vendor/ytdlp "yt-dlp[default,curl-cffi]"
# 然后在 .env 中配置 YTDLP_PYTHON / YTDLP_PYTHONPATH
```

方式三是使用独立可执行文件。必须下载与操作系统和 CPU 匹配的官方构建，不能在 Linux/macOS 使用 `yt-dlp.exe`：

```powershell
# Windows x64；ARM64 请把下载地址中的文件名改为 yt-dlp_arm64.exe
New-Item -ItemType Directory -Force .\bin | Out-Null
Invoke-WebRequest https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe -OutFile .\bin\yt-dlp.exe
```

```bash
# Linux x64；ARM64 请把文件名改为 yt-dlp_linux_aarch64
mkdir -p ./bin
curl -fL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o ./bin/yt-dlp
chmod 755 ./bin/yt-dlp

# macOS 通用构建
# curl -fL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos -o ./bin/yt-dlp
# chmod 755 ./bin/yt-dlp
```

### 安装 FFmpeg

```powershell
# Windows（安装后重新打开 PowerShell）
winget install --id Gyan.FFmpeg --exact
```

```bash
# Debian / Ubuntu
sudo apt-get update
sudo apt-get install -y ffmpeg

# macOS（Homebrew）
# brew install ffmpeg
```

如果 FFmpeg 不在 `PATH`，请在 `.env` 中把 `FFMPEG_PATH` 设为 `ffmpeg.exe`/`ffmpeg` 的绝对路径。

---

## 快速使用

Windows 用户可直接双击项目根目录的 **`启动.bat`**。它会调用现有 `start.ps1`，自动检查环境、安装依赖、构建并启动应用。启动后按照窗口打印的网址访问；按 `Ctrl+C` 停止服务。双击启动失败时窗口会保留错误信息，不会立即关闭。启动脚本请与项目文件放在一起，不要单独移动。

已构建过的项目可在终端运行 `.\启动.bat -SkipBuild` 快速启动，或运行 `.\启动.bat -SkipBuild -CheckOnly` 仅检查环境。无参数启动始终重新构建，确保使用当前源码；首次运行需要已安装受支持的 Node.js/Corepack，并能够获取依赖。

Windows 用户可直接运行启动脚本。完整构建会检查 Node/Corepack、首次生成 `.env`、在缺少依赖时安装依赖，并在构建后直接启动 Node 服务；`-SkipBuild` 只检查现有构建产物和运行依赖，不调用 pnpm，适合离线快速重启：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1

# 已确认源码没有变化时可跳过构建
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -SkipBuild

# 只执行构建产物、运行依赖和环境诊断，不启动服务
powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -SkipBuild -CheckOnly
```

启动前也可单独运行环境诊断，检查 Node、yt-dlp、FFmpeg、Chromium、数据库目录与下载目录：

```powershell
corepack pnpm run doctor
```

首次本机运行（PowerShell）：

```powershell
Copy-Item .env.example .env
corepack install
corepack pnpm install --frozen-lockfile
corepack pnpm build
corepack pnpm start
```

确认 yt-dlp 和 ffmpeg 已按上节安装，然后打开 `http://127.0.0.1:4000`：

1. 在首页粘贴你有权下载的公开视频 URL 或包含链接的整段分享文案，点击「解析视频」。
2. 选择画质、格式和允许的保存目录，点击「加入下载队列」。
3. 在「下载任务」中查看进度，或暂停、继续、取消和重试。
4. 在「下载历史」中下载文件、删除文件或只删除记录；「Dashboard」显示统计数据。
5. 在「设置」中修改默认画质、并发数、限速、超时和主题。

**微信兼容模式**（默认关闭）：解析视频后可在首页单独开启，也可在「设置 → 下载设置」中开启并保存为默认值。每个任务以入队时的选择为准，不影响已有下载和仅音频任务。关闭后可继续选择原来的文件格式。

开启后，同档画质和帧率优先选 H.264 / AAC，最终输出 MP4。真实下载会用 FFprobe 检查实际编码，已兼容的文件直接保存，仅在需要时用 FFmpeg 重新封装或转换不兼容的轨道。转码可能增加耗时和文件体积；转换失败会保留本次下载的源文件。请安装包含 `ffprobe` 和 `libx264` 的 FFmpeg 工具包。演示模式不执行转码。此选项只改善编码兼容性，不改变微信对大小、时长等的限制。

默认只能保存到 `DOWNLOAD_DIR` 内。需要选择其他磁盘或目录时，先把根目录加入 `ALLOWED_DOWNLOAD_ROOTS`，再重启服务。

---

## 预构建发行版

Windows 10/11 x64 用户可从 [GitHub Releases](https://github.com/xinshuowl/video-download-manager/releases/latest) 下载单文件桌面 EXE 或便携 ZIP。桌面版需要 Microsoft Edge WebView2 Runtime；便携版须完整解压，再运行其中的 `VideoDownloadManager.exe`。

两个公开发行包均内置应用和 Node.js，不捆绑 yt-dlp 或 FFmpeg。真实下载前，请按上文说明安装这两个工具、加入 `PATH` 后重启客户端；微信兼容模式需要包含 `ffprobe` 和 `libx264` 的 FFmpeg 构建。两个发行包均未签名，可用各自的 `.sha256` 文件校验下载。

---

## Windows Rust 单文件客户端

从源码也可以构建**捆绑媒体工具的 Windows x64 GUI EXE**：双击即可在应用窗口中使用，不需要浏览器、Node.js、pnpm、yt-dlp 或 FFmpeg 单独安装。后端服务、前端页面和这些运行时都会随 EXE 一起分发，并在首次启动时安全解包到 `%LOCALAPPDATA%\VideoDownloadManager\app`；因此这是单文件分发客户端，不是把媒体运行时和浏览器内核静态链接成一个无需依赖的二进制。

客户端使用 Windows 上的 Microsoft Edge WebView2 Runtime 提供内嵌网页界面。WebView2 Runtime 未预装时，需要先安装 Microsoft Edge WebView2 Runtime；客户端**不捆绑浏览器内核**。下载数据库、个人 `.env` 设置和日志保留在 `%LOCALAPPDATA%\VideoDownloadManager`，视频默认保存到 Windows“下载”文件夹的 `VideoDownloadManager` 子目录。第一次启动会花较长时间释放完整下载工具；以后启动会复用本地运行环境。关闭窗口时会安全停止队列服务并保存任务状态；重复双击会切换到已打开的窗口。

在已安装 Rust stable/MSVC、Visual Studio C++ x64 Build Tools 与 Windows SDK 的 Windows x64 构建机上：

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm build
corepack pnpm package:desktop
```

也可直接运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows-exe.ps1
```

默认产物为 `artifacts/windows/VideoDownloadManager.exe`，旁边会生成 SHA-256 校验文件。构建脚本重用 Windows 便携打包器的 Node.js/yt-dlp 固定版本、哈希校验、许可证生成和 FFmpeg 检查，并在 EXE 资源段内封装整个应用。烟雾测试会实际运行 EXE、检查本地服务鉴权和 SQLite 创建，再验证优雅退出。`-OutputPath` 可指定输出位置；覆盖已有产物时显式使用 `-Force`。构建需要联网首次获取未缓存的 Rust crates 与打包依赖；`-Offline` 只允许使用本机已有的锁定依赖缓存。

`-SkipBuild` 仅在前后端已构建时使用，`-SkipSmokeTest` 可跳过最终独立 EXE 运行验证，`-SkipMediaTools` 不捆绑媒体工具，真实下载使用系统中已配置的工具。若构建机未自动检测到 FFmpeg，可通过 `-FfmpegDirectory 'C:\\ffmpeg\\bin'` 显式指定含 `ffmpeg.exe` 与 `ffprobe.exe` 的目录。客户端采用普通桌面 GUI 子系统，运行 EXE 时不弹控制台。

---

## Windows EXE 便携包

Windows 10/11 x64 便携包不需要另行安装 Node.js、Corepack 或 pnpm。只有自行构建且捆绑媒体工具的版本无需单独安装 yt-dlp 和 FFmpeg。必须先把 ZIP **完整解压到同一目录**，再双击其中的 `VideoDownloadManager.exe`；不能直接在压缩软件的预览窗口中运行，也不能只复制 EXE。启动器会等待本地服务就绪并自动打开首页；通过系统托盘菜单可以重新打开首页、查看日志、打开下载目录或安全退出。

便携包不是物理单文件 EXE。`VideoDownloadManager.exe` 只是本地启动器；请保留同目录中的 Node.js、前后端文件和生产依赖；如果自行构建时还捆绑了媒体工具，也需要保留这些工具。

从源码构建完整便携包：

```powershell
corepack install
corepack pnpm install --frozen-lockfile
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows-package.ps1
```

也可以运行 `corepack pnpm package:windows`。脚本会执行以下操作：

- 构建前后端，并按锁文件安装无符号链接的生产依赖。
- 下载固定版本的官方 Node.js `24.24.0` 与 yt-dlp `2026.07.04`，并分别使用脚本内置的 SHA-256 校验下载文件。
- 从 `-FfmpegDirectory` 显式指定的目录或本机检测到的 FFmpeg 安装中复制 `ffmpeg.exe`、`ffprobe.exe`、所需 DLL 和许可证说明。FFmpeg 不由脚本下载，也没有固定版本或预置哈希；便携包中的具体版本取决于构建机提供的二进制，因此该流程不承诺位级可复现构建。
- 编译 Windows 启动器，在带空格和中文的解压路径中运行隔离烟雾测试。
- 生成 `artifacts/windows/VideoDownloadManager-<版本>-win-x64.zip` 和对应 `.sha256` 文件。

如果脚本无法自动找到 FFmpeg，可显式指定：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-windows-package.ps1 `
  -FfmpegDirectory 'C:\ffmpeg\bin'
```

`-Offline` 只使用已经通过校验的下载缓存和 pnpm store；`-SkipMediaTools` 不捆绑媒体工具，真实下载使用系统中已配置的工具。打包过程不会复制源码目录中的 `.env`、Cookie、数据库、日志或下载文件。

便携版运行数据与程序文件分离：配置、数据库和日志位于 `%LOCALAPPDATA%\VideoDownloadManager`，视频默认保存到 Windows“下载”已知文件夹下的 `VideoDownloadManager` 子目录（支持系统将“下载”重定向到其他磁盘）。Instagram/抖音交互式登录和抖音网页提取仍要求电脑安装 Chrome 或 Edge。

公开发布前建议为启动器和安装包添加 Authenticode 签名；未签名的本地构建可能触发 Windows SmartScreen 提示。公开再分发包含 FFmpeg 的便携包时，发布者还必须核对所采用 FFmpeg 二进制的实际许可证和构建配置，随包保留适用的版权及许可证文本，并按相应 LGPL/GPL 条款提供该二进制对应的完整源代码或有效的源代码提供方式（source offer）。仓库的 MIT License 不替代 FFmpeg 的许可证义务；更换 FFmpeg 构建后应重新完成这项检查。

---

## 开发环境启动

```bash
# 前端（Vite，http://localhost:5173，/api 代理到 4000）
corepack pnpm --filter @vdm/web dev

# 后端（Express，http://localhost:4000）
corepack pnpm --filter @vdm/server dev
```

或一条命令同时启动前后端：

```bash
corepack pnpm dev
```

---

## 生产环境启动

```bash
# 构建前后端
corepack pnpm build

# 启动（后端同时托管前端静态资源）
corepack pnpm start
```

访问 **http://localhost:4000**。

---

## 环境变量配置

复制 `.env.example` 为 `.env` 并按需修改：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `4000` | 后端端口 |
| `HOST` | `127.0.0.1` | 监听地址；非回环地址必须同时设置 `API_TOKEN` |
| `API_TOKEN` | — | API 访问令牌；非回环监听必须为 32..1024 字符且不能使用示例值；HTTP Basic 用户名固定为 `vdm` |
| `CORS_ORIGINS` | 本机 Vite 地址 | 允许跨域访问的 Origin，逗号分隔 |
| `VDM_ENV_FILE` | 项目根目录 `.env` | 可选的 `.env` 绝对路径；Windows EXE 启动器用于把用户配置与程序文件分离 |
| `DATABASE_PATH` | `./data/vdm.db` | SQLite 数据库路径 |
| `DOWNLOAD_DIR` | `./downloads` | 下载保存目录 |
| `ALLOWED_DOWNLOAD_ROOTS` | — | 允许通过界面/API 选择的额外下载根目录，逗号分隔 |
| `ENABLE_FILE_MANAGER` | 自动判断 | 是否允许服务调用本机文件管理器 |
| `LOG_LEVEL` | `info` | 日志级别 |
| `DOWNLOADER_MODE` | `ytdlp` | `auto` / `ytdlp` / `simulator` |
| `YTDLP_PATH` | Windows: `./bin/yt-dlp.exe`；其他: `./bin/yt-dlp` | yt-dlp 可执行文件路径；不存在时继续检查 PATH |
| `YTDLP_PYTHON` | — | 以 Python 模块方式运行 yt-dlp 的解释器 |
| `YTDLP_PYTHONPATH` | — | yt-dlp 模块所在目录（写入 PYTHONPATH） |
| `YTDLP_COOKIES_FILE` | — | Netscape 格式 Cookie 文件；相对路径按项目根目录解析 |
| `YTDLP_COOKIES_FROM_BROWSER` | — | yt-dlp 浏览器规格，例如 `chrome` 或 `firefox:default-release` |
| `DOUYIN_COOKIES_FILE` | — | 抖音专属 Netscape Cookie 文件；相对路径按项目根目录解析 |
| `DOUYIN_COOKIES_FROM_BROWSER` | — | 抖音专属 yt-dlp 浏览器规格；与专属 Cookie 文件二选一 |
| `YTDLP_PROXY` | — | 解析、下载与 Instagram 登录窗口共用的代理 URL，例如 `http://127.0.0.1:7890` |
| `DOUYIN_PROXY` | — | 抖音代理覆盖；留空继承全局代理，`direct` 表示直连，也可填写受支持的代理 URL |
| `FFMPEG_PATH` | `ffmpeg` | ffmpeg 可执行文件 |
| `MAX_CONCURRENT` | `3` | 最大并发下载数 |
| `MAX_PARSE_CONCURRENT` | `3` | 全局解析并发数（1..10）；交互式 `/api/parse` 无空位时返回 429，队列解析按 FIFO 等待且可取消 |
| `MAX_SPEED` | `0` | 限速（字节/秒，0 不限） |
| `REQUEST_TIMEOUT` | `30` | 请求超时（秒） |
| `AUTO_RETRY` | `2` | 自动重试次数 |
| `DEFAULT_QUALITY` | `best` | 默认画质 |
| `DEFAULT_FORMAT` | `mp4` | 默认格式 |
| `ALLOWED_PLATFORMS` | `youtube,bilibili,vimeo,x,tiktok,douyin,instagram` | 平台白名单 |

### 下载模式说明

- `auto`：优先使用 yt-dlp 真实下载；**仅当找不到 yt-dlp 时**回退到内置模拟引擎。真实解析失败不会伪装成模拟成功。
- `ytdlp`：仅真实下载，未检测到 yt-dlp 时报错。
- `simulator`：仅用于离线演示和自动化测试；生成的是零填充测试文件，不是真实视频。

### yt-dlp Cookie 认证

需要登录态才能访问的视频或高画质格式，可以直接在“设置”中分别配置 Bilibili、抖音和 Instagram 登录态。三个平台的网页配置彼此隔离，不会把一个平台的 Cookie 发送给另一个平台。

Bilibili 支持以下方式：

- 使用“扫码登录（推荐）”。应用通过 Bilibili 官方网页二维码接口生成二维码；使用哔哩哔哩客户端扫码并在手机上确认后，服务端自动保存登录 Cookie。应用不会要求或接收 Bilibili 密码。
- 粘贴自己账号的 Bilibili `Cookie` 请求头。服务端会在内存中转换为 Netscape 格式，只把认证模式写入 SQLite；响应和后续页面不会回显 Cookie。
- 上传自己账号导出的 Netscape Cookie 文件。文件保存到服务端数据库目录旁的 `secrets` 目录，不写入 SQLite；API 只返回配置状态，不会回传内容或路径。
- 配置本机浏览器规格，例如 `chrome:Default`、`edge`、`firefox` 或 `chrome:Profile 1`。这是兼容模式：浏览器资料库可能被锁定，Windows 新版 Chrome 还可能因 DPAPI/App-Bound Encryption 阻止第三方解密。
- 清除网页登录配置；切换到浏览器模式或清除时，服务端会删除此前上传的托管 Cookie 文件。

Instagram 支持以下方式：

- 使用“浏览器登录（推荐）”。服务所在电脑会用全新的私有临时资料目录打开已安装的 Chrome 或 Edge，并直接进入 `https://www.instagram.com/accounts/login/`。用户名、密码和双重验证信息只提交给浏览器中的 Instagram 官方页面，应用不会接收或保存这些信息。
- 登录成功后，服务通过 Playwright 托管的持久化浏览器上下文读取适用于 Instagram 的 Cookie，并要求其中包含非空 `sessionid`。浏览器由 Playwright 的私有调试管道管理，不开放 DevTools 网络端口。Cookie 转换为托管的 Netscape 文件后，登录窗口和临时资料目录会被关闭、删除；API 不会返回 Cookie、调试传输信息或资料路径。
- 登录窗口自动继承经过校验的 `YTDLP_PROXY`，使登录和后续解析、下载使用同一网络出口。API 和日志只会暴露是否已配置代理，不会返回代理 URL、主机或端口。
- 粘贴自己账号的单行 Instagram `Cookie` 请求头，或上传 Netscape Cookie 文件。Cookie 文本必须包含非空 `sessionid`；上传文件只保留 Instagram 域的记录。
- “本机浏览器（兼容模式）”仍可直接让 yt-dlp 读取已有浏览器资料，但会受 Cookie 数据库锁和 Windows App-Bound Encryption 影响。浏览器登录使用独立资料目录，不要求退出日常使用的 Chrome/Edge，也不依赖 yt-dlp 解密其 Cookie。

交互式浏览器窗口始终打开在运行服务的电脑上，而不是打开设置页的远程客户端。它要求该电脑具有图形桌面并安装 Chrome 或 Edge；Docker、无桌面服务器或无法操作服务主机窗口时，请改用 Cookie 文本、Cookie 文件，或通过 `YTDLP_COOKIES_FILE` 提供只读文件。登录窗口始终启用 Chromium 安全沙箱且不会自动降级；若应用运行在 Codex 禁网沙箱等受限进程环境中，页面会明确拒绝启动，请改在普通桌面 PowerShell 中运行 `start.ps1`。

远程访问设置页时，扫码登录、粘贴或上传 Cookie 前必须先按“API 认证与远程访问”一节配置 HTTPS，避免短期二维码凭据或 Cookie 在网络中明文传输。Instagram 浏览器登录中的账号凭据不会经过设置页，但登录窗口仍只能在服务主机上操作。

服务器和 Docker 也可以使用全平台环境变量；以下两项不能同时设置：

```dotenv
# 推荐用于服务和 Docker：yt-dlp/Netscape 格式的只读 Cookie 文件
YTDLP_COOKIES_FILE=./secrets/yt-dlp.cookies.txt

# 仅适合服务进程有权读取本机浏览器资料的桌面环境
# YTDLP_COOKIES_FROM_BROWSER=chrome
```

- `YTDLP_COOKIES_FILE` 在启动时解析为绝对路径，并校验为可读普通文件；校验失败会拒绝启动。
- `DOUYIN_COOKIES_FILE` 与 `DOUYIN_COOKIES_FROM_BROWSER` 是抖音专属来源，两者不能同时设置，并使用与全平台来源相同的路径、长度和控制字符校验。专属来源可以和全平台来源并存，解析抖音时专属来源优先。
- 网页托管 Cookie 的 `secrets` 目录在 POSIX 上使用 `0700`、文件使用 `0600`；Windows 上会关闭 ACL 继承，并只保留当前服务账号与 SYSTEM 的完全控制权限。ACL 收紧失败时拒绝保存。
- 每次调用 yt-dlp 时，服务会把 Cookie 文件复制到该调用的独立临时目录；POSIX 系统设为 `0600`，Windows 继承当前用户临时目录 ACL。调用结束后立即清理，避免 yt-dlp 回写源文件或并发任务相互覆盖。
- `YTDLP_COOKIES_FROM_BROWSER` 必须非空、最长 256 字符且不能包含控制字符。
- `YTDLP_PROXY` 对 yt-dlp 支持 `http`、`https`、`socks4`、`socks4a`、`socks5`、`socks5h`，不允许凭据、路径、查询参数或片段；Instagram 登录窗口支持其中的 `http`、`https`、`socks4`、`socks5`、`socks5h`。Chromium 不支持 `socks4a`，使用该协议时浏览器登录会明确拒绝，请改用其他列出的协议。代理值不会通过 API 返回或写入日志。
- `YTDLP_COOKIES_FILE` / `YTDLP_COOKIES_FROM_BROWSER` 是全平台覆盖，并优先于 Bilibili/Instagram 网页配置；它们适合一个 Cookie jar 同时包含所有所需平台登录态的服务部署。只为抖音提供 Cookie 时应使用 `DOUYIN_COOKIES_FILE` / `DOUYIN_COOKIES_FROM_BROWSER`，这样不会旁路 Bilibili/Instagram 的独立网页登录态。
- Cookie 路径和内容不会通过 API 返回或写入应用日志。`secrets/`、`cookies.txt` 和 `*.cookies.txt` 已加入 `.gitignore`，仍应限制文件读取权限并定期更新。
- Cookie 只代表当前账号已有权限，不会绕过平台会员、地区、版权或访问控制。只应使用你自己的账号并遵守平台规则。

#### Bilibili 4K / 1080p60

Bilibili 通常要求登录后才返回 4K、1080p 60fps 等高画质，其中部分画质还要求当前账号是大会员。推荐直接扫码登录：

1. 打开“设置 > Bilibili 登录”，选择“扫码登录（推荐）”。
2. 使用哔哩哔哩客户端扫描页面二维码，并在手机上确认登录。
3. 页面提示“Bilibili 扫码登录成功”后，回到首页重新解析目标视频。
4. 只有解析结果实际列出的 `2160p`、`2160p60` 或 `1080p60` 才能选择下载。

二维码有效期约 180 秒；过期后点击“重新生成”。轮询遇到短暂的连接中断时，页面会保留当前二维码并自动重试，无需重新生成。扫码成功后只保存 Bilibili 返回的登录 Cookie，短期二维码会话和 `refresh_token` 不会写入 SQLite 或日志。Cookie 文本作为备用方式时，必须是包含非空 `SESSDATA` 的单行请求头，最长 16 KiB。浏览器兼容模式若提示数据库占用或无法解密，请直接改用扫码登录、Cookie 文本或 Netscape Cookie 文件；反复关闭 Chrome 无法解决 App-Bound Encryption。

服务器和 Docker 也可以在项目根目录 `.env` 中只配置一种认证来源。推荐 `YTDLP_COOKIES_FILE=./secrets/yt-dlp.cookies.txt`；`YTDLP_COOKIES_FROM_BROWSER=chrome` 仅适合浏览器 Cookie 仍可由 yt-dlp 解密的环境。修改后重新运行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\start.ps1`。

应用会按所选高度和帧率精确调用 yt-dlp。例如 `1080p60` 只接受约 60fps 的 1080p 视频流；如果账号或视频没有该格式，任务会明确失败，不会退回 1080p30。

#### Instagram 登录限制

Instagram 会根据帖子可见范围、访问频率和网络出口决定是否允许匿名解析。遇到登录或授权提示时：

1. 打开“设置 > Instagram 登录”，选择“浏览器登录（推荐）”。
2. 在服务主机弹出的 Chrome/Edge 窗口中确认地址为 `https://www.instagram.com/`，然后直接在官方页面完成登录和双重验证。
3. 页面提示“Instagram 浏览器登录成功”且独立窗口自动关闭后，回到首页重新解析原链接。

该登录使用一次性的独立浏览器资料，不会读取或修改日常 Chrome/Edge 资料，因此日常浏览器无需退出。若服务运行在 Docker、远程服务器或其他无图形界面的环境，请改用 Cookie 文本或 Netscape Cookie 文件；Cookie 文本需包含非空 `sessionid`。登录页返回 HTTP 429 时应用会立即关闭临时窗口并提示当前出口被限流；若 `YTDLP_PROXY` 指向本地代理端口，请直接在代理/VPN 客户端切换出口节点，无需重启应用，只有修改 `.env` 中的代理地址时才需要重启。不要在同一出口连续刷新。若已配置但仍提示空媒体响应，请先重新登录或更新 Cookie，再检查服务使用的代理或网络出口是否能访问该帖子。

私密账号、仅关注者可见、Story 等内容仍要求当前账号本身具备访问权限。Cookie 不会绕过平台权限、地区或版权限制。

#### TikTok 地区限制与代理

TikTok 会根据服务器的网络出口地区直接拒绝或重定向视频页面。浏览器指纹和 Cookie 不能绕过这种地区限制；需要使用一个本身能够正常打开 TikTok 视频页的网络出口。在项目根目录 `.env` 中配置：

```dotenv
YTDLP_PROXY=http://127.0.0.1:7890
```

修改后重启应用。解析和实际下载会使用同一个代理；TikTok 下载还会主动探测候选 CDN 地址，在首个地址失效时尝试同画质的其他资源。若代理节点仍被 TikTok 跳转到地区说明页，需要在代理软件中更换节点，而不是反复修改 Cookie。

#### 抖音直链、分享短链与 Cookie

首页支持抖音 `https://www.douyin.com/video/<视频ID>` 直链，也可以直接粘贴包含 `https://v.douyin.com/<短码>/` 的整段分享文案。带 `modal_id` 的官方页面和旧版 `iesdouyin.com/share/video/<视频ID>` 链接会在联网前转换为规范视频直链；图文、直播、用户主页及非官方仿冒域名不会被当作抖音视频。

需要登录态时，可在“设置 > 抖音登录”选择“扫码登录（推荐）”。服务所在电脑会打开独立的抖音官方登录窗口：使用手机抖音扫描窗口中的二维码并在手机上确认，页面检测到成功后会自动保存登录 Cookie，随后回到首页重新解析视频。登录窗口只在服务主机上打开，设置页不会接收二维码内容、Cookie 或账号密码；扫码会话过期、取消或网络短暂中断时，可按页面提示重新打开窗口。若服务主机没有图形桌面，或无法操作该窗口，请改用设置页中的 Netscape Cookie 文件上传方式。

扫码登录或上传有效 Cookie 文件后，应用会通过隔离的本机浏览器读取抖音网页实际返回的播放流。视频提供对应资源时，首页会显示“超清 4K”“超清 2K”“高清 1080P”“高清 720P”“标清 540P”五档；抖音标记为 540P 的 H.264 资源即使编码尺寸是 `576×1024`，界面仍按平台原生档位显示为 540P。显式选择某一档后不会静默降到较低画质。签名播放地址只保留在短期内存缓存中，下载或续传时会刷新，不会写入 API 响应、数据库或日志。

这里的“4K / 2K / 1080P”是分辨率档位，不等于创作者上传的原始文件。同一分辨率可能同时存在不同编码和码率的版本，H.265 转码文件明显小于高码率 H.264 原文件属于正常情况。应用只列出抖音官方网页响应中真实存在的资源，并优先选择同档位中可验证的高码率或大文件版本；不会为了补充所谓“原画”而把用户链接发送给第三方解析服务。

完整五档提取支持“扫码登录”产生的应用 Cookie 文件、设置页上传的 Cookie 文件，以及 `DOUYIN_COOKIES_FROM_BROWSER`。浏览器模式会通过 yt-dlp 的浏览器导入器在私有临时目录生成一次性 Netscape Cookie 文件，交给隔离浏览器解析后立即删除；Cookie 内容不会进入 API、数据库或日志。Chrome/Edge 正在占用 Cookie 数据库、系统阻止 Cookie 解密或指定 Profile 不存在时，浏览器模式仍会失败，此时请完全退出浏览器后重试，或改用扫码登录和 Cookie 文件。

yt-dlp 有时会要求“新的网页 Cookie”，这不一定表示视频需要登录，而是抖音校验浏览器会话。此时推荐在 `.env` 中配置以下一种抖音专属 Cookie 来源后重启：

```dotenv
DOUYIN_COOKIES_FROM_BROWSER=edge
# 或
DOUYIN_COOKIES_FILE=./secrets/douyin.cookies.txt
```

这两个专属变量二选一，使用和全平台 Cookie 相同的严格校验，并且只应用于抖音。未配置专属来源时，抖音仍会继承 `YTDLP_COOKIES_FILE` / `YTDLP_COOKIES_FROM_BROWSER`；全平台来源继续优先于 Bilibili/Instagram 网页登录，因此不建议只为抖音设置全平台 Cookie。

`YTDLP_PROXY` 是全平台代理。面向 TikTok 的境外代理节点可能无法访问抖音；可设置 `DOUYIN_PROXY=direct` 让抖音直连，或把它设为另一个受支持的代理 URL。未设置 `DOUYIN_PROXY` 时抖音继承 `YTDLP_PROXY`。Cookie 和代理不会绕过私密内容、地区、版权或平台访问控制。

### API 认证与远程访问

- 设置 `API_TOKEN` 后，除 `/api/health` 外的所有 API 都需要认证。
- 浏览器使用 HTTP Basic：用户名固定为 `vdm`，密码为 `API_TOKEN`。
- API 客户端也可发送 `Authorization: Bearer <API_TOKEN>`。
- 非回环监听要求随机令牌至少 32 字符；连续 8 次认证失败会暂时限制该来源，成功认证会清除失败计数。
- Basic 和 Bearer 都不会加密传输内容。除本机回环访问外，必须通过启用 HTTPS 的反向代理暴露服务，并在 `CORS_ORIGINS` 中明确列出前端 Origin。

```bash
# Basic
curl -u "vdm:$API_TOKEN" http://127.0.0.1:4000/api/settings

# Bearer
curl -H "Authorization: Bearer $API_TOKEN" http://127.0.0.1:4000/api/settings
```

---

## Docker 部署

需要 Docker Engine 24+ 与 Docker Compose v2。PowerShell：

```powershell
$token = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
Set-Content -LiteralPath .env.docker -Value "VDM_API_TOKEN=$token" -Encoding ascii
docker compose --env-file .env.docker up -d --build
```

Bash（Linux/macOS）：

```bash
umask 077
printf 'VDM_API_TOKEN=%s\n' "$(openssl rand -hex 32)" > .env.docker
docker compose --env-file .env.docker up -d --build
```

`.env.docker` 已被 Git 和 Docker 构建上下文忽略；请把其中的令牌保存到密码管理器，不要提交或公开。

Docker 使用 Cookie 文件时，把文件放入项目根目录的 `secrets` 目录，并传入容器内路径：

```powershell
New-Item -ItemType Directory -Force .\secrets | Out-Null
Copy-Item 'C:\安全位置\yt-dlp.cookies.txt' '.\secrets\yt-dlp.cookies.txt'
$env:VDM_YTDLP_COOKIES_FILE = '/run/secrets/vdm/yt-dlp.cookies.txt'
docker compose --env-file .env.docker up -d --build
```

Bash：

```bash
mkdir -p ./secrets
sudo install -o 10001 -g 10001 -m 600 /安全位置/yt-dlp.cookies.txt ./secrets/yt-dlp.cookies.txt
export VDM_YTDLP_COOKIES_FILE=/run/secrets/vdm/yt-dlp.cookies.txt
docker compose --env-file .env.docker up -d --build
```

需要下载 TikTok 且宿主网络受限时，可同时传入容器可访问的代理地址：

```powershell
$env:VDM_YTDLP_PROXY = 'http://host.docker.internal:7890'
docker compose --env-file .env.docker up -d --build
```

Bash：

```bash
export VDM_YTDLP_PROXY=http://host.docker.internal:7890
docker compose --env-file .env.docker up -d --build
```

- 访问 `http://127.0.0.1:4000`，浏览器认证用户名为 `vdm`，密码为 `VDM_API_TOKEN`。
- 可通过 `VDM_PORT` 修改宿主机端口；容器内端口保持 `4000`。
- 数据库与下载文件持久化到命名卷 `vdm-data`（容器内 `/data`）。
- `./secrets` 只读挂载到容器内 `/run/secrets/vdm`；不要把 Cookie 文件烘焙进镜像。
- 镜像内固定安装 yt-dlp、FFmpeg 与 Chromium，默认 `DOWNLOADER_MODE=ytdlp`；Chromium 始终启用安全沙箱，并使用仓库内与 Playwright 版本匹配的 seccomp 配置。
- Docker 容器无法打开宿主机文件管理器，请使用历史页的「下载文件」取回文件。
- Compose 会读取项目根目录 `.env` 做变量替换，但只有 `docker-compose.yml` 显式映射的值会进入容器；Cookie 和代理变量应使用上面的 `VDM_` 前缀，Cookie 文件还必须使用容器内路径。
- Compose 映射了 `host.docker.internal` 到宿主机网关，Linux 与 Docker Desktop 均可用上面的宿主代理地址。
- 发布标签会把多架构镜像推送到当前仓库的 GitHub Container Registry，地址格式为 `ghcr.io/<所有者>/<仓库>:<版本>`，并附带 SBOM 与构建来源证明。

从旧版 root 容器升级、已有卷出现权限错误时，只需执行一次：

```powershell
docker compose --env-file .env.docker run --rm --user root --cap-add CHOWN --entrypoint sh video-download-manager -c 'chown -R 10001:10001 /data'
docker compose --env-file .env.docker up -d
```

---

## API 文档

统一前缀 `/api`。错误统一返回：

```json
{ "error": { "code": "INVALID_URL", "message": "URL 无效：请检查链接格式是否正确" } }
```

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查 |
| GET | `/api/parse/platforms` | 支持平台列表 |
| POST | `/api/parse` | 解析视频 URL 或包含链接的分享文案（`{ url }`）→ 元数据 |
| POST | `/api/tasks` | 创建下载任务（`{ url, resolution?, format?, saveDir?, wechatCompatible? }`）；服务端会重新解析 URL |
| GET | `/api/tasks` | 活动及失败任务分页列表（`page/pageSize`，默认第 1 页、每页 50 条，最多 100 条） |
| GET | `/api/tasks/:id` | 任务详情 |
| POST | `/api/tasks/:id/pause` | 暂停 |
| POST | `/api/tasks/:id/resume` | 继续 |
| POST | `/api/tasks/:id/cancel` | 取消 |
| POST | `/api/tasks/:id/retry` | 重试 |
| DELETE | `/api/tasks/:id` | 删除任务记录（不删文件） |
| DELETE | `/api/tasks/:id/file` | 删除任务关联文件（不删记录） |
| GET | `/api/history` | 历史记录（`search/platform/status/sort/order/page/pageSize`） |
| DELETE | `/api/history/:id` | 删除单条历史记录 |
| DELETE | `/api/history` | 清空历史记录 |
| GET | `/api/stats` | Dashboard 统计 |
| GET | `/api/settings` | 读取设置 |
| PUT | `/api/settings` | 更新设置；可用布尔值 `wechatCompatible` 设置新任务的微信兼容默认值 |
| GET | `/api/settings/system` | 系统状态（版本/数据库/磁盘） |
| GET | `/api/settings/bilibili-auth` | Bilibili 登录配置状态（不返回 Cookie/路径） |
| POST | `/api/settings/bilibili-auth/qr/start` | 生成官方 Bilibili 登录二维码短期会话 |
| POST | `/api/settings/bilibili-auth/qr/poll` | 查询扫码状态（`{ sessionId }`；成功后自动保存认证） |
| POST | `/api/settings/bilibili-auth/qr/cancel` | 取消短期扫码会话（`{ sessionId }`） |
| PUT | `/api/settings/bilibili-auth/browser` | 配置本机浏览器来源（`{ browser }`） |
| PUT | `/api/settings/bilibili-auth/text` | 提交 Bilibili Cookie 请求头（`{ cookie }`；响应不回显） |
| PUT | `/api/settings/bilibili-auth/file` | 上传 Netscape Cookie 文件（`application/octet-stream`） |
| DELETE | `/api/settings/bilibili-auth` | 清除网页管理的 Bilibili 登录配置 |
| GET | `/api/settings/instagram-auth` | Instagram 登录配置状态（不返回 Cookie/路径） |
| POST | `/api/settings/instagram-auth/login/start` | 在服务主机打开 Instagram 官方登录窗口并创建短期会话 |
| POST | `/api/settings/instagram-auth/login/status` | 查询浏览器登录状态（`{ sessionId }`；成功后自动保存认证） |
| POST | `/api/settings/instagram-auth/login/cancel` | 取消短期登录会话并关闭独立窗口（`{ sessionId }`） |
| PUT | `/api/settings/instagram-auth/browser` | 配置本机浏览器来源（`{ browser }`） |
| PUT | `/api/settings/instagram-auth/text` | 提交含 `sessionid` 的 Instagram Cookie 请求头（`{ cookie }`；响应不回显） |
| PUT | `/api/settings/instagram-auth/file` | 上传包含 Instagram 登录态的 Netscape Cookie 文件（`application/octet-stream`） |
| DELETE | `/api/settings/instagram-auth` | 清除网页管理的 Instagram 登录配置 |
| GET | `/api/settings/douyin-auth` | 抖音登录配置状态（不返回 Cookie/路径） |
| POST | `/api/settings/douyin-auth/qr/start` | 在服务主机打开抖音扫码登录窗口并创建短期会话 |
| POST | `/api/settings/douyin-auth/qr/status` | 查询扫码登录状态（`{ sessionId }`；成功后自动保存仅抖音 Cookie） |
| POST | `/api/settings/douyin-auth/qr/cancel` | 取消短期扫码会话并关闭独立窗口 |
| PUT | `/api/settings/douyin-auth/file` | 上传仅含抖音记录的 Netscape Cookie 文件（`application/octet-stream`） |
| DELETE | `/api/settings/douyin-auth` | 清除网页管理的抖音登录配置 |
| POST | `/api/files/open` | 在可用的本机文件管理器中定位任务文件（`{ taskId }`） |
| GET | `/api/files/:id/download` | 按任务 ID 下载关联文件 |

旧客户端提交的 `meta` 字段仅为兼容而接收，服务端不会信任或使用它。文件打开、下载和删除都只接受数据库中的任务 ID，不接受客户端提供的任意文件路径。

### 任务状态

`GET /api/tasks` 返回 `{ items, total, page, pageSize, counts }`，其中 `counts.downloading` 与 `counts.queued` 是所有页的下载中和排队任务数。超出末页时返回当前末页；参数格式错误返回 400。下载页有运行中任务时按约 1.5 秒间隔刷新，空闲时降至 10 秒，页面隐藏时停刷，恢复可见时立即刷新。

下载进度优先读取 yt-dlp 的结构化输出，音视频流按来源聚合，并通过任务的 `phase` 区分 `downloading` 与 `processing`（合并/转码）。缺少进度或处理阶段保留五秒级异步文件检查作为兜底。取消任务会清理中间产物（包括暂停后取消）；删除任务记录仍不会删除已完成的文件。

`waiting`（等待中）、`parsing`（解析中）、`downloading`（下载中）、`paused`（已暂停）、`completed`（已完成）、`failed`（失败）、`cancelled`（已取消）。

### 失败原因（中文）

`URL 无效` · `当前平台不支持` · `视频不存在` · `视频资源不可访问` · `网络连接中断` · `下载超时` · `磁盘空间不足` · `文件写入失败` · `重复下载` 等。

---

## 自动化测试

```bash
# 类型检查、构建、API/认证与崩溃恢复测试
corepack pnpm test

# 按领域运行设置一致性、任务清理、分页/索引、进度和轮询回归
corepack pnpm test:unit

# 构建并在隔离的临时数据库/下载目录中运行 API 测试
corepack pnpm test:api

# 验证 Instagram 独立浏览器登录的 Cookie 过滤、竞态与清理生命周期
corepack pnpm test:instagram-login

# 验证端口冲突实例不会恢复或改写同一任务数据库
corepack pnpm test:startup

# 自动模拟进程中断并验证任务恢复
corepack pnpm test:recovery

# 使用 Chrome/Edge/Chromium 运行浏览器测试
corepack pnpm test:browser

# 检查生产依赖的已知漏洞
corepack pnpm audit --prod
```

测试运行器会强制使用 `simulator`、随机端口和系统临时目录，完成后自动清理。三个底层测试脚本会拒绝直接对普通服务实例运行，避免污染个人数据库。浏览器测试会启用隔离的 Basic 认证，并可通过 `BROWSER_PATH` 指定浏览器可执行文件。

新增回归位于 `scripts/tests/`，使用 Node 内置测试运行器；下载进度链路使用离线子进程替身，不访问平台。任务控制 API 和页面容错检查分别位于 `scripts/api/`、`scripts/browser/`。浏览器回归还覆盖分页、后台停刷与路由资源失败后的恢复。

前后端领域类型与画质纯函数统一维护在 `server/src/shared/`；该目录不依赖 Node 或浏览器专用 API，后端随现有构建发布，前端直接编译同一源码，无需新增运行时依赖。任务数据库行转换集中于 `taskRepository.ts`。设置页的平台组件和独立登录 Hook 位于 `web/src/features/settings/`，保留各平台独有的认证和清理行为。

GitHub Actions 会在 Windows/Linux、Node 22/24 上执行类型检查、构建和完整测试，并单独运行浏览器回归、容器健康检查与 Chromium 沙箱烟雾测试。安全工作流包含依赖审计、Pull Request 依赖变更审查、Gitleaks 与 CodeQL；发布 `vX.Y.Z` 标签后自动生成 GitHub Release 和 GHCR 多架构镜像。贡献、安全报告与版本记录分别见 [CONTRIBUTING.md](CONTRIBUTING.md)、[SECURITY.md](SECURITY.md) 和 [CHANGELOG.md](CHANGELOG.md)，项目使用 [MIT License](LICENSE)。

---

## 常见问题（FAQ）

**Q1：为什么解析真实视频返回「视频资源不可访问」？**
目标平台可能因地区、登录态、访问控制或反爬策略拒绝了请求。本工具不会绕过这些限制，请确认你有权访问该视频，或尝试其他公开视频。

**Q2：如何确认 yt-dlp 是否被正确识别？**
启动日志会打印下载模式。真实下载建议使用 `DOWNLOADER_MODE=ytdlp`，这样引擎缺失会明确报错，不会生成演示文件。

**Q3：下载中刷新页面或重启服务会怎样？**
任务状态已持久化到 SQLite。重启后 `downloading/parsing` 任务会自动重新排队（真实下载通过 `--continue` 续传），`completed` 任务不会重复下载。

**Q4：删除任务会删除文件吗？**
不会。「删除任务」仅删除数据库记录；「删除文件」才是删除磁盘文件。二者在界面中明确区分。

**Q5：端口被占用怎么办？**
本机运行修改 `.env` 中的 `PORT`；Docker 设置宿主环境变量 `VDM_PORT` 后重新启动 Compose。

**Q6：没有安装 yt-dlp 能用吗？**
只能离线演示。把 `DOWNLOADER_MODE` 改为 `simulator` 后可测试队列、并发、历史和统计，但生成的文件不包含真实媒体内容。
