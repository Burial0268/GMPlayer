<template>
  <div class="mobile-control-buttons">
    <n-icon
      v-button
      :aria-label="$t('player.controls.playMode')"
      class="mode-btn"
      size="calc(22 * var(--mobile-px))"
      :component="
        persistData.playSongMode === 'random'
          ? ShuffleOne
          : persistData.playSongMode === 'single'
            ? PlayOnce
            : PlayCycle
      "
      @click.stop="music.setPlaySongMode()"
    />
    <div class="skip-state" v-if="!music.getPersonalFmMode">
      <n-button
        circle
        :aria-label="$t('player.controls.previous')"
        @click.stop="music.setPlaySongIndex('prev')"
      >
        <template #icon>
          <n-icon
            size="clamp(calc(36 * var(--mobile-px)), 9.5vw, calc(42 * var(--mobile-px)))"
            :component="IconRewind"
          />
        </template>
      </n-button>
    </div>
    <div class="skip-state" v-else>
      <n-button
        circle
        :aria-label="$t('player.controls.dislike')"
        @click.stop="music.setFmDislike(music.getPersonalFmData.id)"
      >
        <template #icon>
          <n-icon size="24" :component="ThumbDownRound" />
        </template>
      </n-button>
    </div>
    <div class="play-state">
      <!-- Render the spinner ourselves rather than `<n-button :loading>`: naive's loading flag
           blocks clicks, but pause must stay clickable while rebuffering (same as desktop/mini). -->
      <n-button
        secondary
        circle
        :class="{ 'is-loading': loadBlocksPlay }"
        :aria-busy="music.getLoadingState"
        :aria-label="$t(music.getPlayState ? 'player.controls.pause' : 'player.controls.play')"
        @click.stop="!loadBlocksPlay && music.setPlayState(!music.getPlayState)"
      >
        <template #icon>
          <Transition name="fade" mode="out-in">
            <n-spin v-if="music.getLoadingState" :size="28" stroke="currentColor" />
            <n-icon
              v-else
              size="clamp(calc(40 * var(--mobile-px)), 11vw, calc(46 * var(--mobile-px)))"
              :component="music.getPlayState ? IconPause : IconPlay"
            />
          </Transition>
        </template>
      </n-button>
    </div>
    <div class="skip-state">
      <n-button
        circle
        :aria-label="$t('player.controls.next')"
        @click.stop="music.setPlaySongIndex('next')"
      >
        <template #icon>
          <n-icon
            size="clamp(calc(36 * var(--mobile-px)), 9.5vw, calc(42 * var(--mobile-px)))"
            :component="IconForward"
          />
        </template>
      </n-button>
    </div>
    <n-icon
      v-button
      :aria-label="$t('player.controls.comment')"
      class="mode-btn"
      :class="{ 'is-unavailable': isLocalTrack }"
      size="calc(22 * var(--mobile-px))"
      :component="MessageRound"
      @click.stop="!isLocalTrack && $emit('toComment')"
    />
  </div>
  <!-- 音量控制 -->
  <div class="mobile-volume">
    <BouncingSlider
      :value="persistData.playVolume"
      :min="0"
      :max="1"
      :change-on-drag="true"
      @update:value="(val) => (persistData.playVolume = val)"
    >
      <template #before-icon>
        <n-icon size="20" :component="VolumeOffRound" />
      </template>
      <template #after-icon>
        <n-icon size="20" :component="VolumeUpRound" />
      </template>
    </BouncingSlider>
  </div>
</template>

<script setup lang="ts">
import { vButton } from "@/utils/ui/buttonRole";
import { ThumbDownRound, MessageRound, VolumeUpRound, VolumeOffRound } from "@vicons/material";
import { ShuffleOne, PlayOnce, PlayCycle } from "@icon-park/vue-next";
import { musicStore } from "@/store";
import { storeToRefs } from "pinia";
import { computed } from "vue";
import BouncingSlider from "../BouncingSlider.vue";
import IconPlay from "../icons/IconPlay.vue";
import IconPause from "../icons/IconPause.vue";
import IconForward from "../icons/IconForward.vue";
import IconRewind from "../icons/IconRewind.vue";

defineEmits<{
  toComment: [];
}>();

const music = musicStore();
const { persistData } = storeToRefs(music);

/**
 * An imported local file has no Netease comment thread.
 *
 * The button is dimmed rather than removed: the row is a five-column grid that the
 * player's bottom bar aligns to, so dropping one end would shift every column.
 */
const isLocalTrack = computed(() => Boolean(music.getPlaySongData?.local?.uri));
const loadBlocksPlay = computed(
  () => music.getLoadingState && music.getLoadingStage !== "rebuffering",
);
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
  mix-blend-mode: plus-lighter;

  :deep(.n-icon),
  :deep(svg),
  :deep(path) {
    mix-blend-mode: plus-lighter;
  }

  > .n-icon {
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    cursor: pointer;
    transition:
      transform var(--duration-150) var(--ease-out),
      opacity var(--duration-150) var(--ease-out);

    &:active {
      transform: scale(0.85);
    }
  }

  .mode-btn {
    opacity: 0.6;

    &:active {
      transform: scale(0.85);
    }

    &.is-unavailable {
      opacity: 0.2;
      pointer-events: none;
    }
  }

  .skip-state {
    display: flex;
    align-items: center;
    justify-content: center;

    .n-button {
      --n-width: min(12vw, calc(48 * var(--mobile-px)));
      --n-height: min(12vw, calc(48 * var(--mobile-px)));
      --n-color: transparent;
      --n-color-hover: rgba(255, 255, 255, 0.1);
      --n-color-pressed: rgba(255, 255, 255, 0.15);
      --n-text-color: var(--main-cover-mix-color, rgb(239, 239, 239));
      --n-text-color-hover: var(--main-cover-mix-color, rgb(239, 239, 239));
      --n-text-color-pressed: var(--main-cover-mix-color, rgb(239, 239, 239));
      --n-border: none;
      border: none;
    }

    .n-icon {
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      mix-blend-mode: plus-lighter;
      opacity: 0.9;
    }
  }

  .play-state {
    display: flex;
    align-items: center;
    justify-content: center;

    .n-button {
      --n-width: min(16vw, calc(64 * var(--mobile-px)));
      --n-height: min(16vw, calc(64 * var(--mobile-px)));
      --n-color: transparent;
      --n-color-hover: rgba(255, 255, 255, 0.1);
      --n-color-pressed: rgba(255, 255, 255, 0.15);
      --n-text-color: var(--main-cover-mix-color, rgb(239, 239, 239));
      --n-text-color-hover: var(--main-cover-mix-color, rgb(239, 239, 239));
      --n-text-color-pressed: var(--main-cover-mix-color, rgb(239, 239, 239));
      --n-border: none;
      border: none;

      &.is-loading {
        pointer-events: none;
      }
    }

    .n-icon {
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      mix-blend-mode: plus-lighter;
    }
  }
}

.mobile-volume {
  display: flex;
  align-items: center;
  width: 100%;
  margin-top: calc(16 * var(--mobile-px));
  mix-blend-mode: plus-lighter;

  // Apple Music's widest gap, transport to volume; see MobilePlayerLayout's `.mobile-progress`.
  // Portrait only: side by side, a short landscape screen has no height to spare.
  @media (orientation: portrait) {
    margin-top: max(calc(16 * var(--mobile-px)), 5.2vh);
  }

  :deep(.bouncing-slider),
  :deep(.n-icon),
  :deep(svg),
  :deep(path) {
    mix-blend-mode: plus-lighter;
  }

  :deep(.n-icon) {
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    opacity: 0.4;
    flex-shrink: 0;
  }
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity var(--duration-300) cubic-bezier(0.34, 1.56, 0.64, 1);
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
