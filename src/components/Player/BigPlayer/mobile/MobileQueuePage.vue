<!--
  Under the compact header, above the controls, on the big player's background. Not a stacking
  context, and nothing on it or its panel fades or transforms: the rows blend their own boxes
  (PlayerQueueList), and any of those would shut their plus-lighter in. They fade by the inherited
  `--queue-fade`; the panel rises by `top`.
-->
<template>
  <div
    ref="layer"
    class="mobile-queue-layout"
    data-navigation-layer="queue-player"
    :inert="page !== 'queue'"
    v-bind="dragListeners"
  >
    <div class="mobile-queue-panel">
      <PlayerQueueList
        v-if="music.getPlaylists.length"
        ref="list"
        class="mobile-queue-list"
        row-prefix="mobile-queue"
        :now-playing="false"
      />
      <div v-else class="queue-empty">{{ $t("other.playlistEmpty") }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { musicStore } from "@/store";
import PlayerQueueList from "../queue/PlayerQueueList.vue";
import { useMobilePlayer } from "./context";
import { useFrameVar } from "./useFrameVar";
import { useVerticalDrag } from "./useVerticalDrag";

const music = musicStore();
const { pages, shared } = useMobilePlayer();
const { page } = pages;

const layer = ref<HTMLElement | null>(null);
const list = ref<InstanceType<typeof PlayerQueueList> | null>(null);
useFrameVar(layer, "--queue-fade", () => pages.compactFade() * pages.queueShare(), pages.axes);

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

const locate = (smooth: boolean) => {
  if (page.value === "queue") void nextTick(() => list.value?.scrollToCurrent(smooth));
};
watch(page, () => {
  if (music.showBigPlayer) locate(false);
});
watch(
  () => music.persistData.playSongIndex,
  () => locate(true),
);
</script>

<style lang="scss" scoped>
.mobile-queue-layout {
  --queue-fade: 0;
  grid-row: main-view;
  grid-column: 1 / 2;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: 1fr;
  pointer-events: none;
  overflow: hidden;
}

// Rows inset their content 8px inside their highlight, so covers and titles land on the gutter.
// The top padding sits under the compact header, the bottom one under the controls.
.mobile-queue-panel {
  position: relative;
  top: calc((1 - var(--queue-fade)) * 24px);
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
  padding: 4px 0 12px;
  // No `contain: paint`: it makes the list an isolated group, and the rows' plus-lighter would
  // blend with its transparent box instead of the background. Shows only with cover colour on.
}

.queue-empty {
  height: 40vh;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  font-size: 0.95rem;
  mix-blend-mode: plus-lighter;
  opacity: calc(0.56 * var(--queue-fade));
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
