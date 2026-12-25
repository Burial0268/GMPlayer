import { reactive, ref, shallowRef, onMounted, onUnmounted } from "vue";
import { getTauri } from "../core/runtime";
import {
  PLAYER_COMMUNICATION_EVENTS,
  type PlayerFullStatePayload,
  type PlayerLyricPayload,
  type PlayerSettingsPayload,
  type PlayerStatePayload,
  type PlayerTimePayload,
} from "./types";

// ── Payload Types ──────────────────────────────────────────────────────────

export type {
  PlayerFullStatePayload,
  PlayerLyricPayload,
  PlayerSettingsPayload,
  PlayerStatePayload,
  PlayerTimePayload,
} from "./types";

// ── Default Values ─────────────────────────────────────────────────────────

const defaultState: PlayerStatePayload = {
  title: "",
  artist: "",
  artistList: [],
  coverUrl: "",
  coverUrlLarge: "",
  songId: null,
  isPlaying: false,
  isLoading: false,
  isLiked: false,
  accentColor: "",
  currentTime: 0,
  duration: 0,
  volume: 0.7,
  playMode: "normal",
  mixing: false,
};

const defaultSettings: PlayerSettingsPayload = {
  lyricTimeOffset: 0,
  lyricsFontSize: 3.6,
  desktopLyricsFontSizeOffset: 0,
  lyricFont: "HarmonyOS Sans SC",
  lyricFontWeight: "normal",
  lyricLetterSpacing: "normal",
  lyricLineHeight: 1.8,
  lyricsBlur: true,
  hidePassedLines: false,
  lyricsBlock: "top",
  lyricsPosition: "left",
  showYrc: true,
  showYrcAnimation: true,
  showTransl: false,
  showRoma: false,
  springParams: {
    posX: { mass: 1, damping: 10, stiffness: 100 },
    posY: { mass: 1, damping: 15, stiffness: 100 },
    scale: { mass: 1, damping: 20, stiffness: 100 },
  },
};

const READY_RETRY_DELAYS = [150, 600, 1200, 2500, 5000] as const;
/** Slave-local extrapolation tick. Anchors from the master are sparse
 * (discontinuities + 2s heartbeat); this keeps `currentTime` live for
 * consumers without their own RAF interpolation (e.g. MiniPlayer). */
const TIME_EXTRAPOLATION_TICK_MS = 100;
/** Max believable anchor delivery latency — beyond this, treat `sentAt` as
 * unusable (clock skew / resumed-from-freeze burst) and use arrival time. */
const MAX_ANCHOR_LATENCY_MS = 2_000;
const noop = () => {};

// ── Helper ─────────────────────────────────────────────────────────────────

function emitToMain(eventName: string, payload?: unknown) {
  getTauri()?.event.emitTo("main", eventName, payload).catch(noop);
}

// ── Composable ─────────────────────────────────────────────────────────────

/**
 * Slave-side composable for Mini Player and Desktop Lyrics windows.
 * Receives state from the master (main window) via Tauri events
 * and sends commands back.
 */
export function usePlayerBridge() {
  const state = reactive<PlayerStatePayload>({ ...defaultState });
  const lyricData = shallowRef<PlayerLyricPayload | null>(null);
  const settings = reactive<PlayerSettingsPayload>({ ...defaultSettings });
  const currentTime = ref(0);
  const lyricIndex = ref(-1);

  const unlisteners: (() => void)[] = [];
  // Bumped by disconnect(): listeners still resolving from an interrupted
  // connect() must release themselves instead of pushing into the cleared
  // unlisteners array (which would orphan the Tauri subscription).
  let connectSession = 0;
  let lastAcceptedTimeSeq = 0;
  let lastAcceptedTimeSongId: number | null = null;
  // Last authoritative time anchor (already latency-compensated). The local
  // ticker extrapolates from it between the master's sparse broadcasts.
  let anchorTimeSec = 0;
  let anchorAtMs = 0;
  let extrapolationTimer: number | null = null;

  function isStaleTimePayload(payload: PlayerTimePayload): boolean {
    const seq = payload.seq ?? 0;
    return seq > 0 && lastAcceptedTimeSeq > 0 && seq <= lastAcceptedTimeSeq;
  }

  function extrapolatedTimeSec(): number {
    if (anchorAtMs <= 0) return currentTime.value;
    let time = anchorTimeSec;
    if (state.isPlaying) time += (Date.now() - anchorAtMs) / 1_000;
    if (state.duration > 0) time = Math.min(time, state.duration);
    return Math.max(0, time);
  }

  function refreshExtrapolatedTime(): void {
    const time = extrapolatedTimeSec();
    currentTime.value = time;
    state.currentTime = time;
  }

  function applyStatePayload(payload: PlayerStatePayload): void {
    const acceptedTime = currentTime.value;
    Object.assign(state, payload);
    if (
      lastAcceptedTimeSeq > 0 &&
      (payload.songId === null ||
        lastAcceptedTimeSongId === null ||
        payload.songId === lastAcceptedTimeSongId)
    ) {
      state.currentTime = acceptedTime;
    }
  }

  // Optimistic seek hold: slave seeks travel over IPC to the main window, so ticks from the
  // pre-seek anchor would snap MiniLyricPlayer / MiniProgress backwards before the reply lands.
  const SEEK_HOLD_MS = 1200;
  let pendingSeek: { target: number; sentAtMs: number; expiresAtMs: number } | null = null;

  function applyTimePayload(payload: PlayerTimePayload): void {
    if (isStaleTimePayload(payload)) return;

    let time = Number.isFinite(payload.currentTime) ? Math.max(0, payload.currentTime) : 0;
    // The anchor was exact when the master stamped `sentAt`; compensate for
    // the time it spent in the IPC/event queue so sparse anchors stay exact.
    if (payload.isPlaying && typeof payload.sentAt === "number") {
      const latencyMs = Date.now() - payload.sentAt;
      if (latencyMs > 0 && latencyMs <= MAX_ANCHOR_LATENCY_MS) {
        time += latencyMs / 1_000;
      }
    }
    if (
      typeof payload.duration === "number" &&
      Number.isFinite(payload.duration) &&
      payload.duration > 0
    ) {
      time = Math.min(time, payload.duration);
    }

    if (pendingSeek) {
      const now = Date.now();
      const songChanged =
        payload.songId !== null &&
        payload.songId !== undefined &&
        lastAcceptedTimeSongId !== null &&
        payload.songId !== lastAcceptedTimeSongId;
      const reachedTarget =
        (typeof payload.sentAt !== "number" || payload.sentAt >= pendingSeek.sentAtMs) &&
        Math.abs(time - pendingSeek.target) <= 2.5;
      if (songChanged || reachedTarget || now > pendingSeek.expiresAtMs) {
        pendingSeek = null;
      } else {
        return;
      }
    }

    anchorTimeSec = time;
    anchorAtMs = Date.now();
    currentTime.value = time;
    lyricIndex.value = payload.lyricIndex;
    state.currentTime = time;

    if (typeof payload.duration === "number" && Number.isFinite(payload.duration)) {
      state.duration = Math.max(0, payload.duration);
    }
    if (typeof payload.isPlaying === "boolean") {
      state.isPlaying = payload.isPlaying;
    }

    const seq = payload.seq ?? 0;
    if (seq > 0) lastAcceptedTimeSeq = seq;
    lastAcceptedTimeSongId = payload.songId ?? state.songId ?? lastAcceptedTimeSongId;
  }

  // ── Receive events from master ──────────────────────────────────────

  async function connect(): Promise<void> {
    const tauri = getTauri();
    if (!tauri || unlisteners.length > 0) return;
    const session = connectSession;

    // Local extrapolation between the master's sparse time anchors. Skips
    // work while hidden (consumers' RAF loops are paused then anyway) and
    // recomputes instantly on wake — anchor + wall clock stays exact no
    // matter how long the window was throttled.
    extrapolationTimer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (!state.isPlaying) return;
      refreshExtrapolatedTime();
    }, TIME_EXTRAPOLATION_TICK_MS);
    unlisteners.push(() => {
      if (extrapolationTimer !== null) {
        window.clearInterval(extrapolationTimer);
        extrapolationTimer = null;
      }
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshExtrapolatedTime();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    unlisteners.push(() => document.removeEventListener("visibilitychange", onVisibilityChange));

    // Registers an async-acquired listener, or releases it immediately when
    // disconnect() ran while the listen() call was still in flight — pushing
    // into the already-cleared array would leak the Tauri subscription.
    const track = (unlisten: () => void): void => {
      if (session !== connectSession) {
        unlisten();
        return;
      }
      unlisteners.push(unlisten);
    };

    // Player state (song metadata, playback state, etc.)
    track(
      await tauri.event.listen<PlayerStatePayload>(PLAYER_COMMUNICATION_EVENTS.state, (e) => {
        applyStatePayload(e.payload);
      }),
    );

    // Time anchors (discontinuities + low-rate heartbeat; extrapolated locally)
    track(
      await tauri.event.listen<PlayerTimePayload>(PLAYER_COMMUNICATION_EVENTS.time, (e) => {
        applyTimePayload(e.payload);
      }),
    );

    // Lyric data (once per song)
    track(
      await tauri.event.listen<PlayerLyricPayload>(PLAYER_COMMUNICATION_EVENTS.lyric, (e) => {
        lyricData.value = e.payload;
      }),
    );

    // Settings changes
    track(
      await tauri.event.listen<PlayerSettingsPayload>(PLAYER_COMMUNICATION_EVENTS.settings, (e) => {
        Object.assign(settings, e.payload);
      }),
    );

    // Full state snapshot (response to slave-window-opened)
    track(
      await tauri.event.listen<PlayerFullStatePayload>(
        PLAYER_COMMUNICATION_EVENTS.fullState,
        (e) => {
          if (isStaleTimePayload(e.payload.time)) return;
          applyStatePayload(e.payload.state);
          applyTimePayload(e.payload.time);
          if (e.payload.lyric) {
            lyricData.value = e.payload.lyric;
          }
          Object.assign(settings, e.payload.settings);
        },
      ),
    );

    if (session !== connectSession) return;

    // Notify master that we're ready
    const routePath = window.location.hash || window.location.pathname;
    const windowLabel = routePath.includes("mini-player")
      ? "mini-player"
      : routePath.includes("desktop-lyrics")
        ? "desktop-lyrics"
        : routePath.includes("taskbar-lyric")
          ? "taskbar-lyric"
          : "unknown";

    const notifyMaster = () => {
      emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveReady, { label: windowLabel });
    };

    notifyMaster();
    const retryTimers: number[] = [];
    for (const delay of READY_RETRY_DELAYS) {
      retryTimers.push(window.setTimeout(notifyMaster, delay));
    }
    unlisteners.push(() => retryTimers.forEach((timer) => window.clearTimeout(timer)));
  }

  function disconnect(): void {
    connectSession++;
    unlisteners.forEach((fn) => fn());
    unlisteners.length = 0;
  }

  // ── Send commands to master ─────────────────────────────────────────
  // Use emitTo to target the main window explicitly, since event.emit
  // in Tauri v2 only broadcasts to the current window by default.

  function playPause(): void {
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slavePlayPause, null);
  }

  function prevTrack(): void {
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slavePrevTrack, null);
  }

  function nextTrack(): void {
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveNextTrack, null);
  }

  function seek(time: number): void {
    const target = Number.isFinite(time)
      ? Math.max(0, state.duration > 0 ? Math.min(time, state.duration) : time)
      : 0;
    const now = Date.now();
    anchorTimeSec = target;
    anchorAtMs = now;
    currentTime.value = target;
    state.currentTime = target;
    pendingSeek = { target, sentAtMs: now, expiresAtMs: now + SEEK_HOLD_MS };
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveSeek, { time: target });
  }

  function setVolume(volume: number): void {
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveVolume, { volume });
  }

  function cyclePlayMode(): void {
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveCyclePlayMode, null);
  }

  function toggleLike(): void {
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveLikeSong, null);
  }

  function setLyricsFontSize(size: number): void {
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveSetLyricsFontSize, { size });
  }

  function setDesktopLyricsFontSizeOffset(offset: number): void {
    const nextOffset = Math.max(-20, Math.min(40, offset));
    settings.desktopLyricsFontSizeOffset = nextOffset;
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveSetDesktopLyricsFontSizeOffset, {
      offset: nextOffset,
    });
  }

  // ── Auto-connect lifecycle ──────────────────────────────────────────

  onMounted(() => {
    connect().catch(noop);
  });

  onUnmounted(() => {
    disconnect();
  });

  return {
    // Reactive state
    state,
    lyricData,
    settings,
    currentTime,
    lyricIndex,
    getCurrentTime: extrapolatedTimeSec,

    // Commands
    playPause,
    prevTrack,
    nextTrack,
    seek,
    setVolume,
    cyclePlayMode,
    toggleLike,
    setLyricsFontSize,
    setDesktopLyricsFontSizeOffset,

    // Lifecycle
    connect,
    disconnect,
  };
}

export type PlayerBridge = ReturnType<typeof usePlayerBridge>;
