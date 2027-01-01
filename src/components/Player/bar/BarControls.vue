<template>
  <div class="control">
    <n-icon
      v-button
      :aria-label="$t('player.controls.previous')"
      v-if="!music.getPersonalFmMode"
      class="prev"
      :aria-disabled="music.isMultiRoom"
      :tabindex="music.isMultiRoom ? -1 : 0"
      :component="SkipPreviousRound"
      @click.stop="music.setPlaySongIndex('prev')"
    />
    <n-icon
      v-button
      :aria-label="$t('player.controls.dislike')"
      v-else
      class="dislike"
      size="20"
      :component="ThumbDownRound"
      @click="music.setFmDislike(music.getPersonalFmData.id)"
    />
    <div
      v-button
      :aria-label="$t(music.getPlayState ? 'player.controls.pause' : 'player.controls.play')"
      class="play-state"
      @click.stop="music.getTransportBlocked ? null : music.setPlayState(!music.getPlayState)"
    >
      <AnimatePresence mode="wait">
        <Motion
          v-if="music.getLoadingState"
          key="loading"
          :initial="HIDDEN"
          :animate="SHOWN"
          :exit="HIDDEN"
          :transition="FADE"
          class="play-state-inner"
        >
          <n-spin :size="28" stroke="var(--player-accent-color, var(--main-color))" />
        </Motion>
        <Motion
          v-else
          :key="music.getPlayState ? 'pause' : 'play'"
          :initial="HIDDEN"
          :animate="SHOWN"
          :exit="HIDDEN"
          :transition="FADE"
          class="play-state-inner"
        >
          <n-icon size="46" :component="music.getPlayState ? PauseCircleRound : PlayCircleRound" />
        </Motion>
      </AnimatePresence>
    </div>
    <n-icon
      v-button
      :aria-label="$t('player.controls.next')"
      class="next"
      :aria-disabled="music.nextTrackBlocked"
      :tabindex="music.nextTrackBlocked ? -1 : 0"
      :component="SkipNextRound"
      @click.stop="music.setPlaySongIndex('next')"
    />
  </div>
</template>

<script setup lang="ts">
/** The bar's middle: previous (dislike in personal FM), play and next. */
import { AnimatePresence, Motion } from "motion-v";
import {
  PauseCircleRound,
  PlayCircleRound,
  SkipNextRound,
  SkipPreviousRound,
  ThumbDownRound,
} from "@vicons/material";
import { musicStore } from "@/store";
import { vButton } from "@/utils/ui/buttonRole";

const music = musicStore();

// Module constants, not template literals: motion-v restarts a <Motion>'s animation on every
// update, and a fresh object each render updates it.
const HIDDEN = { opacity: 0, scale: 0.8 };
const SHOWN = { opacity: 1, scale: 1 };
const FADE = { duration: 0.2 };
</script>

<style lang="scss" scoped>
.control {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  position: relative;
  z-index: 3;

  .next,
  .prev,
  .dislike {
    color: var(--player-accent-color);
    cursor: pointer;

    &[aria-disabled="true"] {
      opacity: 0.35;
      pointer-events: none;
    }
    padding: 4px;
    border-radius: var(--radius-pill);
    transform: scale(1);
    transition: all var(--duration-300) var(--ease-out);

    @media (hover: hover) {
      &:hover {
        color: var(--n-color-embedded);
        background-color: var(--player-accent-color);
      }
    }

    &:active {
      transform: scale(0.9);
    }
  }

  .prev,
  .next {
    font-size: 30px;
  }

  .dislike {
    padding: 9px;
  }

  .play-state {
    width: 46px;
    height: 46px;
    color: var(--player-accent-color);
    margin: 0 12px;
    cursor: pointer;
    transform: scale(1);
    transition: all var(--duration-300) var(--ease-out);
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;

    .play-state-inner {
      display: flex;
      align-items: center;
      justify-content: center;
      position: absolute;
    }

    @media (hover: hover) {
      &:hover {
        transform: scale(1.1);
      }
    }

    &:active {
      transform: scale(1);
    }
  }
}

@media (max-width: 620px) {
  .control {
    margin-left: auto;

    // The way back is a swipe over the song (useBarSwipe).
    .prev {
      display: none;
    }

    // The same 38px button, its symbol as large as the queue's beside it.
    .next {
      font-size: 36px;
      padding: 1px;
    }

    .play-state {
      margin: 0;
    }
  }
}
</style>
