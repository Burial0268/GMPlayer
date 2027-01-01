//! Event emission and status reporting: the `EventEmitter` handle plus the
//! position-anchor / seek-ack / SyncStatus publishing helpers shared by every
//! other `AudioPlayer` concern.

use std::sync::Arc;

use crate::types::{AudioThreadEvent, NativeSessionSnapshot, PlaybackPhase, TrackIdentity};

use super::bus::EventBus;

use super::api::SeekRequest;
use super::{AudioPlayer, PlaybackIntent};

impl AudioPlayer {
    pub(super) fn emitter(&self) -> EventEmitter {
        EventEmitter::new(Arc::clone(&self.bus))
    }

    pub(super) async fn emit_many(&self, events: Vec<AudioThreadEvent>) {
        let emitter = self.emitter();
        for event in events {
            let _ = emitter.emit(event).await;
        }
    }

    pub(super) fn clock_position(&self) -> f64 {
        self.clock.lock().position()
    }

    /// Retire the current timeline and install its next session projection.
    ///
    /// Call before anchoring a new source or retiring the current track. The
    /// snapshot update and epoch change are atomic with respect to `hello`.
    /// Never call this for a seek, pause, or output-device rebuild.
    pub(super) fn begin_timeline_with_snapshot(
        &self,
        update: impl FnOnce(&mut NativeSessionSnapshot),
    ) -> u64 {
        let epoch = self.clock.lock().begin_epoch();
        self.bus.begin_epoch_and_update_snapshot(epoch, update);
        epoch
    }

    pub(super) fn begin_timeline_without_track(&self) -> u64 {
        self.begin_timeline_with_snapshot(clear_session_track_fields)
    }

    pub(super) async fn publish_position_anchor(&self, is_playing: bool, position: f64) {
        let (position, timeline_epoch) = {
            let mut clock = self.clock.lock();
            (clock.set_anchor(is_playing, position), clock.epoch())
        };
        *self.current_position.write().await = position;
        // Rebuffering pauses the output clock while playback intent stays Playing; keep the
        // snapshot aligned with intent so a reconnecting WebView does not treat a stall as paused.
        let session_playing = is_playing
            || (self.stream_buffering && self.playback_intent == PlaybackIntent::Playing);
        self.bus.emit_with(
            Some(AudioThreadEvent::PlayPosition {
                position,
                timeline_epoch,
                running: is_playing,
            }),
            |session| session.is_playing = session_playing,
        );
    }

    /// Announce the track that has just become the playing one.
    ///
    /// Call once, right after the atomic timeline start and its anchor, when
    /// every field below already describes the new track. It reads them in one
    /// place so the two paths that start a track cannot describe it differently.
    pub(super) async fn emit_track_changed(
        &mut self,
        timeline_epoch: u64,
        load_request_id: Option<u64>,
    ) {
        let source_id = self
            .current_identity
            .as_ref()
            .and_then(|identity| self.manifest.position_of_key(&identity.key()))
            .and_then(|position| self.manifest.entry_at(position))
            .and_then(|entry| entry.source_id.clone());
        let music_info = self.current_audio_info.read().await.clone();
        let quality = self.current_audio_quality.read().await.clone();
        let is_playing = self.clock.lock().is_playing();
        let music_id = self
            .current_song
            .as_ref()
            .map(|s| s.get_id())
            .unwrap_or_default();
        let identity = self.current_identity.clone();
        let playlist_index = self.current_play_index;
        let duration = music_info.duration;
        let position = music_info.position;
        let has_track = self.current_song.is_some();
        let session_music_id = music_id.clone();
        let session_identity = identity.clone();
        // Update the session snapshot in the same bus lock as `TrackChanged` so a
        // `Hello` issued during the post-load prebuffer wait never sees the new
        // epoch paired with the retired track's fields.
        self.bus.emit_with(
            Some(AudioThreadEvent::TrackChanged {
                timeline_epoch,
                music_id,
                identity,
                current_play_index: playlist_index,
                music_info,
                quality,
                is_playing,
                load_request_id,
                source_id,
            }),
            |session| {
                session.has_track = has_track;
                session.music_id = session_music_id;
                session.identity = session_identity;
                session.playlist_index = playlist_index;
                session.position = position;
                session.duration = duration;
                session.is_playing = is_playing;
            },
        );
    }

    /// Mark the session as carrying no track. Called when playback finishes and
    /// nothing has taken over yet, so a frontend booting in that window falls
    /// back to its own startup path instead of adopting a retired track.
    pub(super) fn clear_session_track(&self) {
        self.bus.update(clear_session_track_fields);
    }

    pub(super) async fn emit_seek_committed(&self, seek: SeekRequest) {
        let _ = self
            .emitter()
            .emit(AudioThreadEvent::SeekCommitted {
                request_id: seek.request_id,
                position: seek.position,
            })
            .await;
    }

    pub(super) async fn emit_seek_failed(&self, seek: SeekRequest, error: impl Into<String>) {
        let _ = self
            .emitter()
            .emit(AudioThreadEvent::SeekFailed {
                request_id: seek.request_id,
                position: seek.position,
                error: error.into(),
            })
            .await;
    }

    pub(super) async fn sync_ui(&self) {
        let audio_info = self.current_audio_info.read().await.clone();
        let (position, clock_playing, timeline_epoch) = {
            let clock = self.clock.lock();
            (clock.position(), clock.is_playing(), clock.epoch())
        };
        let is_playing = clock_playing
            || (self.stream_buffering && self.playback_intent == PlaybackIntent::Playing);
        *self.current_position.write().await = position;
        let quality = self.current_audio_quality.read().await.clone();
        let duration = audio_info.duration;
        let music_id = self
            .current_song
            .as_ref()
            .map(|s| s.get_id())
            .unwrap_or_default();

        // The snapshot is refreshed from the same values in the same step as
        // the event, so a `Hello` and `SyncStatus` can never disagree about
        // what is playing.
        let has_track = self.current_song.is_some();
        let personal_fm = self
            .personal_fm
            .as_ref()
            .map(super::personal_fm::PersonalFm::snapshot);
        let manifest_revision = self.manifest.revision();
        let planner_active = self.planner_can_advance();
        let play_mode = self.session_controls.play_mode;
        let identity = self.current_identity.clone();
        let playlist_index = self.current_play_index;
        let volume = self.volume;
        let session_music_id = music_id.clone();

        // Resolved display metadata for the in-process media-session bridge.
        // Built before `audio_info` is moved into the status event; emitted
        // from here so it tracks every path that can change what is playing
        // (track load, AutoMix completion, output rebuild, seek). Consumers
        // dedup on `same_metadata`.
        let now_playing = self.now_playing_info(&audio_info, position, is_playing);

        let status_event = AudioThreadEvent::SyncStatus {
            music_id,
            music_info: audio_info,
            is_playing,
            duration,
            position,
            volume: self.volume,
            load_position: self.published_buffered,
            current_play_index: self.current_play_index,
            quality,
            identity: identity.clone(),
            timeline_epoch,
        };
        self.bus.emit_with(Some(status_event), |session| {
            session.has_track = has_track;
            session.personal_fm = personal_fm;
            session.music_id = session_music_id;
            session.identity = identity;
            session.playlist_index = playlist_index;
            session.position = position;
            session.duration = duration;
            session.is_playing = is_playing;
            session.volume = volume;
            session.manifest_revision = manifest_revision;
            session.planner_active = planner_active;
            session.play_mode = play_mode;
        });
        let _ = self
            .emitter()
            .emit(AudioThreadEvent::NowPlayingChanged { info: now_playing })
            .await;
    }

    /// The single projection of [`PlaybackPhase`]; the rules are `derive_phase`.
    /// The OS media session reads the same value (`now_playing_info`), so no
    /// surface combines the flags differently. Reports the user's intent beside
    /// the clock: a stalled stream freezes the clock while the user still plays.
    pub(super) fn playback_phase(&self) -> PublishedPhase {
        let announced = self
            .announced_track
            .as_ref()
            .filter(|(identity, _)| self.current_identity.as_ref() != Some(identity))
            .map(|(identity, _)| identity.clone());
        let phase = derive_phase(PhaseInputs {
            resolving: self.resolving_source,
            load_in_flight: self.load_in_flight,
            announced: announced.is_some(),
            failed: self.load_error.is_some(),
            has_track: self.current_song.is_some(),
            fm_waiting: matches!(&self.personal_fm, Some(fm) if fm.desired_playing && !fm.auth_failed),
            ended: self.playback_ended,
            seeking: self.seek_in_flight,
            wants_playing: self.playback_intent == PlaybackIntent::Playing,
            stream_buffering: self.stream_buffering,
            // `!=`, not `>`: an output rebuild restarts the count from zero.
            heard: self.output.writer().render_clock().rendered_samples() != self.first_audio_mark,
        });
        PublishedPhase {
            phase,
            wants_playing: self.playback_intent == PlaybackIntent::Playing,
            error: (phase == PlaybackPhase::Error)
                .then(|| self.load_error.clone())
                .flatten(),
            // The announced track is the one being resolved or loaded.
            identity: announced.or_else(|| self.current_identity.clone()),
        }
    }

    /// Publish the phase if it moved. Called after every loop iteration, and
    /// where a single handler crosses an edge it would otherwise hide (a load
    /// that starts and finishes inside one message, a seek).
    pub(super) async fn publish_playback_phase(&mut self) {
        let current = self.playback_phase();
        if self.published_phase.as_ref() == Some(&current) {
            return;
        }
        self.published_phase = Some(current.clone());
        let PublishedPhase {
            phase,
            wants_playing,
            error,
            identity,
        } = current;
        let timeline_epoch = self.clock.lock().epoch();
        let _ = self
            .emitter()
            .emit(AudioThreadEvent::PlaybackPhaseChanged {
                phase,
                wants_playing,
                error,
                identity,
                timeline_epoch,
            })
            .await;
    }

    /// The decoder is up and playing into an output that has not rendered any
    /// of it: the `Loading → Playing` edge is due as soon as the device moves,
    /// and nothing else in the loop would notice it promptly.
    pub(super) fn awaiting_first_audio(&self) -> bool {
        !self.load_in_flight
            && self.current_decoder_handle.is_some()
            && self
                .published_phase
                .as_ref()
                .is_some_and(|published| published.phase == PlaybackPhase::Loading)
    }

    /// A load is starting: whatever ended or failed before it is history.
    pub(super) fn clear_settled_phase(&mut self) {
        self.playback_ended = false;
        self.load_error = None;
    }

    /// Seconds of the current track that can play without waiting on a download.
    fn buffered_position(&self) -> f64 {
        if self.current_song.is_none() {
            return 0.0;
        }
        let duration = self.clock.lock().duration();
        let landed = self
            .current_local_path
            .as_deref()
            .and_then(crate::source::buffered_bytes);
        match landed {
            // shortcut: bytes map to time linearly, which is exact only for
            // constant bitrate; upgrade to the demuxer's seek index if a VBR
            // file's bar is visibly off.
            Some((end, total)) if total > 0 && end < total => duration * end as f64 / total as f64,
            _ => duration,
        }
    }

    /// Publish the buffered position when it moved by half a second or landed.
    pub(super) async fn publish_buffered_position(&mut self) {
        let position = self.buffered_position();
        let previous = self.published_buffered;
        let landed = position >= self.clock.lock().duration();
        if position == previous || ((position - previous).abs() < 0.5 && !landed) {
            return;
        }
        self.published_buffered = position;
        let _ = self
            .emitter()
            .emit(AudioThreadEvent::LoadProgress { position })
            .await;
    }

    /// Publish only the OS media-session projection, with no `SyncStatus`.
    ///
    /// For changes that exist purely for the session — announcing the track a
    /// backend-driven advance is heading for, and retracting it if that
    /// advance fails. Both happen in the window where `current_song` is
    /// already `None`, so a full `sync_ui` would push an empty transport
    /// snapshot at a frontend that has no use for it.
    pub(super) async fn publish_now_playing(&self) {
        let audio_info = self.current_audio_info.read().await.clone();
        let (position, is_playing) = {
            let clock = self.clock.lock();
            (clock.position(), clock.is_playing())
        };
        let info = self.now_playing_info(&audio_info, position, is_playing);
        let _ = self
            .emitter()
            .emit(AudioThreadEvent::NowPlayingChanged { info })
            .await;
    }
}

fn clear_session_track_fields(session: &mut NativeSessionSnapshot) {
    session.has_track = false;
    session.music_id.clear();
    session.identity = None;
    session.playlist_index = 0;
    session.position = 0.0;
    session.duration = 0.0;
    session.is_playing = false;
    session.quality = None;
}

// ── EventEmitter helper (mirrors AMLL's AudioPlayerEventEmitter) ──

/// The player's handle on the bus. `emit` is still `async` and fallible only
/// so the many `let _ = emitter.emit(..).await` sites need not change; it
/// neither waits nor fails.
#[derive(Clone)]
pub(super) struct EventEmitter {
    bus: Arc<EventBus>,
}

impl EventEmitter {
    pub(super) fn new(bus: Arc<EventBus>) -> Self {
        Self { bus }
    }

    pub(super) async fn emit(&self, event: AudioThreadEvent) -> anyhow::Result<()> {
        self.bus.emit(event);
        Ok(())
    }
}

/// One published value of the play-state machine, compared whole for edges.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct PublishedPhase {
    pub(super) phase: PlaybackPhase,
    pub(super) wants_playing: bool,
    pub(super) error: Option<String>,
    pub(super) identity: Option<TrackIdentity>,
}

/// What the phase is decided from.
#[derive(Clone, Copy, Default)]
struct PhaseInputs {
    /// The planner is resolving its next track's source.
    resolving: bool,
    load_in_flight: bool,
    /// A track other than the loaded one is announced and not loading yet.
    announced: bool,
    /// The last load failed.
    failed: bool,
    has_track: bool,
    /// Personal FM wants audio and has no track yet.
    fm_waiting: bool,
    /// The last track finished and nothing followed.
    ended: bool,
    seeking: bool,
    wants_playing: bool,
    stream_buffering: bool,
    /// The device has rendered something since the track was loaded.
    heard: bool,
}

/// Order is the rule: work toward a new track outranks what the old one left
/// behind, a failure outranks an empty deck, a stall the user is waiting
/// through outranks a seek (the output is held either way, so the spinner
/// stays), a seek outranks the intent it will resume with, and playing is
/// what is left once audio is heard. A stall while paused is a pause.
fn derive_phase(i: PhaseInputs) -> PlaybackPhase {
    if i.resolving {
        PlaybackPhase::Resolving
    } else if i.load_in_flight {
        PlaybackPhase::Loading
    } else if i.announced {
        // Named by the page, which resolves the source before it hands it over.
        PlaybackPhase::Resolving
    } else if i.failed {
        PlaybackPhase::Error
    } else if !i.has_track {
        if i.fm_waiting {
            PlaybackPhase::Resolving
        } else if i.ended {
            PlaybackPhase::Ended
        } else {
            PlaybackPhase::Idle
        }
    } else if i.wants_playing && i.stream_buffering {
        PlaybackPhase::Buffering
    } else if i.seeking {
        PlaybackPhase::Seeking
    } else if !i.wants_playing {
        PlaybackPhase::Paused
    } else if !i.heard {
        // The decoder is up but the user still hears silence.
        PlaybackPhase::Loading
    } else {
        PlaybackPhase::Playing
    }
}

#[cfg(test)]
mod phase_tests {
    use super::*;

    #[test]
    fn phase_follows_load_then_intent_then_stall_then_audio() {
        let playing = PhaseInputs {
            has_track: true,
            wants_playing: true,
            heard: true,
            ..Default::default()
        };
        let cases = [
            (PhaseInputs::default(), PlaybackPhase::Idle),
            (
                PhaseInputs {
                    fm_waiting: true,
                    ..Default::default()
                },
                PlaybackPhase::Resolving,
            ),
            (
                PhaseInputs {
                    load_in_flight: true,
                    ..playing
                },
                PlaybackPhase::Loading,
            ),
            (playing, PlaybackPhase::Playing),
            // First play: decoder up, nothing rendered yet.
            (
                PhaseInputs {
                    heard: false,
                    ..playing
                },
                PlaybackPhase::Loading,
            ),
            (
                PhaseInputs {
                    stream_buffering: true,
                    ..playing
                },
                PlaybackPhase::Buffering,
            ),
            // A stall while paused is still a pause, and so is a silent paused load.
            (
                PhaseInputs {
                    wants_playing: false,
                    stream_buffering: true,
                    ..playing
                },
                PlaybackPhase::Paused,
            ),
            (
                PhaseInputs {
                    wants_playing: false,
                    heard: false,
                    ..playing
                },
                PlaybackPhase::Paused,
            ),
        ];
        for (index, (inputs, expected)) in cases.into_iter().enumerate() {
            assert_eq!(derive_phase(inputs), expected, "case {index}");
        }
    }

    #[test]
    fn work_toward_a_new_track_resolves_then_loads() {
        // The planner resolving a URL is not yet loading it.
        let planner = PhaseInputs {
            resolving: true,
            load_in_flight: true,
            has_track: true,
            wants_playing: true,
            heard: true,
            ..Default::default()
        };
        assert_eq!(derive_phase(planner), PlaybackPhase::Resolving);
        // The page announced a track and is resolving it; the old one still plays.
        let announced = PhaseInputs {
            announced: true,
            ..planner
        };
        assert_eq!(
            derive_phase(PhaseInputs {
                resolving: false,
                load_in_flight: false,
                ..announced
            }),
            PlaybackPhase::Resolving
        );
        // A load in flight outranks an announcement it is serving.
        assert_eq!(
            derive_phase(PhaseInputs {
                resolving: false,
                ..announced
            }),
            PlaybackPhase::Loading
        );
    }

    #[test]
    fn a_failed_load_is_an_error_not_the_track_before_it() {
        // The intent survives a failure and the render count moved during the
        // previous track; neither may read as playing.
        let failed = PhaseInputs {
            failed: true,
            has_track: true,
            wants_playing: true,
            heard: true,
            ..Default::default()
        };
        assert_eq!(derive_phase(failed), PlaybackPhase::Error);
        // The next load or announcement supersedes it.
        assert_eq!(
            derive_phase(PhaseInputs {
                load_in_flight: true,
                ..failed
            }),
            PlaybackPhase::Loading
        );
        assert_eq!(
            derive_phase(PhaseInputs {
                announced: true,
                ..failed
            }),
            PlaybackPhase::Resolving
        );
    }

    #[test]
    fn a_finished_queue_ends_and_a_seek_shows_until_committed() {
        let ended = PhaseInputs {
            ended: true,
            wants_playing: true,
            ..Default::default()
        };
        assert_eq!(derive_phase(ended), PlaybackPhase::Ended);
        // Radio waiting for its next track is not the end of anything.
        assert_eq!(
            derive_phase(PhaseInputs {
                fm_waiting: true,
                ..ended
            }),
            PlaybackPhase::Resolving
        );
        let seeking = PhaseInputs {
            seeking: true,
            has_track: true,
            heard: true,
            ..Default::default()
        };
        assert_eq!(derive_phase(seeking), PlaybackPhase::Seeking);
        // A seek inside a stall keeps the stall: no spinner blink on either surface.
        assert_eq!(
            derive_phase(PhaseInputs {
                wants_playing: true,
                stream_buffering: true,
                ..seeking
            }),
            PlaybackPhase::Buffering
        );
        assert_eq!(
            derive_phase(PhaseInputs {
                stream_buffering: true,
                ..seeking
            }),
            PlaybackPhase::Seeking
        );
    }
}
