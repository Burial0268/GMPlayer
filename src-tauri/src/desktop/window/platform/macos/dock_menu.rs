//! The menu of the Dock icon. macOS adds its own items (windows, Options, Quit) around ours.

use std::ffi::c_void;
use std::sync::atomic::{AtomicPtr, Ordering};

use muda::{ContextMenu, Menu, MenuItem, PredefinedMenuItem};
use objc2::runtime::{AnyObject, Imp, Sel};
use objc2::sel;

use super::{app_delegate, menu};

static MENU: AtomicPtr<c_void> = AtomicPtr::new(std::ptr::null_mut());

/// Through `muda`, which Tauri's own menus are made of but which it gives no `NSMenu` out of. It
/// reports a press of these items to Tauri's handler too, so `menu::on_event` answers them.
pub fn install() -> muda::Result<()> {
    let chinese = menu::is_chinese();
    // The Dock may ask for as long as the app runs.
    let dock: &'static Menu = Box::leak(Box::new(Menu::new()));
    for (index, group) in [menu::TRANSPORT, menu::SONG, menu::WINDOWS]
        .iter()
        .enumerate()
    {
        if index > 0 {
            dock.append(&PredefinedMenuItem::separator())?;
        }
        for (id, zh, en) in *group {
            let text = if chinese { zh } else { en };
            dock.append(&MenuItem::with_id(*id, text, true, None))?;
        }
    }
    MENU.store(dock.ns_menu(), Ordering::Release);

    // SAFETY: on the main thread, in `setup`; the encoding is that of `dock_menu`.
    unsafe {
        app_delegate::add_method(
            sel!(applicationDockMenu:),
            std::mem::transmute::<extern "C-unwind" fn(_, _, _) -> _, Imp>(dock_menu),
            c"@@:@",
        );
    }
    Ok(())
}

extern "C-unwind" fn dock_menu(_: &AnyObject, _: Sel, _: &AnyObject) -> *mut c_void {
    MENU.load(Ordering::Acquire)
}
