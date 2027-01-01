<template>
  <div
    :class="[
      'queue-row',
      {
        history: item.history,
        swiping: swipe,
        lifted: drag,
        tracking: swipe?.tracking || (drag && !drag.released),
      },
    ]"
  >
    <!-- The row is see-through (it blends with the cover), so the action exists only where a
         swipe has uncovered it, sized to the swipe. -->
    <button
      v-if="swipe"
      class="queue-row-delete"
      type="button"
      tabindex="-1"
      :style="{ width: `${-swipe.x}px` }"
      @click="$emit('remove')"
    >
      {{ $t("player.queue.remove") }}
    </button>
    <div v-if="drag" class="queue-row-lift" :style="place"></div>
    <div
      class="queue-row-body"
      :role="readOnly ? undefined : 'button'"
      :tabindex="readOnly ? undefined : 0"
      @pointerdown="$emit('press', $event)"
      @click="$emit('tap')"
      @keydown.enter.prevent="$emit('tap')"
    >
      <div class="queue-cover" :style="place">
        <ListEdgeFade :off="!!drag">
          <img :src="coverOf(item.song, 96)" alt="" loading="lazy" />
        </ListEdgeFade>
      </div>
      <!-- Everything but the cover in one box, which is the row's only blend and fade. -->
      <div class="queue-row-text" :style="place">
        <ListEdgeFade :off="!!drag">
          <div class="queue-row-content">
            <div class="queue-info">
              <div class="queue-name text-hidden">{{ item.song.name }}</div>
              <div class="queue-artists text-hidden">{{ artistsOf(item.song) }}</div>
            </div>
            <button
              v-if="!readOnly && !touchOnly && !item.history"
              class="queue-remove"
              type="button"
              :aria-label="$t('player.queue.remove')"
              @click.stop="$emit('remove')"
            >
              <n-icon size="18" :component="DeleteRound" />
            </button>
            <button
              v-if="reorderable && !item.history"
              class="queue-handle"
              type="button"
              :aria-label="$t('player.queue.reorder')"
              @pointerdown.stop="$emit('grab', $event)"
              @click.stop
            >
              <n-icon size="22" :component="DragHandleRound" />
            </button>
          </div>
        </ListEdgeFade>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** One song of the big player's queue, or of what was played before it. The list owns its gestures. */
import { computed, type CSSProperties } from "vue";
import { DeleteRound, DragHandleRound } from "@vicons/material";
import ListEdgeFade from "@/components/Common/ListEdgeFade.vue";
import type { QueueRow } from "./queueGroups";
import { artistsOf, coverOf } from "./queueSong";
import type { Drag } from "./useQueueReorder";
import type { Swipe } from "./useQueueSwipe";

const props = defineProps<{
  item: QueueRow;
  /** This row's own swipe, while there is one. */
  swipe?: Swipe;
  /** The reorder, while it is this row that is dragged. */
  drag?: Drag;
  /** Px this row moves to make room for the dragged one. */
  shift: number;
  reorderable: boolean;
  readOnly: boolean;
  /** No mouse: a song is removed by a swipe, without a button for it. */
  touchOnly: boolean;
}>();
defineEmits<{ press: [PointerEvent]; grab: [PointerEvent]; tap: []; remove: [] }>();

// For each box of the row, never for the row or its body: a transform (or a z-index) on either
// isolates the text, and its plus-lighter is gone for as long as the row moves.
const place = computed<CSSProperties | undefined>(() => {
  const x = props.swipe?.x ?? 0;
  const y = props.drag?.dy ?? props.shift;
  return x || y ? { transform: `translate(${x}px, ${y}px)` } : undefined;
});
</script>

<style lang="scss" scoped>
@use "@/style/mask" as *;

.queue-row {
  position: relative;
  height: var(--queue-row);
  // `TITLE_END` and `TITLE_FADE` in useQueueEdgeFade.
  --head-end: 38px;
  --head-fade: 20px;

  // Not at other times: a dragged row's boxes leave it. `clip`, or the row would be the scroller
  // its boxes' timelines look for.
  &.swiping {
    overflow: clip;
    border-radius: var(--radius-md);
  }

  &.history :is(.queue-cover img, .queue-row-content) {
    opacity: 0.55;
  }
}

// Rows dissolve over the foot and under the sticky title (ListEdgeFade). That is in the row's boxes,
// never on the row: an element with an opacity or a mask is an isolated group, and every plus-lighter
// inside it would blend with its row instead of with the cover behind. An element carrying both its
// own opacity and the blend still blends. `--edge-mask` is the same without `viewTimelines`
// (useQueueEdgeFade).
.queue-row-body > * {
  @include mask(var(--edge-mask, none));
  transition: transform var(--duration-200) var(--ease-out);
}

// WebKit blends a box with the cover only from a layer of its own. The panel's fade gives the text
// one, so without this it was bright until the fade ended and dim from then on. Only rows in view:
// each layer costs its neighbours one too.
.player-queue:not(.view-fade) .queue-row:not(.buffered) .queue-row-text {
  will-change: opacity;
}

.queue-row-lift {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--main-cover-color, #fff) 23%, transparent);
  box-shadow: 0 8px 24px rgb(0 0 0 / 22%);
}

// Over the other rows, box by box, and moved by the compositor alone. It leaves the place whose
// edge fade it had.
.queue-row.lifted :is(.queue-row-lift, .queue-row-body > *) {
  z-index: 2;
  @include mask(none);
  transition: transform 0.16s var(--ease-out);
  will-change: transform;
}

.queue-row.tracking :is(.queue-row-lift, .queue-row-delete, .queue-row-body > *),
.settling .queue-row-body > * {
  transition: none !important;
}

// Not positioned, or it would lie over the delete action.
.queue-row-body {
  height: var(--queue-row);
  display: grid;
  grid-template-columns: var(--queue-cover) minmax(0, 1fr);
  align-items: center;
  gap: 0.75em;
  // `ROW_INSET` in useQueueEdgeFade, whatever the row's height.
  padding: 6px 8px;
  --queue-cover: calc(var(--queue-row) - 12px);
  box-sizing: border-box;
  cursor: pointer;
  // Vertical pans scroll the list; horizontal ones are the swipe to remove.
  touch-action: pan-y;
  border-radius: var(--radius-md);
  // Not the phone's press scale (global.scss): it isolates the text. The background answers a press.
  transform: none;

  // Dragged by its handle it is pressed too, but its place is empty.
  .queue-row:not(.lifted) &:active {
    background: color-mix(in srgb, var(--main-cover-color, #fff) 8%, transparent);
  }
}

.queue-row-delete {
  position: absolute;
  inset: 0 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  padding: 0;
  white-space: nowrap;
  transition: width var(--duration-200) var(--ease-out);
  border: 0;
  background: #ff3b30;
  color: #fff;
  font: inherit;
  font-size: 0.9rem;
  font-weight: 600;
}

.queue-cover {
  display: grid;

  img {
    display: block;
    width: var(--queue-cover);
    height: var(--queue-cover);
    border-radius: var(--radius-sm);
    object-fit: cover;
  }
}

.queue-row-text {
  // Never inside another blending box: see PlayerQueueList.
  mix-blend-mode: plus-lighter;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  // As tall as the cover, whose place in the row the edges are drawn for (`ROW_INSET`).
  align-self: stretch;
  align-items: center;
}

.queue-row-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
}

.queue-remove,
.queue-handle {
  appearance: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.55;
}

.queue-handle {
  cursor: grab;
  // The handle takes the whole gesture: no scroll, no swipe.
  touch-action: none;

  .reordering & {
    cursor: grabbing;
  }
}

.queue-remove {
  opacity: 0;

  &:focus-visible {
    opacity: 0.8;
  }
}

@media (hover: hover) {
  .queue-row-body:hover .queue-remove {
    opacity: 0.7;
  }
}

.queue-info {
  min-width: 0;
}

.queue-name {
  font-size: 0.92em;
  font-weight: 600;
  line-height: 1.3;
}

.queue-artists {
  margin-top: 2px;
  font-size: 0.78em;
  opacity: 0.62;
}
</style>
