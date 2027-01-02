<!--
  The progress bar with the elapsed and remaining times and the quality badge between them. A leaf of
  its own because the times change every second: read in a layout, they re-rendered all of it, and a
  <Motion> among it measures itself or restarts its animation on every update.
-->
<template>
  <div class="song-progress">
    <SongSlider :transition-phase="phase" />
    <div class="times">
      <span>{{ elapsed }}</span>
      <QualityBadge :transitioning="transitioning" />
      <span>{{ remaining }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { musicStore } from "@/store";
import { getRemainingTime, getSongPlayingTime } from "@/utils/timeTools";
import {
  useAutoMixBarPhase,
  useAutoMixElapsed,
  useAutoMixTransition,
} from "@/composables/useAutoMixTransition";
import { seekPreview } from "@/composables/useSeekPreview";
import QualityBadge from "../QualityBadge.vue";
import SongSlider from "../SongSlider.vue";

const music = musicStore();
const phase = useAutoMixBarPhase();
const transitioning = useAutoMixTransition(phase);
const played = useAutoMixElapsed(transitioning);
// Both tell the time the bar is held at.
const elapsed = computed(() =>
  seekPreview.value === null ? played.value : getSongPlayingTime(seekPreview.value),
);
const remaining = computed(() => {
  const { duration, currentTime } = music.getPlaySongTime;
  return getRemainingTime({ duration, currentTime: seekPreview.value ?? currentTime });
});
</script>

<style lang="scss" scoped>
.song-progress {
  width: 100%;

  :deep(.bouncing-slider) {
    mix-blend-mode: plus-lighter;
  }
}

// Three columns, so the badge stays centred whatever width the two times have.
.times {
  display: grid;
  grid-template-columns: 1fr minmax(0, auto) 1fr;
  align-items: center;
  gap: 8px;
  margin-top: var(--progress-gap, 0.5rem);
  font-size: var(--progress-font, 0.75rem);
  font-variant-numeric: tabular-nums;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;
  // The badge dims with the times on the phone, and not on the desktop.
  opacity: var(--progress-opacity, 1);

  > span:not(.automix-tag-slot) {
    opacity: var(--progress-time-opacity, 1);
  }

  > :last-child {
    grid-column: 3;
    justify-self: end;
  }
}
</style>
