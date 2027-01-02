// 只有 Windows 使用；测试在所有平台上都能运行
#[cfg(any(target_os = "windows", test))]
mod taskbar_progress;
#[cfg(any(target_os = "windows", test))]
mod transport_glyphs;
#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
pub use self::windows::WindowsImpl as PlatformMediaControls;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
pub use self::linux::LinuxImpl as PlatformMediaControls;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub use self::macos::{with_autorelease_pool, MacosImpl as PlatformMediaControls};
/// Autorelease pools exist on macOS only.
#[cfg(not(target_os = "macos"))]
pub use std::convert::identity as with_autorelease_pool;

#[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
mod noop;
#[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
pub use self::noop::NoOpImpl as PlatformMediaControls;
