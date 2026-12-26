//! The two halves that talk to a system: `apply` pushes one command to its media session,
//! `install_controls` takes its buttons back.

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[path = "desktop.rs"]
mod backend;
#[cfg(target_os = "android")]
#[path = "android.rs"]
mod backend;
#[cfg(target_os = "ios")]
#[path = "ios.rs"]
mod backend;

pub use backend::*;
