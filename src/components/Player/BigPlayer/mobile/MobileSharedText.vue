<!--
  唯一可见的歌名（或歌手行）：和封面一样不受两层布局的裁剪，从 mini 条的位置缩放到各层的位置并留在
  那里；两层里真实的文字（MobileSongInfo）只用来量位置。Placed by transform only (x, y, scale from
  the top-left corner), so it moves without layout.
-->
<template>
  <div
    v-if="text.layout"
    ref="root"
    :class="['mobile-shared-text', kind]"
    aria-hidden="true"
    :style="{
      '--text-size': `${text.layout.size}px`,
      '--text-height': `${text.layout.height}px`,
    }"
  >
    <!-- A song change (an AutoMix switch included) fades the old text out, then the new in. -->
    <Transition name="automix-meta" mode="out-in">
      <div :key="text.content" class="line">
        <OverflowMarquee v-if="!travelling" :speed="kind === 'name' ? 36 : undefined">{{
          text.content
        }}</OverflowMarquee>
        <template v-else>{{ text.content }}</template>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import OverflowMarquee from "@/components/Common/OverflowMarquee.vue";
import { useMobilePlayer } from "./context";
import type { SharedTextKind } from "./useSharedSlots";

const props = defineProps<{ kind: SharedTextKind }>();

const { shared, travelling } = useMobilePlayer();
const text = shared.texts[props.kind];
const root = shared.elements[props.kind];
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
  // The page's own colour; on the way from the bar an inline one takes its place.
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
