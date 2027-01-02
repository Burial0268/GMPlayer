//! macOS: Liquid Glass behind the page, the native frame and traffic lights over it.

mod app_delegate;
mod dock_menu;
mod frame_rate;
mod menu;
mod terminate;
#[path = "../no_webview_memory.rs"]
pub mod webview_memory;

use core_graphics::event::CGEvent;
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use objc2::{available, msg_send, rc::Retained, runtime::AnyObject};
use objc2_core_graphics::{self as cg, CGEventType};
use tauri::tray::TrayIcon;
use tauri::utils::config::WindowEffectsConfig;
use tauri::window::{Color, Effect, EffectState, EffectsBuilder};
use tauri::{AppHandle, Theme, TitleBarStyle, WebviewWindow, Wry};

use super::{Builder, CursorSpace};
use crate::desktop::window::config::WindowConfig;
use crate::desktop::window::desktop_lyrics::mouse_through::HitRegion;

pub const HAS_SHELL_MATERIAL: bool = true;
pub const OWNS_SHELL_TINT: bool = false;
pub const CURSOR_SPACE: CursorSpace = CursorSpace::ScreenPoints;

/// Of the windows without a system frame. Also in `style/platform/webkit.scss`, for the page's own
/// border.
const POPUP_RADIUS: f64 = 12.0;

pub fn browser_args() -> Option<String> {
    None
}

pub fn system_shell_effects(_dark: bool) -> Option<WindowEffectsConfig> {
    Some(shell_glass())
}

pub fn acrylic_effects(_color: Option<Color>) -> Option<WindowEffectsConfig> {
    Some(glass(Effect::HudWindow, POPUP_RADIUS))
}

/// The radius is the one the frame has, or the glass' bright edge breaks at the corners. macOS 26
/// gives 16 to an app built with its SDK, as the releases are.
fn shell_glass() -> WindowEffectsConfig {
    let radius = if available!(macos = 26.0) { 16.0 } else { 12.0 };
    glass(Effect::Sidebar, radius)
}

/// The material of the system's own menus since macOS 26. Tauri takes `older` on the systems before.
fn glass(older: Effect, radius: f64) -> WindowEffectsConfig {
    EffectsBuilder::new()
        .effect(Effect::LiquidGlassRegular)
        .effect(older)
        .state(EffectState::FollowsWindowActiveState)
        .radius(radius)
        .build()
}

pub fn configure_app(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    builder.menu(menu::build).on_menu_event(menu::on_event)
}

pub fn install(app: &AppHandle) {
    terminate::install(app);
    if let Err(e) = dock_menu::install() {
        log::warn!("Failed to build the Dock menu: {e}");
    }
}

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

/// Rounds the content of a window without a system frame. The system takes the shape of the outline
/// and the shadow from it, and under glass alone draws both square.
pub fn after_effects(window: &WebviewWindow, _config: &WindowConfig) -> Result<(), String> {
    let rounded = window.clone();
    window
        .run_on_main_thread(move || {
            let Ok(content) = rounded.ns_view() else {
                return;
            };
            // SAFETY: on the main thread; the window's content view, which has a layer once it
            // wants one.
            unsafe {
                let content = &*content.cast::<AnyObject>();
                let _: () = msg_send![content, setWantsLayer: true];
                let layer: Retained<AnyObject> = msg_send![content, layer];
                let _: () = msg_send![&*layer, setCornerRadius: POPUP_RADIUS];
                let _: () = msg_send![&*layer, setMasksToBounds: true];
            }
        })
        .map_err(|e| e.to_string())
}

pub fn apply_main_material(window: &WebviewWindow, dark: bool, _first: bool) -> Result<(), String> {
    window
        .set_theme(Some(if dark { Theme::Dark } else { Theme::Light }))
        .map_err(|e| e.to_string())?;
    window.set_effects(shell_glass()).map_err(|e| e.to_string())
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
