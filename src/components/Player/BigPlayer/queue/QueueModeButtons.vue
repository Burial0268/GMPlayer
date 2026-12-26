<template>
  <div class="queue-modes">
    <button
      type="button"
      class="queue-mode"
      :aria-pressed="mode === 'random'"
      :aria-label="$t('player.queue.shuffle')"
      @click="music.setPlaySongMode(mode === 'random' ? 'normal' : 'random')"
    >
      <component :is="mode === 'random' ? IconShuffleOn : IconShuffle" />
    </button>
    <!-- The modes are exclusive (list loop, shuffle, single loop), so exactly one of the two
         is lit: repeat is off in shuffle, and from shuffle it switches to list loop. -->
    <button
      type="button"
      class="queue-mode"
      :aria-pressed="mode !== 'random'"
      :aria-label="$t('player.queue.repeat')"
      @click="music.setPlaySongMode(mode === 'normal' ? 'single' : 'normal')"
    >
      <component
        :is="mode === 'single' ? IconRepeatOneOn : mode === 'normal' ? IconRepeatOn : IconRepeat"
      />
    </button>
  </div>
</template>

<script setup lang="ts">
// Shuffle and repeat: the queue's now-playing card (desktop) and the mobile player's header.
import { computed } from "vue";
import { musicStore } from "@/store";
import IconShuffle from "../../icons/IconShuffle.vue";
import IconShuffleOn from "../../icons/IconShuffleOn.vue";
import IconRepeat from "../../icons/IconRepeat.vue";
import IconRepeatOn from "../../icons/IconRepeatOn.vue";
import IconRepeatOneOn from "../../icons/IconRepeatOneOn.vue";

const music = musicStore();
const mode = computed(() => music.persistData.playSongMode);
</script>

<style lang="scss" scoped>
// Each button blends itself. `--queue-fade` is the mobile queue's reveal (PlayerQueueList).
.queue-modes {
  display: flex;
  gap: var(--queue-mode-gap, 6px);
}

.queue-mode {
  appearance: none;
  display: flex;
  width: var(--queue-mode-size, 36px);
  height: var(--queue-mode-size, 36px);
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  mix-blend-mode: plus-lighter;
  opacity: calc(0.55 * var(--queue-fade, 1));
  transition:
    opacity var(--duration-200) var(--ease-out),
    transform var(--duration-150) var(--ease-out);

  &[aria-pressed="true"] {
    opacity: var(--queue-fade, 1);
  }

  &:active {
    transform: scale(0.9);
  }

  :deep(svg) {
    width: 100%;
    height: 100%;
  }
}
</style>
