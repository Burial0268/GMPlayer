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
    <div
      ref="trackRef"
      class="progress-slider"
      :class="{ dragging: isSliderDragging }"
      role="slider"
      aria-label="Playback progress"
      :aria-valuemin="0"
      :aria-valuemax="100"
      :aria-valuenow="Math.round(displayPercent)"
      :aria-valuetext="tooltipTimeText"
      @pointerdown="handlePointerDown"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerUp"
      @pointercancel="handlePointerCancel"
      @click.stop
    >
      <div class="progress-rail">
        <div
          v-if="bufferedPercent > 0"
          class="progress-buffered"
          :class="{ landed: bufferedPercent >= 100 }"
          :style="{ width: `${bufferedPercent}%` }"
        />
        <div class="progress-played" :style="{ width: `${displayPercent}%` }" />
      </div>
      <div class="progress-thumb" :style="{ left: `${displayPercent}%` }">
        <div v-if="isSliderDragging" class="slider-tooltip">
          {{ tooltipTimeText }}
        </div>
      </div>
    </div>
    <span>{{ music.getPlaySongTime.songTimeDuration }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";
import { musicStore, listenTogetherStore } from "@/store";
import { seekActiveSound } from "@/utils/AudioContext/PlayerFunctions";
import { getSongPlayingTime } from "@/utils/timeTools";

const music = musicStore();
const listenTogether = listenTogetherStore();
const trackRef = useTemplateRef<HTMLDivElement>("trackRef");

const isSliderDragging = ref(false);
const pendingSliderPercent = ref<number | null>(null);
let activePointerId: number | null = null;

const clampPercent = (value: number): number => {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
};

const displayPercent = computed(() =>
  clampPercent(
    isSliderDragging.value && pendingSliderPercent.value !== null
      ? pendingSliderPercent.value
      : music.getPlaySongTime.barMoveDistance,
  ),
);

const bufferedPercent = computed(() => {
  const duration = music.getPlaySongTime.duration;
  if (duration <= 0) return 0;
  return Math.min(100, Math.max(0, (music.bufferedTime / duration) * 100));
});

const tooltipTimeText = computed(() =>
  getSongPlayingTime((music.getPlaySongTime.duration / 100) * displayPercent.value),
);

const percentFromPointerEvent = (event: PointerEvent): number | null => {
  const track = trackRef.value;
  if (!track) return null;
  const rect = track.getBoundingClientRect();
  if (rect.width <= 0) return null;
  return clampPercent(((event.clientX - rect.left) / rect.width) * 100);
};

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

const handlePointerDown = (event: PointerEvent) => {
  if (event.button !== 0 && event.pointerType === "mouse") return;
  const percent = percentFromPointerEvent(event);
  if (percent === null) return;
  event.stopPropagation();
  activePointerId = event.pointerId;
  trackRef.value?.setPointerCapture(event.pointerId);
  isSliderDragging.value = true;
  pendingSliderPercent.value = percent;
  previewSliderTime(percent);
};

const handlePointerMove = (event: PointerEvent) => {
  if (!isSliderDragging.value || activePointerId !== event.pointerId) return;
  const percent = percentFromPointerEvent(event);
  if (percent === null) return;
  pendingSliderPercent.value = percent;
  previewSliderTime(percent);
};

const handlePointerUp = (event: PointerEvent) => {
  if (!isSliderDragging.value || activePointerId !== event.pointerId) return;
  const finalPercent = percentFromPointerEvent(event) ?? pendingSliderPercent.value;
  if (trackRef.value?.hasPointerCapture(event.pointerId)) {
    trackRef.value.releasePointerCapture(event.pointerId);
  }
  activePointerId = null;
  isSliderDragging.value = false;
  pendingSliderPercent.value = null;
  if (finalPercent !== null) {
    commitSeek(finalPercent);
  }
};

const handlePointerCancel = (event: PointerEvent) => {
  if (activePointerId !== event.pointerId) return;
  if (trackRef.value?.hasPointerCapture(event.pointerId)) {
    trackRef.value.releasePointerCapture(event.pointerId);
  }
  activePointerId = null;
  isSliderDragging.value = false;
  pendingSliderPercent.value = null;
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

  .progress-slider {
    position: relative;
    flex: 1;
    width: 100%;
    height: 16px;
    display: flex;
    align-items: center;
    cursor: pointer;
    touch-action: none;
    user-select: none;
    margin: 0;

    .progress-rail {
      position: relative;
      width: 100%;
      height: 3px;
      background-color: var(--player-rail-color);
      border-radius: var(--radius-pill);
      overflow: hidden;
    }

    .progress-buffered {
      position: absolute;
      inset: 0 auto 0 0;
      background: var(--player-buffered-color);
      border-radius: var(--radius-pill);
      opacity: 1;
      transition:
        width 0.5s ease,
        opacity 0.7s ease;

      &.landed {
        opacity: 0;
        transition:
          width 0.5s ease,
          opacity 0.7s ease 0.4s;
      }
    }

    .progress-played {
      position: relative;
      height: 100%;
      background: linear-gradient(90deg, var(--player-accent-strong), var(--player-accent-color));
      border-radius: var(--radius-pill);
    }

    .progress-thumb {
      position: absolute;
      top: 50%;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background-color: #fff;
      box-shadow: 0.5px 0.5px 2px 1px rgba(0, 0, 0, 0.32);
      transform: translate(-50%, -50%);
      transition:
        transform var(--duration-150) var(--ease-out),
        box-shadow var(--duration-150) var(--ease-out);

      .slider-tooltip {
        position: absolute;
        bottom: calc(100% + 10px);
        left: 50%;
        transform: translateX(-50%);
        font-size: 12px;
        white-space: nowrap;
        background-color: var(--player-time-chip-bg);
        outline: 1px solid var(--player-time-chip-border);
        padding: 2px 8px;
        border-radius: var(--radius-pill);
        pointer-events: none;
      }
    }

    &:hover .progress-thumb {
      transform: translate(-50%, -50%) scale(1.1);
    }

    &.dragging .progress-thumb {
      transform: translate(-50%, -50%) scale(1.15);
      box-shadow: 0 0 1px 2px var(--player-accent-color);
    }
  }
}
</style>
