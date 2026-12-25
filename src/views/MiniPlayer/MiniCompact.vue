<template>
  <!-- The bar, 350 x 80 -->
  <div class="mini-compact" data-tauri-drag-region>
    <div
      v-button
      :aria-label="$t('miniPlayer.expand')"
      :class="['compact-cover', { 'is-shrunk': !state.isPlaying || state.isLoading }]"
      @click.stop="$emit('expand')"
    >
      <img :src="coverUrl" alt="" />
    </div>

    <div class="compact-info" data-tauri-drag-region>
      <div class="compact-title">
        <OverflowMarquee :key="state.title" :speed="32">
          {{ state.title || "GMPlayer" }}
        </OverflowMarquee>
      </div>
      <div class="compact-subtitle">
        <Transition name="fade" mode="out-in">
          <div v-if="subtitle" :key="subtitle" class="subtitle-line">
            <OverflowMarquee :speed="28" :pause="0.8">{{ subtitle }}</OverflowMarquee>
          </div>
        </Transition>
      </div>
    </div>

    <div class="compact-right">
      <div class="compact-win-actions">
        <button
          type="button"
          class="win-btn"
          :title="$t('miniPlayer.expand')"
          :aria-label="$t('miniPlayer.expand')"
          @click.stop="$emit('expand')"
        >
          <n-icon size="14" :component="KeyboardArrowDownRound" />
        </button>
        <button
          type="button"
          class="win-btn"
          :title="$t('miniPlayer.openMain')"
          :aria-label="$t('miniPlayer.openMain')"
          @click.stop="$emit('openMain')"
        >
          <n-icon size="13" :component="OpenInNewRound" />
        </button>
        <button
          type="button"
          class="win-btn close"
          :title="$t('miniPlayer.close')"
          :aria-label="$t('miniPlayer.close')"
          @click.stop="$emit('close')"
        >
          <n-icon size="13" :component="CloseRound" />
        </button>
      </div>

      <div class="compact-transport">
        <button
          type="button"
          class="transport-btn"
          :aria-label="$t('player.controls.previous')"
          @click.stop="bridge.prevTrack()"
        >
          <n-icon size="22" :component="IconRewind" />
        </button>
        <button
          type="button"
          class="transport-btn play"
          :aria-label="$t(state.isPlaying ? 'player.controls.pause' : 'player.controls.play')"
          @click.stop="bridge.playPause()"
        >
          <Transition name="fade" mode="out-in">
            <n-spin v-if="state.isLoading" key="loading" :size="18" stroke="currentColor" />
            <n-icon
              v-else
              :key="state.isPlaying ? 'pause' : 'play'"
              size="26"
              :component="state.isPlaying ? IconPause : IconPlay"
            />
          </Transition>
        </button>
        <button
          type="button"
          class="transport-btn"
          :aria-label="$t('player.controls.next')"
          @click.stop="bridge.nextTrack()"
        >
          <n-icon size="22" :component="IconForward" />
        </button>
      </div>
    </div>

    <MiniProgress
      variant="hairline"
      :read-current-time="() => bridge.currentTime.value"
      :duration="state.duration"
      :is-playing="state.isPlaying"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { CloseRound, KeyboardArrowDownRound, OpenInNewRound } from "@vicons/material";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import IconForward from "@/components/Player/icons/IconForward.vue";
import IconPause from "@/components/Player/icons/IconPause.vue";
import IconPlay from "@/components/Player/icons/IconPlay.vue";
import IconRewind from "@/components/Player/icons/IconRewind.vue";
import { hasRealLyrics } from "@/utils/LyricsProcessor";
import type { PlayerBridge } from "@/utils/tauri/player/bridge";
import { vButton } from "@/utils/ui/buttonRole";
import MiniProgress from "./MiniProgress.vue";

const props = defineProps<{ bridge: PlayerBridge; artists: string }>();
defineEmits<{ expand: []; openMain: []; close: [] }>();

const { state, lyricData, lyricIndex } = props.bridge;

const coverUrl = computed(() => state.coverUrl || state.coverUrlLarge || "/images/pic/default.png");
/** The line being sung, or who sings. */
const subtitle = computed(() => {
  const line =
    state.isPlaying && hasRealLyrics(lyricData.value)
      ? lyricData.value?.lrc?.[lyricIndex.value]?.content
      : "";
  return line || props.artists;
});
</script>

<style lang="scss" scoped>
.mini-compact {
  position: relative;
  width: 100%;
  height: 100%;
  padding: 12px 12px 14px;
  display: flex;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;

  .compact-cover {
    width: 52px;
    height: 52px;
    border-radius: 10px;
    overflow: hidden;
    flex-shrink: 0;
    cursor: pointer;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.32);
    transition:
      scale var(--duration-400) var(--ease-out),
      transform var(--duration-150) var(--ease-out);

    &.is-shrunk {
      scale: 0.95;
    }

    &:active {
      transform: scale(0.94);
    }

    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
  }

  .compact-info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    mix-blend-mode: plus-lighter;

    .compact-title {
      font-size: 0.875rem;
      font-weight: 600;
      line-height: 1.3;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: var(--mini-title-opacity);
      mix-blend-mode: plus-lighter;
      overflow: hidden;
    }

    .compact-subtitle {
      min-height: 16px;
      font-size: 0.72rem;
      line-height: 1.3;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: var(--mini-artists-opacity);
      mix-blend-mode: plus-lighter;
      overflow: hidden;

      .subtitle-line {
        width: 100%;
        min-width: 0;
      }
    }
  }

  .compact-right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    justify-content: space-between;
    height: 100%;
    flex-shrink: 0;
    mix-blend-mode: plus-lighter;
  }

  .compact-win-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-top: -4px;
    margin-right: -4px;

    .win-btn {
      appearance: none;
      border: none;
      background: transparent;
      width: 20px;
      height: 20px;
      padding: 0;
      border-radius: var(--radius-xs);
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: 0.42;
      cursor: pointer;
      transition:
        opacity var(--duration-150) var(--ease-out),
        background-color var(--duration-150) var(--ease-out);

      @media (hover: hover) {
        &:hover {
          opacity: 0.95;
          background-color: rgba(255, 255, 255, 0.12);
        }

        &.close:hover {
          background-color: rgba(232, 65, 66, 0.75);
          color: #fff;
        }
      }
    }
  }

  .compact-transport {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-bottom: -2px;

    .transport-btn {
      appearance: none;
      border: none;
      background: transparent;
      width: 30px;
      height: 30px;
      padding: 0;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--main-cover-mix-color, rgb(239, 239, 239));
      opacity: 0.88;
      cursor: pointer;
      transition:
        opacity var(--duration-150) var(--ease-out),
        background-color var(--duration-150) var(--ease-out),
        transform var(--duration-150) var(--ease-out);

      &.play {
        width: 34px;
        height: 34px;
        opacity: 1;
      }

      @media (hover: hover) {
        &:hover {
          opacity: 1;
          background-color: rgba(255, 255, 255, 0.1);
        }
      }

      &:active {
        transform: scale(0.9);
      }
    }
  }
}
</style>
