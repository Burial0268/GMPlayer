//! Windows, macOS and Linux, all through `now-playing-controls` (SMTC, `MPNowPlayingInfoCenter`,
//! MPRIS).

use std::sync::Weak;

use gmplayer_audio_backend::{commands::PlayerState, AudioThreadMessage, NativePlaybackMode};
use gmplayer_now_playing_controls::{RepeatMode, SystemMediaEventType};
use log::{info, warn};
use parking_lot::Mutex;
use tauri::{AppHandle, Manager, Runtime};

use crate::media::{MediaCommand, MediaSessionBridge};

/// The last cover downloaded, and the one being downloaded.
struct Covers {
    ready: Option<(String, Vec<u8>)>,
    fetching: Option<String>,
}

static COVERS: Mutex<Covers> = Mutex::new(Covers {
    ready: None,
    fetching: None,
});

/// The cover for `url` if it is already here; otherwise start downloading it
/// and answer `None`.
///
/// The metadata push must not wait for it: the drain is serial, so a
/// download in line delayed the title by a CDN round trip (up to 5 s), and
/// the next track's title behind that. The announcement and the loaded
/// track share a URL, so one entry is enough to download each cover once.
fn cover_for(url: &str, bridge: &Weak<MediaSessionBridge>) -> Option<Vec<u8>> {
    let mut covers = COVERS.lock();
    if let Some((cached, bytes)) = &covers.ready {
        if cached == url {
            return Some(bytes.clone());
        }
    }
    if covers.fetching.as_deref() == Some(url) {
        return None;
    }
    covers.fetching = Some(url.to_owned());
    let (url, bridge) = (url.to_owned(), bridge.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = gmplayer_now_playing_controls::fetch_cover_blocking(&url);
        {
            let mut covers = COVERS.lock();
            // Superseded by a newer track's cover: nobody wants this one.
            if covers.fetching.as_deref() != Some(&url) {
                return;
            }
            covers.fetching = None;
            let Some(bytes) = bytes else { return };
            covers.ready = Some((url.clone(), bytes));
        }
        if let Some(bridge) = bridge.upgrade() {
            bridge.cover_landed(&url);
        }
    });
    None
}

pub async fn apply<R: Runtime>(
    app: &AppHandle<R>,
    command: MediaCommand,
    bridge: &Weak<MediaSessionBridge>,
) -> Result<(), String> {
    let state = app.state::<gmplayer_now_playing_controls::NowPlayingState>();

    match command {
        MediaCommand::Metadata(info) => {
            let cover = info
                .artwork_url
                .as_deref()
                .and_then(|url| cover_for(url, bridge));
            let track_id = info
                .identity
                .as_ref()
                .and_then(|identity| identity.netease_id())
                .and_then(|id| id.parse::<i64>().ok());
            let duration = (info.duration > 0.0).then_some(info.duration);
            gmplayer_now_playing_controls::apply_metadata(
                app,
                &state,
                info.title.clone(),
                info.artist.clone(),
                info.album.clone(),
                info.artwork_url.clone(),
                cover,
                track_id,
                duration,
            )
            .and_then(|()| {
                gmplayer_now_playing_controls::apply_timeline(
                    app,
                    &state,
                    info.position,
                    duration,
                    None,
                )
            })
            .and_then(|()| {
                gmplayer_now_playing_controls::apply_play_state(app, &state, info.is_playing)
            })
        }
        MediaCommand::PlayState {
            is_playing,
            position,
            ..
        } => gmplayer_now_playing_controls::apply_timeline(app, &state, position, None, None)
            .and_then(|()| {
                gmplayer_now_playing_controls::apply_play_state(app, &state, is_playing)
            }),
        // Desktop system controls have no buffering state in this plugin's
        // surface, and desktop always has a live UI showing the real one.
        MediaCommand::Loading { .. } => Ok(()),
        // Windows exposes shuffle/repeat as first-class session properties
        // (`ShuffleEnabled` / `AutoRepeatMode`), as does MPRIS (`Shuffle` /
        // `LoopStatus`), so the OS draws its own controls from these. Neither
        // has a favourite surface, so those fields go unread on desktop —
        // the app's own UI is what renders the heart there.
        MediaCommand::Controls(controls) => gmplayer_now_playing_controls::apply_play_mode(
            app,
            &state,
            matches!(controls.play_mode, NativePlaybackMode::Random),
            match controls.play_mode {
                NativePlaybackMode::Single => RepeatMode::Track,
                // `Random` still repeats the list — shuffle is a traversal
                // choice, not a repeat one, and they are separate properties.
                NativePlaybackMode::Normal | NativePlaybackMode::Random => RepeatMode::List,
            },
        ),
        MediaCommand::Timeline { position, duration } => {
            gmplayer_now_playing_controls::apply_timeline(
                app,
                &state,
                position,
                (duration > 0.0).then_some(duration),
                Some(true),
            )
        }
        MediaCommand::Position(position) => {
            gmplayer_now_playing_controls::apply_timeline(app, &state, position, None, None)
        }
        // shortcut: desktop does not prefetch; its one-entry cover cache
        // would evict the current cover. Extend `Covers` if it is wanted.
        MediaCommand::PrefetchArtwork(_) => Ok(()),
        MediaCommand::Clear => {
            state.clear_session();
            Ok(())
        }
    }
}

/// The desktop twin: SMTC / MPRIS / `MPRemoteCommandCenter` actions, in Rust.
///
/// Desktop has no WebView-death problem, so this used to be the one direction
/// that still went out to JS — the plugin emitted a Tauri event and
/// `useNativeMediaControls` wrote the store. That hop is a liability rather
/// than a shortcut. It only works while a page happens to be mounted *and*
/// listening, `AppHandle::emit` reports success even when no webview has
/// registered a listener, and the push direction is entirely independent — so
/// the whole failure mode is "the flyout shows the right track, the log shows
/// the button press, and nothing happens", with no error anywhere. That is
/// exactly what it did.
///
/// Handling it here also removes the second writer on the transport: play/pause
/// no longer travels store → watcher → `fadePlayOrPause`, it goes to the one
/// component that owns playback, and the frontend adopts the result through
/// `PlayStatus` like it already does on Android.
///
/// Three deliberate asymmetries with Android:
/// - shuffle and repeat arrive as *separate* OS properties on both Windows and
///   MPRIS, but this app has one three-mode ring, so both requests are the same
///   intent — `SetNextPlayMode` — and the backend resolves it.
/// - there is no favourite surface on any desktop platform, so
///   `ToggleFavourite` has nothing to bind to here.
/// - volume is not taken at all; see the `SetVolume` arm.
pub fn install_controls<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    gmplayer_now_playing_controls::on_action(move |event| {
        info!("system media action: {:?}", event.type_);
        let msg = match event.type_ {
            SystemMediaEventType::Play => AudioThreadMessage::ResumeAudio,
            SystemMediaEventType::Pause | SystemMediaEventType::Stop => {
                AudioThreadMessage::PauseAudio
            }
            SystemMediaEventType::NextSong => AudioThreadMessage::NextSong,
            SystemMediaEventType::PreviousSong => AudioThreadMessage::PrevSong,
            // One ring, two OS properties. See the doc comment above.
            SystemMediaEventType::ToggleShuffle | SystemMediaEventType::ToggleRepeat => {
                AudioThreadMessage::SetNextPlayMode
            }
            SystemMediaEventType::Seek => {
                let Some(position) = event.position else {
                    return;
                };
                AudioThreadMessage::SeekAudio {
                    position: position.as_secs_f64(),
                    request_id: None,
                    expected_music_id: None,
                }
            }
            SystemMediaEventType::SetVolume => {
                // Not ours to take. Volume's owner is the frontend store —
                // `persistData.playVolume` is what the sound follows, and every
                // track load re-asserts it (`createSound` sets it on the new
                // sound). Sending it to the backend here would change the output
                // and then have it snap back at the next track, which is worse
                // than not moving. Wiring it properly means teaching the store
                // to adopt the volume `SyncStatus` already carries; until then
                // this is inert, which only MPRIS can even reach — Windows has
                // no volume surface and `update_volume` is unimplemented there.
                return;
            }
            // Variable-rate playback is not implemented anywhere in the chain;
            // the SMTC handler only exists because Windows raises the request.
            SystemMediaEventType::SetRate => return,
        };

        // `try_send_msg` deliberately does not create a player: a press with no
        // player behind it is a stale one, and opening an audio device in
        // response would be worse than dropping it.
        if crate::ncm::reports::handle_multi_media_action(&handle, &msg) {
            return;
        }
        if let Err(err) = handle.state::<PlayerState>().try_send_msg(msg) {
            warn!("system media action dropped: {err}");
        }
    });
}
