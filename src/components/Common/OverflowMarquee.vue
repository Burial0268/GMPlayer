<template>
  <div
    ref="rootRef"
    :class="[
      'overflow-marquee',
      { 'is-overflowing': overflow, 'is-scrolling': scrolling, 'has-fade': fade },
    ]"
    :style="marqueeStyle"
  >
    <div ref="contentRef" class="overflow-marquee__group">
      <slot />
    </div>
    <div v-if="overflow" ref="copyRef" class="overflow-marquee__group" aria-hidden="true" inert>
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Single-line text that scrolls only when it does not fit, and sits still otherwise.
 *
 * It decides that itself: the caller used to measure a hidden copy against some ancestor, which
 * went stale whenever the width changed without a text change, and inside an `out-in` transition
 * measured the leaving line instead of the entering one. Both the box and the content are
 * observed, so a resize, a font load or a new slot text all re-decide.
 *
 * Each loop rests at the start for `pause` seconds before it scrolls again: text that never stops
 * moving cannot be read. Driven directly with Web Animations API (`Element.animate`) instead of
 * `motion-v`: `motion-v`'s `stop()` samples the interrupted animation into a MotionValue that
 * commits `style.transform` on the next frame (after `removeProperty("transform")`), freezing the
 * text mid-scroll whenever overflow flips or an ancestor `<Motion>` updates.
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { usePageShown } from "@/composables/usePageShown";

const props = withDefaults(
  defineProps<{
    /** px per second */
    speed?: number;
    gap?: number;
    /** Seconds the text rests at the start of each loop. */
    pause?: number;
    /** Softly fade overflowing edges (right at rest, both while scrolling). */
    fade?: boolean;
  }>(),
  {
    speed: 34,
    gap: 32,
    pause: 3,
    fade: true,
  },
);

const rootRef = ref<HTMLElement | null>(null);
const contentRef = ref<HTMLElement | null>(null);
const copyRef = ref<HTMLElement | null>(null);
const contentWidth = ref(0);
const overflow = ref(false);
const scrolling = ref(false);
let resizeObserver: ResizeObserver | null = null;
let animations: Animation[] = [];
let pauseTimer: ReturnType<typeof setTimeout> | null = null;
let fadeOutTimer: ReturnType<typeof setTimeout> | null = null;
let scrollRun = 0;
let active = true;

const reducedMotionQuery =
  typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : null;
const reducedMotion = ref(reducedMotionQuery?.matches ?? false);
const onReducedMotionChange = (event: MediaQueryListEvent) => {
  reducedMotion.value = event.matches;
};

const marqueeStyle = computed(() => ({
  "--overflow-marquee-gap": `${props.gap}px`,
}));

function clearTimers() {
  if (pauseTimer !== null) {
    clearTimeout(pauseTimer);
    pauseTimer = null;
  }
  if (fadeOutTimer !== null) {
    clearTimeout(fadeOutTimer);
    fadeOutTimer = null;
  }
}

function stopScroll() {
  clearTimers();
  scrolling.value = false;
  for (const animation of animations) {
    animation.onfinish = null;
    animation.cancel();
  }
  animations = [];
  for (const group of [contentRef.value, copyRef.value]) group?.style.removeProperty("transform");
}

// One loop is a rest at the start, then one group's width plus the gap, which leaves the copy
// exactly where the original began — so wrapping back to the start is invisible.
async function restartScroll() {
  stopScroll();
  const run = ++scrollRun;
  if (!active || !overflow.value || reducedMotion.value) return;
  await nextTick();
  if (run !== scrollRun || !active || !overflow.value || reducedMotion.value) return;

  const distance = contentWidth.value + props.gap;
  if (!(distance > 0)) return;
  const travelMs = Math.max(800, (distance / Math.max(1, props.speed)) * 1000);
  const pauseMs = Math.max(0, props.pause * 1000);

  const runPass = () => {
    if (run !== scrollRun || !active || !overflow.value || reducedMotion.value) return;
    const groups = [contentRef.value, copyRef.value].filter(
      (el): el is HTMLElement => !!el && el.isConnected && typeof el.animate === "function",
    );
    if (groups.length < 2) return;

    const keyframes: Keyframe[] = [
      { transform: "translate3d(0, 0, 0)" },
      { transform: `translate3d(${-distance}px, 0, 0)` },
    ];

    if (pauseMs === 0) {
      scrolling.value = true;
      animations = groups.map((el) =>
        el.animate(keyframes, { duration: travelMs, easing: "linear", iterations: Infinity }),
      );
      return;
    }

    scrolling.value = true;
    // Drop the left fade as soon as the first copy clears the left edge (during the empty gap),
    // so the duplicate copy lands at x = 0 at full opacity instead of dimming at rest.
    const clearLeftFadeMs = Math.round(travelMs * (contentWidth.value / distance));
    if (clearLeftFadeMs < travelMs) {
      fadeOutTimer = setTimeout(() => {
        fadeOutTimer = null;
        if (run === scrollRun) scrolling.value = false;
      }, clearLeftFadeMs);
    }

    animations = groups.map((el) =>
      el.animate(keyframes, { duration: travelMs, easing: "linear", iterations: 1 }),
    );
    animations[0].onfinish = () => {
      if (run !== scrollRun) return;
      clearTimers();
      scrolling.value = false;
      for (const animation of animations) {
        animation.onfinish = null;
        animation.cancel();
      }
      animations = [];
      pauseTimer = setTimeout(() => {
        pauseTimer = null;
        runPass();
      }, pauseMs);
    };
  };

  if (pauseMs > 0) {
    pauseTimer = setTimeout(() => {
      pauseTimer = null;
      runPass();
    }, pauseMs);
  } else {
    runPass();
  }
}

watch(
  [overflow, contentWidth, reducedMotion, () => props.speed, () => props.gap, () => props.pause],
  () => {
    void restartScroll();
  },
);

function measure() {
  const root = rootRef.value;
  const content = contentRef.value;
  if (!root || !content || !root.isConnected || root.clientWidth <= 0) {
    overflow.value = false;
    return;
  }
  // The group is max-content wide and carries no padding, so its width is the text's. Layout
  // width, not the rect: under a scaled ancestor (the mobile player's floating title) the rect is
  // scaled while `clientWidth` and the scroll's `x` are not.
  contentWidth.value = Number.parseFloat(getComputedStyle(content).width) || 0;
  overflow.value = contentWidth.value > root.clientWidth + 1;
}

onMounted(() => {
  reducedMotionQuery?.addEventListener("change", onReducedMotionChange);
  // Reports what it is given in the same frame, before the paint, and a change of font after it.
  // Measuring here instead would lay the page out while it is still being built.
  resizeObserver = new ResizeObserver(measure);
  if (rootRef.value) resizeObserver.observe(rootRef.value);
  if (contentRef.value) resizeObserver.observe(contentRef.value);
});

usePageShown(
  () => {
    active = true;
    if (overflow.value && !animations.length) void restartScroll();
  },
  () => {
    active = false;
    stopScroll();
  },
);

onUnmounted(() => {
  active = false;
  reducedMotionQuery?.removeEventListener("change", onReducedMotionChange);
  resizeObserver?.disconnect();
  stopScroll();
});
</script>

<style lang="scss" scoped>
@use "@/style/mask" as *;

@property --overflow-marquee-fade-left {
  syntax: "<length>";
  inherits: false;
  initial-value: 0px;
}

.overflow-marquee {
  --overflow-marquee-fade: 1.25em;
  --overflow-marquee-fade-left: 0px;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: var(--overflow-marquee-gap);
  transition: --overflow-marquee-fade-left 0.24s ease;
}

// The mask covers whole pixels and the clip may run a fraction past them, which left the outermost
// column of the text unfaded. The border is under the mask and outside the clip.
.overflow-marquee.has-fade.is-overflowing {
  border-right: 2px solid transparent;
  @include mask(
    linear-gradient(
      90deg,
      transparent 0,
      #000 var(--overflow-marquee-fade-left),
      #000 calc(100% - 2px - var(--overflow-marquee-fade)),
      transparent calc(100% - 2px)
    )
  );
}

.overflow-marquee.has-fade.is-overflowing.is-scrolling {
  --overflow-marquee-fade-left: var(--overflow-marquee-fade);
}

.overflow-marquee__group {
  flex: 0 0 auto;
  min-width: max-content;
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
}
</style>
