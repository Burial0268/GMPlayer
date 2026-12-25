<!--
  The comments of the desktop panel. A plain list, not n-virtual-list: its rows sit in a translated
  box, and that transform isolates every row's plus-lighter from the cover. "Load more" is a click,
  so it stays short.
-->
<template>
  <div ref="listRef" class="comment-list" @scroll.passive="fadeFallback">
    <div
      v-for="(item, index) in comments.slice(0, shown)"
      :key="item.commentId"
      :class="[
        'comment-row',
        {
          'comment-row-even': index % 2 === 1,
          'comment-row-first': index === 0,
          'comment-row-last': index === comments.length - 1,
        },
      ]"
    >
      <span class="comment-row-bg" aria-hidden="true" />
      <Comment :commentData="item" :resourceId="songId" :animated="false" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import Comment from "@/components/Comment/index.vue";
import type { useCommentThread } from "@/composables/useCommentThread";
import { viewTimelines } from "@/utils/ui/viewTimelines";

const props = defineProps<{
  comments: ReturnType<typeof useCommentThread>["visible"]["value"];
  songId: number;
}>();

const listRef = ref<HTMLElement | null>(null);

// A page of rows mounted in one go held a single frame for a quarter second (WebKit): they come one
// per frame from the top.
const shown = ref(0);
let growing = 0;
let grownAt = 0;
const grow = (now: number) => {
  growing = 0;
  if (shown.value >= props.comments.length) return;
  // One per 60th of a second at least: where a frame takes longer, one per frame crawls.
  shown.value += Math.max(1, Math.round((now - (grownAt || now)) / 16));
  grownAt = now;
  growing = requestAnimationFrame(grow);
};
watch(
  () => props.comments.length,
  () => {
    if (growing) return;
    grownAt = 0;
    growing = requestAnimationFrame(grow);
  },
  { immediate: true },
);
onBeforeUnmount(() => cancelAnimationFrame(growing));

/**
 * Rows fade in and out over the list's edges, per row: a mask on the list would isolate every
 * row's plus-lighter from the cover. With `viewTimelines` the stylesheet does that on the
 * compositor and this does nothing; elsewhere it fades the row crossing each edge, found by
 * hit-testing rather than walking the list.
 */
const FADE_BAND = 28; // px, the stylesheet's animation-range
let fadedRows = new Map<HTMLElement, number>();
const fadeFallback = () => {
  const list = listRef.value;
  if (viewTimelines || !list) return;
  const box = list.getBoundingClientRect();
  // Every read before the first write: a write in between would restyle the list for the next read.
  const faded = new Map<HTMLElement, number>();
  for (const y of [box.top + 1, box.bottom - 1]) {
    for (const node of document.elementsFromPoint(box.left + box.width / 2, y)) {
      const row = node.closest<HTMLElement>(".comment-row");
      if (!row || !list.contains(row)) continue;
      const { top, bottom } = row.getBoundingClientRect();
      const visible = Math.min(bottom - box.top, box.bottom - top) / FADE_BAND;
      if (visible < 1) faded.set(row, Math.max(0, visible));
    }
  }
  for (const [row, visible] of faded) row.style.setProperty("--row-fade", String(visible));
  for (const row of fadedRows.keys()) if (!faded.has(row)) row.style.removeProperty("--row-fade");
  fadedRows = faded;
};
// The row resting across the bottom edge needs its fade before any scroll.
watch(shown, fadeFallback, { flush: "post" });
</script>

<style lang="scss" scoped>
@use "./stage-box" as *;

.comment-row-bg,
.comment-row :deep(:is(.user, .review)) {
  @include stage-box;
}

.comment-row :deep(.review) {
  mix-blend-mode: plus-lighter;
}

.comment-list {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px 0 28px;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.comment-row {
  position: relative;
  box-sizing: border-box;
  padding: 4px 6px;
}

// The zebra fill is a sibling of the comment, not the row's background: the row is an ancestor
// of the text, so it can carry neither the stage shift nor the edge fade. Positioned and first,
// it paints under the comment's boxes, which the transform above already positions.
.comment-row-bg {
  position: absolute;
  inset: 0;
  background-color: color-mix(in srgb, var(--main-cover-color) 7%, transparent);
}

// Over the stage's own transition it left the tint without one: gone at once on closing, the text
// still fading.
.comment-row-bg:not(.stage-switching *) {
  transition: background-color var(--duration-150) var(--ease-out);
}

.comment-row-even > .comment-row-bg {
  background-color: color-mix(in srgb, var(--main-cover-color) 12%, transparent);
}

.comment-row-first > .comment-row-bg {
  border-top-left-radius: var(--radius-md);
  border-top-right-radius: var(--radius-md);
}

.comment-row-last > .comment-row-bg {
  border-bottom-right-radius: var(--radius-md);
  border-bottom-left-radius: var(--radius-md);
}

@media (hover: hover) {
  .comment-row:hover > .comment-row-bg {
    background-color: color-mix(in srgb, var(--main-cover-color) 18%, transparent);
  }
}

:deep(.comment) {
  --n-color: transparent !important;
  --n-color-hover: transparent !important;
  --n-border-color: transparent !important;
  height: auto;
  margin: 0;
  color: var(--main-cover-color);
  border: 0;
  background-color: transparent !important;
  box-shadow: none;
}

:deep(.comment .n-card__content) {
  padding: 11px !important;
}

:deep(.comment .n-text) {
  color: inherit;
}

:deep(.comment .user) {
  min-width: 38px !important;
  width: 38px !important;
  margin-right: 9px !important;
}

:deep(.comment .avatar) {
  width: 36px !important;
  height: 36px !important;
}

:deep(.comment .associator) {
  display: none !important;
}

:deep(.comment .review) {
  min-width: 0;
}

:deep(.comment .content) {
  overflow-wrap: anywhere;
  font-size: 0.78rem;
  line-height: 1.48;
}

:deep(.comment .beReplied) {
  font-size: 0.72rem !important;
  background: color-mix(in srgb, var(--main-cover-color) 7%, transparent) !important;
}

:deep(.comment .thing) {
  margin-top: 8px !important;
  font-size: 0.68rem;
}

:deep(.comment .thing .item) {
  margin-right: 7px !important;
  font-size: 0.68rem !important;
}

// The rows of the first screen come up as they arrive.
.comment-row:nth-child(-n + 8) .comment-row-bg,
.comment-row:nth-child(-n + 8) :deep(:is(.user, .review)) {
  animation: comment-row-arrive 0.32s var(--ease-out) backwards;
}

@keyframes comment-row-arrive {
  from {
    opacity: 0;
    translate: 0 10px;
  }
}

@keyframes comment-row-arrive-filter {
  from {
    filter: opacity(0);
    translate: 0 10px;
  }
}

// WebKit blends a box with the cover only from a layer of its own (as in PlayerQueueList). With
// `.view-fade` the scroll animation gives it one.
.desktop-comment-panel:not(.view-fade) .comment-row :deep(.review) {
  will-change: opacity;
}

// Rows fade over the list's edges (FADE_BAND in the script): in over the first 28px of entering,
// out over the last 28px of leaving. On the row's boxes, never the row (an ancestor of the text).
// The exit fade is listed last, so it takes over from the entry fade once it has begun; the
// keyframes leave out the resting end, which is then the opacity underneath.
.view-fade {
  .comment-row {
    view-timeline: --comment-row block;
  }

  .comment-row-bg,
  .comment-row :deep(:is(.user, .review)) {
    animation:
      comment-row-in linear both,
      comment-row-out linear forwards;
  }

  // Rules of their own (as in PlayerQueueList): the minifier folds a timeline written beside
  // `animation` into the shorthand, which Chromium rejects (dropping the whole declaration).
  .comment-list .comment-row-bg,
  .comment-list .comment-row :deep(:is(.user, .review)) {
    animation-timeline: --comment-row, --comment-row;
    animation-range:
      entry 0% entry 28px,
      exit calc(100% - 28px) exit 100%;
  }

  // Chromium starts no transition on a property that has an animation, so with the stage these fade
  // by a filter (as in DesktopQueuePanel).
  .stage-switching & .comment-row-bg,
  .stage-switching & .comment-row :deep(:is(.user, .review)) {
    opacity: var(--comment-box-opacity);
    filter: opacity(var(--stage-opacity, 1));
    transition:
      filter 0.62s var(--ease-out) 0.06s,
      transform 0.8s cubic-bezier(0.3, 0.7, 0.5, 1);
  }

  // The first rows arrive as well.
  .comment-row:nth-child(-n + 8) .comment-row-bg,
  .comment-row:nth-child(-n + 8) :deep(:is(.user, .review)) {
    animation:
      comment-row-arrive-filter 0.32s var(--ease-out) backwards,
      comment-row-in linear both,
      comment-row-out linear forwards;
  }

  .comment-list .comment-row:nth-child(-n + 8) .comment-row-bg,
  .comment-list .comment-row:nth-child(-n + 8) :deep(:is(.user, .review)) {
    animation-timeline: auto, --comment-row, --comment-row;
    animation-range:
      normal,
      entry 0% entry 28px,
      exit calc(100% - 28px) exit 100%;
  }
}

@keyframes comment-row-in {
  from {
    opacity: 0;
  }
}

@keyframes comment-row-out {
  to {
    opacity: 0;
  }
}
</style>
