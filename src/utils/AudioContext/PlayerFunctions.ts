/**
 * PlayerFunctions - Exported player functions with store integration
 *
 * Key improvements:
 * - Visibility-aware spectrum updates (pause in background)
 * - Reduced debug logging in production
 * - Improved error handling
 */

import { isScrobbleUploadAccepted, songScrobble, submitSongPlayState } from "@/api/song";
// Import stores directly to avoid circular dependency through barrel exports
// (musicData.ts imports from @/utils/AudioContext, which re-exports this file)
import useMusicDataStore from "@/store/musicData";
import { flushMusicPersist, isMusicPersistCheap } from "@/store/musicPersistedData";
import useSettingDataStore from "@/store/settingData";
import useUserDataStore from "@/store/userData";

const musicStore = () => useMusicDataStore();
const settingStore = () => useSettingDataStore();
const userStore = () => useUserDataStore();
import { tGlobal } from "@/locale";
import { applyGlobalCoverPalette } from "@/utils/color/coverPalette";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { BufferedSound } from "./sound/BufferedSound";
import { SoundManager, activeSound } from "./sound/SoundManager";
import { AudioContextManager } from "./AudioContextManager";
import { getAutoMixEngine } from "./AutoMix";
import { getAudioPreloader } from "./AudioPreloader";
import { getNativeQueueRegistryEntry, prefillNativeQueue } from "./native/NativeQueuePrefill";
import { findQueueIndex, rowMatches } from "./native/LastBackendSession";
import { publishNativeManifest, toTrackDisplay } from "./native/NativeManifestPublisher";
import type { TrackDisplay } from "@/utils/tauri/audio/protocol";
import { syncNativeResolverConfig } from "./native/NativeResolverConfigSync";
import { publishSessionControls } from "./native/NativeSessionControlsSync";
import { clearSpectrumFrame, setSpectrumFrame } from "./analysis/SpectrumFrame";
import { publishLowFreqVolume, resetLowFreqVolume } from "./analysis/lowFreqVolume";
import {
  isBackendSound,
  type BackendSound,
  type BackendTrackChange,
  type ISound,
} from "./sound/types";
import { NativeRustSound } from "./sound/NativeRustSound";
import {
  isAudioBackendRuntimeAvailable,
  isNativeAudioBackendAvailable,
} from "../tauri/audio/backendRuntime";
import { getAudioBackendTransport } from "../tauri/audio/transport";
import { armLyricSeekPresentationHold } from "../tauri/audio/uiDelay";
import type { TrackIdentity } from "../tauri/audio/protocol";
import { logNative } from "../tauri/core/nativeLog";
import { getTauri, isTauri } from "../tauri/core/runtime";
import { createNeteasePlaybackSessionId } from "../ncm/neteaseClient";

const IS_DEV = import.meta.env?.DEV ?? false;
/** How long a backend-initiated transition (native advance / AutoMix adoption)
 * shields the adopted song from being torn down and re-created by the debounced
 * `getPlaySongData` watcher. Covers the 500ms debounce plus async settling. */
const NATIVE_ADVANCE_HOLD_MS = 4000;

// Native-advance hold: identifies the song adopted from a backend-initiated
// transition so the Player watcher reuses the already-playing sound.
let nativeAdvanceHold: { songId: number; until: number } | null = null;

const beginNativeAdvanceHold = (songId: number | undefined | null): void => {
  if (!Number.isFinite(songId as number)) return;
  nativeAdvanceHold = { songId: Number(songId), until: Date.now() + NATIVE_ADVANCE_HOLD_MS };
};

/**
 * True when `songId` was just adopted from a backend-initiated transition:
 * the active native sound is already playing it, so URL resolution and
 * `createSound` must be skipped (lyrics/UI sync only).
 */
export const isNativeAdvanceHoldActiveFor = (songId: number | undefined | null): boolean => {
  if (!nativeAdvanceHold) return false;
  if (Date.now() > nativeAdvanceHold.until) {
    nativeAdvanceHold = null;
    return false;
  }
  return Number(songId) === nativeAdvanceHold.songId;
};

// 歌曲信息更新定时器
let timeupdateInterval: number | null = null;
let timeupdateGeneration = 0;
let playbackPresentationTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPlaybackPresentation: {
  sound: ISound;
  music: ReturnType<typeof musicStore>;
  currentTime: number;
  duration: number;
  generation: number;
} | null = null;
// 听歌打卡延时器
let scrobbleTimeout: ReturnType<typeof setTimeout> | null = null;
let pendingScrobbleKey: string | null = null;
let lastScrobbleKey: string | null = null;
let lastScrobbleAt = 0;
let playStateSessionKey: string | null = null;
let playStateSessionId: string | null = null;
// 频谱更新动画帧 ID
let spectrumAnimationId: number | null = null;
let spectrumTimerId: ReturnType<typeof setTimeout> | null = null;
let spectrumUpdateGeneration = 0;
// 页面可见性状态
let isPageVisible = true;
// Background monitor interval ID (setInterval fallback when RAF is paused)
let backgroundMonitorId: ReturnType<typeof setInterval> | null = null;
let lastBackendSyncRequestAt = 0;
let lastBackendStateAuditAt = 0;
let lastPlaybackPresentationAt = 0;

const PLAYBACK_PRESENTATION_INTERVAL_MS = 1000 / 30;
// A backend sound with its analysis stream off has no frames to show, and the backend schedules
// a native mix itself (the state machine only starts the prepare and sends a fallback
// force-start), so a coarse tick serves it as well as one per display frame.
const NATIVE_IDLE_TICK_MS = 500;
/**
 * A crash, a killed process, Windows shutdown/logoff (`WM_ENDSESSION`) and
 * macOS Cmd+Q/logout (`applicationWillTerminate`) give the page no usable exit
 * hook — tao runs `RunEvent::Exit` synchronously on the thread the page would
 * have to answer through, then ends the process — so the resume position is
 * only as fresh as this. Cheap since the queue moved to IndexedDB: a checkpoint
 * rewrites only the small `state` record.
 */
const PERIODIC_CHECKPOINT_MS = 5_000;
let lastPeriodicCheckpointAt = 0;
const SCROBBLE_DELAY_MS = 3000;
const SCROBBLE_DUPLICATE_GUARD_MS = 10000;

interface SoundLoadContext {
  songId?: number;
  loadAttempt?: number;
  /**
   * Attach to a track the backend is already playing instead of loading it,
   * matched on stable identity. Set by the boot path after
   * `adoptNativeBackendSession()` — see `NativeSessionAdopt.ts`.
   */
  attachIdentity?: TrackIdentity | null;
}

let soundLoadAttempt = 0;

/**
 * Display metadata for a song id, looked up from the store.
 *
 * Resolved here rather than threaded through `createSound`'s signature: the
 * store is the authoritative copy and every caller already has the id. Returns
 * `undefined` when the song is not in the current list, which is the correct
 * "nothing to say" signal for the backend.
 */
const displayForSongId = (songId?: number | null): TrackDisplay | undefined => {
  if (songId === null || songId === undefined) return undefined;
  const list = musicStore().persistData.playlists;
  const song = list.find((item: any) => Number(item?.id) === Number(songId));
  return song ? toTrackDisplay(song) : undefined;
};
const loadRetryCountBySongId = new Map<number, number>();
const MAX_LOAD_RETRIES = 4;
/** Songs that error a few times but never succeed leave entries behind —
 * keep the map bounded over long sessions by evicting the oldest entry. */
const MAX_LOAD_RETRY_ENTRIES = 64;

const clearLoadRetryCount = (songId: number): void => {
  loadRetryCountBySongId.delete(songId);
};

const takeLoadRetry = (songId: number): boolean => {
  const retryCount = loadRetryCountBySongId.get(songId) ?? 0;
  if (retryCount >= MAX_LOAD_RETRIES) {
    loadRetryCountBySongId.delete(songId);
    return false;
  }
  if (retryCount === 0 && loadRetryCountBySongId.size >= MAX_LOAD_RETRY_ENTRIES) {
    const oldest = loadRetryCountBySongId.keys().next().value;
    if (oldest !== undefined) loadRetryCountBySongId.delete(oldest);
  }
  loadRetryCountBySongId.set(songId, retryCount + 1);
  return true;
};

const getUsableDuration = (duration: number, fallback = 0): number => {
  if (Number.isFinite(duration) && duration > 0) return duration;
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
};

const normalizePlaybackPosition = (position: number, duration = 0, fallback = 0): number => {
  const nextPosition = Number.isFinite(position) ? Math.max(0, position) : Math.max(0, fallback);
  return duration > 0 ? Math.min(nextPosition, duration) : nextPosition;
};

const resetPlaySongTime = (music: ReturnType<typeof musicStore>): void => {
  music.resetPlaySongTime();
};

// Saves the store's own time rather than re-reading the sound: that path sets the
// display time without the UI delay, which would nudge the lyrics every 15 s.
// Skipped on the localStorage fallback, where every write re-serializes the whole queue.
const periodicCheckpoint = (sound: ISound, music: ReturnType<typeof musicStore>): void => {
  if (!sound.playing() || !isMusicPersistCheap()) return;
  const now = Date.now();
  if (now - lastPeriodicCheckpointAt < PERIODIC_CHECKPOINT_MS) return;
  lastPeriodicCheckpointAt = now;
  music.checkpointPlaySongTime(true);
};

const checkpointActivePosition = (sound: ISound, music: ReturnType<typeof musicStore>): void => {
  const duration = getUsableDuration(sound.duration(), music.getPlaySongTime.duration);
  const position = normalizePlaybackPosition(
    sound.position,
    duration,
    music.getPlaySongPlaybackCurrentTime(),
  );
  music.setPlaySongTime({ currentTime: position, duration, displayCurrentTime: position });
  music.checkpointPlaySongTime(true);
};

/**
 * Checkpoint the playing position and write the whole queue store out now,
 * resolving once it is committed. For the moments with no later chance: the
 * page going to the background, and the Tauri exit handshake.
 */
export const persistPlaybackNow = (): Promise<void> => {
  const sound = SoundManager.getCurrentSound();
  if (sound) checkpointActivePosition(sound, musicStore());
  return flushMusicPersist();
};

const getPlayStateSessionId = (key: string): string => {
  if (playStateSessionKey !== key || !playStateSessionId) {
    playStateSessionKey = key;
    playStateSessionId = createNeteasePlaybackSessionId();
  }
  return playStateSessionId;
};

const getRelayPlayMode = (mode: ReturnType<typeof musicStore>["persistData"]["playSongMode"]) => {
  if (mode === "random") return "shuffle";
  if (mode === "single") return "single_loop";
  return "list_loop";
};

const requestNativeBackendSync = (): void => {
  const sound = SoundManager.getCurrentSound();
  if (!isBackendSound(sound)) return;

  const now = Date.now();
  if (now - lastBackendSyncRequestAt < 250) return;
  lastBackendSyncRequestAt = now;
  getAudioBackendTransport().send({ type: "syncStatus" });
};

let foregroundResyncInFlight = false;

/**
 * Reconcile with the native backend when returning to the foreground. If the
 * event `Channel` was dropped by the backend while the WebView was suspended in
 * the background, `syncStatus` will time out unanswered; re-subscribing restores
 * the stream and fetches a fresh snapshot.
 */
const reconcileForegroundBackend = (): void => {
  const sound = SoundManager.getCurrentSound();
  if (!isTauri()) {
    if (isBackendSound(sound)) requestNativeBackendSync();
    return;
  }
  if (foregroundResyncInFlight) return;
  foregroundResyncInFlight = true;
  if (!isBackendSound(sound)) {
    // Even without a live sound controller (e.g. FM waiting, or before first load),
    // resubscribing reconciles PlaybackPhase, PersonalFM and output snapshots.
    void getAudioBackendTransport()
      .resync?.()
      .catch((err) => {
        logNative("warn", `[audioIpc] foreground resync failed: ${String(err)}`);
      })
      .finally(() => {
        foregroundResyncInFlight = false;
      });
    return;
  }
  void sound
    .requestStatusSync(600)
    .then(async (answered) => {
      if (answered || sound.isDestroyed() || SoundManager.getCurrentSound() !== sound) return;
      logNative(
        "warn",
        "[audioIpc] foreground syncStatus timed out; resubscribing backend event channel",
      );
      await getAudioBackendTransport().resync?.();
      if (!sound.isDestroyed() && SoundManager.getCurrentSound() === sound) {
        void sound.requestStatusSync(600);
      }
    })
    .catch((err) => {
      logNative("warn", `[audioIpc] foreground resync failed: ${String(err)}`);
    })
    .finally(() => {
      foregroundResyncInFlight = false;
    });
};

const getActiveNativeSound = (): BackendSound | null => {
  const currentSound = SoundManager.getCurrentSound();
  return isBackendSound(currentSound) ? currentSound : null;
};

const isDestroyedNativeSound = (sound: ISound | undefined | null): boolean => {
  return isBackendSound(sound) && sound.isDestroyed();
};

const resolveSeekTarget = (sound: ISound | undefined): ISound | undefined => {
  const currentSound = SoundManager.getCurrentSound() ?? undefined;
  if (currentSound && !isDestroyedNativeSound(currentSound)) return currentSound;

  if (sound && !isDestroyedNativeSound(sound)) return sound;
  return undefined;
};

/** Returns false for a backend sound whose analysis stream is off, i.e. one with no frames to show. */
const syncNativeAnalysisState = (
  sound: ISound | undefined | null,
  settings = settingStore(),
): boolean => {
  if (!isBackendSound(sound)) return true;
  // Both consumers (the spectrum and the background's flow speed) live in the big player. Every
  // frame of this stream is one IPC crossing (~60/s each kind), and on WebView2 each crossing
  // leaves memory behind that a GC does not fully return -- measured at ~100 MB per 8 minutes.
  const analysisEnabled =
    isPageVisible &&
    musicStore().showBigPlayer &&
    (settings.musicFrequency || settings.dynamicFlowSpeed);
  sound.setAnalysisEnabled(analysisEnabled);
  sound.setFFTEnabled(analysisEnabled && settings.musicFrequency);
  return analysisEnabled;
};

const disableActiveNativeAnalysis = (): void => {
  const sound = getActiveNativeSound();
  if (!sound) return;
  sound.setFFTEnabled(false);
  sound.setAnalysisEnabled(false);
};

// Once per track: the only record of whether Netease accepted a listen (`console` never reaches
// GMPlayer.log, and a rejection is not an HTTP error).
const logScrobble = (level: "info" | "warn", message: string, detail?: unknown): void => {
  const suffix = detail === undefined ? "" : `: ${JSON.stringify(detail)?.slice(0, 600)}`;
  logNative(level, `[scrobble] ${message}${suffix}`);
  if (IS_DEV) console[level === "warn" ? "warn" : "log"](`[scrobble] ${message}`, detail ?? "");
};

const scheduleScrobble = (reason: string): void => {
  // On Tauri the app reports every track the backend starts (`src-tauri/src/ncm/reports.rs`),
  // including the ones it advances to while this page is frozen; reporting here too would count
  // them twice. What is left is the web build, which is always the deployed API.
  if (isNativeAudioBackendAvailable()) return;
  const music = musicStore();
  const user = userStore();
  const songId = Number(music.getPlaySongData?.id);
  const sourceId = Number(music.getPlaySongData?.sourceId || 0);

  // Deliberately positive-only, unlike the identity checks: this reports a play
  // to the *Netease account*, and a local file has no id there.
  if (!user.userLogin || !Number.isFinite(songId) || songId <= 0) return;

  const scrobbleKey = `${music.persistData.playSongIndex}:${songId}:${sourceId}`;
  const now = Date.now();
  if (pendingScrobbleKey === scrobbleKey) return;
  if (lastScrobbleKey === scrobbleKey && now - lastScrobbleAt < SCROBBLE_DUPLICATE_GUARD_MS) {
    return;
  }

  if (scrobbleTimeout) clearTimeout(scrobbleTimeout);
  pendingScrobbleKey = scrobbleKey;
  scrobbleTimeout = setTimeout(() => {
    pendingScrobbleKey = null;
    // 仅当当前曲目仍是计划打卡的曲目时才上报
    const liveData = music.getPlaySongData;
    if (Number(liveData?.id) !== songId) return;
    // 歌曲(总)时长由后端歌曲数据提供，作为播放时长 time 与总时长 total 上报
    const totalSec = Math.round(Number(music.getPlaySongTime?.duration) || 0);
    const progressSec = Math.max(0, Math.round(music.getPlaySongPlaybackCurrentTime()));
    const sessionId = getPlayStateSessionId(scrobbleKey);
    // Both reports go as the PC client, like every request to the deployed API
    // (`neteaseRemoteIdentity`, added in `ncm/request`).

    submitSongPlayState(songId, {
      sessionId,
      progress: progressSec,
      playMode: getRelayPlayMode(music.persistData.playSongMode),
      type: "song",
    })
      .then((res) => {
        if (res?.code !== 200) logScrobble("warn", `play state for ${songId} rejected`, res);
      })
      .catch((err) => logScrobble("warn", `play state for ${songId} failed`, String(err)));

    // scrobble_v1 requires a positive playback time.
    if (totalSec <= 0) {
      logScrobble("warn", `${songId} skipped (${reason}): duration unknown`);
      return;
    }
    songScrobble(songId, sourceId, totalSec, {
      name: liveData?.name,
      artist: liveData?.artist
        ?.map((artist: { name?: string }) => artist.name)
        .filter(Boolean)
        .join("/"),
      level: settingStore().songLevel,
    })
      .then((res) => {
        if (!isScrobbleUploadAccepted(res)) {
          logScrobble("warn", `${songId} rejected (${reason})`, res);
          return;
        }
        lastScrobbleKey = scrobbleKey;
        lastScrobbleAt = Date.now();
        logScrobble("info", `${songId} NCBL PLV/PLD uploaded (${reason}, ${totalSec}s)`);
      })
      .catch((err) => logScrobble("warn", `${songId} failed (${reason})`, String(err)));
  }, SCROBBLE_DELAY_MS);
};

/**
 * Adopt a backend-initiated track change into the store. Subscribed to the
 * sound's `trackchange`, which fires once per change with the whole snapshot.
 */
const applyNativeAutoMixCompletion = (sound: BackendSound, playback: BackendTrackChange): void => {
  const music = musicStore();
  if (SoundManager.getCurrentSound() !== sound) return;
  const currentIndex = playback.playlistIndex;

  const playlists = music.persistData.playlists;
  if (!Number.isInteger(currentIndex) || currentIndex < 0) {
    return;
  }

  // The AutoMix target explains a backend change only during that handoff: consulted always, it
  // turned a manual skip from the notification into "the AutoMix target" (logged: reported 7,
  // resolved 2). Identity below rescued Netease tracks, not local ones.
  const autoMixIndex = getAutoMixEngine().resolveHandoffTargetIndex(currentIndex);
  let resolvedIndex = autoMixIndex >= 0 ? autoMixIndex : currentIndex;

  // Reconcile against the backend-reported track *identity* first.
  //
  // When the native planner drives the advance it resolves the source URL in
  // Rust, so `playback.musicId` (`local:<url>`) can never be found in the JS
  // prefill registry below — which left the backend's index as the only,
  // unverified key. Any drift between the manifest revision the backend is
  // advancing on and the current store playlist (edits, random reshuffle)
  // then surfaces as "displayed song is not the playing song", and it
  // accumulates over a long session. Identity always wins over index.
  const backendIdentity = playback.identity ?? null;
  if (backendIdentity) {
    if (!rowMatches(playlists[resolvedIndex], backendIdentity)) {
      const indexByIdentity = findQueueIndex(playlists, backendIdentity);
      const identityLabel =
        backendIdentity.provider === "netease"
          ? `netease:${backendIdentity.id}`
          : `local:${backendIdentity.path}`;
      if (indexByIdentity < 0 && !music.persistData.personalFmMode) {
        // The backend moved to a song the queue no longer has: it was deleted while AutoMix was
        // handing over to it. Adopting the reported index would label its successor as playing.
        // Load that successor instead, without the native-advance hold, so the audio follows the
        // queue; Player's watcher cancels the handoff on the way.
        const successor = currentIndex % playlists.length;
        logNative(
          "warn",
          `[nativeAdvance] backend moved to ${identityLabel}, which is no longer queued; ` +
            `loading index ${successor} (song ${playlists[successor]?.id}) instead`,
        );
        music.commitPlaySongIndex(successor);
        music.resetSongLyricState();
        return;
      }
      if (indexByIdentity >= 0) {
        // Rare, and exactly the symptom being hunted: the store and the backend
        // named different tracks. Worth a line in the log of a release build.
        logNative(
          "warn",
          `[nativeAdvance] index ${resolvedIndex} disagreed with backend identity ${identityLabel}; ` +
            `corrected to ${indexByIdentity} (store index ${music.persistData.playSongIndex}, ` +
            `reported index ${currentIndex}, mode ${music.persistData.playSongMode})`,
        );
        resolvedIndex = indexByIdentity;
      }
    }
  }

  // Cross-check the backend-reported track identity against the prefill
  // registry: if the playlist was edited while the backend advanced, the
  // index may point at a different song — identity wins over index.
  const registryEntry = getNativeQueueRegistryEntry(playback.musicId);
  if (registryEntry && playlists[resolvedIndex]?.id !== registryEntry.songId) {
    const indexBySongId = playlists.findIndex((song) => song.id === registryEntry.songId);
    if (indexBySongId >= 0) resolvedIndex = indexBySongId;
  }

  if (resolvedIndex < 0 || resolvedIndex >= playlists.length) {
    return;
  }

  // Shield the adopted song from the debounced watcher's teardown/recreate.
  const adoptedSongId = playlists[resolvedIndex]?.id;
  beginNativeAdvanceHold(adoptedSongId);
  // Move the manager's song binding *before* `commitPlaySongIndex`: Player's
  // song watcher is `flush: "sync"`, and any pause/resume landing inside it
  // must already see this sound as bound to the adopted track.
  SoundManager.setCurrentSongId(adoptedSongId, sound);
  logNative(
    "info",
    `[nativeAdvance] adopting index ${resolvedIndex} (song ${adoptedSongId}), ` +
      `store was at ${music.persistData.playSongIndex}, reported ${currentIndex}, ` +
      `identity ${
        backendIdentity
          ? backendIdentity.provider === "netease"
            ? `netease:${backendIdentity.id}`
            : `local:${backendIdentity.path}`
          : "none"
      }`,
  );

  const changed = music.persistData.playSongIndex !== resolvedIndex;
  const position = playback.position;
  const duration = playback.duration;
  const hasPlaybackPosition =
    typeof position === "number" && position >= 0 && typeof duration === "number" && duration > 0;
  if (changed) {
    music.commitPlaySongIndex(
      resolvedIndex,
      hasPlaybackPosition ? { currentTime: position, duration } : undefined,
    );
    music.resetSongLyricState();
  } else if (hasPlaybackPosition) {
    music.setPlaySongTime({ currentTime: position, duration });
  }

  void syncNativeAutoMixCurrentSound(sound);
  scheduleScrobble("native-automix");
};

/**
 * Start a setInterval(1000) fallback for when the page is hidden.
 * RAF is paused in background tabs, but setInterval still fires (~1/sec).
 * This keeps AutoMix state machine and time tracking alive.
 */
const startBackgroundMonitor = (): void => {
  if (backgroundMonitorId !== null) return;
  backgroundMonitorId = setInterval(() => {
    const sound = SoundManager.getCurrentSound();
    if (!sound) {
      stopBackgroundMonitor();
      return;
    }
    const autoMix = getAutoMixEngine();
    autoMix.monitorPlayback(sound);
    const music = musicStore();
    checkAudioTime(sound, music);
    periodicCheckpoint(sound, music);
  }, 1000);
};

/**
 * Stop the background monitor interval.
 */
const stopBackgroundMonitor = (): void => {
  if (backgroundMonitorId !== null) {
    clearInterval(backgroundMonitorId);
    backgroundMonitorId = null;
  }
};

const stopTimeUpdate = (): void => {
  timeupdateGeneration++;
  pendingPlaybackPresentation = null;
  if (playbackPresentationTimer !== null) {
    clearTimeout(playbackPresentationTimer);
    playbackPresentationTimer = null;
  }
  if (timeupdateInterval !== null) {
    cancelAnimationFrame(timeupdateInterval);
    timeupdateInterval = null;
  }
};

const scheduleAudioTimePresentation = (
  sound: ISound,
  music: ReturnType<typeof musicStore>,
  generation: number,
): void => {
  if (!sound.playing()) return;
  periodicCheckpoint(sound, music);
  if (isBackendSound(sound)) {
    const now = Date.now();
    if (now - lastBackendStateAuditAt >= 2000) {
      lastBackendStateAuditAt = now;
      if (isTauri() && !music.isLoadingSong) {
        reconcileForegroundBackend();
      } else {
        requestNativeBackendSync();
      }
    }
  }
  pendingPlaybackPresentation = {
    sound,
    music,
    currentTime: sound.position,
    duration: sound.duration(),
    generation,
  };
  if (playbackPresentationTimer !== null) return;

  playbackPresentationTimer = setTimeout(() => {
    playbackPresentationTimer = null;
    const pending = pendingPlaybackPresentation;
    pendingPlaybackPresentation = null;
    if (
      !pending ||
      pending.generation !== timeupdateGeneration ||
      SoundManager.getCurrentSound() !== pending.sound
    ) {
      return;
    }
    pending.music.setPlaySongTime({
      currentTime: pending.currentTime,
      duration: pending.duration,
    });
  }, 0);
};

const startTimeUpdate = (sound: ISound, music: ReturnType<typeof musicStore>): void => {
  stopTimeUpdate();
  const generation = timeupdateGeneration;
  lastPlaybackPresentationAt = 0;

  const timeLoop = (frameTime = performance.now()): void => {
    if (generation !== timeupdateGeneration || SoundManager.getCurrentSound() !== sound) {
      return;
    }

    if (frameTime - lastPlaybackPresentationAt >= PLAYBACK_PRESENTATION_INTERVAL_MS) {
      lastPlaybackPresentationAt = frameTime;
      scheduleAudioTimePresentation(sound, music, generation);
    }
    timeupdateInterval = requestAnimationFrame(timeLoop);
  };

  timeLoop();
  if (!isPageVisible) {
    startBackgroundMonitor();
  }
};

// Track page visibility for spectrum throttling
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    isPageVisible = document.visibilityState === "visible";
    if (!isPageVisible) {
      disableActiveNativeAnalysis();
      // Android may kill a backgrounded process without another event.
      void persistPlaybackNow();
      // RAF is paused while hidden; keep playback time and AutoMix monitoring
      // on a low-rate timer independent of visual spectrum settings.
      startBackgroundMonitor();
    } else {
      reconcileForegroundBackend();
      const sound = SoundManager.getCurrentSound();
      syncNativeAnalysisState(sound, settingStore());
      if (sound) {
        checkAudioTime(sound, musicStore());
      }
      stopBackgroundMonitor();
    }
  });
}

/**
 * 停止频谱更新
 */
const stopSpectrumUpdate = (disableNativeAnalysis = true): void => {
  spectrumUpdateGeneration++;
  if (spectrumAnimationId !== null) {
    cancelAnimationFrame(spectrumAnimationId);
    spectrumAnimationId = null;
  }
  if (spectrumTimerId !== null) {
    clearTimeout(spectrumTimerId);
    spectrumTimerId = null;
  }
  clearSpectrumFrame();
  // Return the background to neutral instead of leaving it pinned at whatever
  // transient the analysis loop happened to stop on.
  resetLowFreqVolume();
  stopBackgroundMonitor();
  if (disableNativeAnalysis) {
    disableActiveNativeAnalysis();
  }
};

/**
 * 启动频谱更新
 * Pauses updates when page is not visible (saves CPU in background)
 * On mobile, skips full spectrum copy when only lowFreqVolume is needed
 * @param sound - 音频对象
 * @param music - pinia store
 */
const startSpectrumUpdate = (sound: ISound): void => {
  stopSpectrumUpdate(false);
  const generation = spectrumUpdateGeneration;

  // If page is already hidden, start background monitor immediately
  if (!isPageVisible) {
    startBackgroundMonitor();
  }

  const settings = settingStore();
  const autoMix = getAutoMixEngine();

  const updateLoop = (): void => {
    spectrumTimerId = null;
    if (generation !== spectrumUpdateGeneration || SoundManager.getCurrentSound() !== sound) {
      return;
    }

    // AutoMix: monitor playback position per frame
    autoMix.monitorPlayback(sound);

    const needsSpectrum = settings.musicFrequency;
    const needsLowFreq = settings.dynamicFlowSpeed;
    const needsAutoMix = settings.autoMixEnabled;
    const hasFrames = syncNativeAnalysisState(sound, settings);
    if (!needsSpectrum && !needsLowFreq && !needsAutoMix) {
      stopSpectrumUpdate();
      return;
    }
    if (!hasFrames) {
      // Otherwise 240 wakeups a second on a 240 Hz display, for nothing. Opening the big player
      // restarts the loop (`Spectrum.vue`), or the next tick finds the stream on.
      spectrumTimerId = setTimeout(updateLoop, NATIVE_IDLE_TICK_MS);
      return;
    }

    // Skip spectrum computation when page is not visible
    if (isPageVisible) {
      if (needsSpectrum) {
        // Native Rust backend: use the 512-value display frame delivered over
        // the native event Channel. Do not call getFrequencyData() here:
        // the web backend's AnalyserNode path is windowed/smoothed and only
        // 1024 bins by default.
        const spectrumData = isBackendSound(sound) ? sound.getFFTData() : sound.getFrequencyData();
        setSpectrumFrame(spectrumData);
      } else if (needsLowFreq && !isBackendSound(sound)) {
        // Web backend only: populate AnalyserNode buffer for mobile fallback.
        // NativeRustSound receives lowFreqVolume from Rust over WS; normalizing
        // its spectrum frame here would be extra main-thread work per RAF.
        sound.getFrequencyData();
      }

      if (needsLowFreq) {
        // 获取低频音量 (直接从 effectManager 计算，已内置平滑处理)
        publishLowFreqVolume(sound.getLowFrequencyVolume());
      }
    }

    spectrumAnimationId = requestAnimationFrame(updateLoop);
  };

  updateLoop();
};

export const ensureSpectrumUpdate = (): void => {
  const settings = settingStore();
  if (!settings.musicFrequency && !settings.dynamicFlowSpeed && !settings.autoMixEnabled) return;

  const sound = SoundManager.getCurrentSound();
  if (!sound) return;

  startSpectrumUpdate(sound);
};

/**
 * 获取播放进度
 * @param sound - 音频对象
 * @param music - pinia
 */
const checkAudioTime = (sound: ISound, music: ReturnType<typeof musicStore>): void => {
  if (sound.playing()) {
    if (isBackendSound(sound)) {
      const now = Date.now();
      if (now - lastBackendStateAuditAt >= 2000) {
        lastBackendStateAuditAt = now;
        if (isTauri() && isPageVisible && !music.isLoadingSong) {
          reconcileForegroundBackend();
        } else {
          requestNativeBackendSync();
        }
      }
    }
    const currentTime = sound.position;
    const duration = sound.duration();
    music.setPlaySongTime({ currentTime, duration });
  }
};

/**
 * 生成 MediaSession
 * @param music - pinia
 */
const setMediaSession = (music: ReturnType<typeof musicStore>): void => {
  // On Tauri (desktop & Android), Rust owns the OS media session in both directions
  // (`src-tauri/src/media`). Registering `navigator.mediaSession` inside Android WebView creates a
  // second competing session whose `"pause"` action handler can fire on background transitions and
  // silently pause native playback.
  if (isTauri()) return;
  if ("mediaSession" in navigator && Object.keys(music.getPlaySongData ?? {}).length) {
    const artists = music.getPlaySongData.artist.map((a: { name: string }) => a.name);
    const picUrl = music.getPlaySongData.album?.picUrl;
    // Two sizes so the OS picks the one it wants (`coverUrl` snaps to its steps, so a 96 would
    // be this 128 again) — but for a local file both are the same asset URL, since the resize
    // hint is Netease's and the scheme rewrite would break the asset protocol's origin.
    const artwork = picUrl
      ? [
          { src: coverUrl(picUrl, 128), sizes: "128x128" },
          { src: coverUrl(picUrl, 512), sizes: "512x512" },
        ]
      : [];

    navigator.mediaSession.metadata = new MediaMetadata({
      title: music.getPlaySongData.name,
      artist: artists.join(" & "),
      album: music.getPlaySongData.album?.name || "",
      artwork,
    });
    navigator.mediaSession.setActionHandler("nexttrack", () => {
      music.setPlaySongIndex("next");
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => {
      music.setPlaySongIndex("prev");
    });
    navigator.mediaSession.setActionHandler("play", () => {
      music.setPlayState(true);
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      music.setPlayState(false);
    });

    // Mobile-specific: seekto support
    if (AudioContextManager.isMobile()) {
      try {
        navigator.mediaSession.setActionHandler("seekto", (details) => {
          if (details.seekTime !== undefined && activeSound.value) {
            setSeek(activeSound.value, details.seekTime);
          }
        });
      } catch {
        // seekto not supported
      }
    }
  }
};

/**
 * Set up a NativeRustSound with all the standard event handlers and return it.
 */
const setupNativeSound = (
  sound: NativeRustSound,
  autoPlay: boolean,
  options: { allowInitialBackendAttach?: boolean } = {},
  context: SoundLoadContext = {},
): ISound => {
  const music = musicStore();
  const settings = settingStore();
  const user = userStore();
  const boundSongId = Number(context.songId ?? music.getPlaySongData?.id);
  const loadAttempt = context.loadAttempt ?? ++soundLoadAttempt;

  /**
   * Whether the store still points at the track this load was started for.
   *
   * `!== 0` rather than `> 0`: an imported local file's id is a *negative* hash
   * of its path, so a positive-only test made every local load look stale — the
   * `load` handler then discarded the sound it had just loaded and the track
   * spun forever. `0` stays rejected because that is what a missing id coerces
   * to, and two unrelated loads must not compare equal.
   */
  const isRequestCurrent = (): boolean => {
    if (!Number.isFinite(boundSongId) || boundSongId === 0) return false;
    return Number(music.getPlaySongData?.id) === boundSongId;
  };

  /**
   * Whether this sound is the one currently driving playback.
   *
   * Identity, deliberately not `boundSongId`. A backend-driven advance
   * *reuses* this sound object for the next track — that is what the
   * native-advance hold exists to allow — so the song it was created for goes
   * stale the moment the backend moves on. Gating the lifecycle handlers on
   * that id meant every `play` / `pause` / `end` silently stopped firing after
   * the first such advance, which is why the UI stopped following the
   * notification's transport buttons a few tracks in. `boundSongId` still
   * guards the *load race* below, which is what it is actually for.
   */
  const isActiveBoundSound = (): boolean => SoundManager.getCurrentSound() === sound;

  sound.on("trackchange", (change) => applyNativeAutoMixCompletion(sound, change));

  const isCurrentLoadOwner = (): boolean =>
    loadAttempt === soundLoadAttempt &&
    isRequestCurrent() &&
    SoundManager.isCurrentSoundForSong(sound, boundSongId);

  const adoptedAnotherTrack = (): boolean => {
    const currentSongId = Number(music.getPlaySongData?.id);
    return (
      SoundManager.getCurrentSound() === sound &&
      Number.isFinite(currentSongId) &&
      currentSongId !== 0 &&
      currentSongId !== boundSongId &&
      SoundManager.getSongId(sound) === currentSongId
    );
  };

  const discardIfStale = (): boolean => {
    if (isCurrentLoadOwner()) return false;
    // A backend track change (e.g. MediaSession Next) adopted this live sound
    // onto the new current track before the old load settled: skip the obsolete
    // load/loaderror handler without destroying the active controller.
    if (adoptedAnotherTrack()) return true;
    if (!SoundManager.unloadIfCurrent(sound)) sound.unload();
    return true;
  };

  SoundManager.setCurrentSound(sound, boundSongId);
  music.loadingStage = "buffering";

  applyGlobalCoverPalette(music.getPlaySongData.album.picUrl).catch((err) => {
    console.error("取色出错", err);
  });

  // Start download + decode in Rust (async). When `memoryLastPlaybackPosition`
  // is on, hand the saved position to `load()` so the Rust side opens the
  // source pre-seeked (via `decoder::open_source_with_fft_at`). This avoids
  // a separate post-load `seek()` round-trip — that round-trip used to race
  // with `SyncStatus` and overwrite the frontend's optimistic position
  // with stale 0, so the progress bar would jump from 0 up to the resumed
  // position instead of starting at it.
  const isMemoryAtLoad = settings.memoryLastPlaybackPosition;
  const savedDurationAtLoad = getUsableDuration(music.getPlaySongTime.duration);
  const savedPosAtLoad = isMemoryAtLoad
    ? normalizePlaybackPosition(music.getPlaySongPlaybackCurrentTime(), savedDurationAtLoad)
    : 0;
  if (savedPosAtLoad > 0) {
    music.setPlaySongTime({ currentTime: savedPosAtLoad, duration: savedDurationAtLoad });
  }

  // ── Load timeout guard ────────────────────────────────────────
  let _loadClearTimeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    _loadClearTimeout = null;
    if (isCurrentLoadOwner() && music.isLoadingSong) {
      console.warn("[NativeSound] Audio load timeout — force-clearing loading state");
      music.isLoadingSong = false;
      music.loadingStage = "idle";
    }
  }, 15_000);

  const _clearLoadTimeout = (): void => {
    if (_loadClearTimeout !== null) {
      clearTimeout(_loadClearTimeout);
      _loadClearTimeout = null;
    }
  };

  // ── Load ──────────────────────────────────────────────────────
  sound.once("load", () => {
    _clearLoadTimeout();
    if (discardIfStale()) return;
    // The decoder being up is not audio: the backend stays in `loading` until
    // the device renders the track, and its phase clears the spinner then.
    music.settleLoading();
    const songId = boundSongId;
    const sourceId = music.getPlaySongData?.sourceId ? music.getPlaySongData.sourceId : 0;
    const isLogin = user.userLogin;

    if (IS_DEV) {
      console.log("[Native] 首次缓冲完成：" + songId + " / 来源：" + sourceId);
    }

    if (!isMemoryAtLoad) {
      // Saved position is disabled — wipe persisted time so subsequent
      // sessions start fresh.
      resetPlaySongTime(music);
    } else if (savedPosAtLoad > 0) {
      const duration = getUsableDuration(sound.duration(), savedDurationAtLoad);
      const currentTime = normalizePlaybackPosition(
        sound.position || savedPosAtLoad,
        duration,
        savedPosAtLoad,
      );
      music.setPlaySongTime({ currentTime, duration });
    }
    // When `isMemoryAtLoad` is true, the resumed position was already baked into
    // the load via `jumpToSongAt` (see setupNativeSound's `sound.load(savedPos)`
    // call). No extra `sound.seekTo()` here — that used to race with the
    // first `SyncStatus` and overwrite the optimistic local position.
    music.playingSongId = boundSongId;
    clearLoadRetryCount(boundSongId);
    if (isLogin) scheduleScrobble("native-load");

    // Sync volume from the store. The Rust backend creates a fresh
    // player with volume=1.0; we restore the user's setting.
    const vol = music.persistData.playVolume;

    // For native backend: the volume atomic doesn't click/pop on
    // changes, so a fade-in from 0 is unnecessary.  Setting volume(0)
    // then volume(vol) would only race two IPC calls — if the second
    // arrives before the first the volume stays at 0 permanently.
    // Just restore the user's volume directly.
    sound.setVolume(vol);

    if (autoPlay) {
      if (isTauri() && sound.wasPausedByBackendDuringLoad()) {
        // An OS media-session pause arrived before this load settled: honour it
        // instead of force-resuming behind the user's back.
        music.setPlayState(false);
        syncNativeResolverConfig();
        publishNativeManifest();
        publishSessionControls({ force: true });
      } else {
        const alreadyPlaying = sound.playing();
        sound.play();
        if (alreadyPlaying) {
          handleNativePlay();
        }
      }
    } else {
      if (!sound.attachedToExistingBackend()) {
        // Never send `pauseAudio` back to the backend when attaching to an existing session:
        // the backend owns the live state, and a transient stall or notification resume may
        // already have playback active.
        sound.pause();
      }
      // Even a track loaded paused needs the manifest, resolver config and
      // session controls in Rust so OS media Next/Prev/Favourite work before
      // the user ever presses Play in the page.
      if (isTauri()) {
        syncNativeResolverConfig();
        publishNativeManifest();
        publishSessionControls({ force: true });
      }
    }
  });

  // ── Play ──────────────────────────────────────────────────────
  function handleNativePlay(): void {
    if (!isActiveBoundSound()) return;
    const autoMixCheck = getAutoMixEngine();
    if (autoMixCheck.isCrossfading()) {
      // Native AutoMix shares one `NativeRustSound` controller; a `"play"`
      // during crossfade/finishing is a real backend resume (e.g. MediaSession).
      autoMixCheck.syncNativePauseState(false);
      music.setPlayState(true);
      if ((sound as { isBuffering?: () => boolean }).isBuffering?.()) applyRebuffering();
      startTimeUpdate(sound, music);
      syncNativeAnalysisState(sound, settings);
      if (settings.musicFrequency || settings.dynamicFlowSpeed || settings.autoMixEnabled) {
        startSpectrumUpdate(sound);
      }
      return;
    }

    stopTimeUpdate();

    const playSongData = music.getPlaySongData;
    if (!Object.keys(playSongData).length) {
      window.$message.error(tGlobal("runtime.songLoadError"));
      return;
    }

    const songName = playSongData?.name;
    const songArtist = playSongData.artist[0]?.name;
    // A backend-initiated advance reuses this `NativeRustSound` across tracks,
    // so `boundSongId` belongs to the first track it loaded, not the current one.
    const activeSongId = SoundManager.getSongId(sound) ?? Number(playSongData?.id);
    if (Number.isFinite(activeSongId) && activeSongId !== 0) {
      clearLoadRetryCount(activeSongId);
      music.playingSongId = activeSongId;
    }
    music.setPlayState(true);
    // Resumed into a stall the backend has not cleared yet.
    if ((sound as { isBuffering?: () => boolean }).isBuffering?.()) applyRebuffering();

    if (IS_DEV) console.log(`[Native] 开始播放：${songName} - ${songArtist}`);

    setMediaSession(music);
    getAudioPreloader().preloadNext();
    // The manifest planner owns background advancement; the bounded window is
    // kept as a same-track safety net for when no manifest is published.
    syncNativeResolverConfig();
    publishNativeManifest();
    // The heart is per-track, so the projection needs the new track's like
    // state — the backend cleared it on load precisely so a stale `true` cannot
    // survive into a song the user never liked.
    publishSessionControls({ force: true });
    void prefillNativeQueue();
    music.preloadUpcomingSongs();

    const songId = music.getPlaySongData?.id;
    if (songId) {
      getAutoMixEngine().onTrackStarted(sound, songId);
    }

    startTimeUpdate(sound, music);
    syncNativeAnalysisState(sound, settings);

    music.setPlayHistory(playSongData);
    window.document.title = `${songName} - ${songArtist} - ${import.meta.env.VITE_SITE_TITLE}`;

    if (settings.musicFrequency || settings.dynamicFlowSpeed || settings.autoMixEnabled) {
      startSpectrumUpdate(sound);
    }
  }

  sound.on("play", handleNativePlay);

  // ── Rebuffer ──────────────────────────────────────────────────
  // The download fell behind playback. Intermediate state: the user still wants
  // to play (playState stays true) while the spinner shows and the timeline is
  // frozen by the sound. Not the track-load "buffering" stage, which cannot be
  // paused out of.
  const applyRebuffering = (): void => {
    music.isLoadingSong = true;
    music.loadingStage = "rebuffering";
  };
  const clearRebuffering = (): void => {
    if (music.loadingStage !== "rebuffering") return;
    music.settleLoading();
  };
  sound.on("waiting", () => {
    if (!isActiveBoundSound()) return;
    // Paused during the stall: nothing to show until play resumes it.
    if (music.getPlayState) applyRebuffering();
  });
  sound.on("resumed", () => {
    if (!isActiveBoundSound()) return;
    clearRebuffering();
  });

  // ── Pause ─────────────────────────────────────────────────────
  sound.on("pause", () => {
    if (!isActiveBoundSound()) return;
    // The store already moved to another song: this is a switch stopping the
    // old track, not a pause. Playback is still wanted, and the store's time
    // and loading state now belong to the new song.
    const leaving = SoundManager.getSongId(sound) !== Number(music.getPlaySongData?.id);
    if (!leaving) clearRebuffering();
    const autoMix = getAutoMixEngine();
    if (autoMix.isCrossfading()) {
      // Native AutoMix has only one `NativeRustSound`; a `"pause"` here is the
      // whole backend pausing (e.g. OS MediaSession), never an outgoing deck.
      autoMix.syncNativePauseState(true);
    }
    if (!leaving) checkpointActivePosition(sound, music);
    stopTimeUpdate();
    // No audio flows while paused — park the per-frame analysis loop instead
    // of polling FFT/lowfreq at 60fps. The play handler restarts it.
    stopSpectrumUpdate();
    if (leaving) return;
    if (IS_DEV) console.log("[Native] 音乐暂停");
    music.setPlayState(false);
    window.$setSiteTitle("");
  });

  // ── End ───────────────────────────────────────────────────────
  sound.on("end", () => {
    if (!isActiveBoundSound()) return;
    stopTimeUpdate();
    stopSpectrumUpdate();
    if (IS_DEV) console.log("[Native] 歌曲播放结束");
    const autoMixEngine = getAutoMixEngine();
    if (!autoMixEngine.isCrossfading()) {
      music.setPlaySongIndex("next");
    }
  });

  // ── Errors ────────────────────────────────────────────────────
  sound.on("loaderror", () => {
    _clearLoadTimeout();
    if (discardIfStale()) return;
    music.loadingStage = "error";
    if (takeLoadRetry(boundSongId)) {
      if (music.getPlaylists[0]) window.$getPlaySongData(music.getPlaySongData);
    } else {
      window.$message.error(tGlobal("runtime.songLoadTest"), { closable: true, duration: 0 });
      music.isLoadingSong = false;
    }
  });

  sound.on("playerror", () => {
    _clearLoadTimeout();
    if (discardIfStale()) return;
    music.loadingStage = "error";
    music.setPlayState(false);
    music.isLoadingSong = false;
    window.$message.error(tGlobal("runtime.songPlayError"));
    console.error(tGlobal("runtime.songPlayError"));
  });

  void sound.load(savedPosAtLoad, {
    allowInitialBackendAttach: options.allowInitialBackendAttach === true,
    attachIdentity: context.attachIdentity ?? null,
    autoplay: autoPlay,
  });
  return sound;
};

/**
 * 创建音频对象
 * @param src - 音频文件地址
 * @param autoPlay - 是否自动播放（默认为 true）
 * @return 音频对象
 */
export const createSound = (
  src: string,
  autoPlay = true,
  preloadedSound?: BufferedSound,
  context: SoundLoadContext = {},
): ISound | undefined => {
  try {
    // AutoMix owns sound creation only for the song it is actually handing off.
    // A manual selection can arrive during the finishing/native-hold window and
    // must be allowed to replace that sound instead of being silently swallowed.
    const autoMix = getAutoMixEngine();
    if (autoMix.isHandoffActive()) {
      const requestedSongId = Number(context.songId);
      const handoffSongId = SoundManager.getSongId();
      if (Number.isFinite(requestedSongId) && requestedSongId === handoffSongId) {
        if (IS_DEV) {
          console.log("[createSound] AutoMix owns requested song, reusing handoff sound");
        }
        return activeSound.value;
      }
      autoMix.cancelCrossfade();
    }

    // An identity attach is an explicit "adopt what is already playing"
    // request, so it must enable the attach path even when a controller
    // already exists (e.g. a retry after a failed boot load).
    const allowInitialBackendAttach =
      isNativeAudioBackendAvailable() && (!!context.attachIdentity || !SoundManager.hasSound());
    const loadAttempt = ++soundLoadAttempt;
    const loadContext: SoundLoadContext = { ...context, loadAttempt };

    SoundManager.unload();
    stopSpectrumUpdate();

    // If not using a preloaded sound, clean up any orphaned preload
    if (!preloadedSound) {
      getAudioPreloader().cleanup();
    }

    // ── Rust audio backend (native Tauri or WebAssembly runtime) ────────────
    const backendAvailable = isAudioBackendRuntimeAvailable();
    if (IS_DEV) {
      console.log(
        "[createSound] audioBackendAvailable:",
        backendAvailable,
        "src:",
        !!src,
        "preloaded:",
        !!preloadedSound,
        "isTauri:",
        isTauri(),
        getTauri(),
      );
    }
    if (backendAvailable && src) {
      console.log(
        isNativeAudioBackendAvailable()
          ? "[createSound] Using NATIVE audio backend"
          : "[createSound] Using WASM audio backend",
      );
      // Hand the backend the display metadata up front: it downloads this URL
      // into a temp file, so its own only name would be that temp stem.
      const sound = new NativeRustSound(src, displayForSongId(context.songId));
      return setupNativeSound(sound, autoPlay, { allowInitialBackendAttach }, loadContext);
    }
    console.log("[createSound] Using WEB audio backend");

    // ── Web Audio backend (BufferedSound) ─────────────────────────────────────

    const music = musicStore();
    const settings = settingStore();
    const user = userStore();
    const boundSongId = Number(context.songId ?? music.getPlaySongData?.id);

    // Same rule as the native path: a local id is negative. The web backend
    // never plays a local file today, but the two must not drift.
    const isRequestCurrent = (): boolean => {
      if (!Number.isFinite(boundSongId) || boundSongId === 0) return false;
      return Number(music.getPlaySongData?.id) === boundSongId;
    };

    // Use preloaded sound or create a new BufferedSound
    const sound =
      preloadedSound ??
      new BufferedSound({
        src: [src],
        preload: true,
        volume: music.persistData.playVolume,
      });
    if (preloadedSound) {
      // Preloaded sound was created with volume=0 — restore actual volume
      sound.setVolume(music.persistData.playVolume);
    }
    SoundManager.setCurrentSound(sound, boundSongId);
    const isActiveBoundSound = (): boolean =>
      isRequestCurrent() && SoundManager.isCurrentSoundForSong(sound, boundSongId);
    const isCurrentLoadOwner = (): boolean =>
      loadAttempt === soundLoadAttempt &&
      isRequestCurrent() &&
      SoundManager.isCurrentSoundForSong(sound, boundSongId);
    const discardIfStale = (): boolean => {
      if (isCurrentLoadOwner()) return false;
      if (!SoundManager.unloadIfCurrent(sound)) sound.unload();
      return true;
    };
    if (preloadedSound) {
      music.playingSongId = boundSongId;
    }
    // Mark the loading stage so the UI can show "Buffering…" instead of a generic spinner.
    music.loadingStage = "buffering";

    // 更新取色
    applyGlobalCoverPalette(music.getPlaySongData.album.picUrl).catch((err) => {
      console.error("取色出错", err);
    });

    if (IS_DEV) {
      console.log("[createSound] autoPlay:", autoPlay, "getPlayState:", music.getPlayState);
    }

    const isMemoryAtLoad = settings.memoryLastPlaybackPosition;
    const savedDurationAtLoad = getUsableDuration(music.getPlaySongTime.duration);
    const savedPosAtLoad = isMemoryAtLoad
      ? normalizePlaybackPosition(music.getPlaySongPlaybackCurrentTime(), savedDurationAtLoad)
      : 0;

    if (savedPosAtLoad > 0) {
      sound.seekTo(savedPosAtLoad);
      music.setPlaySongTime({ currentTime: savedPosAtLoad, duration: savedDurationAtLoad });
    } else if (!isMemoryAtLoad) {
      resetPlaySongTime(music);
    }

    if (autoPlay) {
      fadePlayOrPause(sound, "play", music.persistData.playVolume);
    }

    // ── Load timeout guard ────────────────────────────────────────────────────────
    // If the audio element never fires "load" (e.g. hung network request), clear the
    // stuck loading state after 15 s so the spinner doesn't stay forever.
    let _loadClearTimeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      _loadClearTimeout = null;
      if (isCurrentLoadOwner() && music.isLoadingSong) {
        console.warn("[createSound] Audio load timeout — force-clearing loading state");
        music.isLoadingSong = false;
        music.loadingStage = "idle";
      }
    }, 15_000);

    const _clearLoadTimeout = (): void => {
      if (_loadClearTimeout !== null) {
        clearTimeout(_loadClearTimeout);
        _loadClearTimeout = null;
      }
    };

    // 首次加载事件
    sound?.once("load", () => {
      _clearLoadTimeout();
      if (discardIfStale()) return;
      music.loadingStage = "idle";
      const songId = boundSongId;
      const sourceId = music.getPlaySongData?.sourceId ? music.getPlaySongData.sourceId : 0;
      const isLogin = user.userLogin;

      if (IS_DEV) {
        console.log("首次缓冲完成：" + songId + " / 来源：" + sourceId);
      }

      if (isMemoryAtLoad) {
        const duration = getUsableDuration(sound.duration(), savedDurationAtLoad);
        const currentTime = normalizePlaybackPosition(
          sound.position || savedPosAtLoad,
          duration,
          savedPosAtLoad,
        );
        if (currentTime > 0) {
          sound.seekTo(currentTime);
          music.setPlaySongTime({ currentTime, duration });
        }
      } else {
        resetPlaySongTime(music);
      }
      // 取消加载状态
      music.playingSongId = boundSongId;
      music.isLoadingSong = false;
      clearLoadRetryCount(boundSongId);
      // 听歌打卡
      if (isLogin) scheduleScrobble("load");
    });

    // 播放事件
    sound?.on("play", () => {
      // If this sound is no longer the active player (e.g., AutoMix transitioned
      // to a new sound), don't run the full play handler — avoids duplicate
      // notifications, wrong time tracking, and wrong spectrum monitoring.
      if (!isActiveBoundSound()) return;
      // During AutoMix crossfade, this sound is the outgoing one being resumed —
      // skip to prevent side effects (the active sound may not be updated yet).
      const autoMixCheck = getAutoMixEngine();
      if (autoMixCheck.isCrossfading()) {
        if (IS_DEV) {
          console.log("[createSound play handler] Skipped during AutoMix crossfade");
        }
        return;
      }
      stopTimeUpdate();
      const playSongData = music.getPlaySongData;
      if (!Object.keys(playSongData).length) {
        window.$message.error(tGlobal("runtime.songLoadError"));
        return;
      }

      const songName = playSongData?.name;
      const songArtist = playSongData.artist[0]?.name;

      clearLoadRetryCount(boundSongId);
      music.playingSongId = boundSongId;
      music.setPlayState(true);

      if (IS_DEV) {
        console.log(`开始播放：${songName} - ${songArtist}`);
      }
      setMediaSession(music);

      // 预加载下一首
      getAudioPreloader().preloadNext();
      music.preloadUpcomingSongs();

      // Notify AutoMix engine that a new track started
      const songId = music.getPlaySongData?.id;
      if (songId) {
        getAutoMixEngine().onTrackStarted(sound, songId);
      }

      startTimeUpdate(sound, music);

      // 写入播放历史
      music.setPlayHistory(playSongData);

      // 播放时页面标题
      window.document.title = `${songName} - ${songArtist} - ${import.meta.env.VITE_SITE_TITLE}`;

      // 启动频谱更新 (also needed for AutoMix playback monitoring)
      if (settings.musicFrequency || settings.dynamicFlowSpeed || settings.autoMixEnabled) {
        startSpectrumUpdate(sound);
      }
    });

    // 暂停事件
    sound?.on("pause", () => {
      // If this sound is no longer the active player, ignore
      if (!isActiveBoundSound()) return;
      // During AutoMix crossfade, outgoing sound pausing is expected — don't change play state
      const autoMix = getAutoMixEngine();
      if (autoMix.isCrossfading()) {
        if (IS_DEV) {
          console.log("[pause handler] Ignored during AutoMix crossfade");
        }
        return;
      }
      checkpointActivePosition(sound, music);
      stopTimeUpdate();
      // No audio flows while paused — park the per-frame analysis loop instead
      // of polling FFT/lowfreq at 60fps. The play handler restarts it.
      stopSpectrumUpdate();
      if (IS_DEV) {
        console.log("音乐暂停");
      }
      music.setPlayState(false);
      // 更改页面标题
      window.$setSiteTitle("");
    });
    // 结束事件
    sound?.on("end", () => {
      // If this sound is no longer the active player (e.g., AutoMix transitioned
      // to a new sound), don't cancel the current player's time/spectrum loops
      if (!isActiveBoundSound()) return;
      stopTimeUpdate();
      stopSpectrumUpdate();
      if (IS_DEV) {
        console.log("歌曲播放结束");
      }
      // If AutoMix handled the transition, don't trigger next song again
      const autoMixEngine = getAutoMixEngine();
      if (!autoMixEngine.isCrossfading()) {
        music.setPlaySongIndex("next");
      }
    });
    // 错误事件
    sound?.on("loaderror", () => {
      _clearLoadTimeout();
      if (discardIfStale()) return;
      music.loadingStage = "error";
      const shouldRetry = takeLoadRetry(boundSongId);
      if (!shouldRetry) {
        window.$message.error(tGlobal("runtime.songPlayError"));
        console.error(tGlobal("runtime.songPlayError"));
        music.setPlayState(false);
      }
      if (shouldRetry) {
        if (music.getPlaylists[0]) window.$getPlaySongData(music.getPlaySongData);
      } else {
        window.$message.error(tGlobal("runtime.songLoadTest"), {
          closable: true,
          duration: 0,
        });
        music.isLoadingSong = false;
      }
    });
    sound?.on("playerror", () => {
      _clearLoadTimeout();
      if (discardIfStale()) return;
      music.loadingStage = "error";
      window.$message.error(tGlobal("runtime.songPlayError"));
      console.error(tGlobal("runtime.songPlayError"));
      music.setPlayState(false);
      music.isLoadingSong = false;
    });

    // Stalled: network issue while buffering → surface it in the UI.
    sound?.on("stalled", () => {
      if (!isActiveBoundSound()) return;
      music.loadingStage = "stalled";
    });

    // Waiting: data ran out mid-playback (rebuffering) → reset to buffering stage.
    sound?.on("waiting", () => {
      if (!isActiveBoundSound()) return;
      if (music.isLoadingSong) music.loadingStage = "buffering";
    });

    // 返回音频对象
    return sound;
  } catch (err) {
    window.$message.error(tGlobal("runtime.songLoadError"));
    console.error(tGlobal("runtime.songLoadError"), err);
  }
};

/**
 * 设置音量
 * @param sound - 音频对象
 * @param volume - 设置的音量值，0-1之间的浮点数
 */
export const setVolume = (sound: ISound | undefined, volume: number): void => {
  sound?.setVolume(volume);

  // When AutoMix normalization is active, apply the persistent gain adjustment
  // to the GainNode so that manual volume changes maintain LUFS normalization.
  const autoMix = getAutoMixEngine();
  const gainAdj = autoMix.getActiveGainAdjustment();
  if (gainAdj !== 1 && sound) {
    const gainNode = sound.getGainNode();
    if (gainNode) {
      gainNode.gain.value = volume * gainAdj;
    }
  }
};

/**
 * 设置进度
 * @param sound - 音频对象
 * @param seek - 设置的进度值（秒）
 */
export const setSeek = (sound: ISound | undefined, seek: number): void => {
  const music = musicStore();
  // First, so the target is resolved after an uncommitted web mix has reverted to the outgoing
  // sound — the one the bar was showing.
  const autoMix = getAutoMixEngine();
  autoMix.interruptForSeek();
  const target = resolveSeekTarget(sound);
  if (!target) {
    if (IS_DEV) {
      console.warn("[setSeek] ignored seek because no active sound is available", { seek });
    }
    return;
  }
  pendingPlaybackPresentation = null;
  if (playbackPresentationTimer !== null) {
    clearTimeout(playbackPresentationTimer);
    playbackPresentationTimer = null;
  }
  const storedDuration = getUsableDuration(music.getPlaySongTime.duration);
  const soundDuration = getUsableDuration(target.duration(), storedDuration);
  const currentTime = normalizePlaybackPosition(
    seek,
    soundDuration,
    music.getPlaySongPlaybackCurrentTime(),
  );
  target.seekTo(currentTime);
  // The lyric clock runs behind the playback clock on mobile; pin it at the
  // target before the store update below recomputes the lyric index from it.
  armLyricSeekPresentationHold(currentTime);
  // 直接调用 setPlaySongTime 确保 UI 状态立即更新
  music.setPlaySongTime({
    currentTime,
    duration: soundDuration,
    displayCurrentTime: currentTime,
  });
  music.checkpointPlaySongTime(true);
};

/**
 * 音频渐入渐出
 * @param sound - 音频对象
 * @param type - 渐入还是渐出 ('play' | 'pause')
 * @param volume - 渐出音量的大小，0-1之间的浮点数
 * @param duration - 渐出音量的时长，单位为毫秒
 */
export const fadePlayOrPause = (
  sound: ISound | undefined,
  type: "play" | "pause",
  volume: number,
  duration = 300,
): void => {
  if (IS_DEV) {
    console.log("[fadePlayOrPause] type:", type, "sound:", !!sound, "playing:", sound?.playing());
  }
  if (isBackendSound(sound)) {
    if (type === "play") {
      sound.play();
    } else {
      sound.pause();
    }
    return;
  }

  const settingData = JSON.parse(localStorage.getItem("settingData") || "{}");
  const isFade = settingData.songVolumeFade ?? true;
  if (isFade) {
    if (type === "play") {
      if (sound?.playing()) {
        return;
      }
      sound?.play();
      sound?.once("play", () => {
        sound?.fade(0, volume, duration);
      });
    } else if (type === "pause") {
      sound?.fade(volume, 0, duration);
      sound?.once("fade", () => {
        sound?.pause();
      });
    }
  } else {
    if (type === "play") {
      sound?.play();
    } else {
      sound?.pause();
    }
  }
};

/**
 * 停止播放器
 * @param sound - 音频对象
 */
export const soundStop = (sound: ISound | undefined): void => {
  sound?.stop();
  setSeek(sound, 0);
};

/** Seek whatever is playing. A no-op when nothing is loaded. */
export const seekActiveSound = (seek: number): void => {
  if (activeSound.value) setSeek(activeSound.value, seek);
};

/** Stop whatever is playing and rewind it. A no-op when nothing is loaded. */
export const stopActiveSound = (): void => {
  if (activeSound.value) soundStop(activeSound.value);
};

/**
 * Adopt an incoming sound created by AutoMix.
 * Registers event handlers (pause/end/error), starts time tracking and spectrum updates.
 * Called after the incoming sound is already playing.
 * @param incomingSound - The incoming sound instance from AutoMix crossfade
 */
export const adoptIncomingSound = (incomingSound: ISound): void => {
  const music = musicStore();
  const settings = settingStore();
  const songId = Number(music.getPlaySongData?.id);

  SoundManager.setCurrentSongId(songId, incomingSound);
  music.playingSongId = Number.isFinite(songId) && songId !== 0 ? songId : null;

  // Stop any existing tracking from outgoing sound
  stopSpectrumUpdate();
  stopTimeUpdate();

  // Ensure play state is true (incoming is already playing)
  music.setPlayState(true);
  music.isLoadingSong = false;
  scheduleScrobble("automix-adopt");

  // Initialize time from the incoming sound immediately.
  // The song data watcher no longer resets time during crossfade (to prevent duration=0),
  // so we must do it here to avoid briefly showing the outgoing song's time.
  const initDuration = incomingSound.duration();
  const initTime = incomingSound.position || 0;
  music.setPlaySongTime({
    currentTime: initTime,
    duration: initDuration > 0 ? initDuration : 0,
  });

  // Update cover color for the new track (AutoMix bypasses createSound, so do it here)
  const coverUrl = music.getPlaySongData?.album?.picUrl;
  if (coverUrl) {
    applyGlobalCoverPalette(coverUrl).catch((err) => {
      console.error("取色出错 (AutoMix)", err);
    });
  }

  // Start time tracking immediately
  startTimeUpdate(incomingSound, music);
  syncNativeAnalysisState(incomingSound, settings);

  // Start spectrum update (also handles AutoMix monitorPlayback per frame)
  if (settings.musicFrequency || settings.dynamicFlowSpeed || settings.autoMixEnabled) {
    startSpectrumUpdate(incomingSound);
  }

  // Update media session with current song info
  setMediaSession(music);

  // Write play history & preload next songs (AutoMix bypasses createSound's play handler)
  const playSongData = music.getPlaySongData;
  if (playSongData) {
    music.setPlayHistory(playSongData);
    // Page title
    const songName = playSongData.name;
    const songArtist = playSongData.artist?.[0]?.name;
    if (songName && songArtist) {
      window.document.title = `${songName} - ${songArtist} - ${import.meta.env.VITE_SITE_TITLE}`;
    }
  }
  getAudioPreloader().preloadNext();
  music.preloadUpcomingSongs();

  // Register pause handler with crossfade guard
  incomingSound.on("pause", () => {
    // If this sound is no longer the active player, ignore
    if (activeSound.value && activeSound.value !== incomingSound) return;
    const autoMix = getAutoMixEngine();
    if (autoMix.isCrossfading()) {
      if (IS_DEV) {
        console.log("[adoptIncomingSound pause] Ignored during AutoMix crossfade");
      }
      return;
    }
    checkpointActivePosition(incomingSound, music);
    stopTimeUpdate();
    // No audio flows while paused — park the per-frame analysis loop instead
    // of polling FFT/lowfreq at 60fps. The play handler restarts it.
    stopSpectrumUpdate();
    if (IS_DEV) {
      console.log("音乐暂停 (adopted sound)");
    }
    music.setPlayState(false);
    window.$setSiteTitle("");
  });

  // Register play handler to restart time loop + spectrum after pause/resume.
  // Without this, pausing and resuming after AutoMix crossfade permanently
  // kills time tracking (pause handler cancels timeupdateInterval but nothing restarts it).
  incomingSound.on("play", () => {
    if (activeSound.value && activeSound.value !== incomingSound) return;

    music.setPlayState(true);

    // Restart time tracking
    startTimeUpdate(incomingSound, music);
    syncNativeAnalysisState(incomingSound, settings);

    // Restart spectrum + AutoMix monitoring
    if (settings.musicFrequency || settings.dynamicFlowSpeed || settings.autoMixEnabled) {
      startSpectrumUpdate(incomingSound);
    }
  });

  // Register end handler
  incomingSound.on("end", () => {
    // If this sound is no longer the active player, don't cancel current loops
    if (activeSound.value && activeSound.value !== incomingSound) return;
    stopTimeUpdate();
    stopSpectrumUpdate();
    if (IS_DEV) {
      console.log("歌曲播放结束 (adopted sound)");
    }
    const autoMixEngine = getAutoMixEngine();
    if (!autoMixEngine.isCrossfading()) {
      music.setPlaySongIndex("next");
    }
  });

  // Register error handlers
  incomingSound.on("loaderror", () => {
    music.setPlayState(false);
  });
  incomingSound.on("playerror", () => {
    music.setPlayState(false);
  });

  if (IS_DEV) {
    console.log("[adoptIncomingSound] Adopted incoming sound with event handlers");
  }
};

let nativeAutoMixSyncGeneration = 0;

/**
 * Sync frontend state after the native backend has promoted its prepared deck.
 * This intentionally does not register sound event handlers because the
 * NativeRustSound instance is still the same backend controller.
 */
export const syncNativeAutoMixCurrentSound = async (sound: ISound): Promise<void> => {
  const syncGeneration = ++nativeAutoMixSyncGeneration;
  const music = musicStore();
  const settings = settingStore();
  const songId = Number(music.getPlaySongData?.id);
  // Before the await: the store already names this song, and a pause or resume
  // landing in between must not read the sound as bound to the previous one.
  SoundManager.setCurrentSongId(songId, sound);

  if (isBackendSound(sound)) {
    await sound.requestStatusSync();
  }

  // Bail if another track change, unload, or song switch superseded this sync
  // while `requestStatusSync` was in flight.
  if (
    syncGeneration !== nativeAutoMixSyncGeneration ||
    SoundManager.getCurrentSound() !== sound ||
    (isBackendSound(sound) && sound.isDestroyed()) ||
    Number(music.getPlaySongData?.id) !== songId
  ) {
    return;
  }

  stopSpectrumUpdate();
  stopTimeUpdate();

  music.playingSongId = Number.isFinite(songId) && songId !== 0 ? songId : null;
  // Reflect the backend's actual play state (a MediaSession skip while paused,
  // or a MediaSession pause that landed during `requestStatusSync`, must stay
  // paused instead of being overwritten back to `true`).
  const isPlaying = music.nativeFmSession ? music.nativeFmSession.desiredPlaying : sound.playing();
  music.setPlayState(isPlaying);
  music.settleLoading();

  const duration = sound.duration();
  const currentTime = sound.position || 0;
  music.setPlaySongTime({
    currentTime,
    duration: duration > 0 ? duration : 0,
  });

  const coverUrl = music.getPlaySongData?.album?.picUrl;
  if (coverUrl) {
    applyGlobalCoverPalette(coverUrl).catch((err) => {
      console.error("取色出错 (Native AutoMix)", err);
    });
  }

  const playSongData = music.getPlaySongData;
  if (isPlaying) {
    startTimeUpdate(sound, music);
    syncNativeAnalysisState(sound, settings);
    if (settings.musicFrequency || settings.dynamicFlowSpeed || settings.autoMixEnabled) {
      startSpectrumUpdate(sound);
    }
    if (playSongData) {
      music.setPlayHistory(playSongData);
      const songName = playSongData.name;
      const songArtist = playSongData.artist?.[0]?.name;
      if (songName && songArtist) {
        window.document.title = `${songName} - ${songArtist} - ${import.meta.env.VITE_SITE_TITLE}`;
      }
    }
  } else {
    window.$setSiteTitle("");
  }

  setMediaSession(music);

  getAudioPreloader().preloadNext();
  syncNativeResolverConfig();
  publishNativeManifest();
  publishSessionControls({ force: true });
  void prefillNativeQueue();
  music.preloadUpcomingSongs();

  // Re-arm AutoMix on the track that is now playing. `handleNativePlay` does
  // this for a JS-driven load; this funnel is the *backend*-driven equivalent
  // and used to skip it, which left the state machine holding the previous
  // track's prepared transition. Non-destructive on purpose: it resets to idle
  // and re-prepares against the new track, superseding the stale plan. It must
  // NOT be a `cancelCrossfade()` — that tears down a transition, and on the
  // path where one has just committed it unloads the sound that is playing and
  // makes the retired one current again, which is a hard stall.
  // Internally a no-op while a real crossfade is completing.
  // Local tracks participate in AutoMix like any other (`songId !== 0`, not
  // `> 0`): their ids are negative, and gating on positivity silently left the
  // state machine holding the previous track's prepared transition.
  if (Number.isFinite(songId) && songId !== 0) {
    getAutoMixEngine().onTrackStarted(sound, songId);
  }
};

/**
 * 生成频谱数据 - 快速傅里叶变换（ FFT ）
 * @deprecated Use NativeSound.getFrequencyData() instead
 * @param sound - NativeSound 音频对象
 */
/**
 * After WebAudio AutoMix crossfade, switch the already-playing incoming track
 * back to the native backend so Rust FFT/lowfreq events resume.
 */
export const handoffAutoMixToNativeBackend = async (
  currentSound: ISound,
  sourceUrl: string | null | undefined,
): Promise<boolean> => {
  if (!sourceUrl || !isNativeAudioBackendAvailable()) return false;
  if (isBackendSound(currentSound)) return false;
  if (!currentSound.playing()) return false;

  const music = musicStore();
  const position = Math.max(0, currentSound.position || 0);
  const volume = music.persistData.playVolume;
  const nativeSound = new NativeRustSound(sourceUrl, displayForSongId(music.playingSongId));

  try {
    await nativeSound.load(position);

    if (SoundManager.getCurrentSound() !== currentSound) {
      nativeSound.unload();
      return false;
    }

    const latestPosition = Math.max(0, currentSound.position || position);
    nativeSound.seekTo(latestPosition);
    nativeSound.setVolume(volume);

    SoundManager.setCurrentSound(nativeSound, music.getPlaySongData?.id);
    adoptIncomingSound(nativeSound);
    nativeSound.play();

    currentSound.stop();
    currentSound.unload();

    if (IS_DEV) {
      console.log(
        `[AutoMix handoff] Restored native backend at ${latestPosition.toFixed(2)}s for FFT/lowfreq`,
      );
    }
    return true;
  } catch (err) {
    nativeSound.unload();
    SoundManager.setCurrentSound(currentSound, music.getPlaySongData?.id);
    if (IS_DEV) {
      console.warn("[AutoMix handoff] Native backend restore failed", err);
    }
    return false;
  }
};

/**
 * Generate spectrum data.
 * @deprecated Use NativeSound.getFrequencyData() instead.
 */
export const processSpectrum = (_sound: ISound | undefined): void => {
  // No longer needed - spectrum is handled internally by NativeSound
  if (IS_DEV) {
    console.log("processSpectrum called - now handled internally by NativeSound");
  }
};

/**
 * Set page visibility state for spectrum/animation suspension.
 * Called from Tauri main-window-visibility events (hide() doesn't trigger visibilitychange).
 */
export const setPageVisible = (visible: boolean): void => {
  isPageVisible = visible;
  if (!visible) {
    disableActiveNativeAnalysis();
    // Hidden to the tray is where a desktop session usually ends — by shutdown or
    // logout, which give the page no exit hook (see `PERIODIC_CHECKPOINT_MS`).
    void persistPlaybackNow();
    startBackgroundMonitor();
  } else if (visible) {
    reconcileForegroundBackend();
    const sound = SoundManager.getCurrentSound();
    syncNativeAnalysisState(sound, settingStore());
    if (sound) {
      checkAudioTime(sound, musicStore());
    }
    stopBackgroundMonitor();
  }
};
