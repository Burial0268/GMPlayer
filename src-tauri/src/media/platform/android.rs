use std::sync::Weak;

use gmplayer_audio_backend::{commands::PlayerState, AudioThreadMessage, NativePlaybackMode};
use log::warn;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_media_session::{MediaAction, MediaSessionExt, MediaState, TimelineUpdate};

use crate::media::{notification_artwork, MediaCommand, MediaSessionBridge};

/// Wire name for a play mode. Matched by the Kotlin side to pick the glyph;
/// kept as a string rather than an int so a mode added on one side degrades
/// to "unknown, draw the default" instead of silently drawing the wrong one.
fn play_mode_name(mode: NativePlaybackMode) -> &'static str {
    match mode {
        NativePlaybackMode::Normal => "normal",
        NativePlaybackMode::Random => "random",
        NativePlaybackMode::Single => "single",
    }
}

pub async fn apply<R: Runtime>(
    app: &AppHandle<R>,
    command: MediaCommand,
    // The plugin downloads artwork natively and off the push path.
    _bridge: &Weak<MediaSessionBridge>,
) -> Result<(), String> {
    let session = app.media_session();
    match command {
        MediaCommand::Metadata(info) => {
            session
                .update_state(MediaState {
                    title: Some(info.title.clone()),
                    artist: Some(info.artist.clone()),
                    album: Some(info.album.clone()),
                    // The plugin downloads this natively (no CORS, no WebView).
                    // Always sent: omitted means "keep", which left the previous
                    // cover on a track that has none. Empty draws the app icon.
                    artwork_url: Some(
                        info.artwork_url
                            .as_deref()
                            .map(notification_artwork)
                            .unwrap_or_default(),
                    ),
                    duration: Some(info.duration),
                    position: Some(info.position),
                    is_playing: Some(info.is_playing),
                    is_loading: Some(info.is_loading),
                    can_prev: Some(true),
                    can_next: Some(true),
                    can_seek: Some(true),
                    play_mode: Some(play_mode_name(info.controls.play_mode).to_string()),
                    favourite: Some(info.controls.favourite),
                    ..Default::default()
                })
                .await
        }
        MediaCommand::PlayState {
            is_playing,
            is_loading,
            position,
        } => {
            session
                .update_state(MediaState {
                    is_playing: Some(is_playing),
                    is_loading: Some(is_loading),
                    position: Some(position),
                    ..Default::default()
                })
                .await
        }
        MediaCommand::Loading {
            is_loading,
            is_playing,
            position,
        } => {
            session
                .update_state(MediaState {
                    is_loading: Some(is_loading),
                    // Sent with the flag, never on its own: the native side
                    // merges field by field, so omitting it would let this
                    // command inherit a play state from another instant.
                    is_playing: Some(is_playing),
                    position: Some(position),
                    ..Default::default()
                })
                .await
        }
        // Timeline-only: skips the notification rebuild (and the artwork
        // re-fetch that comes with it).
        MediaCommand::Timeline { position, duration } => {
            session
                .update_timeline(TimelineUpdate {
                    position: Some(position),
                    duration: (duration > 0.0).then_some(duration),
                    ..Default::default()
                })
                .await
        }
        // Rebuilds the notification, because the two glyphs live in it —
        // but carries no `artworkUrl`, so the merge on the native side
        // reuses the bitmap it already holds rather than re-downloading.
        MediaCommand::Controls(controls) => {
            session
                .update_state(MediaState {
                    play_mode: Some(play_mode_name(controls.play_mode).to_string()),
                    favourite: Some(controls.favourite),
                    ..Default::default()
                })
                .await
        }
        // MPRIS only; `PlaybackState` is an anchor the OS extrapolates.
        MediaCommand::Position(_) => Ok(()),
        MediaCommand::PrefetchArtwork(url) => {
            session
                .prefetch_artwork(notification_artwork(&url))
                .await
        }
        MediaCommand::Clear => session.clear().await,
    }
}

/// Route OS media-session actions straight into the audio backend.
///
/// On Android this is the half that the WebView cannot own. The notification,
/// the lock screen, a headset button and the audio-focus handler all originate
/// in Kotlin, and the Kotlin side reaches Rust over the plugin's `Channel` — a
/// JNI hop into this process, with no WebView anywhere in it. Handling them
/// here is what makes the buttons work while the page is destroyed, which is
/// the only time the notification is the user's only UI.
///
/// Transport only: play/pause/next/previous/seek. Anything that is a *view*
/// concern (volume UI) stays in the frontend, and the frontend follows this
/// through the backend's own event stream — `PlayStatus` and
/// `NativePlannerAdvanced` are already adopted there, so there is one writer.
pub fn install_controls<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    app.media_session().on_action(move |event| {
        log::info!("media action: {:?}", event.action);
        let msg = match event.action {
            MediaAction::Play => AudioThreadMessage::ResumeAudio,
            // `Stop` is the notification being dismissed or focus being lost
            // for good. Pausing (rather than tearing the session down) keeps
            // the position, which is what the user gets back on resume.
            MediaAction::Pause | MediaAction::Stop => AudioThreadMessage::PauseAudio,
            MediaAction::Next => AudioThreadMessage::NextSong,
            MediaAction::Previous => AudioThreadMessage::PrevSong,
            // Session controls: intents, not values. The button cannot know the
            // current mode or like state, so the backend — the one holder of
            // both — resolves them. See `player::session_controls`.
            MediaAction::CyclePlayMode => AudioThreadMessage::SetNextPlayMode,
            MediaAction::ToggleFavourite => AudioThreadMessage::ToggleFavourite,
            MediaAction::Seek => {
                let Some(position) = event.seek_position else {
                    return;
                };
                AudioThreadMessage::SeekAudio {
                    position: position.max(0.0),
                    request_id: None,
                    expected_music_id: None,
                }
            }
        };

        if crate::ncm::reports::handle_multi_media_action(&handle, &msg) {
            return;
        }
        if let Err(err) = handle.state::<PlayerState>().try_send_msg(msg) {
            warn!("media action dropped: {err}");
        }
    });
}
