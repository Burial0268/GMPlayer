<!--
  Inside a box of a scrolling list, around all that the box holds: dissolves it over both ends of the
  list, in step with any scroll. The box keeps its own blend, which a mask on the list would shut in.

  At the top it fades over the list's first 12px. A box that leaves under a title sets where it is
  gone (`--head-end`, from the top of the list) and over how much it fades before (`--head-fade`).

  Asks of the box to be a grid (or the window's margin would be the box's), and of the list
  `will-change: scroll-position`: below 1.5x Chromium otherwise scrolls it on the main thread, for
  its LCD text, and the windows run ahead of what they hold.

  Only under `.view-fade` (`viewTimelines`). Elsewhere these two boxes are not there, and the list's
  scroll handler masks the box itself (`edgeMask`).
-->
<template>
  <div :class="['edge-window', { off, sticky }]">
    <div class="edge-content"><slot /></div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  /** Shows the content whole, as for a row that is dragged out of its place in the list. */
  off?: boolean;
  /** Sticks to the top of the list, so it does not fade there: its timeline takes it for gone. */
  sticky?: boolean;
}>();
</script>

<style lang="scss" scoped>
@use "@/style/mask" as *;

// The fades start at `FOOT` and `HEAD` (BigPlayer/listEdges.ts), and end this far inside the list.
$gone: 4px;
$foot: 72px - $gone;
$head: var(--head-fade, 8px);
$head-end: var(--head-end, $gone);
// The window cuts its content this far past where it is gone, and its mask reaches further by the
// border. Hiding is up to the cut and never to the mask, nor to the list's own edge: on Windows a
// cover that was all but out of the list had its last row of pixels there with no mask on it.
$cut: 2px;
$border: 4px;
$past: $cut + $border;
// From the top of the window to its content. It covers the head's fade when the foot's has passed.
$over: calc(#{$head} + #{$foot + $cut + $past});
// Chromium gives the compositor no animation that is past its end when the box is mounted, as those
// of a row mounted above the view are: on a quick way back it waited for the main thread. So the
// ranges go on for this many times the way that the window travels, which is their first `$done`.
$times: 100;
$done: 1%;

.edge-window,
.edge-content {
  display: contents;
}

// A mask that moves is the main thread's, and trails a quick scroll, which the compositor draws
// alone. So the mask stands still in a window that is held on the list's edge, the opposite movement
// keeps the content where the list has it, and the compositor does both. `translate` holds it on the
// foot, while the content passes from below the list to above the fade, and `transform` on the head,
// from the fade until the content is out of the window. `both`: content on its way to an edge is cut
// off already, or that would come late.
.view-fade .edge-window:not(.off) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  margin: calc(-1 * #{$over}) 0 (-$border);
  padding-top: calc(#{$over} - #{$border});
  border: solid transparent;
  border-width: $border 0;
  overflow-y: clip;
  // It lies over the boxes next to it.
  pointer-events: none;
  view-timeline-name: --edge-window;
  // Not the list's scroll padding.
  view-timeline-inset: 0px;
  // The mask is an animation because in a list too short to scroll there is no timeline, and nothing
  // holds the window; and one of its own, or the others would leave the compositor.
  animation:
    window-foot linear both,
    window-head linear both,
    window-mask linear both;

  > .edge-content {
    display: block;
    min-width: 0;
    pointer-events: auto;
    animation:
      content-foot linear both,
      content-head linear both;
  }

  &.sticky {
    animation-name: window-foot, none, window-mask;

    > .edge-content {
      animation-name: content-foot;
    }
  }
}

// A rule of its own: the minifier folds a timeline written beside `animation` into the shorthand,
// which Chromium rejects (dropping the whole declaration).
.view-fade .edge-window:not(.off),
.view-fade .edge-window:not(.off) > .edge-content {
  animation-timeline: --edge-window;
  animation-range:
    entry-crossing $over entry-crossing
      calc(#{$over} + #{$times} * (100% + #{$foot + $gone - $border} - #{$over})),
    exit-crossing calc(#{$foot + $cut + $past} - #{$head-end}) exit-crossing
      calc(#{$foot + $cut + $past} - #{$head-end} + #{$times} * (100% - #{$foot + $cut + $past})),
    normal;
}

// Both ends of every one: with an end left out, newer Chromium runs it on the main thread. The
// content starts and ends 2px outside the window.
@keyframes window-foot {
  from {
    translate: 0 calc(#{$over} - 100% + #{$past - $gone});
  }

  #{$done},
  to {
    translate: 0 ($foot + $cut);
  }
}

@keyframes content-foot {
  from {
    translate: 0 calc(100% + #{$gone - $cut});
  }

  #{$done},
  to {
    translate: 0 (-$foot - $cut);
  }
}

@keyframes window-head {
  from {
    transform: translateY(0);
  }

  #{$done},
  to {
    transform: translateY(calc(100% - #{$foot + $cut + $past}));
  }
}

@keyframes content-head {
  from {
    transform: translateY(0);
  }

  #{$done},
  to {
    transform: translateY(calc(-100% - #{$head} - #{$border}));
  }
}

@keyframes window-mask {
  from,
  to {
    @include mask(
      linear-gradient(
        transparent $past,
        #000 calc(#{$head} + #{$past}),
        #000 calc(100% - #{$foot + $past}),
        transparent calc(100% - #{$past})
      )
    );
  }
}
</style>
