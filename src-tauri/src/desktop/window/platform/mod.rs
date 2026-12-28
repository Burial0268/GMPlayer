//! Everything about windows that differs between desktop systems.
//!
//! One backend is compiled in, and the list below is what each of them provides, so the rest of
//! `window/` needs no `cfg`: a new difference is a new item here and one in every backend.

#[cfg(target_os = "windows")]
#[path = "windows/mod.rs"]
mod backend;
#[cfg(target_os = "macos")]
#[path = "macos/mod.rs"]
mod backend;
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
#[path = "linux.rs"]
mod backend;

/// Only text, so its tests run on every system.
#[cfg(all(test, not(target_os = "windows")))]
#[path = "windows/browser_args.rs"]
mod windows_browser_args;

#[cfg(target_os = "windows")]
pub use backend::DEFAULT_ADDITIONAL_WINDOW_ARGS;
pub use backend::{
    acrylic_effects, after_effects, apply_main_material, browser_args, configure_app,
    configure_builder, cursor_position, install, mark_tray_popup, mouse_by_region,
    reveal_main, system_shell_effects, take_mouse_in, webview_memory, Mouse, CURSOR_SPACE,
    HAS_SHELL_MATERIAL, OWNS_SHELL_TINT,
};

/// What the cursor position from [`Mouse::read`] is measured in.
pub enum CursorSpace {
    /// Physical pixels on the screen.
    ScreenPixels,
    /// Points on the screen.
    ScreenPoints,
    /// CSS pixels in the window.
    Window,
}

/// A window being built, before `build()`.
pub type Builder<'a> = tauri::WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle>;
