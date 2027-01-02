//! Finds the cursor for the locked desktop lyrics.
//!
//! Locked, the window lets the mouse through, so its page gets no mouse events. A thread asks the
//! system where the cursor is and reports the region of the page under it. It reads the mouse
//! alone, and only while the lyrics are locked: a global input hook also gets every key, and
//! rdev's crashed the app on macOS as one was pressed (`LESSONS.md`, Desktop windows).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

use crate::desktop::window::platform::{self, CursorSpace};

/// How often the mouse is read while the lyrics are locked.
const POLL_INTERVAL: Duration = Duration::from_millis(16);

/// State shared between the mouse worker thread and Tauri commands.
pub struct MouseThroughState {
    /// Whether the global listener is currently running.
    pub listening: AtomicBool,
    /// Handle to the background thread so we can signal it to stop.
    pub stop_sender: Mutex<Option<mpsc::Sender<()>>>,
}

impl Default for MouseThroughState {
    fn default() -> Self {
        Self {
            listening: AtomicBool::new(false),
            stop_sender: Mutex::new(None),
        }
    }
}

/// A hit region defined by the frontend (logical coordinates relative to the
/// webview client area). The backend uses these to decide whether the cursor
/// is over an interactive element.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HitRegion {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Start following the mouse for a given window label.
///
/// Every [`POLL_INTERVAL`] a thread finds the registered hit region under the cursor (the first
/// that holds it) and, when that changes, emits its id (`null` for none) as `mouse-through-state`,
/// and on a mouse-button press inside a region emits that region's id as `mouse-through-press`.
/// The frontend decides which regions take the mouse (`setIgnoreCursorEvents(false)`) and which
/// only show something while clicks still pass through. Under `platform::mouse_by_region` the
/// system gives the window the mouse in the regions and nowhere else.
pub fn start_mouse_through(
    app: &AppHandle,
    label: &str,
    regions: Vec<HitRegion>,
) -> Result<(), String> {
    let window = app
        .get_webview_window(label)
        .ok_or_else(|| format!("Window '{}' not found", label))?;

    // If already listening for this window, stop first to avoid duplicates.
    stop_mouse_through(app, label)?;

    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    platform::take_mouse_in(&window, Some(&regions));
    // Store initial regions in the global registry so the worker thread
    // can read them on its first iteration.
    if let Some(registry) = app.try_state::<HitRegionRegistry>() {
        let mut guard = registry.0.lock().unwrap();
        guard.clear();
        guard.extend(regions);
    }

    let app_handle = app.clone();
    let label_owned = label.to_owned();

    thread::spawn(move || {
        let mut mouse = platform::Mouse::new(&window);
        let mut last_position = None;
        let mut last_hit: Option<Option<String>> = None;

        while let Err(RecvTimeoutError::Timeout) = stop_rx.recv_timeout(POLL_INTERVAL) {
            let Some(window) = app_handle.get_webview_window(&label_owned) else {
                break;
            };
            let (position, pressed) = mouse.read();

            if last_position != Some(position) {
                last_position = Some(position);
                let hit = position.and_then(|at| hit_region(&app_handle, &window, at));

                // Only emit when the region changes to reduce IPC traffic.
                if last_hit.as_ref() != Some(&hit) {
                    let _ = app_handle.emit_to(&label_owned, "mouse-through-state", &hit);
                    last_hit = Some(hit);
                }
            }
            if let (true, Some(Some(id))) = (pressed, &last_hit) {
                let _ = app_handle.emit_to(&label_owned, "mouse-through-press", id);
            }
        }
    });

    // Store the stop sender so `stop_mouse_through` can signal termination.
    if let Some(state) = app.try_state::<MouseThroughState>() {
        let mut guard = state.stop_sender.lock().unwrap();
        *guard = Some(stop_tx);
        state.listening.store(true, Ordering::SeqCst);
    }

    Ok(())
}

/// Stop following the mouse.
pub fn stop_mouse_through(app: &AppHandle, label: &str) -> Result<(), String> {
    if let Some(state) = app.try_state::<MouseThroughState>() {
        let mut guard = state.stop_sender.lock().unwrap();
        if let Some(tx) = guard.take() {
            let _ = tx.send(());
        }
        state.listening.store(false, Ordering::SeqCst);
    }
    if let Some(window) = app.get_webview_window(label) {
        platform::take_mouse_in(&window, None);
    }
    Ok(())
}

/// Update the hit regions without restarting the listener.
pub fn update_hit_regions(
    app: &AppHandle,
    label: &str,
    regions: Vec<HitRegion>,
) -> Result<(), String> {
    if let Some(state) = app.try_state::<MouseThroughState>() {
        if !state.listening.load(Ordering::SeqCst) {
            return Err("Mouse through listener is not running".into());
        }
    }

    if let Some(window) = app.get_webview_window(label) {
        platform::take_mouse_in(&window, Some(&regions));
    }
    if let Some(registry) = app.try_state::<HitRegionRegistry>() {
        let mut guard = registry.0.lock().unwrap();
        guard.clear();
        guard.extend(regions);
    }

    Ok(())
}

/// Registry for hit regions, keyed by nothing (single-window assumption for
/// desktop lyrics). If multiple transparent windows need this, extend to a
/// HashMap<String, Vec<HitRegion>>.
pub struct HitRegionRegistry(pub Mutex<Vec<HitRegion>>);

impl Default for HitRegionRegistry {
    fn default() -> Self {
        Self(Mutex::new(Vec::new()))
    }
}

/// The id of the first hit region under the cursor, if any.
fn hit_region(app: &AppHandle, window: &WebviewWindow, at: (f64, f64)) -> Option<String> {
    let inner_pos = window.inner_position().ok()?;
    let size = window.inner_size().ok()?;
    let scale = window.scale_factor().ok()?;

    let (cx, cy) = client_point(at, platform::CURSOR_SPACE, inner_pos, scale);
    let size = size.to_logical::<f64>(scale);

    // If outside the window client area entirely, treat as outside.
    if cx < 0.0 || cy < 0.0 || cx > size.width || cy > size.height {
        return None;
    }

    let registry = app.try_state::<HitRegionRegistry>()?;
    let regions = registry.0.lock().unwrap();
    regions
        .iter()
        .find(|r| cx >= r.x && cx <= r.x + r.width && cy >= r.y && cy <= r.y + r.height)
        .map(|r| r.id.clone())
}

/// The cursor in the window's client CSS pixels, the unit the regions come in.
fn client_point(
    (x, y): (f64, f64),
    space: CursorSpace,
    inner: PhysicalPosition<i32>,
    scale: f64,
) -> (f64, f64) {
    let origin = inner.to_logical::<f64>(scale);
    match space {
        CursorSpace::ScreenPixels => (x / scale - origin.x, y / scale - origin.y),
        CursorSpace::ScreenPoints => (x - origin.x, y - origin.y),
        CursorSpace::Window => (x, y),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_scaled_window_is_hit_tested_in_css_pixels() {
        // 800 CSS px wide at 150% from physical (300, 200), the cursor just inside its right edge:
        // it must land near CSS x 800, not past a region `window.innerWidth` wide.
        let inner = PhysicalPosition::new(300, 200);
        for (space, at) in [
            (CursorSpace::ScreenPixels, (1499.0, 230.0)),
            (CursorSpace::ScreenPoints, (999.333, 153.333)),
            (CursorSpace::Window, (799.333, 20.0)),
        ] {
            let (x, y) = client_point(at, space, inner, 1.5);
            assert!((x - 799.333).abs() < 0.01 && (y - 20.0).abs() < 0.01, "{x}, {y}");
        }
    }
}
