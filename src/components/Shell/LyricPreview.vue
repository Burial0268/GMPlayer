<template>
  <Transition name="lyric-preview" @after-leave="unload">
    <aside v-show="shown" class="lyric-preview" :aria-label="$t('player.controls.lyrics')">
      <RollingLyrics v-if="loaded" preview @placed="placed = $event" />
      <div v-if="notice" class="notice">{{ $t(notice) }}</div>
      <!-- Only while on screen: its SVG animation restyles the page every frame, hidden or not. -->
      <div v-else-if="shown && !placed" class="notice"><n-spin :size="28" /></div>
    </aside>
  </Transition>
</template>

<script setup lang="ts">
/**
 * The playing song's lyrics beside the page: in the third column, or in a window without room for
 * one as a sheet of glass over the page's right side. Outside the page's scroller, whose clip-path
 * would keep the glass from seeing the panel behind it.
 */
import { defineAsyncComponent } from "vue";
import { getLyricEmptyNoticeKey } from "@gmplayer/lyrics";
import { musicStore } from "@/store";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";

const props = defineProps<{ shown: boolean }>();

// AMLL's renderer is not part of start-up.
const RollingLyrics = defineAsyncComponent(() => import("@/components/Player/RollingLyrics.vue"));

const music = musicStore();
const notice = computed(() => getLyricEmptyNoticeKey(music.songLyric));

/** The lyric view exists only while the pane is open, its way out included. */
const loaded = ref(false);
const placed = ref(false);
watch(
  () => props.shown,
  async (shown) => {
    if (!shown) return;
    // The pane starts to move first: building the lines is a long frame.
    await yieldToBrowser();
    loaded.value = props.shown;
  },
);
const unload = () => {
  loaded.value = false;
  placed.value = false;
};
</script>

<style lang="scss" scoped>
@use "@/style/material";

.lyric-preview {
  --amll-lp-font-size: clamp(22px, 2vw, 28px);
  position: absolute;
  top: var(--content-stage-padding-top);
  right: var(--app-shell-edge-right);
  bottom: 0;
  z-index: 2;
  width: var(--side-column-width);

  @media (max-width: 1040px) {
    // Inside the panel's border, which it leaves to be seen.
    right: calc(var(--content-stage-padding-right) + 1px);
    bottom: calc(var(--layout-content-bottom) + var(--content-stage-padding-y) + 1px);
    border-left: 1px solid var(--material-border);
    border-radius: 0 calc(var(--radius-panel) - 1px) calc(var(--radius-panel) - 1px) 0;
    background-color: var(--material-regular-bg);
    @include material.glass-filter;
  }

  @media (max-width: 768px) {
    display: none;
  }
}

.notice {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 13px;
  color: var(--text-tertiary);
}

// The curve of the column it stands in (App.vue's `.queue-column`).
.lyric-preview-enter-active,
.lyric-preview-leave-active {
  transition:
    opacity var(--duration-200) var(--ease-out),
    transform var(--duration-300) var(--ease-in-out);
}

.lyric-preview-enter-from,
.lyric-preview-leave-to {
  opacity: 0;
  transform: translateX(16px);
}
</style>
