// Prevents an additional console window on Windows, DO NOT REMOVE!! Not in release alone: a dev
// build would get one every time that Explorer starts it, as it does for a Jump List item.
#![windows_subsystem = "windows"]

fn main() {
    // A dev build still writes to the terminal it was started from. Without one this fails.
    #[cfg(all(windows, debug_assertions))]
    let _ = unsafe {
        use windows::Win32::System::Console::{ATTACH_PARENT_PROCESS, AttachConsole};
        AttachConsole(ATTACH_PARENT_PROCESS)
    };

    gmplayer_lib::run();
}
