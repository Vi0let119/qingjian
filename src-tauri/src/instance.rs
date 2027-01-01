//! 同一 Windows 会话中，一个数据目录只由一个进程管理。
//! 用计数信号量保留启动期间的每次重复启动，无需轮询文件或打开网络端口。
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS, WAIT_OBJECT_0};
use windows_sys::Win32::System::Threading::{
    CreateSemaphoreW, ReleaseSemaphore, WaitForSingleObject, INFINITE,
};

pub struct Instance(OwnedHandle);

impl Instance {
    pub fn acquire(dir: &Path) -> io::Result<Option<Self>> {
        std::fs::create_dir_all(dir)?;
        let mut key = DefaultHasher::new();
        dir.canonicalize()?.to_string_lossy().to_lowercase().hash(&mut key);
        let name: Vec<u16> = format!("Local\\QingJian-{:016x}\0", key.finish()).encode_utf16().collect();
        // SAFETY: name 为以零结尾的 UTF-16 字符串，返回的有效句柄只交给一个 OwnedHandle。
        let (handle, existing) = unsafe {
            let raw = CreateSemaphoreW(std::ptr::null(), 0, i32::MAX, name.as_ptr());
            if raw.is_null() {
                return Err(io::Error::last_os_error());
            }
            let existing = GetLastError() == ERROR_ALREADY_EXISTS;
            (OwnedHandle::from_raw_handle(raw), existing)
        };
        if !existing {
            return Ok(Some(Self(handle)));
        }
        // SAFETY: handle 在调用期间保持打开，无需接收旧计数。
        if unsafe { ReleaseSemaphore(handle.as_raw_handle(), 1, std::ptr::null_mut()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(None)
    }

    fn wait(&self, timeout_ms: u32) -> bool {
        // SAFETY: 线程持有信号量所有权，等待期间不会关闭句柄。
        unsafe { WaitForSingleObject(self.0.as_raw_handle(), timeout_ms) == WAIT_OBJECT_0 }
    }

    pub fn listen(self, app: tauri::AppHandle) {
        std::thread::spawn(move || {
            while self.wait(INFINITE) {
                if let Err(e) = crate::open_fragment(&app, false) {
                    eprintln!("[qj] 打开碎片失败: {e}");
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn counts_launches_and_releases_on_drop() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let first = Instance::acquire(&dir).unwrap().unwrap();
        for _ in 0..2 {
            assert!(Instance::acquire(&dir.join(".")).unwrap().is_none());
        }
        assert!(first.wait(0));
        assert!(first.wait(0));
        assert!(!first.wait(0));
        drop(first);
        assert!(Instance::acquire(&dir).unwrap().is_some());
        std::fs::remove_dir(dir).unwrap();
    }
}
