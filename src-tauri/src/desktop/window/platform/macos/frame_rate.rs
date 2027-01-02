//! WebKit holds page-driven animation (`requestAnimationFrame`, JS springs) near 60 fps on macOS,
//! whatever the display runs at. The preference that lifts it is private, so it is looked up at run
//! time: a macOS without it keeps the limit. WebKit does not act on a later change, so it has to be
//! in the configuration the web view is created with.

use objc2::{ClassType, MainThreadMarker, msg_send, rc::Retained, runtime::AnyObject, sel};
use objc2_foundation::{NSArray, NSString, ns_string};
use objc2_web_kit::{WKPreferences, WKWebViewConfiguration};
use std::sync::mpsc;
use tauri::AppHandle;

/// Carries the configuration from the main thread, the only one that may build it, to the window
/// builder, which hands it back to the main thread.
struct Handover(Retained<WKWebViewConfiguration>);
// SAFETY: between the two the configuration is only moved, never used.
unsafe impl Send for Handover {}

/// A web view configuration without the 60 fps limit, or `None` where it cannot be lifted.
pub fn unlimited_configuration(app: &AppHandle) -> Option<Retained<WKWebViewConfiguration>> {
    let (tx, rx) = mpsc::channel();
    // Runs in place when this already is the main thread.
    app.run_on_main_thread(move || {
        let _ = tx.send(build().map(Handover));
    })
    .ok()?;
    let configuration = rx.recv().ok().flatten();
    if configuration.is_none() {
        log::warn!("WebKit has no frame rate preference here; pages stay near 60 fps");
    }
    configuration.map(|handover| handover.0)
}

fn build() -> Option<Retained<WKWebViewConfiguration>> {
    let class = WKPreferences::class();
    class.class_method(sel!(_features))?;
    class.instance_method(sel!(_setEnabled:forFeature:))?;
    let configuration = unsafe { WKWebViewConfiguration::new(MainThreadMarker::new()?) };
    // SAFETY: both selectors were just found; `_features` returns `NSArray<_WKFeature *>`, whose
    // elements have a string `key`.
    unsafe {
        let features: Retained<NSArray<AnyObject>> = msg_send![class, _features];
        let limit = features.iter().find(|feature| {
            let key: Retained<NSString> = msg_send![&**feature, key];
            key.isEqualToString(ns_string!("PreferPageRenderingUpdatesNear60FPSEnabled"))
        })?;
        let preferences = configuration.preferences();
        let _: () = msg_send![&preferences, _setEnabled: false, forFeature: &*limit];
    }
    Some(configuration)
}
