<template>
  <div class="mobile-control-buttons">
    <n-icon
      v-button
      class="mode-btn"
      :aria-label="$t('player.controls.playMode')"
      size="calc(22 * var(--mobile-px))"
      :component="playModeIcon"
      @click.stop="music.setPlaySongMode()"
    />
    <n-button
      v-if="!music.getPersonalFmMode"
      circle
      :aria-label="$t('player.controls.previous')"
      @click.stop="music.setPlaySongIndex('prev')"
    >
      <template #icon><n-icon :size="SKIP" :component="IconRewind" /></template>
    </n-button>
    <n-button
      v-else
      circle
      :aria-label="$t('player.controls.dislike')"
      @click.stop="music.setFmDislike(music.getPersonalFmData.id)"
    >
      <template #icon><n-icon size="24" :component="ThumbDownRound" /></template>
    </n-button>
    <!-- Our own spinner, not `<n-button :loading>`: that blocks clicks, and pause must stay
         clickable while rebuffering (same as desktop/mini). -->
    <n-button
      circle
      class="play"
      :class="{ 'is-loading': playBlocked }"
      :aria-busy="music.getLoadingState"
      :aria-label="$t(music.getPlayState ? 'player.controls.pause' : 'player.controls.play')"
      @click.stop="togglePlay"
    >
      <template #icon>
        <Transition name="fade" mode="out-in">
          <n-spin v-if="music.getLoadingState" :size="28" stroke="currentColor" />
          <n-icon v-else :size="PLAY" :component="music.getPlayState ? IconPause : IconPlay" />
        </Transition>
      </template>
    </n-button>
    <n-button
      circle
      :aria-label="$t('player.controls.next')"
      @click.stop="music.setPlaySongIndex('next')"
    >
      <template #icon><n-icon :size="SKIP" :component="IconForward" /></template>
    </n-button>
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
import { MessageRound, ThumbDownRound } from "@vicons/material";
import { usePlaybackActions } from "@/composables/usePlaybackActions";
import { musicStore } from "@/store";
import { vButton } from "@/utils/ui/buttonRole";
import IconForward from "../../icons/IconForward.vue";
import IconPause from "../../icons/IconPause.vue";
import IconPlay from "../../icons/IconPlay.vue";
import IconRewind from "../../icons/IconRewind.vue";
import VolumeSlider from "../VolumeSlider.vue";

const SKIP = "clamp(calc(36 * var(--mobile-px)), 9.5vw, calc(42 * var(--mobile-px)))";
const PLAY = "clamp(calc(40 * var(--mobile-px)), 11vw, calc(46 * var(--mobile-px)))";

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

  .n-button {
    --button-size: min(12vw, calc(48 * var(--mobile-px)));
    --n-width: var(--button-size);
    --n-height: var(--button-size);
    --n-color: transparent;
    --n-color-hover: rgba(255, 255, 255, 0.1);
    --n-color-pressed: rgba(255, 255, 255, 0.15);
    --n-text-color: var(--main-cover-mix-color, rgb(239, 239, 239));
    --n-text-color-hover: var(--n-text-color);
    --n-text-color-pressed: var(--n-text-color);
    --n-border: none;
    border: none;

    .n-icon {
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
    }

    // Not `opacity: 1` on the play icon instead: that would outweigh its `fade` to the spinner.
    &:not(.play) .n-icon {
      opacity: 0.9;
    }

    &.play {
      --button-size: min(16vw, calc(64 * var(--mobile-px)));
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
