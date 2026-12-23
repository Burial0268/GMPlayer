//! Windows: a DWM backdrop behind a borderless, transparent WebView2 window.

mod browser_args;
mod host_backdrop;
mod material;
mod minimize_guard;
pub mod webview_memory;

use tauri::{AppHandle, WebviewWindow};
use windows::Win32::{Foundation::POINT, UI::WindowsAndMessaging::GetCursorPos};

use super::Builder;
use crate::desktop::window::config::WindowConfig;

pub use browser_args::DEFAULT_ADDITIONAL_WINDOW_ARGS;
pub use material::{acrylic_effects, system_shell_effects};

pub const HAS_SHELL_MATERIAL: bool = true;
/// The main window's tint follows the theme (`apply_main_material`), not the frontend's colour.
pub const OWNS_SHELL_TINT: bool = true;
pub const CURSOR_HOOK_IN_POINTS: bool = false;

pub fn browser_args() -> Option<String> {
    Some(DEFAULT_ADDITIONAL_WINDOW_ARGS.to_owned())
}

pub fn configure_builder<'a>(
    mut builder: Builder<'a>,
    _app: &AppHandle,
    config: &WindowConfig,
) -> Builder<'a> {
    // Tauri's Windows effects documentation points to the window-vibrancy
    // workaround: create an undecorated transparent window without its shadow,
    // apply the effect, then restore the shadow so the native frame is rebuilt.
    if config.window_effect.is_some() {
        builder = builder.shadow(false);
    }
    builder.additional_browser_args(DEFAULT_ADDITIONAL_WINDOW_ARGS)
}

pub fn dress_titlebar(_window: &WebviewWindow, _config: &WindowConfig) -> Result<(), String> {
    Ok(())
}

pub fn after_effects(window: &WebviewWindow, config: &WindowConfig) -> Result<(), String> {
    if config.shadow {
        window.set_shadow(true).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The material helper sets DWM dark mode and tint directly. Avoid `set_theme`: Wry applies it
/// through the shared WebView2 profile, which changes `prefers-color-scheme` in every slave window.
pub fn apply_main_material(window: &WebviewWindow, dark: bool, first: bool) -> Result<(), String> {
    // Runtime theme changes do not need to block the command/frontend transition. Queue the
    // native update on Tauri's UI thread and return immediately. Initial setup remains
    // synchronous because the hidden window must not be revealed before its material exists.
    if !first {
        let update_window = window.clone();
        return window
            .run_on_main_thread(move || {
                if let Err(error) = material::apply_system_shell_effect(&update_window, dark) {
                    log::warn!("Failed to apply asynchronous main window material: {error}");
                }
            })
            .map_err(|e| e.to_string());
    }

    window.set_shadow(false).map_err(|e| e.to_string())?;
    let effect_result = material::apply_system_shell_effect(window, dark);
    let frame_result = window.set_shadow(true).map_err(|e| e.to_string());
    effect_result?;
    frame_result?;
    // Restoring the undecorated native shadow rebuilds the HWND frame and can clear an
    // undocumented SWCA policy. Reapply the live material after the frame is final.
    material::apply_system_shell_effect(window, dark)
}

/// Reveal on the UI thread and immediately force the first composition.
/// The material (and on the SWCA fallback, the accent policy) was applied
/// while the window was hidden; without a post-show nudge DWM can leave
/// the transparent window uncomposed — invisible except for its taskbar
/// button until a thumbnail hover forces a present.
pub fn reveal_main(window: &WebviewWindow, dark: bool) -> Result<(), String> {
    let revealed = window.clone();
    window
        .run_on_main_thread(move || {
            if let Err(error) = revealed.show() {
                log::warn!("Failed to show main window: {error}");
                return;
            }
            let _ = revealed.set_focus();
            material::force_first_present(&revealed, dark);
        })
        .map_err(|e| e.to_string())
}

pub fn cursor_position() -> Result<(i32, i32), String> {
    let mut pt = POINT::default();
    unsafe { GetCursorPos(&mut pt) }
        .map(|()| (pt.x, pt.y))
        .map_err(|_| "GetCursorPos failed".to_string())
}
