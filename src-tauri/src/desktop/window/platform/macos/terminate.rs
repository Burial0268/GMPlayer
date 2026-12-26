//! ⌘Q, Quit in the Dock and logging out all send `terminate:`, no signal. tao answers only
//! `applicationWillTerminate:`, too late for the page, which could reply only through the thread
//! that is by then ending the process. AppKit asks one question before that, answered here.

use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{class, msg_send, rc::Retained, sel};
use std::sync::OnceLock;
use tauri::AppHandle;

use crate::desktop::window::commands::flush_main_page;

static APP: OnceLock<AppHandle> = OnceLock::new();

/// AppKit keeps its run loop turning until `replyToApplicationShouldTerminate:`.
const NS_TERMINATE_LATER: usize = 2;

pub fn install(app: &AppHandle) {
    let _ = APP.set(app.clone());
    // SAFETY: on the main thread, in `setup`; the encoding is that of `should_terminate`.
    let added = unsafe {
        let delegate: Option<Retained<AnyObject>> = msg_send![&*application(), delegate];
        delegate.is_some_and(|delegate| {
            objc2::ffi::class_addMethod(
                (delegate.class() as *const AnyClass).cast_mut(),
                sel!(applicationShouldTerminate:),
                std::mem::transmute::<extern "C-unwind" fn(_, _, _) -> _, Imp>(should_terminate),
                c"Q@:@".as_ptr(),
            )
            .as_bool()
        })
    };
    if !added {
        log::warn!("The app delegate already answers applicationShouldTerminate:");
    }
}

extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: &AnyObject) -> usize {
    tauri::async_runtime::spawn(async {
        let Some(app) = APP.get() else {
            return;
        };
        // Bounded, so a page that hangs cannot hold up a logout.
        flush_main_page(app).await;
        let _ = app.run_on_main_thread(|| {
            // SAFETY: on the main thread.
            unsafe { msg_send![&*application(), replyToApplicationShouldTerminate: true] }
        });
    });
    NS_TERMINATE_LATER
}

fn application() -> Retained<AnyObject> {
    // SAFETY: `NSApplication` always has its shared instance here.
    unsafe { msg_send![class!(NSApplication), sharedApplication] }
}
