//! Planner runtime: the `AudioPlayer` half of manifest-driven advancement.
//!
//! Responsibilities:
//! - own the `ManifestStore` / `Planner` / `SourceCache` triple
//! - prefetch the one-ahead source off the player loop (`spawn_blocking`)
//! - advance to the prepared source when a track finishes
//! - publish authoritative `NativePlannerStatus` for frontend reconciliation
//!
//! Everything here runs on the player's control path. Resolution and download
//! happen on blocking workers; no HTTP, JSON or disk I/O touches an audio
//! callback or the mixer hot loop.

use tracing::{info, warn};

use crate::error::AudioError;
use crate::types::{
    AudioThreadEvent, AudioThreadMessage, NativeManifestEntry, NativePlannerPlaybackState,
    NativePlannerStatus, NativePlaybackManifest, NativeResolverConfig, SongData, TrackIdentity,
};

use super::planner::PlannedTrack;
use super::playback::LoadCancelled;
use super::source_cache::PrefetchResult;
use super::source_resolver::{self, ResolveError, ResolveErrorKind};
use super::{AudioPlayer, PlaybackIntent};

enum ResolveNowOutcome {
    Resolved(super::source_resolver::ResolvedSource),
    Failed(ResolveError),
    Cancelled,
}

/// Whether a failure means "this track is gone" rather than "the network was
/// briefly unavailable". Only permanent failures blacklist a position; a
/// transient one must stay retryable or a passing network blip would silently
/// remove tracks from the rotation.
///
/// `OutputUnavailable` is neither: the audio output could not be opened, so the
/// source was never reached. It has to be told apart from a dead track, because
/// the advance loop walks on after a track failure — and with no output every
/// candidate fails at the same step, which would blacklist the manifest one
/// track per attempt over a device the user merely switched.
pub(super) enum PlannedStart {
    /// The track is playing.
    Started,
    /// This source will not play. The position is blacklisted; keep walking.
    TrackFailed,
    /// There is no audio output. Nothing about the planner changed.
    OutputUnavailable,
    /// Superseded by a newer command queued in `stashed_msgs`; do not blacklist.
    Cancelled,
}

/// Which way a planner-driven transition walks the traversal order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum PlannerDirection {
    Next,
    Prev,
}

impl AudioPlayer {
    // ── Manifest lifecycle ───────────────────────────────────────

    pub(super) async fn apply_listen_together_playlist(
        &mut self,
        entries: Vec<NativeManifestEntry>,
    ) {
        if self.personal_fm.is_some() {
            return;
        }
        self.set_native_planner_enabled(false).await;
        // An empty manifest can still have a frontend-loaded sound or an in-flight GOTO.
        if entries.is_empty() {
            self.clear_playback_queue().await;
            self.clear_native_manifest(self.manifest.revision()).await;
            return;
        }
        if self.manifest.entries() == entries.as_slice() {
            return;
        }

        let cursor_identity = self
            .current_identity
            .as_ref()
            .filter(|identity| entries.iter().any(|entry| &entry.identity == *identity))
            .cloned();
        let cursor_index = cursor_identity
            .as_ref()
            .and_then(|identity| entries.iter().position(|entry| &entry.identity == identity))
            .and_then(|position| entries.get(position).map(|entry| entry.playlist_index))
            .unwrap_or(0);
        let natural_order = entries.iter().map(|entry| entry.identity.clone()).collect();
        let manifest = NativePlaybackManifest {
            schema_version: 1,
            revision: self.manifest.revision().saturating_add(1),
            entries,
            order: Vec::new(),
            cursor_identity,
            cursor_index,
            mode: self.manifest.mode(),
            repeat_list: self.manifest.repeat_list(),
            random_seed: None,
            reshuffle: false,
            shuffle: None,
            natural_order,
            shuffle_pin: None,
            order_base: None,
            order_edits: Vec::new(),
            entries_from: None,
            entry_rows: Vec::new(),
        };
        self.apply_native_manifest(manifest).await;
    }

    pub(super) async fn apply_native_manifest(&mut self, manifest: NativePlaybackManifest) {
        if self.personal_fm.is_some() {
            return;
        }
        let revision = manifest.revision;
        // Who is kept at the head if this publish asks for a fresh random order:
        // the track the frontend names, else what is playing, else its cursor.
        let pin = manifest
            .shuffle_pin
            .as_ref()
            .map(TrackIdentity::key)
            .or_else(|| self.current_planner_key())
            .or_else(|| manifest.cursor_identity.as_ref().map(TrackIdentity::key));
        // Random order belongs to the backend only while the planner drives. A
        // room-driven list (listen-together) has its order decided elsewhere.
        let installed = if self.planner.is_enabled() {
            self.manifest.set_owning_order(manifest, pin.as_deref())
        } else {
            self.manifest.set(manifest).then_some(false)
        };
        let Some(report_order) = installed else {
            info!(
                "ignoring stale native manifest: incoming={} stored={}",
                revision,
                self.manifest.revision()
            );
            // Always report the authoritative revision back. A frontend whose
            // counter fell behind (WebView reload, cleared storage) would
            // otherwise keep publishing rejected manifests forever with no
            // signal that anything was wrong.
            self.emit_planner_status().await;
            return;
        };

        self.source_cache.invalidate();
        // What is *loaded* outranks what the manifest declares, in both the
        // planner cursor and `current_identity`.
        //
        // The declared cursor is a frontend store snapshot, and on Android that
        // snapshot is routinely older than the backend's own advances: the
        // WebView is frozen while the planner keeps hopping, then thaws and
        // publishes a manifest whose cursor still names a track that finished
        // minutes ago. Adopting it unconditionally repointed `current_identity`
        // at a neighbouring song — and the media-session projection resolves
        // its title, artist and artwork through exactly that identity, so the
        // lock screen showed one track while another played, updating cleanly
        // to the *wrong* metadata on every republish. It also dragged the
        // planner cursor backwards, replaying the tracks in between.
        //
        // `current_identity` is `None` precisely when nothing authoritative
        // knows what is loaded — a frontend-driven load clears it through
        // `invalidate_planner_anchor` for this very handshake — and that is the
        // one case where the frontend's declaration wins.
        let playing_key = self.current_planner_key();
        self.planner
            .reset_for_new_manifest(&self.manifest, playing_key.as_deref());

        if self.current_identity.is_none() {
            if let Some(track) = self.planner.cursor(&self.manifest) {
                self.current_identity = Some(track.identity);
            }
        }

        info!(
            "native manifest applied: revision={} entries={} mode={:?} report_order={} \
             playing={:?} cursor={:?}",
            self.manifest.revision(),
            self.manifest.len(),
            self.manifest.mode(),
            report_order,
            self.current_planner_key(),
            self.planner
                .cursor(&self.manifest)
                .map(|t| t.identity.key()),
        );

        self.emit_planner_status().await;
        self.publish_queue_order(report_order).await;
        // The manifest is the media session's metadata source, so a republish
        // can change what the notification should say about the *current* track
        // — a title that arrived late, cover art the frontend only just had.
        // Free when it does not: the bridge dedups on `same_metadata`, and this
        // runs once per publish, not per position update.
        if self.current_song.is_some() {
            self.publish_now_playing().await;
        }
        self.prefetch_next_source();
    }

    pub(super) async fn clear_native_manifest(&mut self, revision: u64) {
        if self.personal_fm.is_some() {
            return;
        }
        if !self.manifest.clear(revision) {
            return;
        }
        self.source_cache.invalidate();
        self.planner.clear_queue();
        self.bus.update(|session| {
            session.manifest_revision = self.manifest.revision();
            session.planner_active = false;
            session.order.clear();
            session.shuffle_id = None;
            session.order_generation = self.manifest.order_generation();
        });
        self.emit_planner_status().await;
    }

    /// Record the backend's random permutation in the session snapshot and, when
    /// the frontend has to hear it (see `ManifestStore::set_owning_order`), tell
    /// the frontend.
    ///
    /// The snapshot is how a page that was away catches up before it locates the
    /// playing track; the event is how a page that is alive does. Both carry
    /// identities, never positions.
    pub(super) async fn publish_queue_order(&mut self, emit: bool) {
        let random = self.planner.is_enabled()
            && self.manifest.mode() == crate::types::NativePlaybackMode::Random;
        let order = if random {
            self.manifest.order_identities()
        } else {
            Vec::new()
        };
        let shuffle_id = random
            .then(|| self.manifest.shuffle_id().map(str::to_owned))
            .flatten();
        let manifest_revision = self.manifest.revision();
        let play_mode = self.session_controls.play_mode;
        let order_generation = self.manifest.order_generation();
        let event = (emit && random).then(|| {
            info!(
                "reporting random order to the frontend: {} tracks, revision={}, playing={:?}",
                order.len(),
                manifest_revision,
                self.current_planner_key(),
            );
            AudioThreadEvent::NativeQueueOrderChanged {
                manifest_revision,
                order: order.clone(),
                shuffle_id: shuffle_id.clone(),
                order_generation,
            }
        });
        self.bus.emit_with(event, |session| {
            session.manifest_revision = manifest_revision;
            session.play_mode = play_mode;
            session.order = order;
            session.shuffle_id = shuffle_id;
            session.order_generation = order_generation;
        });
    }

    pub(super) fn set_native_resolver_config(&mut self, config: NativeResolverConfig) {
        let usable = config.is_usable();
        let credentials_changed = self.resolver_config.cookie != config.cookie
            || self.resolver_config.user_id != config.user_id;
        let account_changed = self.resolver_config.user_id != config.user_id;
        let transport_changed = self.resolver_config.use_local_ncm != config.use_local_ncm
            || self.resolver_config.ncm_base_url != config.ncm_base_url;
        if credentials_changed || transport_changed {
            if let Some(fm) = &mut self.personal_fm {
                if account_changed {
                    fm.account_changed(std::time::Instant::now());
                } else {
                    fm.credentials_changed(std::time::Instant::now());
                }
            }
        }
        self.resolver_config = config;
        if credentials_changed || transport_changed {
            self.rebuild_fm_manifest();
        }
        // Credentials changed — anything prepared under the old ones may be
        // wrong quality or outright unplayable.
        self.source_cache.invalidate();
        info!("native resolver config updated: usable={usable}");
        if credentials_changed {
            // Login, logout or account switch: the like list belongs to the
            // account, so the old one is not just stale but wrong. Refetching
            // here is what lets the notification's heart be correct with no page
            // alive — the frontend's push is a fast path, not the only source.
            self.refresh_likelist();
            self.refresh_favourite_for_current_track();
        }
        if usable {
            self.prefetch_next_source();
        }
    }

    pub(super) async fn set_native_planner_enabled(&mut self, enabled: bool) {
        if self.personal_fm.is_some() {
            return;
        }
        if self.planner.is_enabled() == enabled {
            return;
        }
        self.planner.set_enabled(enabled);
        if !enabled {
            self.source_cache.invalidate();
        } else {
            self.prefetch_next_source();
        }
        self.emit_planner_status().await;
    }

    /// Whether the planner is in a position to drive advancement right now.
    pub(super) fn planner_can_advance(&self) -> bool {
        self.planner.is_enabled()
            && !self.planner.is_exhausted()
            && self.manifest.is_loaded()
            && !self.manifest.is_empty()
    }

    /// Planner key of whatever is currently loaded, resolved through the
    /// source identity rather than the transport `SongData`.
    fn current_planner_key(&self) -> Option<String> {
        self.current_identity.as_ref().map(|id| id.key())
    }

    // ── Prefetch ─────────────────────────────────────────────────

    /// Kick off a one-ahead resolve for the planner's next track, unless one
    /// is already prepared or in flight.
    pub(super) fn prefetch_next_source(&mut self) {
        if !self.planner_can_advance() || !self.resolver_config.is_usable() {
            return;
        }
        let next = if self.personal_fm.is_some() {
            self.fm_next_track()
        } else {
            self.planner.peek_next(&mut self.manifest)
        };
        let Some(next) = next else {
            return;
        };
        if self.source_cache.has_fresh_for(next.position) || self.source_cache.is_in_flight() {
            return;
        }
        let Some(entry) = self.manifest.entry_at(next.position).cloned() else {
            return;
        };

        let generation = self.source_cache.begin_prefetch();
        let manifest_revision = self.manifest.revision();
        let config = self.resolver_config.clone();
        let position = next.position;
        let tx = self.prefetch_tx.clone();

        self.tasks.push(tokio::task::spawn(async move {
            let outcome = tokio::task::spawn_blocking(move || {
                source_resolver::resolve_blocking(&entry, &config)
            })
            .await
            .unwrap_or_else(|err| {
                Err(ResolveError {
                    kind: ResolveErrorKind::Transient,
                    message: source_resolver::redact(&format!("resolver task failed: {err}")),
                })
            });

            let _ = tx.send(PrefetchResult {
                generation,
                manifest_revision,
                position,
                outcome,
            });
        }));
    }

    pub(super) async fn handle_prefetch_result(&mut self, result: PrefetchResult) {
        let position = result.position;
        let failure = match &result.outcome {
            Ok(source) => {
                info!(
                    "prepared one-ahead source: position={} origin={:?}",
                    position, source.origin
                );
                None
            }
            Err(err) => Some(err.clone()),
        };

        if !self.source_cache.accept(result) {
            // Superseded by a newer generation — nothing to record.
            return;
        }

        if self.personal_fm.is_some() {
            if let Some(err) = failure {
                if let Some(entry) = self.manifest.entry_at(position) {
                    self.fm_prefetch_failed(entry.identity.clone(), err).await;
                }
            } else {
                self.fm_source_ready().await;
            }
            self.emit_planner_status().await;
            return;
        }

        if let Some(err) = failure {
            warn!(
                "one-ahead resolve failed: position={} {}",
                position,
                source_resolver::redact(&err.message)
            );
            let exhausted = self
                .planner
                .mark_failed(position, &self.manifest, !err.is_retryable());
            if exhausted {
                self.emit_planner_exhausted(&err).await;
                self.emit_planner_status().await;
                return;
            }
            // Step over the dead track and try the one after it.
            self.prefetch_next_source();
        }

        self.emit_planner_status().await;
    }

    // ── Advancement ──────────────────────────────────────────────

    /// Advance to the planner's next track. Returns `true` when the backend
    /// took ownership of the transition, meaning the legacy queue-driven
    /// `NextSongGapless` path must not also run.
    pub(super) async fn advance_via_planner(&mut self) -> bool {
        self.advance_via_planner_in(PlannerDirection::Next).await
    }

    /// Same, in either direction. `Prev` exists for transport commands the
    /// bounded queue cannot serve: while the planner drives playback the queue
    /// holds exactly the playing track, so its own `prev()` has nothing to
    /// return — and on Android the media-notification button is pressed
    /// precisely when there is no JS runtime to compute an answer.
    pub(super) async fn advance_via_planner_in(&mut self, direction: PlannerDirection) -> bool {
        let advanced = self.try_advance_via_planner(direction).await;
        if !advanced {
            // Nothing took the announcement's place, and no load is running.
            // Drop both and republish, or the session is left showing a track
            // that is never going to play, spinning forever.
            self.load_in_flight = false;
            if self.announced_track.is_some() {
                self.settle_announcement();
                self.publish_now_playing().await;
            }
        }
        advanced
    }

    async fn try_advance_via_planner(&mut self, direction: PlannerDirection) -> bool {
        if !self.planner_can_advance() {
            return false;
        }
        // Iterative rather than recursive: a run of dead tracks would otherwise
        // grow the stack, and the bound belongs next to the loop it protects.
        // `MAX_ADVANCE_ATTEMPTS` is a backstop — `mark_failed`'s exhaustion
        // check is the real terminator.
        const MAX_ADVANCE_ATTEMPTS: usize = 8;

        for _ in 0..MAX_ADVANCE_ATTEMPTS {
            let candidate = match direction {
                PlannerDirection::Next => self.planner.peek_next(&mut self.manifest),
                PlannerDirection::Prev => self.planner.peek_prev(&self.manifest),
            };
            let Some(next) = candidate else {
                return false;
            };

            // Swap the OS media session onto the track we are heading for
            // before the resolve/download window, not after it. Without this
            // the notification keeps showing the previous track — with a
            // play/pause button that looks broken — for however long the
            // network takes. Settled by `start_playing_song` once the real
            // projection exists.
            if let Some(entry) = self.manifest.entry_at(next.position) {
                let identity = entry.identity.clone();
                let display = crate::types::TrackDisplay {
                    title: entry.title.clone(),
                    artist: entry.artist.clone(),
                    album: entry.album.clone(),
                    artwork_url: entry.artwork_url.clone(),
                };
                self.announce_track_quietly(identity, display).await;
            }

            // Use the prepared source when it is still fresh, otherwise resolve
            // now — an expired CDN link must never reach the decoder.
            let source = match self.source_cache.take_for(next.position) {
                Some(source) => source,
                None => {
                    let Some(entry) = self.manifest.entry_at(next.position).cloned() else {
                        return false;
                    };
                    // Tell the frontend the backend owns this transition BEFORE
                    // the (possibly slow) network resolve. Otherwise its 2.5s
                    // adoption fallback fires, the JS path starts its own track,
                    // and the late backend load overrides what the user hears.
                    self.load_in_flight = true;
                    self.resolving_source = true;
                    self.publish_playback_phase().await;
                    let _ = self
                        .emitter()
                        .emit(AudioThreadEvent::LoadingAudio {
                            music_id: entry.identity.key(),
                            current_play_index: next.playlist_index,
                            load_request_id: None,
                        })
                        .await;

                    let outcome = self.resolve_now(&entry).await;
                    self.resolving_source = false;
                    match outcome {
                        ResolveNowOutcome::Resolved(source) => source,
                        ResolveNowOutcome::Cancelled => {
                            // If another Next/Prev in the same direction superseded this
                            // resolve, advance past the skipped track so double-tapping
                            // Next/Prev keeps walking instead of retrying the same entry.
                            let same_direction = self.stashed_msgs.back().is_some_and(|msg| {
                                matches!(
                                    (&msg.data, direction),
                                    (AudioThreadMessage::NextSong, PlannerDirection::Next)
                                        | (AudioThreadMessage::PrevSong, PlannerDirection::Prev)
                                )
                            });
                            if same_direction {
                                self.commit_planned(&next, direction);
                            }
                            self.load_in_flight = false;
                            self.settle_announcement();
                            return true;
                        }
                        ResolveNowOutcome::Failed(err) => {
                            warn!(
                                "planner advance resolve failed: {}",
                                source_resolver::redact(&err.message)
                            );
                            self.load_in_flight = false;
                            let exhausted = self.planner.mark_failed(
                                next.position,
                                &self.manifest,
                                !err.is_retryable(),
                            );
                            if exhausted {
                                // Nothing is playing and nothing will: that is a failure,
                                // not the end of the list. With a track still playing
                                // (a manual Next) the user keeps hearing it.
                                if self.current_song.is_none() {
                                    self.load_error = Some(source_resolver::redact(&err.message));
                                }
                                self.emit_planner_exhausted(&err).await;
                                self.emit_planner_status().await;
                                return false;
                            }
                            // Step over the broken track and keep walking in the
                            // direction that was asked for. A backwards step
                            // consumes its history entry too, so the dead track
                            // is not offered again on the next press.
                            self.commit_planned(&next, direction);
                            continue;
                        }
                    }
                }
            };

            match self
                .start_planned_track(&next, source, direction, None)
                .await
            {
                PlannedStart::Started | PlannedStart::Cancelled => return true,
                // The output is gone, not the track. Every remaining candidate
                // would fail at the same step, so walking on would blacklist the
                // manifest one track per attempt for a fault the sources have
                // nothing to do with.
                PlannedStart::OutputUnavailable => return false,
                // The track resolved but would not start (decoder error, dead CDN
                // link). `start_planned_track` has already recorded the failure;
                // keep walking so a frozen frontend still gets a playing track.
                PlannedStart::TrackFailed => {
                    if self.planner.is_exhausted() {
                        return false;
                    }
                }
            }
        }

        false
    }

    /// Resolve and start a room-selected track from the manifest. The planner
    /// stays gated while a room owns advancement, but its manifest remains the
    /// source of stable identity and display metadata.
    pub(super) async fn jump_to_netease_song_for_room(
        &mut self,
        song_id: &str,
        position: Option<f64>,
        is_playing: Option<bool>,
    ) -> bool {
        if self.personal_fm.is_some() {
            return false;
        }
        let identity = TrackIdentity::Netease {
            id: song_id.to_string(),
        };
        let key = identity.key();
        let Some(position_in_manifest) = self.manifest.position_of_key(&key) else {
            return false;
        };
        let Some(entry) = self.manifest.entry_at(position_in_manifest).cloned() else {
            return false;
        };
        let track = PlannedTrack {
            identity: entry.identity.clone(),
            playlist_index: entry.playlist_index,
            position: position_in_manifest,
        };
        let display = crate::types::TrackDisplay {
            title: entry.title.clone(),
            artist: entry.artist.clone(),
            album: entry.album.clone(),
            artwork_url: entry.artwork_url.clone(),
        };
        // A pause or resume can arrive during the interruptible resolve.
        if let Some(is_playing) = is_playing {
            self.playback_intent = if is_playing {
                PlaybackIntent::Playing
            } else {
                PlaybackIntent::Paused
            };
        }
        self.announce_track_quietly(entry.identity.clone(), display)
            .await;
        self.load_in_flight = true;
        self.resolving_source = true;
        self.publish_playback_phase().await;
        let _ = self
            .emitter()
            .emit(AudioThreadEvent::LoadingAudio {
                music_id: entry.identity.key(),
                current_play_index: entry.playlist_index,
                load_request_id: None,
            })
            .await;

        match self.resolve_now(&entry).await {
            ResolveNowOutcome::Resolved(source) => {
                self.resolving_source = false;
                matches!(
                    self.start_planned_track(
                        &track,
                        source,
                        PlannerDirection::Next,
                        position.filter(|value| value.is_finite() && *value >= 0.0),
                    )
                    .await,
                    PlannedStart::Started | PlannedStart::Cancelled
                )
            }
            ResolveNowOutcome::Cancelled => {
                self.resolving_source = false;
                self.load_in_flight = false;
                self.settle_announcement();
                self.publish_playback_phase().await;
                false
            }
            ResolveNowOutcome::Failed(err) => {
                self.resolving_source = false;
                self.load_in_flight = false;
                self.load_error = Some(source_resolver::redact(&err.message));
                let _ = self
                    .emitter()
                    .emit(AudioThreadEvent::LoadError {
                        music_id: entry.identity.key(),
                        load_request_id: None,
                        error: source_resolver::redact(&err.message),
                    })
                    .await;
                self.settle_announcement();
                self.publish_playback_phase().await;
                false
            }
        }
    }

    /// Move the planner cursor onto a track it just committed to playing.
    ///
    /// The direction decides what happens to the play history: forward hops
    /// extend it, backward hops consume it.
    fn commit_planned(&mut self, track: &PlannedTrack, direction: PlannerDirection) {
        match direction {
            PlannerDirection::Next => self.planner.commit(track),
            PlannerDirection::Prev => self.planner.commit_back(track),
        }
    }

    /// Load `track` from `uri` through the existing bounded-queue machinery,
    /// then re-anchor planner state and prepare the following track.
    pub(super) async fn start_planned_track(
        &mut self,
        track: &PlannedTrack,
        source: super::source_resolver::ResolvedSource,
        direction: PlannerDirection,
        initial_position: Option<f64>,
    ) -> PlannedStart {
        // Carry the manifest's own metadata into the load. This is the
        // WebView-is-dead path — nothing else is going to tell us what this
        // track is called, and without it the media session would fall back to
        // the temp file the URI gets downloaded into.
        let display =
            self.manifest
                .entry_at(track.position)
                .map(|entry| crate::types::TrackDisplay {
                    title: entry.title.clone(),
                    artist: entry.artist.clone(),
                    album: entry.album.clone(),
                    artwork_url: entry.artwork_url.clone(),
                });
        let song = SongData::Local {
            file_path: source.uri,
            orig_order: track.playlist_index,
            display,
            md5: source.md5,
        };
        let music_id = song.get_id();

        // Keep the bounded queue to exactly the track being played: the
        // planner, not the queue, owns what comes next.
        self.playback_queue
            .set_playlist(vec![song.clone()], /* windowed */ true);
        self.playback_queue.set_index(track.playlist_index);
        self.playlist = self.playback_queue.playlist_cloned();
        self.current_song = Some(song);
        self.current_play_index = track.playlist_index;
        self.pending_identity = Some(track.identity.clone());

        self.commit_planned(track, direction);

        match self.start_playing_song(true, initial_position, None).await {
            Ok(()) => {
                info!(
                    "planner advanced ({direction:?}): {} position={} slot={:?} mode={:?}",
                    track.identity.key(),
                    track.position,
                    self.manifest.slot_of_position(track.position),
                    self.manifest.mode(),
                );
                let position = if self.personal_fm.is_some() {
                    0
                } else {
                    track.position
                };
                self.planner.mark_started(position);
                let _ = self
                    .emitter()
                    .emit(AudioThreadEvent::NativePlannerAdvanced {
                        manifest_revision: self.manifest.revision(),
                        identity: track.identity.clone(),
                        playlist_index: self.current_play_index,
                        music_id,
                    })
                    .await;
                self.emit_planner_status().await;
                // Immediately begin preparing the following track so the next
                // hand-off has a warm source.
                self.prefetch_next_source();
                PlannedStart::Started
            }
            Err(err) => {
                if err.downcast_ref::<LoadCancelled>().is_some() {
                    return PlannedStart::Cancelled;
                }
                warn!("planner advance failed to start playback: {err:?}");
                if let Some(AudioError::Output(_)) = err.downcast_ref::<AudioError>() {
                    // The device was switched or lost; the source itself was
                    // never reached. `start_playing_song` has already reported
                    // the load failure and cleared the buffering flag, so leave
                    // the planner exactly as it is — this track must stay
                    // playable once there is an output again.
                    return PlannedStart::OutputUnavailable;
                }
                let resolve_err = ResolveError {
                    kind: ResolveErrorKind::Unavailable,
                    message: source_resolver::redact(&err.to_string()),
                };
                // A source that resolved but will not decode is track-specific,
                // so blacklist it rather than just counting the streak.
                let exhausted = self
                    .planner
                    .mark_failed(track.position, &self.manifest, true);
                if exhausted {
                    self.emit_planner_exhausted(&resolve_err).await;
                }
                self.emit_planner_status().await;
                PlannedStart::TrackFailed
            }
        }
    }

    async fn resolve_now(&mut self, entry: &NativeManifestEntry) -> ResolveNowOutcome {
        let entry = entry.clone();
        let config = self.resolver_config.clone();
        let task =
            tokio::task::spawn_blocking(move || source_resolver::resolve_blocking(&entry, &config));
        match self.await_interruptible_load(task).await {
            Ok(Ok(source)) => ResolveNowOutcome::Resolved(source),
            Ok(Err(err)) => ResolveNowOutcome::Failed(err),
            Err(err) if err.downcast_ref::<LoadCancelled>().is_some() => {
                ResolveNowOutcome::Cancelled
            }
            Err(err) => ResolveNowOutcome::Failed(ResolveError {
                kind: ResolveErrorKind::Transient,
                message: source_resolver::redact(&format!("resolver task failed: {err}")),
            }),
        }
    }

    /// Move the planner cursor onto the manifest entry whose UI index is
    /// `playlist_index`, after some other subsystem (native AutoMix) advanced
    /// playback on its own. No-op when the manifest has no such entry.
    pub(super) fn advance_planner_cursor_to_playlist_index(&mut self, playlist_index: usize) {
        if !self.manifest.is_loaded() {
            return;
        }
        let identity = self
            .manifest
            .entries()
            .iter()
            .find(|entry| entry.playlist_index == playlist_index)
            .map(|entry| entry.identity.clone());
        let Some(identity) = identity else { return };
        self.current_identity = Some(identity.clone());
        if self.planner.anchor_to_key(&self.manifest, &identity.key()) {
            self.source_cache.invalidate();
            self.prefetch_next_source();
        }
    }

    /// Invalidate the planner's notion of "currently playing" after a
    /// frontend-driven load.
    ///
    /// The transport `SongData` carries only a CDN URL and a queue-local
    /// `orig_order` — `NativeRustSound.load()` always sends a one-entry queue
    /// with `origOrder: 0`, so `current_play_index` is NOT a manifest index and
    /// must never be used to look one up (doing so anchored every manual
    /// selection to `playlists[0]`).
    ///
    /// The frontend always follows a load with `publishNativeManifest()`, whose
    /// `cursorIdentity` is authoritative. So the correct action here is simply
    /// to drop the stale identity and let that manifest re-anchor the cursor.
    pub(super) fn invalidate_planner_anchor(&mut self) {
        self.current_identity = None;
        self.planner.invalidate_plan();
        self.source_cache.invalidate();
    }

    // ── Status ───────────────────────────────────────────────────

    pub(super) fn planner_status(&self) -> NativePlannerStatus {
        let cursor = self.planner.cursor(&self.manifest);
        NativePlannerStatus {
            manifest_revision: self.manifest.revision(),
            cursor_identity: cursor.as_ref().map(|track| track.identity.clone()),
            cursor_index: cursor.as_ref().map(|track| track.playlist_index),
            playback_state: self.planner_playback_state(),
            prepared_identity: self.source_cache.prepared_identity().cloned(),
            failure_count: self.planner.failure_count(),
            exhausted: self.planner.is_exhausted(),
            enabled: self.planner.is_enabled(),
        }
    }

    fn planner_playback_state(&self) -> NativePlannerPlaybackState {
        if self.current_song.is_none() {
            return NativePlannerPlaybackState::Stopped;
        }
        match self.playback_intent {
            PlaybackIntent::Playing => NativePlannerPlaybackState::Playing,
            PlaybackIntent::Paused => NativePlannerPlaybackState::Paused,
        }
    }

    pub(super) async fn emit_planner_status(&self) {
        let status = self.planner_status();
        let _ = self
            .emitter()
            .emit(AudioThreadEvent::NativePlannerStatusChanged { status })
            .await;
    }

    async fn emit_planner_exhausted(&self, err: &ResolveError) {
        warn!(
            "native planner exhausted after {} failures",
            self.planner.failure_count()
        );
        let _ = self
            .emitter()
            .emit(AudioThreadEvent::NativePlannerExhausted {
                manifest_revision: self.manifest.revision(),
                attempted: self.planner.failure_count(),
                reason: source_resolver::redact(&err.message),
            })
            .await;
    }
}
