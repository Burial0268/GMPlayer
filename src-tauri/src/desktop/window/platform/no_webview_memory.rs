//! WebKit has no idle-memory policy of ours: see `windows/webview_memory.rs`.

use tauri::WebviewWindow;

pub fn on_shown(_window: &WebviewWindow) {}

pub fn on_hidden(_window: &WebviewWindow) {}

pub fn on_loaded_while_hidden(_window: &WebviewWindow) {}

pub fn forget(_label: &str) {}
