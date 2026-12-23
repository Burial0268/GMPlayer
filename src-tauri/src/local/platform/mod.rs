//! Pickers and grants: real paths on desktop, documents behind a grant on mobile.

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[path = "desktop.rs"]
mod backend;
#[cfg(any(target_os = "android", target_os = "ios"))]
#[path = "mobile.rs"]
mod backend;

pub use backend::*;
