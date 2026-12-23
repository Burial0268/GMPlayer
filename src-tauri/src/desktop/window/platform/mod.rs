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

#[cfg(target_os = "windows")]
pub use backend::DEFAULT_ADDITIONAL_WINDOW_ARGS;
pub use backend::{
    acrylic_effects, after_effects, apply_main_material, browser_args, configure_builder,
    cursor_position, dress_titlebar, reveal_main, system_shell_effects, webview_memory,
    CURSOR_HOOK_IN_POINTS, HAS_SHELL_MATERIAL, OWNS_SHELL_TINT,
};

/// A window being built, before `build()`.
pub type Builder<'a> = tauri::WebviewWindowBuilder<'a, tauri::Wry, tauri::AppHandle>;
