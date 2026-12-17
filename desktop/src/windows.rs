use anyhow::{Context, Result, ensure};
use sha2::Digest;
use std::{
    io,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    path::Path,
    process::Child,
    slice,
};
use windows_sys::Win32::{
    Foundation::{ERROR_ALREADY_EXISTS, GetLastError, HMODULE, HWND, SetLastError},
    System::{JobObjects::*, LibraryLoader::*, Threading::CreateMutexW},
    UI::{Shell::ShellExecuteW, WindowsAndMessaging::*},
};

pub type JobHandle = OwnedHandle;

pub fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

pub fn open_path(path: &Path) {
    let target = wide(&path.to_string_lossy());
    let verb = wide("open");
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

pub fn alert(message: &str) {
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide(message).as_ptr(),
            wide("在线视频下载管理器").as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

pub fn archive() -> Result<&'static [u8]> {
    unsafe {
        let module: HMODULE = GetModuleHandleW(std::ptr::null());
        let resource = FindResourceW(module, 101usize as *const u16, 10usize as *const u16);
        ensure!(
            !resource.is_null(),
            "未嵌入客户端下载资源。请使用 package:desktop 构建。"
        );
        let size = SizeofResource(module, resource);
        let loaded = LoadResource(module, resource);
        ensure!(!loaded.is_null() && size > 0, "无法读取客户端下载资源");
        let bytes = LockResource(loaded);
        ensure!(!bytes.is_null(), "无法载入客户端下载资源");
        Ok(slice::from_raw_parts(bytes.cast::<u8>(), size as usize))
    }
}

pub struct Instance {
    pub class: String,
    _mutex: OwnedHandle,
}

impl Instance {
    pub fn acquire(root: &Path) -> Result<Option<Self>> {
        let normalized = root.to_string_lossy().to_uppercase();
        let digest = sha2::Sha256::digest(normalized.as_bytes());
        let suffix = digest
            .iter()
            .take(16)
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        let class = format!("VideoDownloadManager.DesktopLauncher.{suffix}");
        let name = wide(&format!(r"Global\{class}"));
        unsafe {
            SetLastError(0);
            let handle = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
            let error = GetLastError();
            if handle.is_null() {
                return Err(io::Error::from_raw_os_error(error as i32))
                    .context("无法创建客户端实例锁");
            }
            let mutex = OwnedHandle::from_raw_handle(handle);
            if error == ERROR_ALREADY_EXISTS {
                let existing: HWND = FindWindowW(wide(&class).as_ptr(), std::ptr::null());
                ensure!(
                    !existing.is_null(),
                    "下载管理器正在启动、退出或已在托盘运行，请稍后重试。"
                );
                if IsIconic(existing) != 0 {
                    ShowWindowAsync(existing, SW_RESTORE);
                }
                SetForegroundWindow(existing);
                return Ok(None);
            }
            Ok(Some(Self {
                class,
                _mutex: mutex,
            }))
        }
    }
}

pub fn supervise(child: &Child) -> Result<JobHandle> {
    unsafe {
        let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if handle.is_null() {
            return Err(io::Error::last_os_error()).context("无法创建受管控的下载服务进程组");
        }
        let job = OwnedHandle::from_raw_handle(handle);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        if SetInformationJobObject(
            handle,
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            std::mem::size_of_val(&limits) as u32,
        ) == 0
            || AssignProcessToJobObject(handle, child.as_raw_handle()) == 0
        {
            return Err(io::Error::last_os_error()).context("无法将下载服务加入安全的客户端进程组");
        }
        Ok(job)
    }
}
