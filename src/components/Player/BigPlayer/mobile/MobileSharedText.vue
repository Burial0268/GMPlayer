<!--
  唯一可见的歌名（或歌手行）：和封面一样不受两层布局的裁剪，从 mini 条的位置缩放到各层的位置并留在
  那里；两层里真实的文字（MobileSongInfo）只用来量位置。Placed by transform only (x, y, scale from
  the top-left corner), so it moves without layout.
-->
<template>
  <Motion
    v-if="text.metrics.value"
    :class="['mobile-shared-text', kind]"
    aria-hidden="true"
    :style="text.style.value"
  >
    <!-- A song change (an AutoMix switch included) fades the old text out, then the new in. -->
    <Transition name="automix-meta" mode="out-in">
      <div :key="text.content.value" class="line">
        <OverflowMarquee v-if="!travelling" :speed="kind === 'name' ? 36 : undefined">{{
          text.content.value
        }}</OverflowMarquee>
        <template v-else>{{ text.content.value }}</template>
      </div>
    </Transition>
  </Motion>
</template>

<script setup lang="ts">
import { Motion } from "motion-v";
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import { useMobilePlayer } from "./context";
import type { SharedTextKind } from "./useSharedElements";

const props = defineProps<{ kind: SharedTextKind }>();

const { shared, travelling } = useMobilePlayer();
const text = shared.texts[props.kind];
</script>

<style lang="scss" scoped>
.mobile-shared-text {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 6;
  overflow: hidden;
  white-space: nowrap;
  pointer-events: none;
  transform-origin: 0 0;
  will-change: transform;
  mix-blend-mode: plus-lighter;
  // The page's own colour; a motion value takes its place while the text travels.
  color: color-mix(
    in srgb,
    var(--main-cover-mix-color, rgb(239, 239, 239)) calc(var(--shared-text-opacity) * 100%),
    transparent
  );

  &.name {
    --shared-text-opacity: var(--mobile-title-opacity);
    font-weight: 600;
  }

  &.artists {
    --shared-text-opacity: var(--mobile-artists-opacity);
  }
}

.line {
  height: var(--text-height);
  font-size: var(--text-size);
  line-height: var(--text-height);
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
