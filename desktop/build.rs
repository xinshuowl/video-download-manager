use std::env;

fn main() -> std::io::Result<()> {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        println!(
            "cargo:warning=The native Video Download Manager desktop client is built for Windows."
        );
        return Ok(());
    }
    println!("cargo:rerun-if-changed=app.ico");
    println!("cargo:rerun-if-env-changed=VDM_DESKTOP_ARCHIVE");
    let mut resources = winresource::WindowsResource::new();
    resources
        .set_icon("app.ico")
        .set("FileDescription", "在线视频下载管理器")
        .set("ProductName", "Video Download Manager")
        .set("OriginalFilename", "VideoDownloadManager.exe");
    if let Ok(archive) = env::var("VDM_DESKTOP_ARCHIVE") {
        println!("cargo:rerun-if-changed={archive}");
        resources.append_rc_content(&format!("101 RCDATA \"{}\"", archive.replace('\\', "/")));
    } else {
        println!(
            "cargo:warning=The EXE is missing its runtime archive; use scripts/build-windows-exe.ps1 to create the standalone client."
        );
    }
    resources.compile()
}
