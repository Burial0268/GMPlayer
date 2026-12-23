//! macOS: vibrancy behind the page, the native frame and traffic lights over it.

mod frame_rate;
#[path = "../no_webview_memory.rs"]
pub mod webview_memory;

use core_graphics::event::CGEvent;
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use tauri::utils::config::WindowEffectsConfig;
use tauri::window::{Color, Effect, EffectState, EffectsBuilder};
use tauri::{AppHandle, Theme, TitleBarStyle, WebviewWindow};
use tauri_plugin_decorum::WebviewWindowExt;

use super::Builder;
use crate::desktop::window::config::WindowConfig;

pub const HAS_SHELL_MATERIAL: bool = true;
pub const OWNS_SHELL_TINT: bool = false;
pub const CURSOR_HOOK_IN_POINTS: bool = true;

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
