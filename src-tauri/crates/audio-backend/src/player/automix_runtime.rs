//! Native AutoMix runtime: prepare-task orchestration, secondary-deck
//! preloading, crossfade start/complete scheduling and runtime teardown.
//! The AutoMix *state machine* itself lives in `super::automix`.

use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use tracing::{info, warn};

use crate::decoder::{self, PlaybackSink};
use crate::types::{
    AudioThreadEvent, AudioThreadMessage, AutoMixNativeState, CommandEnvelope, SongData,
    TrackIdentity,
};

use super::automix;
use super::mixer::{BassSwap, CrossfadeParams, DeckId, FadeStyle};
use super::{AudioPlayer, PlaybackIntent};

const AUTOMIX_MIN_INCOMING_BUFFER_SECS: f64 = 0.25;

pub(super) struct NativeMix {
    generation: u64,
    next_index: usize,
    from_id: String,
    to_id: String,
    duration: f64,
    incoming_start: f64,
    incoming_duration: f64,
    pub(super) started: bool,
    incoming_ready: bool,
    pub(super) outgoing_finished: bool,
    playback_id: u64,
    incoming_identity: Option<TrackIdentity>,
}

impl AudioPlayer {
    pub(super) fn spawn_automix_prepare_task(&self, request: automix::AutoMixPrepareRequest) {
        let tx = self.automix_prepare_tx.clone();
        let live = Arc::clone(&self.automix_prepare_generation);
        tokio::spawn(async move {
            let generation = request.generation;
            let transition_id = request.transition_id;
            let current_index = request.current_index;
            let current_id = request.current_id.clone();
            let cancel = automix::PrepareCancel::new(live, generation);
            let abandon = cancel.clone();
            let task = tokio::task::spawn_blocking(move || {
                automix::run_prepare_request_blocking(request, &cancel)
            });
            let result = match tokio::time::timeout(Duration::from_secs(60), task).await {
                Ok(Ok(result)) => result,
                Ok(Err(err)) => automix::AutoMixPrepareResult {
                    generation,
                    transition_id,
                    current_index,
                    current_id,
                    result: Err(format!("AutoMix prepare task failed: {err}")),
                },
                Err(_) => {
                    // The blocking task cannot be aborted; tell it to stop at its next checkpoint
                    // so it lets go of the download and the analysis gate.
                    abandon.abandon();
                    automix::AutoMixPrepareResult {
                        generation,
                        transition_id,
                        current_index,
                        current_id,
                        result: Err("AutoMix prepare timed out".to_string()),
                    }
                }
            };
            let _ = tx.send(result);
        });
    }

    pub(super) async fn handle_automix_prepare_result(
        &mut self,
        result: automix::AutoMixPrepareResult,
    ) {
        if result.generation != self.automix_prepare_generation.load(Ordering::Acquire) {
            return;
        }

        let status_index = result.current_index;
        let events = self.automix.finish_prepare(result, status_index);
        let status = self.automix.status(status_index);
        self.emit_many(events).await;

        if status.state != AutoMixNativeState::Waiting {
            return;
        }

        if let Err(err) = self.preload_native_automix_deck().await {
            warn!("AutoMix preload failed: {err:?}");
            self.cancel_native_automix_runtime().await;
            let events = self
                .automix
                .mark_failed(format!("AutoMix preload failed: {err}"), status_index);
            self.emit_many(events).await;
            return;
        }

        if let Some(start_time) = status.crossfade_start {
            info!(
                "AutoMix prepared: next_index={:?}, start_time={:.3}, duration={:?}",
                status.next_index, start_time, status.crossfade_duration
            );
            if let Err(error) = self.start_native_automix_crossfade().await {
                self.cancel_native_automix_runtime().await;
                let events = self.automix.mark_failed(error.to_string(), status_index);
                self.emit_many(events).await;
            }
        } else {
            warn!(
                "AutoMix prepared without crossfade_start; frontend force-start fallback is required"
            );
        }
    }

    /// An immediate start fades straight into whatever the incoming deck holds,
    /// so a preloaded decoder that has not produced audio yet is asked again
    /// shortly. The scheduled path needs no such guard: the mixer checks the
    /// deck at the cue. Ends with the generation, which a track change bumps.
    pub(super) fn schedule_native_automix_ready_retry(&self, generation: u64) {
        let tx = self.self_msg_tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let _ = tx.send(CommandEnvelope::internal(
                AudioThreadMessage::AutomixForceStart {
                    generation: Some(generation),
                },
            ));
        });
    }

    pub(super) fn native_automix_incoming_ready(&self) -> bool {
        // Not preloaded: the start itself opens the decoder.
        if self.secondary_decoder_handle.is_none() {
            return true;
        }
        let incoming_writer = match self.inactive_deck() {
            DeckId::Primary => self.deck_mixer.primary_writer(),
            DeckId::Secondary => self.deck_mixer.secondary_writer(),
        };
        let config = self.output.config();
        incoming_writer.deck_queued_samples()
            >= min_incoming_samples(config.sample_rate, config.channels)
    }

    fn inactive_deck(&self) -> DeckId {
        match self.active_deck {
            DeckId::Primary => DeckId::Secondary,
            DeckId::Secondary => DeckId::Primary,
        }
    }

    pub(super) async fn cancel_native_automix_runtime(&mut self) {
        if let Some((index, position)) = self.rendered_native_mix_completion() {
            let identity = self.native_mix.take().and_then(|mix| mix.incoming_identity);
            self.complete_native_automix(index, position, identity)
                .await;
        }
        let outgoing_finished = self
            .native_mix
            .take()
            .is_some_and(|mix| mix.outgoing_finished);
        self.bump_native_crossfade_gen();
        self.native_crossfade_active = false;
        self.native_mix = None;
        if let Some(handle) = &self.current_decoder_handle {
            handle.cancel_tempo();
        }
        self.native_crossfade_transition_id = None;
        self.secondary_playback_id = None;

        if let Some(handle) = self.secondary_decoder_handle.take() {
            handle.stop();
        }
        self.secondary_local_path = None;
        self.secondary_temp_file = None;
        self.secondary_song = None;
        self.secondary_duration = 0.0;
        self.secondary_display_info = None;
        self.secondary_quality = None;

        self.deck_mixer.clear_deck(self.inactive_deck());
        // The current track keeps playing — only the incoming automix deck is
        // torn down — so restore the active deck to its persistent normalization
        // gain rather than snapping it back to 1.0.
        self.deck_mixer
            .set_deck_gain(self.active_deck, self.active_norm_gain);
        self.deck_mixer.set_deck_gain(self.inactive_deck(), 0.0);
        self.secondary_norm_gain = 1.0;
        if outgoing_finished {
            let _ = self.decoder_event_tx.send(decoder::DecoderEvent::Finished {
                playback_id: self.decoder_playback_id,
            });
        }
    }

    pub(super) fn native_prepare_matches_current(&self, expected: Option<&TrackIdentity>) -> bool {
        let actual = self
            .current_identity
            .clone()
            .or_else(|| self.current_song.as_ref().and_then(local_identity));
        match (expected, actual.as_ref()) {
            (Some(expected), Some(actual)) => expected == actual,
            _ => true,
        }
    }

    pub(super) async fn resume_native_mix(
        &mut self,
        next_index: usize,
        identity: Option<&TrackIdentity>,
        transition_id: Option<u64>,
    ) -> bool {
        let generation = self.native_crossfade_gen();
        let Some(identity) = identity else {
            return false;
        };
        let Some(mix) = self.native_mix.as_mut() else {
            return false;
        };
        if mix.generation != generation
            || mix.playback_id != self.decoder_playback_id
            || mix.incoming_identity.as_ref() != Some(identity)
        {
            return false;
        }
        mix.next_index = next_index;
        let ready = mix
            .incoming_ready
            .then_some(AudioThreadEvent::AutomixIncomingReady { transition_id });
        let started = mix
            .started
            .then(|| AudioThreadEvent::AutomixCrossfadeStarted {
                from_id: mix.from_id.clone(),
                to_id: mix.to_id.clone(),
                duration: mix.duration,
                incoming_start: mix.incoming_start,
                incoming_duration: mix.incoming_duration,
                transition_id,
            });
        self.native_crossfade_transition_id = transition_id;
        self.automix.rebind_prepared(next_index, transition_id);
        let _ = self
            .emitter()
            .emit(AudioThreadEvent::AutomixStatus {
                status: self.automix.status(self.current_play_index),
            })
            .await;
        for event in [ready, started].into_iter().flatten() {
            let _ = self.emitter().emit(event).await;
        }
        info!(
            "AutoMix attached to active native pair: next_index={next_index}, transition_id={transition_id:?}"
        );
        true
    }

    fn rendered_native_mix_completion(&self) -> Option<(usize, f64)> {
        let mix = self.native_mix.as_ref()?;
        if mix.generation != self.native_crossfade_gen() {
            return None;
        }
        let clock = self.output.writer().render_clock();
        let anchor = clock.anchor()?;
        let rendered = clock.rendered_samples();
        if anchor.anchor.transition != mix.generation
            || anchor.anchor.phase != 2
            || rendered < anchor.rendered_at
        {
            return None;
        }
        let config = self.output.config();
        let position = anchor.anchor.source.seconds
            + (rendered - anchor.rendered_at) as f64
                / (config.sample_rate as f64 * config.channels as f64)
                * anchor.anchor.source.rate;
        let next_index = mix
            .incoming_identity
            .as_ref()
            .and_then(|identity| self.manifest.position_of_key(&identity.key()))
            .and_then(|position| self.manifest.entry_at(position))
            .map_or(mix.next_index, |entry| entry.playlist_index);
        Some((next_index, position))
    }

    pub(super) async fn tick_native_mix(&mut self) {
        let Some(mix) = self.native_mix.as_ref() else {
            return;
        };
        if mix.generation != self.native_crossfade_gen() {
            self.native_mix = None;
            return;
        }
        // Before the cue the anchor still belongs to the outgoing track, so this goes first.
        if !mix.started && !mix.incoming_ready && self.native_automix_incoming_ready() {
            if let Some(mix) = self.native_mix.as_mut() {
                mix.incoming_ready = true;
            }
            let event = AudioThreadEvent::AutomixIncomingReady {
                transition_id: self.native_crossfade_transition_id,
            };
            let _ = self.emitter().emit(event).await;
        }
        let Some(mix) = self.native_mix.as_ref() else {
            return;
        };
        let render_clock = self.output.writer().render_clock();
        let Some(anchor) = render_clock.anchor() else {
            return;
        };
        if anchor.rendered_at > render_clock.rendered_samples()
            || anchor.anchor.transition != mix.generation
            || anchor.anchor.phase == 0
        {
            return;
        }
        if anchor.anchor.phase == 3 {
            // The mixer found the incoming deck empty at the cue. Queued samples here mean blocks
            // were pushed but rejected as a stale generation; none means the decoder lagged.
            let incoming = match self.inactive_deck() {
                DeckId::Primary => self.deck_mixer.primary_writer(),
                DeckId::Secondary => self.deck_mixer.secondary_writer(),
            };
            let (stale_blocks, stale_block, stale_accepted, writer) = incoming.stale_blocks();
            warn!(
                queued_samples = incoming.deck_queued_samples(),
                deck_generation = incoming.generation(),
                stale_blocks,
                stale_block = ?stale_block,
                stale_accepted = ?stale_accepted,
                writer = ?writer,
                deck = ?self.inactive_deck(),
                decoder_alive = self.secondary_decoder_handle.is_some(),
                secondary_playback_id = ?self.secondary_playback_id,
                "AutoMix incoming deck empty at the cue"
            );
            self.cancel_native_automix_runtime().await;
            let events = self.automix.mark_failed(
                "AutoMix incoming audio missed its scheduled beat".into(),
                self.current_play_index,
            );
            self.emit_many(events).await;
            return;
        }
        let mix = self.native_mix.as_mut().unwrap();
        if !mix.started {
            mix.started = true;
            info!(
                transition_id = ?self.native_crossfade_transition_id,
                generation = mix.generation,
                next_index = mix.next_index,
                phase = anchor.anchor.phase,
                source_position = anchor.anchor.source.seconds,
                rendered_at = anchor.rendered_at,
                "AutoMix crossfade reached output"
            );
            let event = AudioThreadEvent::AutomixCrossfadeStarted {
                from_id: mix.from_id.clone(),
                to_id: mix.to_id.clone(),
                duration: mix.duration,
                incoming_start: mix.incoming_start,
                incoming_duration: mix.incoming_duration,
                transition_id: self.native_crossfade_transition_id,
            };
            self.automix.mark_started();
            let _ = self.emitter().emit(event).await;
        }
        if let Some((index, position)) = self.rendered_native_mix_completion() {
            let identity = self.native_mix.take().and_then(|mix| mix.incoming_identity);
            self.complete_native_automix(index, position, identity)
                .await;
        }
    }

    fn secondary_matches_prepared_automix(&self, song: &SongData, local_path: &Path) -> bool {
        let song_id = song.get_id();
        self.secondary_decoder_handle.is_some()
            && self.secondary_playback_id.is_some()
            && self
                .secondary_local_path
                .as_ref()
                .is_some_and(|path| path == local_path)
            && self
                .secondary_song
                .as_ref()
                .is_some_and(|secondary_song| secondary_song.get_id() == song_id)
    }

    async fn preload_native_automix_deck(&mut self) -> anyhow::Result<()> {
        if self.native_crossfade_active {
            return Ok(());
        }

        let prepared = self
            .automix
            .take_prepared_for_preload()
            .ok_or_else(|| anyhow::anyhow!("AutoMix has no prepared next track to preload"))?;

        if let Some(handle) = self.secondary_decoder_handle.take() {
            handle.stop();
        }
        self.secondary_local_path = None;
        self.secondary_temp_file = None;
        self.secondary_song = None;
        self.secondary_duration = 0.0;
        self.secondary_display_info = None;
        self.secondary_quality = None;
        self.secondary_playback_id = None;

        let incoming_deck = self.inactive_deck();
        self.deck_mixer.clear_deck(incoming_deck);
        let incoming_writer = match incoming_deck {
            DeckId::Primary => self.deck_mixer.primary_writer(),
            DeckId::Secondary => self.deck_mixer.secondary_writer(),
        };
        let start_paused = self.playback_intent == PlaybackIntent::Paused;
        incoming_writer.set_paused(start_paused);
        self.deck_mixer.set_deck_gain(incoming_deck, 0.0);
        // Its entry tempo has to be in place before it decodes anything.
        let hold = start_paused || wants_incoming_tempo(&prepared);

        let analysis_tx_for_open = self.analysis_tx.clone();
        let path_for_open = prepared.local_path.clone();
        let entry = incoming_entry(&prepared);
        let output_config = self.output.config();
        let playback_id = self.decoder_playback_id.wrapping_add(1);
        let decoder_event_tx = self.decoder_event_tx.clone();
        let analysis_enabled_for_open = Arc::clone(&self.analysis_enabled);

        let open_result = tokio::task::spawn_blocking(move || {
            decoder::spawn_playback_decoder(
                &path_for_open,
                Some(entry),
                incoming_writer,
                output_config.channels,
                output_config.sample_rate,
                analysis_tx_for_open,
                analysis_enabled_for_open,
                decoder_event_tx,
                playback_id,
                hold,
            )
        })
        .await?;

        let incoming_handle = open_result.map_err(|e| anyhow::anyhow!(e.to_string()))?;

        self.secondary_decoder_handle = Some(incoming_handle);
        self.secondary_local_path = Some(prepared.local_path);
        self.secondary_temp_file = prepared._temp_file;
        self.secondary_song = Some(prepared.song);
        self.secondary_duration = prepared.analysis_duration;
        self.secondary_display_info = Some(prepared.display_info);
        self.secondary_quality = Some(prepared.quality);
        self.secondary_playback_id = Some(playback_id);

        info!(
            "AutoMix preloaded secondary deck: next_index={}, playback_id={}",
            prepared.next_index, playback_id
        );

        Ok(())
    }

    /// Arms the prepared fade at its cue, or starts it now once the cue has passed. A force-start
    /// from the frontend comes here too and gets the same answer: the frontend's clock is an
    /// extrapolation that runs ahead of a stalled stream (an Android WebView thawing runs its frame
    /// loop before the queued `Buffering` events), and starting at once then cut off a track that
    /// was still downloading. The backend's position is the one that counts.
    pub(super) async fn start_native_automix_crossfade(&mut self) -> anyhow::Result<()> {
        let mut prepared = self
            .automix
            .take_prepared_for_start()
            .ok_or_else(|| anyhow::anyhow!("AutoMix has no prepared next track"))?;
        // Read before the temp file moves out of `prepared`; nothing below changes it.
        let incoming_start = incoming_entry(&prepared);
        if prepared.analysis_duration > 0.0 && prepared.analysis_duration <= 0.1 {
            anyhow::bail!("AutoMix incoming track is too short for an overlap");
        }

        let incoming_deck = self.inactive_deck();
        let incoming_writer = match incoming_deck {
            DeckId::Primary => self.deck_mixer.primary_writer(),
            DeckId::Secondary => self.deck_mixer.secondary_writer(),
        };
        let start_paused = self.playback_intent == PlaybackIntent::Paused;
        incoming_writer.set_paused(start_paused);
        self.deck_mixer.set_deck_gain(incoming_deck, 0.0);
        let output_config = self.output.config();
        let preloaded =
            self.secondary_matches_prepared_automix(&prepared.song, &prepared.local_path);
        // The incoming decoder resumes once its entry tempo, if any, is armed (below).
        let hold = start_paused || wants_incoming_tempo(&prepared);
        let playback_id = if preloaded {
            self.secondary_playback_id
                .unwrap_or_else(|| self.decoder_playback_id.wrapping_add(1))
        } else {
            if let Some(handle) = self.secondary_decoder_handle.take() {
                handle.stop();
            }
            self.secondary_local_path = None;
            self.secondary_temp_file = None;
            self.secondary_song = None;
            self.secondary_duration = 0.0;
            self.secondary_display_info = None;
            self.secondary_quality = None;
            self.secondary_playback_id = None;
            self.deck_mixer.clear_deck(incoming_deck);

            let analysis_tx_for_open = self.analysis_tx.clone();
            let path_for_open = prepared.local_path.clone();
            let entry = incoming_entry(&prepared);
            let playback_id = self.decoder_playback_id.wrapping_add(1);
            let decoder_event_tx = self.decoder_event_tx.clone();
            let analysis_enabled_for_open = Arc::clone(&self.analysis_enabled);

            let open_result = tokio::task::spawn_blocking(move || {
                decoder::spawn_playback_decoder(
                    &path_for_open,
                    Some(entry),
                    incoming_writer,
                    output_config.channels,
                    output_config.sample_rate,
                    analysis_tx_for_open,
                    analysis_enabled_for_open,
                    decoder_event_tx,
                    playback_id,
                    hold,
                )
            })
            .await?;

            let incoming_handle = open_result.map_err(|e| anyhow::anyhow!(e.to_string()))?;
            self.secondary_decoder_handle = Some(incoming_handle);
            self.secondary_temp_file = prepared._temp_file;
            playback_id
        };
        let now = self.clock_position();
        let start_position = prepared
            .plan
            .as_ref()
            .filter(|plan| plan.start_time > now)
            .map(|plan| plan.start_time);
        if let Some(plan) = prepared.plan.as_mut() {
            let remaining = prepared.analysis_duration - plan.incoming_start;
            if prepared.analysis_duration > 0.0 && plan.incoming_span() + 0.1 >= remaining {
                plan.duration = (remaining - 0.1).max(0.05);
                plan.outgoing_rate = 1.0;
                plan.incoming_rate = 1.0;
                plan.beat_synced = false;
                unsync_beat_mix(plan);
            }
            // A ride eases A into B's tempo before the fade starts.
            let (tempo_start, ramp) = plan
                .tempo_ramp
                .map_or((plan.start_time, 0.0), |(from, to)| (from, to - from));
            if start_position.is_none() || tempo_start <= now + 2.0 || start_paused {
                plan.outgoing_rate = 1.0;
                plan.incoming_rate = 1.0;
                plan.beat_synced = false;
            }
            if (plan.outgoing_rate - 1.0).abs() > 1e-6 {
                let channels = output_config.channels;
                let sample_rate = output_config.sample_rate;
                let rate = plan.outgoing_rate.clamp(
                    *decoder::tempo::RATE_RANGE.start(),
                    *decoder::tempo::RATE_RANGE.end(),
                );
                let ramp_frames = (ramp * f64::from(sample_rate)) as usize;
                let processor = tokio::task::spawn_blocking(move || {
                    decoder::tempo::AutoMixStretch::new(channels, sample_rate, rate)
                        .ramping(ramp_frames)
                })
                .await?;
                let result = match self.current_decoder_handle.as_ref() {
                    Some(handle) => match handle.arm_tempo(tempo_start, processor) {
                        Ok(ack) => ack.wait().await,
                        Err(error) => Err(error),
                    },
                    None => Err(crate::error::AudioError::NotInitialized),
                };
                if let Err(error) = result {
                    warn!(
                        "AutoMix tempo preparation missed its lead time, using ordinary crossfade: {error}"
                    );
                    if let Some(handle) = &self.current_decoder_handle {
                        handle.cancel_tempo();
                    }
                    plan.outgoing_rate = 1.0;
                    plan.incoming_rate = 1.0;
                    plan.beat_synced = false;
                }
            }
            // B glides from A's tempo back to its own in step with A: armed only once A's ramp is.
            if (plan.incoming_rate - 1.0).abs() > 1e-6 {
                let (channels, sample_rate) = (output_config.channels, output_config.sample_rate);
                let (from, frames) = (
                    plan.incoming_rate,
                    (plan.incoming_span() * f64::from(sample_rate)) as usize,
                );
                let processor = tokio::task::spawn_blocking(move || {
                    decoder::tempo::AutoMixStretch::entry(channels, sample_rate, from, frames)
                })
                .await?;
                let result = match self.secondary_decoder_handle.as_ref() {
                    Some(handle) => match handle.arm_tempo(plan.incoming_start.max(0.0), processor)
                    {
                        Ok(ack) => ack.wait().await,
                        Err(error) => Err(error),
                    },
                    None => Err(crate::error::AudioError::NotInitialized),
                };
                if let Err(error) = result {
                    warn!(
                        "AutoMix incoming tempo could not be armed, using ordinary crossfade: {error}"
                    );
                    if let Some(handle) = &self.current_decoder_handle {
                        handle.cancel_tempo();
                    }
                    plan.outgoing_rate = 1.0;
                    plan.incoming_rate = 1.0;
                    plan.beat_synced = false;
                }
            }
            // Holding both decks up only works while their beats meet.
            if !plan.beat_synced && matches!(plan.style, FadeStyle::BeatMix(_)) {
                unsync_beat_mix(plan);
            }
        }
        if let Some(handle) = &self.secondary_decoder_handle {
            let _ = handle.set_paused(start_paused);
        }
        let duration = prepared.plan.as_ref().map(|p| p.duration).unwrap_or(2.0);

        self.secondary_local_path = Some(prepared.local_path.clone());
        self.secondary_song = Some(prepared.song.clone());
        self.secondary_duration = prepared.analysis_duration;
        self.secondary_display_info = Some(prepared.display_info.clone());
        self.secondary_quality = Some(prepared.quality.clone());
        self.secondary_playback_id = Some(playback_id);
        self.native_crossfade_active = true;
        self.native_crossfade_transition_id = prepared.transition_id;
        info!(
            "AutoMix crossfade armed: transition_id={:?}, next_index={}, preloaded={}, position={:.3}, cue={:?}, duration={:.3}, rate={:.5}, incoming_rate={:.5}, style={:?}, beat_synced={}",
            prepared.transition_id,
            prepared.next_index,
            preloaded,
            now,
            start_position,
            duration,
            prepared
                .plan
                .as_ref()
                .map_or(1.0, |plan| plan.outgoing_rate),
            prepared
                .plan
                .as_ref()
                .map_or(1.0, |plan| plan.incoming_rate),
            prepared.plan.as_ref().map(|plan| plan.style),
            prepared.plan.as_ref().is_some_and(|plan| plan.beat_synced),
        );

        let crossfade_params = prepared
            .plan
            .as_ref()
            .map(|plan| CrossfadeParams {
                curve: plan.curve,
                incoming_gain: plan.incoming_gain_adjustment as f32,
                // The outgoing deck is already playing at its own persistent
                // normalization gain — feed that in as the outgoing target so the
                // crossfade starts from the current level instead of snapping the
                // outgoing track up to 1.0.
                outgoing_gain: self.active_norm_gain,
                overlap_headroom_db: plan.overlap_headroom_db as f32,
                in_shape: plan.in_shape as f32,
                out_shape: plan.out_shape as f32,
                bass_swap: plan.bass_swap,
                morph: plan.morph,
                echo: plan.echo,
                style: plan.style,
            })
            .unwrap_or_else(|| CrossfadeParams {
                outgoing_gain: self.active_norm_gain,
                // Same rule as `plan::incoming_gain` with nothing known about B.
                incoming_gain: if self.automix.volume_norm() {
                    self.active_norm_gain
                } else {
                    1.0
                },
                ..Default::default()
            });
        // Remember the incoming track's normalization gain so it can be promoted
        // to `active_norm_gain` on completion — keeping the level continuous into
        // steady-state playback and the next crossfade's outgoing side.
        self.secondary_norm_gain = crossfade_params.incoming_gain;

        let generation = self.bump_native_crossfade_gen();
        self.native_mix = Some(NativeMix {
            generation,
            next_index: prepared.next_index,
            from_id: self
                .current_song
                .as_ref()
                .map(SongData::get_id)
                .unwrap_or_default(),
            to_id: prepared.song.get_id(),
            duration,
            incoming_start,
            incoming_duration: prepared.analysis_duration,
            started: false,
            incoming_ready: false,
            outgoing_finished: false,
            playback_id: self.decoder_playback_id,
            incoming_identity: prepared
                .next_identity
                .clone()
                .or_else(|| local_identity(&prepared.song)),
        });
        self.deck_mixer.schedule_crossfade(
            self.active_deck,
            incoming_deck,
            duration,
            output_config.sample_rate,
            output_config.channels,
            crossfade_params,
            start_position,
            generation,
        );

        Ok(())
    }

    pub(super) async fn complete_native_automix(
        &mut self,
        current_index: usize,
        position: f64,
        incoming_identity: Option<TrackIdentity>,
    ) {
        if !self.native_crossfade_active || self.secondary_decoder_handle.is_none() {
            return;
        }

        if let Some(handle) = self.current_decoder_handle.take() {
            handle.stop();
        }

        self.current_decoder_handle = self.secondary_decoder_handle.take();
        self.current_local_path = self.secondary_local_path.take();
        self.current_temp_file = self.secondary_temp_file.take();
        let promoted_song = self.secondary_song.take();
        self.current_song = promoted_song.clone();
        self.current_file_path = self
            .current_song
            .as_ref()
            .and_then(SongData::file_path)
            .map(str::to_string);
        self.current_identity =
            incoming_identity.or_else(|| self.current_song.as_ref().and_then(local_identity));
        if let Some(playback_id) = self.secondary_playback_id.take() {
            self.decoder_playback_id = playback_id;
            self.clock.lock().set_playback_id(playback_id);
        }
        self.current_play_index = current_index;
        if let Some(mut song) = promoted_song {
            // A queue edit can move B after its decoder was prepared.
            match &mut song {
                SongData::Local { orig_order, .. } | SongData::Custom { orig_order, .. } => {
                    *orig_order = current_index
                }
            }
            self.playback_queue
                .replace_or_set_current(current_index, song);
            self.playlist = self.playback_queue.playlist_cloned();
            self.sync_current_from_queue();
        }
        // AutoMix advanced the track without going through the planner. Move
        // the planner cursor with it, otherwise the next natural advance would
        // plan from the track that just finished and replay the incoming one.
        if let Some(identity) = self.current_identity.as_ref() {
            if let Some(entry) = self
                .manifest
                .position_of_key(&identity.key())
                .and_then(|position| self.manifest.entry_at(position))
            {
                self.advance_planner_cursor_to_playlist_index(entry.playlist_index);
            } else {
                self.planner.invalidate_plan();
            }
        } else {
            self.advance_planner_cursor_to_playlist_index(current_index);
        }
        self.refresh_favourite_for_current_track();
        let incoming_duration = self.secondary_duration;
        self.secondary_duration = 0.0;
        self.native_crossfade_active = false;
        let transition_id = self.native_crossfade_transition_id.take();
        self.active_deck = match self.active_deck {
            DeckId::Primary => DeckId::Secondary,
            DeckId::Secondary => DeckId::Primary,
        };
        // The incoming track (now active) is already playing at its normalization
        // gain — the mixer left the deck there at crossfade end. Adopt it as the
        // persistent active gain so cancels/rebuilds restore the right level.
        self.active_norm_gain = self.secondary_norm_gain;
        self.secondary_norm_gain = 1.0;

        // Never publish a *default* `DisplayAudioInfo`. `secondary_display_info`
        // is `None` whenever the incoming deck was torn down between arming the
        // crossfade and completing it (a manual skip runs `start_playing_song`
        // with `clear_sink`, which clears it), and a default carries
        // `duration: 0` plus an empty name — which `sync_ui` then broadcasts as
        // the *current* track. The frontend reads that duration in preference to
        // its own, so the UI went to 0:00 while the position kept running.
        // Keeping what is already published is always closer to the truth.
        let mut display_info = match self.secondary_display_info.take() {
            Some(info) => info,
            None => self.current_audio_info.read().await.clone(),
        };
        display_info.duration = if display_info.duration > 0.0 {
            display_info.duration
        } else {
            incoming_duration
        };
        display_info.position = position;
        let duration = display_info.duration;
        *self.current_audio_info.write().await = display_info;
        if let Some(quality) = self.secondary_quality.take() {
            *self.current_audio_quality.write().await = quality;
        }

        let is_playing = self.playback_intent == PlaybackIntent::Playing;
        let music_id = self
            .current_song
            .as_ref()
            .map(SongData::get_id)
            .unwrap_or_default();
        let session_music_id = music_id.clone();
        let session_identity = self.current_identity.clone();
        let session_playlist_index = self.current_play_index;
        let session_quality = self.current_audio_quality.read().await.clone();
        self.clock.lock().set_duration(incoming_duration);
        // The incoming deck is a different source with its own timeline, even
        // though no `LoadAudio` announced it — the crossfade started it.
        let timeline_epoch = self.begin_timeline_with_snapshot(|session| {
            session.has_track = true;
            session.music_id = session_music_id;
            session.identity = session_identity;
            session.playlist_index = session_playlist_index;
            session.position = position;
            session.duration = duration;
            session.is_playing = is_playing;
            session.quality = Some(session_quality);
        });
        self.publish_position_anchor(is_playing, position).await;
        self.emit_track_changed(timeline_epoch, None).await;

        let _ = self
            .emitter()
            .emit(AudioThreadEvent::AutomixCrossfadeComplete {
                current_index: self.current_play_index,
                music_id,
                position,
                duration,
                transition_id,
            })
            .await;
        let events = self.automix.complete(self.current_play_index);
        self.emit_many(events).await;
        self.sync_ui().await;
    }
}

/// A beat-mix that can no longer meet on the beat fades as a blend, and its bass swap - one beat
/// long, placed on a kick that will not land there now - moves to the middle of the fade.
fn unsync_beat_mix(plan: &mut automix::CrossfadePlan) {
    if matches!(plan.style, FadeStyle::BeatMix(_)) && plan.bass_swap.is_some() {
        plan.bass_swap = Some(BassSwap::MIDDLE);
    }
    plan.style = FadeStyle::Blend;
}

/// Where B's decoder opens: the plan's entry downbeat, or the top of the track.
/// Whether the plan stretches B from its entry, so its decoder must wait for the processor.
fn wants_incoming_tempo(prepared: &automix::PreparedAutoMixStart) -> bool {
    prepared
        .plan
        .as_ref()
        .is_some_and(|plan| (plan.incoming_rate - 1.0).abs() > 1e-6)
}

fn incoming_entry(prepared: &automix::PreparedAutoMixStart) -> f64 {
    prepared
        .plan
        .as_ref()
        .map_or(0.0, |plan| plan.incoming_start.max(0.0))
}

/// What counts as a preloaded incoming deck. Capped at a full queue: a Windows/macOS deck holds 8
/// blocks (~85 ms), so 0.25 s could never be met there, and a preloaded mix never read as ready.
fn min_incoming_samples(sample_rate: u32, channels: u16) -> usize {
    ((sample_rate as f64 * channels as f64 * AUTOMIX_MIN_INCOMING_BUFFER_SECS) as usize)
        .min(super::mixer::deck_queue_full_samples(channels))
}

pub(super) fn local_identity(song: &SongData) -> Option<TrackIdentity> {
    song.file_path()
        .filter(|path| !crate::source::is_http_url(path))
        .map(|path| TrackIdentity::Local {
            path: path.to_string(),
        })
}

#[cfg(all(test, target_os = "linux"))]
#[path = "automix_runtime/tests.rs"]
mod tests;
