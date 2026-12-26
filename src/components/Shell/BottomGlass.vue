<template>
  <div
    :class="['bottom-glass', { dark: setting.getSiteTheme === 'dark', 'has-player': hasPlayer }]"
    aria-hidden="true"
  />
</template>

<script setup lang="ts">
import { settingStore } from "@/store";

defineProps<{ hasPlayer: boolean }>();
const setting = settingStore();
</script>

<style lang="scss" scoped>
// Mobile bottom glass — one shared surface for the mini player AND the tab bar. Both of
// those paint transparent on mobile, so the two bars read as a single material with no
// seam and no color step between them. Sits at z-index 1 (above the content layer, below
// .player's 2 and the tab bar's 1000), so the bars' own text and controls stay crisp on
// top of it.
//
// The top edge is a hard boundary, deliberately: the glass covers the bar rect and
// nothing above it. A gradient taper reaching up into the page blurs the bottom of the
// content itself, which reads as a smeared strip rather than as a surface.
.bottom-glass {
  display: none;
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  // Exactly the bars that are on screen right now — the tab bar alone, or the tab bar plus
  // the mini player. --app-tab-bar-height already carries the home-indicator inset.
  height: var(--app-bottom-chrome);
  z-index: 1;
  pointer-events: none;
  background-color: var(--material-regular-bg);
  // Share the navigation material so text contrast follows the appearance tokens.
  // Prefixed FIRST, standard LAST — not cosmetic. The CSS minifier treats the two as
  // duplicate declarations of one property and keeps only the last, so writing the
  // standard one first ships a -webkit--only rule and the blur disappears entirely in
  // any engine without the alias. Every other backdrop-filter in this project is ordered
  // the same way for that reason.
  -webkit-backdrop-filter: var(--material-filter);
  backdrop-filter: var(--material-filter);
  // Dissolves with the mini bar's own surface when BigPlayer takes over, so the glass
  // does not outlive the bar it belongs to. Safe on this element: its own opacity
  // composites the already-filtered backdrop. It would NOT be safe on an ancestor —
  // opacity < 1 there makes a backdrop root and the blur silently samples an empty group.
  opacity: var(--mobile-mini-player-ui-opacity, 1);
  // Grown from the bottom edge rather than translated. The previous version kept one box
  // as tall as the *full* bar stack and pushed the mini player's share below the window
  // when there was no mini player — so 70 of its 126px hung outside the viewport. A
  // backdrop-filter box that extends past the viewport edge does not get a backdrop
  // snapshot for the part that is outside it, and Chromium (WebView2 and Android WebView
  // included) then paints the whole box as its flat tint with no blur at all. That is why
  // the tab bar stopped frosting the content behind it in exactly the state where the mini
  // player was hidden, while the identical glass looked right the moment a track started.
  // Sizing the box keeps every pixel of it on screen in both states.
  //
  // Height is not compositable, so this repaints the blur for the 300ms of the mini
  // player's own enter/leave — bounded, and cheaper at rest than permanently filtering a
  // box that was 55% off-screen.
  transition:
    height var(--duration-300) cubic-bezier(0.65, 0.05, 0.36, 1),
    background-color var(--duration-300) var(--ease-out);
  // Two jobs in one property. The inset hairline is the specular top edge every real
  // glass surface has, and it is what makes this read as a pane rather than as a washed
  // rectangle. It doubles as the readability fix the removed border used to provide: a
  // defined edge separates bar from content, where a blur gradient only muddled both.
  // The outer shadow is deliberately tight — enough to lift the bar, not enough to
  // register as a band of its own.
  box-shadow:
    inset 0 1px 0 var(--material-highlight),
    0 -1px 3px rgb(0 0 0 / 4%);

  &.has-player {
    height: var(--app-bottom-chrome-with-player);
  }

  &.dark {
    box-shadow:
      inset 0 1px 0 var(--material-highlight),
      0 -1px 3px rgb(0 0 0 / 18%);
  }
}

@media (max-width: 768px) {
  .bottom-glass {
    display: block;
  }
}
</style>
