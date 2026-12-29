<template>
  <div class="big-player-background">
    <div :class="['overlay', backgroundImageShow]">
      <template v-if="backgroundImageShow === 'blur'">
        <BlurBackgroundRender
          v-if="hasPlayData"
          :fps="setting.fps || 30"
          :playing="!staticMode"
          :album="coverImageUrl"
          :blurLevel="setting.blurAmount || 30"
          :saturation="setting.contrastAmount || 1.2"
          :renderScale="setting.renderScale || 0.5"
          class="blur-webgl"
        />
      </template>
    </div>

    <template v-if="backgroundImageShow === 'eplor'">
      <!-- Not paused while static: static mode ends a song's colour change and then stops by itself. -->
      <BackgroundRender
        ref="backgroundRender"
        :fps="setting.fps"
        :flowSpeed="setting.flowSpeed"
        :album="setting.albumImageUrl === 'none' ? coverImageUrl : setting.albumImageUrl"
        :renderScale="setting.renderScale"
        :staticMode="staticMode"
        class="overlay"
      />
    </template>

    <div v-if="!isEplorOrBlurMode" class="gray" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, useTemplateRef } from "vue";
import type {
  BackgroundRender as CoreBackgroundRender,
  MeshGradientRenderer,
} from "@applemusic-like-lyrics/core";
import useSettingDataStore from "@/store/settingData";
import { subscribeLowFreqVolume } from "@/utils/AudioContext/analysis/lowFreqVolume";
import BlurBackgroundRender from "../BlurBackgroundRender.vue";
import BackgroundRender from "@/libs/apple-music-like/BackgroundRender.vue";

const props = defineProps<{
  backgroundImageShow: string;
  hasPlayData: boolean;
  coverImageUrl: string;
  staticMode: boolean;
}>();

const setting = useSettingDataStore();

// Low-frequency volume is deliberately kept OUT of the render graph and out of
// reactive state entirely — see `@/utils/AudioContext/analysis/lowFreqVolume` for why.
//
// In short: the producer runs on requestAnimationFrame (so up to 144Hz on a
// high-refresh panel) and the only consumer is amll-core's `setLowFreqVolume`,
// a plain float assignment that the renderer samples from its own rAF loop.
// Binding it as a prop made every analysis frame invalidate the component that
// hosts the WebGL canvas wrapper, queueing vnode work against the renderer's
// own tick — which is what caused the stutter.
//
// Subscribing to the plain signal gives the renderer identical data with zero
// reactivity and zero render-graph work, and propagates a real jump on the very
// next frame with no scheduler hop.
const backgroundRenderRef = useTemplateRef<{
  bgRender?: CoreBackgroundRender<MeshGradientRenderer>;
}>("backgroundRender");

const STILL_ATTEMPTS = 10;

/**
 * A still of the fluid background, or nothing outside that mode. AMLL's WebGL
 * canvas reads back blank once its frame is composited, so it is drawn again
 * for the copy, and retried while there is no cover in it yet.
 */
function captureStill(): Promise<HTMLCanvasElement | undefined> {
  const background = backgroundRenderRef.value?.bgRender;
  const source = background?.getElement();
  if (!source?.width || !source.height) return Promise.resolve(undefined);
  const still = document.createElement("canvas");
  still.width = source.width;
  still.height = source.height;
  const ctx = still.getContext("2d", { willReadFrequently: true })!;
  return new Promise((resolve) => {
    const attempt = (left: number) =>
      requestAnimationFrame(() => {
        background?.getRenderer().redraw();
        ctx.clearRect(0, 0, still.width, still.height);
        ctx.drawImage(source, 0, 0);
        const drawn = ctx.getImageData(still.width >> 1, still.height >> 1, 1, 1).data[3] > 0;
        if (drawn) resolve(still);
        else if (left > 1) attempt(left - 1);
        else resolve(undefined);
      });
    attempt(STILL_ATTEMPTS);
  });
}

defineExpose({ captureStill });

let unsubscribeLowFreq: (() => void) | null = null;

onMounted(() => {
  unsubscribeLowFreq = subscribeLowFreqVolume((value) => {
    backgroundRenderRef.value?.bgRender?.setLowFreqVolume(setting.dynamicFlowSpeed ? value : 1.0);
  });
});

onUnmounted(() => {
  unsubscribeLowFreq?.();
  unsubscribeLowFreq = null;
});

const isEplorOrBlurMode = computed(
  () => props.backgroundImageShow === "eplor" || props.backgroundImageShow === "blur",
);
</script>

<style lang="scss" scoped>
.big-player-background {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  z-index: -2;
  pointer-events: none;
}

// 画布外层不要挂 filter/opacity 的 will-change 或 filter 过渡：
// 那会把 WebGL 画布强制压进离屏合成层，重采样会抹掉渲染器的抖动、放大色带。
.overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  z-index: 0;

  &.solid {
    background: var(--cover-bg);
    transition: background 0.8s ease;
  }

  &.blur {
    display: flex;
    align-items: center;
    justify-content: center;

    .blur-webgl {
      position: absolute;
      width: 100%;
      height: 100%;
      top: 0;
      left: 0;
      overflow: hidden;
    }
  }
}

// No backdrop-filter: under it is only a smooth gradient, which an 80px blur leaves as it is, for a
// pass over the whole window every frame.
.gray {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 1;
  background-color: #00000030;
}
</style>
