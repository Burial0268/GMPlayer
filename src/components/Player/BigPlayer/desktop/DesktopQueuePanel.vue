<!--
  The queue in the lyrics' place, on the player's own background. Neither this nor anything between
  it and its boxes may take an opacity, a transform, a filter or a z-index: it would isolate the
  text, whose plus-lighter then blends with an empty box.
-->
<template>
  <section
    :class="['desktop-queue-panel', { show: shown, fading, parked: !show && !shown && !fading }]"
    :aria-label="$t('player.queue.title')"
    :aria-hidden="!show"
    :inert="!show"
    data-navigation-layer="queue-player"
  >
    <header class="queue-head">
      <h2 class="queue-title">{{ $t("player.queue.title") }}</h2>
      <!-- Personal FM is never mixed. -->
      <button
        v-if="!music.getPersonalFmMode"
        class="queue-automix"
        type="button"
        :aria-pressed="setting.autoMixEnabled"
        @click="setting.autoMixEnabled = !setting.autoMixEnabled"
      >
        <n-icon size="18" :component="AllInclusiveRound" />
        {{ $t("setting.sectionAutoMix") }}
      </button>
    </header>
    <PlayerQueueList ref="queueListRef" class="queue-list" row-prefix="desktop-queue" />
  </section>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import { AllInclusiveRound } from "@vicons/material";
import { musicStore, settingStore } from "@/store";
import { useRecentChange } from "@/composables/useRecentChange";
import { frameShown } from "@/utils/ui/yieldToBrowser";
import PlayerQueueList from "../queue/PlayerQueueList.vue";

const props = defineProps<{
  show: boolean;
}>();

const music = musicStore();
const setting = settingStore();
// The queue comes in once its first frame, drawn out of sight, is on screen: that one is slow
// (50–90 ms on macOS), and a transition started with it was mostly over by the next.
const shown = ref(props.show);
watch(
  () => props.show,
  async (show) => {
    if (show) await frameShown();
    shown.value = props.show;
  },
);
// As long as the queue takes to come or go (`.fading`): at rest the rows' edge fades have to follow the scroll.
const fading = useRecentChange(shown, 480);
const queueListRef = ref<InstanceType<typeof PlayerQueueList> | null>(null);
const scrollTimer = ref<number | null>(null);
const scrollCurrentQueueSong = (smooth = false) => queueListRef.value?.scrollToCurrent(smooth);

watch(
  () => [props.show, music.persistData.playSongIndex] as const,
  ([show], [wasShown]) => {
    if (scrollTimer.value) window.clearTimeout(scrollTimer.value);
    if (!show) return;
    // 刚打开就对准：面板一直挂着，滑入过程中看到的已经是当前行。打开期间切歌则稍后跟过去。
    if (!wasShown) nextTick(() => scrollCurrentQueueSong());
    else scrollTimer.value = window.setTimeout(() => scrollCurrentQueueSong(true), 360);
  },
);

onBeforeUnmount(() => {
  if (scrollTimer.value) window.clearTimeout(scrollTimer.value);
});
</script>

<style lang="scss" scoped>
// From the top rail, where the translation button stands over the lyrics, to above the toggles.
.desktop-queue-panel {
  position: absolute;
  top: var(--bplayer-rail-top);
  right: var(--bplayer-rail-right);
  bottom: calc(
    var(--bplayer-rail-y) + var(--app-shell-edge-bottom) + var(--bplayer-rail-button) + 12px
  );
  left: var(--side-text-left);
  display: grid;
  grid-template-rows: var(--bplayer-rail-button) minmax(0, 1fr);
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  pointer-events: none;

  &.show {
    pointer-events: auto;
  }
}

// Closed, and its fade over: nothing in it is rendered until it opens again. Hidden by opacity
// alone it kept its layers, which every frame of anything else in the player walks again (WebKit).
.desktop-queue-panel.parked {
  content-visibility: hidden;
}

// Each box fades and slides by itself, on the compositor; a variable faded above them restyled the
// whole list on every frame.
@mixin queue-boxes {
  .queue-head,
  :deep(.queue-empty),
  :deep(.queue-section),
  :deep(.queue-row-body > *),
  :deep(.queue-row-delete) {
    @content;
  }
}

// A `view()` timeline runs on these boxes' opacity (PlayerQueueList), and Chromium starts no
// transition on a property that has an animation: they came and went at once. They fade by a filter
// instead. Not by a variable in the keyframes: the compositor kept its old value, and the first row
// stayed invisible.
@mixin timeline-boxes {
  :deep(.view-fade :is(.queue-section, .queue-row-body > *)) {
    @content;
  }
}

// To the right and back, as the lyrics (DesktopPlayerLayout `.right`).
.desktop-queue-panel:not(.show) {
  @include queue-boxes {
    opacity: 0;
    transform: translateX(24px);
  }

  @include timeline-boxes {
    opacity: var(--row-opacity, 1);
    filter: opacity(0);
  }
}

.desktop-queue-panel.fading {
  --fade: 0.22s;

  // Once the lyrics it replaces are mostly gone.
  &.show {
    --fade: 0.32s 0.1s;
  }

  @include queue-boxes {
    transition:
      opacity var(--fade) cubic-bezier(0.25, 1, 0.5, 1),
      transform 0.46s cubic-bezier(0.25, 1, 0.5, 1);
  }

  @include timeline-boxes {
    transition:
      filter var(--fade) cubic-bezier(0.25, 1, 0.5, 1),
      transform 0.46s cubic-bezier(0.25, 1, 0.5, 1);
  }

  // Out of sight, and two in three rows: WebKit paints a layer for every box that fades, all of
  // them in the frame after the click.
  :deep(.queue-row.buffered .queue-row-body > *) {
    transition: none;
  }
}

.queue-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  mix-blend-mode: plus-lighter;
}

.queue-title {
  margin: 0;
  font-size: 1.35rem;
  font-weight: 700;
}

.queue-automix {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: 0;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, currentColor 14%, transparent);
  color: inherit;
  font: inherit;
  font-size: 0.86rem;
  font-weight: 600;
  cursor: pointer;
  opacity: 0.5;
  transition:
    opacity var(--duration-200) var(--ease-out),
    background-color var(--duration-200) var(--ease-out);

  &[aria-pressed="true"] {
    background: color-mix(in srgb, currentColor 24%, transparent);
    opacity: 1;
  }

  @media (hover: hover) {
    &:hover {
      opacity: 0.92;
    }
  }
}

.queue-list {
  min-height: 0;
  // Rows inset their content 8px inside their highlight, so covers and titles land on the gutter.
  margin: 0 -8px;
  overflow-x: clip;
  overscroll-behavior: contain;
  // No `contain: paint`: it isolates the list the same way.
}
</style>
