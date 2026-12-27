<!--
  Under the compact header, above the controls, on the big player's background. Not a stacking
  context, and nothing on it or its panel fades or transforms: the rows blend their own boxes
  (PlayerQueueList), and any of those would shut their plus-lighter in. Each box in view fades and
  rises by itself.
-->
<template>
  <div
    ref="layer"
    :class="['mobile-queue-layout', { away: !queueShown }]"
    data-navigation-layer="queue-player"
    :inert="page !== 'queue'"
    v-bind="dragListeners"
  >
    <div class="mobile-queue-panel">
      <PlayerQueueList ref="list" class="mobile-queue-list" row-prefix="mobile-queue" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { musicStore } from "@/store";
import PlayerQueueList from "../queue/PlayerQueueList.vue";
import { useVerticalDrag } from "@/composables/useVerticalDrag";
import { useMobilePlayer } from "./context";
import { contentReveal, headerShare, queueShare } from "./playerMotion";

/** Those that blend, or lie beside one that does. Rows out of sight are left alone. */
const BOXES =
  ".queue-section, .queue-empty, .queue-row:not(.buffered) :is(.queue-row-body > *, .queue-row-delete)";
/** Px the queue comes up by as it fades in. */
const RISE = 24;

const music = musicStore();
const { motion, pages, shared } = useMobilePlayer();
const { page, queueShown } = pages;

const layer = ref<HTMLElement | null>(null);
const list = ref<InstanceType<typeof PlayerQueueList> | null>(null);
motion.track(
  () => (queueShown.value && layer.value?.querySelectorAll<HTMLElement>(BOXES)) || [],
  (place) => {
    const share = headerShare(place) * queueShare(place) * contentReveal(place);
    // `translate`, not `transform`, which a row's swipe and reorder have.
    return share < 1 ? { opacity: share, translate: `0px ${(1 - share) * RISE}px` } : {};
  },
);

// Pulling down from the top of the list, or on an empty queue, returns to the cover. Not from a
// button: a drag on a row's reorder handle would pull the whole page down with it.
const dragListeners = useVerticalDrag(
  ({ down, scrollTop }) =>
    down && scrollTop <= 4 ? pages.drag(shared.slots.stage.value?.clientHeight ?? 0) : undefined,
  {
    ignore: "button",
    scrollTopAt: (target) => target.closest(".player-queue-scroll")?.scrollTop ?? 0,
  },
).listen("queue", { holdScroll: true });

// In place before the first frame that shows any of it, and the rows that puts there with the rest.
watch(
  queueShown,
  async (shown) => {
    if (!shown) return;
    list.value?.scrollToCurrent();
    await nextTick();
    motion.refresh();
  },
  { flush: "post" },
);
watch(
  () => music.persistData.playSongIndex,
  () => {
    if (page.value === "queue") void nextTick(() => list.value?.scrollToCurrent(true));
  },
);
</script>

<style lang="scss" scoped>
.mobile-queue-layout {
  grid-row: main-view;
  grid-column: 1 / 2;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: 1fr;
  pointer-events: none;
  overflow: hidden;

  // Nothing of it is rendered then. Hidden by opacity its boxes would keep their layers.
  &.away {
    content-visibility: hidden;
  }
}

// Rows inset their content 8px inside their highlight, so covers and titles land on the gutter.
// The top padding sits under the compact header, the bottom one under the controls.
.mobile-queue-panel {
  position: relative;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  padding: calc(12px + var(--mobile-small-cover) + 12px) calc(var(--mobile-gutter) - 8px)
    calc(var(--mobile-lyric-controls-height) + var(--mobile-controls-bottom-padding) + 12px);
  color: var(--main-cover-mix-color, rgb(239, 239, 239));

  .mobile-pages.interactive.page-queue & {
    pointer-events: auto;
  }
}

.mobile-queue-list {
  min-height: 0;
  overflow-x: clip;
  overscroll-behavior: contain;
  padding: 4px 0 0;
  // No `contain: paint`: it makes the list an isolated group, and the rows' plus-lighter would
  // blend with its transparent box instead of the background. Shows only with cover colour on.
}

// Under the header, in the artwork's column: the rows' 8px inset ends the text where the header
// ends. The controls are in the other column.
@media (orientation: landscape) {
  .mobile-queue-panel {
    width: calc(50% - 8px);
    padding-right: 0;
    padding-bottom: calc(var(--mobile-controls-bottom-padding) + 12px);
  }
}
</style>
