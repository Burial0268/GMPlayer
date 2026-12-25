<template>
  <div
    ref="popup"
    :class="[
      'tray-popup',
      { 'native-effect': isWindows || isMac, 'windows-light-acrylic': isWindows },
    ]"
  >
    <button
      class="song-section"
      type="button"
      :title="state.title || 'GMPlayer'"
      @click="showMainWindow"
    >
      <img class="cover" :src="state.coverUrl || '/images/pic/default.png'" alt="" />
      <span class="song-text">
        <span class="title">{{ state.title || "GMPlayer" }}</span>
        <span class="artist">{{ state.artist }}</span>
      </span>
    </button>

    <div class="divider"></div>

    <div class="controls">
      <button
        v-for="{ id, label, icon, size, event } in controls"
        :key="id"
        :class="['ctrl-btn', { play: id === 'play', liked: id === 'like' && state.isLiked }]"
        type="button"
        :title="label"
        :aria-label="label"
        @click="emit(event, null)"
      >
        <svg viewBox="0 0 24 24" :width="size" :height="size" fill="currentColor">
          <path :d="ICONS[icon]" />
        </svg>
      </button>
    </div>

    <div class="volume-row">
      <button
        class="volume-icon"
        type="button"
        :title="volumeTitle"
        :aria-label="volumeTitle"
        @click="setVolume(state.volume > 0 ? 0 : volumeBeforeMute)"
      >
        <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor">
          <path :d="ICONS[volumeIcon]" />
        </svg>
      </button>
      <BouncingSlider
        class="volume-slider"
        :value="state.volume"
        :min="0"
        :max="1"
        :change-on-drag="true"
        @update:value="setVolume"
      />
      <span class="volume-value">{{ volumePercent }}%</span>
    </div>

    <div class="divider"></div>

    <div class="menu-section">
      <template v-for="{ id, label, note, open } in WINDOWS" :key="id">
        <button
          v-if="id !== 'taskbarLyrics' || showTaskbarLyricsEntry"
          :class="['menu-item', { taskbar: note }]"
          type="button"
          @click="open"
        >
          <svg class="mi-icon" viewBox="0 0 24 24" fill="currentColor"><path :d="ICONS[id]" /></svg>
          <span v-if="note">
            <span class="menu-title">{{ label }}</span>
            <span class="menu-subtitle">{{ note }}</span>
          </span>
          <span v-else>{{ label }}</span>
        </button>
      </template>
    </div>

    <div class="divider"></div>

    <button class="menu-item quit" type="button" @click="invoke('quit_app')">
      <svg class="mi-icon" viewBox="0 0 24 24" fill="currentColor"><path :d="ICONS.quit" /></svg>
      <span>{{ t.quit }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  useTemplateRef,
  watch,
} from "vue";
import BouncingSlider from "@/components/Player/BouncingSlider.vue";
import { isMac, isWindows } from "@/utils/app/platform";
import { emit, invoke, isTauri, isWindowsTauri, listen } from "@/utils/tauri/core/runtime";
import type { PlayerStatePayload } from "@/utils/tauri/player/types";
import { ICONS } from "./icons";
import { t } from "./texts";

type PlayMode = PlayerStatePayload["playMode"];
type Icon = keyof typeof ICONS;

const state = reactive({
  title: "",
  artist: "",
  coverUrl: "",
  isPlaying: false,
  isLiked: false,
  volume: 0.7,
  playMode: "normal" as PlayMode,
});

// ── Song controls ─────────────────────────────────────────────────────

const controls = computed<{ id: string; label: string; icon: Icon; size: number; event: string }[]>(
  () => [
    {
      id: "like",
      label: state.isLiked ? t.unlike : t.like,
      icon: state.isLiked ? "liked" : "unliked",
      size: 18,
      event: "tray-like-song",
    },
    { id: "previous", label: t.previous, icon: "previous", size: 20, event: "tray-prev-track" },
    {
      id: "play",
      label: state.isPlaying ? t.pause : t.play,
      icon: state.isPlaying ? "pause" : "play",
      size: 26,
      event: "tray-play-pause",
    },
    { id: "next", label: t.next, icon: "next", size: 20, event: "tray-next-track" },
    {
      id: "mode",
      label: t[state.playMode],
      icon: state.playMode,
      size: 18,
      event: "tray-cycle-play-mode",
    },
  ],
);

let volumeBeforeMute = 0.7;
const volumePercent = computed(() => Math.round(state.volume * 100));
const volumeTitle = computed(() => `${t.volume} ${volumePercent.value}%`);
const volumeIcon = computed<Icon>(() => {
  if (state.volume <= 0) return "muted";
  return state.volume < 0.5 ? "low" : "high";
});

function showVolume(volume: number) {
  state.volume = Math.max(0, Math.min(1, volume));
  if (state.volume > 0) volumeBeforeMute = state.volume;
}

function setVolume(volume: number) {
  showVolume(volume);
  void emit("slave-volume", { volume: state.volume });
}

// ── Windows ───────────────────────────────────────────────────────────

const openWindow = (label: string) => () => void invoke("create_window", { label });
const showMainWindow = () => void invoke("show_window", { label: "main" });
const WINDOWS: { id: Icon; label: string; note?: string; open: () => void }[] = [
  { id: "main", label: t.openMain, open: showMainWindow },
  { id: "miniPlayer", label: t.miniPlayer, open: openWindow("mini-player") },
  { id: "desktopLyrics", label: t.desktopLyrics, open: openWindow("desktop-lyrics") },
  {
    id: "taskbarLyrics",
    label: t.taskbarLyrics,
    note: t.windowsOnly,
    open: () => void invoke("plugin:taskbar-lyric|open_taskbar_lyric"),
  },
  { id: "settings", label: t.settings, open: openWindow("settings") },
];

const showTaskbarLyricsEntry = ref(false);

function taskbarLyricsEnabled() {
  try {
    return JSON.parse(localStorage.getItem("settingData") ?? "{}").taskbarLyrics !== false;
  } catch {
    return true;
  }
}

/** The page may be asleep while the setting changes, so it is read again at each opening. */
function refresh() {
  showTaskbarLyricsEntry.value = isWindowsTauri() && taskbarLyricsEnabled();
  fitWindow();
}

// ── The window is as large as the page ────────────────────────────────

const popup = useTemplateRef<HTMLElement>("popup");
let fitFrame = 0;

function fitWindow() {
  cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(async () => {
    await nextTick();
    const el = popup.value;
    if (!el || !isTauri()) return;
    invoke("update_tray_popup_layout", {
      width: Math.ceil(el.offsetWidth || 260),
      height: Math.ceil(Math.max(el.offsetHeight, el.scrollHeight)),
    }).catch((error) => console.warn("[TrayPopup] Failed to update layout:", error));
  });
}

watch(showTaskbarLyricsEntry, fitWindow);

// ── State from the main window ────────────────────────────────────────

const unlisteners: Array<() => void> = [];

const preventDefault = (event: Event) => event.preventDefault();
const preventRefresh = (event: KeyboardEvent) => {
  if (event.key === "F5") event.preventDefault();
};
const onStorage = (event: StorageEvent) => {
  if (!event.key || event.key === "settingData") refresh();
};

onMounted(async () => {
  document.addEventListener("contextmenu", preventDefault);
  document.addEventListener("keydown", preventRefresh);
  window.addEventListener("storage", onStorage);
  refresh();

  if (!isTauri()) return;

  let gotState = false;
  const onState = (next?: Partial<PlayerStatePayload>) => {
    if (!next) return;
    gotState = true;
    state.title = next.title || "";
    state.artist = next.artist || "";
    state.coverUrl = next.coverUrl || "";
    state.isPlaying = Boolean(next.isPlaying);
    state.isLiked = Boolean(next.isLiked);
    if (typeof next.volume === "number") showVolume(next.volume);
    if (next.playMode) state.playMode = next.playMode;
  };
  unlisteners.push(
    await listen<PlayerStatePayload>("player-state-update", onState),
    // Sent by the main window in response to the handshake below.
    await listen<{ state?: PlayerStatePayload }>("player-full-state", (full) =>
      onState(full?.state),
    ),
    await listen("tray-popup-opened", refresh),
  );

  // Ask the master for state instead of waiting to be pushed. The other sync
  // paths are one-shot pushes fired at *show* time (`tray-popup-opened` →
  // master → `player-state-update`), which a page still loading — the
  // pre-created popup on a fast first click — misses because its listeners are
  // not registered yet. Pulling on mount covers that. Safe to reuse the slave
  // handshake: the master's `markContentWindowOpen` filters on
  // `isContentWindowLabel`, so this cannot pollute the 30 Hz content-broadcast set.
  const requestState = () => {
    void emit("slave-window-opened", { label: "tray-popup" });
  };
  requestState();
  const retryTimers = [150, 600, 1500].map((delay) =>
    window.setTimeout(() => {
      if (!gotState) requestState();
    }, delay),
  );
  unlisteners.push(() => retryTimers.forEach((timer) => window.clearTimeout(timer)));
});

onBeforeUnmount(() => {
  cancelAnimationFrame(fitFrame);
  document.removeEventListener("contextmenu", preventDefault);
  document.removeEventListener("keydown", preventRefresh);
  window.removeEventListener("storage", onStorage);
  unlisteners.forEach((unlisten) => unlisten());
});
</script>

<style lang="scss" scoped>
.tray-popup {
  width: 260px;
  height: auto;
  background: var(--popup-bg);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border: 1px solid var(--popup-border);
  color: var(--text-primary);
  font-family:
    "HarmonyOS_Regular",
    "Segoe UI",
    system-ui,
    -apple-system,
    sans-serif;
  display: flex;
  flex-direction: column;
  padding: 8px 0;
  overflow: hidden;

  --popup-bg: rgba(245, 245, 245, 0.92);
  --popup-border: rgba(0, 0, 0, 0.06);
  --text-primary: rgba(30, 30, 30, 0.88);
  --text-secondary: rgba(30, 30, 30, 0.5);
  --icon-color: rgba(30, 30, 30, 0.55);
  --divider: rgba(0, 0, 0, 0.06);
  --hover-bg: rgba(0, 0, 0, 0.04);
  --ctrl-hover-bg: rgba(0, 0, 0, 0.06);
  --ctrl-play-bg: rgba(0, 0, 0, 0.06);
  --ctrl-play-hover: rgba(0, 0, 0, 0.1);
  --cover-bg: rgba(0, 0, 0, 0.04);
  --quit-hover: rgba(220, 50, 50, 0.08);
  --quit-color: rgba(180, 40, 40, 0.75);
  --slider-track: rgba(0, 0, 0, 0.1);
  --slider-thumb: rgba(30, 30, 30, 0.78);

  // macOS Effect::HudWindow (and non-native dark fallback) renders a dark surface in OS dark mode.
  // Windows applies a fixed light Acrylic tint (`Color(240, 240, 240, 200)` in window/manager.rs),
  // so keep dark foreground tokens there.
  @media (prefers-color-scheme: dark) {
    &:not(.windows-light-acrylic) {
      --popup-bg: rgba(32, 32, 36, 0.92);
      --popup-border: rgba(255, 255, 255, 0.1);
      --text-primary: rgba(245, 245, 247, 0.92);
      --text-secondary: rgba(245, 245, 247, 0.6);
      --icon-color: rgba(245, 245, 247, 0.72);
      --divider: rgba(255, 255, 255, 0.1);
      --hover-bg: rgba(255, 255, 255, 0.08);
      --ctrl-hover-bg: rgba(255, 255, 255, 0.12);
      --ctrl-play-bg: rgba(255, 255, 255, 0.12);
      --ctrl-play-hover: rgba(255, 255, 255, 0.18);
      --cover-bg: rgba(255, 255, 255, 0.08);
      --quit-hover: rgba(255, 90, 95, 0.16);
      --quit-color: rgba(255, 118, 124, 0.92);
      --slider-track: rgba(255, 255, 255, 0.16);
      --slider-thumb: rgba(245, 245, 247, 0.88);
    }
  }

  &.native-effect {
    background: transparent;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}

.song-section,
.ctrl-btn,
.volume-icon,
.menu-item {
  border: none;
  font: inherit;
}

.song-section {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 46px;
  padding: 4px 14px 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition: background var(--duration-150) var(--ease-out);

  &:hover {
    background: var(--hover-bg);

    .title {
      text-decoration: underline;
    }
  }
}

.cover {
  width: 36px;
  height: 36px;
  border-radius: var(--radius-sm);
  object-fit: cover;
  flex-shrink: 0;
  background: var(--cover-bg);
}

.song-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.title,
.artist {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
}

.title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.3;
}

.artist {
  min-height: 14px;
  font-size: 11px;
  color: var(--text-secondary);
  line-height: 1.3;
}

.divider {
  height: 1px;
  background: var(--divider);
  margin: 5px 12px;
  flex-shrink: 0;
}

.controls {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 4px 14px;
}

.ctrl-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--text-primary);
  cursor: pointer;
  padding: 6px;
  border-radius: 50%;
  transition: all var(--duration-150) var(--ease-out);

  &:hover {
    background: var(--ctrl-hover-bg);
  }

  &:active {
    transform: scale(0.92);
  }

  &.play {
    background: var(--ctrl-play-bg);
    padding: 8px;

    &:hover {
      background: var(--ctrl-play-hover);
    }
  }

  &.liked {
    color: #ff4081;
  }
}

.volume-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) 34px;
  align-items: center;
  gap: 8px;
  padding: 5px 14px 3px;
}

.volume-icon {
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: transparent;
  color: var(--icon-color);
  cursor: pointer;

  &:hover {
    background: var(--ctrl-hover-bg);
    color: var(--text-primary);
  }
}

.volume-slider {
  width: 100%;
  min-height: 24px;
  --bouncing-slider-icon-gap: 0;

  :deep(.inner) {
    border-radius: var(--radius-pill);
    background-color: var(--slider-track);
  }

  :deep(.thumb) {
    background-color: var(--slider-thumb);
    opacity: 0.72;
  }
}

.volume-value {
  font-size: 11px;
  color: var(--text-secondary);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.menu-section {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 30px;
  padding: 0 14px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition: background var(--duration-150) var(--ease-out);
  flex-shrink: 0;

  &:hover {
    background: var(--hover-bg);
  }

  .mi-icon {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    color: var(--icon-color);
  }

  span {
    min-width: 0;
    flex: 1;
    font-size: 13px;
    color: var(--text-primary);
    text-align: left;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &.taskbar {
    height: 36px;

    > span {
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .menu-title {
      line-height: 15px;
    }

    .menu-subtitle {
      font-size: 10px;
      line-height: 12px;
      color: var(--text-secondary);
    }
  }

  &.quit:hover {
    background: var(--quit-hover);
  }

  &.quit .mi-icon,
  &.quit span {
    color: var(--quit-color);
  }
}
</style>
