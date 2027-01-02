<template>
  <!-- Out of the page: a page's transition has a transform, which `fixed` would be placed against. -->
  <Teleport to="#app">
    <AnimatePresence :initial="false">
      <Motion
        v-if="show && !pageHold"
        key="locate-pill"
        as="div"
        :class="['locate-pill', { 'with-player': hasPlayBar, stacked: backTopShown }]"
        :style="colors"
        :initial="HIDDEN"
        :animate="SHOWN"
        :exit="HIDDEN"
        :transition="withReducedMotion(miuixSpring.standard)"
      >
        <HintTooltip placement="left" :label="$t('player.queue.locate')">
          <button
            type="button"
            :aria-label="$t('player.queue.locate')"
            :aria-busy="locating"
            @click="emit('locate')"
          >
            <n-spin v-if="locating" :size="20" />
            <n-icon v-else :size="26" :component="Aiming" />
          </button>
        </HintTooltip>
      </Motion>
    </AnimatePresence>
  </Teleport>
</template>

<script setup lang="ts">
/** The button to the playing song's row, in the column of Shell/BackToTop.vue and above it. */
import { Aiming } from "@icon-park/vue-next";
import { AnimatePresence, Motion } from "motion-v";
import { useThemeVars } from "naive-ui";
import HintTooltip from "@/components/Common/HintTooltip.vue";
import { musicStore } from "@/store";
import { miuixSpring, withReducedMotion } from "@/utils/motion/springs";
import { pageHold } from "@/utils/navigation/pageChrome";
import { backTopShown } from "@/utils/ui/backTop";

defineProps<{ show: boolean; locating: boolean }>();
const emit = defineEmits<{ locate: [] }>();

const HIDDEN = { opacity: 0, y: 12 };
const SHOWN = { opacity: 1, y: 0 };

const music = musicStore();
// BackToTop is raised by the same test.
const hasPlayBar = computed(() => Boolean(music.getPlaylists[0] && music.showPlayBar));

const themeVars = useThemeVars();
const colors = computed(() => ({
  "--locate-bg": themeVars.value.popoverColor,
  "--locate-icon": themeVars.value.textColor2,
  "--locate-icon-hover": themeVars.value.primaryColorHover,
}));
</script>

<style lang="scss" scoped>
@use "@/style/material";

// Naive's BackTop to the pixel. While that shows (`.stacked`) this sits 12px above it, otherwise in
// its place (`--app-back-top-*`, global.scss). The transform is motion-v's, so it has no transition.
.locate-pill {
  --locate-size: 44px;
  --locate-gap: 12px;
  --locate-base: var(--app-back-top-bottom);
  --locate-offset: 0px;
  position: fixed;
  right: var(--app-back-top-right);
  bottom: calc(var(--locate-base) + var(--locate-offset));
  z-index: var(--z-page-float);
  width: var(--locate-size);
  height: var(--locate-size);
  border-radius: calc(var(--locate-size) / 2);
  // popoverColor is the glass now, and BackTop takes the blur too (global.scss).
  background-color: var(--locate-bg);
  @include material.popup-filter;
  box-shadow: 0 2px 8px 0 rgba(0, 0, 0, 0.12);
  color: var(--locate-icon);
  transition:
    color var(--duration-300) var(--ease-out),
    box-shadow var(--duration-300) var(--ease-out),
    right var(--duration-300) var(--ease-in-out),
    bottom var(--duration-300) var(--ease-out);

  button {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    border-radius: inherit;
    background: none;
    color: inherit;
    cursor: pointer;
  }

  &.with-player {
    --locate-base: var(--app-back-top-bottom-with-player);
  }

  &.stacked {
    --locate-offset: calc(var(--locate-size) + var(--locate-gap));
  }

  .n-icon {
    color: var(--locate-icon);
    transition: color var(--duration-300) var(--ease-out);
  }

  &:active {
    box-shadow: 0 2px 12px 0 rgba(0, 0, 0, 0.18);

    .n-icon {
      color: var(--locate-icon-hover);
    }
  }

  @media (hover: hover) {
    &:hover {
      box-shadow: 0 2px 12px 0 rgba(0, 0, 0, 0.18);

      .n-icon {
        color: var(--locate-icon-hover);
      }
    }
  }
}
</style>
