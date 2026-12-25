<template>
  <div
    :class="[
      'immersive-layout',
      { 'no-lyrics': !showLyrics, opened: music.showBigPlayer, switching },
    ]"
  >
    <!-- 全幅封面：落在左栏上方，左、右、底三边先通过 1:1 同几何虚化纱柔焦、
         再按 S 曲线直接融进底层 AMLL 流光与底部暗场。无歌词时整窗铺满。
         两种版式各占一层，切换时重叠着一起放大或缩小（`switching`），看上去是同一张封面：
         插值尺寸和遮罩会让整块封面连同模糊每帧重排重绘。 -->
    <div
      v-for="full in [false, true]"
      :key="String(full)"
      :class="['immersive-artwork', { full, off: full === showLyrics, dimmed: commentsOpen }]"
      aria-hidden="true"
    >
      <!-- AutoMix: the incoming cover fades in over the outgoing one with the mix
           (AutoMixCover); the base then switches underneath it without a second fade. -->
      <Transition :name="mixIncoming ? 'automix-cut' : 'immersive-art'">
        <img :key="coverUrl" class="immersive-artwork-image" :src="coverUrl" alt="" />
      </Transition>
      <AutoMixCover
        v-if="incomingCoverUrl"
        class="immersive-artwork-image"
        :src="incomingCoverUrl"
      />
      <div class="immersive-artwork-veil">
        <Transition :name="mixIncoming ? 'automix-cut' : 'immersive-art'">
          <img :key="coverUrl" class="veil-image" :src="coverUrl" alt="" />
        </Transition>
        <AutoMixCover v-if="incomingCoverUrl" class="veil-image" :src="incomingCoverUrl" />
      </div>
    </div>

    <!-- Top and bottom darkening across the full width, under the handle, dock and toggles. -->
    <div class="immersive-shade" aria-hidden="true" />

    <!-- 评论面板复用桌面版，沿用它自身的 plus-lighter 观感，占位与封面同侧。
         必须走 LayoutGroup + AnimatePresence（和 DesktopPlayerLayout 一致）：面板内部是
         带 layout-id 的 <Motion>，用原生 <Transition> 卸载会让 motion-v 的退场记账
         打到不存在的 presence 上下文上，抛 onMotionExitComplete is not a function。 -->
    <LayoutGroup id="immersive-player-content">
      <AnimatePresence :initial="false">
        <Motion
          v-if="commentsOpen"
          key="comments"
          class="immersive-comment-stage"
          :initial="commentStageFrom"
          :animate="commentStageRest"
          :exit="commentStageExit"
          :transition="stageTransition"
        >
          <DesktopCommentPanel @close="$emit('closeComments')" />
        </Motion>
      </AnimatePresence>
    </LayoutGroup>

    <div :class="['immersive-lyrics', { 'lyrics-hidden': !showLyrics }]" :aria-hidden="!showLyrics">
      <DesktopLyricsPanel
        :menuShow="menuShow"
        :showLyricSetting="showLyricSetting"
        :handleProgressSeek="handleProgressSeek"
        @lrcMouseEnter="$emit('lrcMouseEnter')"
        @lrcAllLeave="$emit('lrcAllLeave')"
        @lrcTextClick="$emit('lrcTextClick', $event)"
        @openSettings="$emit('openSettings')"
      />
    </div>

    <ImmersiveDock
      :class="['immersive-dock-slot', { dimmed: commentsOpen }]"
      :aria-hidden="commentsOpen"
      :handleProgressSeek="handleProgressSeek"
      @openComments="$emit('openComments')"
    />

    <PlayerCloseHandle frosted />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { AnimatePresence, LayoutGroup, Motion } from "motion-v";
import { musicStore } from "@/store";
// Aliased: this file already exposes a `coverUrl` computed of its own.
import { coverUrl as toCoverUrl } from "@/utils/ncm/coverUrl";
import { useAutoMixVisual } from "@/composables/useAutoMixVisual";
import { useRecentChange } from "@/composables/useRecentChange";
import DesktopCommentPanel from "./DesktopCommentPanel.vue";
import DesktopLyricsPanel from "./DesktopLyricsPanel.vue";
import ImmersiveDock from "./ImmersiveDock.vue";
import AutoMixCover from "../AutoMixCover.vue";
import PlayerCloseHandle from "../PlayerCloseHandle.vue";
import { stageExit, stagePose, stageTransition } from "../desktopSharedLayout";

const props = defineProps<{
  menuShow: boolean;
  showLyrics: boolean;
  showLyricSetting: boolean;
  commentsOpen: boolean;
  handleProgressSeek: (val: number) => void;
}>();

defineEmits<{
  lrcMouseEnter: [];
  lrcAllLeave: [];
  lrcTextClick: [time: number];
  openComments: [];
  closeComments: [];
  openSettings: [];
}>();

const music = musicStore();
// As long as the covers take to change over (--im-layout).
const switching = useRecentChange(() => props.showLyrics, 420);

// Bound as constants, not template literals: motion-v restarts a <Motion>'s animation on every
// update, and a fresh object each render is an update.
const commentStageFrom = stagePose(0, -18);
const commentStageRest = stagePose(1, 0);
const commentStageExit = stageExit(stagePose(0, -12));

const { incoming: mixIncoming } = useAutoMixVisual();
const coverUrl = computed(() => toCoverUrl(music.getPlaySongData?.album?.picUrl, 1024));
const incomingCoverUrl = computed(() =>
  mixIncoming.value ? toCoverUrl(mixIncoming.value.album?.picUrl, 1024) : null,
);
</script>

<style lang="scss" scoped>
.immersive-layout {
  position: absolute;
  inset: 0;
  min-width: 0;
  min-height: 0;

  // 左栏逻辑宽度为 48vw（中轴 24vw，关闭手柄与 39vw 控制区均以 24vw 对齐，左右边界在 4.5vw / 43.5vw）。
  // 封面盒宽 52vw（左缘 0vw、右缘 52vw），左右柔焦中点对称落在 4.5vw / 43.5vw 上，
  // 图像焦点也对齐到 24vw（24 / 52 ≈ 46.15%），视觉中心与控制区、关闭手柄严丝合缝。
  --immersive-col-width: max(20rem, 48vw);
  --immersive-art-width: calc(max(20rem, 48vw) + 4vw);
  --immersive-art-height: 76%;
  // From the column's cover to the whole window's: the way between their centres, and how much
  // larger the picture is there (within 2% on any window wider than 3:2).
  --immersive-morph-x: 24vw;
  --immersive-morph-y: 12vh;
  --immersive-morph-scale: 1.86;
  --immersive-art-pos-x: 46.15%;
  --immersive-art-fade-rx: 100%;
  // Where the veil's horizontal blur ramps sit across the artwork box.
  --immersive-veil-x: 73%;
  --immersive-veil-left: 17%;
  // 控制区与封面列同轴居中、铺开至列内留白，字号与图标在 ImmersiveDock 内按 vw 缩放。
  --immersive-dock-width: min(39vw, calc(var(--immersive-col-width) - clamp(2.5rem, 6vw, 6rem)));
  // 封面、关闭手柄与控制区的对齐完全交给 CSS 引擎（纯 vw/rem calc，零 JS 实测写入，
  // 避免子树重算与 GPU 绘制 glitch）；三者共用左栏水平中轴。
  --immersive-anchor-x: calc(var(--immersive-col-width) / 2);
  --close-handle-x: var(--immersive-anchor-x);
  --close-handle-y: calc(var(--app-safe-area-top, 0px) + 2.5rem);
  --immersive-dock-left: max(
    calc(var(--app-safe-area-left, 0px) + 1rem),
    calc(var(--immersive-anchor-x) - var(--immersive-dock-width) / 2)
  );
  --immersive-dock-bottom: calc(
    var(--app-safe-area-bottom, 0px) + var(--bplayer-rail-y, clamp(22px, 4vh, 44px))
  );

  // ── 动效令牌 ──────────────────────────────────────────────
  // 沉浸模式里同时发生的动作很多，按「这次动作意味着什么」分组共用时长，
  // 而不是每处各调各的 —— 一致性正是这套界面读起来整不整的关键。
  // 曲线统一用 --ease-out（= cubic-bezier(0.16, 1, 0.3, 1)）：几乎全程减速，
  // 元素是「滑到位」而不是「撞到位」。
  --im-ease: var(--ease-out);
  --im-quick: 0.24s; // 让位：被其他内容顶掉时迅速退开
  --im-layout: 0.42s; // 布局重排：歌词开关，封面/歌词/控制卡同时改位
  --im-content: 0.55s; // 内容替换：切歌交叉淡入
  --im-reveal: 0.62s; // 开合入场
  --im-step: 0.06s; // 分层入场的层间间隔
}

// 无歌词：封面铺满整窗，左右柔焦与右缘羽化退去，底部保留平滑压暗托住居中的控制区。
.immersive-layout.no-lyrics {
  --immersive-col-width: 100vw;
  --immersive-dock-width: clamp(22rem, 40vw, 46rem);
}

.immersive-artwork.full {
  --immersive-art-width: 100vw;
  --immersive-art-height: 100%;
  --immersive-art-pos-x: 50%;
  --immersive-art-fade-rx: 210%;
  // The whole window is sharp cover: the horizontal veil ramps sit off both edges.
  --immersive-veil-x: 130%;
  --immersive-veil-left: 0%;
}

/* ═══════════ 全幅封面 ═══════════ */
.immersive-artwork {
  position: absolute;
  inset: 0 auto auto 0;
  width: var(--immersive-art-width);
  height: var(--immersive-art-height);
  overflow: hidden;
  pointer-events: none;
  // 左缘保持满不透明度，只由内部 .immersive-artwork-veil 做同亮度柔焦（不透出更暗的底层 AMLL，
  // 避免左缘发暗）；右缘与底缘用多段 S 曲线相交渐隐，平滑融进 AMLL 流光与底部暗场。
  mask-image:
    linear-gradient(
      to right,
      rgb(0 0 0 / 1) 0%,
      rgb(0 0 0 / 1) calc(var(--immersive-art-fade-rx) * 0.77),
      rgb(0 0 0 / 0.92) calc(var(--immersive-art-fade-rx) * 0.81),
      rgb(0 0 0 / 0.62) calc(var(--immersive-art-fade-rx) * 0.86),
      rgb(0 0 0 / 0.28) calc(var(--immersive-art-fade-rx) * 0.91),
      rgb(0 0 0 / 0.07) calc(var(--immersive-art-fade-rx) * 0.96),
      rgb(0 0 0 / 0) var(--immersive-art-fade-rx)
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
    );
  mask-composite: intersect;
  -webkit-mask-image:
    linear-gradient(
      to right,
      rgb(0 0 0 / 1) 0%,
      rgb(0 0 0 / 1) calc(var(--immersive-art-fade-rx) * 0.77),
      rgb(0 0 0 / 0.92) calc(var(--immersive-art-fade-rx) * 0.81),
      rgb(0 0 0 / 0.62) calc(var(--immersive-art-fade-rx) * 0.86),
      rgb(0 0 0 / 0.28) calc(var(--immersive-art-fade-rx) * 0.91),
      rgb(0 0 0 / 0.07) calc(var(--immersive-art-fade-rx) * 0.96),
      rgb(0 0 0 / 0) var(--immersive-art-fade-rx)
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
    );
  -webkit-mask-composite: source-in;
  transform: translate(0, 0) scale(var(--immersive-art-scale, 1));
  transition:
    opacity var(--im-content) var(--im-ease),
    transform var(--im-reveal) var(--im-ease);
}

// 左、右、底三边「虚化纱」—— 用模糊副本代替 backdrop-filter（父级带 mask 会形成 backdrop root，
// 使后代 backdrop-filter 采样为空）。左右柔焦中点对称落在控制区边界（4.5vw / 43.5vw），
// 在父级遮罩开始淡出之前先行柔焦，让淡出区始终是 1:1 对齐的散景与 AMLL 融合。
.immersive-artwork-veil {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  mask-image:
    linear-gradient(
      to right,
      rgb(0 0 0 / 1) 0%,
      rgb(0 0 0 / 0.9) calc(var(--immersive-veil-left) * 0.25),
      rgb(0 0 0 / 0.58) calc(var(--immersive-veil-left) * 0.5),
      rgb(0 0 0 / 0.2) calc(var(--immersive-veil-left) * 0.75),
      rgb(0 0 0 / 0) var(--immersive-veil-left)
    ),
    linear-gradient(
      to right,
      rgb(0 0 0 / 0) var(--immersive-veil-x),
      rgb(0 0 0 / 0.2) calc(var(--immersive-veil-x) + 5%),
      rgb(0 0 0 / 0.58) calc(var(--immersive-veil-x) + 11%),
      rgb(0 0 0 / 0.9) calc(var(--immersive-veil-x) + 16%),
      rgb(0 0 0 / 1) calc(var(--immersive-veil-x) + 21%)
    ),
    linear-gradient(
      to bottom,
      rgb(0 0 0 / 0) 46%,
      rgb(0 0 0 / 0.15) 54%,
      rgb(0 0 0 / 0.52) 64%,
      rgb(0 0 0 / 0.88) 74%,
      rgb(0 0 0 / 1) 82%
    );
  -webkit-mask-image:
    linear-gradient(
      to right,
      rgb(0 0 0 / 1) 0%,
      rgb(0 0 0 / 0.9) calc(var(--immersive-veil-left) * 0.25),
      rgb(0 0 0 / 0.58) calc(var(--immersive-veil-left) * 0.5),
      rgb(0 0 0 / 0.2) calc(var(--immersive-veil-left) * 0.75),
      rgb(0 0 0 / 0) var(--immersive-veil-left)
    ),
    linear-gradient(
      to right,
      rgb(0 0 0 / 0) var(--immersive-veil-x),
      rgb(0 0 0 / 0.2) calc(var(--immersive-veil-x) + 5%),
      rgb(0 0 0 / 0.58) calc(var(--immersive-veil-x) + 11%),
      rgb(0 0 0 / 0.9) calc(var(--immersive-veil-x) + 16%),
      rgb(0 0 0 / 1) calc(var(--immersive-veil-x) + 21%)
    ),
    linear-gradient(
      to bottom,
      rgb(0 0 0 / 0) 46%,
      rgb(0 0 0 / 0.15) 54%,
      rgb(0 0 0 / 0.52) 64%,
      rgb(0 0 0 / 0.88) 74%,
      rgb(0 0 0 / 1) 82%
    );
}

// 清晰层与虚化层共用同一外扩出血盒：
// 1. blur 在图片边缘会采样透明，外扩 32px 让软边落在 overflow: hidden 之外；
// 2. 两层尺寸 1:1 严格对齐，过渡区不会出现画面缩放错位或水平线重影；
// 3. object-position 随 --immersive-art-pos-x 对齐左栏中轴（24vw）。
.immersive-artwork-image,
.veil-image {
  position: absolute;
  inset: -32px;
  width: calc(100% + 64px);
  height: calc(100% + 64px);
  display: block;
  object-fit: cover;
  object-position: var(--immersive-art-pos-x, 50%) 50%;
}

.veil-image {
  filter: blur(clamp(18px, 2.2vw, 32px));
}

// 通栏压暗：底部深暗渐变承托左下角控制区与右下角开关，同时保留中上部的 AMLL 流光与封面亮度；
// 顶部轻压暗保证关闭手柄与右上角按钮清晰可见。
.immersive-shade {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    linear-gradient(
      to bottom,
      rgb(0 0 0 / 0.42) 0,
      rgb(0 0 0 / 0.22) clamp(48px, 6.5vh, 92px),
      rgb(0 0 0 / 0.06) clamp(96px, 13vh, 180px),
      rgb(0 0 0 / 0) clamp(140px, 20vh, 260px)
    ),
    linear-gradient(
      to top,
      rgb(0 0 0 / 0.88) 0,
      rgb(0 0 0 / 0.82) clamp(130px, 20vh, 230px),
      rgb(0 0 0 / 0.56) clamp(210px, 32vh, 360px),
      rgb(0 0 0 / 0.22) clamp(290px, 44vh, 490px),
      rgb(0 0 0 / 0) clamp(370px, 56vh, 620px)
    );
}

/* ═══════════ 歌词 ═══════════ */
.immersive-lyrics {
  position: absolute;
  inset: 0 0 0 auto;
  // 与封面栏的 48vw 对拼：封面右侧羽化恰好在歌词左缘之前收净，
  // 宽屏拉大时两栏一起延展。
  width: max(18rem, 52vw);
  min-width: 0;
  box-sizing: border-box;
  padding-left: clamp(0.75rem, 1.5vw, 2rem);
  // Read by the lyric offset column to stand on the right rail.
  --lyrics-inset-right: calc(var(--app-safe-area-right, 0px) + clamp(1rem, 2.6vw, 3rem));
  padding-right: var(--lyrics-inset-right);
  overflow: hidden;
  // 与 DesktopPlayerLayout 的 .right 保持一致：歌词以 plus-lighter 与背景混合，
  // 因此本组件根节点不能引入 isolation / filter 之类的层叠隔断。
  mix-blend-mode: plus-lighter;
  opacity: 1;
  visibility: visible;
  // 收起时向右后方缩回而不是单纯平移：原点定在右缘，读起来是「这一栏退出去」，
  // 和封面同步展宽正好是一进一退。时长与封面的 width / 控制卡的 left 同为 0.42s。
  transform-origin: right center;
  transform: translate3d(0, 0, 0) scale(1);
  transition:
    transform var(--im-layout) var(--im-ease),
    opacity var(--im-quick) var(--im-ease) var(--im-step),
    visibility 0s linear;
  will-change: transform, opacity;

  &.lyrics-hidden {
    opacity: 0;
    visibility: hidden;
    transform: translate3d(28px, 0, 0) scale(0.94);
    pointer-events: none;
    transition:
      opacity var(--im-quick) var(--im-ease),
      transform var(--im-layout) var(--im-ease),
      visibility 0s linear var(--im-layout);
  }
}

/* ═══════════ 评论 ═══════════ */
.immersive-comment-stage {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: clamp(22rem, 44%, 42rem);
  box-sizing: border-box;
  padding: calc(var(--app-safe-area-top, 0px) + clamp(72px, 10vh, 112px)) clamp(12px, 1.5vw, 24px)
    calc(var(--app-safe-area-bottom, 0px) + clamp(84px, 11vh, 112px))
    calc(var(--app-safe-area-left, 0px) + clamp(24px, 3vw, 48px));
  // 不设 z-index：靠 DOM 顺序垫在控制卡之下，且不打断控制卡 plus-lighter 到封面的混合链
}

/* ═══════════ 浮动控制区 ═══════════
   几何全在这里，组件自身只管排版（width: 100%）。
   横向按封面栏中轴居中对齐；居中用 left - width/2 而不是 translateX(-50%)：
   常驻 transform 会让本节点成为层叠上下文，内部的 plus-lighter 就混不到背景上了。
   锚点变量是瞬时切换的，所以 left / width 跟封面的 width 走同一条 0.42s。 */
.immersive-dock-slot {
  position: absolute;
  left: var(--immersive-dock-left);
  bottom: var(--immersive-dock-bottom);
  width: var(--immersive-dock-width);
  transition:
    left var(--im-layout) var(--im-ease),
    width var(--im-layout) var(--im-ease);

  // opacity / transform 必须落在带 plus-lighter 的 .controls 自身，而不是外层包裹上：
  // 动外层的 opacity / transform 会在开合、评论让位动画期间把包裹变成独立层叠上下文，
  // 导致内部 plus-lighter 整段动画失效、落定才突然加亮。
  > :deep(.controls) {
    opacity: 1;
    transition:
      opacity var(--im-reveal) var(--im-ease) calc(var(--im-step) * 2),
      transform var(--im-reveal) var(--im-ease) calc(var(--im-step) * 2);
  }
}

// 手柄的 left 同样吃 --close-handle-x 的瞬时切换，补一条同参过渡跟上封面
:deep(.player-close-handle.amll-close-action) {
  transition: left var(--im-layout) var(--im-ease);
}

// 评论面板接管左栏时和封面一起让位（封面模式下开评论同样是整块换掉封面 + 控件）。
// 单独给一条无延迟的过渡：入场那条带层间 stagger，拿来做让位会慢半拍。
.immersive-dock-slot.dimmed {
  pointer-events: none;

  > :deep(.controls) {
    opacity: 0;
    transition: opacity var(--im-quick) var(--im-ease);
  }
}

/* ═══════════ 封面切歌交叉淡入 ═══════════
   只动 opacity。封面是出血面板，任何缩放/位移都会在边缘露出背景，
   而且会和入场、评论让位两条过渡叠在一起。 */
.immersive-art-enter-active,
.immersive-art-leave-active {
  transition: opacity var(--im-content) var(--im-ease);
}

.immersive-art-enter-from,
.immersive-art-leave-to {
  opacity: 0;
}

/* ═══════════ 大播放器开合时的分层入场 ═══════════
   BigPlayer 常驻挂载，入场只能由 .opened 状态驱动，不能用挂载期动画。
   封面只做「放大收回」：向内缩会在上左边缘露出背景。 */
.immersive-layout:not(.opened) {
  .immersive-artwork,
  .immersive-lyrics {
    opacity: 0;
  }

  .immersive-artwork {
    --immersive-art-scale: 1.04;
  }

  .immersive-dock-slot > :deep(.controls) {
    opacity: 0;
    transform: translate3d(0, 16px, 0);
  }
}

// 无歌词时封面就是整个舞台，起手放得更开、收得更慢，落地才有分量。
// 有歌词时封面只是左栏，同样幅度会显得晃，所以只在这里加码。
.immersive-layout:not(.opened) .immersive-artwork.full {
  --immersive-art-scale: 1.12;
}

.immersive-layout.opened {
  .immersive-artwork {
    transition:
      opacity var(--im-reveal) var(--im-ease),
      transform var(--im-reveal) var(--im-ease);
  }
}

.immersive-layout.opened .immersive-artwork.full {
  transition:
    opacity var(--im-reveal) var(--im-ease),
    transform calc(var(--im-reveal) * 1.7) var(--im-ease);
}

// 换版式：两张封面按同一条曲线走同一段路，任何时刻画面都重合，读起来就是一张封面在长大或收回。
// 整窗那张叠在上面，由它淡入淡出；左栏那张在底下始终不透明，中途才不会透出背景。
.immersive-layout .immersive-artwork.off {
  opacity: 0;
  visibility: hidden;
  transform: translate(var(--immersive-morph-x), var(--immersive-morph-y))
    scale(var(--immersive-morph-scale));

  &.full {
    transform: translate(calc(-1 * var(--immersive-morph-x)), calc(-1 * var(--immersive-morph-y)))
      scale(calc(1 / var(--immersive-morph-scale)));
  }
}

.immersive-layout.switching .immersive-artwork {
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
.immersive-layout .immersive-artwork.dimmed,
.immersive-layout.opened .immersive-artwork.dimmed {
  opacity: 0;
  visibility: hidden;
  transition:
    opacity var(--im-quick) var(--im-ease),
    visibility 0s linear var(--im-quick);
}

@media screen and (max-width: 1180px) {
  .immersive-lyrics {
    --lyrics-inset-right: calc(var(--app-safe-area-right, 0px) + 1rem);
  }
}

/* 移动端横屏（isMobile 按宽度判定，横屏手机/平板会落到这套桌面布局上）：
   压缩留白，让控制区和歌词在 ~400px 高的视口里仍然完整可见。 */
@media screen and (max-height: 560px) {
  .immersive-layout {
    --immersive-art-height: 70%;
    --immersive-morph-y: 15vh;
    --close-handle-y: calc(var(--app-safe-area-top, 0px) + 1.25rem);
    --immersive-dock-bottom: calc(var(--app-safe-area-bottom, 0px) + 0.75rem);
  }

  .immersive-comment-stage {
    padding: calc(var(--app-safe-area-top, 0px) + 46px) 12px
      calc(var(--app-safe-area-bottom, 0px) + 20px) calc(var(--app-safe-area-left, 0px) + 16px);
  }
}
</style>
