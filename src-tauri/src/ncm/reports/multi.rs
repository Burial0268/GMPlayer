//! Friend rooms have a running server timeline. A user's pause belongs to the
//! local output only. A recommendation (bizId) can repeat a song (songId).

use super::*;
use gmplayer_audio_backend::{NativeMultiRoomStatus, PlaybackPhase, RoomClock};
use room::number;
use tokio::sync::Notify;

mod queue;
#[cfg(test)]
mod tests;

const SKIP_READ_PERIOD: Duration = Duration::from_millis(800);
const SKIP_READ_WINDOW: Duration = Duration::from_secs(5);

#[derive(Clone, Debug, PartialEq, Eq)]
struct Timeline {
    clock: RoomClock,
    biz: String,
    version: u64,
    waiting: Option<u64>,
}

impl Timeline {
    fn parse(info: &Value, sampled: Instant) -> Option<Self> {
        Some(Self {
            clock: RoomClock {
                song_id: parse_room_song_id(&info["playSong"]["songId"])?,
                played_ms: number(&info["playedTime"])?,
                duration_ms: number(&info["songDuration"]).filter(|ms| *ms > 0),
                sampled,
            },
            biz: parse_room_song_id(&info["playSong"]["songBizId"])?,
            version: number(&info["version"])?,
            waiting: number(&info["waitSongCount"]),
        })
    }
}

pub(super) struct MultiRoom {
    wake: Arc<Notify>,
    status: NativeMultiRoomStatus,
    published: Option<NativeMultiRoomStatus>,
    timeline: Option<Timeline>,
    watermark: Option<(u64, Instant)>,
    paused: bool,
    finished: bool,
    /// A skip that was sent, until the room moves on or refuses it. A second one would skip the
    /// next pick.
    skip_in_flight: Option<(String, Instant)>,
    queue: queue::QueueState,
    status_error: bool,
    heartbeat_error: bool,
}

impl MultiRoom {
    pub(super) fn new(id: &str) -> Self {
        Self {
            wake: Arc::default(),
            status: NativeMultiRoomStatus {
                room_id: id.into(),
                ..Default::default()
            },
            published: None,
            timeline: None,
            watermark: None,
            paused: false,
            finished: false,
            skip_in_flight: None,
            queue: Default::default(),
            status_error: false,
            heartbeat_error: false,
        }
    }

    pub(super) fn closed(&self) -> NativeMultiRoomStatus {
        NativeMultiRoomStatus {
            room_id: self.status.room_id.clone(),
            closed: true,
            ..Default::default()
        }
    }

    fn permissions(&mut self, data: &Value, now_ms: u64) {
        if let Some(p) = data.get("multiRoomPermission") {
            let ordinary = p["specialOperate"] != true;
            self.status.can_add = ordinary && p["addSong"] == true;
            self.status.can_skip = ordinary && p["switchSong"] == true;
        }
        if let Some(seconds) = number(&data["nextAddSongDuration"]) {
            self.status.add_after = if seconds == 0 {
                0
            } else {
                now_ms.saturating_add(seconds.saturating_mul(1000))
            };
        }
    }

    fn changed_status(&mut self) -> Option<NativeMultiRoomStatus> {
        self.status.error = self.heartbeat_error || self.status_error || self.queue.error;
        let mut status = self.status.clone();
        status.can_skip &= !self.finished && self.skip_in_flight.is_none();
        if self.published.as_ref() == Some(&status) {
            return None;
        }
        self.published = Some(status.clone());
        Some(status)
    }

    fn publish(&mut self, state: &PlayerState) {
        state.set_room_clock(self.timeline.as_ref().map(|t| t.clock.clone()));
        if let Some(status) = self.changed_status() {
            state.publish_multi_room_status(status);
        }
    }

    fn claim_skip(&mut self) -> Option<(String, u64, String)> {
        if !self.status.can_skip || self.skip_in_flight.is_some() || self.finished {
            return None;
        }
        let song = self.status.song_id?;
        let biz = self.status.biz_id.clone()?;
        self.skip_in_flight = Some((biz.clone(), Instant::now()));
        Some((self.status.room_id.clone(), song, biz))
    }

    /// The first answer after a skip can still name the pick that was skipped.
    fn status_period(&self, now: Instant) -> Duration {
        match &self.skip_in_flight {
            Some((_, at)) if now.saturating_duration_since(*at) < SKIP_READ_WINDOW => {
                SKIP_READ_PERIOD
            }
            _ => ROOM_STATUS_PERIOD,
        }
    }
}

impl RoomState {
    pub(super) fn refresh_multi(&mut self, skipped: Option<String>) {
        if let Some(multi) = self.multi.as_mut() {
            if skipped.is_some() && skipped == multi.status.biz_id {
                multi.skip_in_flight = skipped.map(|biz| (biz, Instant::now()));
            }
            self.local_revision += 1;
            multi.queue.invalidate();
            multi.wake.notify_one();
        }
    }

    /// After end-of-stream wait for a new recommendation, even if the server
    /// is still finishing the previous one. Only a user action requests a skip.
    pub(super) fn multi_finished(&mut self) {
        if let Some(multi) = &mut self.multi
            && multi.timeline.is_some()
            && self.pending_target.is_none()
        {
            multi.finished = true;
            self.pending_command = false;
            multi.wake.notify_one();
        }
    }

    /// A local pause or resume. The player itself goes back to the room's position
    /// (`RoomClock`), since an event arrives only after the output has started.
    pub(super) fn multi_intent(&mut self, phase: PlaybackPhase, wants_playing: bool) {
        let Some(multi) = self.multi.as_mut() else {
            return;
        };
        if !matches!(
            phase,
            PlaybackPhase::Playing
                | PlaybackPhase::Paused
                | PlaybackPhase::Loading
                | PlaybackPhase::Resolving
                | PlaybackPhase::Seeking
                | PlaybackPhase::Buffering
        ) || multi.paused != wants_playing
            || multi.timeline.is_none()
        {
            return;
        }
        multi.paused = !wants_playing;
        let intent = if wants_playing {
            RoomPlayStatus::Play
        } else {
            RoomPlayStatus::Pause
        };
        for command in [&mut self.last_command, &mut self.sent_goto]
            .into_iter()
            .flatten()
        {
            command.snapshot.play_status = Some(intent);
        }
        if wants_playing && !multi.finished {
            multi.wake.notify_one();
        }
    }

    /// None denotes an incomplete or older sample. Some(true) is an explicit clear.
    fn observe_multi(&mut self, info: &Value, sampled: Instant, now: Instant) -> Option<bool> {
        let multi = self.multi.as_mut()?;
        let timeline = Timeline::parse(info, sampled);
        let clear = info.get("playSong").is_some_and(Value::is_null)
            && number(&info["waitSongCount"]) == Some(0);
        if timeline.is_none() && !clear {
            return None;
        }
        let version = number(&info["version"])
            .or_else(|| multi.watermark.map(|(version, _)| version))
            .unwrap_or_default();
        if multi
            .watermark
            .is_some_and(|last| (version, sampled) < last)
        {
            return None;
        }
        multi.watermark = Some((version, sampled));
        let Some(timeline) = timeline else {
            multi.timeline = None;
            multi.status.song_id = None;
            multi.status.biz_id = None;
            multi.skip_in_flight = None;
            multi.queue.invalidate();
            multi.queue.error = false;
            self.last_command = None;
            return Some(self.observe(Some(Vec::new()), None, None));
        };
        let switched = multi.timeline.as_ref().is_none_or(|old| {
            old.biz != timeline.biz || old.clock.song_id != timeline.clock.song_id
        });
        if switched
            || multi
                .timeline
                .as_ref()
                .is_some_and(|old| old.version != version || old.waiting != timeline.waiting)
        {
            multi.queue.invalidate();
        }
        if switched {
            multi.finished = false;
            multi.skip_in_flight = None;
            self.last_command = None;
        }
        multi.status.song_id = timeline.clock.song_id.parse().ok();
        multi.status.biz_id = Some(timeline.biz.clone());
        let clock = &multi.timeline.insert(timeline).clock;
        if multi.finished {
            return Some(false);
        }
        let waiting = self
            .pending_target
            .as_ref()
            .is_some_and(|(id, _)| id == &clock.song_id);
        let progress = if !multi.paused || switched {
            Some(clock.position_ms(now))
        } else if waiting {
            // Preheating can outlast a poll. Freeze the new pick's first position until loaded.
            self.last_command
                .as_ref()
                .and_then(|c| c.snapshot.current_progress_ms)
        } else {
            None
        };
        let snapshot = RoomSnapshot {
            in_room: true,
            current_song_id: Some(clock.song_id.clone()),
            current_progress_ms: progress,
            play_status: Some(if multi.paused {
                RoomPlayStatus::Pause
            } else {
                RoomPlayStatus::Play
            }),
            explicit_seek: switched,
        };
        // Do not wait on a paginated list to resolve a new target.
        let ids = (!self.playlist_ids.contains(&clock.song_id)).then(|| {
            let mut ids = vec![clock.song_id.clone()];
            ids.extend(
                self.playlist_entries
                    .iter()
                    .filter_map(|entry| entry.identity.netease_id())
                    .filter(|id| *id != clock.song_id)
                    .map(str::to_owned),
            );
            ids
        });
        Some(self.observe(ids, RoomCommand::from_status(snapshot), None))
    }
}

fn query(path: &str, data: Value) -> Value {
    let mut query = json!({
        "uri": format!("/api/listen/together/multi/match/{path}"),
        "crypto": "eapi",
        "data": data
    });
    if path == "song/operate" {
        query["anticheat"] = json!("android");
    }
    query
}

enum Reply<'a> {
    Closed,
    Invalid,
    Live(&'a Value),
}

fn reply<'a>(body: &'a Value, room_id: &str, heartbeat: bool) -> Reply<'a> {
    if code(body) == Some(488) {
        return Reply::Closed;
    }
    if code(body) != Some(200) || !body["data"].is_object() {
        return Reply::Invalid;
    }
    let data = &body["data"];
    if heartbeat {
        let info = &data["roomInfo"];
        if info["roomId"].as_str().is_some_and(|id| id != room_id) {
            return Reply::Invalid;
        }
        if info["roomClosed"] == true {
            return Reply::Closed;
        }
        return Reply::Live(&data["roomPlaySongInfo"]);
    }
    let snapshot = &data["multiLtRoomSnapshot"];
    if data.get("multiLtRoomSnapshot").is_some_and(Value::is_null)
        && data["status"]
            .as_str()
            .is_some_and(|s| !s.is_empty() && s != "RECONNECT_SUCCESS")
    {
        return Reply::Closed;
    }
    let Some(id) = snapshot["roomId"].as_str().filter(|id| !id.is_empty()) else {
        return Reply::Invalid;
    };
    if id != room_id || snapshot["multiRoomInfoDTO"]["roomClosed"] == true {
        return Reply::Closed;
    }
    if data["status"] != "RECONNECT_SUCCESS" {
        return Reply::Invalid;
    }
    Reply::Live(&snapshot["roomPlaySongInfo"])
}

impl Reports {
    /// Status owns permissions, heartbeat owns membership keepalive. Either may
    /// carry a newer track. Neither waits for the other or for song details.
    pub(super) fn start_multi_room(self: &Arc<Self>, room_id: String, generation: u64) {
        for heartbeat in [false, true] {
            let reports = self.clone();
            let id = room_id.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    let (revision, wake) = {
                        let room = reports.room.lock();
                        if !room.is_current(&id, generation) {
                            return;
                        }
                        let Some(multi) = &room.multi else { return };
                        (room.local_revision, multi.wake.clone())
                    };
                    let delay = reports
                        .poll_multi(&id, generation, revision, heartbeat)
                        .await;
                    if heartbeat {
                        tokio::time::sleep(delay).await;
                    } else {
                        let _ = tokio::time::timeout(delay, wake.notified()).await;
                    }
                }
            });
        }
    }

    async fn poll_multi(
        self: &Arc<Self>,
        id: &str,
        generation: u64,
        revision: u64,
        heartbeat: bool,
    ) -> Duration {
        let state = self.app.state::<PlayerState>();
        let config = state.resolver_config();
        let request = if heartbeat {
            query("heartbeat", json!({ "roomId": id }))
        } else {
            query("status/get", json!({}))
        };
        let sampled = Instant::now();
        let body = call(&config, "api", request).await;
        let mut room = self.room.lock();
        if !room.is_current(id, generation) || room.local_revision != revision {
            return ROOM_STATUS_PERIOD;
        }
        let response = body
            .as_ref()
            .map_or(Reply::Invalid, |body| reply(body, id, heartbeat));
        let Some(multi) = room.multi.as_mut() else {
            return ROOM_STATUS_PERIOD;
        };
        let failed = matches!(response, Reply::Invalid);
        if heartbeat {
            multi.heartbeat_error = failed;
        } else {
            multi.status_error = failed;
        }
        let info = match response {
            Reply::Closed => {
                drop(room);
                self.retire_room(generation);
                return ROOM_STATUS_PERIOD;
            }
            Reply::Invalid => {
                multi.publish(&state);
                drop(room);
                self.log_room_error(
                    generation,
                    heartbeat,
                    body.as_ref()
                        .err()
                        .map_or("invalid multi room response", String::as_str),
                );
                return ROOM_STATUS_PERIOD;
            }
            Reply::Live(info) => info,
        };
        let data = &body.as_ref().unwrap()["data"];
        if !heartbeat {
            let now_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64;
            multi.permissions(data, now_ms);
        }
        let was_empty = room.empty();
        let now = Instant::now();
        let applied = room.observe_multi(info, sampled, now);
        if applied == Some(true) || (was_empty && !room.empty()) {
            publish_room_boundary(&state, id, room.empty());
        }
        let multi = room.multi.as_mut().unwrap();
        multi.publish(&state);
        // Read after the answer was applied: it may have ended the wait.
        let delay = if heartbeat {
            Duration::from_secs(number(&data["heartBeatDuration"]).unwrap_or(5).clamp(3, 30))
        } else {
            multi.status_period(now)
        };
        let queue = multi.queue.begin(multi.timeline.as_ref(), now);
        let hydrate = room.begin_hydration(now);
        let snapshot = applied.and_then(|_| room.pending_snapshot().cloned());
        drop(room);
        if let Some((token, clock)) = queue {
            let reports = self.clone();
            let config = config.clone();
            let id = id.to_owned();
            tauri::async_runtime::spawn(async move {
                reports
                    .fetch_multi_queue(id, generation, token, clock, config)
                    .await;
            });
        }
        self.start_hydration(id, generation, hydrate, config);
        if let Some(snapshot) = snapshot {
            self.apply_room_playback(id, generation, revision, &snapshot);
        }
        delay
    }
}

/// Media keys arrive even with no renderer. Next is a room operation, never a local hop.
pub(crate) fn handle_multi_media_action<R: tauri::Runtime>(
    app: &AppHandle<R>,
    msg: &AudioThreadMessage,
) -> bool {
    if !matches!(
        msg,
        AudioThreadMessage::NextSong
            | AudioThreadMessage::PrevSong
            | AudioThreadMessage::SeekAudio { .. }
            | AudioThreadMessage::SetNextPlayMode
    ) {
        return false;
    }
    let Some(reports) = app.try_state::<Arc<Reports>>() else {
        return false;
    };
    let reports = reports.inner().clone();
    let mut room = reports.room.lock();
    let generation = room.generation;
    let Some(multi) = &mut room.multi else {
        return false;
    };
    if !matches!(msg, AudioThreadMessage::NextSong) {
        return true;
    }
    let Some((id, song, biz)) = multi.claim_skip() else {
        return true;
    };
    multi.publish(&app.state::<PlayerState>());
    drop(room);
    tauri::async_runtime::spawn(async move {
        let config = reports.app.state::<PlayerState>().resolver_config();
        let query = query(
            "song/operate",
            json!({
                "roomId": id, "songId": song.to_string(), "bizId": biz, "operate": 4
            }),
        );
        let result = call(&config, "api", query).await;
        let mut room = reports.room.lock();
        if !room.is_current(&id, generation) {
            return;
        }
        let Some(multi) = &mut room.multi else { return };
        if multi
            .skip_in_flight
            .as_ref()
            .is_none_or(|(id, _)| id != &biz)
        {
            return;
        }
        if !result.is_ok_and(|body| {
            code(&body) == Some(200)
                && body["data"]["failedCode"] == 0
                && body["data"]["result"] != false
        }) {
            multi.skip_in_flight = None;
            multi.publish(&reports.app.state::<PlayerState>());
            log::warn!(target: "listen_together", "room skip was not confirmed");
        }
        room.refresh_multi(None);
    });
    true
}
