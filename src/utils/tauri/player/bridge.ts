import { reactive, ref, shallowRef, onMounted, onUnmounted } from "vue";
import { getTauri } from "../core/runtime";
import { createBridgeClock } from "./bridgeClock";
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
const noop = () => {};

// ── Helper ─────────────────────────────────────────────────────────────────

function emitToMain(eventName: string, payload?: unknown) {
  getTauri()?.event.emitTo("main", eventName, payload).catch(noop);
}

const windowLabel = () => {
  const route = window.location.hash || window.location.pathname;
  return (
    ["mini-player", "desktop-lyrics", "taskbar-lyric"].find((l) => route.includes(l)) ?? "unknown"
  );
};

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
  /** Whether the song's time runs. `state.isPlaying` is what the buttons show, also in a stall. */
  const isRunning = ref(false);
  const clock = createBridgeClock(() => state);

  const cleanups: (() => void)[] = [];
  // Bumped by disconnect(): listeners still resolving from an interrupted
  // connect() must release themselves instead of pushing into the cleared
  // cleanups array (which would orphan the Tauri subscription).
  let connectSession = 0;

  const showTime = (time: number) => {
    currentTime.value = time;
    state.currentTime = time;
  };
  /** The clock's own time, which is not reactive; the shown one is, and tells a watcher of a seek. */
  const getCurrentTime = () => {
    const shown = currentTime.value;
    return clock.now() ?? shown;
  };

  const applyState = (payload: PlayerStatePayload) => {
    const acceptedTime = currentTime.value;
    Object.assign(state, payload);
    if (clock.outranks(payload.songId)) state.currentTime = acceptedTime;
  };

  const applyTime = (payload: PlayerTimePayload) => {
    const time = clock.accept(payload);
    isRunning.value = clock.isRunning();
    if (time === null) return;
    showTime(time);
    lyricIndex.value = payload.lyricIndex;
    if (typeof payload.duration === "number" && Number.isFinite(payload.duration))
      state.duration = Math.max(0, payload.duration);
    if (typeof payload.isPlaying === "boolean") state.isPlaying = payload.isPlaying;
  };

  const applyFullState = (payload: PlayerFullStatePayload) => {
    if (clock.isStale(payload.time)) return;
    applyState(payload.state);
    applyTime(payload.time);
    if (payload.lyric) lyricData.value = payload.lyric;
    Object.assign(settings, payload.settings);
  };

  // Local extrapolation between the master's sparse time anchors. Skips
  // work while hidden (consumers' RAF loops are paused then anyway) and
  // recomputes instantly on wake — anchor + wall clock stays exact no
  // matter how long the window was throttled.
  const runClock = () => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && isRunning.value) showTime(getCurrentTime());
    }, TIME_EXTRAPOLATION_TICK_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") showTime(getCurrentTime());
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    cleanups.push(() => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    });
  };

  const announce = () => {
    const label = windowLabel();
    const notifyMaster = () => emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveReady, { label });
    notifyMaster();
    const retries = READY_RETRY_DELAYS.map((delay) => window.setTimeout(notifyMaster, delay));
    cleanups.push(() => retries.forEach((timer) => window.clearTimeout(timer)));
  };

  async function connect(): Promise<void> {
    const tauri = getTauri();
    if (!tauri || cleanups.length > 0) return;
    const session = connectSession;
    runClock();

    const listen = async <T>(name: string, apply: (payload: T) => void) => {
      const unlisten = await tauri.event.listen<T>(name, (e) => apply(e.payload));
      // disconnect() ran while the call was still in flight: pushing into the
      // already-cleared array would leak the Tauri subscription.
      if (session === connectSession) cleanups.push(unlisten);
      else unlisten();
    };
    // Song metadata, playback state, etc.
    await listen(PLAYER_COMMUNICATION_EVENTS.state, applyState);
    // Discontinuities + low-rate heartbeat; extrapolated locally.
    await listen(PLAYER_COMMUNICATION_EVENTS.time, applyTime);
    // Once per song.
    await listen<PlayerLyricPayload>(PLAYER_COMMUNICATION_EVENTS.lyric, (payload) => {
      lyricData.value = payload;
    });
    await listen<PlayerSettingsPayload>(PLAYER_COMMUNICATION_EVENTS.settings, (payload) => {
      Object.assign(settings, payload);
    });
    // The answer to `announce`.
    await listen(PLAYER_COMMUNICATION_EVENTS.fullState, applyFullState);

    if (session === connectSession) announce();
  }

  function disconnect(): void {
    connectSession++;
    cleanups.forEach((clean) => clean());
    cleanups.length = 0;
  }

  // Use emitTo to target the main window explicitly, since event.emit
  // in Tauri v2 only broadcasts to the current window by default.
  const send = (name: string) => () => emitToMain(name, null);

  const seek = (time: number) => {
    const target = clock.seek(time);
    showTime(target);
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveSeek, { time: target });
  };

  const setDesktopLyricsFontSizeOffset = (wanted: number) => {
    const offset = Math.max(-20, Math.min(40, wanted));
    settings.desktopLyricsFontSizeOffset = offset;
    emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveSetDesktopLyricsFontSizeOffset, { offset });
  };

  onMounted(() => {
    connect().catch(noop);
  });
  onUnmounted(disconnect);

  return {
    // Reactive state
    state,
    lyricData,
    settings,
    currentTime,
    lyricIndex,
    isRunning,
    getCurrentTime,

    // Commands
    playPause: send(PLAYER_COMMUNICATION_EVENTS.slavePlayPause),
    prevTrack: send(PLAYER_COMMUNICATION_EVENTS.slavePrevTrack),
    nextTrack: send(PLAYER_COMMUNICATION_EVENTS.slaveNextTrack),
    cyclePlayMode: send(PLAYER_COMMUNICATION_EVENTS.slaveCyclePlayMode),
    toggleLike: send(PLAYER_COMMUNICATION_EVENTS.slaveLikeSong),
    seek,
    setVolume: (volume: number) => emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveVolume, { volume }),
    setLyricsFontSize: (size: number) =>
      emitToMain(PLAYER_COMMUNICATION_EVENTS.slaveSetLyricsFontSize, { size }),
    setDesktopLyricsFontSizeOffset,

    // Lifecycle
    connect,
    disconnect,
  };
}

export type PlayerBridge = ReturnType<typeof usePlayerBridge>;
