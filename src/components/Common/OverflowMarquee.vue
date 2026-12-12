<template>
  <div
    ref="rootRef"
    :class="['overflow-marquee', { 'is-overflowing': overflow }]"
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
import {
  computed,
  nextTick,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue";

const props = withDefaults(
  defineProps<{
    /** px per second */
    speed?: number;
    gap?: number;
    /** Seconds the text rests at the start of each loop. */
    pause?: number;
  }>(),
  {
    speed: 34,
    gap: 32,
    pause: 3,
  },
);

const rootRef = ref<HTMLElement | null>(null);
const contentRef = ref<HTMLElement | null>(null);
const copyRef = ref<HTMLElement | null>(null);
const contentWidth = ref(0);
const overflow = ref(false);
let resizeObserver: ResizeObserver | null = null;
let animations: Animation[] = [];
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

function stopScroll() {
  for (const animation of animations) animation.cancel();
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
  const groups = [contentRef.value, copyRef.value].filter(
    (el): el is HTMLElement => !!el && el.isConnected && typeof el.animate === "function",
  );
  if (groups.length < 2) return;
  const distance = contentWidth.value + props.gap;
  if (!(distance > 0)) return;
  const travel = Math.max(0.8, distance / Math.max(1, props.speed));
  const pause = Math.max(0, props.pause);
  const total = travel + pause;
  const keyframes: Keyframe[] =
    pause > 0
      ? [
          { transform: "translate3d(0, 0, 0)", offset: 0 },
          { transform: "translate3d(0, 0, 0)", offset: pause / total },
          { transform: `translate3d(${-distance}px, 0, 0)`, offset: 1 },
        ]
      : [{ transform: "translate3d(0, 0, 0)" }, { transform: `translate3d(${-distance}px, 0, 0)` }];
  const timing: KeyframeAnimationOptions = {
    duration: total * 1000,
    easing: "linear",
    iterations: Infinity,
  };
  animations = groups.map((el) => el.animate(keyframes, timing));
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
  resizeObserver = new ResizeObserver(measure);
  if (rootRef.value) resizeObserver.observe(rootRef.value);
  if (contentRef.value) resizeObserver.observe(contentRef.value);
  measure();
  // Re-measure once webfonts settle in case metrics changed after first paint.
  void document.fonts?.ready.then(() => {
    if (active) measure();
  });
});

onActivated(() => {
  active = true;
  measure();
  if (overflow.value && !animations.length) void restartScroll();
});

onDeactivated(() => {
  active = false;
  stopScroll();
});

onUnmounted(() => {
  active = false;
  reducedMotionQuery?.removeEventListener("change", onReducedMotionChange);
  resizeObserver?.disconnect();
  stopScroll();
});
</script>

<style scoped>
.overflow-marquee {
  width: 100%;
  min-width: 0;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: var(--overflow-marquee-gap);
}

.overflow-marquee__group {
  flex: 0 0 auto;
  min-width: max-content;
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
}
</style>
