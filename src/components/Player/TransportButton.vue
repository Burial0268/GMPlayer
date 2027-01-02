<!-- Previous, play and next, answering a press as Apple Music's do: a disc lights up behind the
     symbol, play and pause grow out of each other, and the skip arrows hand over (`IconForward`).
     The caller sizes it: width and height are the disc, `font-size` the symbol. -->
<template>
  <button
    class="transport-button"
    :class="{ pressing, 'is-play': action === 'play' }"
    type="button"
    :aria-busy="loading || undefined"
    :aria-label="$t(`player.controls.${symbol}`)"
    @pointerdown="pressing = true"
    @pointerup="pressing = false"
    @pointercancel="pressing = false"
    @pointerleave="pressing = false"
    @click.stop="presses++"
  >
    <!-- A new key plays the relay again. Only a press counts, not opening the player or a song that
         ends by itself. -->
    <span
      v-if="action === 'previous' || action === 'next'"
      :key="presses"
      class="symbol"
      :class="{ relay: presses }"
    >
      <n-icon :component="ICONS[action]" />
    </span>
    <Transition v-else name="symbol">
      <span :key="loading ? 'loading' : symbol" class="symbol">
        <n-spin v-if="loading" :size="spinSize" stroke="currentColor" />
        <n-icon v-else :component="ICONS[symbol]" />
      </span>
    </Transition>
  </button>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { ThumbDownRound } from "@vicons/material";
import IconForward from "./icons/IconForward.vue";
import IconPause from "./icons/IconPause.vue";
import IconPlay from "./icons/IconPlay.vue";
import IconRewind from "./icons/IconRewind.vue";

const ICONS = {
  previous: IconRewind,
  play: IconPlay,
  pause: IconPause,
  next: IconForward,
  dislike: ThumbDownRound,
};

const props = withDefaults(
  defineProps<{
    action: "previous" | "play" | "next" | "dislike";
    playing?: boolean;
    loading?: boolean;
    spinSize?: number;
  }>(),
  { spinSize: 28 },
);

const symbol = computed(() => (props.action === "play" && props.playing ? "pause" : props.action));
// Not `:active`: touch screens set it late, and iOS only with a touch listener about.
const pressing = ref(false);
const presses = ref(0);
</script>

<style lang="scss" scoped>
// The curve is a spring of bounce 0.4 (0.45 to 0.6 s), as in MelismaKit's controls.
$spring: cubic-bezier(0.5, 1.5, 0.2, 1);

.transport-button {
  appearance: none;
  position: relative;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  cursor: pointer;
  // The symbol answers the press, so not the phone's scale for every button (`global.scss`) too.
  transform: none;

  // For a press, never for `:hover`: a touch screen leaves that on what was tapped last.
  &::before {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: rgb(255 255 255 / 10%);
    opacity: 0;
    transition: opacity 1s cubic-bezier(0.2, 0.1, 0.2, 1);
  }

  &.pressing::before {
    opacity: 1;
    transition-duration: var(--duration-100);
  }
}

// Stacked, so that the one leaving and the one coming in share a centre.
.symbol {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  transition:
    scale 0.8s $spring,
    opacity var(--duration-200) var(--ease-out);

  .pressing &:not(.symbol-leave-active) {
    scale: 0.84; // where the relay in `IconForward` starts
    opacity: 0.88;
    transition-duration: var(--duration-200);
    transition-timing-function: var(--ease-out);
  }

  .pressing.is-play &:not(.symbol-leave-active) {
    scale: 0.56;
  }
}

.symbol-enter-active {
  transition-duration: 0.6s, var(--duration-200);
  transition-delay: 40ms;
}

.symbol-leave-active {
  transition-duration: var(--duration-200);
  transition-timing-function: var(--ease-out);
}

.symbol-enter-from,
.symbol-leave-to {
  scale: 0.2;
  opacity: 0;
}
</style>
