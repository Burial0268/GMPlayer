use serde::{Deserialize, Serialize};
use std::sync::atomic::AtomicU8;

// ── Playback state & configuration (kept from original) ──────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub enum PlaybackState {
    Stopped = 0,
    Playing = 1,
    Paused = 2,
    Ended = 3,
}

/// What the player is doing, as one value every surface can render.
///
/// Derived in one place from the flags that used to be read separately (intent,
/// load in flight, stream stall, whether anything is loaded), so two surfaces
/// cannot combine them differently. `Resolving`, `Loading` and `Buffering` are
/// not pauses: the first has no source yet, the second no audio yet, the third
/// ran out of download mid-track. Whether the user wants sound is carried beside
/// the phase (`wants_playing`), so `Seeking`, `Ended` and `Error` need no
/// playing/paused twins.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PlaybackPhase {
    /// Nothing loaded and nothing on the way.
    #[default]
    Idle,
    /// A track is named (announced, planner-picked, radio waiting) but its
    /// playable source is not known yet.
    Resolving,
    /// The source is known and is being fetched or opened, or the decoder is up
    /// and the device has not rendered any of it yet.
    Loading,
    /// Playing from a download that fell behind; output held until it catches up.
    Buffering,
    /// A seek on the loaded track has not been committed yet.
    Seeking,
    Playing,
    Paused,
    /// The last track finished and nothing followed it.
    Ended,
    /// The last load failed; the reason is on the event.
    Error,
}

impl PlaybackPhase {
    /// Phases a transport surface shows as a spinner.
    pub fn is_loading(self) -> bool {
        matches!(self, Self::Resolving | Self::Loading | Self::Buffering)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CrossfadeCurve {
    #[serde(rename = "linear")]
    Linear,
    #[serde(rename = "equalPower", alias = "equal_power")]
    EqualPower,
    #[serde(rename = "sCurve", alias = "s_curve")]
    SCurve,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoMixConfig {
    pub enabled: bool,
    pub crossfade_duration: f64,
    pub bpm_match: bool,
    pub beat_align: bool,
    pub volume_norm: bool,
    pub transition_effects: bool,
    pub vocal_guard: bool,
    /// Hand over after the last chorus and shape the blend by the energy of
    /// the passages that meet. Off plans exactly as before sections existed.
    #[serde(default = "default_true")]
    pub emotional_transition: bool,
}

impl Default for AutoMixConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            crossfade_duration: 8.0,
            bpm_match: true,
            beat_align: true,
            volume_norm: true,
            transition_effects: true,
            vocal_guard: true,
            emotional_transition: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DspConfig {
    pub enabled: bool,
    #[serde(default)]
    pub input_gain_db: f32,
    #[serde(default)]
    pub equalizer: EqualizerConfig,
    #[serde(default)]
    pub output_gain_db: f32,
    #[serde(default)]
    pub limiter: LimiterConfig,
}

impl Default for DspConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            input_gain_db: 0.0,
            equalizer: EqualizerConfig::default(),
            output_gain_db: 0.0,
            limiter: LimiterConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EqualizerConfig {
    pub enabled: bool,
    #[serde(default)]
    pub preamp_db: f32,
    #[serde(default)]
    pub bands: Vec<EqualizerBand>,
}

impl Default for EqualizerConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            preamp_db: 0.0,
            bands: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LimiterConfig {
    pub enabled: bool,
    #[serde(default = "default_limiter_threshold_db")]
    pub threshold_db: f32,
    #[serde(default = "default_limiter_ceiling_db")]
    pub ceiling_db: f32,
    #[serde(default = "default_limiter_release_ms")]
    pub release_ms: f32,
}

impl Default for LimiterConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            threshold_db: -1.0,
            ceiling_db: -1.0,
            release_ms: 80.0,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EqualizerBand {
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub filter_type: EqualizerFilterType,
    pub frequency: f32,
    pub gain_db: f32,
    pub q: f32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EqualizerFilterType {
    Peaking,
    LowShelf,
    HighShelf,
}

fn default_true() -> bool {
    true
}

fn default_limiter_threshold_db() -> f32 {
    -1.0
}

fn default_limiter_ceiling_db() -> f32 {
    -1.0
}

fn default_limiter_release_ms() -> f32 {
    80.0
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AutoMixNativeState {
    Idle,
    Preparing,
    Waiting,
    Crossfading,
    Finishing,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoMixStatus {
    pub state: AutoMixNativeState,
    pub enabled: bool,
    pub transition_id: Option<u64>,
    pub current_index: usize,
    pub next_index: Option<usize>,
    pub current_id: Option<String>,
    pub next_id: Option<String>,
    pub crossfade_start: Option<f64>,
    pub crossfade_duration: Option<f64>,
    /// Where the outgoing song's outro begins, in its own seconds; the UI enters its transition
    /// state there. `None` without an analysis of the outgoing song.
    pub outro_start: Option<f64>,
    pub error: Option<String>,
}

impl PlaybackState {
    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::Stopped,
            1 => Self::Playing,
            2 => Self::Paused,
            3 => Self::Ended,
            _ => Self::Stopped,
        }
    }

    pub fn load(atomic: &AtomicU8) -> Self {
        Self::from_u8(atomic.load(std::sync::atomic::Ordering::SeqCst))
    }

    pub fn store(self, atomic: &AtomicU8) {
        atomic.store(self as u8, std::sync::atomic::Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioInfo {
    pub codec: String,
    pub sample_rate: u32,
    pub channels: u16,
    /// Valid bits per decoded sample (16, 24, …), when the codec has such a thing: lossless and
    /// PCM do, lossy codecs do not.
    pub bits_per_sample: Option<u32>,
    pub duration_secs: f64,
    pub bitrate_bps: Option<u64>,
    pub total_frames: Option<u64>,
    pub container_format: String,
    pub metadata_tags: Vec<(String, String)>,
}

// ═══════════════════════════════════════════════════════════════════
// AMLL-style message/event system — IPC contract with frontend
// ═══════════════════════════════════════════════════════════════════

/// Messages sent from frontend → player (via a single Tauri command).
///
/// IMPORTANT: serde `rename_all = "camelCase"` at the enum level only
/// renames variant **tag** names.  Each variant with named fields MUST
/// also carry its own `#[serde(rename_all = "camelCase")]` for the fields.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AudioThreadMessage {
    #[serde(rename_all = "camelCase")]
    ResumeAudio,
    #[serde(rename_all = "camelCase")]
    PauseAudio,
    #[serde(rename_all = "camelCase")]
    ResumeOrPauseAudio,
    #[serde(rename_all = "camelCase")]
    SeekAudio {
        position: f64,
        #[serde(default)]
        request_id: Option<u64>,
        #[serde(default)]
        expected_music_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    JumpToSong { song_index: usize },
    /// Same as `JumpToSong` but pre-seeks to `position` seconds before the
    /// source starts emitting samples (uses `decoder::open_source_with_fft_at`
    /// internally). Used on app startup with `memoryLastPlaybackPosition`
    /// so the resumed track plays from the saved position without a
    /// follow-up `SeekAudio` command — which avoided a race where
    /// `SyncStatus` emitted from the seek's `finish_message` carried a
    /// stale `position=0` and overwrote the frontend's optimistic value.
    #[serde(rename_all = "camelCase")]
    JumpToSongAt { song_index: usize, position: f64 },
    /// Apply a remote listen-together track selection against the current
    /// manifest, resolving its source inside the native player. This is sent
    /// by the host app while the WebView may be asleep.
    #[serde(rename_all = "camelCase")]
    ListenTogetherJumpTo {
        song_id: String,
        #[serde(default)]
        position: Option<f64>,
        #[serde(default)]
        is_playing: Option<bool>,
        /// Latest shared room playlist. It travels with a room-directed jump so
        /// a sleeping WebView cannot leave the native resolver on a stale list.
        #[serde(default)]
        room_playlist: Vec<NativeManifestEntry>,
    },
    /// Replace the backend's listen-together manifest while the WebView is
    /// asleep, even when the remote room has not changed its current track.
    #[serde(rename_all = "camelCase")]
    ListenTogetherSetPlaylist {
        room_playlist: Vec<NativeManifestEntry>,
    },
    #[serde(rename_all = "camelCase")]
    PrevSong,
    #[serde(rename_all = "camelCase")]
    NextSong,
    #[serde(rename_all = "camelCase")]
    NextSongGapless,
    #[serde(rename_all = "camelCase")]
    SetPlaylist {
        songs: Vec<SongData>,
        /// `true` when `songs` is a bounded prefill window (current track +
        /// pre-resolved next tracks) rather than a full playlist: advancing
        /// past the last entry must stop instead of wrapping around, so a
        /// frozen frontend (Android background) never re-plays stale entries.
        #[serde(default)]
        windowed: bool,
        /// When present, replace the queue and start this logical index as one
        /// player-loop operation. This avoids racing a separate JumpToSong
        /// command against the playlist replacement.
        #[serde(default)]
        play_index: Option<usize>,
        /// Optional position used by the atomic `play_index` load.
        #[serde(default)]
        initial_position: Option<f64>,
        /// Frontend load generation used to correlate lifecycle events with
        /// the controller that initiated this atomic load.
        #[serde(default)]
        load_request_id: Option<u64>,
        /// Play intent for the atomic `play_index` load, applied before it
        /// starts so the track loads playing instead of paused-then-resumed.
        /// `None` keeps whatever intent the backend already holds.
        #[serde(default)]
        autoplay: Option<bool>,
    },
    #[serde(rename_all = "camelCase")]
    SetVolume { volume: f64 },
    #[serde(rename_all = "camelCase")]
    SetVolumeRelative { volume: f64 },
    #[serde(rename_all = "camelCase")]
    SetAudioOutput { name: String },
    #[serde(rename_all = "camelCase")]
    SetAnalysis { enabled: bool },
    #[serde(rename_all = "camelCase")]
    SetFFT { enabled: bool },
    #[serde(rename_all = "camelCase")]
    SetFFTRange { from_freq: f32, to_freq: f32 },
    #[serde(rename_all = "camelCase")]
    SetEqualizer { config: EqualizerConfig },
    #[serde(rename_all = "camelCase")]
    SetDsp { config: DspConfig },
    #[serde(rename_all = "camelCase")]
    SyncStatus,
    #[serde(rename_all = "camelCase")]
    Close,
    #[serde(rename_all = "camelCase")]
    SetMediaControlsEnabled { enabled: bool },
    #[serde(rename_all = "camelCase")]
    AutomixSetEnabled { enabled: bool },
    #[serde(rename_all = "camelCase")]
    AutomixConfigure { config: AutoMixConfig },
    #[serde(rename_all = "camelCase")]
    AutomixPrepareNext {
        current_index: usize,
        next_index: usize,
        next_song: SongData,
        #[serde(default)]
        current_identity: Option<TrackIdentity>,
        #[serde(default)]
        next_identity: Option<TrackIdentity>,
        #[serde(default)]
        transition_id: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    AutomixCancel,
    #[serde(rename_all = "camelCase")]
    AutomixForceStart {
        #[serde(default)]
        generation: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    AutomixCompleteNative {
        generation: u64,
        current_index: usize,
        position: f64,
    },
    /// Start a native-owned radio session. Repeated starts do not reset a live session.
    #[serde(rename_all = "camelCase")]
    StartPersonalFm {
        #[serde(default)]
        seed: Option<serde_json::Value>,
    },
    /// Without an id, stop the session at this point in the ordered command pipe.
    #[serde(rename_all = "camelCase")]
    StopPersonalFm {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        session_id: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    TrashPersonalFm { session_id: u64, id: String },
    /// Replace the native playback manifest wholesale. `revision` must be
    /// strictly newer than the stored one or the message is ignored.
    #[serde(rename_all = "camelCase")]
    SetNativeManifest { manifest: NativePlaybackManifest },
    /// Drop the manifest and stop planner-driven advancement. Strong
    /// semantics: cancels prefetch and clears the bounded queue.
    #[serde(rename_all = "camelCase")]
    ClearNativeManifest { revision: u64 },
    /// Push resolver endpoints/credentials. Sent on login, logout, setting
    /// changes, and at startup.
    #[serde(rename_all = "camelCase")]
    SetNativeResolverConfig { config: NativeResolverConfig },
    /// Announce the track that is *about to* load, before its URL is resolved.
    ///
    /// Resolving a playback URL is a network round trip, and the download that
    /// follows is another. Without this the OS media session keeps showing the
    /// previous track for that whole window — the user presses next and nothing
    /// visibly happens. Announcing decouples "what is playing" from "is it
    /// ready", so the session swaps instantly and simply shows it as not yet
    /// playing.
    ///
    /// Superseded by the real load: once a track with this identity is actually
    /// loaded, the announcement is dropped and the normal projection takes
    /// over. An announcement for a track that never loads is cleared by the
    /// next announcement or by a load of anything else.
    #[serde(rename_all = "camelCase")]
    AnnounceTrack {
        identity: TrackIdentity,
        display: TrackDisplay,
    },
    /// Enable/disable planner-driven advancement without dropping the
    /// manifest. Used to gate personal FM / listen-together.
    #[serde(rename_all = "camelCase")]
    SetNativePlannerEnabled { enabled: bool },
    /// Request an authoritative `NativePlannerStatus` emission.
    #[serde(rename_all = "camelCase")]
    SyncNativePlannerStatus,
    /// Push what the frontend knows about the session controls. A patch, so it
    /// can report the play mode without claiming to know the like state and
    /// vice versa.
    #[serde(rename_all = "camelCase")]
    SetSessionControls { controls: SessionControlsPatch },
    /// Advance the play mode one step around the ring. An *intent*, not a value:
    /// it comes from a notification button that cannot know what the current
    /// mode is, so the backend — which does — resolves it.
    SetNextPlayMode,
    /// Toggle the loaded track's like state, performing the account call.
    ///
    /// The backend owns the side effect because the button has to work with no
    /// WebView alive, which is the only time the notification is the user's
    /// only UI.
    ToggleFavourite,
}

/// A display spectrum on its way to the page: base64 of one byte per bar, 255 being `peak`.
///
/// A bar is some 60 px high, which a byte more than resolves. As JSON numbers a frame was six
/// times the text and ten times the garbage in the page, thirty times a second.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WireSpectrum {
    pub peak: f32,
    pub bytes: String,
}

/// Events emitted from player → frontend (via Tauri event emit).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[serde(tag = "type", content = "data")]
pub enum AudioThreadEvent {
    /// The first message on every subscription, and again in the stream when a
    /// stopped player is replaced (`boot_id` changes; the new one holds nothing).
    /// Everything the subscriber receives after it is newer than `snapshot`.
    #[serde(rename_all = "camelCase")]
    Hello {
        boot_id: u64,
        snapshot: NativeSessionSnapshot,
    },
    #[serde(rename_all = "camelCase")]
    PersonalFmChanged {
        session: Option<NativeFmSnapshot>,
    },
    #[serde(rename_all = "camelCase")]
    ListenTogetherPlaylistChanged {
        playlist: Option<NativeRoomPlaylist>,
    },
    ListenTogetherMultiChanged {
        status: NativeMultiRoomStatus,
    },
    #[serde(rename_all = "camelCase")]
    PersonalFmTrashResult {
        session_id: u64,
        id: String,
        error: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    PlayPosition {
        position: f64,
        /// Which timeline this position belongs to — see `PlayerClock::epoch`.
        ///
        /// A subscriber that holds a different epoch has not adopted this track
        /// yet and must drop the packet rather than reconcile it against the
        /// clock it still holds: the `LoadAudio`/`SyncStatus` carrying the same
        /// epoch is what anchors it, and that one arrives right behind this.
        #[serde(default)]
        timeline_epoch: u64,
        /// Whether the position runs on from here. Not the play intent: a stalled download holds
        /// the position of a song that is still meant to play.
        #[serde(default)]
        running: bool,
    },
    /// How far into the track, in seconds, audio can play without waiting on
    /// the network. Equals the duration for a local or fully landed source.
    #[serde(rename_all = "camelCase")]
    LoadProgress {
        position: f64,
    },
    #[serde(rename_all = "camelCase")]
    LoadAudio {
        music_id: String,
        music_info: DisplayAudioInfo,
        quality: AudioQuality,
        current_play_index: usize,
        load_request_id: Option<u64>,
        /// Stable identity of the loaded track, when the backend knows it
        /// (planner-driven load, or a frontend load already re-anchored by a
        /// manifest). `music_id` is `local:<cdn-url>` and therefore changes on
        /// every re-resolve, so it can never be used to reconcile across a
        /// WebView reload — this can.
        #[serde(default)]
        identity: Option<TrackIdentity>,
        /// Timeline this load started. Authoritative signal that the clock the
        /// subscriber holds is retired, on every path — including the ones where
        /// neither `identity` nor `music_id` changed observably.
        #[serde(default)]
        timeline_epoch: u64,
    },
    /// The one track-change edge: a different source has just become the
    /// playing one, described whole.
    ///
    /// Emitted exactly once per `timeline_epoch` that starts a track, *before*
    /// the `LoadAudio` / `AutomixCrossfadeComplete` / `SyncStatus` /
    /// `NativePlannerAdvanced` that follow it. Those used to be the only
    /// record of a change, so a subscriber rebuilt "the track changed" from
    /// three partial events with flags armed in between, and announced it once
    /// per event. Everything needed to adopt the track is here, so a subscriber
    /// reads no other event and no earlier state.
    ///
    /// `load_request_id` is `Some` only for a load the frontend asked for.
    #[serde(rename_all = "camelCase")]
    TrackChanged {
        timeline_epoch: u64,
        music_id: String,
        identity: Option<TrackIdentity>,
        current_play_index: usize,
        music_info: DisplayAudioInfo,
        quality: AudioQuality,
        is_playing: bool,
        load_request_id: Option<u64>,
        /// The playlist or album the manifest row was queued from, which a listen report carries.
        source_id: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    LoadingAudio {
        music_id: String,
        current_play_index: usize,
        load_request_id: Option<u64>,
    },
    /// The track is playing from a download that fell behind: output is paused
    /// and the clock frozen until it catches up. Not a pause — `PlayStatus` is
    /// unchanged, and the user's intent to play survives it.
    #[serde(rename_all = "camelCase")]
    Buffering {
        music_id: String,
        is_buffering: bool,
    },
    /// The one playback-state edge. Emitted when the phase, the intent, the
    /// error or the track it describes changes — after the handler that caused
    /// it, or from inside one that crosses an edge it would otherwise hide (a
    /// load start, a seek) — so a subscriber needs no per-track arming to follow
    /// backend-driven changes.
    #[serde(rename_all = "camelCase")]
    PlaybackPhaseChanged {
        phase: PlaybackPhase,
        /// The user's intent, independent of the phase: what play/pause shows.
        wants_playing: bool,
        /// Why the phase is `Error`; `None` in every other phase.
        error: Option<String>,
        identity: Option<TrackIdentity>,
        timeline_epoch: u64,
    },
    #[serde(rename_all = "camelCase")]
    AudioPlayFinished {
        music_id: String,
    },
    #[serde(rename_all = "camelCase")]
    SyncStatus {
        music_id: String,
        music_info: DisplayAudioInfo,
        is_playing: bool,
        duration: f64,
        position: f64,
        volume: f64,
        load_position: f64,
        current_play_index: usize,
        quality: AudioQuality,
        /// Stable identity of the playing track — see `LoadAudio::identity`.
        #[serde(default)]
        identity: Option<TrackIdentity>,
        /// Timeline this snapshot describes — see `LoadAudio::timeline_epoch`.
        #[serde(default)]
        timeline_epoch: u64,
    },
    #[serde(rename_all = "camelCase")]
    PlayStatus {
        is_playing: bool,
    },
    #[serde(rename_all = "camelCase")]
    SeekCommitted {
        request_id: Option<u64>,
        position: f64,
    },
    #[serde(rename_all = "camelCase")]
    SeekFailed {
        request_id: Option<u64>,
        position: f64,
        error: String,
    },
    #[serde(rename_all = "camelCase")]
    LoadError {
        music_id: String,
        load_request_id: Option<u64>,
        error: String,
    },
    #[serde(rename_all = "camelCase")]
    PlayError {
        error: String,
    },
    AudioOutputChanged(AudioOutputInfo),
    /// How far the audible output trails the position clock. Follows the output
    /// device, so it moves when headphones are connected or removed.
    #[serde(rename_all = "camelCase")]
    OutputLatency {
        latency_ms: f64,
    },
    #[serde(rename_all = "camelCase")]
    AudioOutputError {
        error: String,
        recoverable: bool,
    },
    /// The display spectrum. Reaches the page only inside an `AnalysisFrame`.
    FFTData {
        data: Vec<f32>,
    },
    /// Raw magnitudes of the lowest FFT bins (AMLL's `fftData[0..N]`), one per
    /// FFT frame. The frontend runs the low-pass gradient/smoothing on them per
    /// display frame, as AMLL does.
    #[serde(rename_all = "camelCase")]
    LowFreqBins {
        bins: Vec<f32>,
    },
    /// The latest `FFTData` and `LowFreqBins` merged into one message and paced
    /// to the WebView (see `AnalysisPacer` in `player::bus`). Each message is an
    /// IPC crossing, and the two streams otherwise arrive at ~60 Hz each.
    #[serde(rename_all = "camelCase")]
    AnalysisFrame {
        fft: Option<WireSpectrum>,
        bins: Option<Vec<f32>>,
    },
    #[serde(rename_all = "camelCase")]
    AutomixStatus {
        status: AutoMixStatus,
    },
    #[serde(rename_all = "camelCase")]
    AutomixAnalysisReady {
        current_id: String,
        next_id: String,
        transition_id: Option<u64>,
    },
    /// The armed mix's incoming deck holds audio, so the cue can start it. Once per mix, and
    /// again when a recreated page re-attaches.
    #[serde(rename_all = "camelCase")]
    AutomixIncomingReady {
        transition_id: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    AutomixCrossfadeStarted {
        from_id: String,
        to_id: String,
        duration: f64,
        /// Where B enters and how long it is, in its own seconds: the page shows B from here,
        /// though its store names A until the mix completes.
        incoming_start: f64,
        incoming_duration: f64,
        transition_id: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    AutomixCrossfadeComplete {
        current_index: usize,
        music_id: String,
        position: f64,
        duration: f64,
        transition_id: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    AutomixError {
        error: String,
        recoverable: bool,
    },
    /// Authoritative planner state. Carries `manifest_revision` so the
    /// frontend can drop anything from a superseded generation.
    #[serde(rename_all = "camelCase")]
    NativePlannerStatusChanged {
        status: NativePlannerStatus,
    },
    /// The planner advanced to a new track on its own (JS was frozen or not
    /// involved). Carries stable identity plus the UI index to adopt.
    #[serde(rename_all = "camelCase")]
    NativePlannerAdvanced {
        manifest_revision: u64,
        identity: TrackIdentity,
        playlist_index: usize,
        music_id: String,
    },
    /// The backend's random permutation differs from the order the frontend
    /// published, so the queue the user sees must be reordered to match.
    ///
    /// Emitted on a difference, and on every freshly drawn permutation — the
    /// latter answers a reshuffle request, which the frontend repeats until it
    /// is answered. A mirrored republish never triggers it. Carries identities,
    /// not positions — positions are exactly what list edits invalidate.
    #[serde(rename_all = "camelCase")]
    NativeQueueOrderChanged {
        manifest_revision: u64,
        order: Vec<TrackIdentity>,
        #[serde(default)]
        shuffle_id: Option<String>,
        /// Echoed back as the manifest's `order_base` once mirrored.
        #[serde(default)]
        order_generation: u64,
    },
    /// Every candidate in this revision failed to resolve or play. Terminal
    /// until a new manifest arrives; `reason` is already redacted.
    #[serde(rename_all = "camelCase")]
    NativePlannerExhausted {
        manifest_revision: u64,
        attempted: usize,
        reason: String,
    },
    /// Resolved display metadata for the current track. Consumed in-process by
    /// the OS media-session bridge (which keeps working while the WebView is
    /// gone) and by the frontend for reconciliation.
    #[serde(rename_all = "camelCase")]
    NowPlayingChanged {
        info: NowPlayingInfo,
    },
    /// The authoritative session controls changed, whoever asked for it.
    ///
    /// Emitted only on a real change (see [`SessionControls::apply`]) so the
    /// frontend can adopt it unconditionally without the adopt→republish→adopt
    /// loop an echo would create.
    #[serde(rename_all = "camelCase")]
    SessionControlsChanged {
        controls: SessionControls,
    },
}

/// One event on its way out, stamped by `player::bus::EventBus`.
///
/// The three numbers are what every subscriber orders and gates on, so no
/// payload has to carry its own copy:
/// - `seq` is the bus's total order; a snapshot (`Hello`) is "every event up to
///   its `seq`", so anything that arrives with a lower one is already in it.
///   `0` marks an analysis frame, which describes no state and is never ordered.
/// - `epoch` is the timeline the player was on when the event was emitted (see
///   `PlayerClock::epoch`). It only grows along the stream.
/// - `ack` is the last frontend command the player had taken up (see
///   [`CommandEnvelope::cmd`]). An event with `ack < K` was emitted before
///   command `K` was processed, so it cannot reflect it.
/// - `at` is when the event's position was true, in Unix milliseconds; for a `Hello`, when the
///   position in its snapshot was. A page that reads the stream late still knows where the song is
///   now. `0` where nobody says: analysis frames, and the WASM backend, which has no wire to cross.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventEnvelope {
    pub seq: u64,
    pub epoch: u64,
    pub ack: u64,
    #[serde(default)]
    pub at: u64,
    pub data: AudioThreadEvent,
}

/// One command on its way in. `cmd` is assigned by the frontend, increasing,
/// starting above the `ack` of the `Hello` it connected with; `0` is a command
/// from in-process glue (the OS media session) or the player itself, which no
/// subscriber waits on.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandEnvelope {
    #[serde(default)]
    pub cmd: u64,
    pub data: AudioThreadMessage,
}

impl CommandEnvelope {
    pub fn internal(data: AudioThreadMessage) -> Self {
        Self { cmd: 0, data }
    }
}

// ═══════════════════════════════════════════════════════════════════
// Native manifest / planner protocol
// ═══════════════════════════════════════════════════════════════════

/// Stable track identity. Deliberately independent of any resolved CDN URL:
/// URLs expire and get re-resolved, identity must not change when they do.
///
/// `key()` is the canonical string form used for all reconciliation between
/// frontend and backend (and inside the manifest/planner).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "provider", rename_all = "camelCase")]
pub enum TrackIdentity {
    #[serde(rename_all = "camelCase")]
    Netease { id: String },
    #[serde(rename_all = "camelCase")]
    Local { path: String },
}

impl TrackIdentity {
    pub fn key(&self) -> String {
        match self {
            TrackIdentity::Netease { id } => format!("netease:{id}"),
            TrackIdentity::Local { path } => format!("local-file:{path}"),
        }
    }

    pub fn netease_id(&self) -> Option<&str> {
        match self {
            TrackIdentity::Netease { id } => Some(id),
            _ => None,
        }
    }
}

/// One manifest row: stable identity plus the minimum the resolver and the
/// media-session UI need. No CDN URL, no credentials.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeManifestEntry {
    pub identity: TrackIdentity,
    /// UI-facing playlist index. May be sparse or non-monotonic; never used
    /// for advancement ordering (that is `NativePlaybackManifest::order`).
    pub playlist_index: usize,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    /// Album name. Display-only, but the backend needs it because it drives the
    /// OS media session for tracks it advanced to on its own — the frontend may
    /// not be alive to describe them.
    #[serde(default)]
    pub album: Option<String>,
    /// Cover art URL (https). Same rationale as `album`; the platform media
    /// session fetches it natively, so no bytes cross this boundary.
    #[serde(default)]
    pub artwork_url: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    /// Netease `fee` field, mirrored so the Rust resolver can apply the same
    /// VIP pre-check the frontend does (`fee == 1 || fee == 4` → try UNM first).
    #[serde(default)]
    pub fee: Option<i64>,
    /// Whether the track carries a `pc` field (cloud-uploaded). Cloud tracks
    /// bypass the VIP pre-check, matching `resolveSongUrl`.
    #[serde(default)]
    pub has_pc: bool,
    /// Id of the playlist/album the track was queued from (`SongData.sourceId`),
    /// for the listen report's `sourceid`. See `player::scrobble`.
    #[serde(default)]
    pub source_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NativePlaybackMode {
    Normal,
    Single,
    Random,
}

impl Default for NativePlaybackMode {
    fn default() -> Self {
        Self::Normal
    }
}

/// One shuffle transaction. The queue and its applied token are persisted together.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueShuffleState {
    pub id: String,
    pub applied: bool,
}

/// Full lightweight playback manifest. `revision` is monotonic per frontend
/// session; the backend rejects anything not strictly newer.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePlaybackManifest {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    pub revision: u64,
    pub entries: Vec<NativeManifestEntry>,
    /// Explicit traversal order as indices into `entries`. Empty means natural
    /// order, which is what the frontend ships for every mode.
    ///
    /// Ignored in random mode while the planner drives: there the backend owns
    /// the permutation and `entries` is only a set (plus a hint for where new
    /// tracks go). See `ManifestStore::set_owning_order`.
    #[serde(default)]
    pub order: Vec<usize>,
    #[serde(default)]
    pub cursor_identity: Option<TrackIdentity>,
    #[serde(default)]
    pub cursor_index: usize,
    #[serde(default)]
    pub mode: NativePlaybackMode,
    /// Whether running off the end of the traversal wraps.
    #[serde(default = "default_true")]
    pub repeat_list: bool,
    /// Seed for the one order the backend builds itself: the shuffle
    /// `ManifestStore::set_mode` installs for a play-mode press that arrives
    /// with no WebView alive to republish one.
    #[serde(default)]
    pub random_seed: Option<u64>,
    /// Stable shuffle transaction, independent of manifest revisions.
    #[serde(default)]
    pub shuffle: Option<QueueShuffleState>,
    /// Original order, which must survive mirrors of the random permutation.
    #[serde(default)]
    pub natural_order: Vec<TrackIdentity>,
    /// Legacy request flag for pages without a shuffle transaction id.
    #[serde(default)]
    pub reshuffle: bool,
    /// Track to keep at the head of a fresh permutation. Falls back to the
    /// playing track, then the declared cursor.
    #[serde(default)]
    pub shuffle_pin: Option<TrackIdentity>,
    /// The backend order generation (`NativeQueueOrderChanged::order_generation`)
    /// this list was built on. When it is still current, a random-mode list is
    /// taken as the permutation; otherwise it is rebased by identity.
    #[serde(default)]
    pub order_base: Option<u64>,
    /// Moves the user made since the last publish, replayed on whatever order this
    /// manifest leaves. A list on a current `order_base` already shows them; this is
    /// for one that is not, such as a "play next" pressed while a reshuffle was in flight.
    #[serde(default)]
    pub order_edits: Vec<OrderEdit>,
    /// The list is told relative to the stored manifest, which must be this
    /// revision; resending every entry cost ~350 bytes per track per publish.
    ///
    /// - `entry_rows` empty: `entries` (sent empty) are the stored ones. A track
    ///   change moves only the cursor.
    /// - otherwise `entry_rows` is `[source, playlist_index]` pairs, one per entry:
    ///   a source `>= 0` is a stored entry's position, `-1 - k` is `entries[k]`,
    ///   which then carries only the additions. Covers a reorder (a mirrored
    ///   reshuffle), a removal and "play next" at a few bytes per track.
    ///
    /// An empty `natural_order` in random mode is the stored one.
    #[serde(default)]
    pub entries_from: Option<u64>,
    #[serde(default)]
    pub entry_rows: Vec<i64>,
}

/// "Put `identity` right after `after`", or at the head when `after` is `None`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderEdit {
    pub identity: TrackIdentity,
    #[serde(default)]
    pub after: Option<TrackIdentity>,
}

fn default_schema_version() -> u32 {
    1
}

/// Credentials/endpoints the Rust resolver needs to call the same deployed
/// NeteaseCloudMusicApi the frontend uses. Pushed by the frontend; never
/// persisted to disk and never logged.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeResolverConfig {
    /// Base URL of the deployed NCM API (e.g. `https://ncm-api.example.com`).
    #[serde(default)]
    pub ncm_base_url: Option<String>,
    /// UNM match endpoint base, when the user has one configured.
    #[serde(default)]
    pub unm_base_url: Option<String>,
    #[serde(default)]
    pub unm_enabled: bool,
    /// NCM cookie (`MUSIC_U=...`). Sensitive: redacted in all logs.
    #[serde(default)]
    pub cookie: Option<String>,
    /// Netease user id of the signed-in account.
    ///
    /// Needed because `/likelist` is keyed by `uid`, and the backend has to be
    /// able to answer "is this track liked" for itself: the notification's heart
    /// is drawn while the WebView is dead, which is exactly when nothing can
    /// tell it. `None` means signed out — no like list, no heart.
    #[serde(default)]
    pub user_id: Option<String>,
    /// Quality level string passed straight through to `/song/url/v1`.
    #[serde(default)]
    pub level: Option<String>,
    /// Whether the frontend selected the in-process protocol layer. Playback
    /// resolution follows the same choice as the UI: split transports would
    /// mean two sessions and two source IPs, with only one of them benefiting.
    #[serde(default)]
    pub use_local_ncm: bool,
    /// The client every request to the deployed API claims, whatever the
    /// transport: the PC client, built by the frontend (`neteaseRemoteIdentity`)
    /// so it carries that install's deviceId and fingerprint. Carries the
    /// cookie, so it is as sensitive as `cookie`. `None` leaves the server's
    /// defaults.
    #[serde(default)]
    pub ncm_remote_identity: Option<NcmRemoteIdentity>,
}

/// See [`NativeResolverConfig::ncm_remote_identity`].
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct NcmRemoteIdentity {
    pub cookie: String,
    pub ua: String,
    pub crypto: String,
    /// scrobble_v1 expects separate app version and build code in its PC context.
    #[serde(default, rename = "ncblCookie")]
    pub ncbl_cookie: Option<String>,
}

impl NativeResolverConfig {
    /// Whether the config can drive an NCM lookup at all.
    pub fn is_usable(&self) -> bool {
        // The in-process layer needs no base URL, but it does need to actually
        // be installed. On the web build there is no `player` module at all,
        // hence the cfg — a QuickJS isolate has no place in wasm32.
        #[cfg(not(target_arch = "wasm32"))]
        if self.use_local_ncm && crate::player::source_resolver::has_ncm_call_hook() {
            return true;
        }
        self.ncm_base_url
            .as_deref()
            .is_some_and(|base| !base.trim().is_empty())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NativePlannerPlaybackState {
    Stopped,
    Loading,
    Playing,
    Paused,
    Ended,
}

/// Authoritative planner state, used by the frontend to reconcile after a
/// freeze/wake or a WebView restart.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePlannerStatus {
    pub manifest_revision: u64,
    pub cursor_identity: Option<TrackIdentity>,
    pub cursor_index: Option<usize>,
    pub playback_state: NativePlannerPlaybackState,
    pub prepared_identity: Option<TrackIdentity>,
    pub failure_count: usize,
    pub exhausted: bool,
    /// Whether the planner is allowed to choose the next track at all.
    ///
    /// Distinct from "a manifest is loaded": server-driven modes (personal FM,
    /// listen-together) still publish a manifest so the backend can resolve a
    /// track it is *told* to play, but must not advance on their own. The
    /// frontend needs this to decide whether to wait for a backend-initiated
    /// advance at track end or run its own transition immediately.
    #[serde(default = "default_true")]
    pub enabled: bool,
}

/// Radio rows contain only display/resolver metadata, never a resolved source or credentials.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeFmTrack {
    pub identity: TrackIdentity,
    pub song: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeFmSnapshot {
    pub session_id: u64,
    pub revision: u64,
    pub tracks: Vec<NativeFmTrack>,
    pub current_identity: Option<TrackIdentity>,
    pub desired_playing: bool,
    pub refilling: bool,
    pub waiting: bool,
    pub error: Option<String>,
}

/// The app owns this room. None awaits its first details, Some([]) is an explicit clear.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRoomPlaylist {
    pub room_id: String,
    pub tracks: Option<Vec<serde_json::Value>>,
}

/// Group actions address the current recommendation, even when its song repeats.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeMultiRoomStatus {
    pub room_id: String,
    pub song_id: Option<u64>,
    pub biz_id: Option<String>,
    pub can_add: bool,
    pub can_skip: bool,
    pub add_after: u64,
    pub error: bool,
    pub closed: bool,
}

/// Authoritative snapshot of the live playback session, kept by the event bus
/// and carried by the `Hello` that opens every subscription — no round-trip
/// through the player message loop.
///
/// This exists for one reason: on Android the WebView is destroyed and the page
/// reloaded while the Rust process — and playback — survives. The reloaded
/// frontend rehydrates from persisted storage, which describes the track that
/// was playing when the app went to the background, not what is playing now.
/// Without an authoritative read the frontend would re-`SetPlaylist` that stale
/// track and roll playback back. The boot path asks here first and adopts.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeSessionSnapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room_playlist: Option<NativeRoomPlaylist>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub multi_room: Option<NativeMultiRoomStatus>,
    /// Present even between tracks: a reloaded page must not replace an active radio session.
    #[serde(default)]
    pub personal_fm: Option<NativeFmSnapshot>,
    /// `false` when nothing is loaded — the frontend then owns startup as before.
    pub has_track: bool,
    /// Transport id (`local:<url>`). Only useful for re-seeding a controller's
    /// expected id; never for reconciliation (see `identity`).
    pub music_id: String,
    /// Stable identity of the playing track, when known.
    pub identity: Option<TrackIdentity>,
    pub playlist_index: usize,
    /// Exact at every anchor (load, play, pause, seek) and refreshed by the 1 Hz
    /// position heartbeat while playing, so it stays live with no frontend
    /// around to request `SyncStatus`.
    pub position: f64,
    pub duration: f64,
    pub is_playing: bool,
    pub volume: f64,
    /// Manifest revision the backend currently holds, so the frontend can keep
    /// its own monotonic counter ahead of it without waiting for an event.
    pub manifest_revision: u64,
    /// Whether the planner is in a position to drive advancement right now.
    pub planner_active: bool,
    /// Play mode the backend holds. Meaningful only when `manifest_revision`
    /// is non-zero: a freshly started process has seen nothing from a frontend
    /// and its default says nothing about what the user chose.
    #[serde(default)]
    pub play_mode: NativePlaybackMode,
    /// The backend's random permutation, by identity. Empty outside random
    /// mode and whenever the planner is not driving. A frontend that was away
    /// adopts this to catch its queue up before it locates the playing track.
    #[serde(default)]
    pub order: Vec<TrackIdentity>,
    #[serde(default)]
    pub shuffle_id: Option<String>,
    /// `ManifestStore::order_generation` that `order` belongs to. A page that mirrors
    /// `order` from this snapshot publishes on it, so a reload costs no second copy of
    /// the order as a stale-base `NativeQueueOrderChanged`.
    #[serde(default)]
    pub order_generation: u64,
    /// Last published phase, so a recreated page starts from it instead of
    /// waiting for the next edge.
    #[serde(default)]
    pub phase: PlaybackPhase,
    /// The intent published with `phase`.
    #[serde(default)]
    pub wants_playing: bool,
    /// The error published with `phase`, when it is `Error`.
    #[serde(default)]
    pub phase_error: Option<String>,
    /// Last published `LoadProgress` position, in seconds.
    #[serde(default)]
    pub buffered_position: f64,
    /// The output as last opened, so a recreated page can show it without a device change.
    #[serde(default)]
    pub output: Option<AudioOutputInfo>,
    /// Decoded stream quality of the current track, so a recreated page can show the quality badge
    /// from the hello before any `SyncStatus` round-trip.
    #[serde(default)]
    pub quality: Option<AudioQuality>,
}

/// The output stream as opened: what the device is actually fed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioOutputInfo {
    pub device_name: String,
    pub is_default: bool,
    pub channels: u16,
    pub sample_rate: u32,
    pub sample_format: String,
}

/// Resolved "what is playing" for OS media sessions.
///
/// The backend must be able to describe a track it advanced to on its own, with
/// no JS runtime alive — that is the whole point of driving the media session
/// from Rust. Streamed tracks carry no file tags, so the display fields come
/// from the manifest entry; local files fall back to the decoder's tag read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingInfo {
    /// `false` when nothing is loaded — the session should be cleared.
    pub has_track: bool,
    pub identity: Option<TrackIdentity>,
    pub title: String,
    pub artist: String,
    pub album: String,
    /// Cover art URL. Fetched natively by the platform layer, so no image bytes
    /// cross this boundary.
    pub artwork_url: Option<String>,
    pub duration: f64,
    pub position: f64,
    pub is_playing: bool,
    /// A source resolve / download / decoder open is in flight for this track.
    ///
    /// Distinct from `!is_playing`: "paused" is a state the user chose, this
    /// one is "working on it". The OS session renders it as buffering, which
    /// is the only thing that makes a slow start look different from a dead
    /// play button.
    pub is_loading: bool,
    pub playlist_index: usize,
    /// User-facing controls projected alongside the track — see
    /// [`SessionControls`]. Carried here rather than on a separate event because
    /// the OS session renders them next to the metadata and a subscriber that
    /// received one without the other would render a half-updated notification.
    pub controls: SessionControls,
    /// Cover of the track the planner plays next, so the platform can download
    /// it before the change instead of after. Not part of [`Self::same_metadata`]:
    /// nothing on screen shows it.
    pub next_artwork_url: Option<String>,
}

/// Session controls that are *not* audio state.
///
/// The transport fields on [`NowPlayingInfo`] are derived from the decoder;
/// these are the user's own choices (play mode) and their account state
/// (favourite). They are projected onto every surface and settable from every
/// surface, so the backend holds the one copy all three agree on: the frontend
/// pushes what it knows through `SetSessionControls`, the OS pushes intents
/// through `CyclePlayMode` / `ToggleFavourite`, and `SessionControlsChanged`
/// fans the result back out. Nothing else may write them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionControls {
    pub play_mode: NativePlaybackMode,
    /// Whether the loaded track is in the user's 我喜欢的音乐.
    pub favourite: bool,
    /// Whether toggling is possible at all. A logged-out user, or a track with
    /// no Netease identity, has nothing to like — and a control the OS renders
    /// but cannot honour is worse than one it does not render.
    pub can_favourite: bool,
    /// Whether anyone has told the backend the mode. A process that has heard from no frontend
    /// and no OS button holds `play_mode`'s default, not the user's choice — and a like-state
    /// change published before the frontend's own push carried that default out, where the
    /// frontend adopted it, restored natural order, and then waited in vain for a permutation.
    /// Surfaces must not adopt `play_mode` while this is false.
    pub play_mode_known: bool,
}

/// Partial update to [`SessionControls`]. Absent fields are left alone, which is
/// what lets the frontend push what it knows (play mode, likelist membership)
/// without claiming authority over the rest.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionControlsPatch {
    #[serde(default)]
    pub play_mode: Option<NativePlaybackMode>,
    #[serde(default)]
    pub favourite: Option<bool>,
    #[serde(default)]
    pub can_favourite: Option<bool>,
}

impl SessionControls {
    /// Apply a patch, reporting whether anything actually changed.
    ///
    /// The bool is load-bearing: every writer round-trips through
    /// `SessionControlsChanged`, so an unconditional emit would have the
    /// frontend adopt its own push, republish, and emit again.
    pub fn apply(&mut self, patch: &SessionControlsPatch) -> bool {
        let next = SessionControls {
            play_mode: patch.play_mode.unwrap_or(self.play_mode),
            favourite: patch.favourite.unwrap_or(self.favourite),
            can_favourite: patch.can_favourite.unwrap_or(self.can_favourite),
            play_mode_known: self.play_mode_known || patch.play_mode.is_some(),
        };
        let changed = next != *self;
        *self = next;
        changed
    }
}

impl NativePlaybackMode {
    /// Next mode for a single OS-side press.
    ///
    /// Mirrors the frontend's own cycle in `musicData.setPlaySongMode`, because
    /// a user cycling from the notification and from the app must walk the same
    /// ring — they are the same setting.
    pub fn cycled(self) -> Self {
        match self {
            Self::Normal => Self::Random,
            Self::Random => Self::Single,
            Self::Single => Self::Normal,
        }
    }
}

impl Default for NowPlayingInfo {
    fn default() -> Self {
        Self {
            has_track: false,
            identity: None,
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            artwork_url: None,
            duration: 0.0,
            position: 0.0,
            is_playing: false,
            is_loading: false,
            playlist_index: 0,
            controls: SessionControls::default(),
            next_artwork_url: None,
        }
    }
}

impl NowPlayingInfo {
    /// Whether two snapshots describe the same track with the same display
    /// text. Position/playing/loading state deliberately excluded: those ride
    /// on `PlayPosition`/`PlayStatus`/`LoadingAudio` and must not force a
    /// metadata rebuild (which on Android re-downloads the artwork).
    pub fn same_metadata(&self, other: &Self) -> bool {
        self.has_track == other.has_track
            && self.identity == other.identity
            && self.title == other.title
            && self.artist == other.artist
            && self.album == other.album
            && self.artwork_url == other.artwork_url
            && self.duration == other.duration
    }
}

/// Song data matching AMLL's `SongData` — used in SetPlaylist.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SongData {
    #[serde(rename_all = "camelCase")]
    Local {
        file_path: String,
        orig_order: usize,
        /// Display metadata for the OS media session, sent with the track.
        ///
        /// Every streamed track arrives as `Local` with an https `file_path`,
        /// and the backend downloads it to a temp file before decoding. Without
        /// this the only name available at load time is that temp file's stem —
        /// a random string — so the notification showed garbage until a decoded
        /// tag or a `/song/detail` round trip corrected it.
        ///
        /// Optional so older frontends and hand-built rows still deserialize;
        /// absent simply means "fall back to tags".
        #[serde(default, skip_serializing_if = "Option::is_none")]
        display: Option<TrackDisplay>,
        /// The md5 the resolver declared for `file_path`'s content (`song_url_v1`'s `md5`).
        /// Keys the audio cache, which checks the downloaded file against it; absent for a
        /// source that declares none, which is then simply not kept.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        md5: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Custom {
        id: String,
        song_json_data: String,
        orig_order: usize,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        display: Option<TrackDisplay>,
    },
}

/// Caller-supplied display metadata, carried alongside a queued track.
///
/// Deliberately a flat typed struct rather than a JSON blob: this is on the hot
/// path of every track change, and the backend should not be parsing an
/// arbitrary song document to find a title.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrackDisplay {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub artwork_url: Option<String>,
}

impl SongData {
    pub fn file_path(&self) -> Option<&str> {
        match self {
            SongData::Local { file_path, .. } => Some(file_path),
            _ => None,
        }
    }

    /// See `SongData::Local::md5`.
    pub fn md5(&self) -> Option<&str> {
        match self {
            SongData::Local { md5, .. } => md5.as_deref(),
            _ => None,
        }
    }

    pub fn get_id(&self) -> String {
        match self {
            SongData::Local { file_path, .. } => format!("local:{}", file_path),
            SongData::Custom { id, .. } => format!("custom:{}", id),
        }
    }

    pub fn orig_order(&self) -> usize {
        match self {
            SongData::Local { orig_order, .. } => *orig_order,
            SongData::Custom { orig_order, .. } => *orig_order,
        }
    }
}

/// AMLL-style audio display info — what gets sent in events to frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayAudioInfo {
    pub name: String,
    pub artist: String,
    pub album: String,
    pub lyric: String,
    pub cover_media_type: String,
    pub cover: Option<Vec<u8>>,
    pub comment: String,
    pub duration: f64,
    pub position: f64,
}

impl Default for DisplayAudioInfo {
    fn default() -> Self {
        Self {
            name: String::new(),
            artist: String::new(),
            album: String::new(),
            lyric: String::new(),
            cover_media_type: String::new(),
            cover: None,
            comment: String::new(),
            duration: 0.0,
            position: 0.0,
        }
    }
}

/// AMLL-style audio quality info sent in LoadAudio / SyncStatus events.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioQuality {
    pub bitrate: u32,
    pub sample_rate: u32,
    pub channels: u16,
    /// Lowercase codec name (`flac`, `mp3`, `pcm_s24le`…); empty when unknown. With
    /// `bits_per_sample` this is what tells lossless from lossy, which a bitrate cannot.
    pub codec: String,
    pub bits_per_sample: Option<u32>,
}

impl Default for AudioQuality {
    fn default() -> Self {
        Self {
            bitrate: 0,
            sample_rate: 44100,
            channels: 2,
            codec: String::new(),
            bits_per_sample: None,
        }
    }
}

impl From<&AudioInfo> for AudioQuality {
    fn from(info: &AudioInfo) -> Self {
        Self {
            bitrate: info.bitrate_bps.map(|b| b as u32).unwrap_or_default(),
            sample_rate: info.sample_rate,
            channels: info.channels,
            codec: info.codec.clone(),
            bits_per_sample: info.bits_per_sample,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The frontend reconciles a WebView reload by comparing these exact
    /// strings (`packages/audio-protocol/src/identity.ts::trackIdentityKey`). A change
    /// here silently breaks adoption — playback would rewind to the persisted
    /// track on every app resume — so pin the format.
    #[test]
    fn track_identity_key_format_is_pinned() {
        assert_eq!(
            TrackIdentity::Netease { id: "123".into() }.key(),
            "netease:123"
        );
        assert_eq!(
            TrackIdentity::Local {
                path: "/music/a.flac".into()
            }
            .key(),
            "local-file:/music/a.flac"
        );
    }

    #[test]
    fn ncbl_cookie_uses_camel_case_and_is_optional_for_older_configs() {
        let json = r#"{"cookie":"session","ua":"pc","crypto":"eapi","ncblCookie":"ncbl-session"}"#;
        let identity: NcmRemoteIdentity = serde_json::from_str(json).unwrap();
        assert_eq!(identity.ncbl_cookie.as_deref(), Some("ncbl-session"));
        assert_eq!(
            serde_json::to_value(identity).unwrap()["ncblCookie"],
            "ncbl-session"
        );
        let old: NcmRemoteIdentity =
            serde_json::from_str(r#"{"cookie":"session","ua":"pc","crypto":"eapi"}"#).unwrap();
        assert_eq!(old.ncbl_cookie, None);
    }

    /// The snapshot (in `Hello`) is read by the boot path before it commits to
    /// loading anything; the field names must match
    /// `NativeSessionSnapshot` in `packages/audio-protocol/src/manifest.ts`.
    #[test]
    fn personal_fm_commands_and_waiting_snapshot_use_the_bridge_protocol() {
        for json in [
            serde_json::json!({"type": "startPersonalFm", "seed": {"id": "7"}}),
            serde_json::json!({"type": "stopPersonalFm", "sessionId": 4}),
            serde_json::json!({"type": "stopPersonalFm"}),
            serde_json::json!({"type": "trashPersonalFm", "sessionId": 4, "id": "7"}),
        ] {
            let command: AudioThreadMessage = serde_json::from_value(json.clone()).unwrap();
            assert_eq!(serde_json::to_value(command).unwrap(), json);
        }
        let snapshot = NativeSessionSnapshot {
            personal_fm: Some(NativeFmSnapshot {
                session_id: 4,
                revision: 2,
                tracks: Vec::new(),
                current_identity: None,
                desired_playing: true,
                refilling: false,
                waiting: true,
                error: None,
            }),
            ..Default::default()
        };
        let json = serde_json::to_value(snapshot).unwrap();
        assert_eq!(json["hasTrack"], false);
        assert_eq!(json["personalFm"]["sessionId"], 4);
        assert_eq!(json["personalFm"]["desiredPlaying"], true);
        assert_eq!(json["personalFm"]["waiting"], true);
    }

    #[test]
    fn session_snapshot_uses_camel_case_wire_names() {
        let snapshot = NativeSessionSnapshot {
            personal_fm: None,
            room_playlist: None,
            multi_room: None,
            has_track: true,
            music_id: "local:https://cdn/a.mp3".into(),
            identity: Some(TrackIdentity::Netease { id: "7".into() }),
            playlist_index: 4,
            position: 12.5,
            duration: 200.0,
            is_playing: true,
            volume: 0.8,
            manifest_revision: 9,
            planner_active: true,
            play_mode: NativePlaybackMode::Random,
            order: vec![TrackIdentity::Netease { id: "7".into() }],
            shuffle_id: Some("saved-pass".into()),
            order_generation: 3,
            phase: PlaybackPhase::Buffering,
            wants_playing: true,
            phase_error: None,
            buffered_position: 42.0,
            output: None,
            quality: None,
        };
        let value: serde_json::Value = serde_json::to_value(&snapshot).expect("serialize");
        let object = value.as_object().expect("object");
        assert_eq!(object["phase"], "buffering");
        assert_eq!(object["wantsPlaying"], true);
        assert_eq!(object["orderGeneration"], 3);
        let edge = serde_json::to_value(AudioThreadEvent::PlaybackPhaseChanged {
            phase: PlaybackPhase::Error,
            wants_playing: true,
            error: Some("dead link".into()),
            identity: None,
            timeline_epoch: 3,
        })
        .expect("serialize");
        assert_eq!(edge["type"], "playbackPhaseChanged");
        assert_eq!(edge["data"]["phase"], "error");
        assert_eq!(edge["data"]["wantsPlaying"], true);
        assert_eq!(edge["data"]["error"], "dead link");
        assert_eq!(edge["data"]["timelineEpoch"], 3);
        let change = serde_json::to_value(AudioThreadEvent::TrackChanged {
            timeline_epoch: 4,
            music_id: "local:a".into(),
            identity: Some(TrackIdentity::Netease { id: "7".into() }),
            current_play_index: 2,
            music_info: DisplayAudioInfo::default(),
            quality: AudioQuality::default(),
            is_playing: true,
            load_request_id: None,
            source_id: None,
        })
        .expect("serialize");
        assert_eq!(change["type"], "trackChanged");
        assert_eq!(change["data"]["timelineEpoch"], 4);
        assert_eq!(change["data"]["currentPlayIndex"], 2);
        assert_eq!(change["data"]["identity"]["id"], "7");
        assert!(change["data"]["loadRequestId"].is_null());

        for key in [
            "hasTrack",
            "musicId",
            "identity",
            "playlistIndex",
            "position",
            "duration",
            "isPlaying",
            "volume",
            "manifestRevision",
            "plannerActive",
            "playMode",
            "order",
            "shuffleId",
        ] {
            assert!(object.contains_key(key), "missing wire field `{key}`");
        }
        assert_eq!(object["identity"]["provider"], "netease");
        assert_eq!(object["identity"]["id"], "7");
    }

    /// A `SyncStatus` without an identity must still deserialize: the backend
    /// omits it for frontend-driven loads that no manifest has anchored yet.
    #[test]
    fn sync_status_identity_is_optional_on_the_wire() {
        let json = serde_json::json!({
            "type": "syncStatus",
            "data": {
                "musicId": "local:x",
                "musicInfo": serde_json::to_value(DisplayAudioInfo::default()).unwrap(),
                "isPlaying": false,
                "duration": 0.0,
                "position": 0.0,
                "volume": 1.0,
                "loadPosition": 0.0,
                "currentPlayIndex": 0,
                "quality": serde_json::to_value(AudioQuality::default()).unwrap(),
            }
        });
        let event: AudioThreadEvent = serde_json::from_value(json).expect("deserialize");
        match event {
            AudioThreadEvent::SyncStatus { identity, .. } => assert!(identity.is_none()),
            other => panic!("unexpected variant: {other:?}"),
        }
    }

    /// The frontend and the backend ship separately, so a manifest from a page
    /// that predates the owned-order fields must still parse, and the new event
    /// must keep the wire name the frontend listens for.
    #[test]
    fn queue_order_wire_shape_is_stable() {
        let manifest: NativePlaybackManifest = serde_json::from_value(serde_json::json!({
            "revision": 3,
            "entries": [],
            "mode": "random",
        }))
        .expect("an older manifest still parses");
        assert!(!manifest.reshuffle);
        assert!(manifest.shuffle_pin.is_none());

        let event = AudioThreadEvent::NativeQueueOrderChanged {
            manifest_revision: 3,
            order: vec![TrackIdentity::Netease { id: "7".into() }],
            shuffle_id: Some("shuffle-7".into()),
            order_generation: 2,
        };
        let value = serde_json::to_value(event).expect("serialize");
        assert_eq!(value["type"], "nativeQueueOrderChanged");
        assert_eq!(value["data"]["manifestRevision"], 3);
        assert_eq!(value["data"]["order"][0]["id"], "7");
        assert_eq!(value["data"]["shuffleId"], "shuffle-7");
        assert_eq!(value["data"]["orderGeneration"], 2);
        assert!(manifest.order_base.is_none());
        assert!(manifest.shuffle.is_none());
        assert!(manifest.natural_order.is_empty());
    }

    #[test]
    fn listen_together_playlist_messages_use_frontend_wire_names() {
        assert!(
            serde_json::from_value::<AudioThreadMessage>(serde_json::json!({
                "type": "listenTogetherSetPlaylist"
            }))
            .is_err(),
            "missing data must never mean clear the room"
        );
        let entry = serde_json::json!({
            "identity": { "provider": "netease", "id": "42" },
            "playlistIndex": 0,
            "title": "Song",
            "artist": null,
            "album": null,
            "artworkUrl": null,
            "durationMs": null,
            "fee": null,
            "hasPc": false,
            "sourceId": null
        });
        for message in [
            serde_json::json!({
                "type": "listenTogetherSetPlaylist",
                "roomPlaylist": [entry.clone()]
            }),
            serde_json::json!({
                "type": "listenTogetherJumpTo",
                "songId": "42",
                "position": 3.5,
                "isPlaying": true,
                "roomPlaylist": [entry.clone()]
            }),
        ] {
            let decoded: AudioThreadMessage =
                serde_json::from_value(message.clone()).expect("deserialize message");
            assert_eq!(
                serde_json::to_value(decoded).expect("serialize message"),
                message
            );
        }

        let legacy: AudioThreadMessage = serde_json::from_value(serde_json::json!({
            "type": "listenTogetherJumpTo",
            "songId": "42"
        }))
        .expect("older room jumps omit optional values");
        assert!(matches!(
            legacy,
            AudioThreadMessage::ListenTogetherJumpTo {
                room_playlist,
                position: None,
                is_playing: None,
                ..
            } if room_playlist.is_empty()
        ));
    }

    /// Server-driven modes (personal FM, listen-together) publish a manifest but
    /// gate the planner off. The frontend reads `enabled` to decide whether to
    /// wait for a backend advance at track end; if it went missing, every track
    /// change in those modes would stall behind the adoption fallback timer.
    #[test]
    fn planner_status_carries_the_gate_and_defaults_to_enabled() {
        let status = NativePlannerStatus {
            manifest_revision: 3,
            cursor_identity: None,
            cursor_index: None,
            playback_state: NativePlannerPlaybackState::Playing,
            prepared_identity: None,
            failure_count: 0,
            exhausted: false,
            enabled: false,
        };
        let value = serde_json::to_value(&status).expect("serialize");
        assert_eq!(value["enabled"], false, "gate must reach the frontend");

        // An older payload without the field must read as enabled — that was
        // the behaviour before the gate existed.
        let legacy = serde_json::json!({
            "manifestRevision": 1,
            "cursorIdentity": null,
            "cursorIndex": null,
            "playbackState": "playing",
            "preparedIdentity": null,
            "failureCount": 0,
            "exhausted": false,
        });
        let back: NativePlannerStatus = serde_json::from_value(legacy).expect("deserialize");
        assert!(back.enabled);
    }

    /// The media bridge rebuilds notification metadata only when this says the
    /// track changed. On Android a rebuild re-downloads the artwork, and
    /// `NowPlayingChanged` is emitted from `sync_ui` — which also fires on
    /// seeks and output-device rebuilds. If position or playing state leaked
    /// into the comparison, every seek would re-fetch the cover.
    #[test]
    fn now_playing_metadata_equality_ignores_position_and_play_state() {
        let base = NowPlayingInfo {
            has_track: true,
            identity: Some(TrackIdentity::Netease { id: "1".into() }),
            title: "t".into(),
            artist: "a".into(),
            album: "al".into(),
            artwork_url: Some("https://img/x".into()),
            duration: 200.0,
            position: 10.0,
            is_playing: true,
            is_loading: false,
            playlist_index: 3,
            controls: SessionControls::default(),
            next_artwork_url: Some("https://img/next".into()),
        };

        let seeked = NowPlayingInfo {
            position: 150.0,
            is_playing: false,
            playlist_index: 9,
            ..base.clone()
        };
        assert!(
            base.same_metadata(&seeked),
            "a seek must not rebuild metadata"
        );

        // Buffering rides on the load events, not on a metadata rebuild —
        // otherwise every track start would re-download the cover twice.
        let buffering = NowPlayingInfo {
            is_loading: true,
            ..base.clone()
        };
        assert!(
            base.same_metadata(&buffering),
            "a load transition must not rebuild metadata"
        );

        let queue_edited = NowPlayingInfo {
            next_artwork_url: Some("https://img/other".into()),
            ..base.clone()
        };
        assert!(
            base.same_metadata(&queue_edited),
            "a different next track must not rebuild the current one"
        );

        let next_track = NowPlayingInfo {
            identity: Some(TrackIdentity::Netease { id: "2".into() }),
            ..base.clone()
        };
        assert!(
            !base.same_metadata(&next_track),
            "a track change must rebuild"
        );

        let retitled = NowPlayingInfo {
            title: "t2".into(),
            ..base.clone()
        };
        assert!(!base.same_metadata(&retitled));

        let recovered_duration = NowPlayingInfo {
            duration: 201.0,
            ..base.clone()
        };
        assert!(
            !base.same_metadata(&recovered_duration),
            "duration reaches the seek bar, so it must refresh"
        );

        // Session controls travel *with* the projection but must not force a
        // rebuild on their own — `apply_controls` handles them, and cycling
        // shuffle should not cost an artwork download.
        let shuffled = NowPlayingInfo {
            controls: SessionControls {
                play_mode: NativePlaybackMode::Random,
                favourite: true,
                can_favourite: true,
                play_mode_known: true,
            },
            ..base.clone()
        };
        assert!(
            base.same_metadata(&shuffled),
            "a controls change must not rebuild metadata"
        );

        let stopped = NowPlayingInfo::default();
        assert!(!base.same_metadata(&stopped));
    }

    /// A patch reports whether it changed anything, and that bool gates the
    /// event. Without it every writer would re-emit its own push, the frontend
    /// would adopt it, republish, and the three surfaces would trade the same
    /// value forever.
    #[test]
    fn a_no_op_patch_reports_no_change() {
        let mut controls = SessionControls {
            play_mode: NativePlaybackMode::Random,
            favourite: true,
            can_favourite: true,
            play_mode_known: true,
        };

        // Empty patch: nothing claimed, nothing changed.
        assert!(!controls.apply(&SessionControlsPatch::default()));
        // Same values restated — this is the echo case.
        assert!(!controls.apply(&SessionControlsPatch {
            play_mode: Some(NativePlaybackMode::Random),
            favourite: Some(true),
            can_favourite: Some(true),
        }));
        assert!(controls.apply(&SessionControlsPatch {
            favourite: Some(false),
            ..Default::default()
        }));
        assert!(!controls.favourite);
        assert_eq!(
            controls.play_mode,
            NativePlaybackMode::Random,
            "an absent field must be left alone, not defaulted"
        );
    }

    /// A fresh backend's mode is a default until someone states one; a patch that
    /// only carries the like state must not make it look decided.
    #[test]
    fn the_default_mode_is_not_known_until_stated() {
        let mut controls = SessionControls::default();
        assert!(controls.apply(&SessionControlsPatch {
            favourite: Some(true),
            ..Default::default()
        }));
        assert!(!controls.play_mode_known);
        assert!(controls.apply(&SessionControlsPatch {
            play_mode: Some(NativePlaybackMode::Normal),
            ..Default::default()
        }));
        assert!(
            controls.play_mode_known,
            "stating the default still decides it"
        );
    }

    /// The OS button sends "next mode", so both rings have to agree — the app's
    /// own cycle is normal → random → single.
    #[test]
    fn play_mode_cycles_the_same_ring_as_the_app() {
        let mut mode = NativePlaybackMode::Normal;
        let mut seen = Vec::new();
        for _ in 0..4 {
            mode = mode.cycled();
            seen.push(mode);
        }
        assert_eq!(
            seen,
            vec![
                NativePlaybackMode::Random,
                NativePlaybackMode::Single,
                NativePlaybackMode::Normal,
                NativePlaybackMode::Random,
            ]
        );
    }

    /// Manifest entries carry the display metadata the OS media session needs
    /// for tracks the backend advanced to on its own.
    #[test]
    fn manifest_entry_round_trips_display_metadata() {
        let entry = NativeManifestEntry {
            identity: TrackIdentity::Netease { id: "1".into() },
            playlist_index: 0,
            title: Some("t".into()),
            artist: Some("a".into()),
            album: Some("al".into()),
            artwork_url: Some("https://img/x?param=512y512".into()),
            duration_ms: Some(225_000),
            fee: Some(1),
            has_pc: false,
            source_id: None,
        };
        let json = serde_json::to_string(&entry).expect("serialize");
        assert!(
            json.contains("\"artworkUrl\""),
            "camelCase artworkUrl: {json}"
        );
        assert!(
            json.contains("\"durationMs\""),
            "camelCase durationMs: {json}"
        );

        let back: NativeManifestEntry = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(back.album.as_deref(), Some("al"));
        assert_eq!(back.duration_ms, Some(225_000));
    }
}
