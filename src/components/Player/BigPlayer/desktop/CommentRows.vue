<!--
  The comments of the desktop panel. A plain list, not n-virtual-list: its rows sit in a translated
  box, and that transform isolates every row's plus-lighter from the cover. "Load more" is a click,
  so it stays short.
-->
<template>
  <div ref="listRef" class="comment-list" @scroll.passive="follow">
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
      <div class="comment-row-bg" aria-hidden="true">
        <ListFootFade><div class="comment-row-tint"></div></ListFootFade>
      </div>
      <Comment :commentData="item" :resourceId="songId" :animated="false" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import Comment from "@/components/Comment/index.vue";
import ListFootFade from "@/components/Common/ListFootFade.vue";
import type { useCommentThread } from "@/composables/useCommentThread";
import { edgeMask, FOOT, HEAD } from "../listEdges";
import { useScrollAhead } from "../useScrollAhead";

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

/** The boxes of a row, and how far below its top each begins. */
const BOXES: [selector: string, inset: number][] = [
  [".comment-row-bg", 0],
  [".user, .review", 15],
];

/**
 * The list dissolves over its edges, per box: a mask on the list would isolate every row's
 * plus-lighter from the cover. With `viewTimelines` the stylesheet does that (ListFootFade and
 * `list-head`) and this does nothing; elsewhere it masks the rows on each edge, found by hit-testing
 * rather than walking the list. No row is as short as the foot, so none lies between two points that
 * far apart.
 */
let masked = new Map<HTMLElement, string>();
const maskEdges = (ahead: number) => {
  const list = listRef.value;
  if (!list) return;
  const view = list.getBoundingClientRect();
  const bottom = view.bottom + Math.min(0, ahead);
  const lines = [view.top + 1, view.top + HEAD, bottom - FOOT];
  for (let y = view.bottom - 1; y > bottom - FOOT; y -= FOOT) lines.push(y);
  // Every read before the first write: a write in between would restyle the list for the next read.
  const next = new Map<HTMLElement, string>();
  for (const y of lines) {
    for (const node of document.elementsFromPoint(view.left + view.width / 2, y)) {
      const row = node.closest<HTMLElement>(".comment-row");
      if (!row || !list.contains(row)) continue;
      // The row after it as well: the scroll may bring it in before the next drawing.
      for (const near of [row, row.nextElementSibling]) {
        if (!near) continue;
        const { top } = near.getBoundingClientRect();
        for (const [selector, inset] of BOXES)
          for (const box of near.querySelectorAll<HTMLElement>(selector))
            next.set(box, edgeMask(view.top - top - inset, bottom - top - inset));
      }
    }
  }
  for (const [box, mask] of next) box.style.setProperty("--edge-mask", mask);
  for (const box of masked.keys()) if (!next.has(box)) box.style.removeProperty("--edge-mask");
  masked = next;
};
const { follow, settle } = useScrollAhead(listRef, maskEdges);
// The row resting across the bottom edge needs its mask before any scroll.
watch(shown, settle, { flush: "post" });
</script>

<style lang="scss" scoped>
@use "@/style/mask" as *;
@use "./stage-box" as *;

.comment-row-bg,
.comment-row :deep(:is(.user, .review)) {
  @include stage-box;
  @include mask(var(--edge-mask, none));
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
  // `HEAD` and `FOOT`: at either end the last row clears the edge.
  padding: 12px 0 72px;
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
  display: grid;
}

.comment-row-tint {
  height: 100%;
  background-color: color-mix(in srgb, var(--main-cover-color) 7%, transparent);
  transition: background-color var(--duration-150) var(--ease-out);
}

.comment-row-even .comment-row-tint {
  background-color: color-mix(in srgb, var(--main-cover-color) 12%, transparent);
}

.comment-row-first .comment-row-tint {
  border-top-left-radius: var(--radius-md);
  border-top-right-radius: var(--radius-md);
}

.comment-row-last .comment-row-tint {
  border-bottom-right-radius: var(--radius-md);
  border-bottom-left-radius: var(--radius-md);
}

@media (hover: hover) {
  .comment-row:hover .comment-row-tint {
    background-color: color-mix(in srgb, var(--main-cover-color) 18%, transparent);
  }
}

:deep(.comment) {
  --n-color: transparent !important;
  --n-color-hover: transparent !important;
  --n-border-color: transparent !important;
  --n-box-shadow: none !important;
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

// WebKit blends a box with the cover only from a layer of its own (as in PlayerQueueList). With
// `.view-fade` the scroll animation gives it one.
.desktop-comment-panel:not(.view-fade) .comment-row :deep(.review) {
  will-change: opacity;
}

// The list's first 12px (`HEAD`), on the row's boxes and never on the row (an ancestor of the text).
// The picture is taller than any row and stays on the list's edge while the box crosses it. By the
// main thread, unlike the foot: 12px that come a frame late are not seen.
$list-head: exit-crossing calc(0% - 12px) exit-crossing 100%;

@keyframes list-head {
  from,
  to {
    @include mask(linear-gradient(transparent, #000 12px));
    -webkit-mask-size: 100% 4000px;
    mask-size: 100% 4000px;
    -webkit-mask-repeat: no-repeat;
    mask-repeat: no-repeat;
  }

  from {
    -webkit-mask-position: 0 -12px;
    mask-position: 0 -12px;
  }

  to {
    -webkit-mask-position: 0 calc(100% + 4000px);
    mask-position: 0 calc(100% + 4000px);
  }
}

.view-fade {
  // For the fades over the foot (ListFootFade).
  .comment-list {
    will-change: scroll-position;
  }

  .comment-row-bg,
  .comment-row :deep(:is(.user, .review)) {
    animation: list-head linear;
    animation-range: $list-head;
  }

  // The first rows arrive as well.
  .comment-row:nth-child(-n + 8) .comment-row-bg,
  .comment-row:nth-child(-n + 8) :deep(:is(.user, .review)) {
    animation:
      list-head linear,
      comment-row-arrive 0.32s var(--ease-out) backwards;
    animation-range: $list-head, normal;
  }

  // A rule of its own (as in PlayerQueueList): the minifier folds a timeline written beside
  // `animation` into the shorthand, which Chromium rejects (dropping the whole declaration).
  // `:nth-child(n)` puts it above the first rows', whose shorthand resets the timeline.
  .comment-list .comment-row:nth-child(n) .comment-row-bg,
  .comment-list .comment-row:nth-child(n) :deep(:is(.user, .review)) {
    animation-timeline: view(0px), auto;
  }
}
</style>
