<template>
  <div
    class="desktop-lyric"
    :class="{
      locked: isLocked,
      hovered: showHeader,
      'temp-unlocked': isTempUnlocked,
      'no-animation': !animated,
      'passed-through': passedThrough,
      'mouse-by-region': mouseByRegion,
    }"
    :style="{ '--arm-delay': `${armDelay}ms` }"
    @mousemove="onMouseMove"
    @mouseleave="onMouseLeave"
    @pointerdown="onPointerDown"
    @contextmenu.prevent
  >
    <LyricHeader
      ref="header"
      :locked="isLocked"
      :title="state.title"
      :is-playing="state.isPlaying"
      :resting-on="restingOn"
      @action="(id) => actions[id]()"
      @mouseenter="onHeaderEnter"
      @mouseleave="onHeaderLeave"
    />

    <div class="lyric-area">
      <LyricRows
        v-if="hasLyrics"
        :rows="layout.rows"
        :time-ms="timeMs"
        :text-style="textStyle"
        :sub-font-size="layout.subFontSize"
        :align="align"
        :by-word="settings.showYrc"
        :animated="animated"
      />
      <!-- Keyed: a notice that takes the title's place comes in anew. -->
      <div v-else :key="emptyNoticeKey ? 'notice' : 'song'" class="no-lyrics" :style="textStyle">
        <span class="song-title">{{
          emptyNoticeKey ? $t(emptyNoticeKey) : state.title || $t("desktopLyrics.noLyrics")
        }}</span>
        <!-- The main window's "过渡" tag: an AutoMix is playing into this song. -->
        <span v-if="!emptyNoticeKey && state.artist" class="artist-name">{{
          state.mixing ? `${$t("player.autoMixTransition")} · ${state.artist}` : state.artist
        }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from "vue";
import { getLyricEmptyNoticeKey, isLyricsPending } from "@/utils/LyricsProcessor";
import { listen } from "@/utils/tauri/core/runtime";
import { usePlayerBridge } from "@/utils/tauri/player/bridge";
import { CONTROLS, startWindowDrag } from "@/utils/tauri/window/drag";
import { windowManager } from "@/utils/tauri/window/manager";
import { lyricFontStack } from "@/utils/ui/fontStack";
import LyricHeader, { type HeaderAction } from "./LyricHeader.vue";
import LyricRows from "./LyricRows.vue";
import { useLock } from "./useLock";
import { useLyricRows } from "./useLyricRows";

const bridge = usePlayerBridge();
const { state, settings } = bridge;

const windowHeight = ref(window.innerHeight);
const { hasLyrics, timeMs, fontSize, resizeFont, layout } = useLyricRows(bridge, windowHeight);

const header = useTemplateRef("header");
const {
  isLocked,
  showHeader,
  isTempUnlocked,
  restingOn,
  passedThrough,
  mouseByRegion,
  armDelay,
  lock,
  unlock,
  onMouseMove,
  onMouseLeave,
  onHeaderEnter,
  onHeaderLeave,
} = useLock(() => header.value?.$el);

const actions: Record<HeaderAction, () => void> = {
  prev: bridge.prevTrack,
  play: bridge.playPause,
  next: bridge.nextTrack,
  smaller: () => resizeFont(-1),
  larger: () => resizeFont(1),
  lock,
  unlock,
  close: () => windowManager.closeWindow("desktop-lyrics"),
};

const onPointerDown = (event: PointerEvent) => {
  if (!isLocked.value) startWindowDrag(event, CONTROLS);
};

const animated = computed(() => settings.showYrcAnimation !== false);
const align = computed(() =>
  settings.lyricsPosition === "left" || settings.lyricsPosition === "right"
    ? settings.lyricsPosition
    : "center",
);
const emptyNoticeKey = computed(() =>
  state.isLoading || isLyricsPending(bridge.lyricData.value)
    ? null
    : getLyricEmptyNoticeKey(bridge.lyricData.value),
);
const textStyle = computed(() => ({
  fontSize: `${fontSize.value}px`,
  fontWeight: settings.lyricFontWeight || "bold",
  fontFamily: lyricFontStack(settings.lyricFont),
  letterSpacing: settings.lyricLetterSpacing || "normal",
  "--active-color": state.accentColor ? `rgb(${state.accentColor})` : "rgb(255, 255, 255)",
}));

let unlistenResized: (() => void) | undefined;
onMounted(async () => {
  unlistenResized = await listen<[number, number]>("desktop-lyrics-resized", (size) => {
    if (Array.isArray(size)) windowHeight.value = size[1] / (window.devicePixelRatio || 1);
    // Tauri resizes an undecorated window through a child window over its edges, so the page
    // saw a `mouseleave` as the drag began: show the bounds while they change.
    onMouseMove();
  });
});
onUnmounted(() => unlistenResized?.());
</script>

<style lang="scss" scoped>
.desktop-lyric {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  padding: 12px;
  overflow: hidden;
  border-radius: 12px;
  color: #fff;
  cursor: default;
  user-select: none;
  background: transparent;
  transition: background-color var(--duration-300) ease;

  &.hovered:not(.locked) {
    background-color: rgba(0, 0, 0, 0.6);
  }
}

.lyric-area {
  position: relative;
  z-index: 1;
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 0 8px;
  box-sizing: border-box;
  pointer-events: none;
}

.no-lyrics {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
  pointer-events: none;
  animation: fadeIn var(--duration-500) ease;
}

@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.song-title {
  color: rgba(255, 255, 255, 0.95);
  text-shadow:
    -1px -1px 0 rgba(0, 0, 0, 0.85),
    1px -1px 0 rgba(0, 0, 0, 0.85),
    -1px 1px 0 rgba(0, 0, 0, 0.85),
    1px 1px 0 rgba(0, 0, 0, 0.85),
    0 0 1px rgba(0, 0, 0, 0.9),
    0 2px 8px rgba(0, 0, 0, 0.5);
  letter-spacing: 0.02em;
}

.artist-name {
  font-size: 14px;
  font-weight: 400;
  color: rgba(255, 255, 255, 0.75);
  text-shadow:
    -1px -1px 0 rgba(0, 0, 0, 0.6),
    1px -1px 0 rgba(0, 0, 0, 0.6),
    -1px 1px 0 rgba(0, 0, 0, 0.6),
    1px 1px 0 rgba(0, 0, 0, 0.6),
    0 1px 4px rgba(0, 0, 0, 0.4);
}
</style>
