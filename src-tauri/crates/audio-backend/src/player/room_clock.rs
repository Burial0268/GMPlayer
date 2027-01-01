//! The running timeline of a multi-person room, which goes on while this output is paused.

use std::time::Instant;

use crate::types::TrackIdentity;

use super::AudioPlayer;
use super::api::SeekRequest;

/// Where the room was in `song_id` when the server was asked.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RoomClock {
    pub song_id: String,
    pub played_ms: u64,
    pub duration_ms: Option<u64>,
    pub sampled: Instant,
}

impl RoomClock {
    pub fn position_ms(&self, now: Instant) -> u64 {
        let elapsed = now.saturating_duration_since(self.sampled).as_millis() as u64;
        self.played_ms
            .saturating_add(elapsed)
            .min(self.duration_ms.unwrap_or(u64::MAX))
    }

    fn position_in(&self, track: Option<&TrackIdentity>, now: Instant) -> Option<f64> {
        (track?.netease_id()? == self.song_id).then(|| self.position_ms(now) as f64 / 1000.0)
    }
}

impl AudioPlayer {
    /// The room's position now, if the room is on the current track.
    pub(super) fn room_position(&self) -> Option<f64> {
        self.bus
            .room_clock()?
            .position_in(self.current_identity.as_ref(), Instant::now())
    }

    /// Move to the room's position while the output is still closed, so a resume is
    /// never heard from where the local pause left off.
    pub(super) async fn catch_up_with_room(&mut self) {
        let Some(position) = self.room_position() else {
            return;
        };
        let Some(handle) = &self.current_decoder_handle else {
            return;
        };
        // The seek waits for new PCM, which a paused decoder never delivers.
        let _ = handle.set_paused(false);
        let _ = self
            .process_seek_request(SeekRequest::new(position, None, None))
            .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn the_clock_runs_to_the_end_of_its_own_song_only() {
        let sampled = Instant::now();
        let clock = RoomClock {
            song_id: "42".into(),
            played_ms: 8_250,
            duration_ms: Some(240_000),
            sampled,
        };
        let id = |id: &str| TrackIdentity::Netease { id: id.into() };
        let later = sampled + Duration::from_secs(4);
        assert_eq!(clock.position_in(Some(&id("42")), later), Some(12.25));
        assert_eq!(clock.position_in(Some(&id("43")), later), None);
        assert_eq!(clock.position_in(None, later), None);
        assert_eq!(
            clock.position_ms(sampled + Duration::from_secs(500)),
            240_000
        );
    }

    #[test]
    #[ignore = "requires a local audio output device"]
    fn live_room_start_and_resume_are_first_heard_at_the_room_position() {
        use crate::types::{AudioThreadEvent, AudioThreadMessage, CommandEnvelope};

        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let file = dir.path().join("silent.wav");
            std::fs::write(&file, crate::metadata::silent_wav(44_100, 16, 44_100 * 60)).unwrap();
            let (mut config, server) = super::super::source_resolver::serve_ncm(1, move |_| {
                std::thread::sleep(Duration::from_millis(400));
                serde_json::json!({"code":200,"data":[{"url":file}]}).to_string()
            });
            config.user_id = None;
            let (_tx, messages) = tokio::sync::mpsc::unbounded_channel();
            let (bus, mut events) = super::super::bus::EventBus::new();
            let mut player = AudioPlayer::new(messages, bus.clone()).await.unwrap();
            player.resolver_config = config;
            let clock = RoomClock {
                song_id: "42".into(),
                played_ms: 2_500,
                duration_ms: Some(60_000),
                sampled: Instant::now(),
            };
            bus.set_room_clock(Some(clock.clone()));
            let row = serde_json::from_value(serde_json::json!({
                "identity": {"provider": "netease", "id": "42"},
                "playlistIndex": 0, "hasPc": false, "title": "Track 42"
            }))
            .unwrap();
            let run = CommandEnvelope::internal;
            player
                .process_message(run(AudioThreadMessage::ListenTogetherJumpTo {
                    song_id: "42".into(),
                    position: Some(2.5),
                    is_playing: Some(false),
                    room_playlist: vec![row],
                }))
                .await
                .unwrap();
            assert!(
                bus.session().position >= 2.9,
                "the resolve took 400 ms of the song"
            );

            for resume in [
                AudioThreadMessage::ResumeAudio,
                AudioThreadMessage::ResumeOrPauseAudio,
            ] {
                tokio::time::sleep(Duration::from_millis(700)).await;
                while events.try_recv().is_ok() {}
                let due = clock.position_ms(Instant::now()) as f64 / 1000.0;
                player.process_message(run(resume)).await.unwrap();
                let mut heard = vec![];
                while let Ok(event) = events.try_recv() {
                    if let AudioThreadEvent::PlayPosition {
                        position, running, ..
                    } = event.data
                        && running
                    {
                        heard.push(position);
                    }
                }
                assert!(
                    !heard.is_empty() && heard.iter().all(|position| *position >= due),
                    "{heard:?} starts before {due}"
                );
                player
                    .process_message(run(AudioThreadMessage::PauseAudio))
                    .await
                    .unwrap();
            }
            server.join().unwrap();
        });
    }
}
