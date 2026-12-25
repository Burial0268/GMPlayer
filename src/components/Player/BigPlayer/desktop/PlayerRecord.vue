<template>
  <div class="record">
    <div class="record-stage">
      <img
        :class="['pointer', { play: music.getPlayState }]"
        src="/images/ico/pointer.png"
        alt=""
      />
      <div class="pic" :style="{ animationPlayState: music.getPlayState ? 'running' : 'paused' }">
        <Motion
          :key="layoutIds.cover"
          as-child
          :layout-id="layoutIds.cover"
          :transition="sharedContentTransition"
        >
          <img class="album" :src="coverUrl(song?.album?.picUrl, 500)" alt="cover" />
        </Motion>
        <!-- AutoMix: the next song's label fades in over this one with the mix. -->
        <AutoMixCover
          v-if="mixIncoming"
          class="album automix-cover"
          :src="coverUrl(mixIncoming.album?.picUrl, 500)"
        />
      </div>
    </div>
    <DesktopControls :layoutIds="layoutIds" @openComments="$emit('openComments')" />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { Motion } from "motion-v";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import { musicStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import AutoMixCover from "../../AutoMixCover.vue";
import DesktopControls from "./DesktopControls.vue";
import { sharedContentTransition, useSharedLayoutIds } from "./sharedStage";

defineEmits<{ openComments: [] }>();

const music = musicStore();
const song = computed(() => music.getPlaySongData);
const layoutIds = useSharedLayoutIds();
const { incoming: mixIncoming } = useAutoMixVisual();
</script>

<style lang="scss" scoped>
@use "./cover-column" as *;

.record {
  // 唱臂预留区：stage 高 1.12× 封面，底部再加 0.06× 光学居中偏置。
  @include cover-column(1.18);

  // 唱臂上方视觉上偏空，纯几何居中会显得整体偏下。
  padding-bottom: calc(var(--cover-pad-y) + var(--cover-size) * 0.06);
}

.record-stage {
  position: relative;
  width: min(var(--cover-size), 100%);
  /* 1.12 倍高：压缩唱臂预留区，唱臂与盘面重叠更贴近真实唱机，
     同时减少顶部视觉空腔 */
  aspect-ratio: 1 / 1.12;
  display: grid;
  place-items: end center;

  /* 盘面高光：固定光源，不随唱片旋转（旋转动画在 .pic 上） */
  &::after {
    content: "";
    position: absolute;
    bottom: 0;
    left: 50%;
    transform: translateX(-50%);
    width: min(var(--cover-size), 100%);
    aspect-ratio: 1 / 1;
    border-radius: 50%;
    background: conic-gradient(
      from 210deg,
      transparent 0deg,
      rgb(255 255 255 / 0.07) 42deg,
      transparent 95deg,
      transparent 185deg,
      rgb(255 255 255 / 0.04) 235deg,
      transparent 285deg
    );
    pointer-events: none;
    z-index: 1;
  }

  .pointer {
    position: absolute;
    width: calc(var(--cover-size) * 0.35);
    left: calc(50% - var(--cover-size) * 0.045);
    top: calc(var(--cover-size) * 0.02);
    transform: rotate(-20deg);
    transform-origin: calc(var(--cover-size) * 0.045) calc(var(--cover-size) * 0.045);
    z-index: 2;
    filter: drop-shadow(0 6px 10px rgb(0 0 0 / 0.3));
    transition: transform var(--duration-400) var(--ease-out);
    &.play {
      transform: rotate(0);
    }
  }
  .pic {
    position: relative;
    animation: rotate 18s linear infinite;
    border-radius: 50%;
    width: min(var(--cover-size), 100%);
    height: auto;
    aspect-ratio: 1 / 1;
    display: flex;
    justify-content: center;
    align-items: center;
    /* 黑胶盘面：细密沟槽 + 低对比中心过渡，替代原先的粗黑灰环 */
    background:
      radial-gradient(circle at center, rgb(255 255 255 / 0.05) 0%, transparent 60%),
      repeating-radial-gradient(
        circle at center,
        #0b0b0d 0,
        #0b0b0d 2.5px,
        #191a1d 3px,
        #0b0b0d 3.5px
      ),
      #0b0b0d;
    box-shadow:
      0 20px 46px rgb(0 0 0 / 0.38),
      inset 0 0 0 1px rgb(255 255 255 / 0.12),
      inset 0 0 calc(var(--cover-size) * 0.12) rgb(0 0 0 / 0.55);

    /* 中心轴点 */
    &::after {
      content: "";
      position: absolute;
      width: calc(var(--cover-size) * 0.02);
      height: calc(var(--cover-size) * 0.02);
      border-radius: 50%;
      background: #e6e6e6;
      box-shadow:
        0 0 0 2px rgb(0 0 0 / 0.65),
        0 1px 3px rgb(0 0 0 / 0.5);
      z-index: 2;
    }

    .album {
      border-radius: 50%;
      width: 62%;
      height: 62%;
      object-fit: cover;
      border: 1px solid rgb(255 255 255 / 0.16);
      /* 标签与盘面间的过渡圈 */
      box-shadow:
        0 0 0 calc(var(--cover-size) * 0.012) rgb(0 0 0 / 0.42),
        0 0 calc(var(--cover-size) * 0.05) rgb(0 0 0 / 0.3);
    }
    // Laid over the label: the same 62% box, centred on the disc.
    .automix-cover {
      position: absolute;
      inset: 0;
      margin: auto;
    }
  }
}

@keyframes rotate {
  0% {
    transform: rotate(0deg);
  }
  100% {
    transform: rotate(360deg);
  }
}
</style>
