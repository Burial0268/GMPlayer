use std::sync::Weak;

use tauri::{AppHandle, Runtime};

use crate::media::{MediaCommand, MediaSessionBridge};

pub async fn apply<R: Runtime>(
    _app: &AppHandle<R>,
    _command: MediaCommand,
    _bridge: &Weak<MediaSessionBridge>,
) -> Result<(), String> {
    // iOS is not wired up in either direction: nothing pushes state here,
    // so the Swift plugin never creates a session and its remote-command
    // targets can never fire. Wiring the push half is what would make
    // `install_controls` worth extending to `cfg(mobile)`.
    Ok(())
}
