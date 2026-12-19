<template>
  <Motion
    v-if="visible"
    :class="[
      'mobile-cover-frame',
      { 'is-interactive': interactive, 'is-shrunk': shrunk, 'is-dimmed': dimmed },
    ]"
    :layout="frameLayoutEnabled"
    :layout-id="frameLayoutId"
    :layout-dependency="layoutDependency"
    :transition="layoutTransition"
    :style="mergedFrameStyle"
    @click="$emit('click')"
  >
    <!-- Optional loading treatment. Disabled for player handoff so album art
         never appears to reload after a shared transition. -->
    <Transition name="shimmer-fade">
      <div v-if="loadAnimationEnabled && !imgLoaded" class="shimmer-overlay" />
    </Transition>

    <img
      :src="coverUrl"
      alt="cover"
      :class="{ loaded: imgLoaded }"
      loading="eager"
      decoding="sync"
      @load="onImgLoad"
      @error="onImgError"
    />
    <!-- AutoMix: the next song's artwork fades in over this one with the mix. -->
    <img v-if="incomingCoverUrl" class="automix-in" :src="incomingCoverUrl" alt="" />
  </Motion>
</template>

<script lang="ts">
/**
 * Artwork URLs already decoded once, so a revisit can skip the shimmer.
 *
 * Bounded on purpose: this is a cosmetic memo shared by every instance for the
 * lifetime of the page, so an unbounded Set would retain one URL string per
 * distinct cover for the whole session. Losing an old entry only costs one
 * extra shimmer.
 */
const LOADED_COVER_URL_MAX = 64;
const loadedCoverUrls = new Set<string>();

function markCoverLoaded(url: string): void {
  if (!url) return;
  // delete + re-add moves the key to the end, making iteration order = LRU order
  loadedCoverUrls.delete(url);
  loadedCoverUrls.add(url);
  while (loadedCoverUrls.size > LOADED_COVER_URL_MAX) {
    const oldest = loadedCoverUrls.values().next().value;
    if (oldest === undefined) break;
    loadedCoverUrls.delete(oldest);
  }
}
</script>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Motion, type MotionValue } from "motion-v";
import { applyImageFallback } from "@/utils/ui/imageFallback";

type MotionStyleRecord = Record<string, string | number | MotionValue | undefined>;

const props = defineProps<{
  visible: boolean;
  motionStyle?: MotionStyleRecord | null;
  coverUrl: string;
  /** The incoming song's artwork during an AutoMix crossfade. */
  incomingCoverUrl?: string | null;
  layoutTransition: Record<string, unknown>;
  layoutDependency?: unknown;
  layoutEnabled?: boolean;
  layoutId?: string | null;
  borderRadius?: number;
  interactive?: boolean;
  loadAnimation?: boolean;
  /** Paused or loading: settles back a little, as the desktop cover does. */
  shrunk?: boolean;
  /** Loading: also drained of colour, as on desktop. */
  dimmed?: boolean;
}>();

defineEmits<{
  click: [];
}>();

// ── Image-load state ──────────────────────────────────────────────────────────

/**
 * Becomes `true` once the current `coverUrl` image has fired a "load" event.
 * Reset to `false` whenever the URL changes so the shimmer re-appears for the
 * next artwork before it finishes downloading.
 */
const mergedFrameStyle = computed(() => {
  const style: MotionStyleRecord = {
    borderRadius: `${props.borderRadius ?? 12}px`,
  };
  if (props.motionStyle) Object.assign(style, props.motionStyle);
  return style;
});
const frameLayoutEnabled = computed(() => props.layoutEnabled ?? true);
const frameLayoutId = computed(() =>
  props.layoutId === null ? undefined : (props.layoutId ?? "splayer-mobile-album"),
);
const loadAnimationEnabled = computed(() => props.loadAnimation ?? false);
const imgLoaded = ref(!loadAnimationEnabled.value || loadedCoverUrls.has(props.coverUrl));

watch([() => props.coverUrl, loadAnimationEnabled], ([newUrl]) => {
  imgLoaded.value = !loadAnimationEnabled.value || loadedCoverUrls.has(newUrl);
});

function onImgLoad(): void {
  markCoverLoaded(props.coverUrl);
  imgLoaded.value = true;
}

/** Swap a broken cover to the fallback asset and hide the shimmer. */
function onImgError(event: Event): void {
  if (event.target instanceof HTMLImageElement) {
    applyImageFallback(event.target, "cover");
  }
  imgLoaded.value = true;
}
</script>

<style lang="scss" scoped>
.mobile-cover-frame {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  cursor: pointer;
  pointer-events: auto;
  z-index: 1;
  box-shadow: 0px 12px 40px rgba(0, 0, 0, 0.35);
  // The pause shrink is the `scale` property, not `transform`: motion owns the transform (the
  // pager shift) and places the frame by left/top/width/height, so `scale` composes with both and
  // shrinks the artwork about its own centre, shadow and corners included.
  transition:
    box-shadow var(--duration-300) var(--ease-out),
    scale var(--duration-500) var(--ease-out),
    filter var(--duration-500) var(--ease-out);

  &.is-shrunk {
    scale: 0.95;
  }

  &.is-dimmed {
    filter: grayscale(0.8);
  }
  // will-change 只列合成器真正能接管的属性。width/height/left/top/border-radius
  // 改动一定要走布局或重绘，写进来换不到任何加速，却让这个图层常驻——而它就
  // 压在动画中的背景画布上面，每帧都要参与合成。stacking context 由 transform
  // 一项保持不变。
  will-change: transform;

  &.is-interactive {
    position: absolute;
    width: 0px;
    height: 0px;
    z-index: 60;
  }

  &:active {
    opacity: 0.9;
  }

  img {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;

    // Start fully transparent; fade in once loaded so there is never a
    // jarring "snap" where the old artwork is replaced by a blank frame.
    opacity: 0;
    transition: opacity var(--duration-400) var(--ease-out);

    &.loaded {
      opacity: 1;
    }

    // Outranks the load fade above; the mix is written every frame, so no transition.
    &.automix-in {
      opacity: var(--automix-mix, 0);
      transition: none;
    }
  }

  // ── Shimmer overlay ─────────────────────────────────────────────────────────

  .shimmer-overlay {
    position: absolute;
    inset: 0;
    z-index: 1;

    // Dark base so the shimmer is visible regardless of the player background
    background-color: rgba(255, 255, 255, 0.06);

    // Travelling highlight wave
    &::after {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(
        105deg,
        transparent 30%,
        rgba(255, 255, 255, 0.14) 50%,
        transparent 70%
      );
      background-size: 200% 100%;
      animation: shimmer-sweep 1.5s ease-in-out infinite;
    }
  }

  // ── Shimmer fade-out transition ─────────────────────────────────────────────

  .shimmer-fade-leave-active {
    transition: opacity var(--duration-400) var(--ease-out);
  }

  .shimmer-fade-leave-to {
    opacity: 0;
  }
}

@keyframes shimmer-sweep {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}
</style>
