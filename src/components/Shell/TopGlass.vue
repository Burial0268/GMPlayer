<template>
  <div
    ref="rootRef"
    :class="['content-top-shadow', { dark: setting.getSiteTheme === 'dark', scrolled: shown }]"
    aria-hidden="true"
  >
    <div v-for="step in 5" :key="step" class="nav-blur-step" />
    <div class="nav-blur-tint" />
  </div>
</template>

<script setup lang="ts">
/** The glass under a phone's nav. It comes only as content passes beneath it (`useGlassProgress`). */
import { settingStore } from "@/store";
import { useGlassProgress } from "./useGlassProgress";

const setting = settingStore();
const rootRef = ref<HTMLElement | null>(null);
const { shown, follow } = useGlassProgress(rootRef);

defineExpose({ element: rootRef, follow });
</script>

<style lang="scss" scoped>
// A custom property is only interpolatable if it is registered with a type —
// an unregistered one is a token string and would jump 0 -> 1 with no
// in-between. Registering <number> is what makes the blur radius itself
// animate, rather than cross-fading a sharp copy against a blurred one.
// Must be top-level: @property is not scoped and is ignored inside a selector.
@property --nav-glass-progress {
  syntax: "<number>";
  inherits: true;
  initial-value: 0;
}

// Mobile header glass, modelled on the iOS UIVisualEffectView backdrop.
//
// The system effect is not a blur — it is a filter chain on a CABackdropLayer:
// gaussianBlur -> colorSaturate (~1.8) -> colorBrightness -> luminanceCurveMap.
// The last two are what sell it: they compress the backdrop's dynamic range
// toward the material's own tone, so it reads as frosted glass instead of a
// blurry photograph. Blur alone always looks cheap, however well it is ramped.
//
// Each step below carries a *fifth* of the grade. Because a backdrop-filter
// samples everything already painted behind it — earlier siblings included — the
// grades compound multiplicatively down the stack, so each value is the 5th root
// of the target rather than the target itself. The payoff is that the color
// grading ramps out along the exact same masks as the blur, for free, instead of
// needing its own gradient. Do not "simplify" these into one strong grade on a
// single layer: that reintroduces a hard edge in color where the blur has none.
// --nav-glass-progress (0..1) scales every radius and the whole grade, so the
// material genuinely grows out of nothing instead of being cross-faded on top of
// the sharp page. It is a registered property (see @property above) purely so it
// can be interpolated; where that is unsupported it still substitutes fine and
// just switches discretely.
// $in/$out is the progress window over which this layer fades up. Layers are
// staggered, so the *effective* radius still ramps with progress even though each
// layer's own radius never changes.
//
// Fixed radius is the point. A changing blur radius invalidates the filter chain
// every frame, forcing all five gaussian passes to re-run — including after
// scrolling stops, when the backdrop is static and nothing else needs redoing.
// Opacity leaves the blurred result cacheable and composites it at varying alpha,
// which is why the fade no longer stutters. Cross-fading adjacent layers is
// imperceptible here because the radii differ by under a pixel.
@mixin nav-blur-step($radius, $solid, $mid, $fade, $in, $out) {
  -webkit-backdrop-filter: blur($radius) var(--nav-glass-grade);
  backdrop-filter: blur($radius) var(--nav-glass-grade);
  opacity: clamp(0, calc((var(--nav-glass-progress) - #{$in}) / #{$out - $in}), 1);
  // A three-stop mask; the middle stop biases the falloff toward ease-out so the
  // ramp does not read as a straight linear wipe.
  -webkit-mask-image: linear-gradient(
    to bottom,
    #000 $solid,
    rgba(0, 0, 0, 0.45) $mid,
    transparent $fade
  );
  mask-image: linear-gradient(to bottom, #000 $solid, rgba(0, 0, 0, 0.45) $mid, transparent $fade);
}

.content-top-shadow {
  // Per-step color grade. Compounds across the 5 steps — see the mixin comment.
  // Saturation is the iOS "material" tell; brightness/contrast stand in for
  // colorBrightness + luminanceCurveMap (CSS has no per-channel curve map).
  // Each value is the 5th root of the target, since all five steps compound:
  // 1.125^5 = 1.80 saturation, 1.012^5 = 1.06 brightness, 0.988^5 = 0.94 contrast.
  //
  // Static, NOT scaled by progress. Layer opacity already ramps the grade — a
  // half-faded layer contributes half its grade — and keeping the filter chain
  // constant is what lets the blurred result stay cached across the fade instead of
  // being recomputed every frame.
  --nav-glass-grade: saturate(112.5%) brightness(101.2%) contrast(98.8%);
  // Tint = the material's own tone. Kept low because the grade above is doing
  // most of the separation work; a heavy tint just reproduces the old gray mask.
  --nav-blur-tint-top: rgba(252, 252, 253, 0.44);
  --nav-blur-tint-mid: rgba(252, 252, 253, 0.13);

  display: none;
  position: absolute;
  top: calc(var(--content-stage-padding-top) - 1px);
  right: calc(var(--content-stage-padding-right) + 1px);
  left: calc(var(--content-stage-padding-x) + 1px);
  z-index: 2;
  height: 128px;
  overflow: hidden;
  pointer-events: none;
  border-radius: calc(var(--radius-panel) - 1px) calc(var(--radius-panel) - 1px) 0 0;
  // --nav-glass-progress (0..1) is written from JS each frame; see the scroll
  // section in the script. It scrubs against scroll position rather than playing as
  // a fixed-duration animation, so the material tracks the finger instead of firing
  // a 300ms cue on a threshold, and it is rate-limited there so a flick back to the
  // top still unwinds as a visible fade.
  //
  // Deliberately NOT a CSS transition on this variable: that would re-add lag on
  // every scroll, and cannot distinguish an ordinary scroll from a jump. Also
  // deliberately not the parent's opacity — an ancestor with opacity < 1 becomes a
  // backdrop root, isolating descendant backdrop-filters so they sample an empty
  // group and the blur vanishes. visibility only gates the passes at rest, and
  // flips at exactly zero, where there is nothing left to see.
  --nav-glass-progress: 0;
  visibility: hidden;
  transition: right var(--duration-300) var(--ease-in-out);

  &.scrolled {
    visibility: inherit;
  }

  &.dark {
    // Dark materials pull the backdrop down AND compress it. Contrast must stay
    // below 100% here: iOS's luminanceCurveMap brings highlights down hard and
    // lifts blacks slightly, so bright album art can't punch through the bar.
    // Going above 100% (as a "darker = punchier" instinct suggests) crushes blacks
    // to pure black while leaving highlights hot — the range widens instead of
    // narrowing, and the glass stops reading as a surface.
    // Fifth roots: 0.944^5 = 0.75 brightness, 0.968^5 = 0.85 contrast.
    // Net effect: white backdrop lands at ~0.34 luma, black at ~0.06 — a 0.28
    // range, down from 0.43. That compression IS the frosted look.
    --nav-glass-grade: saturate(111%) brightness(94.4%) contrast(96.8%);
    // Slightly heavier + slightly warmer than a neutral gray: pure neutral over a
    // compressed backdrop reads as the old flat mask again.
    --nav-blur-tint-top: rgba(22, 22, 27, 0.56);
    --nav-blur-tint-mid: rgba(22, 22, 27, 0.16);
  }

  .app-layout.queue-open & {
    right: calc(var(--content-stage-padding-right) + var(--queue-column-width) + 1px);
  }

  // The blur layers only exist for the mobile header; on desktop the parent is
  // display:none, so they never paint. No opacity or per-step stagger here any
  // more: --nav-glass-progress scales the radii directly, so the blur genuinely
  // grows from nothing and unwinds the same way, with no sharp copy to ghost
  // against and nothing to sequence.
  .nav-blur-step,
  .nav-blur-tint {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    pointer-events: none;
  }

  // iOS uses a true variable blur (private CAFilter "variableBlur"): one pass whose
  // radius is modulated per-pixel by a mask. CSS has no equivalent, so this
  // approximates it with five passes of rising radius, each masked to end higher
  // than the last. Radii compound in quadrature, so they are solved backwards from
  // the effective ramp we want — ~5px under the buttons stepping down through
  // 3.6 / 2.4 / 1.4 / 0.6 — rather than picked as round numbers. Nowhere in the
  // band does the radius hold constant, which is what removes the visible layer.
  //
  // --nav-blur-edge is the Nav's bottom edge. Stops are anchored to it in px
  // rather than percentages so the ramp keeps its position relative to the
  // buttons instead of drifting with notch height. The button row sits above
  // every step's solid threshold, so it gets the full effect; the taper happens
  // in the ~34px below it.
  .nav-blur-step {
    --nav-blur-edge: var(--app-mobile-nav-height);

    &:nth-child(1) {
      @include nav-blur-step(
        0.6px,
        calc(var(--nav-blur-edge) + 18px),
        calc(var(--nav-blur-edge) + 27px),
        calc(var(--nav-blur-edge) + 34px),
        0,
        0.28
      );
    }

    &:nth-child(2) {
      @include nav-blur-step(
        1.25px,
        calc(var(--nav-blur-edge) + 10px),
        calc(var(--nav-blur-edge) + 19px),
        calc(var(--nav-blur-edge) + 26px),
        0.1,
        0.42
      );
    }

    &:nth-child(3) {
      @include nav-blur-step(
        1.95px,
        calc(var(--nav-blur-edge) + 2px),
        calc(var(--nav-blur-edge) + 11px),
        calc(var(--nav-blur-edge) + 18px),
        0.22,
        0.58
      );
    }

    &:nth-child(4) {
      @include nav-blur-step(
        2.7px,
        calc(var(--nav-blur-edge) - 6px),
        calc(var(--nav-blur-edge) + 3px),
        calc(var(--nav-blur-edge) + 10px),
        0.36,
        0.76
      );
    }

    &:nth-child(5) {
      @include nav-blur-step(
        3.5px,
        calc(var(--nav-blur-edge) - 14px),
        calc(var(--nav-blur-edge) - 5px),
        calc(var(--nav-blur-edge) + 2px),
        0.52,
        1
      );
    }
  }

  // Tint fades out ahead of the blur ramp — a tint edge is far more visible than a
  // blur edge. No specular highlight here: this band is flush to the screen top,
  // and iOS only lights the leading edge of *inset* glass. A 1px line at y=0 would
  // read as a rendering artifact across the status bar. The Nav pills carry the
  // specular instead, since those are the inset elements.
  .nav-blur-tint {
    background: linear-gradient(
      to bottom,
      var(--nav-blur-tint-top) 0,
      var(--nav-blur-tint-mid) calc(var(--app-mobile-nav-height) - 2px),
      transparent calc(var(--app-mobile-nav-height) + 22px)
    );
    // Rides the same progress as the blur, but SQUARED. The tint is the most
    // visible layer, so a linear ramp makes it the thing you notice arriving and
    // leaving. Squaring keeps it near-invisible through the early part of the
    // range, so by the time the top edge is reached there is almost nothing left
    // to disappear — the blur leads, the color follows. Opacity is safe on this
    // element specifically: it carries no backdrop-filter, so it forms no backdrop
    // root for anything.
    opacity: calc(var(--nav-glass-progress) * var(--nav-glass-progress));
  }

  @media (max-width: 768px) {
    display: block;
    top: 0;
    right: 0;
    left: 0;
    // Every mask stop ends by nav + 34px, so this is exactly the painted band.
    height: var(--app-mobile-glass-bottom);
    border-radius: 0;
    // Glass is a surface, like a native bar: taps on it must not reach the rows it blurs.
    // It is `visibility: hidden` at rest, which lets events through again at the top.
    pointer-events: auto;
  }
}
</style>
