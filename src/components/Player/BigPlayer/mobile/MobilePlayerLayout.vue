<!--
  The phone player's pages: the cover (layer 1), and the lyrics and the queue over it (layer 2),
  under one compact header.
-->
<template>
  <div
    :class="[
      'mobile-pages',
      `page-${pages.page.value}`,
      { interactive: sheet.touchable.value, tinted: setting.immersivePlayer },
    ]"
    :style="{ '--mobile-lyric-controls-height': `${controls.height.value}px` }"
  >
    <div ref="stage" class="mobile-player-stage">
      <!-- Top handle bar: tap or pull down closes the player from every page. -->
      <div
        ref="handle"
        class="mobile-thumb"
        v-bind="listeners.handle"
        @click="tap(() => void sheet.close())"
      >
        <div class="handle-bar"></div>
      </div>

      <MobileLyricsPage />
      <MobileQueuePage />
      <MobileCompactHeader v-bind="listeners.header" />
      <MobileCoverPage />

      <!-- What moves between the mini bar and the pages, over all of them. -->
      <MobileCoverFrame v-bind="listeners.cover" @click="tap(switchPage)" />
      <MobileSharedText kind="name" />
      <MobileSharedText kind="artists" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { useVerticalDrag } from "@/composables/useVerticalDrag";
import { settingStore } from "@/store";
import MobileCompactHeader from "./MobileCompactHeader.vue";
import MobileCoverFrame from "./MobileCoverFrame.vue";
import MobileCoverPage from "./MobileCoverPage.vue";
import MobileLyricsPage from "./MobileLyricsPage.vue";
import MobileQueuePage from "./MobileQueuePage.vue";
import MobileSharedText from "./MobileSharedText.vue";
import { useMobilePlayer } from "./context";
import { handleReveal } from "./playerMotion";

const setting = settingStore();
const { motion, pages, sheet, shared, controls } = useMobilePlayer();
const { stage } = shared.slots;
const handle = ref<HTMLElement | null>(null);
motion.track(
  () => [handle.value],
  (place) => ({ opacity: handleReveal(place) }),
);

/** Tapping the artwork: to the lyrics, and from either layer 2 page back to the cover. */
const switchPage = () =>
  void (pages.page.value === "cover" ? pages.openLyrics() : pages.leaveLayer2());

// A drag between the pages can end in a click on what it started from.
let swallowClick = false;
const tap = (action: () => void) => {
  if (!swallowClick) action();
  swallowClick = false;
};
useMotionInterruption(() => (swallowClick = false));

const drag = useVerticalDrag(
  ({ source, down }) => {
    const onCover = pages.page.value === "cover";
    // Layer 2 has nothing further up, and the header is only there over it.
    if (onCover ? source === "header" : !down) return;
    if (down && (onCover || source === "handle")) return sheet.pullDown();
    const switching = pages.drag(stage.value?.clientHeight ?? 0);
    if (source === "header") return switching;
    swallowClick = true;
    return {
      move: switching.move,
      end: () => {
        switching.end();
        setTimeout(() => (swallowClick = false), 180);
      },
      cancel: () => {
        switching.cancel();
        swallowClick = false;
      },
    };
  },
  { ignore: ".mobile-header-tools" },
);
const listeners = {
  handle: drag.listen("handle"),
  header: drag.listen("header"),
  cover: drag.listen("cover"),
};
</script>

<style lang="scss" scoped>
// The app draws edge to edge over the system bar, so the bottom bar must be lifted clear of the
// screen edge, never closer than Apple Music sits: Android's gesture inset (~16-24px) is far
// smaller than the iPhone's 34pt home-indicator area, and "inset + a little" crowded the edge.
// A browser keeps its own toolbar below the page, so the web build needs no lift.
// The whole selector inside `:global()`: Vue drops anything after a `:global(...)` part, which
// would set this on <html>, where `.mobile-pages`' own default overrides it. `html` outranks
// the scoped `.mobile-pages[data-v]` default whatever the source order.
:global(html.tauri-app .mobile-pages) {
  --mobile-controls-bottom-padding: max(
    calc(var(--app-safe-area-bottom, 0px) + 1rem),
    calc(44 * var(--mobile-px))
  );
}

.mobile-pages {
  --mobile-title-opacity: 1;
  --mobile-artists-opacity: 0.7;
  --mobile-time-opacity: 0.5;
  --mobile-controls-bottom-padding: calc(var(--app-safe-area-bottom, 0px) + 0.75rem);
  // Apple Music's side margin: artwork, controls, header and lyric text all start 32pt in.
  --mobile-gutter: 32px;
  // One pixel of the controls: 1px on a phone, less in a window too small for them (an Android
  // floating window), so they shrink with the artwork instead of taking its room. Measured
  // against the smallest screen the layout is drawn for, 360x640; landscape sets its own.
  --mobile-px: clamp(0.7px, min(100vh / 640, 100vw / 360), 1px);
  // Layer 2's header artwork: Apple's ~70pt at 393pt, scaled with the width; the height cap keeps
  // a short landscape phone's lyrics from losing their room to it.
  --mobile-small-cover: clamp(48px, min(18vw, 9vh), 76px);
  // 不设 z-index：靠 DOM 顺序垫在背景之上。它是歌词 plus-lighter 混合链上的祖先，成为
  // stacking context 会隔断混合。
  grid-row: 1 / -1;
  grid-column: 1 / 2;
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: hidden;

  &.tinted {
    --mobile-title-opacity: 0.85;
    --mobile-artists-opacity: 0.6;
    --mobile-time-opacity: 0.6;
  }

  @media (orientation: landscape) {
    --mobile-px: clamp(0.7px, 100vh / 360, 1px);
  }
}

// Must not carry transform, will-change, opacity or z-index: it sits on the plus-lighter blend
// chain to .mobile-player-shell (isolation: isolate).
.mobile-player-stage {
  position: absolute;
  inset: 0;
  display: grid;
  grid-template-rows: [thumb] calc(var(--app-safe-area-top, 0px) + 30px) [main-view] 1fr;
  grid-template-columns: 1fr;
  min-width: 0;
  min-height: 0;
}

// ── AMLL .thumb ──
.mobile-thumb {
  grid-row: thumb;
  // Explicit, or auto-placement moves it to a new column beside the backdrop, which spans its row.
  grid-column: 1 / 2;
  justify-self: center;
  align-self: end;
  z-index: 80;
  cursor: pointer;
  pointer-events: none;
  touch-action: none;
  width: 60px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;

  .interactive & {
    pointer-events: auto;
  }

  .handle-bar {
    width: 36px;
    height: 5px;
    background: rgba(255, 255, 255, 0.3);
    border-radius: 3px;
    transition: background var(--duration-200) var(--ease-out);
  }

  &:active .handle-bar {
    background: rgba(255, 255, 255, 0.5);
  }
}
</style>
