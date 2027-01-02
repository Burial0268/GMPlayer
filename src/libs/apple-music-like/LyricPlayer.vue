<template>
  <div
    :class="['lyric-player-wrapper', { preview, 'outgoing-hidden': music.autoMixHidesLyrics }]"
    :style="lyricStyles"
    ref="playerEl"
    @wheel.self="passToPlayer"
    @touchstart.self="passToPlayer"
    @touchmove.self="passToPlayer"
    @touchend.self="passToPlayer"
    @pointerdown="pressLine"
    @wheel.capture.passive="idleReturn.note"
    @touchstart.capture.passive="idleReturn.note"
    @touchmove.capture.passive="idleReturn.note"
    @touchend.capture.passive="idleReturn.note"
    @touchcancel.capture.passive="idleReturn.note"
    @pointerup="dropLine"
    @pointercancel="dropLine"
  >
    <!-- AMLL 拿 innerHTML 判断底栏有没有内容，连空插槽留下的注释也算，所以没内容就不挂 -->
    <Teleport v-if="bottomLineEl && $slots.bottomLine" :to="bottomLineEl">
      <slot name="bottomLine" />
    </Teleport>
  </div>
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
import { musicStore, settingStore, siteStore } from "@/store";
import { lyricFontStack } from "@/utils/ui/fontStack";
import { hasRealLyrics, type AMLLLine } from "@gmplayer/lyrics";
import { registerLyricOriginMeasurer, type LyricShareOrigin } from "@/composables/useLyricShare";
import { measureLiveLine } from "./measureLine";
import { useIdleReturn } from "./useIdleReturn";
import { useLineLift } from "./useLineLift";
import { useLyricClock } from "./useLyricClock";
import { useLyricLines } from "./useLyricLines";

const { preview = false } = defineProps<{
  /**
   * Beside the page rather than in the big player: on screen while that is not, in the page's own
   * colours, and without the share layer, which is a page of the big player.
   */
  preview?: boolean;
}>();

const site = siteStore();
const music = musicStore();
const setting = settingStore();
const shown = computed(() => (preview ? !music.showBigPlayer : music.showBigPlayer));

const emit = defineEmits<{
  "line-click": [evt: LyricLineMouseEvent];
  lrcTextClick: [time: number];
  /** The preview's lines stand where they belong, or are gone with the song. */
  placed: [there: boolean];
  lineShare: [lines: AMLLLine[], lineIndex: number, origin: LyricShareOrigin];
}>();
defineSlots<{ bottomLine?: () => unknown }>();

const playerEl = ref<HTMLElement | null>(null);
const player = shallowRef<DomLyricPlayer>();
// 歌词末尾随歌词滚动的那一行，歌曲放完时 AMLL 会聚焦到它
const bottomLineEl = shallowRef<HTMLElement>();

const lyricStyles = computed(() => {
  const color = preview
    ? "var(--n-text-color)"
    : setting.immersivePlayer
      ? `var(--main-cover-mix-color, rgb(${site.songPicColor}))`
      : "rgb(239, 239, 239)";
  return {
    "--amll-lp-color": color,
    "--amll-lyric-view-color": color,
    "font-weight": setting.lyricFontWeight,
    "font-family": lyricFontStack(setting.lyricFont),
    "letter-spacing": setting.lyricLetterSpacing,
    cursor: "pointer",
    "-webkit-tap-highlight-color": "transparent",
  };
});

const {
  press: pressLine,
  drop: dropLine,
  share: shareLine,
  sharing,
} = useLineLift(player, {
  share: (lineIndex, origin) => emit("lineShare", lines.value, lineIndex, origin),
  left: () => idleReturn.resume(),
});
const idleReturn = useIdleReturn(player, shown, sharing);
const clock = useLyricClock(
  player,
  shown,
  idleReturn.clear,
  preview ? () => emit("placed", true) : undefined,
);
const lines = useLyricLines(shown, (next) => {
  clock.place(next);
  if (!next.length) emit("placed", false);
});

// Every line can be read while the progress bar is held, as during a scroll.
const applyBlur = () => player.value?.setEnableBlur(setting.lyricsBlur && !clock.held.value);
// Set when the player is created, and again as they change.
const applySettings = () => {
  const target = player.value;
  if (!target) return;
  const centred = setting.lyricsBlock === "center";
  applyBlur();
  target.setHidePassedLines(setting.hidePassedLines);
  target.setEnableSpring(setting.showYrcAnimation);
  target.setEnableScale(setting.showYrcAnimation);
  target.setWordFadeWidth(0.5);
  target.setAlignAnchor(centred ? "center" : "top");
  target.setAlignPosition(centred ? 0.5 : 0.2);
  target.setLinePosXSpringParams(setting.springParams.posX);
  target.setLinePosYSpringParams(setting.springParams.posY);
  target.setLineScaleSpringParams(setting.springParams.scale);
};
watch(
  () => [
    setting.lyricsBlur,
    setting.hidePassedLines,
    setting.showYrcAnimation,
    setting.lyricsBlock,
    setting.springParams.posX,
    setting.springParams.posY,
    setting.springParams.scale,
  ],
  applySettings,
  { deep: true },
);

// Held at a time by the progress bar, the words do not run on from it.
const applyPlayback = () =>
  music.playState && !clock.held.value ? player.value?.resume() : player.value?.pause();
watch(clock.held, () => {
  applyPlayback();
  applyBlur();
});
watch(
  () => music.playState,
  () => {
    applyPlayback();
    idleReturn.resume();
  },
);

const startTimeOf = (event: LyricLineMouseEvent) =>
  event.line?.getLine?.()?.startTime ??
  (event.line as { lyricLine?: { startTime: number } })?.lyricLine?.startTime;

const jumpSeek = (event: LyricLineMouseEvent) => {
  const time = startTimeOf(event);
  if (typeof time !== "number") return;
  clock.jump(time);
  emit("lrcTextClick", time / 1000);
  emit("line-click", event);
};

/** The wrapper around AMLL's own element is the pointer's target at its edges. */
const passToPlayer = (event: Event) => {
  const target = player.value?.getElement();
  target?.dispatchEvent(new (event.constructor as typeof Event)(event.type, event));
};

let unregisterOriginMeasurer: (() => void) | undefined;
onMounted(() => {
  const core = new CoreLyricPlayer();
  core.addEventListener("line-click", jumpSeek);
  if (!preview) {
    unregisterOriginMeasurer = registerLyricOriginMeasurer((index) =>
      measureLiveLine(player.value, lines.value, index),
    );
    core.addEventListener("line-contextmenu", shareLine);
  }
  const element = core.getElement();
  element.style.width = "100%";
  element.style.height = "100%";
  playerEl.value!.appendChild(element);
  player.value = core;
  bottomLineEl.value = core.getBottomLineElement();
  applySettings();
  applyPlayback();
  clock.place(lines.value);
  // As the official bindings do when their frame loop starts.
  core.calcLayout(LayoutReason.ConfigChange);
  clock.start();
});
onBeforeUnmount(() => {
  unregisterOriginMeasurer?.();
  player.value?.dispose();
});
</script>

<style lang="scss" scoped>
.lyric-player-wrapper {
  width: 100%;
  height: 100%;
  transition: opacity var(--duration-400) ease;

  /* An AutoMix mix: the outgoing song's lines leave, the layout stays. */
  &.outgoing-hidden {
    opacity: 0;
  }

  // Added to a light page, dark text would vanish.
  &.preview {
    --amll-lp-hover-bg-color: color-mix(in srgb, var(--n-text-color) 7%, transparent);

    :deep(:is(.amll-lyric-player, [class*="_lyricMainLineBright"], [class*="_lyricMainLineDim"])) {
      mix-blend-mode: normal;
    }
  }

  touch-action: pan-y;
  container-type: size;
  overflow: hidden;
  position: relative;

  // The official Core playground inherits Tailwind's border-box preflight.
  // Keep the AMLL root's own box model, but match it for measured descendants
  // such as interlude dots whose percentage padding affects clientHeight.
  :deep(.amll-lyric-player *) {
    box-sizing: border-box;
  }
}
</style>
