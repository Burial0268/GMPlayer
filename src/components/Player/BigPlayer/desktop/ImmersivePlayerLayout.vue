<template>
  <div :class="['immersive-layout', { 'cover-only': !split, opened: music.showBigPlayer }]">
    <!-- 全幅封面：落在左栏上方，左、右、底三边先通过 1:1 同几何虚化纱柔焦、
         再按 S 曲线直接融进底层 AMLL 流光与底部暗场。右栏空着时整窗铺满。 -->
    <ImmersiveArtwork :fillsWindow="!split" :switching="switching" :dimmed="commentsOpen" />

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
      <DesktopLyricsPanel @tip="$emit('tip', $event)" @openSettings="$emit('openSettings')" />
    </div>

    <div :class="['immersive-dock', { dimmed: commentsOpen }]" :aria-hidden="commentsOpen">
      <DesktopControls menuPlacement="top-end" @openComments="$emit('openComments')" />
    </div>

    <PlayerCloseHandle frosted />
  </div>
</template>

<script setup lang="ts">
import { AnimatePresence, LayoutGroup, Motion } from "motion-v";
import { useRecentChange } from "@/composables/useRecentChange";
import { musicStore } from "@/store";
import PlayerCloseHandle from "./PlayerCloseHandle.vue";
import DesktopCommentPanel from "./DesktopCommentPanel.vue";
import DesktopControls from "./DesktopControls.vue";
import DesktopLyricsPanel from "./DesktopLyricsPanel.vue";
import ImmersiveArtwork from "./ImmersiveArtwork.vue";
import { stageExit, stagePose, stageTransition } from "./sharedStage";

const props = defineProps<{
  showLyrics: boolean;
  /** The right column holds something: the lyrics, or the queue that DesktopPlayerLayout puts there. */
  split: boolean;
  commentsOpen: boolean;
}>();

defineEmits<{
  tip: [show: boolean];
  openComments: [];
  closeComments: [];
  openSettings: [];
}>();

const music = musicStore();
// As long as the covers take to change over (--im-layout).
const switching = useRecentChange(() => props.split, 420);

// Bound as constants, not template literals: motion-v restarts a <Motion>'s animation on every
// update, and a fresh object each render is an update.
const commentStageFrom = stagePose(0, -18);
const commentStageRest = stagePose(1, 0);
const commentStageExit = stageExit(stagePose(0, -12));
</script>

<style lang="scss" scoped>
.immersive-layout {
  position: absolute;
  inset: 0;
  min-width: 0;
  min-height: 0;

  // 左栏逻辑宽度为 48vw（中轴 24vw，关闭手柄与 39vw 控制区均以 24vw 对齐，左右边界在 4.5vw / 43.5vw）。
  --immersive-col-width: max(20rem, 48vw);
  // 控制区与封面列同轴居中、铺开至列内留白，字号与图标按 vw 缩放（见 .immersive-dock）。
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

// 右栏空着：封面铺满整窗，左右柔焦与右缘羽化退去，底部保留平滑压暗托住居中的控制区。
.immersive-layout.cover-only {
  --immersive-col-width: 100vw;
  --immersive-dock-width: clamp(22rem, 40vw, 46rem);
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
   位置和尺寸全在这里，DesktopControls 只管排版。
   横向按封面栏中轴居中对齐；居中用 left - width/2 而不是 translateX(-50%)：
   常驻 transform 会让本节点成为层叠上下文，内部的 plus-lighter 就混不到背景上了。
   锚点变量是瞬时切换的，所以 left / width 跟封面的 width 走同一条 0.42s。 */
.immersive-dock {
  position: absolute;
  left: var(--immersive-dock-left);
  bottom: var(--immersive-dock-bottom);
  width: var(--immersive-dock-width);
  --controls-gap: clamp(0.85rem, 1.8vh, 1.35rem);
  --controls-info-gap: 0.75rem;
  --controls-text-gap: 0.2rem;
  --controls-name: clamp(1.15rem, 1.55vw, 1.55rem);
  --controls-name-line: 1.25;
  --controls-artists: clamp(0.88rem, 1.1vw, 1.05rem);
  --controls-artists-opacity: 0.72;
  --controls-action: clamp(1.45rem, 1.8vw, 1.8rem);
  --controls-action-opacity: 0.85;
  --controls-column-gap: clamp(0.25rem, 1vw, 0.75rem);
  --controls-button: clamp(2.5rem, 3.3vw, 3.4rem);
  --controls-icon: clamp(1.65rem, 2.2vw, 2.25rem);
  --controls-icon-opacity: 0.92;
  --controls-mode-icon: clamp(1.3rem, 1.7vw, 1.75rem);
  --controls-mode-opacity: 0.65;
  --controls-play-icon: clamp(1.85rem, 2.4vw, 2.5rem);
  --controls-skip-icon: clamp(2.4rem, 3.1vw, 3.2rem);
  --progress-gap: 0.45rem;
  --progress-time-opacity: 0.65;
  --volume-icon-opacity: 0.65;
  --bouncing-slider-icon-size: 18px;
  transition:
    left var(--im-layout) var(--im-ease),
    width var(--im-layout) var(--im-ease);

  // opacity / transform 必须落在带 plus-lighter 的 .controls 自身，而不是外层包裹上：
  // 动外层的 opacity / transform 会在开合、评论让位动画期间把包裹变成独立层叠上下文，
  // 导致内部 plus-lighter 整段动画失效、落定才突然加亮。
  > .controls {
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
.immersive-dock.dimmed {
  pointer-events: none;

  > .controls {
    opacity: 0;
    transition: opacity var(--im-quick) var(--im-ease);
  }
}

/* ═══════════ 大播放器开合时的分层入场 ═══════════
   BigPlayer 常驻挂载，入场只能由 .opened 状态驱动，不能用挂载期动画。 */
.immersive-layout:not(.opened) {
  .immersive-lyrics {
    opacity: 0;
  }

  .immersive-dock > .controls {
    opacity: 0;
    transform: translate3d(0, 16px, 0);
  }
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
    --close-handle-y: calc(var(--app-safe-area-top, 0px) + 1.25rem);
    --immersive-dock-bottom: calc(var(--app-safe-area-bottom, 0px) + 0.75rem);
  }

  .immersive-dock {
    --controls-gap: 0.5rem;
    --controls-button: 2.2rem;
    --controls-play-icon: 1.65rem;
    --controls-skip-icon: 2.2rem;
  }

  .immersive-comment-stage {
    padding: calc(var(--app-safe-area-top, 0px) + 46px) 12px
      calc(var(--app-safe-area-bottom, 0px) + 20px) calc(var(--app-safe-area-left, 0px) + 16px);
  }
}
</style>
