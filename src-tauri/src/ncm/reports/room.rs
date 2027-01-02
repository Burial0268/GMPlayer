//! The shared-list endpoint returns the most recent command, not a running clock.
//! Membership, transport and playlist hydration therefore have separate lifetimes.

use super::*;

// The page may disappear before returning the receipt. Bound each write by
// the deployed transport timeout (embedded requests have a shorter deadline).
const ROOM_WRITE_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct RoomCommand {
    pub snapshot: RoomSnapshot,
    kind: Option<String>,
    user: Option<String>,
    client_seq: Option<u64>,
    server_seq: Option<u64>,
}

impl RoomCommand {
    pub fn from_status(snapshot: RoomSnapshot) -> Option<Self> {
        snapshot.current_song_id.as_ref()?;
        Some(Self {
            snapshot,
            kind: None,
            user: None,
            client_seq: None,
            server_seq: None,
        })
    }

    pub fn parse(data: &Value) -> Option<Self> {
        let command = data.get("playCommand")?;
        let target = parse_room_song_id(command.get("targetSongId")?)?;
        let kind = command["commandType"]
            .as_str()
            .unwrap_or_default()
            .trim()
            .to_ascii_uppercase();
        let play_status = parse_play_status(&command["playStatus"]).or(match kind.as_str() {
            "GOTO" | "PLAY" | "NEXT" | "PREV" => Some(RoomPlayStatus::Play),
            "PAUSE" => Some(RoomPlayStatus::Pause),
            _ => None,
        });
        Some(Self {
            snapshot: RoomSnapshot {
                in_room: true,
                current_song_id: Some(target),
                play_status,
                current_progress_ms: number(&command["progress"]),
                explicit_seek: matches!(kind.as_str(), "SEEK" | "PROGRESS"),
            },
            kind: Some(kind),
            user: parse_room_song_id(&command["userId"]),
            client_seq: number(&command["clientSeq"]),
            server_seq: number(&command["serverSeq"]),
        })
    }

    fn is_echo(&self, user_id: Option<&str>, sent: &[u64]) -> bool {
        self.user.is_some()
            && self.user.as_deref() == user_id
            && self.client_seq.is_some_and(|seq| sent.contains(&seq))
    }
}

pub(super) fn number(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_str()?.trim().parse().ok())
}

fn parse_play_status(value: &Value) -> Option<RoomPlayStatus> {
    match value.as_str()?.trim().to_ascii_uppercase().as_str() {
        "PLAY" | "PLAYING" => Some(RoomPlayStatus::Play),
        "PAUSE" | "PAUSED" => Some(RoomPlayStatus::Pause),
        "STOP" => Some(RoomPlayStatus::Stop),
        _ => None,
    }
}

pub(super) fn parse_room_snapshot(body: &Value) -> Result<RoomSnapshot, &'static str> {
    if code(body) != Some(200) {
        return Err("status endpoint rejected the request");
    }
    let data = body
        .get("data")
        .filter(|data| data.is_object())
        .ok_or("status response has no data object")?;
    Ok(RoomSnapshot {
        in_room: data["inRoom"]
            .as_bool()
            .ok_or("status response has no inRoom flag")?,
        current_song_id: parse_room_song_id(&data["currentSongId"]),
        play_status: parse_play_status(&data["playStatus"]),
        current_progress_ms: number(&data["currentProgress"]),
        explicit_seek: false,
    })
}

pub(super) fn playlist_of(data: &Value) -> Option<&Value> {
    ["playlist", "playList"]
        .into_iter()
        .filter_map(|key| data.get(key))
        .find(|v| !v.is_null())
}

fn list_ids(list: &Value) -> Option<&Vec<Value>> {
    list.as_array().or_else(|| list["result"].as_array())
}

pub(super) fn parse_room_playlist_ids(body: &Value) -> Result<Vec<String>, &'static str> {
    if code(body) != Some(200) {
        return Err("playlist endpoint rejected the request");
    }
    let playlist = playlist_of(&body["data"]).ok_or("playlist response has no list")?;
    let display = list_ids(&playlist["displayList"])
        .ok_or("playlist response has no displayList.result array")?;
    let mode = playlist["playMode"]
        .as_str()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let ids = if !display.is_empty() && (mode.contains("RANDOM") || mode.contains("SHUFFLE")) {
        list_ids(&playlist["randomList"])
            .filter(|list| !list.is_empty())
            .unwrap_or(display)
    } else {
        display
    };
    ids.iter()
        .map(parse_room_song_id)
        .collect::<Option<Vec<_>>>()
        .ok_or("playlist contains an invalid song id")
}

#[derive(Default)]
pub(super) struct RoomState {
    pub generation: u64,
    pub id: Option<String>,
    pub multi: Option<multi::MultiRoom>,
    pub heartbeat_song: Option<u64>,
    pub pending_target: Option<(String, Instant)>,
    pub loading_target: Option<String>,
    pub last_status_error: Option<Instant>,
    pub last_playback_error: Option<Instant>,
    pub playlist_entries: Vec<NativeManifestEntry>,
    pub details: HashMap<String, Value>,
    pub awaiting_list: bool,
    /// The last confirmed shared ids, excluding a command-only target.
    pub playlist_ids: Vec<String>,
    pub current_song_id: Option<String>,
    pub playlist_loaded: bool,
    pub status: Option<RoomCommand>,
    pub last_command: Option<RoomCommand>,
    pub pending_command: bool,
    /// A new command may arrive after the clear but before its list write.
    pub waiting_for_refill: bool,
    pub sent_goto: Option<RoomCommand>,
    pub local_commands: Vec<u64>,
    pub local_revision: u64,
    pub command_write: Option<(u64, Instant)>,
    pub playlist_write: Option<(u64, Instant)>,
    pub playlist_revision: u64,
    pub hydrating: bool,
    pub hydrated_revision: Option<u64>,
    pub last_playlist_attempt: Option<Instant>,
}

impl RoomState {
    pub fn is_current(&self, id: &str, generation: u64) -> bool {
        self.generation == generation && self.id.as_deref() == Some(id)
    }

    pub fn empty(&self) -> bool {
        self.playlist_loaded && self.playlist_ids.is_empty()
    }

    /// The page can join while an unrelated song is still audible. A heartbeat
    /// needs both a room target and a decoder playing that same identity.
    pub fn take_heartbeat(&mut self, song: u64, periodic: bool) -> bool {
        if self.multi.is_some()
            || self.empty()
            || self.id.is_none()
            || (!periodic && self.heartbeat_song == Some(song))
        {
            return false;
        }
        let matches = match &self.current_song_id {
            Some(target) => target.parse::<u64>().ok() == Some(song),
            None => self.playlist_ids.contains(&song.to_string()),
        };
        if matches {
            self.heartbeat_song = Some(song);
        }
        matches
    }

    fn cancel_playback(&mut self) {
        self.pending_command = false;
        self.pending_target = None;
        self.loading_target = None;
        self.sent_goto = None;
        self.waiting_for_refill = false;
    }

    pub fn read_revision(&self, now: Instant) -> Option<u64> {
        for (_, started) in [self.command_write, self.playlist_write]
            .into_iter()
            .flatten()
        {
            if now.saturating_duration_since(started) < ROOM_WRITE_TIMEOUT {
                return None;
            }
        }
        Some(self.local_revision)
    }

    pub fn finish_local_change(&mut self, (generation, revision): (u64, u64)) {
        if self.generation != generation {
            return;
        }
        for write in [&mut self.command_write, &mut self.playlist_write] {
            write.take_if(|(id, _)| *id == revision);
        }
    }

    pub fn remember_local_change(&mut self, seq: Option<u64>, clear: bool) -> (u64, u64) {
        self.local_revision += 1;
        let write = Some((self.local_revision, Instant::now()));
        if let Some(seq) = seq {
            self.command_write = write;
            self.cancel_playback();
            if self.local_commands.len() == 16 {
                self.local_commands.remove(0);
            }
            self.local_commands.push(seq);
        } else {
            self.playlist_write = write;
            if clear {
                self.cancel_playback();
                self.current_song_id = None;
            }
            // Details started before the write must never replace the edited queue.
            self.awaiting_list = true;
            self.playlist_revision += 1;
            self.last_playlist_attempt = None;
        }
        (self.generation, self.local_revision)
    }

    /// List revisions and playback sequence numbers are independent. In
    /// particular an old playCommand can still accompany a genuine clear.
    pub fn observe(
        &mut self,
        ids: Option<Vec<String>>,
        command: Option<RoomCommand>,
        user_id: Option<&str>,
    ) -> bool {
        let command = command.or_else(|| {
            self.last_command
                .as_ref()
                .is_none_or(|previous| previous.kind.is_none())
                .then(|| self.status.clone())
                .flatten()
        });
        let was_empty = self.empty();
        let previous = self.current_song_id.clone();
        let changed = ids
            .as_ref()
            .is_some_and(|ids| !self.playlist_loaded || &self.playlist_ids != ids);
        if let Some(ids) = ids {
            self.awaiting_list = false;
            self.playlist_loaded = true;
            self.playlist_ids = ids;
        }
        if changed && self.empty() {
            self.cancel_playback();
            self.current_song_id = None;
            self.playlist_entries.clear();
            self.details.clear();
            self.heartbeat_song = None;
        }

        if let Some(next) = command
            && self.last_command.as_ref() != Some(&next)
            && !matches!((next.server_seq, self.last_command.as_ref().and_then(|last| last.server_seq)), (Some(next), Some(last)) if next < last)
        {
            let remote = !next.is_echo(user_id, &self.local_commands);
            self.pending_command = remote && !self.empty();
            self.waiting_for_refill = remote && was_empty && self.empty();
            if !self.empty() {
                self.current_song_id = next.snapshot.current_song_id.clone();
            }
            self.last_command = Some(next);
        }
        if self.waiting_for_refill && !self.empty() {
            if let Some(target) = self
                .last_command
                .as_ref()
                .and_then(|command| command.snapshot.current_song_id.as_ref())
                && self.playlist_ids.contains(target)
            {
                self.pending_command = true;
                self.current_song_id = Some(target.clone());
            }
            self.waiting_for_refill = false;
        }
        if changed || previous != self.current_song_id {
            self.playlist_revision += 1;
            self.last_playlist_attempt = None;
        }
        changed && self.empty()
    }

    pub fn hydration_ids(&self) -> Vec<String> {
        let mut ids = self.playlist_ids.clone();
        if !self.empty()
            && let Some(target) = &self.current_song_id
            && !ids.contains(target)
        {
            ids.push(target.clone());
        }
        ids
    }

    pub fn begin_hydration(&mut self, now: Instant) -> Option<(u64, Vec<String>)> {
        if self.empty()
            || self.awaiting_list
            || self.hydrating
            || self.hydrated_revision == Some(self.playlist_revision)
            || self
                .last_playlist_attempt
                .is_some_and(|last| now.saturating_duration_since(last) < ROOM_PLAYLIST_RETRY)
        {
            return None;
        }
        let ids = self.hydration_ids();
        if self
            .playlist_entries
            .iter()
            .filter_map(|entry| entry.identity.netease_id())
            .eq(ids.iter().map(String::as_str))
        {
            self.hydrated_revision = Some(self.playlist_revision);
            return None;
        }
        self.hydrating = true;
        self.last_playlist_attempt = Some(now);
        Some((self.playlist_revision, ids))
    }

    pub fn actions_for(
        &self,
        snapshot: &RoomSnapshot,
        mut local: LocalPlaybackSnapshot,
    ) -> Vec<RoomAction> {
        // The old track can still be audible while a different source is resolving.
        // Returning to it must interrupt the in-flight load.
        if self
            .pending_target
            .as_ref()
            .is_some_and(|(id, _)| snapshot.current_song_id.as_ref() != Some(id))
        {
            local.song_id = None;
        }
        decide_room_actions(snapshot, &local)
    }

    pub fn pending_snapshot(&self) -> Option<&RoomSnapshot> {
        if !self.pending_command || self.empty() {
            return None;
        }
        Some(&self.last_command.as_ref()?.snapshot)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn command(seq: u64, target: u64) -> RoomCommand {
        RoomCommand::parse(&json!({
            "playCommand": {
                "commandType": "GOTO", "playStatus": "PAUSED", "progress": "8200",
                "serverSeq": seq.to_string(), "clientSeq": "4", "userId": 7,
                "targetSongId": target.to_string()
            }
        }))
        .unwrap()
    }

    #[test]
    fn playback_comes_from_the_shared_list_even_when_status_has_only_members() {
        let status = parse_room_snapshot(&json!({"code":200,"data":{"inRoom":true}})).unwrap();
        let mut room = RoomState {
            status: RoomCommand::from_status(status),
            ..Default::default()
        };
        let ids = vec!["42".into(), "43".into()];
        room.observe(Some(ids.clone()), Some(command(1, 43)), Some("8"));
        let snapshot = room.pending_snapshot().unwrap();
        assert_eq!(snapshot.current_song_id.as_deref(), Some("43"));
        assert_eq!(snapshot.play_status, Some(RoomPlayStatus::Pause));
        assert_eq!(snapshot.current_progress_ms, Some(8200));
        assert_eq!(
            decide_room_actions(snapshot, &LocalPlaybackSnapshot::default()),
            vec![RoomAction::Goto {
                song_id: "43".into()
            }]
        );
        room.pending_target = Some(("43".into(), Instant::now()));
        room.sent_goto = room.last_command.clone();
        finish_pending_room_goto(&mut room, Some(&TrackIdentity::Netease { id: "43".into() }));
        room.observe(Some(ids.clone()), Some(command(1, 43)), Some("8"));
        assert!(
            room.pending_snapshot().is_none(),
            "never rewind to the same command"
        );
        room.observe(Some(ids.clone()), Some(command(2, 42)), Some("8"));
        room.observe(Some(ids), Some(command(1, 43)), Some("8"));
        assert_eq!(
            room.pending_snapshot().unwrap().current_song_id.as_deref(),
            Some("42")
        );
    }

    #[test]
    fn an_explicit_clear_consumes_the_command_and_cancels_its_pending_jump() {
        let mut room = RoomState::default();
        room.observe(Some(vec!["42".into()]), Some(command(2, 42)), None);
        room.pending_target = Some(("42".into(), Instant::now()));
        room.loading_target = Some("42".into());
        assert!(room.observe(Some(vec![]), Some(command(2, 42)), None));
        assert!(room.pending_target.is_none() && room.loading_target.is_none());
        assert!(room.pending_snapshot().is_none());
        assert!(room.hydration_ids().is_empty());
        assert!(!room.observe(Some(vec![]), Some(command(2, 42)), None));
        room.observe(Some(vec!["43".into()]), Some(command(2, 42)), None);
        assert!(room.pending_snapshot().is_none());
        assert_eq!(room.hydration_ids(), ["43"]);
        room.observe(Some(vec!["43".into()]), Some(command(3, 43)), None);
        assert!(room.pending_snapshot().is_some());
    }

    #[test]
    fn command_echoes_require_both_the_sender_and_the_local_sequence() {
        let mut room = RoomState::default();
        room.remember_local_change(Some(4), false);
        room.observe(Some(vec!["42".into()]), Some(command(1, 42)), Some("7"));
        assert!(room.pending_snapshot().is_none());
        room.observe(Some(vec!["42".into()]), Some(command(2, 42)), Some("8"));
        assert!(room.pending_snapshot().is_some());
        room.remember_local_change(Some(5), false);
        let mut other = command(3, 42);
        other.client_seq = Some(6);
        room.observe(Some(vec!["42".into()]), Some(other), Some("7"));
        assert!(room.pending_snapshot().is_some());
    }

    #[test]
    fn transport_during_a_slow_jump_survives_the_first_track_changed() {
        let mut room = RoomState::default();
        room.observe(Some(vec!["42".into()]), Some(command(1, 42)), None);
        room.pending_target = Some(("42".into(), Instant::now()));
        room.sent_goto = room.last_command.clone();
        let mut playing = command(2, 42);
        playing.snapshot.play_status = Some(RoomPlayStatus::Play);
        room.observe(Some(vec!["42".into()]), Some(playing), None);
        finish_pending_room_goto(&mut room, Some(&TrackIdentity::Netease { id: "42".into() }));
        assert_eq!(
            room.pending_snapshot().unwrap().play_status,
            Some(RoomPlayStatus::Play)
        );
    }

    #[test]
    fn a_stale_command_cannot_veto_an_explicit_clear() {
        let mut room = RoomState::default();
        room.observe(Some(vec!["42".into()]), Some(command(10, 42)), None);
        assert!(room.observe(Some(vec![]), Some(command(9, 42)), None));
        assert!(room.empty() && room.pending_snapshot().is_none());
        room.observe(Some(vec!["42".into()]), Some(command(10, 42)), None);
        assert!(
            room.pending_snapshot().is_none(),
            "do not restore the old song"
        );
    }

    #[test]
    fn a_new_command_that_beats_the_refill_is_held_until_its_row_exists() {
        let mut room = RoomState::default();
        room.observe(Some(vec!["42".into()]), Some(command(10, 42)), None);
        room.observe(Some(vec![]), Some(command(10, 42)), None);
        room.observe(Some(vec![]), Some(command(11, 43)), None);
        assert!(room.pending_snapshot().is_none());
        room.observe(Some(vec!["43".into()]), Some(command(11, 43)), None);
        assert_eq!(
            room.pending_snapshot().unwrap().current_song_id.as_deref(),
            Some("43")
        );
    }

    #[test]
    fn a_local_list_write_invalidates_old_details_but_not_a_pending_play_command() {
        let mut room = RoomState::default();
        room.observe(Some(vec!["42".into()]), Some(command(10, 42)), None);
        let (revision, _) = room.begin_hydration(Instant::now()).unwrap();
        room.remember_local_change(None, false);
        assert_ne!(room.playlist_revision, revision);
        assert!(room.pending_snapshot().is_some());
    }

    #[test]
    fn the_first_beat_waits_for_the_room_target_even_when_audio_is_already_playing() {
        let mut room = RoomState {
            id: Some("room".into()),
            ..Default::default()
        };
        assert!(!room.take_heartbeat(42, true));
        room.observe(
            Some(vec!["42".into(), "43".into()]),
            Some(command(1, 43)),
            None,
        );
        assert!(!room.take_heartbeat(42, true));
        assert!(room.take_heartbeat(43, false));
        assert!(!room.take_heartbeat(43, false));
        assert!(room.take_heartbeat(43, true));
        room.observe(Some(vec![]), None, None);
        assert!(!room.take_heartbeat(43, true));
        room.observe(Some(vec!["43".into()]), Some(command(2, 43)), None);
        assert!(room.take_heartbeat(43, false));
    }

    #[test]
    fn a_seek_command_moves_even_within_normal_clock_drift() {
        for kind in ["seek", "PROGRESS"] {
            let mut room = RoomState::default();
            let seek = RoomCommand::parse(&json!({"playCommand": {
                "commandType":kind,"targetSongId":42,"progress":"1000"
            }}));
            room.observe(Some(vec!["42".into()]), seek, None);
            let local = LocalPlaybackSnapshot {
                song_id: Some("42".into()),
                position_secs: 2.0,
                ..Default::default()
            };
            assert_eq!(
                room.actions_for(room.pending_snapshot().unwrap(), local),
                [RoomAction::Seek { position_secs: 1.0 }]
            );
        }
    }

    #[test]
    fn a_play_command_without_a_kind_still_supersedes_membership_status() {
        let mut room = RoomState {
            status: RoomCommand::from_status(command(1, 42).snapshot),
            ..Default::default()
        };
        let command = RoomCommand::parse(&json!({"playCommand": {
            "targetSongId":43,"playStatus":"PAUSE","serverSeq":10
        }}));
        room.observe(Some(vec!["42".into(), "43".into()]), command, None);
        room.observe(None, None, None);
        assert_eq!(room.current_song_id.as_deref(), Some("43"));
    }

    #[test]
    fn a_poll_started_during_a_local_write_cannot_reinstall_the_old_list() {
        let mut room = RoomState::default();
        room.observe(Some(vec!["42".into()]), None, None);
        let before = room.read_revision(Instant::now()).unwrap();
        let list = room.remember_local_change(None, false);
        let transport = room.remember_local_change(Some(5), false);
        assert_eq!(room.read_revision(Instant::now()), None);
        room.finish_local_change(transport);
        assert_eq!(room.read_revision(Instant::now()), None);
        room.finish_local_change((list.0 + 1, list.1));
        assert_eq!(room.read_revision(Instant::now()), None);
        room.finish_local_change(list);
        assert!(room.read_revision(Instant::now()).unwrap() > before);
    }

    #[test]
    fn a_destroyed_page_cannot_hold_playback_polling_forever() {
        let mut room = RoomState::default();
        room.observe(Some(vec!["42".into()]), Some(command(10, 42)), None);
        room.pending_target = Some(("42".into(), Instant::now()));
        let old = room.remember_local_change(None, false);
        let token = room.remember_local_change(None, true);
        assert!(room.pending_target.is_none() && room.pending_snapshot().is_none());
        room.finish_local_change(old);
        assert!(room.read_revision(Instant::now()).is_none());
        assert_eq!(
            room.read_revision(Instant::now() + ROOM_WRITE_TIMEOUT),
            Some(token.1)
        );
    }

    #[test]
    fn a_jump_uses_the_new_order_even_before_details_arrive() {
        let mut room = RoomState {
            playlist_entries: room_manifest_entries(
                &["42".into(), "43".into()],
                &[json!({"id":42,"name":"kept"})],
            ),
            ..Default::default()
        };
        room.observe(
            Some(vec!["43".into(), "45".into(), "42".into()]),
            Some(command(1, 45)),
            None,
        );
        let jump = room_playlist_for_current(&room);
        assert_eq!(
            jump.iter()
                .map(|entry| (entry.playlist_index, entry.identity.netease_id().unwrap()))
                .collect::<Vec<_>>(),
            [(0, "43"), (1, "45"), (2, "42")]
        );
        assert_eq!(jump[2].title.as_deref(), Some("kept"));
    }

    #[test]
    fn a_command_without_a_playlist_is_not_a_clear() {
        let mut room = RoomState::default();
        room.observe(None, Some(command(1, 42)), None);
        assert!(room.pending_snapshot().is_some());
        assert_eq!(room.hydration_ids(), ["42"]);
        room.observe(Some(vec!["42".into(), "43".into()]), None, None);
        room.observe(None, Some(command(2, 43)), None);
        assert_eq!(room.hydration_ids(), ["42", "43"]);
        assert_eq!(room.current_song_id.as_deref(), Some("43"));
    }

    #[test]
    fn a_switch_back_to_the_audible_song_supersedes_a_slow_jump() {
        let mut room = RoomState::default();
        room.observe(
            Some(vec!["42".into(), "43".into()]),
            Some(command(1, 43)),
            None,
        );
        room.pending_target = Some(("43".into(), Instant::now()));
        room.observe(None, Some(command(2, 42)), None);
        let local = LocalPlaybackSnapshot {
            song_id: Some("42".into()),
            ..Default::default()
        };
        assert_eq!(
            room.actions_for(room.pending_snapshot().unwrap(), local),
            [RoomAction::Goto {
                song_id: "42".into()
            }]
        );
    }

    #[test]
    fn a_random_room_uses_playback_order_but_never_undoes_an_explicit_clear() {
        let mut answer = json!({"code":200,"data":{"playlist":{
            "playMode":"SHUFFLE_LOOP","randomList":{"result":["3",2]},
            "displayList":{"result":[2,3]}
        }}});
        assert_eq!(parse_room_playlist_ids(&answer).unwrap(), ["3", "2"]);
        answer["data"]["playlist"]["displayList"]["result"] = json!([]);
        assert!(parse_room_playlist_ids(&answer).unwrap().is_empty());
    }
}

#[cfg(test)]
mod wire_tests {
    use super::*;

    #[test]
    fn camel_case_list_and_zero_sequence_are_not_a_command_only_reply() {
        let mut body = json!({"code":200,"data":{"playCommand":{"serverSeq":0,"targetSongId":"42"},"playList":{"displayList":{"result":["42",43]}}}});
        assert_eq!(parse_room_playlist_ids(&body).unwrap(), ["42", "43"]);
        let first = RoomCommand::parse(&body["data"]).unwrap();
        assert_eq!(first.server_seq, Some(0));
        let mut room = RoomState::default();
        body["data"]["playCommand"]["serverSeq"] = json!("1");
        body["data"]["playCommand"]["targetSongId"] = json!("43");
        room.observe(
            Some(parse_room_playlist_ids(&body).unwrap()),
            RoomCommand::parse(&body["data"]),
            None,
        );
        room.observe(None, Some(first), None);
        assert_eq!(room.current_song_id.as_deref(), Some("43"));
        body["data"]["playList"]["displayList"]["result"] = json!([]);
        assert!(parse_room_playlist_ids(&body).unwrap().is_empty());
    }
}
