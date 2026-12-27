<!--
  Inside a box of a scrolling list, around all that the box holds: dissolves it over the foot of the
  list, in step with any scroll. The box keeps its own blend, which a mask on the list would shut in.

  Asks of the box to be a grid (or the window's margin would be the box's), and of the list
  `will-change: scroll-position`: below 1.5x Chromium otherwise scrolls it on the main thread, for
  its LCD text, and the windows run ahead of what they hold.

  Only under `.view-fade` (`viewTimelines`). Elsewhere these two boxes are not there, and the list's
  scroll handler masks the box itself (`edgeMask`).
-->
<template>
  <div :class="['foot-window', { off }]">
    <div class="foot-content"><slot /></div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  /** Shows the content whole, as for a row that is dragged out of its place in the list. */
  off?: boolean;
}>();
</script>

<style lang="scss" scoped>
@use "@/style/mask" as *;

// `FOOT` in BigPlayer/listEdges.ts.
$foot: 72px;
// The window ends this far below the list. Where it ended with the list, its last row of pixels got
// no mask (as in OverflowMarquee).
$below: 8px;
// The part of the window that fades, which is also how much taller it is than its content.
$fade: $foot + $below;

.foot-window,
.foot-content {
  display: contents;
}

// A mask that moves is the main thread's, and trails a quick scroll, which the compositor draws
// alone. So the mask stands still in a window that a `translate` holds on the list's foot, and the
// opposite one keeps the content where the list has it: the compositor does both. It lasts while the
// content passes from below the list to above the fade. `both`: content still below is masked
// already, and content past the fade stays so, or its mask would come back late.
.view-fade .foot-window:not(.off) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  margin-top: -$fade;
  padding-top: $fade;
  // It lies over the boxes next to it.
  pointer-events: none;
  view-timeline-name: --foot-window;
  // Not the list's scroll padding.
  view-timeline-inset: 0px;
  // Two animations: with the mask in it, the first would leave the compositor. The mask is one at
  // all because in a list too short to scroll there is no timeline, and nothing holds the window.
  animation:
    foot-window linear both,
    foot-mask linear both;

  > .foot-content {
    display: block;
    min-width: 0;
    pointer-events: auto;
    animation: foot-content linear both;
  }
}

// A rule of its own: the minifier folds a timeline written beside `animation` into the shorthand,
// which Chromium rejects (dropping the whole declaration).
.view-fade .foot-window:not(.off),
.view-fade .foot-window:not(.off) > .foot-content {
  animation-timeline: --foot-window;
  animation-range: entry-crossing $fade entry-crossing calc(100% + #{$foot});
}

@keyframes foot-window {
  from {
    translate: 0 calc(#{$fade + $below} - 100%);
  }

  to {
    translate: 0 $fade;
  }
}

@keyframes foot-content {
  from {
    translate: 0 calc(100% - #{$below});
  }

  to {
    translate: 0 (-$fade);
  }
}

@keyframes foot-mask {
  from,
  to {
    @include mask(linear-gradient(to top, transparent $below, #000 $fade));
  }
}
</style>
