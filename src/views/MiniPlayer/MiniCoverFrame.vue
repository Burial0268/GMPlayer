<template>
  <Motion
    v-if="visible"
    v-button
    :aria-label="ariaLabel"
    :class="['mini-cover-frame', { 'is-shrunk': shrunk, 'is-dimmed': dimmed }]"
    :style="motionStyle"
    @click="$emit('click')"
  >
    <img
      ref="imgRef"
      :src="coverUrl"
      alt=""
      :class="{ loaded: imgLoaded }"
      loading="eager"
      decoding="sync"
      @load="onImgLoad"
      @error="onImgError"
    />
  </Motion>
</template>

<script lang="ts">
const LOADED_COVER_URL_MAX = 64;
const loadedCoverUrls = new Set<string>();

function markCoverLoaded(url: string): void {
  if (!url) return;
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
import { nextTick, onMounted, ref, watch } from "vue";
import { Motion, type MotionValue } from "motion-v";
import { vButton } from "@/utils/ui/buttonRole";
import { applyImageFallback } from "@/utils/ui/imageFallback";

type MotionStyleRecord = Record<string, string | number | MotionValue | undefined>;

const props = defineProps<{
  visible: boolean;
  motionStyle: MotionStyleRecord;
  coverUrl: string;
  shrunk?: boolean;
  dimmed?: boolean;
  ariaLabel?: string;
}>();

defineEmits<{
  click: [];
}>();

const imgRef = ref<HTMLImageElement | null>(null);
const imgLoaded = ref(loadedCoverUrls.has(props.coverUrl));

function checkImgComplete(): void {
  const el = imgRef.value;
  if (el && el.complete && el.naturalWidth > 0) {
    markCoverLoaded(props.coverUrl);
    imgLoaded.value = true;
  }
}

watch(
  () => props.coverUrl,
  (newUrl) => {
    imgLoaded.value = loadedCoverUrls.has(newUrl);
    if (!imgLoaded.value) void nextTick(checkImgComplete);
  },
);

watch(
  () => props.visible,
  (visible) => {
    if (visible && !imgLoaded.value) void nextTick(checkImgComplete);
  },
);

onMounted(() => {
  checkImgComplete();
});

function onImgLoad(): void {
  markCoverLoaded(props.coverUrl);
  imgLoaded.value = true;
}

function onImgError(event: Event): void {
  if (event.target instanceof HTMLImageElement) {
    applyImageFallback(event.target, "cover");
  }
  imgLoaded.value = true;
}
</script>

<style lang="scss" scoped>
.mini-cover-frame {
  position: absolute;
  width: 0px;
  height: 0px;
  overflow: hidden;
  cursor: pointer;
  pointer-events: auto;
  z-index: 60;
  box-shadow: 0px 10px 32px rgba(0, 0, 0, 0.36);
  // Same as MobileCoverFrame: pause shrink uses CSS `scale` so it composes cleanly with
  // motion-v's frame placement and shrinks the cover around its own centre.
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

  &:active {
    opacity: 0.92;
  }

  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0;
    transition: opacity var(--duration-400) var(--ease-out);

    &.loaded {
      opacity: 1;
    }
  }
}
</style>
