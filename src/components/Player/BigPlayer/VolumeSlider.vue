<template>
  <div class="volume">
    <BouncingSlider
      :value="music.persistData.playVolume"
      :min="0"
      :max="1"
      :change-on-drag="true"
      @update:value="(value) => (music.persistData.playVolume = value)"
    >
      <template #before-icon>
        <n-icon :component="VolumeOffRound" />
      </template>
      <template #after-icon>
        <n-icon :component="VolumeUpRound" />
      </template>
    </BouncingSlider>
  </div>
</template>

<script setup lang="ts">
import { VolumeOffRound, VolumeUpRound } from "@vicons/material";
import { musicStore } from "@/store";
import BouncingSlider from "../BouncingSlider.vue";

const music = musicStore();
</script>

<style lang="scss" scoped>
.volume {
  display: flex;
  align-items: center;
  width: 100%;

  :deep(:is(.bouncing-slider, .n-icon, svg, path)) {
    mix-blend-mode: plus-lighter;
  }

  :deep(.n-icon) {
    flex-shrink: 0;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    opacity: var(--volume-icon-opacity, 1);
  }
}
</style>
