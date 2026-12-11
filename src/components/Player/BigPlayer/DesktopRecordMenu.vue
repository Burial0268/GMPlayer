<template>
  <div
    v-if="setting.playerStyle === 'record'"
    :class="menuShow ? 'menu show' : 'menu'"
    :inert="!menuShow"
    :aria-hidden="!menuShow"
  >
    <div class="time">
      <span>{{ music.getPlaySongTime.songTimePlayed }}</span>
      <BouncingSlider
        :value="music.getPlaySongTime.currentTime || 0"
        :min="0"
        :max="music.getPlaySongTime.duration || 1"
        :is-playing="music.getPlayState"
        :buffered="music.bufferedTime"
        @update:value="handleProgressSeek"
      />
      <span>{{ music.getPlaySongTime.songTimeDuration }}</span>
    </div>
    <div class="control">
      <div class="skip-state" v-if="!music.getPersonalFmMode">
        <n-button
          circle
          :aria-label="$t('player.controls.previous')"
          @click.stop="music.setPlaySongIndex('prev')"
        >
          <template #icon>
            <n-icon size="30" :component="IconRewind" />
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
            <n-icon size="22" :component="ThumbDownRound" />
          </template>
        </n-button>
      </div>
      <div class="play-state">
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
              <n-spin v-if="music.getLoadingState" :size="24" stroke="currentColor" />
              <n-icon v-else size="42" :component="music.getPlayState ? IconPause : IconPlay" />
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
            <n-icon size="30" :component="IconForward" />
          </template>
        </n-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ThumbDownRound } from "@vicons/material";
import { musicStore, settingStore } from "@/store";
import BouncingSlider from "../BouncingSlider.vue";
import IconPlay from "../icons/IconPlay.vue";
import IconPause from "../icons/IconPause.vue";
import IconForward from "../icons/IconForward.vue";
import IconRewind from "../icons/IconRewind.vue";

defineProps<{
  menuShow: boolean;
  handleProgressSeek: (val: number) => void;
}>();

const music = musicStore();
const setting = settingStore();
const loadBlocksPlay = computed(
  () => music.getLoadingState && music.getLoadingStage !== "rebuffering",
);
</script>

<style lang="scss" scoped>
.menu {
  opacity: 0;
  pointer-events: none;
  padding: 1vh 2vh;
  display: flex;
  justify-content: center;
  align-items: center;
  transition: all var(--duration-300) cubic-bezier(0.34, 1.56, 0.64, 1);
  flex-direction: column;
  will-change: opacity;

  .time {
    display: flex;
    flex-direction: row;
    align-items: center;
    width: 100%;
    margin-right: 3em;
    margin-left: 3em;

    span {
      opacity: 0.8;
    }

    .bouncing-slider {
      margin: 0 10px;
      flex: 1;
    }
  }

  .control {
    margin-top: 0.8em;
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: center;
    transform: scale(1.4);

    .skip-state {
      display: flex;
      align-items: center;
      justify-content: center;

      .n-button {
        --n-width: 36px;
        --n-height: 36px;
        --n-color: transparent;
        --n-color-hover: var(--main-color);
        --n-color-pressed: var(--main-color);
        --n-text-color: var(--main-cover-mix-color, rgb(239, 239, 239));
        --n-text-color-hover: var(--main-cover-mix-color, rgb(239, 239, 239));
        --n-text-color-pressed: var(--main-cover-mix-color, rgb(239, 239, 239));
        --n-border: none;
        border: none;
        transition: all var(--duration-300) cubic-bezier(0.34, 1.56, 0.64, 1);
        // background-color 走重绘，合成器接不了。
        will-change: transform;

        @media (hover: hover) {
          &:hover {
            transform: scale(1.1);
          }
        }

        &:active {
          transform: scale(0.9);
        }
      }

      .n-icon {
        color: var(--main-cover-mix-color, rgb(239, 239, 239));
      }
    }

    .play-state {
      --n-width: 42px;
      --n-height: 42px;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      margin: 0 12px;
      transition: all var(--duration-300) cubic-bezier(0.34, 1.56, 0.64, 1);
      // background-color 走重绘，合成器接不了。
      will-change: transform;

      .n-icon {
        transition: all var(--duration-200) cubic-bezier(0.34, 1.56, 0.64, 1);
        color: var(--main-cover-mix-color, rgb(239, 239, 239));
        will-change: transform, opacity;
      }

      &:active {
        transform: scale(1);
      }

      @media (hover: hover) {
        &:hover .n-icon {
          transform: scale(1.1);
        }
      }
    }
  }

  &.show {
    opacity: 1;
    pointer-events: auto;
  }

  .n-icon {
    font-size: 24px;
    cursor: pointer;
    padding: 8px;
    border-radius: var(--radius-md);
    opacity: 0.4;
    transition: all var(--duration-300) cubic-bezier(0.34, 1.56, 0.64, 1);
    // background-color 走重绘，合成器接不了。
    will-change: transform, opacity;

    @media (hover: hover) {
      &:hover {
        background-color: #ffffff30;
        transform: scale(1.05);
      }
    }

    &:active {
      transform: scale(0.95);
    }

    &.open {
      opacity: 1;
    }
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

.control {
  .skip-state .n-button {
    width: 36px;
    height: 36px;
  }

  .control-icon {
    width: 42px;
    height: 42px;
  }
}
</style>
