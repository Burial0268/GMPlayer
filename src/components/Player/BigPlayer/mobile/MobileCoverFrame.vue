<!-- The one visible artwork. The slots in the layers are where it is measured to go. -->
<template>
  <Motion
    v-if="visible && artworkReady"
    :class="['mobile-cover-frame', { travelling, 'is-shrunk': shrunk, 'is-dimmed': dimmed }]"
    :style="artworkStyle"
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
  </Motion>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { Motion } from "motion-v";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import { musicStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { applyImageFallback } from "@/utils/ui/imageFallback";
import AutoMixCover from "../../AutoMixCover.vue";
import { useMobilePlayer } from "./context";

// One size for both, so the base an AutoMix hands off to is already in the cache.
const SIZE = 500;

const music = musicStore();
const { visible, travelling, pages, shared } = useMobilePlayer();
const { artworkStyle, artworkReady } = shared;
const { incoming } = useAutoMixVisual();

// 暂停或加载时略微收小，与桌面封面一致。Only where the artwork is the page, and not while it
// travels: a shrunk frame would land off its slot.
const shrunk = computed(
  () =>
    pages.page.value === "cover" &&
    pages.onCover.value &&
    !travelling.value &&
    (!music.getPlayState || music.getLoadingState),
);
const dimmed = computed(() => shrunk.value && music.getLoadingState);
</script>

<style lang="scss" scoped>
.mobile-cover-frame {
  position: absolute;
  z-index: 60;
  overflow: hidden;
  cursor: pointer;
  pointer-events: auto;
  touch-action: none;
  box-shadow: 0px 12px 40px rgba(0, 0, 0, 0.35);
  // The pause shrink is the `scale` property, not `transform`, which is motion's: the frame is
  // placed by left/top/width/height, and `scale` shrinks it about its own centre, shadow and
  // corners included.
  transition:
    box-shadow var(--duration-300) var(--ease-out),
    scale var(--duration-500) var(--ease-out),
    filter var(--duration-500) var(--ease-out);
  // will-change 只列合成器真正能接管的属性：width/height/left/top/border-radius 一定要走布局或重绘，
  // 写进来换不到任何加速。
  will-change: transform;

  // 40px 模糊阴影随尺寸每帧重绘；移动期间直接去掉，落定后由上面的过渡淡入。
  &.travelling {
    box-shadow: none;
    transition: none;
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
