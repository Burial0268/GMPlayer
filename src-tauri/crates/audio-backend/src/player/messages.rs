//! `AudioThreadMessage` dispatch: the single `process_message` entry point
//! that maps frontend/self commands onto playback, queue, output, DSP and
//! AutoMix operations.

use std::sync::atomic::Ordering;

use tracing::info;

use crate::analysis::AnalysisCommand;
use crate::output;
use crate::types::*;

use super::api::SeekRequest;
use super::planner_runtime::PlannerDirection;
use super::{AudioPlayer, PlaybackIntent};

impl AudioPlayer {
    pub(super) async fn process_message(&mut self, msg: CommandEnvelope) -> anyhow::Result<()> {
        // Everything emitted from here on acknowledges this command.
        self.bus.take_up_command(msg.cmd);
        let emitter = self.emitter();
        {
            match &msg.data {
                AudioThreadMessage::ResumeAudio => {
                    if self.playback_intent != PlaybackIntent::Playing || self.personal_fm.is_some()
                    {
                        info!(
                            "audio resume (cmd={}, fm={})",
                            msg.cmd,
                            self.personal_fm.is_some()
                        );
                    }
                    if self.personal_fm.is_some() {
                        self.set_personal_fm_playing(true).await;
                        return Ok(());
                    }
                    self.playback_intent = PlaybackIntent::Playing;
                    self.resume_audio_output().await;
                    let current_pos = self.clock_position();
                    self.publish_position_anchor(!self.stream_buffering, current_pos)
                        .await;
                    let _ = emitter
                        .emit(AudioThreadEvent::PlayStatus { is_playing: true })
                        .await;
                }
                AudioThreadMessage::PauseAudio => {
                    if self.playback_intent != PlaybackIntent::Paused || self.personal_fm.is_some()
                    {
                        info!(
                            "audio pause (cmd={}, fm={})",
                            msg.cmd,
                            self.personal_fm.is_some()
                        );
                    }
                    if self.personal_fm.is_some() {
                        self.set_personal_fm_playing(false).await;
                        return Ok(());
                    }
                    self.playback_intent = PlaybackIntent::Paused;
                    let current_pos = self.clock_position();
                    self.output.writer().set_paused(true);
                    if let Some(handle) = &self.current_decoder_handle {
                        let _ = handle.set_paused(true);
                    }
                    if let Some(handle) = &self.secondary_decoder_handle {
                        let _ = handle.set_paused(true);
                    }
                    self.publish_position_anchor(false, current_pos).await;
                    let _ = emitter
                        .emit(AudioThreadEvent::PlayStatus { is_playing: false })
                        .await;
                }
                AudioThreadMessage::ResumeOrPauseAudio => {
                    if let Some(fm) = &self.personal_fm {
                        info!(
                            "audio toggle play/pause -> playing={} (cmd={}, fm=true)",
                            !fm.desired_playing, msg.cmd
                        );
                        self.set_personal_fm_playing(!fm.desired_playing).await;
                        return Ok(());
                    }
                    let was_paused = self.playback_intent == PlaybackIntent::Paused;
                    info!(
                        "audio toggle play/pause -> playing={} (cmd={}, fm=false)",
                        was_paused, msg.cmd
                    );
                    let current_pos = self.clock_position();
                    if was_paused {
                        self.playback_intent = PlaybackIntent::Playing;
                        self.resume_audio_output().await;
                    } else {
                        self.playback_intent = PlaybackIntent::Paused;
                        self.output.writer().set_paused(true);
                        if let Some(handle) = &self.current_decoder_handle {
                            let _ = handle.set_paused(true);
                        }
                        if let Some(handle) = &self.secondary_decoder_handle {
                            let _ = handle.set_paused(true);
                        }
                    }
                    self.publish_position_anchor(was_paused && !self.stream_buffering, current_pos)
                        .await;
                    let _ = emitter
                        .emit(AudioThreadEvent::PlayStatus {
                            is_playing: was_paused,
                        })
                        .await;
                }
                AudioThreadMessage::SeekAudio {
                    position,
                    request_id,
                    expected_music_id,
                } => {
                    self.process_seek_request(SeekRequest::new(
                        *position,
                        *request_id,
                        expected_music_id.clone(),
                    ))
                    .await?;
                }
                AudioThreadMessage::SetVolume { volume } => {
                    self.volume = volume.clamp(0.0, 1.0);
                    self.output.writer().set_volume(self.volume as f32);
                    let _ = emitter
                        .emit(AudioThreadEvent::VolumeChanged {
                            volume: self.volume,
                        })
                        .await;
                }
                AudioThreadMessage::SetVolumeRelative { volume } => {
                    self.volume = (self.volume + volume).clamp(0.0, 1.0);
                    self.output.writer().set_volume(self.volume as f32);
                    let _ = emitter
                        .emit(AudioThreadEvent::VolumeChanged {
                            volume: self.volume,
                        })
                        .await;
                }
                AudioThreadMessage::NextSong => {
                    if self.personal_fm.is_some() {
                        self.advance_personal_fm().await;
                        return Ok(());
                    }
                    // Planner first, for the same reason `handle_decoder_finished`
                    // prefers it: it can reach any track in the list and
                    // re-resolve expired URLs, while the bounded queue holds
                    // only what a live frontend last pushed into it. That is the
                    // difference between the OS media-session "next" button
                    // working and doing nothing once the WebView is gone.
                    if self.planner_can_advance()
                        && self.advance_via_planner_in(PlannerDirection::Next).await
                    {
                        return Ok(());
                    }
                    if self.playback_queue.next().is_none() || !self.sync_current_from_queue() {
                        return Ok(());
                    }
                    self.start_playing_song(true, None, None).await?;
                }
                AudioThreadMessage::NextSongGapless => {
                    if self.personal_fm.is_some() {
                        return Ok(());
                    }
                    // Deliberately queue-only: this is what `handle_decoder_finished`
                    // falls back to *after* the planner already declined or
                    // failed, so re-entering the planner here would retry a
                    // transition that just lost.
                    if self.playback_queue.next().is_none() || !self.sync_current_from_queue() {
                        // The finish that sent this found nothing to follow it.
                        self.playback_ended = self.current_song.is_none();
                        return Ok(());
                    }
                    self.start_playing_song(true, None, None).await?;
                }
                AudioThreadMessage::PrevSong => {
                    if self.personal_fm.is_some() {
                        return Ok(());
                    }
                    if self.planner_can_advance()
                        && self.advance_via_planner_in(PlannerDirection::Prev).await
                    {
                        return Ok(());
                    }
                    if self.playback_queue.prev().is_none() || !self.sync_current_from_queue() {
                        return Ok(());
                    }
                    self.start_playing_song(true, None, None).await?;
                }
                AudioThreadMessage::JumpToSong { song_index } => {
                    if self.personal_fm.is_some() {
                        return Ok(());
                    }
                    if self.playback_queue.set_index(*song_index).is_some()
                        && self.sync_current_from_queue()
                    {
                        self.start_playing_song(true, None, None).await?;
                    }
                }
                AudioThreadMessage::JumpToSongAt {
                    song_index,
                    position,
                } => {
                    if self.personal_fm.is_some() {
                        return Ok(());
                    }
                    if self.playback_queue.set_index(*song_index).is_some()
                        && self.sync_current_from_queue()
                    {
                        self.start_playing_song(true, Some(*position), None).await?;
                    }
                }
                AudioThreadMessage::SetPlaylist {
                    songs,
                    windowed,
                    play_index,
                    initial_position,
                    load_request_id,
                    autoplay,
                } => {
                    if self.personal_fm.is_some() {
                        return Ok(());
                    }
                    let current_id = self.current_song.as_ref().map(SongData::get_id);
                    self.playback_queue.set_playlist(songs.clone(), *windowed);
                    let mut reanchored = false;
                    if play_index.is_none() {
                        if let Some(current_id) = current_id.as_deref() {
                            // Identity wins over the clamped positional index: prefill
                            // windows replace the playlist mid-track, and the window can
                            // contain an entry whose orig_order collides with the stale
                            // index (end-of-list wrap `[cur@5, next@0]`). Re-anchoring by
                            // id keeps `current_song` on what is audibly playing.
                            reanchored = self.playback_queue.set_index_by_song_id(current_id);
                        }
                    }
                    self.playlist = self.playback_queue.playlist_cloned();
                    let should_start = if let Some(index) = *play_index {
                        let positioned = self.playback_queue.set_index(index).is_some();
                        let synced = self.sync_current_from_queue();
                        positioned && synced
                    } else {
                        // Adopt the queue's idea of "current" only when it is safe to.
                        //
                        // `sync_current_from_queue` rewrites `current_song`,
                        // `pending_display` *and* `current_play_index` from whatever
                        // entry the clamped index lands on. Once the planner is
                        // driving, the id match above can never succeed — the backend
                        // holds a Rust-resolved `local:<url>` while the window carries
                        // the frontend's own resolution of the same track — so doing it
                        // unconditionally silently repointed the media session's
                        // metadata and the reported playlist index at a neighbouring
                        // song. That is what made the lock screen show the wrong track
                        // and the frontend correct `index N` on every advance.
                        if songs.is_empty() {
                            // Queue cleared: stop decoders and drop any pending track
                            // announcement or stale identity so `playback_phase()`
                            // settles to `Idle`.
                            if let Some(handle) = self.current_decoder_handle.take() {
                                handle.stop();
                            }
                            if let Some(handle) = self.secondary_decoder_handle.take() {
                                handle.stop();
                            }
                            self.deck_mixer.clear_all();
                            self.sync_current_from_queue();
                            self.current_identity = None;
                            self.pending_identity = None;
                            self.load_in_flight = false;
                            self.settle_announcement();
                            self.clear_session_track();
                            self.publish_now_playing().await;
                        } else if reanchored || self.current_song.is_none() {
                            self.sync_current_from_queue();
                        }
                        false
                    };
                    self.playlist_inited = true;
                    let _ = emitter
                        .emit(AudioThreadEvent::PlayListChanged {
                            playlist: self.playlist.clone(),
                            current_play_index: self.current_play_index,
                        })
                        .await;
                    if should_start {
                        if let Some(play) = autoplay {
                            self.playback_intent = if *play {
                                PlaybackIntent::Playing
                            } else {
                                PlaybackIntent::Paused
                            };
                        }
                        self.start_playing_song(true, *initial_position, *load_request_id)
                            .await?;
                        // The frontend chose this track. Its identity is not
                        // derivable from the transport payload, so drop the
                        // stale anchor and let the manifest the frontend
                        // publishes next re-anchor the cursor authoritatively.
                        self.invalidate_planner_anchor();
                    }
                }
                AudioThreadMessage::SetAnalysis { enabled } => {
                    self.analysis_enabled.store(*enabled, Ordering::Release);
                    let _ = self
                        .analysis_tx
                        .send(AnalysisCommand::SetEnabled { enabled: *enabled });
                }
                AudioThreadMessage::SetFFT { enabled } => {
                    let _ = self
                        .analysis_tx
                        .send(AnalysisCommand::SetFftEnabled { enabled: *enabled });
                }
                AudioThreadMessage::SetFFTRange { from_freq, to_freq } => {
                    let _ = self.analysis_tx.send(AnalysisCommand::SetFreqRange {
                        from: *from_freq,
                        to: *to_freq,
                    });
                }
                AudioThreadMessage::SetEqualizer { config } => {
                    self.dsp_config.equalizer = config.clone();
                    self.dsp_config.enabled = dsp_config_is_active(&self.dsp_config);
                    self.deck_mixer.set_dsp(self.dsp_config.clone());
                }
                AudioThreadMessage::SetDsp { config } => {
                    self.dsp_config = config.clone();
                    self.deck_mixer.set_dsp(self.dsp_config.clone());
                }
                AudioThreadMessage::SetAudioOutput { name } => {
                    let selector = output::OutputDeviceSelector::from_name(name);
                    if selector != self.output_selector {
                        self.cancel_pending_output_refresh();
                        self.output_selector = selector;
                    }
                    self.reset_output_refresh_backoff();
                    self.reset_output_poll_stride();
                    self.clear_output_error();
                    self.request_output_refresh(true, false);
                }
                AudioThreadMessage::SyncStatus => {
                    // Explicit snapshot request from the frontend — emit it here.
                    // `finish_message` no longer emits SyncStatus by default.
                    self.sync_ui().await;
                }
                AudioThreadMessage::Close => {
                    // Handled in run() loop before reaching here.
                }
                AudioThreadMessage::SetMediaControlsEnabled { .. } => {
                    // OS media controls require platform-specific glue (SMTC etc.) —
                    // not yet wired into this backend.
                }
                AudioThreadMessage::AutomixSetEnabled { enabled } => {
                    let events = self.automix.set_enabled(*enabled, self.current_play_index);
                    if !enabled {
                        self.bump_automix_prepare_gen();
                        self.cancel_native_automix_runtime().await;
                    }
                    self.emit_many(events).await;
                }
                AudioThreadMessage::AutomixConfigure { config } => {
                    let events = self
                        .automix
                        .configure(config.clone(), self.current_play_index);
                    if !config.enabled {
                        self.bump_automix_prepare_gen();
                        self.cancel_native_automix_runtime().await;
                    }
                    self.emit_many(events).await;
                }
                AudioThreadMessage::StartPersonalFm { seed } => {
                    self.start_personal_fm(seed.clone()).await;
                }
                AudioThreadMessage::StopPersonalFm { session_id } => {
                    self.stop_personal_fm(*session_id).await;
                }
                AudioThreadMessage::TrashPersonalFm { session_id, id } => {
                    self.trash_personal_fm(*session_id, id.clone()).await;
                }
                AudioThreadMessage::AutomixPrepareNext {
                    current_index,
                    next_index,
                    next_song,
                    current_identity,
                    next_identity,
                    transition_id,
                } => {
                    if self.personal_fm.is_some() {
                        return Ok(());
                    }
                    if !self.native_prepare_matches_current(current_identity.as_ref()) {
                        info!(
                            "AutoMix stale preparation ignored: request_index={}, backend_index={}",
                            current_index, self.current_play_index
                        );
                        self.sync_ui().await;
                        return Ok(());
                    }
                    let next_identity = next_identity
                        .clone()
                        .or_else(|| super::automix_runtime::local_identity(next_song));
                    if self
                        .resume_native_mix(*next_index, next_identity.as_ref(), *transition_id)
                        .await
                    {
                        return Ok(());
                    }
                    info!(
                        "AutoMix prepare requested: current_index={}, next_index={}, transition_id={:?}",
                        current_index, next_index, transition_id
                    );
                    let generation = self.bump_automix_prepare_gen();
                    self.cancel_native_automix_runtime().await;
                    let current_song = self.current_song.clone();
                    let current_source_path = self.current_local_path.clone();
                    let current_duration = Some(self.current_audio_info.read().await.duration)
                        .filter(|duration| *duration > 0.0);
                    let (events, request) = self.automix.begin_prepare_next(
                        generation,
                        *transition_id,
                        *current_index,
                        *next_index,
                        current_song,
                        current_duration,
                        Some(self.clock_position()),
                        self.active_norm_gain,
                        current_source_path,
                        next_song.clone(),
                        next_identity,
                    );
                    if let Some(request) = request {
                        self.spawn_automix_prepare_task(request);
                    }
                    self.emit_many(events).await;
                }
                AudioThreadMessage::AutomixCancel => {
                    if self.native_crossfade_active {
                        info!("AutoMix cancelled by the frontend while armed");
                    }
                    self.bump_automix_prepare_gen();
                    self.cancel_native_automix_runtime().await;
                    let events = self.automix.cancel(self.current_play_index);
                    self.emit_many(events).await;
                }
                AudioThreadMessage::AutomixForceStart { generation } => {
                    if let Some(generation) = generation {
                        if *generation != self.native_crossfade_gen() {
                            return Ok(());
                        }
                    }
                    if self.native_crossfade_active {
                        return Ok(());
                    }
                    if !self.native_automix_incoming_ready() {
                        self.schedule_native_automix_ready_retry(self.native_crossfade_gen());
                        return Ok(());
                    }
                    if let Err(err) = self.start_native_automix_crossfade().await {
                        self.cancel_native_automix_runtime().await;
                        let events = self
                            .automix
                            .mark_failed(err.to_string(), self.current_play_index);
                        self.emit_many(events).await;
                    }
                }
                AudioThreadMessage::AutomixCompleteNative {
                    generation,
                    current_index,
                    position,
                } => {
                    if *generation != self.native_crossfade_gen() {
                        return Ok(());
                    }
                    if self.native_mix.is_none() {
                        self.complete_native_automix(*current_index, *position, None)
                            .await;
                    }
                }
                AudioThreadMessage::SetNativeManifest { manifest } => {
                    self.apply_native_manifest(manifest.clone()).await;
                }
                AudioThreadMessage::ClearNativeManifest { revision } => {
                    self.clear_native_manifest(*revision).await;
                }
                AudioThreadMessage::SetNativeResolverConfig { config } => {
                    self.set_native_resolver_config(config.clone());
                    if self.personal_fm.is_some() {
                        self.publish_personal_fm().await;
                        self.tick_personal_fm().await;
                    }
                }
                AudioThreadMessage::AnnounceTrack { identity, display } => {
                    if self.personal_fm.is_none() {
                        self.announce_track(identity.clone(), display.clone()).await;
                    }
                }
                AudioThreadMessage::SetNativePlannerEnabled { enabled } => {
                    self.set_native_planner_enabled(*enabled).await;
                }
                AudioThreadMessage::SyncNativePlannerStatus => {
                    self.emit_planner_status().await;
                }
                AudioThreadMessage::SetSessionControls { controls } => {
                    self.apply_session_controls(controls).await;
                }
                AudioThreadMessage::SetNextPlayMode => {
                    self.cycle_play_mode().await;
                }
                AudioThreadMessage::ToggleFavourite => {
                    self.toggle_favourite().await;
                }
            }
        }
        Ok(())
    }
}

fn dsp_config_is_active(config: &DspConfig) -> bool {
    if config.input_gain_db.abs() >= 0.001 || config.output_gain_db.abs() >= 0.001 {
        return true;
    }
    if config.limiter.enabled {
        return true;
    }
    config.equalizer.enabled
        && (config.equalizer.preamp_db.abs() >= 0.001
            || config
                .equalizer
                .bands
                .iter()
                .any(|band| band.enabled && band.gain_db.abs() >= 0.001))
}
