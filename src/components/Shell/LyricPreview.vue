<template>
  <div class="lyric-preview">
    <Transition name="pane" @after-enter="loaded = shown" @after-leave="unload">
      <aside v-show="shown" class="pane" :aria-label="$t('player.controls.lyrics')">
        <RollingLyrics v-if="loaded" preview @placed="placed = $event" />
        <div v-if="notice" class="notice">{{ $t(notice) }}</div>
        <!-- Only while on screen: its SVG animation restyles the page every frame, hidden or not. -->
        <div v-else-if="waiting" class="notice"><n-spin :size="28" /></div>
      </aside>
    </Transition>
  </div>
</template>

<script setup lang="ts">
/**
 * The playing song's lyrics beside the page: in the third column, or in a window without room for
 * one as a sheet of glass over the page's right side. Outside the page's scroller, whose clip-path
 * would keep the glass from seeing the panel behind it.
 */
import { defineAsyncComponent } from "vue";
import { getLyricEmptyNoticeKey } from "@gmplayer/lyrics";
import { loadLyrics } from "@/components/Player/playback/useSongLyrics";
import { musicStore } from "@/store";

/** The spinner turns no longer than this, as long as a song may take to load. */
const WAIT_MS = 15_000;

const props = defineProps<{ shown: boolean }>();

// AMLL's renderer is not part of start-up.
const RollingLyrics = defineAsyncComponent(() => import("@/components/Player/RollingLyrics.vue"));

const music = musicStore();
const emptyNotice = computed(() => getLyricEmptyNoticeKey(music.songLyric));

/**
 * The lyric view exists only while the pane is open, its way out included. It comes once the pane
 * stands: building the lines is a long frame, which the pane and the page would stop for.
 */
const loaded = ref(false);
const placed = ref(false);
watch(
  () => props.shown,
  (shown) => {
    const song = music.getPlaySongData;
    if (shown && song && music.songLyric.status === "failed") void loadLyrics(song);
  },
);
const unload = () => {
  loaded.value = false;
  placed.value = false;
};

const waiting = computed(() => props.shown && !placed.value && !emptyNotice.value);
/** Whatever holds the lines up, songs that fail one after another included; lines that come after
 *  all are shown. */
const overdue = ref(false);
watch(waiting, (isWaiting, _, onCleanup) => {
  overdue.value = false;
  if (!isWaiting) return;
  const timer = setTimeout(() => (overdue.value = true), WAIT_MS);
  onCleanup(() => clearTimeout(timer));
});
const notice = computed(() =>
  overdue.value ? getLyricEmptyNoticeKey({ status: "failed" }) : emptyNotice.value,
);
</script>

<style lang="scss" scoped>
@use "@/style/material";

// The room, which opens like the queue's column (App.vue) and in step with it. The page beside or
// below stays in reach.
.lyric-preview {
  position: absolute;
  top: var(--content-stage-padding-top);
  right: var(--app-shell-edge-right);
  bottom: 0;
  z-index: 2;
  width: 0;
  pointer-events: none;
  transition: width var(--shell-shift);

  .app-layout.column-open & {
    width: var(--side-column-width);
  }

  .app-layout.viewport-resizing & {
    transition: none;
  }

  @media (max-width: 1040px) {
    // Inside the panel's border, which it leaves to be seen.
    right: calc(var(--content-stage-padding-right) + 1px);
    bottom: calc(var(--layout-content-bottom) + var(--content-stage-padding-y) + 1px);
    width: var(--side-column-width);
    overflow: hidden;
    border-radius: 0 calc(var(--radius-panel) - 1px) calc(var(--radius-panel) - 1px) 0;
  }

  @media (max-width: 768px) {
    display: none;
  }
}

.pane {
  --amll-lp-font-size: clamp(22px, 2vw, 28px);
  position: relative;
  width: var(--side-column-width);
  height: 100%;
  pointer-events: auto;

  @media (max-width: 1040px) {
    box-sizing: border-box;
    border-left: 1px solid var(--material-border);
    background-color: var(--material-regular-bg);
    @include material.glass-filter;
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

// In a column the room moves the pane; the fade is for when the queue gives it over. Over the page
// the pane moves by itself.
.pane-enter-active,
.pane-leave-active {
  transition:
    opacity var(--shell-shift),
    transform var(--shell-shift);
}

.pane-enter-from,
.pane-leave-to {
  opacity: 0;

  @media (max-width: 1040px) {
    opacity: 1;
    transform: translateX(100%);
  }
}
</style>
