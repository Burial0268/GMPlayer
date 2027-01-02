use tauri::utils::config::WindowEffectsConfig;
use tauri::window::Color;
use tauri::Manager;

use super::{config::WindowConfig, platform};

pub fn build_window_effects(effect: &str, color: Option<Color>) -> Option<WindowEffectsConfig> {
    match effect {
        "system-shell" => platform::system_shell_effects(false),
        "acrylic" => platform::acrylic_effects(color),
        _ => None,
    }
}

pub fn set_effect_color(
    app: &tauri::AppHandle,
    label: &str,
    r: u8,
    g: u8,
    b: u8,
    a: u8,
) -> Result<(), String> {
    let window = app
        .get_webview_window(label)
        .ok_or_else(|| format!("Window '{}' not found", label))?;
    if let Some(effect_name) =
        WindowConfig::from_label(label).and_then(|preset| preset.window_effect)
    {
        if platform::OWNS_SHELL_TINT && effect_name == "system-shell" {
            return Ok(());
        }
        if let Some(effects) = build_window_effects(&effect_name, Some(Color(r, g, b, a))) {
            window.set_effects(effects).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
