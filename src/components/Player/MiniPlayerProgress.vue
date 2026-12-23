<!--
  Mini-player progress bar.

  Deliberately a leaf: the playback clock ticks at 30Hz
  (PLAYBACK_PRESENTATION_INTERVAL_MS), and `Player/index.vue` is always
  mounted and ~1600 lines. Binding `barMoveDistance` up there re-rendered
  that whole template on every tick during playback. Reading the store here
  confines the per-tick invalidation to this component.

  Seeks go through `seekActiveSound`, so the parent does not have to thread a
  player ref down.
-->
<template>
  <div class="slider">
    <span>{{ music.getPlaySongTime.songTimePlayed }}</span>
    <div class="progress" @pointerdown.stop @click.stop>
      <!-- n-slider's rail is a flat background-color, so the buffered run sits under a
           transparent rail and the rail colour is drawn by .progress itself. -->
      <div
        v-if="bufferedPercent > 0"
        class="progress-buffered"
        :class="{ landed: bufferedPercent >= 100 }"
        :style="{ width: `${bufferedPercent}%` }"
      />
      <n-slider
        :value="displayPercent"
        :min="0"
        :max="100"
        :step="0.1"
        :keyboard="false"
        :to="false"
        :format-tooltip="formatTooltip"
        :theme-overrides="sliderTheme"
        :on-dragstart="handleDragStart"
        :on-dragend="handleDragEnd"
        @update:value="handleUpdate"
      />
    </div>
    <span>{{ music.getPlaySongTime.songTimeDuration }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { SliderProps } from "naive-ui";
import { musicStore, listenTogetherStore } from "@/store";
import { seekActiveSound } from "@/utils/AudioContext/PlayerFunctions";
import { getSongPlayingTime } from "@/utils/timeTools";

const music = musicStore();
const listenTogether = listenTogetherStore();

// Matches the bar's volume n-slider. A module constant: a new object each render would make
// naive rebuild its CSS vars on every 30 Hz clock tick. `:to="false"` keeps the tooltip
// under `.player`, where the time-chip variables are defined.
const sliderTheme: SliderProps["themeOverrides"] = {
  railColor: "transparent",
  railColorHover: "transparent",
  fillColor: "var(--player-accent-color)",
  fillColorHover: "var(--player-accent-color)",
  handleColor: "var(--player-accent-color)",
  handleSize: "12px",
  railHeight: "3px",
  fontSize: "12px",
  indicatorColor: "var(--player-time-chip-bg)",
  indicatorTextColor: "currentColor",
  indicatorBorderRadius: "var(--radius-pill)",
  indicatorBoxShadow: "0 0 0 1px var(--player-time-chip-border)",
};

const isSliderDragging = ref(false);
const pendingSliderPercent = ref<number | null>(null);

// In steps of a twentieth of a percent, under a pixel of the bar: every new value re-renders the
// n-slider and lays its rail out, and the clock ticks 30 times a second. Held under the open player.
const displayPercent = computed<number>((last) => {
  if (isSliderDragging.value && pendingSliderPercent.value !== null) {
    return pendingSliderPercent.value;
  }
  if (music.bigPlayerCovers && last !== undefined) return last;
  return Math.round(music.getPlaySongTime.barMoveDistance * 20) / 20;
});

const bufferedPercent = computed(() => {
  const duration = music.getPlaySongTime.duration;
  if (duration <= 0) return 0;
  return Math.min(100, Math.max(0, (music.bufferedTime / duration) * 100));
});

const formatTooltip = (percent: number) =>
  getSongPlayingTime((music.getPlaySongTime.duration / 100) * percent);

const previewSliderTime = (percent: number) => {
  const duration = music.getPlaySongTime?.duration;
  if (!duration) return;
  const currentTime = (duration / 100) * percent;
  music.setPlaySongTime({
    currentTime,
    displayCurrentTime: currentTime,
    duration,
  });
};

const commitSeek = (percent: number) => {
  const duration = music.getPlaySongTime?.duration;
  if (!duration) return;
  const currentTime = (duration / 100) * percent;
  seekActiveSound(currentTime);
  // 一起听歌：发送进度跳转命令（房主和房客均可）
  if (listenTogether.isInRoom) {
    listenTogether.sendPlayCommand("seek", Math.floor(currentTime * 1000));
  }
};

// A rail press is dragstart → value → dragend, so a click and a drag both seek once, on release.
const handleDragStart = () => {
  isSliderDragging.value = true;
  pendingSliderPercent.value = null;
};

const handleUpdate = (percent: number) => {
  pendingSliderPercent.value = percent;
  previewSliderTime(percent);
};

const handleDragEnd = () => {
  const percent = pendingSliderPercent.value;
  isSliderDragging.value = false;
  pendingSliderPercent.value = null;
  if (percent !== null) commitSeek(percent);
};
</script>

<style lang="scss" scoped>
// Moved verbatim from Player/index.vue's `.player > .slider` block. Every value
// here comes from CSS custom properties defined on `.player`, which still
// inherit through the DOM into this child component.
.slider {
  position: absolute;
  top: -12px;
  left: var(--player-slider-edge-inset, 0px);
  right: var(--player-slider-edge-inset, 0px);
  display: flex;
  align-items: center;
  justify-content: space-between;
  z-index: 2;
  opacity: var(--mobile-mini-player-chrome-opacity, var(--mobile-mini-player-ui-opacity, 1));
  transform: translateY(var(--mobile-mini-player-ui-y, 0px));
  will-change: opacity, transform;

  @media (max-width: 640px) {
    top: -8px;

    > span {
      display: none;
    }
  }

  > span {
    font-size: 12px;
    white-space: nowrap;
    background-color: var(--player-time-chip-bg);
    outline: 1px solid var(--player-time-chip-border);
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    margin: 0 2px;
  }

  .progress {
    position: relative;
    flex: 1;
    min-width: 0;
    touch-action: none;

    // The rail n-slider leaves transparent; same 3px pill, centred on its handle row.
    &::before,
    .progress-buffered {
      content: "";
      position: absolute;
      top: 50%;
      left: 0;
      height: 3px;
      border-radius: var(--radius-pill);
      transform: translateY(-50%);
    }

    &::before {
      right: 0;
      background-color: var(--player-rail-color);
    }

    // Once landed the run stays and turns transparent, so the end of the download dissolves
    // into the rail instead of vanishing.
    .progress-buffered {
      background-color: var(--player-buffered-color);
      transition:
        width var(--duration-500) var(--ease-out),
        opacity var(--duration-500) var(--ease-out);

      &.landed {
        opacity: 0;
        transition-delay: 0s, var(--duration-400);
      }
    }
  }
}
</style>
