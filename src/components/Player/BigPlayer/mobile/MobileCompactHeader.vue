<!--
  Layer 2's header, shared by the lyrics and the queue. Its own plus-lighter group above both pages;
  pulling down on it (or on the small cover above it) returns either to the cover page.
-->
<template>
  <div class="mobile-compact-header">
    <div ref="headerArtwork" class="mobile-cover-slot"></div>
    <div ref="info" class="mobile-small-controls">
      <Motion class="mobile-small-controls-inner" :style="sheet.headerStyle">
        <MobileSongInfo layer="header" />
        <!-- In the queue, shuffle and repeat take the place of star and more. Personal FM has no
             modes, so it keeps them. -->
        <div ref="tools" class="mobile-header-tools">
          <QueueModeButtons
            v-if="!music.getPersonalFmMode"
            class="mobile-header-modes"
            :inert="page !== 'queue'"
          />
          <MobileSongActions
            class="mobile-header-actions"
            size="24"
            :inert="page === 'cover' || (page === 'queue' && !music.getPersonalFmMode)"
          />
        </div>
      </Motion>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { Motion } from "motion-v";
import { musicStore } from "@/store";
import QueueModeButtons from "../queue/QueueModeButtons.vue";
import MobileSongActions from "./MobileSongActions.vue";
import MobileSongInfo from "./MobileSongInfo.vue";
import { useMobilePlayer } from "./context";
import { useFrameVar } from "./useFrameVar";

const music = musicStore();
const { pages, sheet, shared } = useMobilePlayer();
const { page } = pages;
const { headerArtwork } = shared.slots;

const info = ref<HTMLElement | null>(null);
const tools = ref<HTMLElement | null>(null);
useFrameVar(info, "--compact-fade", pages.compactFade, pages.axes);
useFrameVar(tools, "--header-modes-fade", pages.queueShare, pages.axes);
useFrameVar(tools, "--header-actions-fade", pages.lyricsShare, pages.axes);
</script>

<style lang="scss" scoped>
@property --compact-fade {
  syntax: "<number>";
  inherits: false;
  initial-value: 0;
}

// These two are inherited, by the few elements of the header's tools: see useFrameVar.
@property --header-modes-fade {
  syntax: "<number>";
  inherits: true;
  initial-value: 0;
}

@property --header-actions-fade {
  syntax: "<number>";
  inherits: true;
  initial-value: 1;
}

// The same grid as the lyric layer's first two rows, plus its 12px foot clearance so touches across
// the metadata band cannot reach the masked lyrics below.
.mobile-compact-header {
  grid-row: main-view;
  grid-column: 1 / 2;
  align-self: start;
  position: relative;
  z-index: 4;
  display: grid;
  grid-template-rows: 12px [controls] var(--mobile-small-cover) 12px;
  grid-template-columns:
    var(--mobile-gutter) [cover-side] var(--mobile-small-cover) [info-side] minmax(0, 1fr)
    var(--mobile-gutter);
  mix-blend-mode: plus-lighter;
  pointer-events: none;
  touch-action: none;

  .mobile-pages.interactive:not(.page-cover) & {
    pointer-events: auto;
  }
}

// ── AMLL .phonySmallCover ──
.mobile-cover-slot {
  grid-area: controls / cover-side;
  pointer-events: none;
}

.mobile-small-controls {
  grid-area: controls / info-side;
  align-self: center;
  padding-left: 12px;
  min-width: 0;
  opacity: var(--compact-fade);
}

.mobile-small-controls-inner {
  --info-name: 1.05rem;
  --info-artists: 0.875rem;
  --info-gap: 2px;
  min-width: 0;
  display: flex;
  align-items: center;
  will-change: transform, opacity;
}

// Star and more, or shuffle and repeat: one cell, so the title's width never moves.
.mobile-header-tools {
  display: grid;
  margin-left: 12px;
  flex-shrink: 0;

  > * {
    grid-area: 1 / 1;
    justify-self: end;
    align-self: center;
  }

  > [inert] {
    pointer-events: none;
  }
}

// The width of star and more (24 + 12 + 24), so the swap keeps the title's width.
.mobile-header-modes {
  --queue-mode-size: 30px;
  --queue-mode-gap: 0px;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  opacity: var(--header-modes-fade);
}

.mobile-header-actions {
  gap: 12px;

  // Only when the modes exist: personal FM keeps star and more in the queue.
  .mobile-header-modes + & {
    opacity: var(--header-actions-fade);
  }
}

// In the artwork's column, so its touches never cover the controls beside it.
@media (orientation: landscape) {
  .mobile-compact-header {
    width: calc(50% - 16px);
    grid-template-columns:
      var(--mobile-gutter) [cover-side] var(--mobile-small-cover)
      [info-side] minmax(0, 1fr);
  }
}
</style>
