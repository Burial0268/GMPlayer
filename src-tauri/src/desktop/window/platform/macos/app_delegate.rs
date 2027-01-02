//! AppKit asks the app's delegate for some things that tao's does not answer. The answers are added
//! to its class at run time.

use std::ffi::CStr;

use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{class, msg_send, rc::Retained};

/// # Safety
/// On the main thread, once the app has its delegate. `types` must be the encoding of `answer`.
pub unsafe fn add_method(question: Sel, answer: Imp, types: &CStr) {
    // SAFETY: as the caller promises.
    let added = unsafe {
        let delegate: Option<Retained<AnyObject>> = msg_send![&*application(), delegate];
        delegate.is_some_and(|delegate| {
            objc2::ffi::class_addMethod(
                (delegate.class() as *const AnyClass).cast_mut(),
                question,
                answer,
                types.as_ptr(),
            )
            .as_bool()
        })
    };
    if !added {
        log::warn!("The app delegate already answers {question}");
    }
}

pub fn application() -> Retained<AnyObject> {
    // SAFETY: `NSApplication` always has its shared instance here.
    unsafe { msg_send![class!(NSApplication), sharedApplication] }
}
