<template>
  <div
    class="desktop-lyric"
    :class="{
      locked: isLocked,
      hovered: isHovering,
      'temp-unlocked': isTempUnlocked,
      'no-animation': !animationsEnabled,
      'passed-through': passedThrough,
      'mouse-by-region': mouseByRegion,
    }"
    :style="{ '--arm-delay': `${mouseByRegion ? 0 : ARM_DELAY_MS}ms` }"
    @mousemove="onMouseMove"
    @mouseleave="onMouseLeave"
    @pointerdown="handleWindowDrag"
    @contextmenu.prevent
  >
    <!-- Header bar -->
    <div
      ref="headerRef"
      class="header"
      @mouseenter="isHeaderHovering = true"
      @mouseleave="onHeaderLeave"
    >
      <template v-if="!isLocked">
        <div class="header-left">
          <span class="song-name" :title="state.title">
            {{ state.title || $t("desktopLyrics.noLyrics") }}
          </span>
        </div>
        <div class="header-center">
          <button
            class="ctrl-btn"
            @pointerdown.stop
            @click="bridge.prevTrack()"
            :title="$t('desktopLyrics.prev')"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" />
            </svg>
          </button>
          <button
            class="ctrl-btn play-btn"
            @pointerdown.stop
            @click="bridge.playPause()"
            :title="$t('desktopLyrics.playPause')"
          >
            <svg
              v-if="state.isPlaying"
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="currentColor"
            >
              <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
            </svg>
            <svg v-else viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
              <path d="M8 5v14l11-7z" />
            </svg>
          </button>
          <button
            class="ctrl-btn"
            @pointerdown.stop
            @click="bridge.nextTrack()"
            :title="$t('desktopLyrics.next')"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" />
            </svg>
          </button>
        </div>
        <div class="header-right">
          <button
            class="ctrl-btn font-btn"
            @pointerdown.stop
            @click="decreaseFontSize"
            :title="$t('desktopLyrics.smaller')"
          >
            A<span class="font-sign">-</span>
          </button>
          <button
            class="ctrl-btn font-btn"
            @pointerdown.stop
            @click="increaseFontSize"
            :title="$t('desktopLyrics.larger')"
          >
            A<span class="font-sign">+</span>
          </button>
          <button
            class="ctrl-btn lock-btn"
            @pointerdown.stop
            @click="toggleLock"
            :title="$t('desktopLyrics.lock')"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
              <path
                d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1s3.1 1.39 3.1 3.1v2z"
              />
            </svg>
          </button>
          <button
            class="ctrl-btn"
            @pointerdown.stop
            @click="handleClose"
            :title="$t('desktopLyrics.close')"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
              <path
                d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
              />
            </svg>
          </button>
        </div>
      </template>
      <template v-else>
        <div class="header-left locked-info">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
            <path
              d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1s3.1 1.39 3.1 3.1v2z"
            />
          </svg>
          <span class="locked-label">{{ $t("desktopLyrics.locked") }}</span>
        </div>
        <div class="header-center">
          <button
            class="ctrl-btn"
            :class="{ resting: restingOn === 'prev' }"
            data-hit="prev"
            type="button"
            :title="$t('player.controls.previous')"
            :aria-label="$t('player.controls.previous')"
            @pointerdown.stop
            @click="bridge.prevTrack()"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" />
            </svg>
          </button>
          <button
            class="ctrl-btn play-btn"
            :class="{ resting: restingOn === 'play' }"
            data-hit="play"
            type="button"
            :title="$t(state.isPlaying ? 'player.controls.pause' : 'player.controls.play')"
            :aria-label="$t(state.isPlaying ? 'player.controls.pause' : 'player.controls.play')"
            @pointerdown.stop
            @click="bridge.playPause()"
          >
            <svg
              v-if="state.isPlaying"
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="currentColor"
            >
              <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
            </svg>
            <svg v-else viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
              <path d="M8 5v14l11-7z" />
            </svg>
          </button>
          <button
            class="ctrl-btn"
            :class="{ resting: restingOn === 'next' }"
            data-hit="next"
            type="button"
            :title="$t('player.controls.next')"
            :aria-label="$t('player.controls.next')"
            @pointerdown.stop
            @click="bridge.nextTrack()"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" />
            </svg>
          </button>
        </div>
        <div class="header-right">
          <button
            class="ctrl-btn unlock-btn"
            :class="{ resting: restingOn === 'unlock' }"
            data-hit="unlock"
            @pointerdown.stop
            @click="handleUnlock"
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
              <path
                d="M12 17c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm6-9h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6h1.9c0-1.71 1.39-3.1 3.1-3.1s3.1 1.39 3.1 3.1v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm0 12H6V10h12v10z"
              />
            </svg>
            {{ $t("desktopLyrics.unlock") }}
          </button>
        </div>
      </template>
    </div>

    <!-- Lyric content -->
    <div class="lyric-area" :class="{ 'no-animation': !animationsEnabled }">
      <TransitionGroup
        v-if="displayState === 'hasLyrics'"
        :name="animationsEnabled ? 'lyric-slide' : ''"
        tag="div"
        class="lyric-container"
        :class="positionClass"
      >
        <div
          v-for="(line, row) in lyricRows.rows"
          :key="line.key"
          class="lyric-line"
          :class="{
            current: line.isLit,
            interlude: line.isInterlude,
            title: line.isTitle,
            hidden: line.hidden,
          }"
          :style="getLineStyle(line, row)"
        >
          <div class="lyric-inner" :style="getLyricTextStyle(line)">
            <div
              v-if="line.dots"
              class="interlude-dots"
              :style="{ opacity: line.dots.opacity, transform: `scale(${line.dots.scale})` }"
            >
              <span
                v-for="(opacity, di) in line.dots.dots"
                :key="di"
                class="interlude-dot"
                :style="{ opacity }"
              />
            </div>
            <LyricScroll
              v-else
              class="lyric-scroll-line"
              :style="{ transform: `scale(${getLineScale(line)})` }"
              :text="line.text"
              :progress="lineScrollProgress(line)"
              :align="scrollAlign"
              :end-padding="DESKTOP_SCROLL_END_PADDING"
            >
              <template v-if="shouldRenderWordProgress(line)">
                <span
                  v-for="(word, wi) in line.words"
                  :key="wi"
                  class="lyric-word"
                  :data-text="word.word"
                  :style="getWordStyle(word)"
                  >{{ word.word }}</span
                >
              </template>
              <template v-else>
                <span class="lyric-text" :data-text="line.text">{{ line.text }}</span>
              </template>
            </LyricScroll>
          </div>
          <LyricScroll
            v-if="line.isLit && line.translatedLyric && bridge.settings.showTransl"
            class="lyric-tran"
            :style="tranStyle"
            :text="line.translatedLyric"
            :progress="lineScrollProgress(line)"
            :align="scrollAlign"
            :end-padding="DESKTOP_SCROLL_END_PADDING"
          >
            <span class="lyric-sub-text">{{ line.translatedLyric }}</span>
          </LyricScroll>
          <LyricScroll
            v-if="line.isLit && line.romanLyric && bridge.settings.showRoma"
            class="lyric-tran lyric-roma"
            :style="tranStyle"
            :text="line.romanLyric"
            :progress="lineScrollProgress(line)"
            :align="scrollAlign"
            :end-padding="DESKTOP_SCROLL_END_PADDING"
          >
            <span class="lyric-sub-text">{{ line.romanLyric }}</span>
          </LyricScroll>
        </div>
      </TransitionGroup>
      <div v-else-if="emptyNoticeKey" class="no-lyrics" :style="noLyricsTextStyle">
        <span class="song-title">{{ $t(emptyNoticeKey) }}</span>
      </div>
      <div v-else class="no-lyrics" :style="noLyricsTextStyle">
        <span class="song-title">{{ state.title || $t("desktopLyrics.noLyrics") }}</span>
        <!-- The main window's "过渡" tag: an AutoMix is playing into this song. -->
        <span v-if="state.artist" class="artist-name">{{
          state.mixing ? `${$t("player.autoMixTransition")} · ${state.artist}` : state.artist
        }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { lyricFontStack } from "@/utils/ui/fontStack";
import { ref, computed, watch, shallowRef, onMounted, onUnmounted, nextTick } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke, isTauri, listen } from "@/utils/tauri/core/runtime";
import { usePlayerBridge } from "@/utils/tauri/player/bridge";
import { windowManager } from "@/utils/tauri/window/manager";
import LyricScroll from "@/components/Lyric/LyricScroll.vue";
import {
  getLyricEmptyNoticeKey,
  hasRealLyrics,
  isLyricsPending,
  type AMLLLine,
  type AMLLWord,
} from "@/utils/LyricsProcessor";
import {
  createLyricTimeline,
  lyricTimelineAt,
  optimizeLyricLines,
  type LyricInterlude,
  type LyricTimeline,
} from "@/utils/lyrics/timeline";
import { interludeDotsAt, type InterludeDotsFrame } from "@/utils/lyrics/interludeDots";

const bridge = usePlayerBridge();
const { state } = bridge;

// ── Constants ─────────────────────────────────────────────────────────

/** A larger drift from the bridge is a seek and snaps; the main window resends past the same. */
const TIME_SYNC_THRESHOLD = 250;
/** A smaller drift is run off over about this long, the clock at most 25% fast or slow. */
const CLOCK_SLEW_MS = 500;
const DESKTOP_SCROLL_END_PADDING = 14;
/** AMLL staggers a scroll by 50 ms a row, top to bottom. */
const ROW_STAGGER_MS = 50;
const MIN_PAUSE_MS = 1000;
const MIN_PARALLEL_SCALE = 0.6;

// ── Lyric Data ────────────────────────────────────────────────────────

const timeline = shallowRef<LyricTimeline>(createLyricTimeline([]));
const songGeneration = ref(0);
let lyricPayloadKey = "";

// The watch below leaves the timeline empty unless the payload holds real lyrics.
const hasLyrics = computed(() => timeline.value.lines.length > 0);
const emptyNoticeKey = computed(() =>
  state.isLoading || isLyricsPending(bridge.lyricData.value)
    ? null
    : getLyricEmptyNoticeKey(bridge.lyricData.value),
);

function getLyricPayloadKey(data: typeof bridge.lyricData.value) {
  const lines = data?.amllLines ?? [];
  const first = lines[0];
  const last = lines[lines.length - 1];
  return [
    data?.songId ?? "none",
    data?.status ?? "unknown",
    lines.length,
    first?.startTime ?? 0,
    last?.startTime ?? 0,
    last?.endTime ?? 0,
  ].join(":");
}

// ── Time Interpolation (RAF + performance.now anchor) ─────────────────

const interpolatedTimeMs = ref(0);
let timeAnchorMs = 0;
let perfAnchor = 0;
let clockRate = 1;
let rafId = 0;

// Re-anchor the interpolation clock to the bridge's time. Snap when paused, on the initial
// sync (forceSnap) or past the threshold; a smaller drift is run off by changing the clock's
// rate, never by a step: a step back by a few dozen ms drags the word fill back, which flashes
// on a short word.
function syncBridgeTime(sec: number, forceSnap = false) {
  const bridgeMs = sec * 1000 + (bridge.settings.lyricTimeOffset ?? 0);
  const now = performance.now();
  const predicted = timeAnchorMs + (now - perfAnchor) * clockRate;
  const drift = bridgeMs - predicted;
  const snap = forceSnap || !state.isPlaying || Math.abs(drift) > TIME_SYNC_THRESHOLD;
  timeAnchorMs = snap ? bridgeMs : predicted;
  perfAnchor = now;
  clockRate = snap ? 1 : 1 + clamp(drift / CLOCK_SLEW_MS, -0.25, 0.25);
  interpolatedTimeMs.value = timeAnchorMs;
}

watch(
  () => bridge.lyricData.value,
  (data) => {
    const nextKey = getLyricPayloadKey(data);
    const lyricChanged = nextKey !== lyricPayloadKey;
    lyricPayloadKey = nextKey;

    // AMLL's timing pass rewrites line times in place; the payload stays the bridge's.
    const lines = hasRealLyrics(data) ? (data?.amllLines ?? []) : [];
    timeline.value = createLyricTimeline(optimizeLyricLines(structuredClone(lines)));

    if (lyricChanged) {
      songGeneration.value++;
      syncBridgeTime(bridge.currentTime.value, true);
    }
  },
  { immediate: true },
);

watch(
  () => bridge.currentTime.value,
  (sec) => syncBridgeTime(sec),
);

watch(
  () => state.isPlaying,
  () => syncBridgeTime(bridge.currentTime.value, true),
);

function tick() {
  if (state.isPlaying) {
    interpolatedTimeMs.value = timeAnchorMs + (performance.now() - perfAnchor) * clockRate;
  }
  rafId = requestAnimationFrame(tick);
}

// ── Rows ──────────────────────────────────────────────────────────────

interface VisibleLine {
  key: string;
  isLit: boolean;
  isInterlude: boolean;
  isTitle: boolean;
  isBG: boolean;
  words: AMLLWord[];
  text: string;
  translatedLyric: string;
  romanLyric: string;
  lineStartTime: number;
  lineEndTime: number;
  dots?: InterludeDotsFrame;
  top: number;
  /** Pushed out of the window by the lit rows after it: faded out above, as AMLL hides lines out of view. */
  hidden: boolean;
  /** Below 1 while lit rows share a window too short for them at full size. */
  scale: number;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function buildVisibleLine(
  lines: AMLLLine[],
  index: number,
  gen: number,
  isLit: boolean,
): VisibleLine {
  const line = lines[index];
  return {
    key: `${gen}-${index}`,
    isLit,
    isInterlude: false,
    isTitle: false,
    isBG: line.isBG,
    words: line.words,
    text: line.words.map((w) => w.word).join(""),
    translatedLyric: line.translatedLyric || "",
    romanLyric: line.romanLyric || "",
    lineStartTime: line.startTime,
    lineEndTime: line.endTime,
    top: 0,
    hidden: false,
    scale: 1,
  };
}

function buildInterludeLine(gen: number, interlude: LyricInterlude, timeMs: number): VisibleLine {
  return {
    key: `${gen}-interlude-${interlude.anchorLineIndex}`,
    isLit: true,
    isInterlude: true,
    isTitle: false,
    isBG: false,
    words: [],
    text: "",
    translatedLyric: "",
    romanLyric: "",
    lineStartTime: interlude.startTime,
    lineEndTime: interlude.endTime,
    dots: interludeDotsAt(interlude, timeMs),
    top: 0,
    hidden: false,
    scale: 1,
  };
}

/** Before the first line: song title, artist as its sub line. */
function buildTitleLine(gen: number, firstLineStart: number): VisibleLine {
  return {
    key: `${gen}-title`,
    isLit: true,
    isInterlude: false,
    isTitle: true,
    isBG: false,
    words: [],
    text: state.title || "",
    translatedLyric: state.artist || "",
    romanLyric: "",
    lineStartTime: 0,
    lineEndTime: firstLineStart,
    top: 0,
    hidden: false,
    scale: 1,
  };
}

// ── YRC Word Gradient Style ───────────────────────────────────────────

/**
 * Drives the word's fade mask; past either end the mask settles (see `.lyric-word`). On the
 * clock that lights the lines, as AMLL fills them: a fill ahead of it was half done on a line
 * lit at its first word before the row had grown in.
 */
function getWordStyle(word: AMLLWord) {
  const time = interpolatedTimeMs.value;
  const duration = word.endTime - word.startTime;
  const progress =
    duration > 0 ? (time - word.startTime) / duration : time >= word.startTime ? 2 : -1;
  return { "--word-progress": clamp(progress, -1, 2) };
}

function shouldRenderWordProgress(line: VisibleLine) {
  return !line.isTitle && bridge.settings.showYrc && line.words.length > 1;
}

// ── Font Size and Layout ──────────────────────────────────────────────

const MIN_DESKTOP_FONT_SIZE = 16;
const MAX_DESKTOP_FONT_SIZE = 96;
const SECONDARY_LINE_SCALE = 0.8;
const TRANSLATION_FONT_SCALE = 0.45;
const MIN_TRANSLATION_FONT_SIZE = 9;
const MAIN_LINE_HEIGHT = 1.18;
const SUB_LINE_HEIGHT = 1.15;
const LINE_VERTICAL_PADDING = 8;
const SUB_LINE_MARGIN_TOP = 2;
const DESKTOP_SHELL_VERTICAL_PADDING = 24;
const DESKTOP_HEADER_RESERVED_HEIGHT = 48;

const windowHeight = ref(120);
const fontSizeOffset = computed(() => bridge.settings.desktopLyricsFontSizeOffset ?? 0);

function getSubLineCount(line: VisibleLine) {
  if (!line.isLit) return 0;
  let count = 0;
  if (bridge.settings.showTransl && line.translatedLyric) count++;
  if (bridge.settings.showRoma && line.romanLyric) count++;
  return count;
}

function getAvailableLyricHeight() {
  return Math.max(
    44,
    windowHeight.value - DESKTOP_SHELL_VERTICAL_PADDING - DESKTOP_HEADER_RESERVED_HEIGHT,
  );
}

function getDesiredTranslationFontSizeFor(baseFontSize: number) {
  return Math.max(MIN_TRANSLATION_FONT_SIZE, Math.round(baseFontSize * TRANSLATION_FONT_SCALE));
}

const localFontSize = computed(() => {
  // Height past ~170 px buys rows, not size; A+/A- still go up to the max.
  const base = clamp(20 + (windowHeight.value - 100) * 0.3, 20, 40);
  return clamp(
    Math.round(base + fontSizeOffset.value),
    MIN_DESKTOP_FONT_SIZE,
    MAX_DESKTOP_FONT_SIZE,
  );
});

function getLineScale(line: VisibleLine) {
  return line.isLit && !line.isBG ? 1 : SECONDARY_LINE_SCALE;
}

function firstWordAt(line: AMLLLine) {
  return line.words[0]?.startTime ?? line.startTime;
}

/**
 * When the row next has a word to sing, as the fill sees it; never, once it is sung through. A
 * gap between words shorter than `MIN_PAUSE_MS` is still singing, so rows do not swap for a breath.
 */
function nextWordAt(row: VisibleLine, time: number) {
  if (!row.isLit) return Infinity;
  const i = row.words.findIndex((w) => w.endTime > time);
  if (i === -1) return Infinity;
  const { startTime } = row.words[i];
  const waiting =
    startTime > time && (i === 0 || startTime - row.words[i - 1].endTime >= MIN_PAUSE_MS);
  return waiting ? startTime : time;
}

function getMainRowHeight(line: VisibleLine) {
  return localFontSize.value * getLineScale(line) * MAIN_LINE_HEIGHT + LINE_VERTICAL_PADDING;
}

/**
 * The lit lines head the window (the interlude dots or the song title when nothing is lit),
 * and the lines after them fill the height that is left: a taller window shows more of them.
 */
const lyricRows = computed(() => {
  const { lines } = timeline.value;
  const desiredSubFontSize = getDesiredTranslationFontSizeFor(localFontSize.value);
  const rows: VisibleLine[] = [];
  if (lines.length === 0) return { rows, subFontSize: desiredSubFontSize };

  const gen = songGeneration.value;
  const timeMs = interpolatedTimeMs.value;
  const snapshot = lyricTimelineAt(timeline.value, timeMs);
  let next = snapshot.scrollToIndex;
  if (snapshot.focusOnInterlude && snapshot.interlude) {
    rows.push(buildInterludeLine(gen, snapshot.interlude, timeMs));
    next = snapshot.interlude.anchorLineIndex + 1;
  } else if (snapshot.highlighted.length === 0 && timeMs < lines[0].startTime) {
    rows.push(buildTitleLine(gen, lines[0].startTime));
    next = 0;
  }
  const lastLit = snapshot.highlighted.at(-1) ?? -1;
  for (; next <= lastLit; next++) {
    const isLit = snapshot.highlighted.includes(next);
    // AMLL shows a background line only while its group is lit, above the main line when it
    // starts singing first.
    if (lines[next].isBG && !isLit) continue;
    const row = buildVisibleLine(lines, next, gen, isLit);
    const bgFirst = lines[next].isBG && firstWordAt(lines[next]) < firstWordAt(lines[next - 1]);
    rows.splice(bgFirst ? rows.length - 1 : rows.length, 0, row);
  }
  // Past the last line nothing is lit; the last lit line stays in place, dimmed.
  if (rows.length === 0) rows.push(buildVisibleLine(lines, next++, gen, false));

  // Lit rows too tall for the window together (lines sung in parallel, a line and its
  // background vocals) shrink together, down to `MIN_PARALLEL_SCALE`. Past that, rows fade out
  // (AMLL gives a line out of view no opacity): those sung through first, earliest done first,
  // then the ones whose next word is furthest off, a background line before its main line. A
  // line can pause while another is sung and then resume, so the top row is not always done.
  // Sub lines shrink only when the last row left alone is too tall.
  const available = getAvailableLyricHeight();
  const heightWith = (row: VisibleLine, subSize: number) =>
    getMainRowHeight(row) +
    getSubLineCount(row) * (subSize * SUB_LINE_HEIGHT + SUB_LINE_MARGIN_TOP);
  let height = 0;
  for (const row of rows) height += heightWith(row, desiredSubFontSize);
  const leaveOrder = rows
    .map((row, i) => ({ i, at: nextWordAt(row, timeMs), end: row.words.at(-1)?.endTime ?? 0 }))
    .sort(
      (a, b) =>
        // Two rows sung through compare as NaN and are ordered by when they were done.
        b.at - a.at ||
        (a.at === Infinity ? a.end - b.end : +rows[b.i].isBG - +rows[a.i].isBG) ||
        a.end - b.end ||
        a.i - b.i,
    );
  for (const { i } of leaveOrder.slice(0, -1)) {
    if (height * MIN_PARALLEL_SCALE <= available) break;
    rows[i].hidden = true;
    height -= heightWith(rows[i], desiredSubFontSize);
  }
  const shown = rows.filter((row) => !row.hidden);
  const scale = shown.length > 1 ? Math.min(1, available / height) : 1;
  for (const row of shown) row.scale = scale;
  let mainHeight = 0;
  let subLines = 0;
  for (const row of shown) {
    mainHeight += getMainRowHeight(row);
    subLines += getSubLineCount(row);
  }
  const subFontSize =
    subLines === 0
      ? desiredSubFontSize
      : clamp(
          Math.floor(
            (available / scale - mainHeight - subLines * SUB_LINE_MARGIN_TOP) /
              (subLines * SUB_LINE_HEIGHT),
          ),
          MIN_TRANSLATION_FONT_SIZE,
          desiredSubFontSize,
        );
  const rowHeight = (row: VisibleLine) => heightWith(row, subFontSize) * row.scale;

  height = 0;
  for (const row of shown) height += rowHeight(row);
  for (; next < lines.length; next++) {
    if (lines[next].isBG) continue;
    const row = buildVisibleLine(lines, next, gen, false);
    if (height + rowHeight(row) > available) break;
    rows.push(row);
    height += rowHeight(row);
  }

  // Rows hidden above the first one shown leave upwards; a later one fades where it stood.
  const visibleTop = Math.min(0, Math.floor(available - height));
  const firstShown = rows.indexOf(shown[0]);
  let top = visibleTop;
  for (let i = firstShown - 1; i >= 0; i--) {
    top -= rowHeight(rows[i]);
    rows[i].top = top;
  }
  top = visibleTop;
  for (const row of rows.slice(firstShown)) {
    row.top = top;
    if (!row.hidden) top += rowHeight(row);
  }
  return { rows, subFontSize };
});

function getLineStyle(line: VisibleLine, row: number) {
  return {
    top: `${line.top}px`,
    scale: String(line.scale),
    // Staggers `top` and an entering row's slide; the list matches the row's `transition` (top,
    // color, opacity, scale, sung alpha, then the slide's transform).
    transitionDelay: `${row * ROW_STAGGER_MS}ms, 0ms, 0ms, 0ms, 0ms, ${row * ROW_STAGGER_MS}ms`,
  };
}

function increaseFontSize() {
  bridge.setDesktopLyricsFontSizeOffset(fontSizeOffset.value + 4);
}

function decreaseFontSize() {
  bridge.setDesktopLyricsFontSizeOffset(fontSizeOffset.value - 4);
}

// ── Computed Styles ───────────────────────────────────────────────────

const accentColor = computed(() =>
  state.accentColor ? `rgb(${state.accentColor})` : "rgb(255, 255, 255)",
);

const lyricTextStyle = computed(() => ({
  fontWeight: bridge.settings.lyricFontWeight || "bold",
  fontFamily: lyricFontStack(bridge.settings.lyricFont),
  letterSpacing: bridge.settings.lyricLetterSpacing || "normal",
  "--active-color": accentColor.value,
}));

const noLyricsTextStyle = computed(() => ({
  ...lyricTextStyle.value,
  fontSize: `${localFontSize.value}px`,
}));

function getLyricTextStyle(line: VisibleLine) {
  return {
    ...lyricTextStyle.value,
    fontSize: `${localFontSize.value}px`,
  };
}

const tranStyle = computed(() => ({ fontSize: `${lyricRows.value.subFontSize}px` }));

// ── Lyric Position / Alignment ────────────────────────────────────────

const positionClass = computed(() => {
  const pos = bridge.settings.lyricsPosition;
  if (pos === "left") return "pos-left";
  if (pos === "right") return "pos-right";
  return "pos-center";
});

// ── Animation Toggle ──────────────────────────────────────────────────

const animationsEnabled = computed(() => bridge.settings.showYrcAnimation !== false);

// ── Display State ─────────────────────────────────────────────────────

const displayState = computed(() => {
  if (hasLyrics.value) return "hasLyrics";
  if (state.isLoading || isLyricsPending(bridge.lyricData.value)) return "loading";
  return "noLyrics";
});

// ── Horizontal Scroll for Long Lyrics ─────────────────────────────────
// Overflow measurement + transform live inside the shared LyricScroll component;
// here we just feed it the per-line playback progress and the desired alignment.

const scrollAlign = computed<"left" | "center" | "right">(() => {
  const pos = bridge.settings.lyricsPosition;
  if (pos === "center") return "center";
  if (pos === "right") return "right";
  return "left";
});

function lineScrollProgress(line: VisibleLine) {
  const duration = Math.max(800, line.lineEndTime - line.lineStartTime);
  return clamp((interpolatedTimeMs.value - line.lineStartTime) / duration, 0, 1);
}

// ── Window Drag ───────────────────────────────────────────────────────

const dragBlockSelector = [
  "button",
  "a",
  "input",
  "textarea",
  "select",
  "[role='button']",
  "[role='slider']",
].join(",");

function handleWindowDrag(event: PointerEvent) {
  if (isLocked.value || event.button !== 0 || event.detail > 1) return;
  if (!isTauri()) return;
  const target = event.target;
  if (target instanceof Element && target.closest(dragBlockSelector)) return;

  event.preventDefault();
  void getCurrentWindow()
    .startDragging()
    .catch(() => {});
}

// ── Header Visibility ─────────────────────────────────────────────────

const isHovering = ref(false);
const showHeader = ref(false);
const isHeaderHovering = ref(false);
let headerTimeout: ReturnType<typeof setTimeout> | null = null;

function clearHeaderTimeout() {
  if (headerTimeout) {
    clearTimeout(headerTimeout);
    headerTimeout = null;
  }
}

function scheduleHideHeader() {
  clearHeaderTimeout();
  headerTimeout = setTimeout(() => {
    if (!isHeaderHovering.value) {
      showHeader.value = false;
      isHovering.value = false;
    }
  }, 1500);
}

// Shown by moving only: entering always comes with a move, while the `mouseenter` Chromium sends
// itself when the content under a stale cursor changes (unlocking swaps the header) would show
// the backing with nothing to hide it.
function onMouseMove() {
  if (isLocked.value) return;
  if (!showHeader.value) {
    showHeader.value = true;
    isHovering.value = true;
  }
  scheduleHideHeader();
}

// Leaving keeps the idle grace: every exit crosses Tauri's resize border, which is also where a
// resize starts, so a backing dropped at once would blink out and back as the edge is grabbed.
function onMouseLeave() {
  if (isLocked.value) return;
  scheduleHideHeader();
}

function onHeaderLeave() {
  isHeaderHovering.value = false;
  if (!isLocked.value) {
    scheduleHideHeader();
  } else if (isTempUnlocked.value) {
    scheduleReLock();
  }
}

// ── Lock Mechanism ────────────────────────────────────────────────────

const isLocked = ref(false);
const isTempUnlocked = ref(false);
let reLockTimeout: ReturnType<typeof setTimeout> | null = null;
// Rust's last `mouse-through-state`. It reports changes only, so re-locking while the cursor is
// still in a region would leave the header hidden until the cursor left and came back. It is the
// only test while locked: the header's own `mouseleave` is lost when a button hands the mouse back.
let cursorInRegion = false;

function scheduleReLock() {
  if (reLockTimeout) clearTimeout(reLockTimeout);
  reLockTimeout = setTimeout(() => {
    if (isLocked.value && isTempUnlocked.value && !cursorInRegion) {
      isTempUnlocked.value = false;
      isHovering.value = false;
      showHeader.value = false;
      // Re-enable full click-through immediately
      letMouseThrough(true);
    }
  }, 1500);
}

async function toggleLock() {
  isLocked.value = true;
  showHeader.value = false;
  isHovering.value = false;
  // Click-through suppresses the following `mouseleave` on `.header`, so clear it now or
  // `scheduleReLock()` will skip re-locking after a temp-unlock.
  isHeaderHovering.value = false;
  clearHeaderTimeout();
  // Enter full click-through mode immediately.
  // Rust says when the cursor approaches the unlock-trigger zone.
  await letMouseThrough(true);
  await startMouseThrough();
}

async function handleUnlock() {
  // Unless a button had taken the mouse (its own click unlocks), the page saw no pointer events
  // while locked: the header shown for the top strip and the hover a button left are stale.
  if (armedRegion === null) {
    isHovering.value = false;
    showHeader.value = false;
    isHeaderHovering.value = false;
  }
  isLocked.value = false;
  isTempUnlocked.value = false;
  disarm();
  passedThrough.value = false;
  if (reLockTimeout) {
    clearTimeout(reLockTimeout);
    reLockTimeout = null;
  }
  // Cancel any pending mouse-through event listener
  if (unlistenMouseThrough) {
    unlistenMouseThrough();
    unlistenMouseThrough = null;
  }
  await stopMouseThrough();
  // In unlocked mode the window should NOT be click-through so normal
  // mouseenter/leave/mousemove handlers can drive the UI.
  await letMouseThrough(false);
}

// ── Close ─────────────────────────────────────────────────────────────

async function handleClose() {
  await windowManager.closeWindow("desktop-lyrics");
}

// ── Transparent-Through Mouse Tracking ────────────────────────────────

/** Whether the native mouse-through listener is active */
const mouseThroughActive = ref(false);
/**
 * Wayland: the system says nothing about a cursor outside the window, so the locked window takes
 * the mouse in its hit regions and nowhere else, and the unlock button stays in sight, faint.
 */
const mouseByRegion = ref(false);

/** Under `mouseByRegion` the regions alone decide, so there is nothing to switch. */
async function letMouseThrough(through: boolean) {
  if (!mouseByRegion.value) {
    await windowManager.setIgnoreCursorEvents("desktop-lyrics", through);
  }
}
let unlistenMouseThrough: (() => void) | null = null;

/** DOM refs for hit regions that should capture mouse when locked */
const headerRef = ref<HTMLElement | null>(null);

interface HitRegion {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const UNLOCK_TRIGGER = "unlock-trigger";
/** How long the cursor stays on a locked button before it takes the mouse; its backing fills over
 * the same time. */
const ARM_DELAY_MS = 400;

/** The locked button the cursor rests on (its `data-hit`): it lights, then takes the mouse. */
const restingOn = ref<string | null>(null);
/** The resting button once it has taken the mouse. */
let armedRegion: string | null = null;
let armTimeout: ReturnType<typeof setTimeout> | null = null;
/**
 * A click went through to what lies under the top strip: the user is working there, so no button
 * takes the mouse until the cursor leaves the strip.
 */
const passedThrough = ref(false);

function disarm() {
  if (armTimeout) clearTimeout(armTimeout);
  armTimeout = null;
  restingOn.value = null;
  armedRegion = null;
}

/**
 * Hit regions for the Rust listener while locked, first match wins: the header's buttons, then the
 * strip along the top down to the header's bottom edge, which only shows the header. Under
 * `mouseByRegion` a region blocks what is under it: only the buttons in sight are one.
 */
function collectHitRegions(): HitRegion[] {
  const header = headerRef.value;
  if (!isLocked.value || !header) return [];
  const buttons = [...header.querySelectorAll<HTMLElement>("[data-hit]")].map((el) => {
    const rect = el.getBoundingClientRect();
    return {
      id: el.dataset.hit!,
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
    };
  });
  if (mouseByRegion.value) {
    return showHeader.value ? buttons : buttons.filter(({ id }) => id === "unlock");
  }
  const height = header.getBoundingClientRect().bottom;
  return [...buttons, { id: UNLOCK_TRIGGER, x: 0, y: 0, width: window.innerWidth, height }];
}

/** Start the native mouse-through listener */
async function startMouseThrough() {
  if (!isTauri()) return;

  // Wait for DOM to settle so rects are accurate
  await nextTick();
  const regions = collectHitRegions();
  cursorInRegion = false;
  passedThrough.value = false;

  // Release any previous subscription first — a lock→lock sequence would
  // otherwise overwrite the handle and orphan the old Rust event listener.
  if (unlistenMouseThrough) {
    unlistenMouseThrough();
    unlistenMouseThrough = null;
  }

  // Listen for state changes from Rust
  const offState = await listen<string | null>("mouse-through-state", (hit) => {
    // ── Locked mode logic ──────────────────────────────────────────
    cursorInRegion = hit !== null;
    if (isLocked.value) {
      // Clicks pass through until the cursor has stayed on a button for a moment: one aimed past
      // the window still reaches what is under it. The button fills meanwhile, so the wait shows.
      disarm();
      letMouseThrough(true);
      if (hit === null) {
        passedThrough.value = false;
      } else if (hit !== UNLOCK_TRIGGER && !passedThrough.value) {
        restingOn.value = hit;
        const arm = () => {
          armTimeout = null;
          armedRegion = hit;
          letMouseThrough(false);
        };
        // A region has the mouse already: the press may be the next thing Rust reports.
        if (mouseByRegion.value) arm();
        else armTimeout = setTimeout(arm, ARM_DELAY_MS);
      }
      if (hit !== null) {
        // Show the unlock header if not already visible.
        if (!isTempUnlocked.value) {
          isTempUnlocked.value = true;
          isHovering.value = true;
          showHeader.value = true;
        }
      } else if (isTempUnlocked.value) {
        // Clicks already pass through; the header goes after a short grace period.
        scheduleReLock();
      }
      return;
    }

    letMouseThrough(false);
  });
  // A press anywhere in the regions; one on the armed button is its own click.
  const offPress = await listen<string>("mouse-through-press", (hit) => {
    if (!isLocked.value || hit === armedRegion) return;
    passedThrough.value = true;
    disarm();
  });
  unlistenMouseThrough = () => {
    offState();
    offPress();
  };

  // Last: Rust reports where the cursor is at once, and after that only changes.
  await invoke("start_mouse_through", {
    label: "desktop-lyrics",
    regions,
  });

  mouseThroughActive.value = true;
}

/** Stop the native mouse-through listener */
async function stopMouseThrough() {
  if (!isTauri()) return;

  await invoke("stop_mouse_through", {
    label: "desktop-lyrics",
  });

  mouseThroughActive.value = false;

  if (unlistenMouseThrough) {
    unlistenMouseThrough();
    unlistenMouseThrough = null;
  }
}

/** Update hit regions without restarting the listener */
async function updateMouseThroughRegions() {
  if (!isTauri() || !mouseThroughActive.value) return;

  await nextTick();
  const regions = collectHitRegions();

  await invoke("update_mouse_through_regions", {
    label: "desktop-lyrics",
    regions,
  });
}

// Watch for header visibility changes to update hit regions
watch(showHeader, () => {
  if (isLocked.value && mouseThroughActive.value) {
    updateMouseThroughRegions();
  }
});

// ── Lifecycle ─────────────────────────────────────────────────────────

let unlistenUnlock: (() => void) | null = null;
let unlistenResized: (() => void) | null = null;

onMounted(async () => {
  // Set initial height from window
  windowHeight.value = window.innerHeight;

  // Anchor the interpolation clock to the current bridge time before the RAF loop
  // starts, so early frames extrapolate from a real perf origin instead of 0 (which
  // used to fling the current line on open). tick() then advances whenever playing.
  syncBridgeTime(bridge.currentTime.value, true);

  // Start RAF loop for time interpolation
  rafId = requestAnimationFrame(tick);

  if (!isTauri()) return;
  mouseByRegion.value = await invoke<boolean>("mouse_by_region");
  await windowManager.setIgnoreCursorEvents("desktop-lyrics", false);

  // Unlock event from main window (tray/BigPlayer button)
  unlistenUnlock = await listen("desktop-lyrics-unlock", () => {
    if (!isLocked.value) return;
    handleUnlock();
  });

  // Window resize event for font size
  unlistenResized = await listen<[number, number]>("desktop-lyrics-resized", (payload) => {
    if (Array.isArray(payload)) {
      const [, physicalHeight] = payload;
      windowHeight.value = physicalHeight / (window.devicePixelRatio || 1);
    }
    // Tauri resizes an undecorated window through a child window over its edges, so the page
    // saw a `mouseleave` as the drag began: show the bounds while they change.
    if (!isLocked.value) {
      isHovering.value = true;
      showHeader.value = true;
      scheduleHideHeader();
    }
  });
});

onUnmounted(() => {
  cancelAnimationFrame(rafId);
  clearHeaderTimeout();
  disarm();
  if (reLockTimeout) clearTimeout(reLockTimeout);
  if (unlistenUnlock) unlistenUnlock();
  if (unlistenResized) unlistenResized();
  if (unlistenMouseThrough) {
    unlistenMouseThrough();
    unlistenMouseThrough = null;
  }
  stopMouseThrough();
});
</script>

<style lang="scss" scoped>
// ── Main container ────────────────────────────────────────────────────
.desktop-lyric {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
  user-select: none;
  background: transparent;
  transition: background var(--duration-300) ease;

  &.hovering {
    background: rgba(0, 0, 0, 0.35);
    border-radius: 12px;
  }

  &.locked {
    background: transparent;
  }
}

// ── Drag layer ────────────────────────────────────────────────────────
.drag-layer {
  position: absolute;
  inset: 0;
  z-index: 0;
  cursor: grab;

  &:active {
    cursor: grabbing;
  }
}

// ── Header bar ────────────────────────────────────────────────────────
.header {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 10px;
  background: rgba(20, 20, 20, 0.75);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  min-height: 32px;
}

.header-left {
  flex: 1;
  min-width: 0;
  margin-right: 8px;
}

.song-name {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.85);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family:
    "HarmonyOS Sans SC",
    "Segoe UI",
    system-ui,
    -apple-system,
    sans-serif;
}

.header-center {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  margin-left: 8px;
}

.ctrl-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: none;
  color: rgba(255, 255, 255, 0.85);
  cursor: pointer;
  padding: 4px;
  border-radius: 6px;
  transition: all var(--duration-150) ease;
  font-family: inherit;

  &:hover {
    background: rgba(255, 255, 255, 0.12);
  }

  &:active {
    transform: scale(0.92);
  }
}

.play-btn {
  background: rgba(255, 255, 255, 0.1);
  padding: 4px 6px;
  border-radius: 8px;

  &:hover {
    background: rgba(255, 255, 255, 0.18);
  }
}

.font-btn {
  font-size: 12px;
  font-weight: 700;
  padding: 2px 5px;
  min-width: 28px;
}

.font-sign {
  font-size: 10px;
  margin-left: 1px;
}

// Locked header
.locked-info {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.locked-label {
  font-size: 12px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.7);
}

.unlock-btn {
  font-size: 12px;
  font-weight: 600;
  gap: 4px;
  padding: 3px 10px;
  background: rgba(255, 255, 255, 0.1);
  border-radius: 12px;

  &:hover {
    background: rgba(255, 255, 255, 0.2);
  }
}

// Header transitions
.header-fade-enter-active,
.header-fade-leave-active {
  transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
}

.header-fade-enter-from,
.header-fade-leave-to {
  opacity: 0;
  transform: translateY(-100%);
}

// ── Lyric area ────────────────────────────────────────────────────────
.lyric-area {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  padding: 8px 24px;
  box-sizing: border-box;
}

.lyric-container {
  display: flex;
  flex-direction: column;
  justify-content: center;
  width: 100%;
  position: relative;

  &.pos-left {
    align-items: flex-start;

    .lyric-line {
      text-align: left;
    }

    .lyric-tran {
      text-align: left;
    }
  }

  &.pos-center {
    align-items: center;

    .lyric-line {
      text-align: center;
    }
  }

  &.pos-right {
    align-items: flex-end;

    .lyric-line {
      text-align: right;
    }

    .lyric-tran {
      text-align: right;
    }
  }
}

// ── Lyric line ────────────────────────────────────────────────────────
.lyric-line {
  pointer-events: none;
  white-space: nowrap;
  overflow: hidden;
  width: 100%;
  max-width: 100%;
  cursor: default;
  padding: 2px 0;

  &.title {
    cursor: default;
    pointer-events: none;
  }
}

.lyric-inner {
  display: inline;
  transform-origin: inherit;
  // The outline stays within a pixel of the glyphs so a word's mask cannot crop it into a
  // box; the soft shadow is drawn once for the whole row, after the masks.
  --lyric-text-shadow:
    -1px -1px 0 rgba(0, 0, 0, 0.8), 1px -1px 0 rgba(0, 0, 0, 0.8), -1px 1px 0 rgba(0, 0, 0, 0.8),
    1px 1px 0 rgba(0, 0, 0, 0.8);
  filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.5));
}

// ── YRC words ────────────────────────────────────────────────────────
// Two opaque colours, as desktop lyrics have them: unsung text is the accent 30% darker, and the
// sung layer (the accent, same outline) covers it under a fade that follows playback. A
// translucent unsung word took its contrast from whatever was behind the window: the accent at
// half alpha over a dark editor was 2.7:1 with its outline gone. 30% keeps unsung about 3:1 on a
// dark desktop and 2:1 from the sung colour.
@property --word-progress {
  syntax: "<number>";
  inherits: false;
  initial-value: -1;
}

// The sung layer's opacity: 1 when lit, 0 when not (AMLL's bright layer, faded as it is). Only the
// layer over an opaque base fades, so lighting a row never dims what is already drawn.
@property --lyric-sung-alpha {
  syntax: "<number>";
  inherits: true;
  initial-value: 1;
}

.lyric-word,
.lyric-text {
  position: relative;
  display: inline-block;
  color: color-mix(in srgb, var(--active-color, #fff) 70%, #000);
  text-shadow: var(--lyric-text-shadow);

  &::after {
    content: attr(data-text);
    position: absolute;
    inset: 0;
    color: var(--active-color, #fff);
    opacity: var(--lyric-sung-alpha);
  }
}

.lyric-word {
  --word-fade: 0.5em;
  --word-edge: clamp(
    calc(var(--word-fade) / -2),
    calc(var(--word-progress) * 100%),
    calc(100% + var(--word-fade) / 2)
  );
  // Resolved here, where `--word-progress` is set: it does not inherit into the sung layer.
  --word-mask: linear-gradient(
    to right,
    #000 calc(var(--word-edge) - var(--word-fade) / 2),
    transparent calc(var(--word-edge) + var(--word-fade) / 2)
  );
  // TTML lyrics rely on trailing spaces inside each word.
  white-space: pre;

  &::after {
    mask-image: var(--word-mask);
    -webkit-mask-image: var(--word-mask);
  }
}

// AMLL's interlude dots, sized by the row's font
.interlude-dots {
  display: inline-flex;
  align-items: center;
  gap: 0.18em;
  height: 1.18em;
  transform-origin: center;
}

.interlude-dot {
  width: 0.3em;
  height: 0.3em;
  border-radius: 50%;
  background: var(--active-color, rgb(255, 255, 255));
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.8);
}

// Translation line
.lyric-tran {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  text-align: center;
  color: rgba(255, 255, 255, 0.7);
  opacity: var(--lyric-sung-alpha);
  margin-top: 2px;
  text-shadow: none;
  font-family:
    "HarmonyOS Sans SC",
    "Segoe UI",
    system-ui,
    -apple-system,
    sans-serif;

  &[data-scroll="true"] {
    box-sizing: border-box;
    overflow: clip;
    overflow-clip-margin: var(--lyric-scroll-shadow-bleed);
    padding-block: 0.5em;
    padding-inline: 0;
    margin-block: -0.5em 0;
  }
}

.lyric-sub-text {
  text-shadow:
    -1px -1px 0 rgba(0, 0, 0, 0.6),
    1px -1px 0 rgba(0, 0, 0, 0.6),
    -1px 1px 0 rgba(0, 0, 0, 0.6),
    1px 1px 0 rgba(0, 0, 0, 0.6),
    0 1px 4px rgba(0, 0, 0, 0.4);
}

// Romanization line
.lyric-roma {
  font-style: italic;
}

// ── No animation mode ────────────────────────────────────────────────
.no-animation {
  .lyric-line,
  .lyric-inner,
  .lyric-scroll-line,
  .lyric-word,
  .lyric-text,
  .lyric-tran {
    transition: none !important;
  }
}

// ── No lyrics state ───────────────────────────────────────────────────
.no-lyrics {
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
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

// SPlayer-style desktop lyric shell: transparent by default, controls appear on hover.
.desktop-lyric {
  display: flex;
  flex-direction: column;
  padding: 12px;
  border-radius: 12px;
  color: #fff;
  cursor: default;
  transition: background-color var(--duration-300) ease;

  &.hovered:not(.locked) {
    background-color: rgba(0, 0, 0, 0.6);
  }

  .header {
    position: relative;
    inset: auto;
    z-index: 10;
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 12px;
    min-height: 36px;
    margin-bottom: 12px;
    padding: 0;
    border: 0;
    border-radius: 12px;
    background: transparent;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    pointer-events: none;
    transition: background-color var(--duration-300) ease;

    > * {
      min-width: 0;
    }
  }

  .header-left,
  .header-center,
  .header-right {
    display: flex;
    align-items: center;
    min-width: 0;
    margin: 0;
    gap: 6px;
  }

  .header-left {
    justify-content: flex-start;
  }

  .header-center {
    justify-content: center;
  }

  .header-right {
    justify-content: flex-end;
  }

  .song-name {
    flex: 1 1 auto;
    min-width: 0;
    padding: 0 8px;
    font-size: 13px;
    line-height: 36px;
    text-align: left;
    opacity: 0;
    transition: opacity var(--duration-300) ease;
  }

  .ctrl-btn {
    flex: 0 0 auto;
    min-width: 0;
    padding: 6px;
    border-radius: 8px;
    opacity: 0;
    background: transparent;
    color: rgba(255, 255, 255, 0.9);
    pointer-events: auto;
    transition:
      opacity var(--duration-300) ease,
      background-color var(--duration-300) ease,
      transform var(--duration-300) ease;

    // Fills while the cursor rests on a locked button and is full when the button takes the mouse.
    &.resting {
      background-color: rgba(255, 255, 255, 0.3);
      transition:
        opacity var(--duration-300) ease,
        background-color var(--arm-delay) linear,
        transform var(--duration-300) ease;
    }

    &:active {
      transform: scale(0.96);
    }
  }

  // Locked, Rust's answer lights a button, not `:hover`, which click-through can leave stuck.
  &:not(.locked) .ctrl-btn:hover {
    background-color: rgba(255, 255, 255, 0.3);
  }

  &.hovered:not(.locked) {
    .song-name,
    .ctrl-btn {
      opacity: 1;
    }
  }

  &.locked {
    .header {
      padding: 0 6px;
      pointer-events: none;
    }

    .song-name,
    .ctrl-btn,
    .lyric-area {
      pointer-events: none;
    }

    // The one spot that takes the mouse has to be in sight over anything, or a click there is
    // just lost: until the header shows, the button carries the header's backing.
    &.mouse-by-region:not(.temp-unlocked) .unlock-btn {
      opacity: 0.5;
      background-color: rgba(0, 0, 0, 0.6);
      pointer-events: auto;
    }

    &.hovered,
    &.temp-unlocked {
      // Locked, the window stays clear; only the controls get the unlocked window's backing.
      .header {
        pointer-events: auto;
        background-color: rgba(0, 0, 0, 0.6);
      }

      .ctrl-btn,
      .locked-info {
        opacity: 1;
      }

      .ctrl-btn {
        pointer-events: auto;
      }

      .unlock-btn {
        pointer-events: auto;
      }

      // After a click went through, the buttons step back until the cursor leaves the strip.
      &.passed-through .ctrl-btn {
        opacity: 0.4;
      }
    }
  }

  .locked-info {
    opacity: 0;
    transition: opacity var(--duration-300) ease;
  }

  .unlock-btn {
    gap: 4px;
    padding: 6px 10px;
    border-radius: 12px;
    background-color: rgba(255, 255, 255, 0.12);
  }

  .lyric-area {
    flex: 1 1 auto;
    display: block;
    min-height: 0;
    padding: 0 8px;
    pointer-events: none;
  }

  .lyric-container {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    cursor: move;
  }

  .lyric-line {
    position: absolute;
    left: 0;
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    padding: 4px max(10px, 0.2em);
    line-height: normal;
    white-space: nowrap;
    pointer-events: none;
    transition:
      top 0.6s cubic-bezier(0.55, 0, 0.1, 1),
      color 0.6s cubic-bezier(0.55, 0, 0.1, 1),
      opacity 0.6s cubic-bezier(0.55, 0, 0.1, 1),
      scale 0.6s cubic-bezier(0.55, 0, 0.1, 1),
      --lyric-sung-alpha 0.3s ease-out;
    will-change: top;
    // A dimmed row scales from its top edge, inside the height the layout gave it.
    transform-origin: left top;
    --lyric-scroll-shadow-bleed: max(10px, 0.22em);

    // An unlit row reads as secondary to the current line's unsung words. Its own opacity is safe
    // here: what it scales is the opaque base alone, the same lit or not.
    &:not(.current) {
      --lyric-sung-alpha: 0;
      opacity: 0.6;
    }

    &.hidden {
      opacity: 0;
    }
  }

  .lyric-inner {
    display: block;
    width: 100%;
    transform-origin: inherit;
  }

  .lyric-scroll-line {
    // The scale sits inside the row's filter and holds no layer of its own: either one would
    // resample glyphs drawn at full size.
    transform-origin: inherit;
    transition: transform 0.6s cubic-bezier(0.55, 0, 0.1, 1);

    // Short lines (the common case) aren't clipped by LyricScroll, so their soft
    // drop-shadow renders as a halo hugging the glyphs. Long lines do clip while
    // scrolling. Keep only vertical breathing room here; horizontal padding shifts
    // the measured start edge and makes scrolling lines misalign with normal lines.
    &[data-scroll="true"] {
      box-sizing: border-box;
      overflow: clip;
      overflow-clip-margin: var(--lyric-scroll-shadow-bleed);
      padding-block: 0.7em;
      padding-inline: 0;
      margin-block: -0.7em;
    }
  }

  .pos-center .lyric-line {
    text-align: center;
    transform-origin: center top;
  }

  .pos-right .lyric-line {
    text-align: right;
    transform-origin: right top;
  }

  &.no-animation {
    .lyric-line,
    .lyric-slide-enter-active,
    .lyric-slide-leave-active {
      transition: none !important;
    }
  }
}

.desktop-lyric .lyric-container .lyric-line.lyric-slide-enter-active,
.desktop-lyric .lyric-container .lyric-line.lyric-slide-leave-active {
  // The row's own list plus the slide: an entering row that moves or shrinks before its slide
  // ends would otherwise jump there.
  transition:
    top 0.6s cubic-bezier(0.55, 0, 0.1, 1),
    color 0.6s cubic-bezier(0.55, 0, 0.1, 1),
    opacity 0.6s cubic-bezier(0.55, 0, 0.1, 1),
    scale 0.6s cubic-bezier(0.55, 0, 0.1, 1),
    --lyric-sung-alpha 0.3s ease-out,
    transform 0.6s cubic-bezier(0.55, 0, 0.1, 1);
  will-change: transform, opacity;
}

.desktop-lyric .lyric-container .lyric-line.lyric-slide-enter-from {
  opacity: 0;
  transform: translateY(100%);
}

.desktop-lyric .lyric-container .lyric-line.lyric-slide-leave-to {
  opacity: 0;
  transform: translateY(-100%);
}

.desktop-lyric .lyric-container .lyric-line.lyric-slide-leave-active {
  position: absolute;
  width: 100%;
}
</style>
