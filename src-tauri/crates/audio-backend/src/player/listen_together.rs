//! The app filters repeated and locally issued room commands before calling
//! this decision function. The Web store applies the same transport rules.

/// Ordinary clock drift needs no correction. An explicit seek always wins.
pub const REMOTE_SEEK_TOLERANCE_SECS: f64 = 3.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RoomPlayStatus {
    Play,
    Pause,
    Stop,
}

/// Playback from the room's playCommand, or a status response with live playback fields.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RoomSnapshot {
    pub in_room: bool,
    /// Netease id. `None` when the room has not reported a track yet.
    pub current_song_id: Option<String>,
    pub play_status: Option<RoomPlayStatus>,
    pub current_progress_ms: Option<u64>,
    pub explicit_seek: bool,
}

/// What this client is doing.
#[derive(Debug, Clone, Default)]
pub struct LocalPlaybackSnapshot {
    /// Netease id of `current_identity`, when it is a Netease track.
    pub song_id: Option<String>,
    pub is_playing: bool,
    pub position_secs: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum RoomAction {
    /// The room is gone — tear down the session.
    Leave,
    /// Switch to this track. Position and play state follow from the load.
    Goto {
        song_id: String,
    },
    Resume,
    Pause,
    Seek {
        position_secs: f64,
    },
}

/// Decide what to apply from a polled room state.
///
/// Returns actions in application order. An empty result is the steady state —
/// including for our own echoed commands.
pub fn decide_room_actions(room: &RoomSnapshot, local: &LocalPlaybackSnapshot) -> Vec<RoomAction> {
    if !room.in_room {
        return vec![RoomAction::Leave];
    }

    // A track change supersedes everything else: the load establishes position
    // and play state on its own, so emitting a seek/pause alongside it would
    // fight the loader.
    if let Some(song_id) = room.current_song_id.as_deref() {
        if local.song_id.as_deref() != Some(song_id) {
            return vec![RoomAction::Goto {
                song_id: song_id.to_string(),
            }];
        }
    }

    let mut actions = Vec::new();

    // Same track: reconcile the timeline, then the transport — matching the
    // frontend order, so a remote "jump then resume" does not resume at the old
    // position first.
    if let Some(progress_ms) = room.current_progress_ms {
        let remote_secs = progress_ms as f64 / 1000.0;
        let tolerance = if room.explicit_seek {
            0.0
        } else {
            REMOTE_SEEK_TOLERANCE_SECS
        };
        if (local.position_secs - remote_secs).abs() > tolerance {
            actions.push(RoomAction::Seek {
                position_secs: remote_secs,
            });
        }
    }

    match room.play_status {
        Some(RoomPlayStatus::Play) if !local.is_playing => actions.push(RoomAction::Resume),
        // `Stop` is reported for a room that has not started; treat it as pause
        // rather than inventing a third local state.
        Some(RoomPlayStatus::Pause | RoomPlayStatus::Stop) if local.is_playing => {
            actions.push(RoomAction::Pause)
        }
        _ => {}
    }

    actions
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local(song: Option<&str>, is_playing: bool, position_secs: f64) -> LocalPlaybackSnapshot {
        LocalPlaybackSnapshot {
            song_id: song.map(str::to_string),
            is_playing,
            position_secs,
        }
    }

    fn room(song: Option<&str>, status: RoomPlayStatus, progress_ms: u64) -> RoomSnapshot {
        RoomSnapshot {
            in_room: true,
            current_song_id: song.map(str::to_string),
            play_status: Some(status),
            current_progress_ms: Some(progress_ms),
            explicit_seek: false,
        }
    }

    #[test]
    fn a_closed_room_is_the_only_thing_that_tears_down() {
        let closed = RoomSnapshot {
            in_room: false,
            ..Default::default()
        };
        assert_eq!(
            decide_room_actions(&closed, &local(Some("1"), true, 10.0)),
            vec![RoomAction::Leave]
        );
    }

    /// The headline property: the server echoes our own commands back. If we
    /// are already in the state it describes, acting would be a feedback loop
    /// — the exact bug that bit the frontend playlist sync.
    #[test]
    fn our_own_echoed_state_produces_no_actions() {
        let snapshot = room(Some("777"), RoomPlayStatus::Play, 42_000);
        assert!(decide_room_actions(&snapshot, &local(Some("777"), true, 42.0)).is_empty());
    }

    #[test]
    fn a_different_remote_track_wins_and_suppresses_everything_else() {
        // Deliberately also mismatched on progress and play state: the load
        // establishes both, so a concurrent seek/pause would fight it.
        let snapshot = room(Some("999"), RoomPlayStatus::Pause, 0);
        assert_eq!(
            decide_room_actions(&snapshot, &local(Some("777"), true, 120.0)),
            vec![RoomAction::Goto {
                song_id: "999".into()
            }]
        );
    }

    #[test]
    fn adopting_a_track_we_have_no_local_identity_for_is_a_goto() {
        let snapshot = room(Some("999"), RoomPlayStatus::Play, 0);
        assert_eq!(
            decide_room_actions(&snapshot, &local(None, false, 0.0)),
            vec![RoomAction::Goto {
                song_id: "999".into()
            }]
        );
    }

    #[test]
    fn a_room_that_reports_no_track_never_forces_a_goto() {
        let snapshot = RoomSnapshot {
            in_room: true,
            current_song_id: None,
            play_status: Some(RoomPlayStatus::Play),
            current_progress_ms: Some(5_000),
            explicit_seek: false,
        };
        // Absent data must not be read as "switch to nothing".
        assert!(decide_room_actions(&snapshot, &local(Some("777"), true, 5.0)).is_empty());
    }

    #[test]
    fn ordinary_drift_never_seeks() {
        let snapshot = room(Some("777"), RoomPlayStatus::Play, 44_000);
        // 2 s apart: two clients drift this much on their own. Seeking here
        // would stutter playback on every poll.
        assert!(decide_room_actions(&snapshot, &local(Some("777"), true, 42.0)).is_empty());
    }

    #[test]
    fn a_real_remote_seek_is_applied_in_both_directions() {
        let forward = room(Some("777"), RoomPlayStatus::Play, 120_000);
        assert_eq!(
            decide_room_actions(&forward, &local(Some("777"), true, 42.0)),
            vec![RoomAction::Seek {
                position_secs: 120.0
            }]
        );

        let backward = room(Some("777"), RoomPlayStatus::Play, 5_000);
        assert_eq!(
            decide_room_actions(&backward, &local(Some("777"), true, 42.0)),
            vec![RoomAction::Seek { position_secs: 5.0 }]
        );
    }

    #[test]
    fn transport_mismatches_resolve_to_a_single_action() {
        let playing = room(Some("777"), RoomPlayStatus::Play, 42_000);
        assert_eq!(
            decide_room_actions(&playing, &local(Some("777"), false, 42.0)),
            vec![RoomAction::Resume]
        );

        let paused = room(Some("777"), RoomPlayStatus::Pause, 42_000);
        assert_eq!(
            decide_room_actions(&paused, &local(Some("777"), true, 42.0)),
            vec![RoomAction::Pause]
        );
    }

    #[test]
    fn stop_is_treated_as_pause() {
        let stopped = room(Some("777"), RoomPlayStatus::Stop, 42_000);
        assert_eq!(
            decide_room_actions(&stopped, &local(Some("777"), true, 42.0)),
            vec![RoomAction::Pause]
        );
    }

    /// Seek before transport: a remote "jump then resume" must not resume at
    /// the old position first.
    #[test]
    fn a_seek_and_a_resume_are_ordered_timeline_first() {
        let snapshot = room(Some("777"), RoomPlayStatus::Play, 120_000);
        assert_eq!(
            decide_room_actions(&snapshot, &local(Some("777"), false, 42.0)),
            vec![
                RoomAction::Seek {
                    position_secs: 120.0
                },
                RoomAction::Resume
            ]
        );
    }

    #[test]
    fn a_room_with_no_reported_progress_only_reconciles_transport() {
        let snapshot = RoomSnapshot {
            in_room: true,
            current_song_id: Some("777".into()),
            play_status: Some(RoomPlayStatus::Pause),
            current_progress_ms: None,
            explicit_seek: false,
        };
        assert_eq!(
            decide_room_actions(&snapshot, &local(Some("777"), true, 42.0)),
            vec![RoomAction::Pause]
        );
    }
}
