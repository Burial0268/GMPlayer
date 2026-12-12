<template>
  <div ref="wrapperRef" v-bind="$attrs">
    <canvas ref="canvasRef" style="width: 100%; height: 100%" />
  </div>
</template>

<script lang="ts">
import type { Ref, ShallowRef } from "vue";
import type { AbstractBaseRenderer, BaseRenderer } from "@applemusic-like-lyrics/core";

export interface BackgroundRenderRef {
  /** 背景渲染实例引用 */
  bgRender?: Ref<AbstractBaseRenderer | undefined>;
  /** 将背景渲染实例的元素包裹起来的 DIV 元素实例 */
  wrapperEl: Readonly<ShallowRef<HTMLDivElement | null>>;
}

export interface BackgroundRenderProps {
  /** 设置背景专辑资源 */
  album?: string | HTMLImageElement | HTMLVideoElement;
  /** 设置专辑资源是否为视频 */
  albumIsVideo?: boolean;
  /** 设置当前背景动画帧率，如果为 `undefined` 则默认为 `30` */
  fps?: number;
  /** 设置当前播放状态，如果为 `undefined` 则默认为 `true` */
  playing?: boolean;
  /** 设置当前动画流动速度，如果为 `undefined` 则默认为 `2` */
  flowSpeed?: number;
  /** 设置背景是否根据"是否有歌词"这个特征调整自身效果 */
  hasLyric?: boolean;
  /** 设置低频的音量大小，范围在 [0.0-1.0] 之间 */
  lowFreqVolume?: number;
  /** 设置当前渲染缩放比例，如果为 `undefined` 则默认为 `0.5` */
  renderScale?: number;
  /** 设置渲染器 */
  renderer?: {
    new (...args: ConstructorParameters<typeof BaseRenderer>): BaseRenderer;
  };
  staticMode?: boolean;
  blurLevel?: number;
  saturation?: number;
}
</script>

<script setup lang="ts">
import { FbmRenderer } from "../../libs/fbm-renderer/fbm-renderer";
import { onMounted, onUnmounted, ref, watchEffect } from "vue";
import { FALLBACK_IMAGES } from "@/utils/ui/imageFallback";

const canvasRef = ref<HTMLCanvasElement | null>(null);
const wrapperRef = ref<HTMLDivElement | null>(null);
const bgRenderRef = ref<FbmRenderer>();
const isStarted = ref(false);

const props = defineProps<BackgroundRenderProps>();

const resizeCanvas = () => {
  if (canvasRef.value && wrapperRef.value) {
    canvasRef.value.width = wrapperRef.value.clientWidth;
    canvasRef.value.height = wrapperRef.value.clientHeight;
  }
};

onMounted(() => {
  if (wrapperRef.value && canvasRef.value) {
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);
    bgRenderRef.value = new FbmRenderer(canvasRef.value, {
      rotationSpeed: 0.5,
      blurLevel: props.blurLevel ?? 5.8,
      saturation: props.saturation ?? 1.0,
    });
  }
});

onUnmounted(() => {
  window.removeEventListener("resize", resizeCanvas);
  if (bgRenderRef.value) {
    bgRenderRef.value.dispose();
  }
});

watchEffect(async () => {
  const renderer = bgRenderRef.value;
  const album = props.album;
  if (!renderer || !album) return;
  try {
    await renderer.setAlbum(album, props.albumIsVideo);
  } catch {
    if (album !== FALLBACK_IMAGES.cover) {
      await renderer.setAlbum(FALLBACK_IMAGES.cover).catch(() => {});
    }
  }
  if (!isStarted.value && bgRenderRef.value === renderer) {
    renderer.start();
    isStarted.value = true;
  }
});

watchEffect(() => {
  if (bgRenderRef.value && props.fps !== undefined) bgRenderRef.value.setFPS(props.fps);
});

watchEffect(() => {
  if (!bgRenderRef.value) return;
  if (props.playing) {
    bgRenderRef.value.resume();
  } else {
    bgRenderRef.value.pause();
  }
});

watchEffect(() => {
  if (bgRenderRef.value && props.flowSpeed !== undefined)
    bgRenderRef.value.setFlowSpeed(props.flowSpeed);
});

watchEffect(() => {
  if (bgRenderRef.value && props.renderScale !== undefined)
    bgRenderRef.value.setRenderScale(props.renderScale ?? 0.5);
});

watchEffect(() => {
  if (bgRenderRef.value && props.lowFreqVolume !== undefined)
    bgRenderRef.value.setLowFreqVolume(props.lowFreqVolume ?? 1.0);
});

watchEffect(() => {
  if (bgRenderRef.value) bgRenderRef.value.setHasLyric(props.hasLyric ?? true);
});

watchEffect(() => {
  if (bgRenderRef.value && props.blurLevel !== undefined)
    bgRenderRef.value.setBlur(props.blurLevel);
});

watchEffect(() => {
  if (bgRenderRef.value && props.saturation !== undefined)
    bgRenderRef.value.setSaturation(props.saturation);
});
</script>
