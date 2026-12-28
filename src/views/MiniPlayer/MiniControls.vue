<template>
  <div class="mini-control-buttons">
    <TransportButton class="skip-btn" action="previous" @click="$emit('prev')" />
    <TransportButton
      class="play-btn"
      action="play"
      :playing="isPlaying"
      :loading="isLoading"
      :spin-size="24"
      @click="$emit('playPause')"
    />
    <TransportButton class="skip-btn" action="next" @click="$emit('next')" />
  </div>

  <!-- Volume slider, mirroring MobileControls -->
  <div class="mini-volume">
    <BouncingSlider
      :value="volume"
      :min="0"
      :max="1"
      :change-on-drag="true"
      @update:value="$emit('update:volume', $event)"
    >
      <template #before-icon>
        <button
          type="button"
          class="vol-icon-btn"
          :aria-label="$t('player.controls.volume')"
          @click.stop="$emit('toggleMute')"
        >
          <n-icon size="18" :component="VolumeOffRound" />
        </button>
      </template>
      <template #after-icon>
        <n-icon class="vol-icon" size="18" :component="VolumeUpRound" />
      </template>
    </BouncingSlider>
  </div>

  <!-- Apple Music's 3-slot bottom bar, aligned to a 5-column rhythm -->
  <div class="mini-bottom-bar">
    <button
      type="button"
      class="bar-btn lyrics-btn"
      :aria-pressed="activeLayer === 2"
      :aria-label="$t('player.controls.lyrics')"
      @click.stop="$emit('switchLayer')"
    >
      <component :is="activeLayer === 2 ? IconLyricsOn : IconLyricsOff" />
    </button>

    <OutputDeviceButton v-if="nativeOutput" />

    <button
      type="button"
      class="bar-btn mode-btn"
      :aria-label="$t('player.controls.playMode')"
      :title="playModeTitle"
      @click.stop="$emit('cyclePlayMode')"
    >
      <n-icon
        size="22"
        :component="
          playMode === 'random' ? ShuffleOne : playMode === 'single' ? PlayOnce : PlayCycle
        "
      />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { VolumeUpRound, VolumeOffRound } from "@vicons/material";
import { ShuffleOne, PlayOnce, PlayCycle } from "@icon-park/vue-next";
import { isTauri } from "@/utils/tauri/core/runtime";
import BouncingSlider from "@/components/Player/BouncingSlider.vue";
import OutputDeviceButton from "@/components/Player/BigPlayer/OutputDeviceButton.vue";
import TransportButton from "@/components/Player/TransportButton.vue";
import IconLyricsOff from "@/components/Player/icons/IconLyricsOff.vue";
import IconLyricsOn from "@/components/Player/icons/IconLyricsOn.vue";

const props = defineProps<{
  isPlaying: boolean;
  isLoading: boolean;
  volume: number;
  playMode: "normal" | "random" | "single";
  activeLayer: 1 | 2;
}>();

defineEmits<{
  playPause: [];
  prev: [];
  next: [];
  "update:volume": [val: number];
  toggleMute: [];
  cyclePlayMode: [];
  switchLayer: [];
}>();

const { t } = useI18n();
const nativeOutput = isTauri();

const playModeTitle = computed(() => {
  if (props.playMode === "random") return t("general.name.random");
  if (props.playMode === "single") return t("general.name.single");
  return t("general.name.normal");
});
</script>

<style lang="scss" scoped>
.mini-control-buttons {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: center;
  justify-items: center;
  width: 100%;
  padding: 0 20px;
  box-sizing: border-box;
  mix-blend-mode: plus-lighter;

  :deep(.n-icon),
  :deep(svg),
  :deep(path) {
    mix-blend-mode: plus-lighter;
  }

  button {
    border-radius: 50%;
    transition: background-color var(--duration-150) var(--ease-out);

    @media (hover: hover) {
      &:hover {
        background-color: rgba(255, 255, 255, 0.1);
      }
    }
  }

  .skip-btn {
    width: 44px;
    height: 44px;
    font-size: 32px;
    opacity: 0.9;
  }

  .play-btn {
    width: 54px;
    height: 54px;
    font-size: 38px;
  }
}

.mini-volume {
  display: flex;
  align-items: center;
  width: 100%;
  margin-top: 10px;
  mix-blend-mode: plus-lighter;

  :deep(.bouncing-slider),
  :deep(.n-icon),
  :deep(svg),
  :deep(path) {
    mix-blend-mode: plus-lighter;
  }

  .vol-icon-btn {
    appearance: none;
    border: none;
    background: transparent;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    opacity: 0.45;
    cursor: pointer;
    flex-shrink: 0;
    transition:
      opacity var(--duration-150) var(--ease-out),
      transform var(--duration-150) var(--ease-out);

    @media (hover: hover) {
      &:hover {
        opacity: 0.85;
      }
    }

    &:active {
      transform: scale(0.88);
    }
  }

  .vol-icon {
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    opacity: 0.45;
    flex-shrink: 0;
  }
}

// Same 5-column alignment as MobilePlaybackPanel's bottom bar: cols 1, 3, 5.
.mini-bottom-bar {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  justify-items: center;
  align-items: center;
  margin-top: 8px;

  .lyrics-btn {
    grid-column: 1;
  }

  :deep(.output-device-button) {
    grid-column: 3;
  }

  .mode-btn {
    grid-column: 5;
  }

  .bar-btn,
  :deep(.output-device-button) {
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 38px;
    height: 38px;
    padding: 0;
    border: none;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    mix-blend-mode: plus-lighter;
    opacity: 0.58;
    cursor: pointer;
    transition:
      opacity var(--duration-200) var(--ease-out),
      transform var(--duration-150) var(--ease-out);

    &[aria-pressed="true"] {
      opacity: 1;
    }

    @media (hover: hover) {
      &:hover {
        opacity: 0.92;
      }
    }

    &:active {
      transform: scale(0.9);
    }
  }

  .lyrics-btn :deep(svg),
  :deep(.output-device-button svg) {
    width: 28px;
    height: 28px;
  }
}
</style>
