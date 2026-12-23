//! Linux and the other desktops: a plain window, with no material of ours behind the page.

use tauri::utils::config::WindowEffectsConfig;
use tauri::window::Color;
use tauri::{AppHandle, Theme, WebviewWindow};

use super::Builder;
use crate::desktop::window::config::WindowConfig;

#[path = "no_webview_memory.rs"]
pub mod webview_memory;

pub const HAS_SHELL_MATERIAL: bool = false;
pub const OWNS_SHELL_TINT: bool = false;
pub const CURSOR_HOOK_IN_POINTS: bool = false;

pub fn browser_args() -> Option<String> {
    None
}

pub fn system_shell_effects(_dark: bool) -> Option<WindowEffectsConfig> {
    None
}

pub fn acrylic_effects(_color: Option<Color>) -> Option<WindowEffectsConfig> {
    None
}

pub fn configure_builder<'a>(
    builder: Builder<'a>,
    _app: &AppHandle,
    _config: &WindowConfig,
) -> Builder<'a> {
    builder
}

pub fn dress_titlebar(_window: &WebviewWindow, _config: &WindowConfig) -> Result<(), String> {
    Ok(())
}

pub fn after_effects(_window: &WebviewWindow, _config: &WindowConfig) -> Result<(), String> {
    Ok(())
}

pub fn apply_main_material(window: &WebviewWindow, dark: bool, _first: bool) -> Result<(), String> {
    window
        .set_theme(Some(if dark { Theme::Dark } else { Theme::Light }))
        .map_err(|e| e.to_string())
}

pub fn reveal_main(window: &WebviewWindow, _dark: bool) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

pub fn cursor_position() -> Result<(i32, i32), String> {
    Err("get_cursor_position is not yet supported on Linux".into())
}
