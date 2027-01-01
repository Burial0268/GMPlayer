use super::*;

fn info(song: u64, biz: u64, version: u64) -> Value {
    json!({
        "playSong":{"songId":song.to_string(),"songBizId":biz},
        "version":version, "playedTime":8250, "songDuration":240000, "waitSongCount": 2,
        "nextSongs":[{"songId":77}]
    })
}

pub(super) fn clock() -> Timeline {
    Timeline::parse(&info(42, 501, 7), Instant::now()).unwrap()
}

fn room() -> RoomState {
    RoomState {
        id: Some("multi".into()),
        multi: Some(MultiRoom::new("multi")),
        ..Default::default()
    }
}

#[test]
fn multi_clock_versions_order_samples_and_summary_songs_never_become_the_queue() {
    let mut room = room();
    let now = Instant::now();
    let later = now + Duration::from_secs(1);
    room.observe_multi(&info(42, 501, 7), now, later);
    assert!(!room.take_heartbeat(42, true));
    assert_eq!(room.hydration_ids(), ["42"]);
    assert_eq!(
        room.pending_snapshot().unwrap().current_progress_ms,
        Some(9250)
    );
    assert_eq!(room.observe_multi(&info(43, 502, 6), later, later), None);
    room.observe_multi(&info(43, 502, 8), later, later);
    assert_eq!(room.observe_multi(&info(42, 501, 8), now, later), None);
    assert_eq!(room.hydration_ids(), ["43"]);
    assert_eq!(
        room.pending_snapshot().unwrap().current_song_id.as_deref(),
        Some("43")
    );
    let clock = clock().clock;
    assert_eq!(
        clock.position_ms(clock.sampled + Duration::from_secs(4)),
        12250
    );
}

#[test]
fn pausing_crosses_tracks_locally_and_resuming_through_any_phase_ends_it() {
    let mut room = room();
    let now = Instant::now();
    room.observe_multi(&info(42, 501, 7), now, now);
    room.multi_intent(PlaybackPhase::Paused, false);
    room.observe_multi(&info(42, 501, 7), now, now);
    let snapshot = room.pending_snapshot().unwrap();
    assert_eq!(snapshot.play_status, Some(RoomPlayStatus::Pause));
    assert_eq!(snapshot.current_progress_ms, None);
    let later = now + Duration::from_secs(5);
    room.observe_multi(&info(99, 503, 8), later, later);
    let snapshot = room.pending_snapshot().unwrap();
    assert_eq!(snapshot.play_status, Some(RoomPlayStatus::Pause));
    assert_eq!(snapshot.current_progress_ms, Some(8250));
    assert_eq!(snapshot.current_song_id.as_deref(), Some("99"));
    room.multi_intent(PlaybackPhase::Ended, true);
    assert!(room.multi.as_ref().unwrap().paused);
    // A track that loaded during the pause was never heard: it resumes as `Loading`.
    for phase in [
        PlaybackPhase::Loading,
        PlaybackPhase::Buffering,
        PlaybackPhase::Seeking,
        PlaybackPhase::Playing,
    ] {
        room.multi.as_mut().unwrap().paused = true;
        room.multi_intent(phase, true);
        room.observe_multi(&info(99, 503, 8), later, later);
        assert_eq!(
            room.pending_snapshot().unwrap().play_status,
            Some(RoomPlayStatus::Play),
            "{phase:?}"
        );
    }
}

#[test]
fn a_clear_requires_a_missing_pick_and_zero_waiting_and_cannot_be_undone_by_old_reads() {
    let mut room = room();
    let now = Instant::now();
    room.observe_multi(&info(42, 501, 7), now, now);
    room.pending_target = Some(("42".into(), now));
    for data in [
        json!({}),
        json!({"playSong":null}),
        json!({"playSong":null, "waitSongCount":2}),
    ] {
        assert_eq!(room.observe_multi(&data, now, now), None);
        assert!(!room.empty());
    }
    let clear = json!({"version":8,"playSong":null,"waitSongCount":0});
    assert_eq!(room.observe_multi(&clear, now, now), Some(true));
    assert!(room.empty() && room.pending_snapshot().is_none() && room.pending_target.is_none());
    assert_eq!(room.observe_multi(&info(42, 501, 7), now, now), None);
    assert!(room.empty());
    assert_eq!(room.observe_multi(&info(42, 509, 9), now, now), Some(false));
    assert_eq!(room.hydration_ids(), ["42"]);
    assert!(room.pending_snapshot().is_some());
}

#[test]
fn status_and_heartbeat_are_distinct_and_loss_of_contact_is_not_room_closure() {
    let body = json!({"code":200,"data":{"status":"RECONNECT_SUCCESS","multiLtRoomSnapshot":{
        "roomId":"multi","roomPlaySongInfo":info(42,501,7)
    }}});
    assert!(matches!(reply(&body,"multi",false), Reply::Live(i) if i["version"] == 7));
    assert!(matches!(reply(&body, "other", false), Reply::Closed));
    assert!(
        matches!(reply(&json!({"code":200,"data":{"roomPlaySongInfo":info(42,501,8)}}),"multi",true),
        Reply::Live(i) if i["version"] == 8)
    );
    assert!(matches!(
        reply(&json!({"code":488}), "multi", true),
        Reply::Closed
    ));
    for data in [
        json!({"code":500}),
        json!({"code":200}),
        json!({"code":200,"data":{"status":"RECONNECT_SUCCESS"}}),
    ] {
        assert!(matches!(reply(&data, "multi", false), Reply::Invalid));
    }
}

#[test]
fn permission_changes_are_coalesced_and_a_skip_refers_to_only_one_current_recommendation() {
    let mut room = room();
    let now = Instant::now();
    room.observe_multi(&info(42, 501, 7), now, now);
    let multi = room.multi.as_mut().unwrap();
    assert!(multi.claim_skip().is_none());
    multi.permissions(
        &json!({"multiRoomPermission":{"addSong":true,"switchSong":true,"specialOperate":true}}),
        0,
    );
    assert!(multi.claim_skip().is_none());
    multi.permissions(
        &json!({"multiRoomPermission":{"addSong":true,"switchSong":true},"nextAddSongDuration":3}),
        100,
    );
    let status = multi.changed_status().unwrap();
    assert!(status.can_add && status.can_skip);
    assert_eq!(status.add_after, 3100);
    assert!(multi.changed_status().is_none());
    assert_eq!(multi.claim_skip(), Some(("multi".into(), 42, "501".into())));
    assert!(multi.claim_skip().is_none());
    room.multi_finished();
    room.pending_command = false;
    room.observe_multi(&info(42, 501, 7), now, now);
    assert!(room.pending_snapshot().is_none());
    room.observe_multi(&info(42, 502, 8), now, now);
    assert!(room.pending_snapshot().unwrap().explicit_seek);
    assert_eq!(
        room.multi.as_mut().unwrap().claim_skip(),
        Some(("multi".into(), 42, "502".into()))
    );
    let rev = room.local_revision;
    room.refresh_multi(None);
    assert_ne!(room.local_revision, rev);
}

#[test]
fn a_page_skip_is_not_sent_again_and_is_reread_soon_until_the_room_moves_on() {
    let mut room = room();
    let now = Instant::now();
    room.observe_multi(&info(42, 501, 7), now, now);
    room.multi.as_mut().unwrap().status.can_skip = true;
    room.refresh_multi(Some("500".into()));
    assert!(room.multi.as_ref().unwrap().skip_in_flight.is_none());
    room.refresh_multi(Some("501".into()));
    // The first answer can still name the skipped pick.
    room.observe_multi(&info(42, 501, 7), now, now);
    let multi = room.multi.as_mut().unwrap();
    assert!(!multi.changed_status().unwrap().can_skip);
    assert!(multi.claim_skip().is_none());
    assert_eq!(multi.status_period(Instant::now()), SKIP_READ_PERIOD);
    assert_eq!(
        multi.status_period(Instant::now() + SKIP_READ_WINDOW),
        ROOM_STATUS_PERIOD
    );
    room.observe_multi(&info(42, 502, 8), now, now);
    let multi = room.multi.as_mut().unwrap();
    assert!(multi.changed_status().unwrap().can_skip);
    assert_eq!(multi.status_period(Instant::now()), ROOM_STATUS_PERIOD);
}

#[test]
fn paused_preheat_keeps_the_first_anchor_until_the_jump_is_queued() {
    let mut room = room();
    let now = Instant::now();
    room.observe_multi(&info(42, 501, 7), now, now);
    room.multi_intent(PlaybackPhase::Paused, false);
    room.pending_command = false;
    room.observe_multi(&info(43, 502, 8), now, now);
    room.pending_target = Some(("43".into(), now));
    let later = now + Duration::from_secs(5);
    let mut update = info(43, 502, 8);
    update["playedTime"] = json!(13250);
    room.observe_multi(&update, later, later);
    assert_eq!(
        room.pending_snapshot().unwrap().current_progress_ms,
        Some(8250)
    );
    room.sent_goto = room.last_command.clone();
    finish_pending_room_goto(&mut room, Some(&TrackIdentity::Netease { id: "43".into() }));
    room.observe_multi(&update, later, later);
    assert!(
        room.pending_snapshot()
            .is_none_or(|s| s.current_progress_ms.is_none())
    );
}

#[test]
fn switching_before_the_next_page_keeps_the_published_queue_until_it_arrives() {
    let mut room = room();
    let now = Instant::now();
    room.observe_multi(&info(42, 501, 7), now, now);
    room.observe(Some(vec!["42".into(), "44".into()]), None, None);
    room.playlist_entries = room_manifest_entries(&room.playlist_ids, &[]);
    room.observe_multi(&info(99, 510, 8), now, now);
    assert_eq!(room.hydration_ids(), ["99", "42", "44"]);
    room.observe(Some(vec!["99".into(), "100".into()]), None, None);
    assert_eq!(room.hydration_ids(), ["99", "100"]);
}
