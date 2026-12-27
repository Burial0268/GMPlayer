use std::path::PathBuf;

use tauri::{AppHandle, Runtime};
use tauri_plugin_local_files::LocalFilesExt;

use crate::download::{config, queue::QueueProgress};

pub const REQUIRES_PICK: bool = true;

/// None: the folder is the user's grant to give.
pub fn default_directory<R: Runtime>(_app: &AppHandle<R>) -> Result<PathBuf, String> {
    Err(config::NEEDS_DIRECTORY.to_string())
}

pub fn show_progress<R: Runtime>(_app: &AppHandle<R>, _progress: Option<QueueProgress>) {}

pub async fn pick_dir<R: Runtime>(app: &AppHandle<R>) -> Result<Option<(String, String)>, String> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let plugin = app
            .local_files()
            .ok_or_else(|| "SAF is not available on this platform".to_string())?;
        let picked = plugin
            .pick_writable_tree(Some(config::PICKER_INITIAL_DIR))
            .map_err(|e| e.to_string())?;
        Ok(picked.map(|tree| own_subdirectory(&plugin, tree)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The MIME that makes `createDocument` create a folder rather than a file.
const DIRECTORY_MIME: &str = "vnd.android.document/directory";

/// Narrow a fresh grant down to our own folder inside it.
///
/// The picker opens on `Music` (see [`config::PICKER_INITIAL_DIR`]) and the grant
/// is therefore usually over the user's whole music collection. Writing loose
/// into it would make that collection the library source this module registers —
/// so "rescan the downloads folder" would rescan everything — and it would put a
/// children query over every file they own in front of *each* download, because a
/// SAF tree has no `stat` by name for `sink::probe` to use instead.
///
/// The child is addressed with the same grant: the URI comes back in
/// `…/tree/<grant>/document/<child>` form, which the Kotlin side resolves through
/// `addressedDocumentId`, so this costs no second permission and no second row in
/// the app's persisted-grant budget.
///
/// Best-effort by construction. If the child cannot be created, the folder the
/// user just granted is still a perfectly good destination and is used as-is —
/// failing the pick outright would discard a real grant over a preference.
fn own_subdirectory<R: Runtime>(
    plugin: &tauri_plugin_local_files::LocalFiles<R>,
    tree: tauri_plugin_local_files::PickedTree,
) -> (String, String) {
    // Picking our own folder again must not nest a second one inside it.
    if tree.display_name == config::DIR_NAME {
        return (tree.tree_uri, tree.display_name);
    }
    // Reuse rather than create: `createDocument` does not merge with an existing
    // name, it appends `(1)`, which would strand every earlier download in a
    // folder the library no longer treats as the download source.
    if let Ok(Some(found)) = plugin.find_document(&tree.tree_uri, config::DIR_NAME) {
        if found.mime_type.as_deref() == Some(DIRECTORY_MIME) {
            return (found.uri, found.display_name);
        }
    }
    match plugin.create_document(&tree.tree_uri, config::DIR_NAME, Some(DIRECTORY_MIME)) {
        Ok(created) => (created.uri, created.display_name),
        Err(err) => {
            log::warn!(
                target: "download",
                "could not create {} inside the granted folder ({err}); using the grant itself",
                config::DIR_NAME
            );
            (tree.tree_uri, tree.display_name)
        }
    }
}
