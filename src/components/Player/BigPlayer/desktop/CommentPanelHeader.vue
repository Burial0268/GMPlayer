<template>
  <header class="comment-header">
    <div class="song-summary">
      <!-- Carries the stage shift, which the shared-layout <Motion> would overwrite inline. -->
      <span class="comment-cover">
        <Motion
          :key="layoutIds.cover"
          as-child
          :layout-id="layoutIds.cover"
          :transition="sharedContentTransition"
        >
          <img :src="coverUrl(song?.album?.picUrl, 96)" alt="cover" />
        </Motion>
      </span>
      <div class="song-copy">
        <strong>{{ $t("general.name.comment") }}</strong>
        <Motion
          :key="layoutIds.title"
          as-child
          :layout-id="layoutIds.title"
          :transition="sharedContentTransition"
        >
          <span class="text-hidden">{{ song?.name }}</span>
        </Motion>
        <Motion
          :key="layoutIds.artists"
          as-child
          :layout-id="layoutIds.artists"
          :transition="sharedContentTransition"
        >
          <small class="text-hidden">{{ artistNames }}</small>
        </Motion>
      </div>
    </div>

    <div class="header-actions">
      <HintTooltip :label="$t('general.name.reload')">
        <button
          class="icon-action"
          type="button"
          :aria-label="$t('general.name.reload')"
          :disabled="busy"
          @click="$emit('refresh')"
        >
          <n-icon
            :class="{ spinning: loading, 'motion-essential': loading }"
            size="20"
            :component="RefreshRound"
          />
        </button>
      </HintTooltip>
      <HintTooltip :label="$t('desktopLyrics.close')">
        <button
          class="icon-action"
          type="button"
          :aria-label="$t('desktopLyrics.close')"
          @click="$emit('close')"
        >
          <n-icon size="21" :component="CloseRound" />
        </button>
      </HintTooltip>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { Motion } from "motion-v";
import { CloseRound, RefreshRound } from "@vicons/material";
import HintTooltip from "@/components/Common/HintTooltip.vue";
import { musicStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { sharedContentTransition, useSharedLayoutIds } from "./sharedStage";

defineProps<{
  loading: boolean;
  /** The thread is loading, or more of it is. */
  busy: boolean;
}>();
defineEmits<{ refresh: []; close: [] }>();

const music = musicStore();
const song = computed(() => music.getPlaySongData);
const artistNames = computed(() =>
  (song.value?.artist ?? [])
    .map((artist) => artist.name)
    .filter(Boolean)
    .join(" / "),
);
const layoutIds = useSharedLayoutIds();
</script>

<style lang="scss" scoped>
@use "./stage-box" as *;

.comment-cover,
.song-copy,
.header-actions {
  @include stage-box;
}

.song-copy,
.header-actions {
  mix-blend-mode: plus-lighter;
}

.comment-header {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 2px 4px 12px;
}

.song-summary {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 11px;

  .comment-cover {
    flex: 0 0 auto;
    display: flex;
  }

  img {
    width: 42px;
    height: 42px;
    flex: 0 0 auto;
    border-radius: var(--radius-sm);
    object-fit: cover;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.24);
  }
}

.song-copy {
  min-width: 0;
  display: grid;
  gap: 1px;

  strong {
    font-size: 1rem;
    line-height: 1.2;
  }

  > span {
    max-width: 25vw;
    font-size: 0.82rem;
    font-weight: 600;
    opacity: 0.82;
  }

  small {
    max-width: 25vw;
    font-size: 0.72rem;
    opacity: 0.5;
  }
}

.header-actions {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 6px;
}

.icon-action {
  appearance: none;
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  padding: 0;
  border: none;
  border-radius: 50%;
  color: inherit;
  background: color-mix(in srgb, var(--main-cover-color) 8%, transparent);
  cursor: pointer;
  opacity: 0.7;
  transition:
    opacity var(--duration-150) var(--ease-out),
    background-color var(--duration-150) var(--ease-out),
    transform var(--duration-150) var(--ease-out);

  &:focus-visible {
    opacity: 1;
    background: color-mix(in srgb, var(--main-cover-color) 14%, transparent);
  }

  @media (hover: hover) {
    &:hover {
      opacity: 1;
      background: color-mix(in srgb, var(--main-cover-color) 14%, transparent);
    }
  }

  &:active {
    transform: scale(0.92);
  }

  &:disabled {
    cursor: default;
    opacity: 0.36;
  }
}

// .motion-essential：reduced-motion 下仍要转，它是「正在刷新」的唯一提示
.spinning {
  animation: comment-spin 0.8s linear infinite;
}

@keyframes comment-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
