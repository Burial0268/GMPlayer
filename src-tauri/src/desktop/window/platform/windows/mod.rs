//! Windows: a DWM backdrop behind a borderless, transparent WebView2 window.

mod browser_args;
mod host_backdrop;
mod jump_list;
mod material;
mod minimize_guard;
pub mod webview_memory;

use tauri::{tray::TrayIcon, AppHandle, WebviewWindow, Wry};
use windows::Win32::{
    Foundation::{HWND, POINT},
    UI::Accessibility::NotifyWinEvent,
    UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON},
    UI::WindowsAndMessaging::{
        GetCursorPos, EVENT_SYSTEM_MENUPOPUPEND, EVENT_SYSTEM_MENUPOPUPSTART, OBJID_CLIENT,
    },
};

use super::{Builder, CursorSpace};
use crate::desktop::window::config::WindowConfig;
use crate::desktop::window::desktop_lyrics::mouse_through::HitRegion;

pub use browser_args::DEFAULT_ADDITIONAL_WINDOW_ARGS;
pub use material::{acrylic_effects, system_shell_effects};

pub const HAS_SHELL_MATERIAL: bool = true;
/// The main window's tint follows the theme (`apply_main_material`), not the frontend's colour.
pub const OWNS_SHELL_TINT: bool = true;
pub const CURSOR_SPACE: CursorSpace = CursorSpace::ScreenPixels;

pub fn browser_args() -> Option<String> {
    Some(DEFAULT_ADDITIONAL_WINDOW_ARGS.to_owned())
}

/// decorum opens the Snap Layouts flyout (`WindowControls.vue`).
pub fn configure_app(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    builder.plugin(tauri_plugin_decorum::init())
}

pub fn install(_app: &AppHandle) {
    jump_list::install();
}

/// Announces the popup as the menu it stands for. A native menu sends these events by itself, and
/// without them the hidden icons' panel closes under the popup once the mouse leaves it.
pub fn mark_tray_popup(_tray: &TrayIcon, popup: &WebviewWindow, open: bool) {
    let Ok(handle) = popup.hwnd() else {
        return;
    };
    let event = if open {
        EVENT_SYSTEM_MENUPOPUPSTART
    } else {
        EVENT_SYSTEM_MENUPOPUPEND
    };
    unsafe { NotifyWinEvent(event, HWND(handle.0), OBJID_CLIENT.0, 0) };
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

pub fn mouse_by_region() -> bool {
    false
}

pub fn take_mouse_in(_window: &WebviewWindow, _regions: Option<&[HitRegion]>) {}

/// The mouse as `GetCursorPos` and `GetAsyncKeyState` have it.
pub struct Mouse {
    held: bool,
}

impl Mouse {
    pub fn new(_window: &WebviewWindow) -> Self {
        let mut mouse = Self { held: false };
        // The first answer can tell of a press from before.
        mouse.pressed();
        mouse
    }

    /// Where the cursor is, and whether a button went down since the last read.
    pub fn read(&mut self) -> (Option<(f64, f64)>, bool) {
        let position = cursor_position().ok().map(|(x, y)| (x.into(), y.into()));
        (position, self.pressed())
    }

    fn pressed(&mut self) -> bool {
        let (mut held, mut tapped) = (false, false);
        for button in [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON] {
            let state = unsafe { GetAsyncKeyState(button.0.into()) };
            held |= state < 0;
            // Pressed since the last call: a touchpad tap can be over between two reads. Another
            // program's call can take this bit, so it only adds to `held`.
            tapped |= state & 1 != 0;
        }
        let pressed = tapped || (held && !self.held);
        self.held = held;
        pressed
    }
}
