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

use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::sync::Arc;
use std::time::{Duration, Instant};

use gmplayer_audio_backend::commands::PlayerState;
use gmplayer_audio_backend::{
    AudioThreadEvent, AudioThreadMessage, LocalPlaybackSnapshot, NativeManifestEntry,
    NativePlaybackMode, NativeResolverConfig, NativeRoomPlaylist, PlayerEventSubscriber,
    RoomAction, RoomPlayStatus, RoomSnapshot, TrackIdentity, decide_room_actions,
};
use parking_lot::Mutex;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

use super::call_selected as call;
mod details;
mod multi;
mod room;
pub(crate) use multi::handle_multi_media_action;
use room::{RoomCommand, RoomState, parse_room_playlist_ids, parse_room_snapshot};

/// Real playback before a track counts — the page's `SCROBBLE_DELAY_MS`, minus pauses and
/// rebuffering, so a track skipped straight past is not a listen.
const LISTEN_AFTER: Duration = Duration::from_secs(3);
/// The page's `startHeartbeat` cadence, which is what the server expects of a room member.
const HEARTBEAT_PERIOD: Duration = Duration::from_secs(30);
const ROOM_STATUS_PERIOD: Duration = Duration::from_secs(5);
const ROOM_PLAYLIST_PERIOD: Duration = Duration::from_secs(1);
const ROOM_PLAYLIST_RETRY: Duration = Duration::from_secs(10);
const ROOM_GOTO_RETRY: Duration = Duration::from_secs(10);
const ROOM_PLAYLIST_DETAIL_BATCH: usize = 100;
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

/// Keep the room alive until it is left. A guest waits for the first matching track.
#[tauri::command]
pub fn listen_together_set_room(
    app: AppHandle,
    room_id: Option<String>,
    local_commands: Option<Vec<u64>>,
    initial_song_id: Option<u64>,
    multi: Option<bool>,
) {
    let room_id = room_id
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty());
    let reports = Arc::clone(app.state::<Arc<Reports>>().inner());
    let multi = multi.unwrap_or_default() && room_id.is_some();
    let generation = {
        let mut room = reports.room.lock();
        if room.id == room_id && room.multi.is_some() == multi {
            return;
        }
        let generation = room.generation + 1;
        *room = RoomState {
            id: room_id.clone(),
            multi: room_id
                .as_deref()
                .filter(|_| multi)
                .map(multi::MultiRoom::new),
            generation,
            local_commands: local_commands.unwrap_or_default(),
            current_song_id: initial_song_id.map(|id| id.to_string()),
            ..Default::default()
        };
        app.state::<PlayerState>().set_room_clock(None);
        app.state::<PlayerState>()
            .publish_room_playlist(room_id.clone().map(|room_id| NativeRoomPlaylist {
                room_id,
                tracks: None,
            }));
        let _ =
            app.state::<PlayerState>()
                .try_send_msg(AudioThreadMessage::SetNativePlannerEnabled {
                    enabled: room_id.is_none(),
                });
        room.generation
    };
    let Some(room_id) = room_id else {
        log::debug!(target: "listen_together", "keepalive disarmed");
        return;
    };
    log::debug!(target: "listen_together", "keepalive armed");
    if multi {
        reports.start_multi_room(room_id, generation);
        return;
    }
    let playback_reports = Arc::clone(&reports);
    let playback_room_id = room_id.clone();
    tauri::async_runtime::spawn(async move {
        let mut poll = tokio::time::interval(ROOM_PLAYLIST_PERIOD);
        poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            poll.tick().await;
            if !playback_reports.room_is_current(&playback_room_id, generation) {
                return;
            }
            playback_reports
                .poll_room_playback(&playback_room_id, generation)
                .await;
        }
    });
    let status_reports = Arc::clone(&reports);
    let status_room_id = room_id.clone();
    tauri::async_runtime::spawn(async move {
        let mut beat = tokio::time::interval(HEARTBEAT_PERIOD);
        beat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            beat.tick().await;
            // A later call retired this room.
            if reports.room.lock().generation != generation {
                return;
            }
            reports.heartbeat(generation, true);
        }
    });
    tauri::async_runtime::spawn(async move {
        let mut poll = tokio::time::interval(ROOM_STATUS_PERIOD);
        poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            poll.tick().await;
            if status_reports.room.lock().generation != generation {
                return;
            }
            status_reports
                .poll_room_status(&status_room_id, generation)
                .await;
        }
    });
}

/// Whether the app-level listener still owns this room. A recreated WebView
/// uses this to distinguish a page reload from a cold app start.
#[tauri::command]
pub fn listen_together_room_is_active(app: AppHandle, room_id: String) -> bool {
    let reports = app.state::<Arc<Reports>>();
    reports.room_matches(&room_id)
}

/// A successful group operation invalidates reads that began before its receipt.
#[tauri::command]
pub fn listen_together_refresh_multi(app: AppHandle, room_id: String, skipped: Option<String>) {
    let reports = app.state::<Arc<Reports>>();
    let mut room = reports.room.lock();
    if room_matches(&room, &room_id) {
        room.refresh_multi(skipped);
    }
}

/// Suspend shared reads during a page write. A late receipt can only release its own write.
#[tauri::command]
pub fn listen_together_local_change(
    app: AppHandle,
    room_id: String,
    client_seq: Option<u64>,
    clear: Option<bool>,
    finished: Option<(u64, u64)>,
) -> Option<(u64, u64)> {
    let reports = app.state::<Arc<Reports>>();
    let mut room = reports.room.lock();
    if !room_matches(&room, &room_id) || room.multi.is_some() {
        return None;
    }
    if let Some(token) = finished {
        room.finish_local_change(token);
        return None;
    }
    Some(room.remember_local_change(client_seq, clear.unwrap_or_default()))
}

pub struct Reports {
    app: AppHandle,
    tracked: Mutex<Tracked>,
    /// The room being kept alive, numbered so the loop of a room left can tell it was retired.
    room: Mutex<RoomState>,
}

impl PlayerEventSubscriber for Reports {
    fn on_event(&self, event: &AudioThreadEvent) {
        let listen = self.tracked.lock().apply(event, Instant::now());
        if let AudioThreadEvent::TrackChanged { identity, .. } = event {
            let generation = {
                let mut room = self.room.lock();
                finish_pending_room_goto(&mut room, identity.as_ref());
                room.generation
            };
            self.heartbeat(generation, false);
        }
        match event {
            AudioThreadEvent::LoadingAudio { music_id, .. } => {
                let mut room = self.room.lock();
                if let Some((target, _)) = &room.pending_target {
                    if music_id.strip_prefix("netease:") == Some(target.as_str()) {
                        room.loading_target = Some(target.clone());
                    } else {
                        room.loading_target = None;
                    }
                }
            }
            AudioThreadEvent::LoadError { music_id, .. } => {
                let mut room = self.room.lock();
                let is_pending_target = {
                    if let Some((target, since)) = &mut room.pending_target {
                        if music_id.strip_prefix("netease:") == Some(target.as_str()) {
                            *since = Instant::now();
                            true
                        } else {
                            false
                        }
                    } else {
                        false
                    }
                };
                if is_pending_target {
                    room.loading_target = None;
                } else {
                    room.pending_target = None;
                    room.loading_target = None;
                }
            }
            AudioThreadEvent::PlaybackPhaseChanged {
                phase,
                wants_playing,
                ..
            } => {
                let mut room = self.room.lock();
                if !phase.is_loading() {
                    release_pending_room_goto_after_load(&mut room, Instant::now());
                }
                room.multi_intent(*phase, *wants_playing);
            }
            AudioThreadEvent::AudioPlayFinished { .. } => {
                self.room.lock().multi_finished();
            }
            _ => {}
        }
        if let Some(listen) = listen {
            let app = self.app.clone();
            // Never on the forwarding task: every later event waits behind `on_event`.
            tauri::async_runtime::spawn(async move { report_listen(&app, listen).await });
        }
    }
}

impl Reports {
    async fn poll_room_status(&self, room_id: &str, generation: u64) {
        let config = self.app.state::<PlayerState>().resolver_config();
        let body = match call(&config, "listentogether_status", json!({})).await {
            Ok(body) => body,
            Err(err) => {
                self.log_room_error(generation, false, &err);
                return;
            }
        };
        let snapshot = match parse_room_snapshot(&body) {
            Ok(snapshot) => snapshot,
            Err(err) => {
                self.log_room_error(generation, false, err);
                return;
            }
        };
        if !snapshot.in_room || status_names_another_room(&body, room_id) {
            self.retire_room(generation);
            return;
        }
        let mut room = self.room.lock();
        if room.is_current(room_id, generation) {
            room.last_status_error = None;
            room.status = RoomCommand::from_status(snapshot);
        }
    }

    async fn poll_room_playback(self: &Arc<Self>, room_id: &str, generation: u64) {
        let state = self.app.state::<PlayerState>();
        let config = state.resolver_config();
        let Some(local_revision) = self.room.lock().read_revision(Instant::now()) else {
            return;
        };
        let body = match call(
            &config,
            "listentogether_sync_playlist_get",
            json!({ "roomId": room_id }),
        )
        .await
        {
            Ok(body) => body,
            Err(error) => {
                self.log_room_error(generation, true, &error);
                return;
            }
        };
        let command = RoomCommand::parse(&body["data"]);
        let ids = match parse_room_playlist_ids(&body) {
            Ok(ids) => Some(ids),
            Err(_)
                if code(&body) == Some(200)
                    && room::playlist_of(&body["data"]).is_none()
                    && command.is_some() =>
            {
                None
            }
            Err(error) => {
                self.log_room_error(generation, true, error);
                return;
            }
        };
        let (hydrate, snapshot) = {
            let mut room = self.room.lock();
            if !room.is_current(room_id, generation) || room.local_revision != local_revision {
                return;
            }
            room.last_playback_error = None;
            let was_empty = room.empty();
            let cleared = room.observe(ids, command, config.user_id.as_deref());
            if cleared || (was_empty && !room.empty()) {
                publish_room_boundary(&state, room_id, cleared);
            }
            (
                room.begin_hydration(Instant::now()),
                room.pending_snapshot().cloned(),
            )
        };
        self.start_hydration(room_id, generation, hydrate, config);
        if let Some(snapshot) = snapshot {
            self.apply_room_playback(room_id, generation, local_revision, &snapshot);
        }
        // Already on the room song, or its command arrived after TrackChanged.
        self.heartbeat(generation, false);
    }

    fn apply_room_playback(
        self: &Arc<Self>,
        room_id: &str,
        generation: u64,
        local_revision: u64,
        snapshot: &RoomSnapshot,
    ) {
        let local = {
            let tracked = self.tracked.lock();
            LocalPlaybackSnapshot {
                song_id: tracked.song_id.map(|id| id.to_string()),
                is_playing: tracked.playing,
                position_secs: tracked.position,
            }
        };
        let state = self.app.state::<PlayerState>();

        let current = |room: &RoomState| {
            room.is_current(room_id, generation)
                && room.local_revision == local_revision
                && room.pending_snapshot() == Some(snapshot)
        };
        let mut room = self.room.lock();
        if !current(&room) {
            return;
        }
        let actions = room.actions_for(snapshot, local);
        if let [RoomAction::Goto { song_id }] = actions.as_slice() {
            if goto_is_pending(&room, song_id) {
                // A pause should reach the interruptible load before it starts playing.
                // A seek waits until the target has its own timeline.
                if let (Some(sent), Some(status)) = (&mut room.sent_goto, snapshot.play_status)
                    && sent.snapshot.play_status != Some(status)
                {
                    let message = if status == RoomPlayStatus::Play {
                        AudioThreadMessage::ResumeAudio
                    } else {
                        AudioThreadMessage::PauseAudio
                    };
                    if state.try_send_msg(message).is_ok() {
                        sent.snapshot.play_status = Some(status);
                    }
                }
                return;
            }
            room.pending_target = Some((song_id.clone(), Instant::now()));
            room.loading_target = None;
            // Opening an output can outlast a poll. A clear must still be able to retire this jump.
            let reports = Arc::clone(self);
            let target = song_id.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(error) = reports.queue_room_jump(generation, &target).await {
                    log::warn!(target: "listen_together", "could not queue native room GOTO: {error}");
                }
            });
            return;
        }

        for action in actions {
            let message = match action {
                RoomAction::Resume => AudioThreadMessage::ResumeAudio,
                RoomAction::Pause => AudioThreadMessage::PauseAudio,
                RoomAction::Seek { position_secs } => AudioThreadMessage::SeekAudio {
                    position: position_secs,
                    request_id: None,
                    expected_music_id: None,
                },
                RoomAction::Goto { .. } | RoomAction::Leave => return,
            };
            if state.try_send_msg(message).is_err() {
                return;
            }
        }
        room.pending_command = false;
    }

    async fn queue_room_jump(&self, generation: u64, target: &str) -> Result<(), String> {
        let state = self.app.state::<PlayerState>();
        state.preheat_async().await?;
        let mut room = self.room.lock();
        if room.generation != generation
            || !room
                .pending_target
                .as_ref()
                .is_some_and(|(id, _)| id == target)
        {
            return Ok(());
        }
        let Some(snapshot) = room
            .pending_snapshot()
            .filter(|snapshot| snapshot.current_song_id.as_deref() == Some(target))
        else {
            return Ok(());
        };
        let message = AudioThreadMessage::ListenTogetherJumpTo {
            song_id: target.to_owned(),
            position: snapshot
                .current_progress_ms
                .map(|millis| millis as f64 / 1000.0),
            is_playing: snapshot
                .play_status
                .map(|status| status == RoomPlayStatus::Play),
            room_playlist: room_playlist_for_current(&room),
        };
        state.try_send_msg(message)?;
        room.sent_goto = room.last_command.clone();
        Ok(())
    }

    fn room_is_current(&self, room_id: &str, generation: u64) -> bool {
        self.room.lock().is_current(room_id, generation)
    }

    fn room_matches(&self, room_id: &str) -> bool {
        room_matches(&self.room.lock(), room_id)
    }

    fn retire_room(&self, generation: u64) {
        {
            let mut room = self.room.lock();
            if room.generation != generation {
                return;
            }
            if let Some(multi) = &room.multi {
                self.app
                    .state::<PlayerState>()
                    .publish_multi_room_status(multi.closed());
            }
            *room = RoomState {
                generation: generation + 1,
                ..Default::default()
            };
            let state = self.app.state::<PlayerState>();
            state.set_room_clock(None);
            state.publish_room_playlist(None);
            let _ =
                state.try_send_msg(AudioThreadMessage::SetNativePlannerEnabled { enabled: true });
        }
        log::info!(target: "listen_together", "room session ended remotely");
    }

    fn log_room_error(&self, generation: u64, playback: bool, error: &str) {
        let mut room = self.room.lock();
        if room.generation != generation {
            return;
        }
        let last = if playback {
            &mut room.last_playback_error
        } else {
            &mut room.last_status_error
        };
        if last.is_none_or(|last| last.elapsed() >= HEARTBEAT_PERIOD) {
            *last = Some(Instant::now());
            let kind = if playback { "playback" } else { "status" };
            log::warn!(target: "listen_together", "room {kind} poll failed: {error}");
        }
    }

    fn heartbeat(&self, generation: u64, periodic: bool) {
        let (song_id, playing, position) = {
            let tracked = self.tracked.lock();
            let Some(song_id) = tracked.song_id else {
                return;
            };
            (song_id, tracked.playing, tracked.position)
        };
        let room_id = {
            let mut room = self.room.lock();
            if room.generation != generation || !room.take_heartbeat(song_id, periodic) {
                return;
            }
            room.id.clone().unwrap()
        };
        let app = self.app.clone();
        tauri::async_runtime::spawn(async move {
            send_heartbeat(&app, &room_id, song_id, playing, position).await;
        });
    }
}

/// Stop before publishing an empty snapshot. A refill may change tracks before its details arrive.
fn publish_room_boundary(state: &PlayerState, room_id: &str, cleared: bool) {
    if cleared {
        let _ = state.try_send_msg(AudioThreadMessage::ListenTogetherSetPlaylist {
            room_playlist: Vec::new(),
        });
    }
    state.publish_room_playlist(Some(NativeRoomPlaylist {
        room_id: room_id.into(),
        tracks: cleared.then(Vec::new),
    }));
}

fn status_names_another_room(body: &Value, room_id: &str) -> bool {
    match &body["data"]["roomInfo"]["roomId"] {
        Value::String(id) => !id.is_empty() && id != room_id,
        Value::Number(id) => id.to_string() != room_id,
        _ => false,
    }
}

fn room_matches(room: &RoomState, room_id: &str) -> bool {
    room.id.as_deref() == Some(room_id)
}

fn goto_is_pending(room: &RoomState, song_id: &str) -> bool {
    goto_is_pending_at(room, song_id, Instant::now())
}

fn goto_is_pending_at(room: &RoomState, song_id: &str, now: Instant) -> bool {
    room.pending_target.as_ref().is_some_and(|(target, since)| {
        target == song_id
            && (room.loading_target.as_deref() == Some(target)
                || now.saturating_duration_since(*since) < ROOM_GOTO_RETRY)
    })
}

fn release_pending_room_goto_after_load(room: &mut RoomState, now: Instant) {
    if room.loading_target.take().is_some()
        && let Some((_, since)) = &mut room.pending_target
    {
        *since = now;
    }
}

fn finish_pending_room_goto(room: &mut RoomState, identity: Option<&TrackIdentity>) {
    let Some(song_id) = identity.and_then(TrackIdentity::netease_id) else {
        return;
    };
    if room
        .pending_target
        .as_ref()
        .is_some_and(|(target, _)| target == song_id)
    {
        room.pending_target = None;
        room.loading_target = None;
        if room.sent_goto.take() == room.last_command {
            room.pending_command = false;
        }
    }
}

fn parse_room_song_id(value: &Value) -> Option<String> {
    let id = value
        .as_str()
        .map(str::trim)
        .map(str::to_owned)
        .or_else(|| value.as_u64().map(|id| id.to_string()))?;
    id.parse::<u64>()
        .ok()
        .filter(|id| *id > 0)
        .map(|id| id.to_string())
}

fn room_playlist_for_current(room: &RoomState) -> Vec<NativeManifestEntry> {
    let cached: HashMap<_, _> = room
        .playlist_entries
        .iter()
        .filter_map(|entry| Some((entry.identity.netease_id()?, entry)))
        .collect();
    let mut entries = room_manifest_entries(&room.hydration_ids(), &[]);
    for entry in &mut entries {
        if let Some(details) = entry.identity.netease_id().and_then(|id| cached.get(id)) {
            *entry = NativeManifestEntry {
                playlist_index: entry.playlist_index,
                ..(*details).clone()
            };
        }
    }
    entries
}

fn room_manifest_entries(ids: &[String], songs: &[Value]) -> Vec<NativeManifestEntry> {
    let details: HashMap<_, _> = songs
        .iter()
        .filter_map(|song| parse_room_song_id(song.get("id")?).map(|id| (id, song)))
        .collect();
    ids.iter()
        .enumerate()
        .map(|(playlist_index, id)| {
            let song = details.get(id).copied();
            let artist = song
                .and_then(|song| song.get("ar"))
                .and_then(Value::as_array)
                .map(|artists| {
                    artists
                        .iter()
                        .filter_map(|artist| artist.get("name").and_then(Value::as_str))
                        .collect::<Vec<_>>()
                        .join(" / ")
                })
                .filter(|artist| !artist.is_empty());
            let album = song
                .and_then(|song| song.get("al"))
                .and_then(|album| album.get("name"))
                .and_then(Value::as_str)
                .map(str::to_owned);
            let artwork_url = song
                .and_then(|song| song.get("al"))
                .and_then(|album| album.get("picUrl"))
                .and_then(Value::as_str)
                .filter(|url| !url.is_empty())
                .map(|url| {
                    let secure = url
                        .strip_prefix("http://")
                        .map_or_else(|| url.to_string(), |rest| format!("https://{rest}"));
                    format!("{secure}?param=512y512")
                });
            NativeManifestEntry {
                identity: TrackIdentity::Netease { id: id.clone() },
                playlist_index,
                title: song
                    .and_then(|song| song.get("name"))
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                artist,
                album,
                artwork_url,
                duration_ms: song.and_then(|song| song.get("dt")).and_then(Value::as_u64),
                fee: song
                    .and_then(|song| song.get("fee"))
                    .and_then(Value::as_i64),
                has_pc: song
                    .and_then(|song| song.get("pc"))
                    .is_some_and(|pc| !pc.is_null()),
                source_id: song
                    .and_then(|song| song.get("sourceId"))
                    .and_then(|source| {
                        source
                            .as_str()
                            .map(str::to_owned)
                            .or_else(|| source.as_u64().map(|id| id.to_string()))
                    }),
            }
        })
        .collect()
}

fn heartbeat_accepted(body: &Value) -> bool {
    code(body) == Some(200) && body["data"]["success"] != false && body["data"]["result"] != false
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
        Ok(body) if heartbeat_accepted(&body) => {}
        Ok(body) => {
            log::warn!(target: "listen_together", "heartbeat rejected (code {:?})", code(&body))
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
            AudioThreadEvent::NowPlayingChanged {
                info:
                    gmplayer_audio_backend::NowPlayingInfo {
                        has_track: false, ..
                    },
            }
            | AudioThreadEvent::AudioPlayFinished { .. }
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
    fn numeric_room_ids_confirm_the_same_membership_as_strings() {
        for id in [json!(42), json!("42")] {
            let status = json!({"data":{"roomInfo":{"roomId":id}}});
            assert!(!status_names_another_room(&status, "42"));
            assert!(status_names_another_room(&status, "43"));
        }
        assert!(!status_names_another_room(&json!({"data":{}}), "42"));
    }

    #[test]
    fn a_room_heartbeat_requires_an_accepted_receipt() {
        assert!(heartbeat_accepted(&json!({"code": 200})));
        assert!(heartbeat_accepted(
            &json!({"code": 200, "data": {"success": true}})
        ));
        assert!(!heartbeat_accepted(
            &json!({"code": 200, "data": {"result": false}})
        ));
        assert!(!heartbeat_accepted(
            &json!({"code": 200, "data": {"success": false}})
        ));
        assert!(!heartbeat_accepted(&json!({"code": 500})));
    }

    #[test]
    fn room_playlist_ids_parse_from_the_shared_playlist_response() {
        assert_eq!(
            parse_room_playlist_ids(&json!({
                "code": 200,
                "data": {
                    "playlist": { "displayList": { "result": [42, "43"] } }
                }
            }))
            .unwrap(),
            vec!["42", "43"]
        );
        assert!(
            parse_room_playlist_ids(&json!({
                "code": 200,
                "data": { "playlist": { "displayList": { "result": [] } } }
            }))
            .unwrap()
            .is_empty()
        );
        assert!(parse_room_playlist_ids(&json!({ "code": 500 })).is_err());
        assert!(
            parse_room_playlist_ids(&json!({
                "code": 200,
                "data": {
                    "playlist": { "displayList": { "result": [42, "bad", 43] } }
                }
            }))
            .is_err()
        );
    }

    #[test]
    fn room_playlist_manifest_keeps_order_and_hydrates_available_metadata() {
        let ids = vec!["42".to_string(), "43".to_string()];
        let entries = room_manifest_entries(
            &ids,
            &[json!({
                "id": 42,
                "name": "First",
                "ar": [{ "name": "Artist A" }, { "name": "Artist B" }],
                "al": { "name": "Album", "picUrl": "http://cover.test/image.jpg" },
                "dt": 123000,
                "fee": 8,
                "pc": { "id": 1 },
                "sourceId": 987
            })],
        );
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].playlist_index, 0);
        assert_eq!(entries[0].identity.netease_id(), Some("42"));
        assert_eq!(entries[0].title.as_deref(), Some("First"));
        assert_eq!(entries[0].artist.as_deref(), Some("Artist A / Artist B"));
        assert_eq!(entries[0].album.as_deref(), Some("Album"));
        assert_eq!(
            entries[0].artwork_url.as_deref(),
            Some("https://cover.test/image.jpg?param=512y512")
        );
        assert_eq!(entries[0].duration_ms, Some(123_000));
        assert_eq!(entries[0].fee, Some(8));
        assert!(entries[0].has_pc);
        assert_eq!(entries[0].source_id.as_deref(), Some("987"));
        assert_eq!(entries[1].identity.netease_id(), Some("43"));
        assert_eq!(entries[1].playlist_index, 1);
        assert_eq!(entries[1].title, None);
    }

    #[test]
    fn an_initial_or_cleared_empty_room_playlist_reaches_the_native_manifest() {
        let mut room = RoomState::default();
        assert!(room.observe(Some(vec![]), None, None));
        assert!(!room.observe(Some(vec![]), None, None));
        assert!(!room.observe(Some(vec!["42".into()]), None, None));
        assert!(room.observe(Some(vec![]), None, None));
    }

    #[test]
    fn an_empty_room_list_wins_over_a_stale_status_target() {
        let room = RoomState {
            current_song_id: Some("42".into()),
            playlist_loaded: true,
            ..Default::default()
        };
        assert!(room_playlist_for_current(&room).is_empty());
    }

    #[test]
    fn a_room_clear_retires_the_heartbeat_without_a_natural_end() {
        let t0 = Instant::now();
        let mut tracked = Tracked::default();
        tracked.apply(&changed(1, Some("42"), true), t0);
        tracked.apply(
            &AudioThreadEvent::PlayPosition {
                timeline_epoch: 2,
                running: false,
                position: 0.0,
            },
            t0 + secs(1),
        );
        tracked.apply(
            &AudioThreadEvent::NowPlayingChanged {
                info: Default::default(),
            },
            t0 + secs(1),
        );
        assert_eq!(tracked.song_id, None);
        assert!(!tracked.playing);
        assert_eq!(tracked.apply(&position(2, 0.0), t0 + secs(60)), None);
        assert_eq!(
            tracked.apply(&changed(3, Some("42"), true), t0 + secs(61)),
            None
        );
        assert_eq!(tracked.song_id, Some(42));
    }

    #[test]
    fn a_missing_room_target_is_added_to_the_manifest_without_reordering_shared_tracks() {
        let mut room = RoomState {
            playlist_ids: vec!["42".into(), "43".into()],
            current_song_id: Some("99".into()),
            playlist_loaded: true,
            ..Default::default()
        };
        let with_target = room_playlist_for_current(&room);
        assert_eq!(
            with_target
                .iter()
                .map(|entry| entry.identity.netease_id().unwrap())
                .collect::<Vec<_>>(),
            vec!["42", "43", "99"]
        );
        assert_eq!(with_target[2].playlist_index, 2);
        room.current_song_id = Some("43".into());
        assert_eq!(
            room_playlist_for_current(&room),
            room_manifest_entries(&room.playlist_ids, &[])
        );
    }

    #[test]
    fn an_unchanged_room_list_replaces_a_stale_missing_current_track() {
        let ids = vec!["42".to_string(), "43".to_string()];
        let previous = room_manifest_entries(&["42".into(), "43".into(), "99".into()], &[]);
        let room = RoomState {
            playlist_entries: previous,
            playlist_ids: ids,
            current_song_id: Some("100".into()),
            playlist_loaded: true,
            ..Default::default()
        };

        let refreshed = room_playlist_for_current(&room);
        assert_eq!(
            refreshed
                .iter()
                .map(|entry| entry.identity.netease_id().unwrap())
                .collect::<Vec<_>>(),
            vec!["42", "43", "100"]
        );
        assert_eq!(refreshed[2].playlist_index, 2);
    }

    #[test]
    fn room_hydration_retries_failures_and_rejects_a_result_from_before_a_clear() {
        let now = Instant::now();
        let mut room = RoomState::default();
        room.observe(Some(vec!["42".into()]), None, None);
        let (revision, _) = room.begin_hydration(now).unwrap();
        assert!(room.begin_hydration(now + ROOM_PLAYLIST_RETRY).is_none());
        room.hydrating = false;
        assert!(room.begin_hydration(now).is_none());
        assert!(room.begin_hydration(now + ROOM_PLAYLIST_RETRY).is_some());
        room.observe(Some(vec![]), None, None);
        assert_ne!(room.playlist_revision, revision);
        room.hydrating = false;
        assert!(room.begin_hydration(now + ROOM_PLAYLIST_RETRY).is_none());
    }

    #[test]
    fn a_room_goto_stays_pending_during_a_slow_load_and_backs_off_after_failure() {
        let mut room = RoomState {
            pending_target: Some(("42".into(), Instant::now() - Duration::from_secs(20))),
            loading_target: Some("42".into()),
            ..Default::default()
        };
        assert!(goto_is_pending(&room, "42"));
        assert!(!goto_is_pending(&room, "43"));

        room.loading_target = None;
        room.pending_target = Some(("42".into(), Instant::now()));
        assert!(
            goto_is_pending(&room, "42"),
            "failed loads get a retry delay"
        );
    }

    #[test]
    fn a_cancelled_room_goto_releases_the_load_guard_and_keeps_a_retry_delay() {
        let now = Instant::now();
        let mut room = RoomState {
            pending_target: Some(("42".into(), now - ROOM_GOTO_RETRY - Duration::from_secs(1))),
            loading_target: Some("42".into()),
            ..Default::default()
        };

        assert!(goto_is_pending_at(&room, "42", now));
        release_pending_room_goto_after_load(&mut room, now);
        assert!(room.loading_target.is_none());
        assert!(goto_is_pending_at(&room, "42", now));
        assert!(!goto_is_pending_at(
            &room,
            "42",
            now + ROOM_GOTO_RETRY + Duration::from_millis(1)
        ));
    }

    #[test]
    fn only_the_matching_track_change_completes_a_pending_room_goto() {
        let mut room = RoomState {
            pending_target: Some(("42".into(), Instant::now())),
            loading_target: Some("42".into()),
            ..Default::default()
        };
        let other = TrackIdentity::Netease { id: "43".into() };
        finish_pending_room_goto(&mut room, Some(&other));
        assert!(goto_is_pending(&room, "42"));

        let target = TrackIdentity::Netease { id: "42".into() };
        finish_pending_room_goto(&mut room, Some(&target));
        assert!(!goto_is_pending(&room, "42"));
    }

    #[test]
    fn a_recreated_page_can_confirm_only_the_room_the_app_still_owns() {
        let room = RoomState {
            generation: 4,
            id: Some("room-42".into()),
            ..Default::default()
        };
        assert!(room_matches(&room, "room-42"));
        assert!(!room_matches(&room, "room-43"));
        assert!(!room_matches(&RoomState::default(), "room-42"));
    }

    #[test]
    fn room_status_parsing_accepts_numeric_ids_and_string_progress() {
        let snapshot = parse_room_snapshot(&json!({
            "code": 200,
            "data": {
                "inRoom": true,
                "currentSongId": 42,
                "currentProgress": "12345",
                "playStatus": "playing"
            }
        }))
        .unwrap();
        assert!(snapshot.in_room);
        assert_eq!(snapshot.current_song_id.as_deref(), Some("42"));
        assert_eq!(snapshot.play_status, Some(RoomPlayStatus::Play));
        assert_eq!(snapshot.current_progress_ms, Some(12_345));
    }

    #[test]
    fn room_status_parsing_ignores_zero_or_invalid_song_ids() {
        for current_song_id in [json!(0), json!("0"), json!("not-a-song")] {
            let snapshot = parse_room_snapshot(&json!({
                "code": 200,
                "data": {
                    "inRoom": true,
                    "currentSongId": current_song_id
                }
            }))
            .unwrap();
            assert!(snapshot.current_song_id.is_none());
        }
    }

    #[test]
    fn room_status_parsing_keeps_absent_optional_values_and_rejects_bad_envelopes() {
        let snapshot =
            parse_room_snapshot(&json!({"code": 200, "data": {"inRoom": false}})).unwrap();
        assert!(!snapshot.in_room);
        assert!(snapshot.current_song_id.is_none());
        assert!(snapshot.play_status.is_none());
        assert!(snapshot.current_progress_ms.is_none());
        assert!(matches!(
            parse_room_snapshot(&json!({"code": 500, "data": {"inRoom": false}})),
            Err("status endpoint rejected the request")
        ));
        assert!(matches!(
            parse_room_snapshot(&json!({"code": 200, "data": {}})),
            Err("status response has no inRoom flag")
        ));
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
        assert_eq!(
            tracked.apply(&loading, t0 + Duration::from_millis(500)),
            None
        );
        assert_eq!(tracked.song_id, None);
        // Slow load (3.5 s later) must not count Track 42.
        assert_eq!(
            tracked.apply(
                &changed(2, Some("43"), true),
                t0 + Duration::from_millis(3500)
            ),
            None
        );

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
