<template>
  <div class="mobile-control-buttons">
    <n-icon
      v-button
      :class="['mode-btn', { 'is-unavailable': music.isMultiRoom }]"
      :aria-disabled="music.isMultiRoom"
      :tabindex="music.isMultiRoom ? -1 : 0"
      :aria-label="$t('player.controls.playMode')"
      size="calc(22 * var(--mobile-px))"
      :component="playModeIcon"
      @click.stop="music.setPlaySongMode()"
    />
    <TransportButton
      v-if="!music.getPersonalFmMode"
      class="transport"
      action="previous"
      :disabled="music.isMultiRoom"
      @click="music.setPlaySongIndex('prev')"
    />
    <TransportButton
      v-else
      class="transport dislike"
      action="dislike"
      @click="music.setFmDislike(music.getPersonalFmData.id)"
    />
    <TransportButton
      class="transport play"
      :class="{ 'is-loading': playBlocked }"
      action="play"
      :playing="music.getPlayState"
      :loading="music.getLoadingState"
      @click="togglePlay"
    />
    <TransportButton
      class="transport"
      action="next"
      :disabled="music.nextTrackBlocked"
      @click="music.setPlaySongIndex('next')"
    />
    <!-- An imported local file has no comment thread. Dimmed rather than removed: the player's
         bottom bar aligns to these five columns. -->
    <n-icon
      v-button
      :class="['mode-btn', { 'is-unavailable': music.getPlaySongData?.local?.uri }]"
      :aria-label="$t('player.controls.comment')"
      size="calc(22 * var(--mobile-px))"
      :component="MessageRound"
      @click.stop="$emit('toComment')"
    />
  </div>
  <VolumeSlider class="mobile-volume" />
</template>

<script setup lang="ts">
import { MessageRound } from "@vicons/material";
import { usePlaybackActions } from "@/composables/usePlaybackActions";
import { musicStore } from "@/store";
import { vButton } from "@/utils/ui/buttonRole";
import TransportButton from "../../TransportButton.vue";
import VolumeSlider from "../VolumeSlider.vue";

defineEmits<{ toComment: [] }>();

const music = musicStore();
const { playModeIcon, playBlocked, togglePlay } = usePlaybackActions();
</script>

<style lang="scss" scoped>
// Five equal columns rather than `space-evenly`: the buttons differ in width, and equal gaps put
// their centres off any common rhythm. The bottom bar uses the same columns.
.mobile-control-buttons {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: center;
  justify-items: center;
  width: 100%;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;

  :deep(.n-icon),
  :deep(svg),
  :deep(path) {
    mix-blend-mode: plus-lighter;
  }

  .transport {
    width: min(16vw, calc(64 * var(--mobile-px)));
    aspect-ratio: 1;
    font-size: clamp(calc(36 * var(--mobile-px)), 9.5vw, calc(42 * var(--mobile-px)));
    opacity: 0.9;

    &.play {
      font-size: clamp(calc(40 * var(--mobile-px)), 11vw, calc(46 * var(--mobile-px)));
      opacity: 1;
    }

    &.dislike {
      font-size: 24px;
    }

    &:disabled {
      opacity: 0.2;
    }

    &.is-loading {
      pointer-events: none;
    }
  }
}

.mode-btn {
  opacity: 0.6;
  cursor: pointer;
  transition:
    transform var(--duration-150) var(--ease-out),
    opacity var(--duration-150) var(--ease-out);

  &:active {
    transform: scale(0.85);
  }

  &.is-unavailable {
    opacity: 0.2;
    pointer-events: none;
  }
}

.mobile-volume {
  --volume-icon-opacity: 0.4;
  margin-top: calc(16 * var(--mobile-px));
  mix-blend-mode: plus-lighter;

  // Apple Music's widest gap, transport to volume; see MobilePlaybackPanel's `.mobile-progress`.
  // Portrait only: side by side, a short landscape screen has no height to spare.
  @media (orientation: portrait) {
    margin-top: max(calc(16 * var(--mobile-px)), 5.2vh);
  }
}
</style>
