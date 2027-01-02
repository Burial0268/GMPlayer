<!-- The one visible artwork. The slots in the layers are where it is measured to go. -->
<template>
  <div
    v-if="ready"
    ref="artwork"
    :class="['mobile-cover-frame', { moving, 'is-shrunk': shrunk, 'is-dimmed': dimmed }]"
  >
    <img
      :src="coverUrl(music.getPlaySongData?.album?.picUrl, SIZE)"
      alt="cover"
      loading="eager"
      decoding="sync"
      @error="applyImageFallback($event.target as HTMLImageElement, 'cover')"
    />
    <!-- AutoMix: the next song's artwork fades in over this one with the mix, so the base follows
         the playing song and not the background's switch at the midpoint. -->
    <AutoMixCover v-if="incoming" :src="coverUrl(incoming.album?.picUrl, SIZE)" />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import { musicStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { applyImageFallback } from "@/utils/ui/imageFallback";
import AutoMixCover from "../../AutoMixCover.vue";
import { useMobilePlayer } from "./context";

// One size for both, so the base an AutoMix hands off to is already in the cache.
const SIZE = 500;

const music = musicStore();
const { travelling, switching, pages, sheet, shared } = useMobilePlayer();
const { ready } = shared;
const { artwork } = shared.elements;
const moving = computed(() => travelling.value || switching.value);
const { incoming } = useAutoMixVisual();

// 暂停或加载时略微收小，与桌面封面一致。Only where the artwork is the page. It turns as the finger
// lets go toward there or away, so the artwork lands the way it stays, and whole in the bar.
const shrunk = computed(
  () =>
    pages.page.value === "cover" &&
    sheet.settledOpen.value &&
    (!music.getPlayState || music.getLoadingState),
);
const dimmed = computed(() => shrunk.value && music.getLoadingState);
</script>

<style lang="scss" scoped>
.mobile-cover-frame {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 60;
  overflow: hidden;
  cursor: pointer;
  pointer-events: none;
  touch-action: none;
  box-shadow: 0px 12px 40px rgba(0, 0, 0, 0.35);
  // Placed by `translate` and sized by `transform` (useSharedElements). The pause shrink is the
  // `scale` property between the two, about its own centre, shadow and corners included.
  transition:
    box-shadow var(--duration-300) var(--ease-out),
    scale var(--duration-500) var(--ease-out),
    filter var(--duration-500) var(--ease-out);
  will-change: transform, translate;

  .mobile-pages.interactive & {
    pointer-events: auto;
  }

  // The shadow is 40px of blur, and would be scaled with the picture. It fades in on arrival.
  &.moving {
    box-shadow: none;
    transition:
      scale var(--duration-300) var(--ease-out),
      filter var(--duration-300) var(--ease-out);
  }

  &.is-shrunk {
    scale: 0.95;
  }

  &.is-dimmed {
    filter: grayscale(0.8);
  }

  &:active {
    opacity: 0.9;
  }

  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}
</style>
