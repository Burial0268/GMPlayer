//! Where downloads may go: a folder on desktop, a granted document tree on mobile.

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[path = "desktop.rs"]
mod backend;
#[cfg(any(target_os = "android", target_os = "ios"))]
#[path = "mobile.rs"]
mod backend;

pub use backend::{default_directory, pick_dir, show_progress, REQUIRES_PICK};
