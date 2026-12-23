use std::path::PathBuf;

use tauri::{AppHandle, Runtime};
use tauri_plugin_dialog::DialogExt;

use crate::download::config;

pub const REQUIRES_PICK: bool = false;

pub fn default_directory<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(config::default_path(app))
}

pub async fn pick_dir<R: Runtime>(app: &AppHandle<R>) -> Result<Option<(String, String)>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |picked| {
        let _ = tx.send(picked);
    });
    let picked = rx.await.map_err(|_| "folder dialog was dropped".to_string())?;
    let Some(path) = picked else { return Ok(None) };
    let path = path
        .into_path()
        .map_err(|e| format!("folder dialog returned an unusable path: {e}"))?;
    let label = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("")
        .to_string();
    let dir = path.to_string_lossy().to_string();
    let label = if label.is_empty() { dir.clone() } else { label };
    Ok(Some((dir, label)))
}
