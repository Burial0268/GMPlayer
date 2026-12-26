<template>
  <div ref="wrapperRef" v-bind="$attrs">
    <!-- `setAlbum(url)` tries five times at once, then keeps the last song's colours without
         rejecting. An `<img>` gets the app-wide fallback, which retries until the cover loads. -->
    <img ref="coverRef" crossorigin="anonymous" :src="cover" alt="" hidden @load="showCover" />
  </div>
</template>

<script setup lang="ts">
// Thanks to Steven-xmh's `applemusic-like-lyrics` package.
import {
  BackgroundRender as CoreBackgroundRender,
  AbstractBaseRenderer,
  BaseRenderer,
  MeshGradientRenderer,
} from "@applemusic-like-lyrics/core";
import { ref, shallowRef, onMounted, onUnmounted, watch } from "vue";
import { usePerFrame } from "@/composables/usePerFrame";
import { FALLBACK_IMAGES } from "@/utils/ui/imageFallback";

interface BackgroundRenderProps {
  album?: string;
  fps?: number;
  flowSpeed?: number;
  hasLyric?: boolean;
  lowFreqVolume?: number;
  renderScale?: number;
  staticMode?: boolean;
  renderer?: { new (canvas: HTMLCanvasElement): BaseRenderer };
}

const props = withDefaults(defineProps<BackgroundRenderProps>(), {
  hasLyric: true,
  lowFreqVolume: 1.0,
  renderScale: 0.5,
  staticMode: false,
});

const coreBGRenderRef = shallowRef<AbstractBaseRenderer>();
const wrapperRef = ref<HTMLDivElement | null>(null);
const coverRef = ref<HTMLImageElement | null>(null);
// AMLL makes a mesh for each cover, and drops the last one when a frame has shown the new.
const cover = usePerFrame(() => props.album || FALLBACK_IMAGES.cover);

const showCover = () => {
  if (coverRef.value) void coreBGRenderRef.value?.setAlbum(coverRef.value);
};

onMounted(() => {
  coreBGRenderRef.value = CoreBackgroundRender.new(props.renderer ?? MeshGradientRenderer);

  // Set initial values
  if (props.fps !== undefined) coreBGRenderRef.value?.setFPS(props.fps);
  if (props.flowSpeed !== undefined) coreBGRenderRef.value?.setFlowSpeed(props.flowSpeed);
  coreBGRenderRef.value?.setStaticMode(props.staticMode);
  coreBGRenderRef.value?.setRenderScale(props.renderScale);
  coreBGRenderRef.value?.setLowFreqVolume(props.lowFreqVolume);
  coreBGRenderRef.value?.setHasLyric(props.hasLyric);

  if (coreBGRenderRef.value) {
    const el = coreBGRenderRef.value.getElement();
    el.style.width = "100%";
    el.style.height = "100%";
    wrapperRef.value?.appendChild(el);
    // AMLL drops a cover given while its context is lost, and comes back with the one before. Its
    // own listener was added first, so it is ready again by now.
    el.addEventListener("webglcontextrestored", showCover);
  }
});

onUnmounted(() => {
  coreBGRenderRef.value?.dispose();
});

watch(
  () => props.fps,
  (newValue) => {
    if (typeof newValue !== "undefined") coreBGRenderRef.value?.setFPS(newValue);
  },
);

watch(
  () => props.flowSpeed,
  (newValue) => {
    if (typeof newValue !== "undefined") coreBGRenderRef.value?.setFlowSpeed(newValue);
  },
);

watch(
  () => props.staticMode,
  (newValue) => {
    coreBGRenderRef.value?.setStaticMode(newValue);
  },
);

watch(
  () => props.renderScale,
  (newValue) => {
    if (newValue !== undefined) coreBGRenderRef.value?.setRenderScale(newValue);
  },
);

watch(
  () => props.lowFreqVolume,
  (newValue) => {
    if (typeof newValue !== "undefined") coreBGRenderRef.value?.setLowFreqVolume(newValue);
  },
);

watch(
  () => props.hasLyric,
  (newValue) => {
    if (newValue !== undefined) coreBGRenderRef.value?.setHasLyric(newValue);
  },
);

defineExpose({
  wrapperEl: wrapperRef,
  bgRender: coreBGRenderRef,
});
</script>
