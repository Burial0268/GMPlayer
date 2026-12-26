<!--
  The immersive layout's artwork: soft at the sides and the foot, where it dissolves into the
  background. 两种版式（左栏、整窗）各占一层，切换时重叠着一起放大或缩小，看上去是同一张封面：
  插值尺寸和遮罩会让整块封面连同模糊每帧重排重绘。
-->
<template>
  <div
    v-for="full in [false, true]"
    :key="String(full)"
    :class="[
      'immersive-artwork',
      music.showBigPlayer ? 'opened' : 'closed',
      { full, off: full !== fillsWindow, switching, dimmed },
    ]"
    aria-hidden="true"
  >
    <!-- AutoMix: the incoming cover fades in over the outgoing one with the mix (AutoMixCover); the
         base then switches underneath it without a second fade. -->
    <Transition :name="incomingUrl ? 'automix-cut' : 'artwork'">
      <img :key="url" class="artwork-image" :src="url" alt="" />
    </Transition>
    <AutoMixCover v-if="incomingUrl" class="artwork-image" :src="incomingUrl" />
    <div class="artwork-veil">
      <Transition :name="incomingUrl ? 'automix-cut' : 'artwork'">
        <img :key="url" class="veil-image" :src="url" alt="" />
      </Transition>
      <AutoMixCover v-if="incomingUrl" class="veil-image" :src="incomingUrl" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import { usePerFrame } from "@/composables/usePerFrame";
import { musicStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import AutoMixCover from "../../AutoMixCover.vue";

defineProps<{
  /** No lyrics beside it: the artwork is the whole window. */
  fillsWindow: boolean;
  /** The two layouts are changing over. */
  switching: boolean;
  /** The comments have its place. */
  dimmed: boolean;
}>();

const music = musicStore();
const { incoming } = useAutoMixVisual();
const url = usePerFrame(() => coverUrl(music.getPlaySongData?.album?.picUrl, 1024));
const incomingUrl = computed(() =>
  incoming.value ? coverUrl(incoming.value.album?.picUrl, 1024) : null,
);
</script>

<style lang="scss" scoped>
@use "@/style/mask" as *;

.immersive-artwork {
  // 封面盒宽 52vw（左缘 0vw、右缘 52vw），左右柔焦中点对称落在 4.5vw / 43.5vw 上，
  // 图像焦点也对齐到 24vw（24 / 52 ≈ 46.15%），视觉中心与控制区、关闭手柄严丝合缝。
  --art-width: calc(max(20rem, 48vw) + 4vw);
  --art-height: 76%;
  --art-pos-x: 46.15%;
  --art-fade-rx: 100%;
  // From the column's cover to the whole window's: the way between their centres, and how much
  // larger the picture is there (within 2% on any window wider than 3:2).
  --morph-x: 24vw;
  --morph-y: 12vh;
  --morph-scale: 1.86;
  // Where the veil's horizontal blur ramps sit across the artwork box.
  --veil-x: 73%;
  --veil-left: 17%;
  position: absolute;
  inset: 0 auto auto 0;
  width: var(--art-width);
  height: var(--art-height);
  overflow: hidden;
  pointer-events: none;
  // 左缘保持满不透明度，只由内部 .artwork-veil 做同亮度柔焦（不透出更暗的底层 AMLL，
  // 避免左缘发暗）；右缘与底缘用多段 S 曲线相交渐隐，平滑融进 AMLL 流光与底部暗场。
  @include mask-intersect(
    linear-gradient(
      to right,
      rgb(0 0 0 / 1) 0%,
      rgb(0 0 0 / 1) calc(var(--art-fade-rx) * 0.77),
      rgb(0 0 0 / 0.92) calc(var(--art-fade-rx) * 0.81),
      rgb(0 0 0 / 0.62) calc(var(--art-fade-rx) * 0.86),
      rgb(0 0 0 / 0.28) calc(var(--art-fade-rx) * 0.91),
      rgb(0 0 0 / 0.07) calc(var(--art-fade-rx) * 0.96),
      rgb(0 0 0 / 0) var(--art-fade-rx)
    ),
    linear-gradient(
      to bottom,
      rgb(0 0 0 / 1) 0%,
      rgb(0 0 0 / 1) 52%,
      rgb(0 0 0 / 0.92) 62%,
      rgb(0 0 0 / 0.72) 72%,
      rgb(0 0 0 / 0.4) 82%,
      rgb(0 0 0 / 0.12) 91%,
      rgb(0 0 0 / 0) 100%
    )
  );
  transform: translate(0, 0) scale(var(--art-scale, 1));
  transition:
    opacity var(--im-content) var(--im-ease),
    transform var(--im-reveal) var(--im-ease);

  &.full {
    --art-width: 100vw;
    --art-height: 100%;
    --art-pos-x: 50%;
    --art-fade-rx: 210%;
    // The whole window is sharp cover: the horizontal veil ramps sit off both edges.
    --veil-x: 130%;
    --veil-left: 0%;
  }
}

// 左、右、底三边「虚化纱」—— 用模糊副本代替 backdrop-filter（父级带 mask 会形成 backdrop root，
// 使后代 backdrop-filter 采样为空）。左右柔焦中点对称落在控制区边界（4.5vw / 43.5vw），
// 在父级遮罩开始淡出之前先行柔焦，让淡出区始终是 1:1 对齐的散景与 AMLL 融合。
.artwork-veil {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  @include mask(
    linear-gradient(
      to right,
      rgb(0 0 0 / 1) 0%,
      rgb(0 0 0 / 0.9) calc(var(--veil-left) * 0.25),
      rgb(0 0 0 / 0.58) calc(var(--veil-left) * 0.5),
      rgb(0 0 0 / 0.2) calc(var(--veil-left) * 0.75),
      rgb(0 0 0 / 0) var(--veil-left)
    ),
    linear-gradient(
      to right,
      rgb(0 0 0 / 0) var(--veil-x),
      rgb(0 0 0 / 0.2) calc(var(--veil-x) + 5%),
      rgb(0 0 0 / 0.58) calc(var(--veil-x) + 11%),
      rgb(0 0 0 / 0.9) calc(var(--veil-x) + 16%),
      rgb(0 0 0 / 1) calc(var(--veil-x) + 21%)
    ),
    linear-gradient(
      to bottom,
      rgb(0 0 0 / 0) 46%,
      rgb(0 0 0 / 0.15) 54%,
      rgb(0 0 0 / 0.52) 64%,
      rgb(0 0 0 / 0.88) 74%,
      rgb(0 0 0 / 1) 82%
    )
  );
}

// 清晰层与虚化层共用同一外扩出血盒：
// 1. blur 在图片边缘会采样透明，外扩 32px 让软边落在 overflow: hidden 之外；
// 2. 两层尺寸 1:1 严格对齐，过渡区不会出现画面缩放错位或水平线重影；
// 3. object-position 随 --art-pos-x 对齐左栏中轴（24vw）。
.artwork-image,
.veil-image {
  position: absolute;
  inset: -32px;
  width: calc(100% + 64px);
  height: calc(100% + 64px);
  display: block;
  object-fit: cover;
  object-position: var(--art-pos-x, 50%) 50%;
}

.veil-image {
  filter: blur(clamp(18px, 2.2vw, 32px));
}

/* ═══════════ 封面切歌交叉淡入 ═══════════
   只动 opacity。封面是出血面板，任何缩放/位移都会在边缘露出背景，
   而且会和入场、评论让位两条过渡叠在一起。 */
.artwork-enter-active,
.artwork-leave-active {
  transition: opacity var(--im-content) var(--im-ease);
}

.artwork-enter-from,
.artwork-leave-to {
  opacity: 0;
}

// ── 开合与换版式 ──
// 封面只做「放大收回」：向内缩会在上左边缘露出背景。
.immersive-artwork.closed {
  --art-scale: 1.04;
  opacity: 0;

  // 无歌词时封面就是整个舞台，起手放得更开、收得更慢，落地才有分量。
  // 有歌词时封面只是左栏，同样幅度会显得晃，所以只在这里加码。
  &.full {
    --art-scale: 1.12;
  }
}

.immersive-artwork.opened {
  transition:
    opacity var(--im-reveal) var(--im-ease),
    transform var(--im-reveal) var(--im-ease);

  &.full {
    transition:
      opacity var(--im-reveal) var(--im-ease),
      transform calc(var(--im-reveal) * 1.7) var(--im-ease);
  }
}

// 换版式：两张封面按同一条曲线走同一段路，任何时刻画面都重合，读起来就是一张封面在长大或收回。
// 整窗那张叠在上面，由它淡入淡出；左栏那张在底下始终不透明，中途才不会透出背景。
.immersive-artwork.off {
  opacity: 0;
  visibility: hidden;
  transform: translate(var(--morph-x), var(--morph-y)) scale(var(--morph-scale));

  &.full {
    transform: translate(calc(-1 * var(--morph-x)), calc(-1 * var(--morph-y)))
      scale(calc(1 / var(--morph-scale)));
  }
}

.immersive-artwork.switching {
  --art-hold: 0s;
  transition:
    transform var(--im-layout) var(--im-ease),
    opacity 0s linear var(--art-hold),
    visibility 0s linear var(--art-hold);

  &.off {
    --art-hold: var(--im-layout);
  }

  &.full {
    transition:
      transform var(--im-layout) var(--im-ease),
      opacity var(--im-quick) var(--im-ease),
      visibility 0s linear var(--art-hold);
  }
}

// 评论面板占用左栏时让位。退开走 --im-quick、和控制卡同一条时长，
// 回来时各自吃基础时长（慢一点）：「快退、缓进」正是让位读起来不生硬的原因。
// 放在上面几条之后、特异性相同，否则它们的 transition 会盖掉这里的。
.immersive-artwork.dimmed,
.immersive-artwork.opened.dimmed {
  opacity: 0;
  visibility: hidden;
  transition:
    opacity var(--im-quick) var(--im-ease),
    visibility 0s linear var(--im-quick);
}

@media screen and (max-height: 560px) {
  .immersive-artwork {
    --morph-y: 15vh;

    &:not(.full) {
      --art-height: 70%;
    }
  }
}
</style>
