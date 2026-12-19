<!--
  Leaf component for MiniPlayer progress displays (expanded slider + compact hairline).
  Reading `bridge.currentTime.value` through `readCurrentTime()` inside this leaf keeps
  the 10Hz slave clock updates from re-rendering the parent shell or its <Motion> nodes.
-->
<template>
  <div v-if="variant === 'hairline'" class="mini-hairline-progress" aria-hidden="true">
    <div class="hairline-fill" :style="hairlineFillStyle" />
  </div>
  <div v-else class="mini-progress">
    <BouncingSlider
      :value="currentTime"
      :min="0"
      :max="duration || 1"
      :is-playing="isPlaying"
      @update:value="$emit('seek', $event)"
    />
    <div class="time-display">
      <span>{{ elapsedText }}</span>
      <span>{{ remainingText }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { getRemainingTime } from "@/utils/timeTools";
import BouncingSlider from "@/components/Player/BouncingSlider.vue";

const props = withDefaults(
  defineProps<{
    readCurrentTime: () => number;
    duration: number;
    isPlaying: boolean;
    variant?: "full" | "hairline";
  }>(),
  {
    variant: "full",
  },
);

defineEmits<{
  seek: [time: number];
}>();

const currentTime = computed(() => {
  const val = props.readCurrentTime();
  return Number.isFinite(val) ? Math.max(0, val) : 0;
});

const elapsedText = computed(() => {
  const mins = Math.floor(currentTime.value / 60);
  const secs = Math.floor(currentTime.value % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
});

const remainingText = computed(() =>
  getRemainingTime({
    duration: props.duration,
    currentTime: currentTime.value,
  }),
);

const hairlineFillStyle = computed(() => {
  const ratio =
    props.duration > 0 ? Math.min(1, Math.max(0, currentTime.value / props.duration)) : 0;
  return {
    transform: `scaleX(${ratio})`,
  };
});
</script>

<style lang="scss" scoped>
.mini-progress {
  width: 100%;
  margin-bottom: 12px;

  :deep(.bouncing-slider) {
    mix-blend-mode: plus-lighter;
  }

  .time-display {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 6px;
    font-size: 0.72rem;
    font-variant-numeric: tabular-nums;
    opacity: var(--mini-time-opacity, 0.5);
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    mix-blend-mode: plus-lighter;
  }
}

.mini-hairline-progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2.5px;
  background: rgba(255, 255, 255, 0.08);
  pointer-events: none;
  mix-blend-mode: plus-lighter;

  .hairline-fill {
    width: 100%;
    height: 100%;
    transform-origin: left center;
    background: color-mix(
      in srgb,
      var(--main-cover-mix-color, rgb(239, 239, 239)) 68%,
      transparent
    );
    transition: transform 120ms linear;
  }
}
</style>
