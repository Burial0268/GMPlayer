/// AMLL-style message-driven audio player.
///
/// Architecture (mirrors `amll-player-core`):
/// - `Player` — public API: sends `AudioThreadMessage` to the internal player thread.
/// - `AudioPlayer` — internal event loop that processes messages + emits events.
/// - `bus` — `EventBus` (ordering, snapshot) and the sinks it forwards to.
///
/// Message flow:  frontend → `audio_send_msg` → Player::send_msg() → AudioPlayer → decoder/output
/// Event flow:   AudioPlayer → EventBus → forwarder → frontend Channel / in-process subscribers
///
/// The `AudioPlayer` impl is split by responsibility across sibling modules —
/// this file owns the struct, construction and the `run()` event loop:
/// - `messages`        — `AudioThreadMessage` dispatch (`process_message`)
/// - `playback`        — track loading, prebuffer gating, decoder-finished advance
/// - `room_clock`      — a multi-person room's running timeline
/// - `seek`            — seek validation/apply/defer
/// - `output_runtime`  — device polling/health, hot-swap refresh, chain rebuilds
/// - `automix_runtime` — native AutoMix deck preload/crossfade scheduling
/// - `planner_runtime` — manifest/planner ownership, one-ahead prefetch, advance
/// - `session_controls`— play mode / favourite: the state every surface shares
/// - `status`          — `EventEmitter` + position/seek/SyncStatus publishing
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use tokio::sync::RwLock as TokioRwLock;
use tokio::sync::mpsc;
use tracing::{info, warn};

use crate::analysis::{self, AnalysisSender};
use crate::decoder;
use crate::error::{AudioError, AudioResult};
use crate::output::{self, LowLatencyOutput};
use crate::types::*;

mod api;
mod automix;
mod automix_runtime;
pub mod bus;
mod clock;
mod listen_together;
pub mod manifest;
mod messages;
mod metadata_fetch;
mod mixer;
mod now_playing;
mod output_runtime;
mod personal_fm;
mod personal_fm_runtime;
mod planner;
mod planner_runtime;
mod platform;
mod playback;
pub mod queue;
mod room_clock;
mod seek;
pub mod session_controls;
mod source_cache;
pub mod source_resolver;
mod status;
mod stream_stall;

pub use api::Player;
pub use bus::{EventBus, EventSinks, PlayerEventSubscriber};
pub use listen_together::{
    LocalPlaybackSnapshot, RoomAction, RoomPlayStatus, RoomSnapshot, decide_room_actions,
};

pub use room_clock::RoomClock;

use api::{SeekRequest, join_thread_async};
use automix::AutoMixManager;
use clock::PlayerClock;
use manifest::ManifestStore;
use mixer::{DeckId, DeckMixer};
use output_runtime::OutputRefreshEvent;
use planner::Planner;
use queue::PlaybackQueue;
use source_cache::{PrefetchResult, SourceCache};

/// How soon the loop notices a started track's first render. The device
/// callback counts samples into an atomic and wakes no one, so the loop looks.
const FIRST_AUDIO_POLL: Duration = Duration::from_millis(10);

// ═══════════════════════════════════════════════════════════════════
//  Internal AudioPlayer
// ═══════════════════════════════════════════════════════════════════

struct AudioPlayer {
    // Channels
    msg_receiver: mpsc::UnboundedReceiver<CommandEnvelope>,
    /// Commands already pulled from `msg_receiver` that must run before reading
    /// new ones — either the non-seek terminator of `coalesce_seeks`, or commands
    /// deferred while an interruptible load was running. Strict FIFO order.
    stashed_msgs: VecDeque<CommandEnvelope>,
    bus: Arc<bus::EventBus>,
    // Self-message channel: lets `run()` re-enter `process_message` for
    // auto-advance, matching the AMLL reference's NextSongGapless pattern.
    self_msg_tx: mpsc::UnboundedSender<CommandEnvelope>,
    self_msg_rx: mpsc::UnboundedReceiver<CommandEnvelope>,

    // CPAL playback. Decoding runs on a worker thread and pushes PCM blocks
    // into the deck mixer; the mixer pushes mixed PCM blocks to this output queue.
    output: LowLatencyOutput,
    output_selector: output::OutputDeviceSelector,
    output_watcher: output::DeviceWatcher,
    deck_mixer: DeckMixer,
    active_deck: DeckId,
    /// Persistent per-track loudness-normalization gain currently applied to the
    /// active deck (the AutoMix `volume_norm` adjustment, range ~[0.1, 2.0]).
    /// Master volume rides separately on the output writer (`set_volume`), so
    /// this must survive crossfades, cancels and output rebuilds unchanged —
    /// otherwise the deck gain snaps back to 1.0 and the track jumps in level.
    /// Mirrors the mixer's active-deck gain during steady-state playback.
    active_norm_gain: f32,
    dsp_config: DspConfig,
    automix: AutoMixManager,
    volume: f64,
    /// What the user wants the sink to be doing. Used so auto-advance and
    /// seek transitions preserve the playing/paused state even though the
    /// underlying sink momentarily becomes empty/stopped during the swap.
    playback_intent: PlaybackIntent,
    clock: Arc<parking_lot::Mutex<PlayerClock>>,

    // Current track
    current_file_path: Option<String>,
    /// Resolved local path: same as `current_file_path` for local files, or
    /// the temp-file path created when streaming a remote URL.
    current_local_path: Option<PathBuf>,
    /// RAII guard for the downloaded temp file — dropped when a new track
    /// loads, which deletes the temp file from disk.
    current_temp_file: Option<crate::source::TempGuard>,
    current_decoder_handle: Option<decoder::DecoderHandle>,
    pending_seek: Option<SeekRequest>,
    secondary_decoder_handle: Option<decoder::DecoderHandle>,
    secondary_temp_file: Option<crate::source::TempGuard>,
    secondary_local_path: Option<PathBuf>,
    secondary_song: Option<SongData>,
    secondary_duration: f64,
    /// Normalization gain of the preloaded/incoming (secondary) deck's track.
    /// Captured at crossfade start and promoted to `active_norm_gain` when the
    /// crossfade completes, so the incoming level is continuous into steady
    /// state and into the next crossfade's outgoing side.
    secondary_norm_gain: f32,
    secondary_display_info: Option<DisplayAudioInfo>,
    secondary_quality: Option<AudioQuality>,
    secondary_playback_id: Option<u64>,
    decoder_event_tx: mpsc::UnboundedSender<decoder::DecoderEvent>,
    decoder_event_rx: mpsc::UnboundedReceiver<decoder::DecoderEvent>,
    automix_prepare_tx: mpsc::UnboundedSender<automix::AutoMixPrepareResult>,
    automix_prepare_rx: mpsc::UnboundedReceiver<automix::AutoMixPrepareResult>,
    output_refresh_tx: mpsc::UnboundedSender<OutputRefreshEvent>,
    output_refresh_rx: mpsc::UnboundedReceiver<OutputRefreshEvent>,
    output_refresh_pending: bool,
    output_refresh_generation: u64,
    output_epoch: u64,
    output_refresh_dirty: bool,
    output_refresh_dirty_force: bool,
    output_refresh_dirty_rebuild_chain: bool,
    output_refresh_failures: u8,
    output_refresh_backoff_until: Option<std::time::Instant>,
    output_poll_stride: u32,
    output_poll_ticks: u32,
    output_health_last_samples: u64,
    output_health_stalled_ticks: u8,
    last_output_error: Option<String>,
    decoder_playback_id: u64,
    /// Shared so the AutoMix trigger poll task (`schedule_native_automix_trigger`)
    /// can observe cancellation/supersession and exit instead of polling the
    /// clock forever when a prepared transition is cancelled or playback stays
    /// paused. Bump only through `bump_native_crossfade_gen`.
    native_crossfade_generation: Arc<AtomicU64>,
    native_crossfade_active: bool,
    native_mix: Option<automix_runtime::NativeMix>,
    native_crossfade_transition_id: Option<u64>,
    /// Shared so a blocking AutoMix prepare can see that it was superseded and
    /// stop decoding. Bump only through `bump_automix_prepare_gen`.
    automix_prepare_generation: Arc<AtomicU64>,

    // Playlist
    playback_queue: PlaybackQueue,
    playlist: Vec<SongData>,
    current_play_index: usize,
    current_song: Option<SongData>,
    /// Display metadata for `current_song`, parsed once when the track was
    /// picked up from the queue. Lets the OS media session show the real title
    /// immediately instead of a decoded tag that is not available yet — or, for
    /// a stream with no tags, a CDN path stem. See `now_playing`.
    pending_display: now_playing::PendingDisplay,
    /// Track announced by the frontend but not loaded yet. Lets the OS media
    /// session swap the moment the user presses next, rather than after the
    /// URL resolve and download. See `metadata_fetch::announce_track`.
    announced_track: Option<(TrackIdentity, TrackDisplay)>,
    /// A load is in flight: source resolve, download, or decoder open.
    ///
    /// Exists for the OS media session, which otherwise shows "paused" for the
    /// entire resolve+download window — the user presses play and the button
    /// flips back, with no indication that anything is happening. Mirrors the
    /// `LoadingAudio` → `LoadAudio` event pair, and is cleared on the failure
    /// paths those events do not cover.
    load_in_flight: bool,
    /// The decoder is holding for a download that fell behind (see
    /// `stream_stall`). The output is paused and the clock frozen while true,
    /// though `playback_intent` still says playing.
    stream_buffering: bool,
    /// The planner is resolving the source of the track it advanced to
    /// (`load_in_flight` is set too): the phase is `Resolving`, not `Loading`.
    resolving_source: bool,
    /// A seek on the loaded track is being applied (`process_seek_request`).
    seek_in_flight: bool,
    /// The last track finished and nothing followed it. Cleared by the next load.
    playback_ended: bool,
    /// Why the last load failed. Cleared by the next load or announcement.
    load_error: Option<String>,
    /// Last `PlaybackPhaseChanged` published, for edge detection.
    published_phase: Option<status::PublishedPhase>,
    /// Device render count when the current track's decoder came up. Until the
    /// count moves past it nothing of this track has reached the device, and
    /// the phase is still `Loading` however ready the decoder is.
    first_audio_mark: u64,
    /// Last `LoadProgress` published, in seconds.
    published_buffered: f64,

    // Manifest-driven planning. The bounded `playback_queue` above stays the
    // transport to the decoder; these own *what plays next* across the full
    // list, so advancement no longer depends on a live JS runtime.
    manifest: ManifestStore,
    planner: Planner,
    source_cache: SourceCache,
    resolver_config: NativeResolverConfig,
    personal_fm: Option<personal_fm::PersonalFm>,
    fm_session_id: u64,
    fm_tx: mpsc::UnboundedSender<personal_fm_runtime::FmResult>,
    fm_rx: mpsc::UnboundedReceiver<personal_fm_runtime::FmResult>,
    fm_fetch_task: Option<tokio::task::JoinHandle<()>>,
    fm_trash_task: Option<tokio::task::JoinHandle<()>>,
    /// Stable identity of the loaded track. Survives URL re-resolution, unlike
    /// `current_song`'s `local:<url>` id.
    current_identity: Option<TrackIdentity>,
    /// Identity the *next* `start_playing_song` should adopt. Only a
    /// planner-driven load knows the identity up front; every other caller
    /// (frontend `SetPlaylist`, legacy queue hop) leaves this `None` so
    /// `current_identity` is cleared rather than inheriting the previous
    /// track's — otherwise a reloading frontend would adopt the wrong song.
    pending_identity: Option<TrackIdentity>,
    /// The one authoritative copy of the user-facing session controls (play
    /// mode, favourite). Every surface reads it through `NowPlayingChanged` /
    /// `SessionControlsChanged` and writes it through a message — see
    /// `session_controls`.
    session_controls: SessionControls,
    /// A like/unlike call is in flight, so a second press is ignored rather
    /// than racing the first to the opposite value.
    favourite_in_flight: bool,
    favourite_tx: mpsc::UnboundedSender<session_controls::FavouriteResult>,
    favourite_rx: mpsc::UnboundedReceiver<session_controls::FavouriteResult>,
    /// Liked track ids for the signed-in account, fetched by the backend itself.
    ///
    /// `None` means "not known" — signed out, or the fetch has not landed. The
    /// backend needs its own copy because the notification's heart is rendered
    /// while the WebView is destroyed, which is precisely when the frontend
    /// cannot answer. Netease ids as strings, matching `TrackIdentity`.
    likelist: Option<std::collections::HashSet<String>>,
    likelist_in_flight: bool,
    likelist_tx: mpsc::UnboundedSender<session_controls::LikelistResult>,
    likelist_rx: mpsc::UnboundedReceiver<session_controls::LikelistResult>,
    prefetch_tx: mpsc::UnboundedSender<PrefetchResult>,
    prefetch_rx: mpsc::UnboundedReceiver<PrefetchResult>,
    /// Backend-side display metadata hydration. Separate channel from the
    /// resolver so a slow `/song/detail` can never delay a source resolve.
    metadata_tx: mpsc::UnboundedSender<metadata_fetch::MetadataResult>,
    metadata_rx: mpsc::UnboundedReceiver<metadata_fetch::MetadataResult>,

    // Shared state snapshots
    current_audio_info: Arc<TokioRwLock<DisplayAudioInfo>>,
    current_position: Arc<TokioRwLock<f64>>,
    current_audio_quality: Arc<TokioRwLock<AudioQuality>>,

    // Background tasks
    tasks: Vec<tokio::task::JoinHandle<()>>,

    /// Sender to the dedicated `audio-analysis` OS thread (see
    /// `crate::analysis`). Cloned into each `FFTFeedSource` so the audio
    /// callback thread can push interleaved PCM via the channel — replaces
    /// the previous `Arc<ParkingLotRwLock<AudioProcessor>>` lock pattern.
    analysis_tx: AnalysisSender,
    /// JoinHandle for the analysis thread. Held so `Drop for AudioPlayer`
    /// can join after dropping the `Sender` (which closes the channel and
    /// signals the thread to exit). Wrapped in `Option` so `take()` works
    /// in `Drop`.
    analysis_thread: Option<std::thread::JoinHandle<()>>,
    analysis_enabled: Arc<AtomicBool>,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
enum PlaybackIntent {
    Playing,
    Paused,
}

impl AudioPlayer {
    async fn new(
        msg_receiver: mpsc::UnboundedReceiver<CommandEnvelope>,
        bus: Arc<bus::EventBus>,
    ) -> AudioResult<Self> {
        let output_selector = output::OutputDeviceSelector::Default;
        let output =
            output::open_output(output_selector.clone(), None).map_err(AudioError::Output)?;
        output.writer().set_paused(true);
        let dsp_config = DspConfig::default();
        let deck_mixer = DeckMixer::new(
            output.writer(),
            output.config().channels,
            output.config().sample_rate,
            &dsp_config,
        );
        let automix = AutoMixManager::new();
        let clock = Arc::new(parking_lot::Mutex::new(PlayerClock::new()));
        clock.lock().continue_epoch_from(bus.epoch());
        {
            let writer = output.writer();
            let config = output.config();
            clock.lock().set_render_clock(
                writer.render_clock(),
                config.sample_rate,
                config.channels,
            );
        }

        info!("音频输出设备 准备就绪");
        bus.emit(AudioThreadEvent::AudioOutputChanged(
            output_runtime::output_info(&output),
        ));

        let current_audio_info = Arc::new(TokioRwLock::new(DisplayAudioInfo::default()));
        let current_position = Arc::new(TokioRwLock::new(0.0));
        let current_audio_quality = Arc::new(TokioRwLock::new(AudioQuality::default()));

        // Dedicated `audio-analysis` OS thread owns the `AudioProcessor` so
        // FFT work doesn't compete with the player's `current_thread` tokio
        // runtime. PCM flows in via the returned `Sender`; FFT/LowFreq events
        // are emitted through the bus as analysis frames.
        let (analysis_tx, analysis_thread) = analysis::spawn_analysis_thread(Arc::clone(&bus))
            .map_err(|e| AudioError::ThreadError(format!("spawn audio-analysis thread: {e}")))?;
        let analysis_thread = Some(analysis_thread);
        let analysis_enabled = Arc::new(AtomicBool::new(true));

        let mut tasks = Vec::new();

        // ── Position tracking task ───────────────────────────────────
        //
        // The frontend extrapolates intermediate position locally from the
        // same clock anchor. Rust publishes immediate anchors on play/pause/
        // seek and a low-rate heartbeat for reconciliation.
        let position_writer = current_position.clone();
        let clock_reader = Arc::clone(&clock);
        let bus_pos = Arc::clone(&bus);

        tasks.push(tokio::task::spawn(async move {
            let mut time_it = tokio::time::interval(Duration::from_secs(1));
            time_it.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

            loop {
                time_it.tick().await;
                let (is_playing, current_pos, timeline_epoch, latency_us) = {
                    let clock = clock_reader.lock();
                    (
                        clock.is_playing(),
                        clock.position(),
                        clock.epoch(),
                        clock.settle_output_latency_us(),
                    )
                };
                if is_playing {
                    *position_writer.write().await = current_pos;
                    // Also keeps the snapshot's position live (the bus applies
                    // it): with no WebView alive it would otherwise still report
                    // the load anchor — `0.0` — when the page comes back and
                    // adopts the track from it.
                    bus_pos.emit(AudioThreadEvent::PlayPosition {
                        position: current_pos,
                        timeline_epoch,
                        running: true,
                    });
                    // Rides the heartbeat instead of being edge-triggered, so a
                    // page that reloaded mid-session learns it within a second.
                    if latency_us != 0 {
                        bus_pos.emit(AudioThreadEvent::OutputLatency {
                            latency_ms: latency_us as f64 / 1000.0,
                        });
                    }
                }
            }
        }));

        // ── FFT + lowFreq broadcast ──────────────────────────────────
        //
        // Moved out of this runtime entirely — see `crate::analysis`. The
        // dedicated OS thread owns the `AudioProcessor`, receives PCM via
        // `analysis_tx`, and emits `FFTData` + `LowFreqBins` events
        // through the bus.

        let (self_msg_tx, self_msg_rx) = mpsc::unbounded_channel();
        let (decoder_event_tx, decoder_event_rx) = mpsc::unbounded_channel();
        let (automix_prepare_tx, automix_prepare_rx) = mpsc::unbounded_channel();
        let (output_refresh_tx, output_refresh_rx) = mpsc::unbounded_channel();
        let (prefetch_tx, prefetch_rx) = mpsc::unbounded_channel();
        let (fm_tx, fm_rx) = mpsc::unbounded_channel();
        let (metadata_tx, metadata_rx) = mpsc::unbounded_channel();
        let (favourite_tx, favourite_rx) = mpsc::unbounded_channel();
        let (likelist_tx, likelist_rx) = mpsc::unbounded_channel();

        Ok(Self {
            msg_receiver,
            stashed_msgs: VecDeque::new(),
            bus,
            self_msg_tx,
            self_msg_rx,
            output,
            output_selector,
            output_watcher: output::DeviceWatcher::new(),
            deck_mixer,
            active_deck: DeckId::Primary,
            active_norm_gain: 1.0,
            dsp_config,
            automix,
            volume: 1.0,
            playback_intent: PlaybackIntent::Paused,
            clock,
            current_file_path: None,
            current_local_path: None,
            current_temp_file: None,
            current_decoder_handle: None,
            pending_seek: None,
            secondary_decoder_handle: None,
            secondary_temp_file: None,
            secondary_local_path: None,
            secondary_song: None,
            secondary_duration: 0.0,
            secondary_norm_gain: 1.0,
            secondary_display_info: None,
            secondary_quality: None,
            secondary_playback_id: None,
            decoder_event_tx,
            decoder_event_rx,
            automix_prepare_tx,
            automix_prepare_rx,
            output_refresh_tx,
            output_refresh_rx,
            output_refresh_pending: false,
            output_refresh_generation: 0,
            output_epoch: 0,
            output_refresh_dirty: false,
            output_refresh_dirty_force: false,
            output_refresh_dirty_rebuild_chain: false,
            output_refresh_failures: 0,
            output_refresh_backoff_until: None,
            output_poll_stride: 1,
            output_poll_ticks: 0,
            output_health_last_samples: 0,
            output_health_stalled_ticks: 0,
            last_output_error: None,
            decoder_playback_id: 0,
            native_crossfade_generation: Arc::new(AtomicU64::new(0)),
            native_crossfade_active: false,
            native_mix: None,
            native_crossfade_transition_id: None,
            automix_prepare_generation: Arc::new(AtomicU64::new(0)),
            playback_queue: PlaybackQueue::new(),
            playlist: Vec::new(),
            current_play_index: 0,
            current_song: None,
            pending_display: now_playing::PendingDisplay::default(),
            announced_track: None,
            load_in_flight: false,
            stream_buffering: false,
            resolving_source: false,
            seek_in_flight: false,
            playback_ended: false,
            load_error: None,
            published_phase: None,
            first_audio_mark: 0,
            published_buffered: 0.0,
            manifest: ManifestStore::new(),
            planner: Planner::new(),
            source_cache: SourceCache::new(),
            resolver_config: NativeResolverConfig::default(),
            personal_fm: None,
            fm_session_id: 0,
            fm_tx,
            fm_rx,
            fm_fetch_task: None,
            fm_trash_task: None,
            current_identity: None,
            pending_identity: None,
            session_controls: SessionControls::default(),
            favourite_in_flight: false,
            favourite_tx,
            favourite_rx,
            likelist: None,
            likelist_in_flight: false,
            likelist_tx,
            likelist_rx,
            prefetch_tx,
            prefetch_rx,
            metadata_tx,
            metadata_rx,
            current_audio_info,
            current_position,
            current_audio_quality,
            tasks,
            analysis_tx,
            analysis_thread,
            analysis_enabled,
        })
    }

    async fn run(mut self) {
        let mut output_device_check = tokio::time::interval(Duration::from_secs(1));
        output_device_check.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut output_health_check = tokio::time::interval(Duration::from_millis(100));
        output_health_check.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
              biased;

              msg = next_command(&mut self.stashed_msgs, &mut self.msg_receiver) => {
                let Some(msg) = msg else { break; };
                if matches!(msg.data, AudioThreadMessage::Close) { break; }
                let msg = coalesce_seeks(msg, &mut self.msg_receiver, &mut self.stashed_msgs);
                if let Err(err) = self.process_message(msg).await {
                  if err.downcast_ref::<playback::LoadCancelled>().is_none() {
                    warn!("处理音频线程消息时出错：{err:?}");
                  }
                }
              }

              msg = self.self_msg_rx.recv() => {
                if let Some(msg) = msg {
                  if let Err(err) = self.process_message(msg).await {
                    warn!("处理内部音频线程消息时出错：{err:?}");
                  }
                }
              }

              event = self.decoder_event_rx.recv() => {
                match event {
                  Some(decoder::DecoderEvent::Finished { playback_id }) => {
                    self.handle_decoder_finished(playback_id).await;
                  }
                  Some(decoder::DecoderEvent::Starved { playback_id, starved }) => {
                    self.handle_decoder_starved(playback_id, starved).await;
                  }
                  None => {}
                }
              }

              result = self.automix_prepare_rx.recv() => {
                if let Some(result) = result {
                  self.handle_automix_prepare_result(result).await;
                }
              }

              result = self.prefetch_rx.recv() => {
                if let Some(result) = result {
                  self.handle_prefetch_result(result).await;
                }
              }

              result = self.fm_rx.recv() => {
                if let Some(result) = result { self.handle_fm_result(result).await; }
              }

              result = self.metadata_rx.recv() => {
                if let Some(result) = result {
                  self.handle_metadata_result(result).await;
                }
              }

              result = self.favourite_rx.recv() => {
                if let Some(result) = result {
                  self.handle_favourite_result(result).await;
                }
              }

              result = self.likelist_rx.recv() => {
                if let Some(result) = result {
                  self.handle_likelist_result(result).await;
                }
              }

              _ = output_device_check.tick() => {
                self.poll_output_device_tick();
                self.tick_personal_fm().await;
                self.tasks.retain(|task| !task.is_finished());
              }

              _ = output_health_check.tick() => {
                self.tick_native_mix().await;
                self.check_output_health();
              }

              event = self.output_refresh_rx.recv() => {
                if let Some(event) = event {
                  self.handle_output_refresh_event(event).await;
                }
              }

              // Only while a started track is still silent; the publish below
              // turns the device's first render into `Playing` within a poll.
              _ = tokio::time::sleep(FIRST_AUDIO_POLL), if self.awaiting_first_audio() => {}
            }
            // Whatever the arm above did, this is the one place its effect on
            // the phase is published.
            self.publish_playback_phase().await;
            self.publish_buffered_position().await;
        }

        // Cleanup
        for task in &self.tasks {
            task.abort();
        }
        // Dropping `self.analysis_tx` (when `AudioPlayer` drops below) signals
        // the analysis thread to exit via `mpsc::RecvTimeoutError::Disconnected`.
        // The `Drop for AudioPlayer` impl joins the thread.
    }

    fn native_crossfade_gen(&self) -> u64 {
        self.native_crossfade_generation.load(Ordering::Acquire)
    }

    /// Invalidate any in-flight trigger poll task and return the new generation.
    fn bump_native_crossfade_gen(&self) -> u64 {
        self.native_crossfade_generation
            .fetch_add(1, Ordering::AcqRel)
            .wrapping_add(1)
    }

    /// Invalidate any in-flight prepare and return the new generation.
    fn bump_automix_prepare_gen(&self) -> u64 {
        self.automix_prepare_generation
            .fetch_add(1, Ordering::AcqRel)
            .wrapping_add(1)
    }

    fn sync_current_from_queue(&mut self) -> bool {
        let Some(song) = self.playback_queue.current_song() else {
            self.current_song = None;
            self.pending_display = now_playing::PendingDisplay::default();
            self.current_play_index = 0;
            return false;
        };
        self.current_play_index = self.playback_queue.current_index();
        // Captured here rather than at emit time: this is the earliest point at
        // which we know what is loading, so the media session can show real
        // metadata before a byte is decoded instead of a CDN path stem.
        self.pending_display = now_playing::PendingDisplay::from_song(&song);
        self.current_song = Some(song);
        true
    }
}

impl Drop for AudioPlayer {
    fn drop(&mut self) {
        if let Some(task) = &self.fm_fetch_task {
            task.abort();
        }
        if let Some(task) = &self.fm_trash_task {
            task.abort();
        }
        for task in &self.tasks {
            task.abort();
        }
        if let Some(thread) = self.analysis_thread.take() {
            join_thread_async("audio-analysis-join", thread);
        }
    }
}

/// A seek is superseded by the next one, so a run of them queued while the
/// loop was busy (a drag) is handled as its last. The command that ends the
/// run waits at the front of `stashed` so nothing overtakes it.
fn coalesce_seeks(
    mut msg: CommandEnvelope,
    queue: &mut mpsc::UnboundedReceiver<CommandEnvelope>,
    stashed: &mut VecDeque<CommandEnvelope>,
) -> CommandEnvelope {
    if !matches!(msg.data, AudioThreadMessage::SeekAudio { .. }) {
        return msg;
    }
    while stashed
        .front()
        .is_some_and(|next| matches!(next.data, AudioThreadMessage::SeekAudio { .. }))
    {
        if let Some(next) = stashed.pop_front() {
            msg = next;
        }
    }
    if !stashed.is_empty() {
        return msg;
    }
    while let Ok(next) = queue.try_recv() {
        if matches!(next.data, AudioThreadMessage::SeekAudio { .. }) {
            msg = next;
        } else {
            stashed.push_front(next);
            break;
        }
    }
    msg
}

/// The next stashed command if there is one, else the next from the queue.
async fn next_command(
    stashed: &mut VecDeque<CommandEnvelope>,
    queue: &mut mpsc::UnboundedReceiver<CommandEnvelope>,
) -> Option<CommandEnvelope> {
    match stashed.pop_front() {
        Some(msg) => Some(msg),
        None => queue.recv().await,
    }
}

#[cfg(test)]
mod command_queue_tests {
    use super::*;

    fn seek(cmd: u64) -> CommandEnvelope {
        CommandEnvelope {
            cmd,
            data: AudioThreadMessage::SeekAudio {
                position: cmd as f64,
                request_id: None,
                expected_music_id: None,
            },
        }
    }

    fn other(cmd: u64) -> CommandEnvelope {
        CommandEnvelope {
            cmd,
            data: AudioThreadMessage::ResumeAudio,
        }
    }

    /// Commands are taken up in the order they were sent — `ack` is measured
    /// against it — and only a run of seeks collapses, to its last.
    #[tokio::test]
    async fn a_run_of_seeks_collapses_and_nothing_overtakes_the_command_after_it() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        for msg in [other(1), seek(2), seek(3), seek(4), other(5), seek(6)] {
            tx.send(msg).unwrap();
        }
        let mut stashed = VecDeque::new();
        let mut taken = Vec::new();
        while let Ok(Some(msg)) = tokio::time::timeout(
            Duration::from_millis(10),
            next_command(&mut stashed, &mut rx),
        )
        .await
        {
            taken.push(coalesce_seeks(msg, &mut rx, &mut stashed).cmd);
        }
        assert_eq!(taken, vec![1, 4, 5, 6]);
    }
}
