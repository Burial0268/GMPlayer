<template>
  <main
    class="taskbar-lyric"
    :data-align="align"
    :data-orientation="orientation"
    :data-visible="isVisible"
    @contextmenu.prevent
  >
    <section
      class="taskbar-lyric__container"
      :data-align="align"
      :data-orientation="orientation"
      :data-theme="theme"
      :data-single-line="singleLine"
      @mouseenter="setHovered(true)"
      @mousemove="setHovered(true)"
      @mouseleave="setHovered(false)"
    >
      <div
        class="cover-wrapper"
        role="button"
        tabindex="0"
        :title="$t('nav.backToMain')"
        :aria-label="$t('nav.backToMain')"
        @click.stop.prevent="openMain"
        @mouseup.left.stop.prevent="openMain"
        @keydown.enter.stop.prevent="openMain"
        @keydown.space.stop.prevent="openMain"
      >
        <Transition name="cover-fade" mode="out-in">
          <img
            v-if="state.coverUrl"
            :key="state.coverUrl"
            class="cover"
            :src="state.coverUrl"
            alt=""
            draggable="false"
          />
          <div v-else key="placeholder" class="cover-placeholder" />
        </Transition>
      </div>

      <Transition name="controls">
        <div v-if="hovered" class="controls-wrapper">
          <div class="controls-panel">
            <button
              class="control-btn"
              type="button"
              :title="$t('player.controls.previous')"
              :aria-label="$t('player.controls.previous')"
              @click.stop="previous"
            >
              <IconRewind :key="`previous-${rewinds}`" class="control-icon" />
            </button>
            <button
              class="control-btn control-btn--play"
              type="button"
              :title="$t(state.isPlaying ? 'player.controls.pause' : 'player.controls.play')"
              :aria-label="$t(state.isPlaying ? 'player.controls.pause' : 'player.controls.play')"
              @click.stop="bridge.playPause()"
            >
              <IconPause v-if="state.isPlaying" class="play-icon" />
              <IconPlay v-else class="play-icon" />
            </button>
            <button
              class="control-btn"
              type="button"
              :title="$t('player.controls.next')"
              :aria-label="$t('player.controls.next')"
              @click.stop="next"
            >
              <IconForward :key="`next-${forwards}`" class="control-icon" />
            </button>
          </div>
        </div>
      </Transition>

      <div class="text-panel">
        <TransitionGroup name="line-switch" tag="div" class="line-stack">
          <div
            v-for="line in shownLines"
            :key="line.key"
            class="line-row"
            :data-role="line.role"
            :data-active="line.active"
          >
            <LyricScroll
              :text="line.text"
              :progress="lineProgress(line, timeMs)"
              :orientation="orientation"
              :align="align"
              :end-padding="SCROLL_END_PADDING"
            />
          </div>
        </TransitionGroup>
      </div>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import LyricScroll from "@/components/Lyric/LyricScroll.vue";
import IconForward from "@/components/Player/icons/IconForward.vue";
import IconPause from "@/components/Player/icons/IconPause.vue";
import IconPlay from "@/components/Player/icons/IconPlay.vue";
import IconRewind from "@/components/Player/icons/IconRewind.vue";
import "@/components/Player/icons/icon-animations.css";
import { useMediaQuery } from "@/composables/useMediaQuery";
import { hasRealLyrics } from "@/utils/LyricsProcessor";
import { isTauri, listen } from "@/utils/tauri/core/runtime";
import { usePlayerBridge } from "@/utils/tauri/player/bridge";
import { windowManager } from "@/utils/tauri/window/manager";
import { amllDisplayLines, lastBegun, lineProgress, lrcDisplayLines, songLines } from "./lines";
import { useTaskbarClock } from "./useTaskbarClock";
import { useTaskbarHover } from "./useTaskbarHover";

const LYRIC_LOOKAHEAD_MS = 300;
const SCROLL_END_PADDING = 10;
/** A taskbar thinner than this has room for one line. */
const TWO_LINES_FROM_PX = 45;

const { t } = useI18n();
const bridge = usePlayerBridge();
const { state, settings, lyricData, lyricIndex } = bridge;
const timeMs = useTaskbarClock(bridge);
const { hovered, setHovered } = useTaskbarHover(".taskbar-lyric__container");

// ── Where it stands ───────────────────────────────────────────────────

const isVisible = ref(true);
const orientation = ref<"horizontal" | "vertical">("horizontal");
const align = ref<"left" | "right">("left");
const singleLine = ref(false);
const isLight = useMediaQuery("(prefers-color-scheme: light)");
const theme = computed(() => (isLight.value ? "light" : "dark"));

function updateLayout() {
  const { innerWidth, innerHeight } = window;
  orientation.value = innerHeight > innerWidth ? "vertical" : "horizontal";
  singleLine.value = Math.min(innerWidth, innerHeight) < TWO_LINES_FROM_PX;
}

// ── What it shows ─────────────────────────────────────────────────────

const amll = computed(() =>
  hasRealLyrics(lyricData.value) ? (lyricData.value?.amllLines ?? []) : [],
);
const lrc = computed(() => (hasRealLyrics(lyricData.value) ? (lyricData.value?.lrc ?? []) : []));

/** Before the first line has begun, the one the main window names. */
const orNamed = (index: number, count: number) =>
  index < 0 && lyricIndex.value < count ? lyricIndex.value : index;
// Computed apart from the lines: these change once a line, the time once a frame.
const amllIndex = computed(() => {
  const at = timeMs.value + LYRIC_LOOKAHEAD_MS;
  return orNamed(
    lastBegun(amll.value, (line) => line.startTime, at),
    amll.value.length,
  );
});
const lrcIndex = computed(() => {
  const at = timeMs.value + LYRIC_LOOKAHEAD_MS;
  return orNamed(
    lastBegun(lrc.value, (line) => line.time * 1000, at),
    lrc.value.length,
  );
});

const lyricLines = computed(() => {
  const lines = amllDisplayLines(amll.value, amllIndex.value, settings);
  return lines.length ? lines : lrcDisplayLines(lrc.value, lrcIndex.value);
});
const metadataLines = computed(() => {
  const artist = state.artist?.trim() || "";
  // The main window's "过渡" tag: an AutoMix is playing into this song.
  const tagged = state.mixing && artist ? `${t("player.autoMixTransition")} · ${artist}` : artist;
  return songLines(state.title?.trim() || "GMPlayer", tagged);
});
const shownLines = computed(() => {
  const lines = hovered.value || !lyricLines.value.length ? metadataLines.value : lyricLines.value;
  return singleLine.value ? lines.slice(0, 1) : lines;
});

// ── Controls ──────────────────────────────────────────────────────────

/** Keys of the two icons: a new one plays its animation again. */
const rewinds = ref(0);
const forwards = ref(0);

function previous() {
  rewinds.value++;
  bridge.prevTrack();
}

function next() {
  forwards.value++;
  bridge.nextTrack();
}

let openedMainAt = 0;

/** The cover asks on `mouseup` and on `click`, whichever arrives, so one press can ask twice. */
async function openMain() {
  const now = performance.now();
  if (now - openedMainAt < 300) return;
  openedMainAt = now;
  try {
    await windowManager.focusWindow("main");
  } catch (error) {
    console.warn("[TaskbarLyrics] Could not focus main window:", error);
  }
}

const unlisteners: (() => void)[] = [];

onMounted(async () => {
  updateLayout();
  window.addEventListener("resize", updateLayout);
  if (!isTauri()) return;
  unlisteners.push(
    await listen<{ isCentered?: boolean }>("taskbar-layout-extra", (layout) => {
      align.value = layout.isCentered ? "left" : "right";
    }),
    await listen("taskbar-lyric:fade-out", () => {
      isVisible.value = false;
    }),
    await listen("taskbar-lyric:fade-in", () => {
      isVisible.value = true;
    }),
  );
});

onUnmounted(() => {
  window.removeEventListener("resize", updateLayout);
  unlisteners.forEach((unlisten) => unlisten());
});
</script>

<style lang="scss" scoped>
.taskbar-lyric {
  width: 100vw;
  height: 100vh;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  padding: 3px;
  pointer-events: none;
  overflow: hidden;
  opacity: 1;
  filter: blur(0);
  transition:
    opacity 0.35s ease,
    filter 0.35s ease;
}

.taskbar-lyric[data-visible="false"] {
  opacity: 0;
  filter: blur(8px);
}

.taskbar-lyric[data-align="right"] {
  justify-content: flex-end;
}

.taskbar-lyric[data-orientation="vertical"] {
  flex-direction: column;
  justify-content: flex-start;
  align-items: center;
}

.taskbar-lyric[data-orientation="vertical"][data-align="right"] {
  justify-content: flex-end;
}

.taskbar-lyric__container {
  --text-primary: #fff;
  --text-secondary: rgba(255, 255, 255, 0.68);
  --container-bg: rgba(146, 146, 146, 0.45);
  --cover-bg: rgba(255, 255, 255, 0.12);
  --placeholder-bg: linear-gradient(135deg, #444, #202020);
  --button-outline: rgba(255, 255, 255, 0.24);

  pointer-events: auto;
  width: max-content;
  max-width: 100%;
  height: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 4px 8px;
  box-sizing: border-box;
  border-radius: 8px;
  overflow: hidden;
  color: var(--text-primary);
  background: transparent;
  font-family:
    -apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", system-ui, "Segoe UI",
    sans-serif;
  font-size: 14px;
  font-weight: 650;
  line-height: 1.2;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.28);
  transition:
    background 0.18s ease,
    opacity var(--duration-150) ease;
}

.taskbar-lyric__container:hover {
  background: var(--container-bg);
}

.taskbar-lyric__container:active {
  opacity: 0.82;
}

.taskbar-lyric__container[data-theme="light"] {
  --text-primary: #151515;
  --text-secondary: rgba(0, 0, 0, 0.58);
  --container-bg: rgba(255, 255, 255, 0.42);
  --cover-bg: rgba(0, 0, 0, 0.06);
  --placeholder-bg: linear-gradient(135deg, #e2e2e2, #bfbfbf);
  --button-outline: rgba(0, 0, 0, 0.18);

  text-shadow: 0 1px 2px rgba(255, 255, 255, 0.3);
}

.taskbar-lyric__container[data-align="right"] {
  flex-direction: row-reverse;
}

.taskbar-lyric__container[data-orientation="vertical"] {
  width: 100%;
  height: max-content;
  max-height: 100%;
  flex-direction: column;
  justify-content: flex-start;
  padding: 8px 4px;
}

.taskbar-lyric__container[data-orientation="vertical"][data-align="right"] {
  flex-direction: column;
}

.cover-wrapper {
  position: relative;
  flex: 0 0 auto;
  height: 100%;
  aspect-ratio: 1 / 1;
  border-radius: 6px;
  overflow: hidden;
  background: var(--cover-bg);
  cursor: pointer;
  outline: none;
  transition:
    transform 0.18s ease,
    box-shadow 0.18s ease;
}

.cover-wrapper:hover {
  transform: scale(1.05);
  box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--text-primary) 55%, transparent);
}

.cover-wrapper:active {
  transform: scale(0.97);
}

.cover-wrapper:focus-visible {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--text-primary) 70%, transparent);
}

.taskbar-lyric__container[data-orientation="vertical"] .cover-wrapper {
  width: 100%;
  max-width: 64px;
  height: auto;
}

.cover,
.cover-placeholder {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.cover {
  object-fit: cover;
}

.cover-placeholder {
  background: var(--placeholder-bg);
}

.controls-wrapper {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.controls-panel {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 2px 0;
}

.taskbar-lyric__container[data-orientation="vertical"] .controls-panel {
  flex-direction: column;
  padding: 0;
}

.control-btn {
  appearance: none;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-primary);
  background: transparent;
  box-shadow: 0 0 0 1px var(--button-outline);
}

.control-btn:hover {
  background: color-mix(in srgb, var(--text-primary) 12%, transparent);
}

.control-icon {
  width: 24px;
  height: 24px;
}

.play-icon {
  width: 12px;
  height: 12px;
}

.text-panel {
  position: relative;
  flex: 1 1 auto;
  width: min(560px, max(64px, calc(100vw - 86px)));
  max-width: min(560px, max(64px, calc(100vw - 86px)));
  min-width: 0;
  overflow: hidden;
  -webkit-mask-image: linear-gradient(
    to right,
    transparent 0,
    #000 5px,
    #000 calc(100% - 5px),
    transparent 100%
  );
  mask-image: linear-gradient(
    to right,
    transparent 0,
    #000 5px,
    #000 calc(100% - 5px),
    transparent 100%
  );
}

.taskbar-lyric__container[data-single-line="true"] .text-panel {
  width: min(560px, max(48px, calc(100vw - 58px)));
  max-width: min(560px, max(48px, calc(100vw - 58px)));
}

.taskbar-lyric__container[data-orientation="vertical"] .text-panel {
  width: 100%;
  max-width: 100%;
  height: min(360px, max(64px, calc(100vh - 96px)));
  max-height: min(360px, max(64px, calc(100vh - 96px)));
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 5px,
    #000 calc(100% - 5px),
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 5px,
    #000 calc(100% - 5px),
    transparent 100%
  );
}

.line-stack {
  position: relative;
  min-width: 0;
  min-height: 1.2em;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.taskbar-lyric__container[data-orientation="vertical"] .line-stack {
  height: 100%;
  min-height: 0;
  flex-direction: row-reverse;
  align-items: center;
  justify-content: center;
}

.line-row {
  width: 100%;
  min-width: 0;
  height: 1.2em;
  display: flex;
  align-items: center;
  overflow: hidden;
  color: var(--text-primary);
  transition:
    color 0.22s ease,
    opacity 0.22s ease,
    transform 0.24s ease;
}

.line-row[data-role="secondary"] {
  color: var(--text-secondary);
  font-size: 0.82em;
}

.line-row[data-active="false"] {
  opacity: 0.88;
}

.taskbar-lyric__container[data-align="right"] .line-row {
  justify-content: flex-end;
  text-align: right;
}

.taskbar-lyric__container[data-orientation="vertical"] .line-row {
  width: 1.2em;
  height: 100%;
  align-items: flex-start;
  justify-content: center;
}

.cover-fade-enter-active,
.cover-fade-leave-active {
  transition: opacity 0.18s ease;
}

.cover-fade-enter-from,
.cover-fade-leave-to,
.controls-enter-from,
.controls-leave-to,
.line-switch-enter-from,
.line-switch-leave-to {
  opacity: 0;
}

.controls-enter-active,
.controls-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.18s ease;
}

.controls-enter-from,
.controls-leave-to {
  transform: translateX(-8px);
}

.taskbar-lyric__container[data-align="right"] .controls-enter-from,
.taskbar-lyric__container[data-align="right"] .controls-leave-to {
  transform: translateX(8px);
}

.taskbar-lyric__container[data-orientation="vertical"] .controls-enter-from,
.taskbar-lyric__container[data-orientation="vertical"] .controls-leave-to {
  transform: translateY(-8px);
}

.line-switch-enter-active,
.line-switch-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.22s ease,
    filter 0.22s ease;
}

.line-switch-enter-from {
  transform: translateY(0.8em);
  filter: blur(3px);
}

.line-switch-leave-to {
  transform: translateY(-0.5em);
  filter: blur(3px);
}

.taskbar-lyric__container[data-orientation="vertical"] .line-switch-enter-from {
  transform: translateX(-0.8em);
}

.taskbar-lyric__container[data-orientation="vertical"] .line-switch-leave-to {
  transform: translateX(0.5em);
}
</style>
