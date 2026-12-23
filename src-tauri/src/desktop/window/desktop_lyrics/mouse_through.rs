//! Desktop lyrics transparent-through mouse tracking.
//!
//! Uses a global mouse listener (via rdev) running in a background thread to
//! detect when the cursor is over interactive DOM elements. When the window
//! is in locked mode with `setIgnoreCursorEvents(true)`, mouse events are not
//! delivered to the webview. This module bridges that gap by tracking the
//! global cursor position and toggling click-through dynamically based on
//! whether the cursor is inside user-defined hit regions.
//!
//! The approach is adapted from:
//! https://github.com/codecnmc/tauri2-transparent-through

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Runtime};

use crate::desktop::window::platform;

// ── Global rdev hook singleton ──────────────────────────────────────
//
// `rdev::listen` blocks forever and has no shutdown API, so its thread (an
// OS-level mouse hook) is permanent once started. It MUST therefore be
// process-wide: spawning one per `start_mouse_through` call would leak a
// permanent hook thread on every lock toggle, with per-mouse-move CPU cost
// growing linearly for the rest of the session.
//
// The hook publishes the latest cursor position into atomic slots; the
// stoppable per-session poller threads read from there.

static RDEV_HOOK_STARTED: AtomicBool = AtomicBool::new(false);
/// Monotonic move counter — lets pollers skip work when the cursor is idle.
static MOUSE_MOVE_SEQ: AtomicU64 = AtomicU64::new(0);
static MOUSE_X_BITS: AtomicU64 = AtomicU64::new(0);
static MOUSE_Y_BITS: AtomicU64 = AtomicU64::new(0);
/// Monotonic button-press counter.
static MOUSE_PRESS_SEQ: AtomicU64 = AtomicU64::new(0);

fn ensure_global_mouse_hook() {
    if RDEV_HOOK_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let spawned = thread::Builder::new()
        .name("mouse-through-hook".into())
        .spawn(|| {
            let callback = |event: rdev::Event| match event.event_type {
                rdev::EventType::MouseMove { x, y } => {
                    MOUSE_X_BITS.store(x.to_bits(), Ordering::Relaxed);
                    MOUSE_Y_BITS.store(y.to_bits(), Ordering::Relaxed);
                    MOUSE_MOVE_SEQ.fetch_add(1, Ordering::Release);
                }
                rdev::EventType::ButtonPress(_) => {
                    MOUSE_PRESS_SEQ.fetch_add(1, Ordering::Release);
                }
                _ => {}
            };
            if rdev::listen(callback).is_err() {
                // Hook failed to install (e.g. missing permissions) — allow a
                // later start to retry instead of wedging the feature.
                RDEV_HOOK_STARTED.store(false, Ordering::SeqCst);
            }
        });
    if spawned.is_err() {
        RDEV_HOOK_STARTED.store(false, Ordering::SeqCst);
    }
}

fn read_latest_mouse_pos(last_seen_seq: &mut u64) -> Option<(f64, f64)> {
    let seq = MOUSE_MOVE_SEQ.load(Ordering::Acquire);
    if seq == 0 || seq == *last_seen_seq {
        return None;
    }
    *last_seen_seq = seq;
    Some((
        f64::from_bits(MOUSE_X_BITS.load(Ordering::Relaxed)),
        f64::from_bits(MOUSE_Y_BITS.load(Ordering::Relaxed)),
    ))
}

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

/// Start the global mouse listener for a given window label.
///
/// The listener runs in a dedicated thread, receiving global mouse coordinates
/// from `rdev::listen`. Every ~16ms it finds the registered hit region under
/// the cursor (the first that holds it) and, when that changes, emits its id
/// (`null` for none) as `mouse-through-state`, and on a mouse-button press
/// inside a region emits that region's id as `mouse-through-press`. The
/// frontend decides which regions take the mouse (`setIgnoreCursorEvents(false)`)
/// and which only show something while clicks still pass through.
///
/// # Platform notes
/// - **Windows / macOS / Linux**: `rdev::listen` captures global mouse moves.
/// - On Windows, `rdev` may require running with UI access for some apps.
pub fn start_mouse_through<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    regions: Vec<HitRegion>,
) -> Result<(), String> {
    let _window = app
        .get_webview_window(label)
        .ok_or_else(|| format!("Window '{}' not found", label))?;

    // If already listening for this window, stop first to avoid duplicates.
    stop_mouse_through(app, label)?;

    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    // Store initial regions in the global registry so the worker thread
    // can read them on its first iteration.
    if let Some(registry) = app.try_state::<HitRegionRegistry>() {
        let mut guard = registry.0.lock().unwrap();
        guard.clear();
        guard.extend(regions);
    }

    let app_handle = app.clone();
    let label_owned = label.to_owned();

    // Install (or reuse) the process-wide rdev hook, then spawn the stoppable
    // poller for this session.
    ensure_global_mouse_hook();
    let poller_thread = thread::spawn(move || {
        let rdev_stop = stop_rx;
        let mut last_emit = Instant::now();
        let mut last_hit: Option<Option<String>> = None;
        let mut last_seen_seq = 0u64;
        let mut last_press_seq = MOUSE_PRESS_SEQ.load(Ordering::Acquire);

        loop {
            // Check stop signal (non-blocking).
            if rdev_stop.try_recv().is_ok() {
                break;
            }

            // Throttle to ~60 FPS (16ms); skip entirely while the cursor is idle.
            if last_emit.elapsed() >= Duration::from_millis(16) {
                if let Some((gx, gy)) = read_latest_mouse_pos(&mut last_seen_seq) {
                    let hit = hit_region(&app_handle, &label_owned, gx, gy);

                    // Only emit when the region changes to reduce IPC traffic.
                    if last_hit.as_ref() != Some(&hit) {
                        let _ = app_handle.emit_to(&label_owned, "mouse-through-state", &hit);
                        last_hit = Some(hit);
                    }
                }
                let press_seq = MOUSE_PRESS_SEQ.load(Ordering::Acquire);
                if press_seq != last_press_seq {
                    last_press_seq = press_seq;
                    if let Some(Some(id)) = &last_hit {
                        let _ = app_handle.emit_to(&label_owned, "mouse-through-press", id);
                    }
                }
                last_emit = Instant::now();
            }

            thread::sleep(Duration::from_millis(4));
        }
    });

    // Store the stop sender so `stop_mouse_through` can signal termination.
    if let Some(state) = app.try_state::<MouseThroughState>() {
        let mut guard = state.stop_sender.lock().unwrap();
        *guard = Some(stop_tx);
        state.listening.store(true, Ordering::SeqCst);
    }

    // Detach the thread; it will clean itself up when stopped.
    let _ = poller_thread;

    Ok(())
}

/// Stop the global mouse listener.
pub fn stop_mouse_through<R: Runtime>(app: &AppHandle<R>, _label: &str) -> Result<(), String> {
    if let Some(state) = app.try_state::<MouseThroughState>() {
        let mut guard = state.stop_sender.lock().unwrap();
        if let Some(tx) = guard.take() {
            let _ = tx.send(());
        }
        state.listening.store(false, Ordering::SeqCst);
    }
    Ok(())
}

/// Update the hit regions without restarting the listener.
pub fn update_hit_regions<R: Runtime>(
    app: &AppHandle<R>,
    _label: &str,
    regions: Vec<HitRegion>,
) -> Result<(), String> {
    if let Some(state) = app.try_state::<MouseThroughState>() {
        if !state.listening.load(Ordering::SeqCst) {
            return Err("Mouse through listener is not running".into());
        }
    }

    // The regions are stored in an Arc<Mutex<_>> shared with the worker thread.
    // We need to locate that Arc. Since we don't have a global registry here,
    // we emit an event to the frontend and let it restart with new regions,
    // or we can store regions in a separate managed state.
    // For simplicity, we store regions in a separate managed state map.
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

/// The id of the first hit region under the global coordinate (gx, gy), if any.
///
/// The global coordinate is translated into the webview's client coordinate
/// space using the window's inner position.
fn hit_region<R: Runtime>(app: &AppHandle<R>, label: &str, gx: f64, gy: f64) -> Option<String> {
    let window = app.get_webview_window(label)?;
    let inner_pos = window.inner_position().ok()?;
    let size = window.inner_size().ok()?;
    let scale = window.scale_factor().ok()?;

    let (cx, cy) = client_point(gx, gy, inner_pos, scale);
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

/// The hook's global cursor position in the window's client CSS pixels, the unit the regions come
/// in. rdev reports physical pixels, except on macOS, where `CGEvent::location` is in points.
fn client_point(gx: f64, gy: f64, inner: PhysicalPosition<i32>, scale: f64) -> (f64, f64) {
    let origin = inner.to_logical::<f64>(scale);
    let unit = if platform::CURSOR_HOOK_IN_POINTS { 1.0 } else { scale };
    let (gx, gy) = (gx / unit, gy / unit);
    (gx - origin.x, gy - origin.y)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(not(target_os = "macos"))]
    fn a_scaled_window_is_hit_tested_in_css_pixels() {
        // 800 CSS px wide at 150% from (300, 200): the right edge is physical x 1500, so a cursor
        // just inside it must land near CSS x 800, not past a region `window.innerWidth` wide.
        let (x, y) = client_point(1499.0, 230.0, PhysicalPosition::new(300, 200), 1.5);
        assert!((x - 799.333).abs() < 0.01 && (y - 20.0).abs() < 0.01, "{x}, {y}");
    }
}
