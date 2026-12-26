//! What playback tells Netease on the account's behalf: the listen report (听歌打卡) and the
//! listen-together keepalive.
//!
//! Both have to outlive the WebView — on Android the page is frozen or destroyed while the
//! planner keeps playing, and a page timer missed every track it did not adopt and dropped the
//! user out of the room — so they follow the backend's event stream from here, set up before any
//! page subscribes. Both go through the endpoints upstream already has (`scrobble_v1`,
//! `relay_play_state_submit`, `listentogether_heatbeat`) on the transport the page chose: the
//! embedded protocol layer, or the deployed API's routes of the same name for a `remote` page.
//! A `code: 200` proves nothing; only the account's listen history does.

use std::hash::{BuildHasher, Hasher};
use std::sync::Arc;
use std::time::{Duration, Instant};

use gmplayer_audio_backend::commands::PlayerState;
use gmplayer_audio_backend::{
    AudioThreadEvent, NativePlaybackMode, NativeResolverConfig, PlayerEventSubscriber,
    TrackIdentity,
};
use parking_lot::Mutex;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use super::call_selected as call;

/// Real playback before a track counts — the page's `SCROBBLE_DELAY_MS`, minus pauses and
/// rebuffering, so a track skipped straight past is not a listen.
const LISTEN_AFTER: Duration = Duration::from_secs(3);
/// The page's `startHeartbeat` cadence, which is what the server expects of a room member.
const HEARTBEAT_PERIOD: Duration = Duration::from_secs(30);
const SESSION_CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const SCROBBLE_ENDPOINT: &str = "scrobble_v1";

pub fn install(app: &AppHandle) {
    let reports = Arc::new(Reports {
        app: app.clone(),
        tracked: Mutex::default(),
        room: Mutex::default(),
    });
    app.manage(Arc::clone(&reports));
    app.state::<PlayerState>().subscribe_events(reports);
}

#[derive(Default)]
struct RoomState {
    generation: u64,
    id: Option<String>,
    /// True when the immediate tick found no Netease track yet; the first `TrackChanged` with one
    /// sends the initial beat instead of waiting a full 30 s period.
    awaiting_track: bool,
}

/// Keep `room_id`'s presence alive, or stop with `None`. The first beat goes at once, so the
/// server flips the member to `CONNECTED` without waiting out a period.
#[tauri::command]
pub fn listen_together_set_room(app: AppHandle, room_id: Option<String>) {
    let room_id = room_id
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty());
    let reports = Arc::clone(app.state::<Arc<Reports>>().inner());
    let generation = {
        let mut room = reports.room.lock();
        if room.id == room_id {
            return;
        }
        room.generation += 1;
        room.id = room_id.clone();
        room.awaiting_track = false;
        room.generation
    };
    let Some(room_id) = room_id else {
        log::debug!(target: "listen_together", "keepalive disarmed");
        return;
    };
    log::debug!(target: "listen_together", "keepalive armed");
    tauri::async_runtime::spawn(async move {
        let mut beat = tokio::time::interval(HEARTBEAT_PERIOD);
        beat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            beat.tick().await;
            // A later call retired this room.
            if reports.room.lock().generation != generation {
                return;
            }
            reports.heartbeat(&room_id, generation).await;
        }
    });
}

pub struct Reports {
    app: AppHandle,
    tracked: Mutex<Tracked>,
    /// The room being kept alive, numbered so the loop of a room left can tell it was retired.
    room: Mutex<RoomState>,
}

impl PlayerEventSubscriber for Reports {
    fn on_event(&self, event: &AudioThreadEvent) {
        let (listen, track_snapshot) = {
            let mut tracked = self.tracked.lock();
            let listen = tracked.apply(event, Instant::now());
            let snap = matches!(event, AudioThreadEvent::TrackChanged { .. })
                .then(|| tracked.song_id.map(|id| (id, tracked.playing, tracked.position)))
                .flatten();
            (listen, snap)
        };
        if let Some(listen) = listen {
            let app = self.app.clone();
            // Never on the forwarding task: every later event waits behind `on_event`.
            tauri::async_runtime::spawn(async move { report_listen(&app, listen).await });
        }
        if let Some((song_id, playing, position)) = track_snapshot {
            let pending_room = {
                let mut room = self.room.lock();
                if room.awaiting_track {
                    room.awaiting_track = false;
                    room.id.clone()
                } else {
                    None
                }
            };
            if let Some(room_id) = pending_room {
                let app = self.app.clone();
                tauri::async_runtime::spawn(async move {
                    send_heartbeat(&app, &room_id, song_id, playing, position).await;
                });
            }
        }
    }
}

impl Reports {
    async fn heartbeat(&self, room_id: &str, generation: u64) {
        let (song_id, playing, position) = {
            let tracked = self.tracked.lock();
            (tracked.song_id, tracked.playing, tracked.position)
        };
        // Only a Netease track can be reported, as the page did.
        let Some(song_id) = song_id else {
            let mut room = self.room.lock();
            if room.generation == generation {
                room.awaiting_track = true;
            }
            return;
        };
        send_heartbeat(&self.app, room_id, song_id, playing, position).await;
    }
}

async fn send_heartbeat(
    app: &AppHandle,
    room_id: &str,
    song_id: u64,
    playing: bool,
    position: f64,
) {
    let config = app.state::<PlayerState>().resolver_config();
    let query = json!({
        "roomId": room_id,
        "songId": song_id,
        "playStatus": if playing { "PLAY" } else { "PAUSE" },
        "progress": (position * 1000.0).max(0.0) as u64,
    });
    match call(&config, "listentogether_heatbeat", query).await {
        Ok(body) if code(&body) == Some(200) => {}
        // Never the room id or the URL: the room is someone's session.
        Ok(body) => {
            log::warn!(target: "listen_together", "heartbeat rejected: {}", excerpt(&body))
        }
        Err(err) => log::warn!(target: "listen_together", "heartbeat failed: {err}"),
    }
}

/// The playing track, as far as the two reports need it.
#[derive(Default)]
struct Tracked {
    epoch: Option<u64>,
    /// Netease id; `None` for a local file, which has no account to report to.
    song_id: Option<u64>,
    source_id: u64,
    name: String,
    artist: String,
    bitrate: u32,
    duration: f64,
    position: f64,
    playing: bool,
    buffering: bool,
    play_mode: NativePlaybackMode,
    /// Real playback of this track: the closed spans, plus the open one since `since`.
    played: Duration,
    since: Option<Instant>,
    reported: bool,
}

/// One listen that has earned its report.
#[derive(Debug, PartialEq)]
struct Listen {
    song_id: u64,
    source_id: u64,
    name: String,
    artist: String,
    bitrate: u32,
    duration_secs: u64,
    progress_secs: u64,
    play_mode: &'static str,
}

impl Tracked {
    /// Fold one event in, answering a listen that has just earned its report. A track start is
    /// one listen (keyed by its timeline epoch, so a repeat counts and a seek does not); the 1 s
    /// position heartbeat while playing is what brings the check round in time.
    fn apply(&mut self, event: &AudioThreadEvent, now: Instant) -> Option<Listen> {
        let mut left = None;
        match event {
            AudioThreadEvent::TrackChanged {
                timeline_epoch,
                identity,
                music_info,
                quality,
                is_playing,
                source_id,
                ..
            } => {
                // A track skipped between heartbeats still counts for what it played.
                left = self.earned(now);
                *self = Self {
                    epoch: Some(*timeline_epoch),
                    song_id: identity
                        .as_ref()
                        .and_then(TrackIdentity::netease_id)
                        .and_then(|id| id.parse().ok())
                        .filter(|id| *id > 0),
                    source_id: source_id
                        .as_deref()
                        .and_then(|id| id.trim().parse().ok())
                        .unwrap_or(0),
                    name: music_info.name.clone(),
                    artist: music_info.artist.clone(),
                    bitrate: quality.bitrate / 1000,
                    duration: music_info.duration,
                    position: music_info.position,
                    playing: *is_playing,
                    play_mode: self.play_mode,
                    ..Self::default()
                };
            }
            AudioThreadEvent::AudioPlayFinished { .. }
            | AudioThreadEvent::LoadingAudio { .. }
            | AudioThreadEvent::LoadError { .. }
            | AudioThreadEvent::Hello { .. } => {
                left = self.earned(now);
                *self = Self {
                    play_mode: self.play_mode,
                    ..Self::default()
                };
            }
            AudioThreadEvent::PlayStatus { is_playing } => self.playing = *is_playing,
            AudioThreadEvent::Buffering { is_buffering, .. } => self.buffering = *is_buffering,
            AudioThreadEvent::PlayPosition {
                position,
                timeline_epoch,
                ..
            } if self.epoch == Some(*timeline_epoch) => self.position = *position,
            AudioThreadEvent::SyncStatus {
                duration,
                timeline_epoch,
                ..
            } if self.epoch == Some(*timeline_epoch) && *duration > 0.0 => {
                self.duration = *duration
            }
            AudioThreadEvent::NowPlayingChanged { info }
                if info.has_track
                    && self.song_id.is_some()
                    && info
                        .identity
                        .as_ref()
                        .and_then(TrackIdentity::netease_id)
                        .and_then(|id| id.parse().ok())
                        == self.song_id =>
            {
                // The manifest supplies the song's title, not the downloaded temp filename.
                self.name.clone_from(&info.title);
                self.artist.clone_from(&info.artist);
            }
            AudioThreadEvent::SessionControlsChanged { controls } => {
                self.play_mode = controls.play_mode
            }
            _ => {}
        }
        // Close the open span under the state it ran in, and reopen it under the new one.
        if let Some(since) = self.since.take() {
            self.played += now.saturating_duration_since(since);
        }
        if self.epoch.is_some() && self.playing && !self.buffering {
            self.since = Some(now);
        }
        left.or_else(|| self.earned(now))
    }

    /// The listen, once this track has played long enough, and only once.
    fn earned(&mut self, now: Instant) -> Option<Listen> {
        let open = self
            .since
            .map_or(Duration::ZERO, |since| now.saturating_duration_since(since));
        if self.reported || self.played + open < LISTEN_AFTER {
            return None;
        }
        let song_id = self.song_id?;
        self.reported = true;
        Some(Listen {
            song_id,
            source_id: self.source_id,
            name: self.name.clone(),
            artist: self.artist.clone(),
            bitrate: self.bitrate,
            duration_secs: self.duration.max(0.0).round() as u64,
            progress_secs: self.position.max(0.0).round() as u64,
            play_mode: match self.play_mode {
                NativePlaybackMode::Random => "shuffle",
                NativePlaybackMode::Single => "single_loop",
                NativePlaybackMode::Normal => "list_loop",
            },
        })
    }
}

impl Listen {
    fn scrobble_query(&self, config: &NativeResolverConfig) -> Value {
        json!({
            "id": self.song_id,
            "sourceid": self.source_id,
            "source": "list",
            "time": self.duration_secs,
            "total": self.duration_secs,
            "name": self.name,
            "artist": self.artist,
            "bitrate": self.bitrate,
            "level": config.level,
        })
    }
}

fn ncbl_uploaded(body: &Value) -> bool {
    code(body) == Some(200)
        && ["plv", "pld"].into_iter().all(|kind| {
            let upload = &body["details"][kind];
            upload["fileName"]
                .as_str()
                .is_some_and(|name| !name.is_empty())
                && upload["payloadSize"].as_u64().is_some_and(|size| size > 0)
        })
}

async fn report_listen(app: &AppHandle, listen: Listen) {
    let config = app.state::<PlayerState>().resolver_config();
    // A report goes to the account: signed out, there is nothing to report to.
    let signed_in = [config.cookie.as_deref(), config.user_id.as_deref()]
        .iter()
        .all(|value| value.is_some_and(|v| !v.trim().is_empty()));
    if !signed_in {
        return;
    }
    let id = listen.song_id;
    let state = json!({
        "id": id,
        "sessionId": session_id(),
        "progress": listen.progress_secs,
        "playMode": listen.play_mode,
        "type": "song",
    });
    match call(&config, "relay_play_state_submit", state).await {
        Ok(body) if code(&body) == Some(200) => {}
        Ok(body) => {
            log::warn!(target: "scrobble", "play state for {id} rejected: {}", excerpt(&body))
        }
        Err(err) => log::warn!(target: "scrobble", "play state for {id} failed: {err}"),
    }

    // scrobble_v1 requires a positive playback time.
    if listen.duration_secs == 0 {
        log::warn!(target: "scrobble", "{id} skipped: duration unknown");
        return;
    }
    match call(&config, SCROBBLE_ENDPOINT, listen.scrobble_query(&config)).await {
        Ok(body) if ncbl_uploaded(&body) => {
            log::info!(target: "scrobble", "{id} NCBL PLV/PLD uploaded ({}s)", listen.duration_secs);
        }
        Ok(body) => log::warn!(target: "scrobble", "{id} NCBL upload rejected: {}", excerpt(&body)),
        Err(err) => log::warn!(target: "scrobble", "{id} NCBL upload failed: {err}"),
    }
}

fn code(body: &Value) -> Option<i64> {
    body.get("code").and_then(Value::as_i64)
}

/// Netease bodies carry no credential, but cap what a rejection writes to the log.
fn excerpt(body: &Value) -> String {
    body.to_string().chars().take(300).collect()
}

/// `createNeteasePlaybackSessionId`: twelve characters, one id per report.
fn session_id() -> String {
    // `RandomState` is keyed from the OS once and stepped per instance, which is all an opaque
    // per-listen id needs; no RNG crate for twelve characters.
    let mut bits = std::collections::hash_map::RandomState::new()
        .build_hasher()
        .finish();
    (0..12)
        .map(|_| {
            let c = SESSION_CHARS[(bits % SESSION_CHARS.len() as u64) as usize];
            bits /= SESSION_CHARS.len() as u64;
            c as char
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use gmplayer_audio_backend::{AudioQuality, DisplayAudioInfo};

    fn changed(epoch: u64, id: Option<&str>, playing: bool) -> AudioThreadEvent {
        AudioThreadEvent::TrackChanged {
            timeline_epoch: epoch,
            music_id: "x".into(),
            identity: id.map(|id| TrackIdentity::Netease { id: id.into() }),
            current_play_index: 0,
            music_info: DisplayAudioInfo {
                name: "Song".into(),
                artist: "Artist".into(),
                duration: 215.4,
                ..Default::default()
            },
            quality: AudioQuality {
                bitrate: 320_000,
                ..Default::default()
            },
            is_playing: playing,
            load_request_id: None,
            source_id: Some("9".into()),
        }
    }

    fn position(epoch: u64, at: f64) -> AudioThreadEvent {
        AudioThreadEvent::PlayPosition {
            position: at,
            timeline_epoch: epoch,
            running: true,
        }
    }

    fn secs(s: u64) -> Duration {
        Duration::from_secs(s)
    }

    #[test]
    fn a_track_counts_after_three_seconds_of_playback_and_only_once() {
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        assert_eq!(tracked.apply(&changed(1, Some("42"), true), t0), None);
        assert_eq!(tracked.apply(&position(1, 1.0), t0 + secs(1)), None);
        assert_eq!(tracked.apply(&position(1, 2.0), t0 + secs(2)), None);
        assert_eq!(
            tracked.apply(&position(1, 3.0), t0 + secs(3)),
            Some(Listen {
                song_id: 42,
                source_id: 9,
                name: "Song".into(),
                artist: "Artist".into(),
                bitrate: 320,
                duration_secs: 215,
                progress_secs: 3,
                play_mode: "list_loop",
            })
        );
        assert_eq!(tracked.apply(&position(1, 9.0), t0 + secs(9)), None);
    }

    #[test]
    fn the_report_calls_scrobble_v1_with_ncbl_metadata() {
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        tracked.apply(&changed(1, Some("42"), true), t0);
        let listen = tracked.apply(&position(1, 3.0), t0 + secs(3)).unwrap();
        let config = NativeResolverConfig {
            level: Some("lossless".into()),
            ..Default::default()
        };
        assert_eq!(SCROBBLE_ENDPOINT, "scrobble_v1");
        assert_eq!(
            listen.scrobble_query(&config),
            json!({
                "id": 42, "sourceid": 9, "source": "list", "time": 215, "total": 215,
                "name": "Song", "artist": "Artist", "bitrate": 320, "level": "lossless",
            })
        );
    }

    #[test]
    fn ncbl_success_requires_both_upload_receipts_not_just_code_200() {
        let plv = json!({"fileName":"plv-file", "payloadSize":100});
        let pld = json!({"fileName":"pld-file", "payloadSize":200});
        assert!(ncbl_uploaded(
            &json!({"code":200,"details":{"plv":plv,"pld":pld}})
        ));
        for body in [
            json!({"code":200}),
            json!({"code":200,"msg":"PLV 上报失败","details":{"code":200,"data":{"rate":0}}}),
            json!({"code":200,"details":{"plv":plv}}),
            json!({"code":200,"details":{"startplay":{"code":200},"play":{"code":200}}}),
            json!({"code":401,"details":{"plv":plv,"pld":pld}}),
        ] {
            assert!(
                !ncbl_uploaded(&body),
                "not a successful PLV/PLD pair: {body}"
            );
        }
    }

    #[test]
    fn ncbl_metadata_follows_the_playing_identity_not_an_upcoming_announcement() {
        use gmplayer_audio_backend::NowPlayingInfo;
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        tracked.apply(&changed(1, Some("42"), true), t0);
        for (id, title) in [("42", "Manifest title"), ("43", "Upcoming title")] {
            tracked.apply(
                &AudioThreadEvent::NowPlayingChanged {
                    info: NowPlayingInfo {
                        has_track: true,
                        identity: Some(TrackIdentity::Netease { id: id.into() }),
                        title: title.into(),
                        artist: "Manifest artist".into(),
                        ..Default::default()
                    },
                },
                t0 + secs(1),
            );
        }
        let listen = tracked.apply(&position(1, 3.0), t0 + secs(3)).unwrap();
        assert_eq!(listen.name, "Manifest title");
        assert_eq!(listen.artist, "Manifest artist");
    }

    #[test]
    fn paused_and_rebuffering_time_is_not_playback() {
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        tracked.apply(&changed(1, Some("42"), true), t0);
        tracked.apply(
            &AudioThreadEvent::PlayStatus { is_playing: false },
            t0 + secs(1),
        );
        let stall = AudioThreadEvent::Buffering {
            music_id: "x".into(),
            is_buffering: true,
        };
        assert_eq!(
            tracked.apply(
                &AudioThreadEvent::PlayStatus { is_playing: true },
                t0 + secs(60)
            ),
            None
        );
        assert_eq!(tracked.apply(&stall, t0 + secs(61)), None);
        assert_eq!(
            tracked.apply(&position(1, 2.0), t0 + secs(120)),
            None,
            "stalled"
        );
    }

    #[test]
    fn a_track_skipped_between_heartbeats_counts_for_what_it_played() {
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        tracked.apply(&changed(1, Some("42"), true), t0);
        tracked.apply(&position(1, 2.0), t0 + secs(2));
        let left = tracked.apply(
            &changed(2, Some("43"), true),
            t0 + Duration::from_millis(3500),
        );
        assert_eq!(left.map(|listen| listen.song_id), Some(42));
        // The next track starts from nothing.
        assert_eq!(tracked.apply(&position(2, 1.0), t0 + secs(4)), None);
    }

    #[test]
    fn a_repeat_is_a_new_listen_and_a_local_file_never_one() {
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        tracked.apply(&changed(1, Some("42"), true), t0);
        assert!(tracked.apply(&position(1, 3.0), t0 + secs(3)).is_some());
        tracked.apply(&changed(2, Some("42"), true), t0 + secs(200));
        assert!(tracked.apply(&position(2, 3.0), t0 + secs(203)).is_some());

        tracked.apply(&changed(3, None, true), t0 + secs(300));
        assert_eq!(tracked.apply(&position(3, 10.0), t0 + secs(310)), None);
    }

    #[test]
    fn a_finished_track_does_not_count_the_wait_for_its_successor() {
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        tracked.apply(&changed(1, Some("42"), true), t0);
        let finished = AudioThreadEvent::AudioPlayFinished {
            music_id: "x".into(),
        };
        assert_eq!(tracked.apply(&finished, t0 + secs(2)), None);
        assert_eq!(tracked.apply(&position(2, 0.0), t0 + secs(60)), None);
        assert_eq!(
            tracked.song_id, None,
            "no retired track in a room heartbeat"
        );
        assert_eq!(
            tracked.apply(&changed(3, Some("43"), true), t0 + secs(61)),
            None
        );
        assert_eq!(
            tracked
                .apply(&position(3, 3.0), t0 + secs(64))
                .map(|listen| listen.song_id),
            Some(43)
        );
    }

    #[test]
    fn a_finished_track_can_earn_its_report_on_the_finish_event() {
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        tracked.apply(&changed(1, Some("42"), true), t0);
        let finished = AudioThreadEvent::AudioPlayFinished {
            music_id: "x".into(),
        };
        assert_eq!(
            tracked
                .apply(&finished, t0 + secs(4))
                .map(|listen| listen.song_id),
            Some(42)
        );
        assert_eq!(tracked.apply(&position(2, 0.0), t0 + secs(60)), None);
    }

    #[test]
    fn a_replaced_player_does_not_keep_reporting_its_retired_track() {
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        tracked.apply(&changed(1, Some("42"), true), t0);
        let restart = AudioThreadEvent::Hello {
            boot_id: 1,
            snapshot: Default::default(),
        };
        assert_eq!(tracked.apply(&restart, t0 + secs(2)), None);
        assert_eq!(tracked.apply(&position(2, 0.0), t0 + secs(60)), None);
        assert_eq!(tracked.song_id, None);
    }

    #[test]
    fn loading_another_track_or_a_load_error_retires_the_outgoing_listen() {
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        tracked.apply(&changed(1, Some("42"), true), t0);
        // Skipped after 0.5 s; LoadingAudio stops the old decoder immediately.
        let loading = AudioThreadEvent::LoadingAudio {
            music_id: "y".into(),
            current_play_index: 1,
            load_request_id: None,
        };
        assert_eq!(tracked.apply(&loading, t0 + Duration::from_millis(500)), None);
        assert_eq!(tracked.song_id, None);
        // Slow load (3.5 s later) must not count Track 42.
        assert_eq!(tracked.apply(&changed(2, Some("43"), true), t0 + Duration::from_millis(3500)), None);

        // Failed load after Track 43 played 1 s must not keep ticking on stale epoch-2 positions.
        let err = AudioThreadEvent::LoadError {
            music_id: "z".into(),
            load_request_id: None,
            error: "network".into(),
        };
        assert_eq!(tracked.apply(&err, t0 + Duration::from_millis(4500)), None);
        assert_eq!(tracked.apply(&position(2, 5.0), t0 + secs(10)), None);
        assert_eq!(tracked.song_id, None);
    }

    #[test]
    fn session_ids_are_twelve_upper_alphanumerics_and_differ() {
        let a = session_id();
        assert_eq!(a.len(), 12);
        assert!(a.bytes().all(|c| SESSION_CHARS.contains(&c)));
        assert_ne!(a, session_id());
    }
}
