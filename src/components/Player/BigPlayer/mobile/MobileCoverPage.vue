<!--
  Layer 1: the artwork's slot, the song's info and the playback controls, which layer 2 keeps. Above
  both of its pages (lyrics 2, queue auto) at all times, so nothing changes level in mid-gesture;
  only its active children take the pointer.
-->
<template>
  <div class="mobile-cover-layout">
    <div ref="coverArtwork" class="mobile-cover-slot"></div>
    <div class="mobile-big-controls">
      <div class="mobile-big-controls-inner">
        <div ref="info" class="mobile-song-info-row" :inert="away" :aria-hidden="away">
          <MobileSongInfo layer="cover" />
          <MobileSongActions class="actions" size="calc(24 * var(--mobile-px))" />
        </div>
        <MobilePlaybackPanel />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import MobilePlaybackPanel from "./MobilePlaybackPanel.vue";
import MobileSongActions from "./MobileSongActions.vue";
import MobileSongInfo from "./MobileSongInfo.vue";
import { useMobilePlayer } from "./context";
import { useFrameVar } from "./useFrameVar";

const { pages, shared } = useMobilePlayer();
const { coverArtwork } = shared.slots;
const away = computed(() => pages.page.value !== "cover");

const info = ref<HTMLElement | null>(null);
useFrameVar(info, "--cover-fade", pages.coverFade, pages.axes);
</script>

<style lang="scss" scoped>
// Inherited by the few elements of the info row: see useFrameVar.
@property --cover-fade {
  syntax: "<number>";
  inherits: true;
  initial-value: 1;
}

.mobile-cover-layout {
  grid-row: main-view;
  grid-column: 1 / 2;
  position: relative;
  z-index: 3;
  // The artwork itself is a sibling: this group holds only its slot and the controls.
  mix-blend-mode: plus-lighter;
  overflow-y: hidden;
  display: grid;
  // 独立留出封面与 metadata 的间距，矮视口缩小封面而不挤掉留白。
  grid-template-rows: 1em [cover-view] minmax(0, 1fr) 20px [controls-view] auto;
  grid-template-columns: var(--mobile-gutter) [main-view] 1fr var(--mobile-gutter);
  pointer-events: none;
}

// ── AMLL .phonyBigCover ──
.mobile-cover-slot {
  grid-row: cover-view;
  grid-column: 2 / 3;
  justify-self: center;
  align-self: center;
  min-width: 0;
  min-height: 0;
  aspect-ratio: 1 / 1;
  width: 100%;
  max-height: 100%;
}

// ── AMLL .bigControls ──
.mobile-big-controls {
  grid-row: controls-view;
  grid-column: 2 / 3;
  min-width: 0;
  z-index: 2;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;
  text-shadow: 0 0 0.3em color-mix(in srgb, currentColor 15%, transparent);
  // --app-safe-area-bottom is env(safe-area-inset-bottom) on Tauri mobile,
  // 0px everywhere else — so this is a no-op on desktop / browser.
  padding-bottom: var(--mobile-controls-bottom-padding);
  // The progress and volume sliders shrink with the rest of the controls.
  --bouncing-slider-height: calc(20 * var(--mobile-px));
  --bouncing-slider-icon-size: calc(22 * var(--mobile-px));
  --bouncing-slider-icon-gap: calc(10 * var(--mobile-px));
}

.mobile-big-controls-inner {
  min-width: 0;
  will-change: transform, opacity;
}

.mobile-song-info-row {
  --info-name: calc(19.2 * var(--mobile-px));
  --info-artists: calc(14.4 * var(--mobile-px));
  --info-gap: 4px;
  display: flex;
  align-items: center;
  margin-bottom: calc(20 * var(--mobile-px));
  pointer-events: none;

  .mobile-pages.interactive.page-cover & {
    pointer-events: auto;
  }

  // Gone in the first half of the compact rise, while its texts travel up into the header.
  > * {
    opacity: var(--cover-fade);
  }

  .actions {
    flex-shrink: 0;
    gap: 16px;
    margin-left: 12px;
  }
}

// A phone on its side or a short window: the controls column is taller than the screen, so the
// artwork and the controls sit side by side.
// Columns: gutter | left | 32px | right | gutter, the halves equal, so the left one ends at
// 50% − 16px whatever the gutter.
@media (orientation: landscape) {
  .mobile-cover-layout {
    grid-template-rows: 8px [cover-view controls-view] minmax(0, 1fr);
    grid-template-columns:
      var(--mobile-gutter) minmax(0, 1fr) 32px minmax(0, 1fr)
      var(--mobile-gutter);
  }

  // The whole cell: the artwork is the largest square it holds, centred (useSharedElements).
  .mobile-cover-slot {
    align-self: stretch;
    max-height: none;
    aspect-ratio: auto;
    margin-bottom: var(--mobile-controls-bottom-padding);
  }

  .mobile-big-controls {
    grid-column: 4 / 5;
    align-self: end;
  }

  // Tighter: at 360px tall with the app's 44px bottom lift the portrait gaps overflow.
  .mobile-song-info-row {
    margin-bottom: 10px;
  }
}
</style>
