use std::collections::HashSet;
use std::path::PathBuf;

use tauri::{AppHandle, Runtime};
use tauri_plugin_dialog::DialogExt;

use crate::local::model::LocalSource;
use crate::local::scan;

pub async fn pick_directory<R: Runtime>(app: &AppHandle<R>) -> Result<Option<(String, String)>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |picked| {
        let _ = tx.send(picked);
    });
    let picked = rx.await.map_err(|_| "folder dialog was dropped".to_string())?;
    let Some(path) = picked else { return Ok(None) };
    let path = path
        .into_path()
        .map_err(|e| format!("folder dialog returned an unusable path: {e}"))?;
    let display_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("")
        .to_string();
    let locator = path.to_string_lossy().to_string();
    let display_name = if display_name.is_empty() {
        locator.clone()
    } else {
        display_name
    };
    Ok(Some((locator, display_name)))
}

pub async fn pick_files<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Audio", scan::AUDIO_EXTENSIONS)
        .pick_files(move |picked| {
            let _ = tx.send(picked);
        });
    let picked = rx.await.map_err(|_| "file dialog was dropped".to_string())?;
    Ok(picked
        .unwrap_or_default()
        .into_iter()
        .filter_map(|path| path.into_path().ok())
        .map(|path| path.to_string_lossy().to_string())
        .collect())
}

pub async fn pick_playlist_file<R: Runtime>(app: &AppHandle<R>) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("M3U", &["m3u", "m3u8"])
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });
    let picked = rx.await.map_err(|_| "file dialog was dropped".to_string())?;
    match picked {
        Some(path) => Ok(Some(
            path.into_path()
                .map_err(|e| format!("file dialog returned an unusable path: {e}"))?
                .to_string_lossy()
                .to_string(),
        )),
        None => Ok(None),
    }
}

pub async fn pick_save_path<R: Runtime>(
    app: &AppHandle<R>,
    name: &str,
) -> Result<Option<PathBuf>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(format!("{name}.m3u8"))
        .add_filter("M3U", &["m3u8", "m3u"])
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });
    let picked = rx.await.map_err(|_| "save dialog was dropped".to_string())?;
    match picked {
        Some(path) => Ok(Some(
            path.into_path()
                .map_err(|e| format!("save dialog returned an unusable path: {e}"))?,
        )),
        None => Ok(None),
    }
}

pub async fn pick_lyric_file<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Option<(String, String)>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Lyrics", &["lrc", "yrc", "qrc", "eslrc", "ttml"])
        .pick_file(move |picked| {
            let _ = tx.send(picked);
        });
    let picked = rx.await.map_err(|_| "file dialog was dropped".to_string())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| format!("file dialog returned an unusable path: {e}"))?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    // Lyrics are text, but not necessarily UTF-8 — plenty of older LRC files are
    // GBK. Reading lossily keeps a mostly-correct import instead of refusing one.
    let bytes = std::fs::read(&path).map_err(|e| format!("could not read the lyric file: {e}"))?;
    Ok(Some((name, String::from_utf8_lossy(&bytes).to_string())))
}

/// Desktop sources are paths: no grant to list, give back or read through.
pub fn persisted_grants<R: Runtime>(_app: &AppHandle<R>) -> HashSet<String> {
    HashSet::new()
}

pub fn release_grants<R: Runtime>(_app: &AppHandle<R>, _sources: &[LocalSource]) {}

pub fn cancel_enumerate<R: Runtime>(_app: &AppHandle<R>) {}

pub fn read_document<R: Runtime>(_app: &AppHandle<R>, _uri: &str) -> Option<String> {
    None
}
