<template>
  <Motion
    :class="['bouncing-slider', { transitioning: transitionPhase === 'active', leaving }]"
    :style="rootStyle"
    :onPanStart="handlePanStart"
    :onPan="handlePan"
    :onPanEnd="handlePanEnd"
    :onHoverStart="handleHoverStart"
    :onHoverEnd="handleHoverEnd"
    @click="handleClick"
  >
    <slot name="before-icon" />
    <div ref="innerRef" class="inner-wrapper">
      <Motion tag="div" class="inner" :style="innerStyle">
        <div
          v-if="bufferedScale > 0"
          :key="bufferedRun"
          class="buffered"
          :class="{ landed: bufferedScale >= 1 }"
          :style="{ transform: `scaleX(${bufferedScale})` }"
        />
        <Motion tag="div" class="thumb" :style="thumbStyle" />
        <div
          v-if="leaving"
          class="ghost"
          aria-hidden="true"
          :style="{ transform: `scaleX(${ghostScale})` }"
          @animationend="leaving = false"
          @animationcancel="leaving = false"
        />
      </Motion>
    </div>
    <slot name="after-icon" />
  </Motion>
</template>

<script setup lang="ts">
import {
  Motion,
  useMotionValue,
  useTransform,
  useMotionTemplate,
  useSpring,
  frame,
  cancelFrame,
  animate,
} from "motion-v";
import { computed, onUnmounted, ref, toValue, watch } from "vue";

const props = withDefaults(
  defineProps<{
    /** A getter for a value that never stands still: the slider follows it without re-rendering. */
    value: number | (() => number);
    min: number;
    max: number;
    isPlaying?: boolean;
    changeOnDrag?: boolean;
    /** How far the track is buffered, in the units of `value`. */
    buffered?: number;
    /**
     * An AutoMix transition. `active` highlights the bar, which keeps moving and stays seekable;
     * `committed` (the next song taking over) plays the hand-off. Back to `none` without a commit
     * — an interrupted transition — only drops the highlight.
     */
    transitionPhase?: "none" | "active" | "committed";
  }>(),
  {
    isPlaying: false,
    changeOnDrag: false,
    transitionPhase: "none",
  },
);

const emit = defineEmits<{
  "update:value": [val: number];
  /** Where a drag is, before it is let go and becomes the value. */
  preview: [val: number];
  seekStart: [];
  seekEnd: [];
}>();

// 0 when unknown, 1 once the whole track has landed. A landed bar is drawn
// transparent rather than removed, so reaching the end fades out instead of
// vanishing, and a local file (landed from the start) never shows one.
const bufferedScale = computed(() => {
  const range = props.max - props.min;
  const buffered = props.buffered ?? 0;
  if (range <= 0 || buffered <= props.min) return 0;
  return Math.min(1, (buffered - props.min) / range);
});

// A new element whenever the buffer moves backwards (next track, a seek past
// what has arrived), so the bar starts where it is instead of sweeping back.
const bufferedRun = ref(0);
watch(bufferedScale, (scale, previous) => {
  if (scale < previous) bufferedRun.value += 1;
});

const MAX_HEIGHT = 20;
const MIN_HEIGHT = 8;
// In percent of the bar, so the rail keeps its shape at any `--bouncing-slider-height`.
const INITIAL_INSET = ((MAX_HEIGHT - MIN_HEIGHT) / 2 / MAX_HEIGHT) * 100;
const MAX_BOUNCE_DISTANCE = 12;

// Seek animation easing config
const SEEK_EASING: [number, number, number, number] = [0.4, 0, 0.2, 1];
const SEEK_DURATION = 0.3;

const innerRef = ref<HTMLDivElement | null>(null);

let rectCache: { left: number; width: number } | null = null;
let isHovering = false;
let isDragging = false;
let localTime = toValue(props.value);
// Suppress click after drag — panEnd fires before click in the event sequence
let lastPanEndTime = 0;
// Track active seek animation so the frame loop doesn't fight it
let seekAnimControl: ReturnType<typeof animate> | null = null;

// Motion values
const progressMv = useMotionValue(0);
const scaleX = useTransform(progressMv, [0, 1], [0, 1]);

const insetMv = useMotionValue(INITIAL_INSET);
const clipPath = useMotionTemplate`inset(${insetMv}% 0px round 100px)`;

const bounceXSpring = useSpring(0, { damping: 12, stiffness: 300 });

// Constants, not template literals: motion-v restarts a <Motion>'s animation on every update.
const rootStyle = { x: bounceXSpring };
const innerStyle = { clipPath };
const thumbStyle = { scaleX, originX: 0 };

// At the hand-off the outgoing song's fill stays as a ghost and fades down to the next song's
// segment, which then flashes and settles, instead of the fill shrinking back from the end.
// Cleared when that sequence ends.
const leaving = ref(false);
const ghostScale = ref(1);
// The outgoing song's progress, recorded while the transition is active: by the time the commit is
// seen, the value may already be the incoming song's.
let activeProgress = 1;

const progressOf = (time: number) => {
  const range = props.max - props.min;
  return range > 0 ? Math.max(0, Math.min(1, (time - props.min) / range)) : 0;
};

// Playback moves the bar a few pixels a second. In steps under half a pixel, not every frame: each
// write repaints the bar, and WebKit walks every layer of the page for it.
const showProgress = (p: number) => progressMv.set(Math.round(p * 2000) / 2000);

watch(
  () => props.transitionPhase,
  (now, was) => {
    // The finishing hold (`committed`) ends after 0.8 s, well before the hand-off does, so only
    // a new transition cuts it short.
    if (now === "active") leaving.value = false;
    if (was !== "active" || now !== "committed") return;
    leaving.value = true;
    ghostScale.value = activeProgress;
    // The jump to the new song is not a seek: show where it is, under the ghost.
    seekAnimControl?.stop();
    seekAnimControl = null;
    progressMv.set(progressOf(localTime));
  },
);

// Animate progress to a target value with bezier easing (for seeks)
const animateProgressTo = (p: number) => {
  seekAnimControl?.stop();
  seekAnimControl = animate(progressMv, p, {
    type: "tween",
    ease: SEEK_EASING,
    duration: SEEK_DURATION,
    onComplete: () => {
      seekAnimControl = null;
    },
  });
};

// Sync external value → progress
watch(
  () => [toValue(props.value), props.min, props.max],
  ([val, min, max], oldArr) => {
    if (isDragging) return;
    const v = val as number;
    const mn = min as number;
    const mx = max as number;
    localTime = v;
    const range = mx - mn;
    const p = range > 0 ? Math.max(0, Math.min(1, (v - mn) / range)) : 0;

    // Detect a seek: value jumped by more than 1.5s or min/max changed
    const oldVal = oldArr ? (oldArr[0] as number) : v;
    const jumped = Math.abs(v - oldVal) > 1.5;
    if (props.transitionPhase === "active") activeProgress = p;
    if (jumped && !leaving.value) {
      animateProgressTo(p);
    } else {
      // Normal playback tick — set directly (no animation)
      if (!seekAnimControl) {
        showProgress(p);
      }
    }
  },
  { immediate: true },
);

// Frame-interpolated progress while playing
// delta is in milliseconds (from performance.now() diffs), convert to seconds
const advance = ({ delta }: { delta: number }) => {
  if (!isDragging && !seekAnimControl) {
    localTime += delta / 1000;
    if (localTime > props.max) localTime = props.max;
    const range = props.max - props.min;
    const p = range > 0 ? Math.max(0, Math.min(1, (localTime - props.min) / range)) : 0;
    showProgress(p);
    if (props.transitionPhase === "active") activeProgress = p;
  }
};
// Only while it plays: asking for a frame makes the page render one, even when nothing moves.
watch(
  () => props.isPlaying,
  (playing) => (playing ? frame.update(advance, true) : cancelFrame(advance)),
  { immediate: true },
);
onUnmounted(() => cancelFrame(advance));

// Expand / collapse
const expand = () => {
  animate(insetMv, 0, { type: "tween", ease: "easeOut", duration: 0.28 });
};

const collapse = () => {
  animate(insetMv, INITIAL_INSET, {
    type: "spring",
    damping: 12,
    stiffness: 200,
  });
};

// Pan handlers
const handlePanStart = () => {
  isDragging = true;
  seekAnimControl?.stop();
  seekAnimControl = null;
  if (innerRef.value) {
    const r = innerRef.value.getBoundingClientRect();
    // info.point uses pageX, so convert rect.left to page coords
    rectCache = { left: r.left + window.scrollX, width: r.width };
  }
  expand();
  emit("seekStart");
};

const handlePan = (_event: Event, info: { point: { x: number } }) => {
  const rect = rectCache;
  if (!rect) return;

  const relPos = (info.point.x - rect.left) / rect.width;

  if (relPos < 0) {
    bounceXSpring.set(Math.tanh(relPos * 2) * MAX_BOUNCE_DISTANCE);
  } else if (relPos > 1) {
    bounceXSpring.set(Math.tanh((relPos - 1) * 2) * MAX_BOUNCE_DISTANCE);
  } else {
    bounceXSpring.set(0);
  }

  const clamped = Math.max(0, Math.min(1, relPos));
  const newValue = props.min + clamped * (props.max - props.min);
  localTime = newValue;
  progressMv.set(clamped);

  emit("preview", newValue);
  if (props.changeOnDrag) {
    emit("update:value", newValue);
  }
};

const handlePanEnd = () => {
  isDragging = false;
  rectCache = null;
  lastPanEndTime = performance.now();

  if (isHovering) {
    expand();
  } else {
    collapse();
  }

  bounceXSpring.set(0);
  emit("update:value", localTime);
  emit("seekEnd");
};

// Hover handlers
const handleHoverStart = () => {
  isHovering = true;
  if (!isDragging) expand();
};

const handleHoverEnd = () => {
  isHovering = false;
  if (!isDragging) collapse();
};

// Click (tap) handler
const handleClick = (event: MouseEvent) => {
  // Suppress click that fires right after panEnd (pointerup → click sequence)
  if (performance.now() - lastPanEndTime < 100) return;

  const rect = innerRef.value?.getBoundingClientRect();
  if (!rect) return;

  const relPos = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const newValue = props.min + relPos * (props.max - props.min);
  localTime = newValue;

  // Animate to the clicked position with bezier easing
  animateProgressTo(relPos);

  emit("seekStart");
  emit("update:value", newValue);
  emit("seekEnd");
};
</script>

<style scoped>
.bouncing-slider {
  touch-action: none;
  cursor: pointer;
  display: flex;
  justify-content: stretch;
  align-items: center;
  gap: var(--bouncing-slider-icon-gap, 10px);
  width: 100%;
  min-height: calc(var(--bouncing-slider-height, 20px) + 4px);
  transform: translateZ(0);
}

.bouncing-slider :deep(.n-icon) {
  width: var(--bouncing-slider-icon-size, 22px) !important;
  height: var(--bouncing-slider-icon-size, 22px) !important;
  font-size: var(--bouncing-slider-icon-size, 22px) !important;
  flex-shrink: 0;
}

.inner-wrapper {
  flex: 1;
  width: 100%;
  /* On the wrapper: `.inner` is clipped to its rounded shape and would clip its own shadow. */
  transition: filter 0.8s ease;
}

.transitioning .inner-wrapper {
  filter: drop-shadow(0 0 6px rgb(255 255 255 / 55%));
  transition-duration: 0.7s;
}

.inner {
  position: relative;
  width: 100%;
  height: var(--bouncing-slider-height, 20px);
  background-color: #ffffff26;
}

.buffered,
.thumb {
  position: absolute;
  inset: 0;
  background-color: white;
  transform-origin: left center;
}

.buffered {
  opacity: 0.18;
  /* The backend reports in half-second steps; glide between them. */
  transition:
    transform var(--duration-400) linear,
    opacity 0.7s ease;
}

/* Finish the last stretch of the glide, then dissolve into the rail. */
.buffered.landed {
  opacity: 0;
  transition-delay: 0s, var(--duration-400);
}

.thumb {
  opacity: 0.4;
  transition: opacity 0.25s ease;
}

.transitioning .thumb {
  opacity: 0.85;
  transition-duration: 0.7s;
}

/* The outgoing song's fill at the hand-off. Highlighted like the active thumb, it fades out over
   the next song's segment, which is bright underneath and so is what stays behind; the segment
   flashes, stays highlighted (glow included) for a while on the new song, then settles to its
   resting 0.4. One duration for all three, so the ghost's end clears the state only once the
   thumb has settled. */
.ghost {
  position: absolute;
  inset: 0;
  background-color: white;
  transform-origin: left center;
  animation: slider-leave-ghost 3.2s forwards;
}

.leaving .thumb {
  animation: slider-leave-thumb 3.2s forwards;
}

.leaving .inner-wrapper {
  animation: slider-leave-glow 3.2s forwards;
}

@keyframes slider-leave-ghost {
  0% {
    opacity: 0.85;
    animation-timing-function: ease;
  }

  22%,
  100% {
    opacity: 0;
  }
}

@keyframes slider-leave-thumb {
  0%,
  22% {
    opacity: 0.85;
    animation-timing-function: ease-out;
  }

  28% {
    opacity: 1;
    animation-timing-function: ease-in-out;
  }

  38%,
  65% {
    opacity: 0.85;
    animation-timing-function: ease-in-out;
  }

  100% {
    opacity: 0.4;
  }
}

@keyframes slider-leave-glow {
  0%,
  65% {
    filter: drop-shadow(0 0 6px rgb(255 255 255 / 55%));
    animation-timing-function: ease-in-out;
  }

  100% {
    filter: drop-shadow(0 0 6px rgb(255 255 255 / 0%));
  }
}

@media (prefers-reduced-motion: reduce) {
  .leaving .thumb {
    animation: none;
  }
}

.bouncing-slider > :deep(.n-icon) {
  opacity: 0.5;
  flex-shrink: 0;
}
</style>
