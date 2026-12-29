<template>
  <div
    ref="playerEl"
    :class="[
      'mini-lyric-player',
      settings.lyricsPosition === 'center' ? 'lyric-center' : 'lyric-left',
    ]"
    :style="lyricStyles"
    @wheel.self="passToPlayer"
    @touchstart.self="passToPlayer"
    @touchmove.self="passToPlayer"
    @touchend.self="passToPlayer"
    @wheel.capture.passive="handleWheel"
    @touchstart.capture.passive="noteInteraction"
    @touchmove.capture.passive="handleTouchMove"
    @touchend.capture.passive="noteInteraction"
    @touchcancel.capture.passive="noteInteraction"
  />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import {
  LyricPlayer as CoreLyricPlayer,
  LayoutReason,
  type DomLyricPlayer,
  type LyricLineMouseEvent,
} from "@applemusic-like-lyrics/core";
import "@applemusic-like-lyrics/core/style.css";
import { lyricFontStack } from "@/utils/ui/fontStack";
import { useLyricFrames } from "@/libs/apple-music-like/useLyricFrames";
import { prepareLyricSegments, holdLyricSegmenter } from "@/utils/lyrics/segmenter";
import type { AMLLLine } from "@gmplayer/lyrics";
import type { PlayerSettingsPayload } from "@/utils/tauri/player/types";

const props = defineProps<{
  lines: AMLLLine[];
  isPlaying: boolean;
  active: boolean;
  getCurrentTime: () => number;
  settings: PlayerSettingsPayload;
}>();

const emit = defineEmits<{
  seek: [timeSec: number];
  interact: [];
}>();

const playerEl = ref<HTMLElement | null>(null);
const lyricPlayerRef = shallowRef<DomLyricPlayer>();

const IDLE_RETURN_MS = 5000;
const LYRIC_PARK_DELAY_MS = 600;

let lyricGeneration = 0;
let lastSubmittedLyricTime = -1;
let lyricParkedSince = -1;
let idleReturnTimer = 0;
let touching = false;
let scrolledAway = false;
let releaseSegmenter: (() => void) | undefined;

const alignAnchor = computed(() => (props.settings.lyricsBlock === "center" ? "center" : "top"));
const alignPosition = computed(() => (props.settings.lyricsBlock === "center" ? 0.5 : 0.24));

const lyricStyles = computed(() => ({
  "--amll-lp-color": "var(--main-cover-mix-color, rgb(239, 239, 239))",
  "--amll-lyric-view-color": "var(--main-cover-mix-color, rgb(239, 239, 239))",
  "--amll-lp-font-size": "20px",
  "font-size": "20px",
  "font-weight": props.settings.lyricFontWeight || "600",
  "font-family": lyricFontStack(props.settings.lyricFont),
  "letter-spacing": props.settings.lyricLetterSpacing || "normal",
  cursor: "pointer",
  "-webkit-tap-highlight-color": "transparent",
}));

function getDomPlayer(): DomLyricPlayer | undefined {
  return lyricPlayerRef.value;
}

function currentLyricTimeMs(): number {
  return Math.round(props.getCurrentTime() * 1000 + (props.settings.lyricTimeOffset ?? 0));
}

function clearIdleReturn(): void {
  clearTimeout(idleReturnTimer);
  idleReturnTimer = 0;
  scrolledAway = false;
}

function armIdleReturn(): void {
  clearTimeout(idleReturnTimer);
  idleReturnTimer = window.setTimeout(returnToPlayingLine, IDLE_RETURN_MS);
}

function returnToPlayingLine(): void {
  idleReturnTimer = 0;
  const player = getDomPlayer();
  if (!player || !props.active || touching || !props.isPlaying) return;
  scrolledAway = false;
  player.resetScroll();
  player.calcLayout(LayoutReason.DiscreteScroll);
}

function noteInteraction(event: WheelEvent | TouchEvent): void {
  clearTimeout(idleReturnTimer);
  scrolledAway = true;
  touching = "touches" in event && event.touches.length > 0;
  if (!touching && props.isPlaying) armIdleReturn();
}

function handleWheel(event: WheelEvent): void {
  noteInteraction(event);
  if (event.deltaY !== 0) emit("interact");
}

function handleTouchMove(event: TouchEvent): void {
  noteInteraction(event);
  emit("interact");
}

function passToPlayer(event: Event): void {
  const el = getDomPlayer()?.getElement();
  if (!el) return;
  el.dispatchEvent(new (event.constructor as typeof Event)(event.type, event));
}

function lineClickStartTime(evt: LyricLineMouseEvent): number | undefined {
  const fromGetLine = evt.line?.getLine?.()?.startTime;
  if (typeof fromGetLine === "number") return fromGetLine;
  const fromLyricLine = (evt.line as { lyricLine?: { startTime: number } })?.lyricLine?.startTime;
  if (typeof fromLyricLine === "number") return fromLyricLine;
  return undefined;
}

function handleLineClick(evt: LyricLineMouseEvent): void {
  const time = lineClickStartTime(evt);
  if (typeof time !== "number") return;
  clearIdleReturn();
  const player = getDomPlayer();
  // Always resetScroll() before a forced setCurrentTime so AMLL lays out from the target line.
  player?.resetScroll();
  player?.setCurrentTime(time, true);
  lastSubmittedLyricTime = time;
  emit("seek", time / 1000);
}

function applyPlayerSettings(player: DomLyricPlayer): void {
  player.setEnableBlur(props.settings.lyricsBlur);
  player.setHidePassedLines(props.settings.hidePassedLines);
  player.setEnableSpring(props.settings.showYrcAnimation);
  player.setEnableScale(props.settings.showYrcAnimation);
  player.setWordFadeWidth(0.5);
  player.setAlignAnchor(alignAnchor.value);
  player.setAlignPosition(alignPosition.value);
  player.setLinePosXSpringParams(props.settings.springParams.posX);
  player.setLinePosYSpringParams(props.settings.springParams.posY);
  player.setLineScaleSpringParams(props.settings.springParams.scale);
}

function applyLyricLines(lines: AMLLLine[]): void {
  const player = getDomPlayer();
  if (!player) return;
  clearIdleReturn();
  const time = currentLyricTimeMs();
  player.setLyricLines(lines, time);
  player.resetScroll();
  player.setCurrentTime(time, true);
  lastSubmittedLyricTime = time;
}

function syncCurrentTime(): void {
  const player = getDomPlayer();
  if (!player) return;
  clearIdleReturn();
  const time = currentLyricTimeMs();
  player.resetScroll();
  player.setCurrentTime(time, true);
  lastSubmittedLyricTime = time;
}

const isSeen = () => props.active && document.visibilityState === "visible";

/** Out of sight for a while: nothing to draw until it is back. */
function parked(now: number): boolean {
  if (isSeen()) lyricParkedSince = -1;
  else if (lyricParkedSince < 0) lyricParkedSince = now;
  return lyricParkedSince >= 0 && now - lyricParkedSince > LYRIC_PARK_DELAY_MS;
}

function giveTime(): boolean {
  const time = currentLyricTimeMs();
  if (time !== lastSubmittedLyricTime) {
    getDomPlayer()?.setCurrentTime(time);
    lastSubmittedLyricTime = time;
  }
  // It can start to run without a layout: `isPlaying` comes ahead of it.
  return true;
}

const frames = useLyricFrames(lyricPlayerRef, {
  shown: isSeen,
  sync: giveTime,
  told: currentLyricTimeMs,
  draw: (delta, now) => {
    if (parked(now)) return false;
    giveTime();
    getDomPlayer()?.update(delta);
    return true;
  },
});

function handleVisibilityChange(): void {
  if (document.visibilityState === "visible" && props.active) {
    syncCurrentTime();
  }
}

watch(
  () => props.active,
  (active) => {
    releaseSegmenter?.();
    releaseSegmenter = active ? holdLyricSegmenter() : undefined;
    if (active) {
      syncCurrentTime();
      getDomPlayer()?.calcLayout(LayoutReason.ConfigChange);
    } else frames.wake();
  },
  { immediate: true },
);

watch(
  () => props.isPlaying,
  (playing) => {
    const player = getDomPlayer();
    if (!player) return;
    if (playing) {
      player.resume();
      if (scrolledAway && !touching) armIdleReturn();
    } else {
      player.pause();
    }
  },
);

watch(
  () => [
    props.settings.lyricsBlur,
    props.settings.hidePassedLines,
    props.settings.showYrcAnimation,
    props.settings.lyricsBlock,
    props.settings.springParams.posX,
    props.settings.springParams.posY,
    props.settings.springParams.scale,
  ],
  () => {
    const player = getDomPlayer();
    if (player) applyPlayerSettings(player);
  },
  { deep: true },
);

watch(
  () => props.lines,
  (lines) => {
    const generation = ++lyricGeneration;
    if (!lines.length) {
      applyLyricLines([]);
      return;
    }
    const { ready, late } = prepareLyricSegments(
      lines.flatMap((line) => [
        line.words.map((word) => word.word).join(""),
        line.translatedLyric,
        line.romanLyric,
      ]),
    );
    void ready.then(() => {
      if (generation !== lyricGeneration) return;
      applyLyricLines(lines);
    });
    void late.then((changed) => {
      if (changed && generation === lyricGeneration) applyLyricLines(lines);
    });
  },
);

onMounted(() => {
  const host = playerEl.value;
  if (!host) return;
  const lyricPlayer = new CoreLyricPlayer();
  lyricPlayer.addEventListener("line-click", handleLineClick);
  const el = lyricPlayer.getElement();
  el.style.width = "100%";
  el.style.height = "100%";
  host.appendChild(el);
  lyricPlayerRef.value = lyricPlayer;
  applyPlayerSettings(lyricPlayer);
  if (props.isPlaying) lyricPlayer.resume();
  else lyricPlayer.pause();

  if (props.lines.length) {
    const generation = ++lyricGeneration;
    const lines = props.lines;
    const { ready, late } = prepareLyricSegments(
      lines.flatMap((line) => [
        line.words.map((word) => word.word).join(""),
        line.translatedLyric,
        line.romanLyric,
      ]),
    );
    void ready.then(() => {
      if (generation !== lyricGeneration) return;
      applyLyricLines(lines);
      getDomPlayer()?.calcLayout(LayoutReason.ConfigChange);
    });
    void late.then((changed) => {
      if (changed && generation === lyricGeneration) applyLyricLines(lines);
    });
  } else {
    lyricPlayer.calcLayout(LayoutReason.ConfigChange);
  }

  frames.start();
  document.addEventListener("visibilitychange", handleVisibilityChange);
});

onBeforeUnmount(() => {
  lyricGeneration++;
  clearTimeout(idleReturnTimer);
  releaseSegmenter?.();
  releaseSegmenter = undefined;
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  lyricPlayerRef.value?.removeEventListener("line-click", handleLineClick);
  lyricPlayerRef.value?.dispose();
  lyricPlayerRef.value = undefined;
});
</script>

<style lang="scss" scoped>
.mini-lyric-player {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
  container-type: size;
  touch-action: pan-y;
  font-synthesis: none;
  text-rendering: optimizeLegibility;
  filter: drop-shadow(0px 4px 6px rgba(0, 0, 0, 0.2));

  &.lyric-left {
    :deep(.amll-lyric-player) {
      text-align: left;
    }

    :deep([class*="_lyricLine"]) {
      transform-origin: left center;
    }
  }

  &.lyric-center {
    :deep(.amll-lyric-player) {
      text-align: center;
    }

    :deep([class*="_lyricLine"]) {
      transform-origin: center;
    }
  }

  :deep(.amll-lyric-player *) {
    box-sizing: border-box;
  }

  :deep(span[class*="_emphasizeWrapper"] span) {
    padding: 0.5em;
    margin: -0.5em;
  }

  :deep([class*="_lyricMainLine"]) {
    font-weight: 700;
    line-height: 1.25;
  }

  :deep([class*="_lyricSubLine"]) {
    margin-top: 0.35rem;
    font-size: 0.72em;

    & + [class*="_lyricSubLine"] {
      margin-top: 0;
    }
  }

  :deep([class*="_interludeDots"]:not([style])) {
    visibility: hidden;
  }
}
</style>
