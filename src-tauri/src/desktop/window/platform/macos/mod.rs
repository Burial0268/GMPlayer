//! macOS: vibrancy behind the page, the native frame and traffic lights over it.

mod frame_rate;
mod menu;
mod terminate;
#[path = "../no_webview_memory.rs"]
pub mod webview_memory;

use core_graphics::event::CGEvent;
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use objc2::{msg_send, rc::Retained, runtime::AnyObject};
use objc2_core_graphics::{self as cg, CGEventType};
use tauri::tray::TrayIcon;
use tauri::utils::config::WindowEffectsConfig;
use tauri::window::{Color, Effect, EffectState, EffectsBuilder};
use tauri::{AppHandle, Theme, TitleBarStyle, WebviewWindow, Wry};
use tauri_plugin_decorum::WebviewWindowExt;

use super::{Builder, CursorSpace};
use crate::desktop::window::config::WindowConfig;
use crate::desktop::window::desktop_lyrics::mouse_through::HitRegion;

pub const HAS_SHELL_MATERIAL: bool = true;
pub const OWNS_SHELL_TINT: bool = false;
pub const CURSOR_SPACE: CursorSpace = CursorSpace::ScreenPoints;

pub fn browser_args() -> Option<String> {
    None
}

pub fn system_shell_effects(_dark: bool) -> Option<WindowEffectsConfig> {
    Some(vibrancy(Effect::Sidebar))
}

pub fn acrylic_effects(_color: Option<Color>) -> Option<WindowEffectsConfig> {
    Some(vibrancy(Effect::HudWindow))
}

/// The radius is also in `style/platform/webkit.scss`: AppKit rounds the effect, not the page.
fn vibrancy(effect: Effect) -> WindowEffectsConfig {
    EffectsBuilder::new()
        .effect(effect)
        .state(EffectState::FollowsWindowActiveState)
        .radius(12.0)
        .build()
}

pub fn app_menu(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    builder.menu(menu::build).on_menu_event(menu::on_event)
}

pub use terminate::install as install_quit_flush;

/// Lights the tray icon while the popup is open. `tray-icon` lights it on a right press and leaves
/// it lit: only a left release or a native menu puts it out there.
pub fn mark_tray_popup(tray: &TrayIcon, _popup: &WebviewWindow, open: bool) {
    let marked = tray.with_inner_tray_icon(move |tray| {
        let Some(item) = tray.ns_status_item() else {
            return;
        };
        // SAFETY: on the main thread; `button` is an `NSStatusBarButton`, or nil.
        unsafe {
            let button: Option<Retained<AnyObject>> = msg_send![&*item, button];
            if let Some(button) = button {
                let _: () = msg_send![&*button, highlight: open];
            }
        }
    });
    if let Err(e) = marked {
        log::warn!("Failed to highlight the tray icon: {e}");
    }
}

pub fn configure_builder<'a>(
    mut builder: Builder<'a>,
    app: &AppHandle,
    config: &WindowConfig,
) -> Builder<'a> {
    // A borderless NSWindow has no traffic lights at all, so the overlay titlebar
    // keeps the native frame and lays the web content under a hidden title.
    if config.use_overlay_titlebar {
        builder = builder
            .decorations(true)
            .title_bar_style(TitleBarStyle::Overlay)
            .hidden_title(true);
    }
    if let Some(configuration) = frame_rate::unlimited_configuration(app) {
        builder = builder.with_webview_configuration(configuration);
    }
    builder
}

pub fn dress_titlebar(window: &WebviewWindow, config: &WindowConfig) -> Result<(), String> {
    if config.use_overlay_titlebar {
        window
            .create_overlay_titlebar()
            .map_err(|e| e.to_string())?;
    }
    if let Some((x, y)) = config.traffic_lights_inset {
        window
            .set_traffic_lights_inset(x, y)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn after_effects(_window: &WebviewWindow, _config: &WindowConfig) -> Result<(), String> {
    Ok(())
}

pub fn apply_main_material(window: &WebviewWindow, dark: bool, _first: bool) -> Result<(), String> {
    window
        .set_theme(Some(if dark { Theme::Dark } else { Theme::Light }))
        .map_err(|e| e.to_string())?;
    window
        .set_effects(vibrancy(Effect::Sidebar))
        .map_err(|e| e.to_string())
}

pub fn reveal_main(window: &WebviewWindow, _dark: bool) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

pub fn cursor_position() -> Result<(i32, i32), String> {
    let source = CGEventSource::new(CGEventSourceStateID::CombinedSessionState)
        .map_err(|_| "Failed to create CGEventSource".to_string())?;
    let event = CGEvent::new(source).map_err(|_| "Failed to create CGEvent".to_string())?;
    let loc = event.location();
    Ok((loc.x as i32, loc.y as i32))
}

pub fn mouse_by_region() -> bool {
    false
}

pub fn take_mouse_in(_window: &WebviewWindow, _regions: Option<&[HitRegion]>) {}

/// The mouse as Core Graphics has it: neither call needs a permission or sees a key.
pub struct Mouse {
    presses: u32,
}

impl Mouse {
    pub fn new(_window: &WebviewWindow) -> Self {
        Self {
            presses: press_count(),
        }
    }

    /// Where the cursor is, and whether a button went down since the last read.
    pub fn read(&mut self) -> (Option<(f64, f64)>, bool) {
        let position = cursor_position().ok().map(|(x, y)| (x.into(), y.into()));
        let presses = press_count();
        let pressed = presses != self.presses;
        self.presses = presses;
        (position, pressed)
    }
}

/// Button presses since login. Counted, so a tap that is over between two reads is not missed.
fn press_count() -> u32 {
    [
        CGEventType::LeftMouseDown,
        CGEventType::RightMouseDown,
        CGEventType::OtherMouseDown,
    ]
    .into_iter()
    .map(|kind| {
        cg::CGEventSource::counter_for_event_type(
            cg::CGEventSourceStateID::CombinedSessionState,
            kind,
        )
    })
    .fold(0, u32::wrapping_add)
}
