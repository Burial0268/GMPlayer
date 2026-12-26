//! Linux and the other desktops: a plain window, with no material of ours behind the page.

use std::sync::mpsc;

use gtk::cairo::{RectangleInt, Region};
use gtk::gdk::ModifierType;
use gtk::prelude::*;
use tauri::tray::TrayIcon;
use tauri::utils::config::WindowEffectsConfig;
use tauri::window::Color;
use tauri::{AppHandle, Theme, WebviewWindow, Wry};

use super::{Builder, CursorSpace};
use crate::desktop::linux_graphics::is_wayland_session;
use crate::desktop::window::config::WindowConfig;
use crate::desktop::window::desktop_lyrics::mouse_through::HitRegion;

#[path = "no_webview_memory.rs"]
pub mod webview_memory;

pub const HAS_SHELL_MATERIAL: bool = false;
pub const OWNS_SHELL_TINT: bool = false;
pub const CURSOR_SPACE: CursorSpace = CursorSpace::Window;

pub fn browser_args() -> Option<String> {
    None
}

pub fn system_shell_effects(_dark: bool) -> Option<WindowEffectsConfig> {
    None
}

pub fn acrylic_effects(_color: Option<Color>) -> Option<WindowEffectsConfig> {
    None
}

pub fn app_menu(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    builder
}

pub fn install_quit_flush(_app: &AppHandle) {}

pub fn mark_tray_popup(_tray: &TrayIcon, _popup: &WebviewWindow, _open: bool) {}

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

/// Under Wayland, and so under XWayland, a program learns nothing about a cursor that is not over
/// its own windows. The window then has to take the mouse in its buttons to know of it at all.
pub fn mouse_by_region() -> bool {
    is_wayland_session()
}

/// Under [`mouse_by_region`], gives the window the mouse in `regions` and lets it through everywhere
/// else; `None` takes it everywhere again.
pub fn take_mouse_in(window: &WebviewWindow, regions: Option<&[HitRegion]>) {
    if !mouse_by_region() {
        return;
    }
    let rectangles = regions.map(|regions| regions.iter().map(covering).collect::<Vec<_>>());
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(window) = target.gtk_window() else {
            return;
        };
        let region = rectangles.map(|rectangles| Region::create_rectangles(&rectangles));
        window.input_shape_combine_region(region.as_ref());
        // Wayland takes the region up with the window's next frame, and a paused page draws none.
        window.queue_draw();
    });
}

/// The whole pixels a region touches.
fn covering(region: &HitRegion) -> RectangleInt {
    let (x, y) = (region.x.floor(), region.y.floor());
    RectangleInt::new(
        x as i32,
        y as i32,
        ((region.x + region.width).ceil() - x) as i32,
        ((region.y + region.height).ceil() - y) as i32,
    )
}

/// The mouse as GDK has it, asked on the main thread, where GTK lives.
pub struct Mouse {
    window: WebviewWindow,
    held: bool,
}

impl Mouse {
    pub fn new(window: &WebviewWindow) -> Self {
        let mut mouse = Self {
            window: window.clone(),
            held: false,
        };
        mouse.read();
        mouse
    }

    /// Where the cursor is, and whether a button went down since the last read.
    pub fn read(&mut self) -> (Option<(f64, f64)>, bool) {
        let (sender, receiver) = mpsc::channel();
        let window = self.window.clone();
        let _ = self.window.run_on_main_thread(move || {
            let _ = sender.send(pointer_in(&window));
        });
        let pointer = receiver.recv().ok().flatten();
        let held = pointer.is_some_and(|(_, held)| held);
        let pressed = held && !self.held;
        self.held = held;
        (pointer.map(|(position, _)| position), pressed)
    }
}

/// The pointer relative to `window`, and whether a button is down. `None` when it is not over the
/// window and the system does not say where it is.
fn pointer_in(window: &WebviewWindow) -> Option<((f64, f64), bool)> {
    let surface = window.gtk_window().ok()?.window()?;
    let pointer = surface.display().default_seat()?.pointer()?;
    if mouse_by_region() && pointer.window_at_position().0?.toplevel() != surface {
        return None;
    }
    let (_, x, y, state) = surface.device_position_double(&pointer);
    let buttons =
        ModifierType::BUTTON1_MASK | ModifierType::BUTTON2_MASK | ModifierType::BUTTON3_MASK;
    Some(((x, y), state.intersects(buttons)))
}
