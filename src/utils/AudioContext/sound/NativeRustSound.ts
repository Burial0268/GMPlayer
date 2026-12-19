/**
 * NativeRustSound — an ISound implementation backed by the Tauri audio-backend.
 *
 * v6: Tauri Channel transport.
 *   - Events (Rust → frontend: FFT/status/position) flow over a
 *     `tauri::ipc::Channel` registered via `audio_subscribe_events`. It rides
 *     the webview's native IPC, so it works on WebView2 / WebKitGTK /
 *     WKWebView / Android WebView alike (the previous local WebSocket could
 *     not be consumed by WebKitGTK on Linux).
 *   - Playback commands go out over the `audio_send_msg` invoke — a separate
 *     IPC path from the event Channel, so play/pause/seek never queue behind
 *     FFT frames.
 *   - Play/pause/stop/seek are *optimistic*: the local `_playbackState`
 *     flips and the `play`/`pause` event fires synchronously, then the
 *     backend confirmation arrives and is de-duped.
 *   - Position is extrapolated client-side (last `playPosition` + elapsed
 *     wall time) so the seek-bar updates smoothly even though the Rust
 *     side only emits 1 Hz heartbeats.
 */

import { shallowRef } from "vue";
import type { BackendLoadOptions, BackendSound, SoundEventMap, SoundEventType } from "./types";
import { SoundEvents } from "./SoundEvents";
import { LowFreqVolumeAnalyzer } from "../analysis/LowFreqVolumeAnalyzer";
import { activeSound } from "./SoundManager";
import { isTauri } from "../../tauri/core/runtime";
import { declaredMd5For } from "../native/DeclaredMd5";
import { AudioTimelineSync } from "../../tauri/audio/timeline";
import { sameTrackIdentity, trackIdentityKey } from "../../tauri/audio/identity";
import { setMeasuredOutputLatencyMs } from "../../tauri/audio/uiDelay";
import type {
  AudioQuality,
  AudioThreadEvent,
  AudioThreadMessage,
  DisplayAudioInfo,
  EventMeta,
  NativePlannerStatus,
  NativeSessionSnapshot,
  NativePlaybackManifest,
  NativeResolverConfig,
  SongData,
  TrackDisplay,
  TrackIdentity,
} from "../../tauri/audio/protocol";
import {
  getAudioBackendTransport,
  type AudioBackendTransport,
  type CommandTicket,
} from "../../tauri/audio/transport";
import { logNative } from "../../tauri/core/nativeLog";
import { isAudioBackendRuntimeAvailable } from "../../tauri/audio/backendRuntime";

const IS_DEV = import.meta.env?.DEV ?? false;
const LOAD_TIMEOUT_MS = 10_000;
const FFT_LOG_INTERVAL_MS = 1000;
const NO_FFT_WARN_MS = 5000;
const SEEK_REQUEST_ID_MODULO = 1000;
/** After AudioPlayFinished, how long to wait for the backend queue window to
 * confirm it is advancing (LoadingAudio) before falling back to the JS-driven
 * 'end' transition. The backend emits LoadingAudio immediately on advance. */
const NATIVE_ADVANCE_START_TIMEOUT_MS = 2500;
/** Once LoadingAudio confirmed the advance, how long the source download may
 * take before giving up and falling back to the JS-driven transition. */
const NATIVE_ADVANCE_LOAD_TIMEOUT_MS = 20_000;

/**
 * Observer for the backend's authoritative manifest revision.
 *
 * Registered by `NativeManifestPublisher` so it can keep its own counter ahead
 * of the backend's. Kept as a module-level hook rather than a direct import to
 * avoid a cycle (the publisher imports this module for the `instanceof` check).
 */
type PlannerRevisionObserver = (backendRevision: number, meta: EventMeta) => void;
let plannerRevisionObserver: PlannerRevisionObserver | null = null;
let nativePersonalFmActive = false;

/** Radio exhaustion is handled by Rust, never by the legacy JS end fallback. */
export const setNativePersonalFmActive = (active: boolean): void => {
  nativePersonalFmActive = active;
};

export const setPlannerRevisionObserver = (observer: PlannerRevisionObserver | null): void => {
  plannerRevisionObserver = observer;
};

interface LocalState {
  musicId: string;
  position: number;
  duration: number;
  isPlaying: boolean;
  volume: number;
  playlist: SongData[];
  currentPlayIndex: number;
}

/**
 * Tell the backend which track is about to load, before its URL is resolved.
 *
 * Module-level rather than a method because the sound for the new track does
 * not exist yet — it is created only after `resolveSongUrl` returns, and the
 * whole point is to update the OS media session before that round trip (plus
 * the download that follows) has happened. Sent through the shared transport,
 * so it reaches the same backend the outgoing sound is talking to.
 *
 * Best-effort: if the transport is not up there is nothing to announce to, and
 * the normal load path will publish the metadata anyway.
 */
export function announceNativeTrack(
  identity: TrackIdentity,
  display: TrackDisplay | undefined,
): void {
  if (!isTauri() || !display) return;
  try {
    getAudioBackendTransport().send({ type: "announceTrack", identity, display });
  } catch (err) {
    if (IS_DEV) console.warn("[NativeRustSound] announce failed", err);
  }
}

/** Resolved/rejected when the load completes — or rejected on timeout. */
type LoadPromise = {
  resolve: () => void;
  reject: (err: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
  requestId?: number;
};

/** A track the backend started, from its `trackChanged` or from a `hello` snapshot. */
type BackendTrackStart = {
  timelineEpoch: number;
  musicId: string;
  identity?: TrackIdentity | null;
  currentPlayIndex: number;
  /** A snapshot carries none; `duration()` then falls back to `duration` below. */
  musicInfo: DisplayAudioInfo | null;
  quality?: AudioQuality | null;
  position: number;
  duration: number;
  isPlaying: boolean;
};

type SyncPromise = {
  resolve: (answered: boolean) => void;
  timeout: ReturnType<typeof setTimeout>;
};

export class NativeRustSound extends SoundEvents implements BackendSound {
  readonly kind = "backend";
  private _transport: AudioBackendTransport | null = null;
  private _unlistenTransport: (() => void) | null = null;

  private _path: string;
  /**
   * Display metadata for this track, sent with the very first `setPlaylist`.
   *
   * Without it the backend's only name at load time is the temp file it
   * downloads this URL into — a random stem — so SMTC/MediaSession showed
   * garbage on every track change until a decoded tag caught up.
   */
  private _display?: TrackDisplay;
  private _volume: number = 1;
  private _muted: boolean = false;

  /** Computed musicId for this track (must match Rust's `SongData::get_id`). */
  private _expectedMusicId: string;

  /** Accumulated state from SyncStatus / PlayPosition / PlayStatus events. */
  private _state: LocalState = {
    musicId: "",
    position: 0,
    duration: 0,
    isPlaying: false,
    volume: 1,
    playlist: [],
    currentPlayIndex: 0,
  };

  /** Shared optimistic seek guard + extrapolated playback clock. */
  private _timeline: AudioTimelineSync = new AudioTimelineSync();

  /**
   * The latest play/pause/stop command. A `playStatus` that does not
   * acknowledge it was emitted before the backend processed it, so it
   * describes the state the user just left and must not undo the optimistic
   * flip — which is what a quick pause→play used to do, visibly, and what a
   * listen-together room then relayed as a spurious PAUSE/PLAY pair.
   */
  private _transportTicket: CommandTicket | null = null;
  /** Ticket for this controller's own atomic `setPlaylist` load, so a causally
   * newer backend `trackChanged` (OS media skip) can supersede an in-flight load. */
  private _loadTicket: CommandTicket | null = null;
  /** Set when a backend track change adopted this controller before `load()` finished,
   * so `load()` exits silently instead of emitting a stale `"load"` for the old track. */
  private _adoptedBackendTrackDuringLoad: boolean = false;
  /** True when the backend explicitly emitted `playStatus(false)` before `"load"` fired
   * (e.g. MediaSession pause while loading). */
  private _backendPausedDuringLoad: boolean = false;
  /** The native player instance the last `hello` described. */
  private _bootId: number | null = null;

  /** Track metadata from SyncStatus / LoadAudio. */
  private _musicInfo: DisplayAudioInfo | null = null;
  private _quality = shallowRef<AudioQuality | null>(null);

  /** Raw FFT magnitudes from the `fftData` event. */
  private _fftData: number[] = [];
  private _frequencyData: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  /** Compatibility with backends that still send a computed low-frequency volume. */
  private _lowFreqVolume: number = 0;
  /** Native and WASM: the lowest raw FFT bins of the latest frame. The AMLL
   * low-pass runs on them per display frame in `getLowFrequencyVolume`. */
  private _lowFreqBins: number[] | null = null;
  private readonly _lowFreq = new LowFreqVolumeAnalyzer();
  private _analysisEnabled: boolean | null = null;
  private _fftEventsEnabled: boolean | null = null;

  private _loaded: boolean = false;
  private _destroyed: boolean = false;
  private _terminallyCleared: boolean = false;
  private _playbackState: "stopped" | "playing" | "paused" | "ended" = "stopped";
  private _pendingPlayCommand: boolean = false;
  // The backend is holding playback for a download that fell behind. Distinct
  // from "paused": the user still wants to play, but the timeline must not run.
  private _buffering: boolean = false;
  private _optimisticPlayback: boolean = isTauri();
  private _adoptNextBackendMusicId: boolean = false;
  private _nativeAutoMixSyncPending: boolean = false;
  private _allowInitialBackendAttach: boolean = false;
  private _attachedOnLoad: boolean = false;
  /** Identity to match when attaching to an already-playing backend track. */
  private _attachIdentity: TrackIdentity | null = null;
  private _backendTrackReady: boolean = false;
  private _nextLoadRequestId: number = 0;
  private _nextSeekRequestId: number = 0;
  /** True once a queue window has been applied to the backend: track-end
   * transitions should then be attempted as backend-initiated advances (the
   * fallback timer restores the JS-driven path when no advance lands). Stays
   * true across multiple background advances — wake-up replays several
   * AudioPlayFinished/LoadAudio pairs back-to-back, faster than the async
   * prefill could re-arm a per-transition flag. */
  private _nativeAdvanceWindowApplied: boolean = false;
  /** Mirrors `NativePlannerStatus.active`. Unlike the window flag this needs no
   * per-hop re-arming: once a manifest is published the planner owns every
   * advance until it is cleared or exhausted. */
  private _nativePlannerActive: boolean = false;
  private _nativePlannerStatus: NativePlannerStatus | null = null;
  /**
   * Stable identity of the track the backend currently has loaded, as reported
   * on every `trackChanged` / `syncStatus` / `loadAudio`.
   */
  private _backendIdentity: TrackIdentity | null = null;
  /**
   * Which backend timeline this controller's clock is anchored to.
   *
   * The backend stamps every position anchor, load and status snapshot with a
   * monotonic epoch that it bumps only where playback restarts from a new
   * source. That single number answers the question this side used to guess at:
   * a position *behind* the one we hold is a stale packet within the same
   * epoch, and a fresh track's timeline in a new one. Guessing from the
   * magnitude meant a new track's `0` was rejected as a rewind and the clock
   * carried on extrapolating the retired track — the media-session "next"
   * button showed the previous track's elapsed time plus the new track's.
   *
   * `null` until the first stamped event: a backend too old to send one, or the
   * moment before the first sync, both fall back to the identity/id checks.
   */
  private _backendTimelineEpoch: number | null = null;
  /** True between AudioPlayFinished and the adoption of the backend-initiated
   * advance (LoadAudio for the next track) — the 'end' event is suppressed
   * while pending and re-emitted by the fallback if the advance never lands. */
  private _nativeAdvancePending: boolean = false;
  private _nativeAdvanceFallbackTimer: ReturnType<typeof setTimeout> | null = null;

  /** Pending load() promise so we can resolve from event handlers. */
  private _pendingLoad: LoadPromise | null = null;
  private _pendingSyncs: SyncPromise[] = [];

  // ── Diagnostics ─────────────────────────────────────────────────
  private _lastFFTLogAt: number = 0;
  private _fftReceived: boolean = false;
  private _noFFTWarnTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(src: string | string[], display?: TrackDisplay) {
    super();
    this._path = Array.isArray(src) ? src[0] : src;
    this._display = display;
    // Rust computes `local:<file_path>` (see types.rs::SongData::get_id);
    // the reference AMLL hashes the path, but our backend uses the raw
    // path so we mirror that here.
    this._expectedMusicId = `local:${this._path}`;
  }

  // ═════════════════════════════════════════════════════════════╗
  //  load() — register listeners, open track, await load event  ║
  // ═════════════════════════════════════════════════════════════╝

  async load(initialPosition?: number, options?: BackendLoadOptions): Promise<void> {
    if (this._loaded || this._destroyed || this._terminallyCleared) return;

    if (!isAudioBackendRuntimeAvailable()) {
      this._emit("loaderror", new Error("Audio backend runtime not available"));
      return;
    }

    // 1. Connect the transport (best-effort) and register listeners BEFORE
    //    sending any messages so we can't miss the LoadAudio event.
    const transport = getAudioBackendTransport();
    try {
      await transport.connect();
      this._transport = transport;
      this._unlistenTransport = transport.subscribe((evt, meta) => this._handleEvent(evt, meta));
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      this._emit("loaderror", err);
      return;
    }
    if (this._destroyed || this._terminallyCleared) return;

    const initPos = this._normalizeSeekPosition(initialPosition ?? 0);
    this._backendTrackReady = false;
    this._attachedOnLoad = false;
    this._adoptedBackendTrackDuringLoad = false;
    this._backendPausedDuringLoad = false;
    this._loadTicket = null;
    this._timeline.reset(initPos);
    this._attachIdentity = options?.attachIdentity ?? null;

    // Only the native/Tauri runtime can have a real backend that outlives the
    // current frontend controller. The Web/WASM runtime is page-local and uses a
    // singleton JS transport, so adopting its previous state after SoundManager
    // drops its sound can bind a new NativeRustSound to a stale <audio>.
    const canAttachExistingBackend =
      isTauri() && (options?.allowInitialBackendAttach === true || this._attachIdentity !== null);
    if (canAttachExistingBackend) {
      this._allowInitialBackendAttach = true;
      await this.requestStatusSync(400);
      if (!this._hasAttachableBackendTrack()) {
        await this._resyncForAttach();
      }
      this._allowInitialBackendAttach = false;
      if (this._destroyed || this._terminallyCleared) return;
      if (this._hasAttachableBackendTrack()) {
        // An identity attach must NOT correct the position: the caller derived
        // `initPos` from the same backend snapshot, and the gap between reading
        // it and getting here is real elapsed playback. Seeking back to the
        // sampled value would rewind ~a second on every app resume.
        if (
          this._attachIdentity === null &&
          initPos > 0 &&
          Math.abs(this._state.position - initPos) > 1
        ) {
          this.seekTo(initPos);
        }
        this._attachedOnLoad = true;
        this._loaded = true;
        this._armNoFFTWarning();
        this._emit("load");
        return;
      }
      // The backend is not on this track after all — fall through to a normal
      // load so the caller still gets audio.
      this._attachIdentity = null;
    }

    // Pre-seed local state from `initialPosition` so seekers (e.g. the
    // RAF time-loop reading `sound.position`) return the saved position
    // even before the first event arrives from Rust. This is what makes
    // the progress bar display the resumed position immediately on
    // startup, not jump from 0 once events catch up.
    if (initPos > 0) {
      this._setLocalPosition(initPos, true);
    }

    // 2. Set up the load-completion promise BEFORE dispatching messages
    //    so events that arrive between dispatch and `await` are caught.
    const loadRequestId = isTauri() ? this._newLoadRequestId() : undefined;
    const loadDone = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this._pendingLoad) {
          this._pendingLoad = null;
          reject(new Error(`Native audio load timeout after ${LOAD_TIMEOUT_MS}ms`));
        }
      }, LOAD_TIMEOUT_MS);
      this._pendingLoad = { resolve, reject, timeout, requestId: loadRequestId };
    });

    // 3. Tauri uses one atomic setPlaylist+play command so queue replacement
    //    cannot race the following jump. WASM keeps its local two-step path.
    //    Load completion is driven by LoadAudio / LoadError events, not by
    //    invoke acks.
    //
    //    `jumpToSongAt` bundles the initial-position seek into the load,
    //    avoiding a separate `seekAudio` round-trip. The Rust side opens
    //    the source pre-seeked via `decoder::open_source_with_fft_at`, so
    //    no race with `SyncStatus` reads stale position=0 before the seek
    //    propagates.
    try {
      const song: SongData = {
        type: "local",
        filePath: this._path,
        origOrder: 0,
        display: this._display,
        md5: declaredMd5For(this._path),
      };
      // `windowed: true` — a bare single-entry queue must stop at track end
      // instead of wrap-replaying itself; the real advance window arrives via
      // `applyNativeQueueWindow` once playback starts.
      if (loadRequestId !== undefined) {
        this._loadTicket = this._sendCommand({
          type: "setPlaylist",
          songs: [song],
          windowed: true,
          playIndex: 0,
          initialPosition: initPos,
          loadRequestId,
          autoplay: options?.autoplay,
        });
      } else {
        this._sendCommand({ type: "setPlaylist", songs: [song], windowed: true });
        if (initPos > 0) {
          this._sendCommand({ type: "jumpToSongAt", songIndex: 0, position: initPos });
        } else {
          this._sendCommand({ type: "jumpToSong", songIndex: 0 });
        }
      }
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      this._clearPendingLoad();
      this._emit("loaderror", err);
      return;
    }

    // 4. Wait for LoadAudio / LoadError event (or timeout).
    try {
      await loadDone;
    } catch (e) {
      if (this._adoptedBackendTrackDuringLoad) return;
      const err = e instanceof Error ? e : new Error(String(e));
      this._emit("loaderror", err);
      return;
    }

    if (this._destroyed || this._terminallyCleared || this._adoptedBackendTrackDuringLoad) return;

    if (isTauri()) {
      await this.requestStatusSync(500);
    }
    if (this._destroyed || this._terminallyCleared || this._adoptedBackendTrackDuringLoad) return;

    this._loaded = true;
    this._armNoFFTWarning();
    this._emit("load");
  }

  // ═════════════════════════════════════════════════════════════╗
  //  Transport: invoke control path                             ║
  // ═════════════════════════════════════════════════════════════╝

  private _sendCommand(msg: AudioThreadMessage): CommandTicket {
    const transport = this._transport ?? getAudioBackendTransport();
    this._transport = transport;
    return transport.send(msg);
  }

  /**
   * Publish the full playback manifest to the backend planner. Unlike
   * `applyNativeQueueWindow` this carries stable identities rather than
   * pre-resolved URLs, so the backend can advance to any track in the list —
   * and re-resolve expired links — without a live JS runtime.
   */
  setNativeManifest(manifest: NativePlaybackManifest): CommandTicket | null {
    if (this._destroyed || this._terminallyCleared) return null;
    return this._sendCommand({ type: "setNativeManifest", manifest });
  }

  /** Drop the backend manifest, returning advancement to the JS-driven path. */
  clearNativeManifest(revision: number): void {
    if (this._destroyed || this._terminallyCleared) return;
    this._sendCommand({ type: "clearNativeManifest", revision });
  }

  /** Push resolver endpoints/credentials (login, logout, setting changes). */
  setNativeResolverConfig(config: NativeResolverConfig): void {
    if (this._destroyed || this._terminallyCleared) return;
    this._sendCommand({ type: "setNativeResolverConfig", config });
  }

  /**
   * Gate planner-driven advancement without dropping the manifest. Used for
   * modes whose next track only the server knows (personal FM, listen
   * together).
   */
  setNativePlannerEnabled(enabled: boolean): void {
    if (this._destroyed || this._terminallyCleared) return;
    this._sendCommand({ type: "setNativePlannerEnabled", enabled });
  }

  /**
   * Replace the backend playback queue with a prefill window: the current
   * track plus pre-resolved next tracks, carrying real frontend playlist
   * indices as `origOrder`. Arms the native-advance adoption path when the
   * window gives the backend a usable next step — either further entries, or
   * wrap-repeat when `windowed` is false (repeat-one / single-song list).
   */
  applyNativeQueueWindow(songs: SongData[], options: { windowed: boolean }): boolean {
    if (this._destroyed || this._terminallyCleared || songs.length === 0) return false;
    this._sendCommand({ type: "setPlaylist", songs, windowed: options.windowed });
    this._nativeAdvanceWindowApplied = true;
    // A usable next step exists when the window has further entries, or when
    // wrap-repeat applies (repeat-one / single-song list, windowed=false).
    return songs.length > 1 || !options.windowed;
  }

  /**
   * Permanently stop this controller and clear the backend queue.
   *
   * Unlike `stop()`, this also removes every queued track so a native backend
   * that outlives the WebView cannot resume or advance after the frontend queue
   * has been cleared. The controller is terminal after this call and must not
   * be reused for another load.
   */
  clearPlaybackQueue(): void {
    if (this._destroyed || this._terminallyCleared) return;

    this._terminallyCleared = true;
    this._pendingPlayCommand = false;
    this._clearNativeAdvanceFallback();
    this._nativeAdvancePending = false;
    this._nativeAdvanceWindowApplied = false;
    this._adoptNextBackendMusicId = false;
    this._nativeAutoMixSyncPending = false;
    this._backendTrackReady = false;
    this._loaded = false;

    // Let an in-flight load() unwind without emitting a late load event.
    this._resolvePendingLoad();
    this._resolvePendingSyncs(false);

    this._sendCommand({ type: "pauseAudio" });
    this._sendCommand({ type: "setPlaylist", songs: [], windowed: true });

    this._playbackState = "stopped";
    this._state = {
      musicId: "",
      position: 0,
      duration: 0,
      isPlaying: false,
      volume: this._volume,
      playlist: [],
      currentPlayIndex: 0,
    };
    this._musicInfo = null;
    this._setQuality(null);
    this._timeline.reset(0, 0);
    this._clearFFTState();
    this._clearLowFreq();
  }

  setAnalysisEnabled(enabled: boolean): void {
    if (this._destroyed || this._analysisEnabled === enabled) return;
    this._analysisEnabled = enabled;
    if (!enabled) {
      this._clearFFTState();
      this._clearLowFreq();
    }
    this._sendCommand({ type: "setAnalysis", enabled });
  }

  setFFTEnabled(enabled: boolean): void {
    if (this._destroyed || this._fftEventsEnabled === enabled) return;
    this._fftEventsEnabled = enabled;
    if (!enabled) {
      this._clearFFTState();
    } else if (this._loaded && this._playbackState === "playing") {
      this._armNoFFTWarning();
    }
    this._sendCommand({ type: "setFFT", enabled });
  }

  private _clearFFTState(): void {
    this._fftData = [];
    if (this._frequencyData.length !== 0) {
      this._frequencyData = new Uint8Array(0);
    }
    this._clearNoFFTWarning();
  }

  /** Back to rest. Not for seeks or track changes: AMLL keeps its smoothing. */
  private _clearLowFreq(): void {
    this._lowFreqVolume = 0;
    this._lowFreqBins = null;
    this._lowFreq.reset();
  }

  private _clearNoFFTWarning(): void {
    if (this._noFFTWarnTimer !== null) {
      clearTimeout(this._noFFTWarnTimer);
      this._noFFTWarnTimer = null;
    }
  }

  // ═════════════════════════════════════════════════════════════╗
  //  Event routing                                              ║
  // ═════════════════════════════════════════════════════════════╝

  private _handleEvent(evt: AudioThreadEvent, meta: EventMeta): void {
    if (this._destroyed || this._terminallyCleared) return;

    switch (evt.type) {
      case "hello": {
        if (this._bootId !== null && evt.data.bootId !== this._bootId) {
          logNative(
            "warn",
            `[NativeRustSound] native player was replaced (boot ${this._bootId} -> ${evt.data.bootId}); ` +
              `it holds no track`,
          );
        }
        this._bootId = evt.data.bootId;
        const snapshot = evt.data.snapshot;
        if (this._allowInitialBackendAttach) this._attachFromSnapshot(snapshot, meta);
        // A resync's snapshot folds in what a closed channel never delivered, such as a skip or
        // pause from the notification while Android had the page in the background: it is that
        // change's only announcement, and the `syncStatus` after it refuses to flip play state
        // or names a track this controller would refuse.
        else if (
          snapshot.hasTrack &&
          (this._isNewTimeline(meta.epoch) || this._isBackendTrackChange(snapshot.identity))
        ) {
          this._takeBackendTrack(
            {
              timelineEpoch: meta.epoch,
              musicId: snapshot.musicId,
              identity: snapshot.identity,
              currentPlayIndex: snapshot.playlistIndex,
              musicInfo: null,
              quality: snapshot.quality,
              position: snapshot.position,
              duration: snapshot.duration,
              isPlaying: snapshot.isPlaying,
            },
            meta,
          );
          if (snapshot.phase === "buffering") this._setBuffering(true);
        } else {
          this._reconcileFromHelloSnapshot(snapshot, meta);
        }
        break;
      }

      case "syncStatus": {
        const d = evt.data;
        const expectedBefore = this._expectedMusicId;
        const expectingNativeAutoMixAdoption =
          this._adoptNextBackendMusicId || this._nativeAutoMixSyncPending;
        const allowInitialTauriAttach = isTauri() && this._allowInitialBackendAttach;
        // Initial attach is only safe when the surviving backend is on the
        // track this controller was built for. Silently adopting an unrelated
        // backend track would pair the new store metadata with stale audio from
        // the previous WebView session.
        if (allowInitialTauriAttach && !this._acceptInitialAttach(d.musicId, d.identity)) {
          this._resolvePendingSyncs();
          return;
        }
        if (!this._acceptMusicId(d.musicId, expectingNativeAutoMixAdoption)) {
          if (this._allowInitialBackendAttach) {
            this._resolvePendingSyncs();
          }
          return;
        }
        const adoptedBackendTrack = !!d.musicId && d.musicId !== expectedBefore;
        // The backend's own answer to "is the clock you hold still the right
        // one". Identity and `musicId` say *which song*, which is a different
        // question and one they each get wrong on some path: `musicId` is
        // `local:<url>` and changes on a re-resolve of the same track, and
        // identity is absent whenever the backend was not told one.
        const timelineChanged = this._isNewTimeline(d.timelineEpoch);
        this._recordTimelineEpoch(d.timelineEpoch);
        const backendTrackChanged =
          timelineChanged || adoptedBackendTrack || this._isBackendTrackChange(d.identity);
        const acceptedPosition = backendTrackChanged
          ? this._beginTrackTimeline(d.position, d.duration)
          : this._acceptIncomingPosition(this._coerceIncomingPosition(d.position));
        this._state = {
          musicId: d.musicId,
          position: acceptedPosition,
          duration: d.duration,
          isPlaying: d.isPlaying,
          volume: d.volume,
          playlist: d.playlist,
          currentPlayIndex: d.currentPlayIndex,
        };
        this._musicInfo = d.musicInfo
          ? { ...d.musicInfo, position: acceptedPosition }
          : d.musicInfo;
        this._setQuality(d.quality);
        this._backendIdentity = d.identity ?? null;
        this._timeline.setDuration(d.duration);
        this._backendTrackReady = true;
        if (isTauri() && this._allowInitialBackendAttach && this._playbackState === "stopped") {
          this._playbackState = d.isPlaying ? "playing" : "paused";
          this._syncTimelineClock();
        }
        this._resolvePendingSyncs();
        // Outside the Tauri initial re-attach path above, do not update
        // `_playbackState` from syncStatus. State transitions belong to
        // `PlayStatus` events only. SyncStatus can be emitted while a follow-on
        // ResumeAudio is queued; applying it generally would revert optimistic
        // playback and cause duplicate play notifications.
        break;
      }

      case "trackChanged": {
        const d = evt.data;
        // A load this frontend asked for is answered by its own `loadAudio`.
        if (d.loadRequestId !== undefined && d.loadRequestId !== null) break;
        // shortcut: the WASM backend never starts a track by itself and does not
        // emit this; drop the `isTauri()` gate if it ever does.
        if (!isTauri()) break;
        this._takeBackendTrack(
          {
            ...d,
            position: d.musicInfo.position,
            duration: d.musicInfo.duration,
            isPlaying: d.isPlaying,
          },
          meta,
        );
        break;
      }

      case "loadAudio": {
        if (!this._matchesPendingLoadRequest(evt.data.loadRequestId)) break;
        // A backend-initiated load was already adopted from the `trackChanged`
        // ahead of it; this only refreshes what that snapshot carried.
        if (this._acceptMusicId(evt.data.musicId)) {
          this._recordTimelineEpoch(evt.data.timelineEpoch);
          this._musicInfo = evt.data.musicInfo;
          this._setQuality(evt.data.quality);
          this._backendIdentity = evt.data.identity ?? null;
          this._state.duration = evt.data.musicInfo.duration;
          this._timeline.setDuration(evt.data.musicInfo.duration);
          this._backendTrackReady = true;
          this._resolvePendingLoad();
        }
        break;
      }

      case "buffering": {
        // Same track only: a late packet for a track already replaced is noise.
        if (evt.data.musicId && this._expectedMusicId && evt.data.musicId !== this._expectedMusicId)
          break;
        this._setBuffering(evt.data.isBuffering);
        break;
      }

      case "loadingAudio":
        if (!this._matchesPendingLoadRequest(evt.data.loadRequestId)) break;
        // A new load replaces the decoder, and its stall with it.
        this._buffering = false;
        if (this._nativeAdvancePending) {
          // Backend confirmed the advance and is resolving the next source —
          // give the download room before falling back to the JS path.
          this._armNativeAdvanceFallback(NATIVE_ADVANCE_LOAD_TIMEOUT_MS);
        }
        break;

      case "playPosition": {
        if (!this._backendTrackReady) break;
        // Authoritative, but only about the timeline it names. One that is not
        // ours belongs to a track the load/status behind it will anchor us to.
        if (this._isForeignTimeline(evt.data.timelineEpoch)) break;
        this._acceptIncomingPosition(this._coerceIncomingPosition(evt.data.position));
        break;
      }

      case "playStatus": {
        if (!this._backendTrackReady) break;
        if (this._transportTicket && !this._transportTicket.acknowledgedBy(meta)) break;
        if (this._isFromRetiredTimeline(meta)) break;
        const wantPlaying = evt.data.isPlaying;
        this._pendingPlayCommand = false;
        this._state.isPlaying = wantPlaying;
        const isCurrentlyPlaying = this._playbackState === "playing";
        if (!this._loaded) {
          // An autoplay load reports playing before `load` fires; the load
          // handler sees `playing()` and starts the track exactly once. If the
          // backend instead reported paused (OS media pause during load), keep
          // that fact so the load handler does not override it with `play()`.
          this._backendPausedDuringLoad = !wantPlaying;
          this._playbackState = wantPlaying ? "playing" : "paused";
          this._syncTimelineClock();
          break;
        }
        if (wantPlaying === isCurrentlyPlaying) {
          this._syncTimelineClock();
          // Already in this state (likely from an optimistic flip) —
          // don't re-emit; consumers would see duplicate play/pause.
          break;
        }
        if (wantPlaying) {
          this._playbackState = "playing";
          this._syncTimelineClock();
          this._emit("play");
        } else {
          this._playbackState = "paused";
          this._syncTimelineClock();
          this._emit("pause");
        }
        break;
      }

      case "audioPlayFinished": {
        // The finish is stamped with the gap timeline that retired the track
        // (one past it), so only an epoch older than ours is someone else's.
        if (this._isFromRetiredTimeline(meta)) break;
        if (isTauri() && nativePersonalFmActive && this._isActiveController()) {
          this._nativeAdvancePending = true;
          this._adoptNextBackendMusicId = true;
          this._clearNativeAdvanceFallback();
          break;
        }
        this._pendingPlayCommand = false;
        if (evt.data.musicId === this._expectedMusicId) {
          if (
            isTauri() &&
            (this._nativePlannerActive || this._nativeAdvanceWindowApplied) &&
            this._isActiveController()
          ) {
            // The backend advances on its own — even while this JS runtime is
            // frozen in the background. With a manifest published the planner
            // can reach any track and re-resolve expired URLs; without one the
            // bounded queue window covers the next hop. Either way, suppress
            // the legacy 'end' → setPlaySongIndex teardown and adopt the
            // backend transition. The fallback timer re-emits 'end' if no
            // advance lands (exhausted, expired URL, load failure).
            this._beginNativeAdvanceAdoption();
            break;
          }
          this._playbackState = "ended";
          this._setLocalPosition(this._state.duration);
          this._emit("end");
        } else if (
          this._isActiveController() &&
          (this._nativeAdvancePending ||
            this._adoptNextBackendMusicId ||
            this._nativeAutoMixSyncPending)
        ) {
          this._adoptNextBackendMusicId = true;
          this._nativeAutoMixSyncPending = true;
          void this.requestStatusSync().then(() => {
            if (this._destroyed) return;
            this._playbackState = "ended";
            this._setLocalPosition(this._state.duration);
            this._emit("end");
          });
        }
        break;
      }

      case "volumeChanged": {
        this._state.volume = evt.data.volume;
        break;
      }

      case "nativePlannerStatusChanged": {
        const status = evt.data;
        this._nativePlannerStatus = status.status;
        const planner = status.status;
        // The planner can drive advancement only when it holds a live manifest,
        // is allowed to pick the next track, and has not given up on it.
        // `enabled` matters because server-driven modes (personal FM, listen
        // together) publish a manifest but gate advancement off — treating that
        // as "active" would suppress the JS-driven `end` transition and stall
        // every track change behind the adoption fallback timer.
        this._nativePlannerActive =
          planner.manifestRevision > 0 && planner.enabled !== false && !planner.exhausted;
        // Keep our revision counter ahead of the backend's. Without this a
        // WebView reload (module state resets, backend does not) would leave
        // every subsequent publish rejected as stale.
        plannerRevisionObserver?.(planner.manifestRevision, meta);
        break;
      }

      case "nativePlannerExhausted": {
        // Every candidate failed. Stop suppressing 'end' so the JS-driven path
        // takes over and the user sees a real stop rather than silence.
        this._nativePlannerActive = false;
        if (IS_DEV) {
          console.warn(
            `[NativeRustSound] planner exhausted after ${evt.data.attempted} attempts: ${evt.data.reason}`,
          );
        }
        break;
      }

      case "automixCrossfadeStarted":
        this._adoptNextBackendMusicId = true;
        break;

      case "automixError":
        this._adoptNextBackendMusicId = false;
        this._nativeAutoMixSyncPending = false;
        break;

      case "analysisFrame": {
        if (evt.data.fft) this._acceptFFT(evt.data.fft);
        if (evt.data.bins) this._lowFreqBins = evt.data.bins;
        break;
      }

      case "fftData": {
        this._acceptFFT(evt.data.data);
        break;
      }

      case "lowFrequencyVolume": {
        this._lowFreqVolume = evt.data.volume;
        break;
      }

      case "lowFreqBins": {
        this._lowFreqBins = evt.data.bins;
        break;
      }

      case "audioOutputChanged":
        break;

      case "outputLatency":
        setMeasuredOutputLatencyMs(evt.data.latencyMs);
        break;

      case "audioOutputError":
        console.warn("[NativeRustSound] audio output error:", evt.data.error);
        break;

      case "seekCommitted":
        this._handleSeekCommitted(evt.data.requestId, evt.data.position);
        break;

      case "seekFailed":
        this._handleSeekFailed(evt.data.requestId, evt.data.position, evt.data.error);
        break;

      case "playError":
      case "loadError": {
        if (evt.type === "playError" && this._isFromRetiredTimeline(meta)) break;
        const err = new Error(evt.data.error);
        if (evt.type === "loadError") {
          if (!this._matchesPendingLoadRequest(evt.data.loadRequestId)) break;
          this._pendingPlayCommand = false;
          if (this._nativeAdvancePending) {
            // The prefilled next source failed to load (e.g. expired URL) —
            // hand the transition back to the JS-driven path.
            this._abandonNativeAdvanceAdoption();
            break;
          }
          if (this._pendingLoad) {
            this._rejectPendingLoad(err);
          } else {
            this._emit("loaderror", err);
          }
        } else {
          this._pendingPlayCommand = false;
          const wasPlaying = this._playbackState === "playing";
          this._playbackState = "paused";
          this._state.isPlaying = false;
          if (wasPlaying) {
            this._emit("pause");
          }
          this._emit("playerror", err);
        }
        break;
      }

      // Both describe a change `trackChanged` has already delivered whole.
      case "nativePlannerAdvanced":
      case "automixCrossfadeComplete":
      case "playListChanged":
      case "loadProgress":
      case "automixStatus":
      case "automixAnalysisReady":
      // The OS media session is driven from Rust off this event; nothing for
      // this controller to do with it.
      case "nowPlayingChanged":
        break;
    }
  }

  private _acceptFFT(data: number[]): void {
    this._fftData = data;
    this._fftReceived = true;
    this._clearNoFFTWarning();
    if (IS_DEV) {
      const now = Date.now();
      if (now - this._lastFFTLogAt > FFT_LOG_INTERVAL_MS) {
        this._lastFFTLogAt = now;
        const first = this._fftData[0];
        console.debug(
          `[FFT recv] len=${this._fftData.length} first=${first !== undefined ? first.toFixed(4) : "?"}`,
        );
      }
    }
  }

  private _coerceIncomingPosition(position: number): number {
    if (!Number.isFinite(position) || position <= 0) return 0;
    const duration = this.duration();
    return duration > 0 ? Math.min(position, duration) : position;
  }

  private _normalizeSeekPosition(position: number): number {
    if (!Number.isFinite(position) || position <= 0) return 0;
    const duration = this.duration();
    return duration > 0 ? Math.min(position, duration) : position;
  }

  private _newSeekRequestId(): number {
    this._nextSeekRequestId = (this._nextSeekRequestId + 1) % SEEK_REQUEST_ID_MODULO;
    return Date.now() * SEEK_REQUEST_ID_MODULO + this._nextSeekRequestId;
  }

  private _newLoadRequestId(): number {
    this._nextLoadRequestId = (this._nextLoadRequestId + 1) % SEEK_REQUEST_ID_MODULO;
    return Date.now() * SEEK_REQUEST_ID_MODULO + this._nextLoadRequestId;
  }

  private _matchesPendingLoadRequest(requestId: number | null | undefined): boolean {
    const pendingRequestId = this._pendingLoad?.requestId;
    if (this._pendingLoad) {
      return pendingRequestId === undefined
        ? requestId === undefined || requestId === null
        : requestId === pendingRequestId;
    }
    return requestId === undefined || requestId === null;
  }

  isBuffering(): boolean {
    return this._buffering;
  }

  private _setBuffering(value: boolean): void {
    if (this._buffering === value) return;
    this._buffering = value;
    this._syncTimelineClock();
    this._emit(value ? "waiting" : "resumed");
  }

  private _syncTimelineClock(): void {
    this._timeline.setDuration(this.duration());
    this._timeline.setPlaybackState(
      this._playbackState === "playing" && !this._buffering,
      this._pendingPlayCommand,
    );
  }

  private _applyTimelinePosition(position: number): number {
    const nextPosition = this._normalizeSeekPosition(position);
    this._state.position = nextPosition;
    if (this._musicInfo) {
      this._musicInfo = { ...this._musicInfo, position: nextPosition };
    }
    return nextPosition;
  }

  private _setLocalPosition(position: number, guardSeek = false, requestId?: number): number {
    this._syncTimelineClock();
    const nextPosition = this._timeline.setLocalPosition(position, {
      guardSeek,
      requestId,
      atomicSeek: requestId !== undefined && isTauri(),
    });
    return this._applyTimelinePosition(nextPosition);
  }

  private _acceptIncomingPosition(position: number): number {
    this._syncTimelineClock();
    return this._applyTimelinePosition(this._timeline.acceptIncomingPosition(position));
  }

  /**
   * Hard-anchor the local clock on a track the backend has just loaded.
   *
   * The backend owns the timeline; this side extrapolates between its anchors.
   * A track boundary invalidates every reconciliation guard the timeline holds
   * (see `AudioTimelineSync.beginTrack`), so the reported position is taken
   * verbatim instead of being weighed against the position the *previous* track
   * had reached.
   */
  private _beginTrackTimeline(position: number, duration: number): number {
    const nextDuration = duration > 0 ? duration : this.duration();
    if (nextDuration > 0) this._state.duration = nextDuration;
    this._syncTimelineClock();
    // A zero is the absence of an answer rather than one — a republished-empty
    // `musicInfo` must not blank the total the timeline already holds, or the UI
    // shows 0:00 while the position keeps ticking.
    const anchored =
      nextDuration > 0
        ? this._timeline.beginTrack(position, nextDuration)
        : this._timeline.beginTrack(position);
    return this._applyTimelinePosition(anchored);
  }

  /**
   * Whether `identity` names a track other than the one this controller is
   * anchored to.
   *
   * This is the authoritative signal for a backend-initiated track change and
   * needs nothing armed in advance, which is the point: the backend arms the
   * frontend's adoption flags *after* it has already published the new track's
   * load and status. A `null` on either side is not an answer — the id-based
   * comparison covers those.
   */
  private _isBackendTrackChange(identity: TrackIdentity | null | undefined): boolean {
    if (!identity || !this._backendIdentity) return false;
    return !sameTrackIdentity(identity, this._backendIdentity);
  }

  /**
   * Whether `epoch` retires the timeline this controller is anchored to.
   *
   * Pure — recording is [`_recordTimelineEpoch`], and the two are separate
   * because an event may still be rejected after this is asked (a controller
   * that is no longer driving playback, a load that is not ours). Adopting the
   * epoch of an event we then ignore would make us accept that track's position
   * packets while still holding the previous track's clock.
   *
   * A first observation is not a change: a controller that has just attached
   * has no timeline of its own to retire.
   */
  private _isNewTimeline(epoch: number | undefined): boolean {
    if (typeof epoch !== "number" || !Number.isFinite(epoch)) return false;
    return this._backendTimelineEpoch !== null && this._backendTimelineEpoch !== epoch;
  }

  private _recordTimelineEpoch(epoch: number | undefined): void {
    if (typeof epoch !== "number" || !Number.isFinite(epoch)) return;
    this._backendTimelineEpoch = epoch;
  }

  /**
   * Whether a stamped position packet describes a timeline we have not adopted.
   *
   * Dropping is the only correct answer: the packet is authoritative about a
   * track this controller knows nothing about yet, and the `loadAudio` /
   * `syncStatus` carrying the same epoch — which does describe it — is already
   * behind it in the stream.
   */
  /**
   * Whether an event was emitted on a timeline older than the one this
   * controller holds — i.e. about a track it has already moved past. Reads the
   * bus stamp, so it covers events that carry no epoch of their own.
   */
  private _isFromRetiredTimeline(meta: EventMeta): boolean {
    return this._backendTimelineEpoch !== null && meta.epoch < this._backendTimelineEpoch;
  }

  private _isForeignTimeline(epoch: number | undefined): boolean {
    return this._isNewTimeline(epoch);
  }

  private _handleSeekCommitted(requestId: number | null | undefined, position: number): void {
    this._syncTimelineClock();
    const nextPosition = this._timeline.commitSeek(requestId, position);
    if (nextPosition === null) return;
    this._applyTimelinePosition(nextPosition);
  }

  private _handleSeekFailed(
    requestId: number | null | undefined,
    position: number,
    error: string,
  ): void {
    this._syncTimelineClock();
    if (!this._timeline.rejectSeek(requestId)) return;
    if (IS_DEV) {
      console.warn("[NativeRustSound] native seek failed", { requestId, position, error });
    }
    void this.requestStatusSync(500);
  }

  private _issueSeek(position: number): void {
    const requestId = isTauri() ? this._newSeekRequestId() : undefined;
    const msg: AudioThreadMessage =
      requestId !== undefined
        ? { type: "seekAudio", position, requestId, expectedMusicId: this._expectedMusicId }
        : { type: "seekAudio", position, expectedMusicId: this._expectedMusicId };
    this._sendCommand(msg);
    this._setLocalPosition(position, true, requestId);
  }

  private _isActiveController(): boolean {
    return activeSound.value === this;
  }

  isDestroyed(): boolean {
    return this._destroyed;
  }

  /**
   * Decide whether a `syncStatus` describes the track this controller should
   * attach to at startup.
   *
   * With an `attachIdentity` the match is on stable identity and the backend's
   * `musicId` is adopted wholesale — that is the only comparison that survives
   * a WebView reload, because the frontend re-resolves a different CDN URL
   * every session. Without one, fall back to the exact-source check.
   */
  private _acceptInitialAttach(musicId: string, identity?: TrackIdentity | null): boolean {
    if (this._attachIdentity) {
      if (!sameTrackIdentity(identity, this._attachIdentity)) return false;
      this._adoptMusicId(musicId);
      return true;
    }
    return musicId === this._expectedMusicId;
  }

  /** Whether the backend has confirmed it holds this controller's track. */
  private _hasAttachableBackendTrack(): boolean {
    return !!this._state.musicId && this._state.duration > 0;
  }

  /**
   * Second chance for the initial attach when the status round trip is late.
   *
   * `syncStatus` rides the player's message loop, and a backend-driven track
   * transition holds that loop for the whole source download — seconds on a
   * mobile network — while a WebView that was just recreated is slow to run
   * the reply as well. Treating the timeout as "not on this track" sent a
   * `setPlaylist` that restarted the track the backend was audibly playing,
   * from whatever position the store happened to hold. A resubscribe never
   * enters the loop: its `hello` reaches `_attachFromSnapshot` in stream order.
   */
  private async _resyncForAttach(): Promise<void> {
    if (!isTauri()) return;
    try {
      await this._transport?.resync?.();
    } catch (err) {
      logNative("warn", `[NativeRustSound] resync for attach failed: ${String(err)}`);
    }
  }

  private _attachFromSnapshot(snapshot: NativeSessionSnapshot, meta: EventMeta): void {
    // A sync that landed meanwhile carries the fuller answer; keep it.
    if (this._hasAttachableBackendTrack()) return;
    if (!snapshot.hasTrack || !(snapshot.duration > 0)) return;
    if (!this._acceptInitialAttach(snapshot.musicId, snapshot.identity)) return;

    this._recordTimelineEpoch(meta.epoch);
    this._state.musicId = snapshot.musicId;
    this._state.duration = snapshot.duration;
    this._state.isPlaying = snapshot.isPlaying;
    this._state.volume = snapshot.volume;
    this._state.currentPlayIndex = snapshot.playlistIndex;
    this._backendIdentity = snapshot.identity ?? null;
    this._setQuality(snapshot.quality ?? null);
    this._backendTrackReady = true;
    if (this._playbackState === "stopped") {
      this._playbackState = snapshot.isPlaying ? "playing" : "paused";
    }
    this._beginTrackTimeline(snapshot.position, snapshot.duration);
  }

  private _acceptMusicId(musicId: string, allowBackendAdoption = false): boolean {
    if (!musicId || musicId === this._expectedMusicId) return true;
    if (!this._adoptNextBackendMusicId && !allowBackendAdoption) return false;

    this._adoptMusicId(musicId);
    return true;
  }

  private _adoptMusicId(musicId: string): void {
    if (!musicId) return;
    this._expectedMusicId = musicId;
    this._adoptNextBackendMusicId = false;
    if (musicId.startsWith("local:")) {
      this._path = musicId.slice("local:".length);
    }
  }

  // ── Native queue-window advance adoption ──────────────────────

  /**
   * Whether the backend planner currently owns advancement. Mirrors
   * `NativePlannerStatus.active` and is the wider replacement for
   * `_nativeAdvanceWindowApplied`: the planner covers the whole list, so it
   * stays true across every hop instead of needing a re-arm per window.
   */
  isNativePlannerActive(): boolean {
    return this._nativePlannerActive;
  }

  /** Last planner status the backend reported, or null before the first event. */
  getNativePlannerStatus(): NativePlannerStatus | null {
    return this._nativePlannerStatus;
  }

  private _beginNativeAdvanceAdoption(): void {
    this._nativeAdvancePending = true;
    this._adoptNextBackendMusicId = true;
    this._armNativeAdvanceFallback(NATIVE_ADVANCE_START_TIMEOUT_MS);
  }

  private _takeBackendTrack(change: BackendTrackStart, meta: EventMeta): void {
    // The drops leave the store on the previous track while the backend plays the new one, so
    // each says why: a skip that was never adopted is otherwise invisible.
    const dropped = (why: string) =>
      logNative(
        "info",
        `[NativeRustSound] trackChanged not adopted (${why}): epoch ${change.timelineEpoch}, ` +
          `identity ${trackIdentityKey(change.identity) ?? "none"}, ` +
          `index ${change.currentPlayIndex}, held epoch ${this._backendTimelineEpoch}`,
      );
    if (!this._isActiveController()) return dropped("not the active controller");
    // Mid-load this controller answers only to the load it asked for — unless the
    // backend track change was emitted *after* our own load command was taken up
    // (e.g. an OS media skip cancelled our in-flight download), in which case it
    // supersedes our load.
    if (this._pendingLoad) {
      if (this._loadTicket && this._loadTicket.acknowledgedBy(meta)) {
        this._adoptedBackendTrackDuringLoad = true;
        this._resolvePendingLoad();
      } else {
        return dropped("own load pending");
      }
    } else if (!this._loaded && !this._allowInitialBackendAttach) {
      // LoadAudio already resolved and `load()` is awaiting its post-load
      // `requestStatusSync`: mark superseded so `load()` exits silently instead
      // of emitting a stale `"load"` that would trigger `discardIfStale()`.
      this._adoptedBackendTrackDuringLoad = true;
    }
    // Once per timeline, whatever repeats the same change afterwards.
    if (this._backendTimelineEpoch === change.timelineEpoch) {
      return dropped("epoch already adopted");
    }
    this._adoptBackendTrack(change, meta);
  }

  /**
   * Reconcile same-track (or emptied) playback state from a resync `hello`.
   *
   * When the event channel was closed while the page was backgrounded, a
   * MediaSession pause/play or player restart never delivered `PlayStatus` —
   * and `syncStatus` deliberately never mutates `_playbackState`. Folding the
   * snapshot in here (respecting any unacknowledged local transport ticket)
   * keeps the UI from staying stuck in "playing" after a background pause.
   */
  private _reconcileFromHelloSnapshot(snapshot: NativeSessionSnapshot, meta: EventMeta): void {
    if (!this._isActiveController() || this._pendingLoad) return;
    if (this._isFromRetiredTimeline(meta)) return;

    const transportAcked = !this._transportTicket || this._transportTicket.acknowledgedBy(meta);
    if (!snapshot.hasTrack) {
      this._setBuffering(false);
      if (transportAcked) {
        this._transportTicket = null;
        this._pendingPlayCommand = false;
        const wasPlaying = this._playbackState === "playing";
        this._state.isPlaying = false;
        if (wasPlaying) {
          this._playbackState = "paused";
          this._syncTimelineClock();
          if (this._loaded) this._emit("pause");
        }
      }
      return;
    }

    if (snapshot.quality) this._setQuality(snapshot.quality);
    if (snapshot.duration > 0) {
      this._state.duration = snapshot.duration;
      this._timeline.setDuration(snapshot.duration);
    }
    if (this._backendTrackReady) {
      this._acceptIncomingPosition(this._coerceIncomingPosition(snapshot.position));
    }
    this._setBuffering(snapshot.phase === "buffering");

    if (!transportAcked) return;
    this._transportTicket = null;
    this._pendingPlayCommand = false;
    this._state.isPlaying = snapshot.isPlaying;
    const isCurrentlyPlaying = this._playbackState === "playing";
    if (!this._loaded) {
      this._backendPausedDuringLoad = !snapshot.isPlaying;
      this._playbackState = snapshot.isPlaying ? "playing" : "paused";
      this._syncTimelineClock();
      return;
    }
    if (snapshot.isPlaying === isCurrentlyPlaying) {
      this._syncTimelineClock();
      return;
    }
    this._playbackState = snapshot.isPlaying ? "playing" : "paused";
    this._syncTimelineClock();
    this._emit(snapshot.isPlaying ? "play" : "pause");
  }

  /**
   * Move this controller onto a track the backend started by itself, then say
   * so once. Everything comes from the one snapshot, so no flag has to be armed
   * beforehand and nothing later in the stream can announce the change again.
   */
  private _adoptBackendTrack(change: BackendTrackStart, meta: EventMeta): void {
    this._nativeAdvancePending = false;
    this._nativeAutoMixSyncPending = false;
    this._clearNativeAdvanceFallback();
    this._setBuffering(false);
    this._adoptMusicId(change.musicId);
    // Repeat-one keeps the same musicId, which `_adoptMusicId` treats as nothing to do.
    this._adoptNextBackendMusicId = false;
    this._recordTimelineEpoch(change.timelineEpoch);
    this._musicInfo = change.musicInfo;
    this._setQuality(change.quality);
    this._backendIdentity = change.identity ?? null;
    this._state.musicId = this._expectedMusicId;
    this._state.currentPlayIndex = change.currentPlayIndex;
    this._backendTrackReady = true;
    // The backend holds a live loaded track now; keeping `_loaded = false`
    // would cause `case "playStatus"` to swallow every future OS play/pause.
    this._loaded = true;
    if (!this._transportTicket || this._transportTicket.acknowledgedBy(meta)) {
      this._transportTicket = null;
      this._pendingPlayCommand = false;
      this._state.isPlaying = change.isPlaying;
      this._playbackState = change.isPlaying ? "playing" : "paused";
    }
    // The backend's own anchor for the new track, taken verbatim.
    const position = this._beginTrackTimeline(change.position, change.duration);
    this._emit("trackchange", {
      timelineEpoch: change.timelineEpoch,
      identity: this._backendIdentity,
      musicId: this._state.musicId,
      playlistIndex: change.currentPlayIndex,
      position,
      duration: this.duration(),
      isPlaying: this.playing(),
    });
  }

  private _abandonNativeAdvanceAdoption(): void {
    if (!this._nativeAdvancePending) return;
    this._nativeAdvancePending = false;
    this._adoptNextBackendMusicId = false;
    this._clearNativeAdvanceFallback();
    this._playbackState = "ended";
    this._setLocalPosition(this._state.duration);
    this._emit("end");
  }

  private _armNativeAdvanceFallback(timeoutMs: number): void {
    this._clearNativeAdvanceFallback();
    if (isTauri() && nativePersonalFmActive) return;
    this._nativeAdvanceFallbackTimer = setTimeout(() => {
      this._nativeAdvanceFallbackTimer = null;
      this._abandonNativeAdvanceAdoption();
    }, timeoutMs);
  }

  private _clearNativeAdvanceFallback(): void {
    if (this._nativeAdvanceFallbackTimer !== null) {
      clearTimeout(this._nativeAdvanceFallbackTimer);
      this._nativeAdvanceFallbackTimer = null;
    }
  }

  private _resolvePendingLoad(): void {
    if (!this._pendingLoad) return;
    clearTimeout(this._pendingLoad.timeout);
    this._pendingLoad.resolve();
    this._pendingLoad = null;
  }

  private _rejectPendingLoad(err: Error): void {
    if (!this._pendingLoad) return;
    clearTimeout(this._pendingLoad.timeout);
    this._pendingLoad.reject(err);
    this._pendingLoad = null;
  }

  private _clearPendingLoad(): void {
    if (!this._pendingLoad) return;
    clearTimeout(this._pendingLoad.timeout);
    this._pendingLoad = null;
  }

  private _resolvePendingSyncs(answered = true): void {
    if (this._pendingSyncs.length === 0) return;
    const pending = this._pendingSyncs.splice(0);
    for (const sync of pending) {
      clearTimeout(sync.timeout);
      sync.resolve(answered);
    }
  }

  private _armNoFFTWarning(): void {
    if (!IS_DEV) return;
    if (this._analysisEnabled === false || this._fftEventsEnabled === false) return;
    // Web/WASM does not use the native Channel/CPAL FFT event stream. It may
    // add analysis later through a WASM decoder/PCM path, but absence of
    // `fftData` there is not a transport/backend failure.
    if (!isTauri()) return;
    this._clearNoFFTWarning();
    this._noFFTWarnTimer = setTimeout(() => {
      this._noFFTWarnTimer = null;
      if (!this._fftReceived && this._playbackState === "playing") {
        console.warn(
          `[NativeRustSound] No fftData event received within ${NO_FFT_WARN_MS}ms of load. ` +
            `Check Rust logs for "FFT broadcast: ... empty ticks" or the event Channel state.`,
        );
      }
    }, NO_FFT_WARN_MS);
  }

  // ═════════════════════════════════════════════════════════════╗
  //  ISound interface                                           ║
  // ═════════════════════════════════════════════════════════════╝

  playing(): boolean {
    return this._playbackState === "playing" || this._pendingPlayCommand;
  }

  play(): this {
    if (this._destroyed || this._terminallyCleared) return this;
    if (this._playbackState === "playing" || this._pendingPlayCommand) return this;
    this._pendingPlayCommand = true;
    this._transportTicket = this._sendCommand({ type: "resumeAudio" });
    if (this._optimisticPlayback) {
      this._playbackState = "playing";
      this._state.isPlaying = true;
      this._syncTimelineClock();
      // Defer via microtask so `sound.play(); sound.once("play", ...)` —
      // the pattern PlayerFunctions.fadePlayOrPause uses — has time to
      // register the listener before the event fires. Without this the
      // fade-in callback never runs and volume stays at 0.
      this._emitDeferred("play");
    }
    return this;
  }

  pause(): this {
    if (this._destroyed || this._terminallyCleared) return this;
    this._pendingPlayCommand = false;
    this._transportTicket = this._sendCommand({ type: "pauseAudio" });
    if (this._optimisticPlayback && this._playbackState !== "paused") {
      this._playbackState = "paused";
      this._state.isPlaying = false;
      this._syncTimelineClock();
      this._emitDeferred("pause");
    }
    return this;
  }

  stop(): this {
    if (this._destroyed || this._terminallyCleared) return this;
    this._pendingPlayCommand = false;
    this._transportTicket = this._sendCommand({ type: "pauseAudio" });
    this._issueSeek(0);
    this._state.isPlaying = false;
    if (this._optimisticPlayback && this._playbackState !== "stopped") {
      this._playbackState = "stopped";
      this._syncTimelineClock();
      this._emitDeferred("pause");
    }
    return this;
  }

  seekTo(pos: number): this {
    if (!this._destroyed && !this._terminallyCleared) {
      const position = this._normalizeSeekPosition(pos);
      this._issueSeek(position);
      // Queued behind the seek, so it reports the state the seek produced.
      if (isTauri()) {
        window.setTimeout(() => {
          void this.requestStatusSync(300);
        }, 0);
      }
    }
    return this;
  }

  get position(): number {
    this._syncTimelineClock();
    const position = this._timeline.readPosition();
    this._state.position = position;
    return position;
  }

  duration(): number {
    // `??` would let a *zero* duration win, and zero is the absence of an
    // answer rather than one: `musicInfo` arrives empty whenever the backend
    // republishes between tracks, and a 0 there shadowed a perfectly good
    // `_state.duration` — the UI then showed 0:00 total while the position
    // kept ticking, because the timeline extrapolates independently.
    const reported = this._musicInfo?.duration;
    return typeof reported === "number" && reported > 0 ? reported : this._state.duration;
  }

  setVolume(vol: number): this {
    this._volume = Math.max(0, Math.min(1, vol));
    if (!this._muted && !this._destroyed) {
      this._sendCommand({ type: "setVolume", volume: this._volume });
    }
    return this;
  }

  get volume(): number {
    return this._volume;
  }

  fade(_from: number, to: number, _duration: number): this {
    // The native backend doesn't expose a sample-accurate ramp yet — set
    // the target volume immediately. Emit "fade" via microtask so the
    // `sound.fade(...); sound.once("fade", () => sound.pause())` pattern
    // (PlayerFunctions.fadePlayOrPause) has time to register the listener
    // before the event fires.
    this.setVolume(to);
    this._emitDeferred("fade");
    return this;
  }

  // ── Events ────────────────────────────────────────────────────

  /**
   * Schedule an emit for the next microtask. Used by `play`/`pause`/
   * `stop`/`fade` because their callers (e.g. fadePlayOrPause) register
   * `once()` listeners IMMEDIATELY AFTER calling the method:
   *   sound.play();
   *   sound.once("play", () => sound.fade(0, vol, 300));
   * If we emit synchronously inside `play()`, the once() handler hasn't
   * been registered yet and is silently dropped — leaving volume at 0
   * after a pause→play cycle. Microtask defers just enough.
   */
  private _emitDeferred<E extends SoundEventType>(event: E, ...args: SoundEventMap[E]): void {
    queueMicrotask(() => {
      if (this._destroyed) return;
      this._emit(event, ...args);
    });
  }

  // ── FFT / spectrum accessors ──────────────────────────────────

  getFrequencyData(): Uint8Array<ArrayBuffer> {
    const raw = this._fftData;
    if (raw.length === 0) {
      if (this._frequencyData.length !== 0) {
        this._frequencyData = new Uint8Array(0);
      }
      return this._frequencyData;
    }
    if (this._frequencyData.length !== raw.length) {
      this._frequencyData = new Uint8Array(raw.length);
    }
    let max = 0;
    for (const v of raw) if (v > max) max = v;
    if (max <= 0) {
      this._frequencyData.fill(0);
      return this._frequencyData;
    }
    for (let i = 0; i < raw.length; i++) {
      this._frequencyData[i] = Math.min(255, Math.round((raw[i] / max) * 255));
    }
    return this._frequencyData;
  }

  getFFTData(): number[] {
    return this._fftData;
  }

  getLowFrequencyVolume(): number {
    // Called once per rAF by the spectrum loop, which is the cadence AMLL's
    // gradient window and smoothing are defined on.
    return this._lowFreqBins ? this._lowFreq.analyze(this._lowFreqBins) : this._lowFreqVolume;
  }

  private _setQuality(quality: AudioQuality | null | undefined): void {
    const next = quality && (quality.sampleRate > 0 || quality.bitrate > 0) ? { ...quality } : null;
    const prev = this._quality.value;
    if (
      prev === next ||
      (prev &&
        next &&
        prev.bitrate === next.bitrate &&
        prev.sampleRate === next.sampleRate &&
        prev.channels === next.channels &&
        prev.codec === next.codec &&
        prev.bitsPerSample === next.bitsPerSample)
    ) {
      return;
    }
    this._quality.value = next;
  }

  getAudioQuality(): AudioQuality | null {
    const quality = this._quality.value;
    return quality ? { ...quality } : null;
  }

  getSourceUrl(): string {
    return this._path;
  }

  attachedToExistingBackend(): boolean {
    return this._attachedOnLoad;
  }

  wasPausedByBackendDuringLoad(): boolean {
    return this._backendPausedDuringLoad;
  }

  requestStatusSync(timeoutMs = 500): Promise<boolean> {
    if (this._destroyed || this._terminallyCleared) return Promise.resolve(false);

    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this._pendingSyncs = this._pendingSyncs.filter((sync) => sync.resolve !== resolve);
        resolve(false);
      }, timeoutMs);
      this._pendingSyncs.push({ resolve, timeout });
      this._sendCommand({ type: "syncStatus" });
    });
  }

  getGainNode(): GainNode | null {
    return this._transport?.getGainNode?.() ?? null;
  }

  async ensureAudioGraph(): Promise<boolean> {
    return (await this._transport?.ensureAudioGraph?.()) ?? false;
  }

  getEffectManager(): null {
    return null;
  }

  // ── Cleanup ───────────────────────────────────────────────────

  unload(): void {
    if (this._destroyed) return;
    const wasActiveController = this._isActiveController();
    this._destroyed = true;
    this._clearPendingLoad();
    for (const sync of this._pendingSyncs.splice(0)) {
      clearTimeout(sync.timeout);
      sync.resolve(false);
    }
    this._clearNativeAdvanceFallback();
    this._nativeAdvancePending = false;
    this._nativeAdvanceWindowApplied = false;
    this._nativePlannerActive = false;
    this._backendIdentity = null;
    this._backendTimelineEpoch = null;
    this._clearNoFFTWarning();
    if (this._unlistenTransport) {
      try {
        this._unlistenTransport();
      } catch {
        /* ignore */
      }
      this._unlistenTransport = null;
    }
    this._clearFFTState();
    this._clearListeners();
    this._state.playlist = [];
    this._musicInfo = null;
    this._setQuality(null);
    this._clearLowFreq();
    this._analysisEnabled = false;
    this._fftEventsEnabled = false;
    this._pendingPlayCommand = false;
    if (wasActiveController) {
      this._sendCommand({ type: "setFFT", enabled: false });
      this._sendCommand({ type: "setAnalysis", enabled: false });
      this._sendCommand(isTauri() ? { type: "pauseAudio" } : { type: "close" });
    }
  }
}
