//! Android's Storage Access Framework. iOS shares the file because `local_files()` answers `None`
//! there, which makes every picker an error and every grant helper a no-op.

use std::collections::HashSet;
use std::path::PathBuf;

use gmplayer_audio_backend::source::is_content_uri;
use tauri::{AppHandle, Runtime};
use tauri_plugin_local_files::LocalFilesExt;

use crate::local::model::LocalSource;

pub async fn pick_directory<R: Runtime>(app: &AppHandle<R>) -> Result<Option<(String, String)>, String> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let plugin = app
            .local_files()
            .ok_or_else(|| "SAF is not available on this platform".to_string())?;
        let picked = plugin.pick_tree().map_err(|e| e.to_string())?;
        Ok(picked.map(|tree| (tree.tree_uri, tree.display_name)))
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn pick_files<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<String>, String> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let plugin = app
            .local_files()
            .ok_or_else(|| "SAF is not available on this platform".to_string())?;
        let picked = plugin.pick_files().map_err(|e| e.to_string())?;
        // A file whose grant the system refused to persist would come back
        // unreadable after a restart, so it is not written to the index at all.
        Ok(picked
            .into_iter()
            .filter(|file| file.persisted)
            .map(|file| file.uri)
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub async fn pick_playlist_file<R: Runtime>(_app: &AppHandle<R>) -> Result<Option<String>, String> {
    // SAF hands back a `content://` document, and `parse_m3u` resolves relative
    // entries against a *parent directory* that a per-file grant cannot see — so
    // an import would silently match nothing for the common case of a playlist
    // sitting next to its music. Refused outright rather than half-working.
    Err("importing a playlist file is not supported on this platform".to_string())
}

pub async fn pick_save_path<R: Runtime>(
    _app: &AppHandle<R>,
    _name: &str,
) -> Result<Option<PathBuf>, String> {
    // Writing a document through SAF needs `ACTION_CREATE_DOCUMENT`, which this
    // plugin deliberately does not implement: the library only ever reads. The
    // UI hides the export button on mobile rather than relying on this message.
    Err("exporting a playlist file is not supported on this platform".to_string())
}

pub async fn pick_lyric_file<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Option<(String, String)>, String> {
    // Same shape as `pick_directory`'s mobile arm: one code path for both, because
    // `local_files()` is `None` off Android and the error message is then the
    // honest answer. `spawn_blocking` because `run_mobile_plugin` blocks until the
    // Android main thread services the call, and the picker does not answer until
    // the user dismisses it.
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let plugin = app
            .local_files()
            .ok_or_else(|| "picking a file is not available on this platform".to_string())?;
        let picked = plugin.pick_text_document().map_err(|e| e.to_string())?;
        Ok(picked.map(|doc| (doc.display_name, doc.text)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Every document or tree the system still lets this app read.
pub fn persisted_grants<R: Runtime>(app: &AppHandle<R>) -> HashSet<String> {
    app.local_files()
        .and_then(|plugin| plugin.list_persisted().ok())
        .map(|grants| {
            grants
                .into_iter()
                .filter(|grant| grant.read)
                .map(|grant| grant.uri)
                .collect()
        })
        .unwrap_or_default()
}

/// Give the SAF grants back. Not doing so would quietly consume the per-app
/// quota with grants for a source the user already deleted.
pub fn release_grants<R: Runtime>(app: &AppHandle<R>, sources: &[LocalSource]) {
    let Some(plugin) = app.local_files() else {
        return;
    };
    for source in sources {
        if is_content_uri(&source.locator) {
            // The locator, deliberately not the grant `grant_uri_for` would
            // resolve it to. A download folder is a child of a grant on
            // `Music` — the one `download.json` still points at, and the one
            // any library source over that folder relies on — so releasing it
            // here would take the download destination away as a side effect
            // of tidying up the library view. A subfolder finds nothing of its
            // own to release, which is the right answer.
            let _ = plugin.release_uri(&source.locator);
        }
        for member in &source.members {
            let _ = plugin.release_uri(member);
        }
    }
}

pub fn cancel_enumerate<R: Runtime>(app: &AppHandle<R>) {
    if let Some(plugin) = app.local_files() {
        let _ = plugin.cancel_enumerate();
    }
}

pub fn read_document<R: Runtime>(app: &AppHandle<R>, uri: &str) -> Option<String> {
    let result = app.local_files()?.read_bytes(uri, 4 * 1024 * 1024).ok()?;
    Some(String::from_utf8_lossy(&result.bytes).to_string())
}
