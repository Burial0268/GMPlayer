<template>
  <div :class="['all', { noLrc: !showLyrics, immersive: isImmersive }]">
    <div class="tip" ref="tipRef" v-show="lrcMouseStatus">
      <n-text>{{ $t("other.lrcClicks") }}</n-text>
    </div>

    <ImmersivePlayerLayout
      v-if="isImmersive"
      :menuShow="menuShow"
      :showLyrics="showLyrics"
      :showLyricSetting="showLyricSetting"
      :commentsOpen="commentsOpen"
      :handleProgressSeek="handleProgressSeek"
      @lrcMouseEnter="$emit('lrcMouseEnter')"
      @lrcAllLeave="$emit('lrcAllLeave')"
      @lrcTextClick="$emit('lrcTextClick', $event)"
      @openComments="$emit('openComments')"
      @closeComments="$emit('closeComments')"
      @openSettings="$emit('openSettings')"
    />

    <template v-else>
      <div ref="leftContentRef" class="left">
        <LayoutGroup id="desktop-player-content">
          <AnimatePresence :initial="false">
            <Motion
              v-if="commentsOpen"
              key="comments"
              class="left-stage comment-stage"
              :layout="true"
              :initial="commentStageFrom"
              :animate="stageRest"
              :exit="commentStageExit"
              :transition="commentStageTransition"
            >
              <DesktopCommentPanel @close="$emit('closeComments')" />
            </Motion>
            <Motion
              v-else
              key="artwork"
              class="left-stage artwork-stage"
              :layout="true"
              :initial="artworkStageFrom"
              :animate="stageRest"
              :exit="artworkStageExit"
              :transition="artworkStageTransition"
            >
              <PlayerCover
                v-if="setting.playerStyle === 'cover'"
                @openComments="$emit('openComments')"
              />
              <PlayerRecord
                v-else-if="setting.playerStyle === 'record'"
                @openComments="$emit('openComments')"
              />
            </Motion>
          </AnimatePresence>
        </LayoutGroup>
        <PlayerCloseHandle />
      </div>

      <div
        ref="rightContentRef"
        :class="['right', { 'lyrics-hidden': !showLyrics }]"
        :aria-hidden="!showLyrics"
      >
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
    </template>

    <DesktopQueuePanel :show="queueOpen" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { musicStore, settingStore } from "@/store";
import { AnimatePresence, LayoutGroup, Motion } from "motion-v";
import PlayerCover from "../PlayerCover.vue";
import PlayerRecord from "../PlayerRecord.vue";
import DesktopLyricsPanel from "./DesktopLyricsPanel.vue";
import DesktopQueuePanel from "./DesktopQueuePanel.vue";
import DesktopCommentPanel from "./DesktopCommentPanel.vue";
import ImmersivePlayerLayout from "./ImmersivePlayerLayout.vue";
import PlayerCloseHandle from "../PlayerCloseHandle.vue";

const props = defineProps<{
  lrcMouseStatus: boolean;
  menuShow: boolean;
  hasLyrics: boolean;
  lyricsVisible: boolean;
  showLyricSetting: boolean;
  queueOpen: boolean;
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
const setting = settingStore();

const tipRef = ref<HTMLElement | null>(null);
const leftContentRef = ref<HTMLElement | null>(null);
const rightContentRef = ref<HTMLElement | null>(null);
const lyricsReady = computed(() => props.hasLyrics && !music.getLoadingState);
const showLyrics = computed(() => lyricsReady.value && props.lyricsVisible);
// 沉浸模式接管整块桌面布局（全幅封面 + 右侧歌词 + 浮动控制卡），
// 因此不渲染 .left / .right 两栏，也不需要下面的关闭手柄测量。
const isImmersive = computed(() => setting.playerStyle === "immersive");
// This is deliberately slower and more damped than the mobile artwork spring.
// The desktop hand-off travels farther, so the lower stiffness and heavier mass
// keep it from snapping into place while still preserving a spring settle.
const stageSpring = {
  type: "spring",
  stiffness: 180,
  damping: 42,
  mass: 1.35,
  restDelta: 0.001,
  restSpeed: 0.01,
} as const;
const stageOpacity = {
  type: "tween",
  duration: 0.62,
  ease: [0.16, 1, 0.3, 1],
} as const;
// 舞台本身只动 CSS 变量，由里面的封面、metadata、评论面板各自套用（见样式）。舞台若自己带
// transform/opacity 就是 stacking context，里面的 plus-lighter 只能混进空组：切换时偏暗、
// 落定才突然加亮。metadata 和评论面板自身带混合，自己动不隔断混合。
// 也不能用 x/y/scale：motion-v 静止时把它们写成恒等的 translateX(0px)…，同样隔断。
const stageVars = (opacity: number, x: number, y: number, scale: number) => ({
  "--stage-opacity": opacity,
  "--stage-x": x,
  "--stage-y": y,
  "--stage-scale": scale,
});
// Bound as constants, not template literals: motion-v restarts a <Motion>'s animation on every
// update, and a fresh object each render is an update (this layout re-renders with menuShow).
const stageRest = stageVars(1, 0, 0, 1);
const commentStageFrom = stageVars(0, -22, 8, 0.99);
const commentStageExit = stageVars(0, -14, 5, 0.995);
const artworkStageFrom = stageVars(0, 22, 8, 0.99);
const artworkStageExit = stageVars(0, 14, 5, 0.995);
const commentStageTransition = {
  ...stageSpring,
  default: stageSpring,
  layout: stageSpring,
  "--stage-opacity": { ...stageOpacity, delay: 0.1 },
} as const;
const artworkStageTransition = {
  ...stageSpring,
  default: stageSpring,
  layout: stageSpring,
  "--stage-opacity": { ...stageOpacity, delay: 0.04 },
} as const;

// 关闭手柄跟随封面/唱片舞台：取「舞台顶部上方 1.5rem」那一点作为手柄中心（复刻封面/唱片
// 视图里 bottom: calc(100% + 1.5rem) 的定位），写入 --close-handle-x / --close-handle-y，
// 从而切到评论面板手柄纹丝不动、全屏也精确对齐。
// 用 offset* 量布局位置而不是 getBoundingClientRect：入场和舞台切换都在舞台上挂 transform，
// 动画途中量到的是缩放/位移后的盒子，而之后不会再有尺寸变化来纠正它。
const offsetWithin = (el: HTMLElement, ancestor: HTMLElement) => {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node && node !== ancestor) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return node === ancestor ? { x, y } : null;
};

let observedAnchor: HTMLElement | null = null;

const applyCloseHandlePosition = () => {
  const left = leftContentRef.value;
  if (!left) return;
  // 评论视图没有舞台时，用评论面板自身几何（同样顶部上方 1.5rem、水平居中）。
  const anchor =
    left.querySelector<HTMLElement>(".cover-stage, .record-stage") ??
    left.querySelector<HTMLElement>(".desktop-comment-panel");
  observeAnchor(anchor);
  if (!anchor?.offsetWidth || !anchor.offsetHeight) return;
  const offset = offsetWithin(anchor, left);
  if (!offset) return;
  left.style.setProperty("--close-handle-x", `${Math.round(offset.x + anchor.offsetWidth / 2)}px`);
  left.style.setProperty("--close-handle-y", `${Math.max(16, Math.round(offset.y - 24))}px`);
};

let measureFrame: number | null = null;
const scheduleMeasure = () => {
  if (measureFrame !== null) cancelAnimationFrame(measureFrame);
  measureFrame = requestAnimationFrame(() => {
    measureFrame = null;
    applyCloseHandlePosition();
  });
};

let resizeObserver: ResizeObserver | null = null;

// 舞台的位置不止随 .left 变：歌名换行、控件区变高会把居中的舞台上下推，而 .left 尺寸不变。
// 所以连舞台和它的容器一起观察；舞台随切歌、切样式、开关评论重建时换目标。
const observeAnchor = (anchor: HTMLElement | null) => {
  if (!resizeObserver || anchor === observedAnchor) return;
  if (observedAnchor) {
    resizeObserver.unobserve(observedAnchor);
    if (observedAnchor.parentElement) resizeObserver.unobserve(observedAnchor.parentElement);
  }
  observedAnchor = anchor;
  if (anchor) {
    resizeObserver.observe(anchor);
    if (anchor.parentElement) resizeObserver.observe(anchor.parentElement);
  }
};

// .left 在切换播放器样式时会整块卸载重建，观察器必须跟着换目标，
// 否则从沉浸模式切回封面/唱片后手柄会冻在旧坐标。
const attachLeftObserver = () => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  observedAnchor = null;
  const left = leftContentRef.value;
  if (!left || typeof ResizeObserver === "undefined") return;
  resizeObserver = new ResizeObserver((entries) => {
    // 评论打开期间手柄停在封面原位（离场的舞台被移除也会触发），只有 .left 真变了才改按面板量。
    if (props.commentsOpen && !entries.some((entry) => entry.target === left)) return;
    scheduleMeasure();
  });
  resizeObserver.observe(left);
};

onMounted(() => {
  attachLeftObserver();
  scheduleMeasure();
});

onBeforeUnmount(() => {
  if (measureFrame !== null) cancelAnimationFrame(measureFrame);
  resizeObserver?.disconnect();
  resizeObserver = null;
  observedAnchor = null;
});

watch(
  () => props.commentsOpen,
  (open) => {
    if (!open) nextTick(scheduleMeasure);
  },
);
watch(
  () => setting.playerStyle,
  () =>
    nextTick(() => {
      attachLeftObserver();
      scheduleMeasure();
    }),
);
watch(
  () => music.getPlaySongData,
  () => nextTick(scheduleMeasure),
);

defineExpose({ tipRef, leftContentRef, rightContentRef });
</script>

<style lang="scss" scoped>
.all {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: row;
  align-items: center;
  position: relative;
  // Balanced horizontal insets for the 40% `.left` column and the exact inner width budget
  // exposed to PlayerCover / PlayerRecord so `--cover-size` never exceeds `.artwork-stage`
  // on 4:3 or narrow desktop viewports.
  --artwork-pad-left: clamp(1.75rem, 5vw, 4.5rem);
  --artwork-pad-right: clamp(1.25rem, 3vw, 3rem);
  --cover-col-budget: calc(40vw - var(--artwork-pad-left) - var(--artwork-pad-right));

  // 沉浸模式内部全部绝对定位，两栏 flex 规则不参与布局
  &.immersive {
    display: block;
  }

  &.noLrc {
    justify-content: flex-start;
    --artwork-pad-left: clamp(1.5rem, 4vw, 4rem);
    --artwork-pad-right: clamp(1.5rem, 4vw, 4rem);
    --cover-col-budget: min(50vw, calc(100vw - var(--artwork-pad-left) - var(--artwork-pad-right)));

    .left {
      flex-basis: 100%;
      width: 100%;
    }

    .artwork-stage {
      padding-left: var(--artwork-pad-left);
      padding-right: var(--artwork-pad-right);
    }

    .comment-stage {
      padding-right: clamp(24px, 3vw, 48px);
    }
  }

  .tip {
    position: absolute;
    top: 24px;
    left: calc(50% - 150px);
    width: 300px;
    height: 40px;
    border-radius: var(--radius-pill);
    background-color: #ffffff20;
    -webkit-backdrop-filter: blur(20px);
    backdrop-filter: blur(20px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 4;
    will-change: transform, opacity;

    span {
      color: #ffffffc7;
    }
  }

  .left {
    flex: 0 0 40%;
    width: 40%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    position: relative;
    box-sizing: border-box;
    transition:
      flex-basis 0.34s cubic-bezier(0.25, 1, 0.5, 1),
      width 0.34s cubic-bezier(0.25, 1, 0.5, 1);
    // .left 和舞台都在 metadata、评论面板 plus-lighter 到背景画布的路上，不能成为 stacking
    // context：不挂 will-change，入场（index.vue 的 GSAP）和舞台切换都只改下面这些变量。
  }

  .left-stage {
    position: absolute;
    inset: 0;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
  }

  // 入场与舞台切换的淡入和位移由内容各自套用。封面/唱片朝下、metadata 朝上收缩，
  // 合起来近似整列围绕两者之间缩放。
  .artwork-stage :deep(.cover-stage),
  .artwork-stage :deep(.record-stage),
  .artwork-stage :deep(.player-cover-container > .controls),
  .artwork-stage :deep(.record > .controls) {
    // The comment panel applies these per box (DesktopCommentPanel): on the panel they would
    // isolate its plus-lighter.
    opacity: calc(var(--left-enter-opacity, 1) * var(--stage-opacity, 1));
    transform: translate(calc(var(--stage-x, 0) * 1px), calc(var(--stage-y, 0) * 1px))
      scale(calc(var(--left-enter-scale, 1) * var(--stage-scale, 1)));
  }

  .artwork-stage :deep(.cover-stage),
  .artwork-stage :deep(.record-stage) {
    transform-origin: 50% 100%;
  }

  .artwork-stage :deep(.player-cover-container > .controls),
  .artwork-stage :deep(.record > .controls) {
    transform-origin: 50% 0;
  }

  // `--left-enter-opacity` is read directly by ControlThumb's leaf layers rather than
  // `.player-close-handle`, so opening never turns the wrapper into an isolated stacking context.

  .artwork-stage {
    align-items: center;
    justify-content: center;
    padding-top: var(--app-shell-edge-top);
    padding-left: var(--artwork-pad-left);
    padding-right: var(--artwork-pad-right);
    padding-bottom: var(--app-shell-edge-bottom);
  }

  .comment-stage {
    align-items: stretch;
    justify-content: stretch;
    padding: clamp(82px, 10vh, 112px) clamp(8px, 1vw, 18px) clamp(84px, 11vh, 112px)
      clamp(24px, 3vw, 48px);
  }

  .right {
    position: absolute;
    inset: 0 0 0 auto;
    width: 60%;
    min-width: 0;
    height: 100%;
    // No z-index: the queue panel after it must paint above it without one of its own.
    box-sizing: border-box;
    mix-blend-mode: plus-lighter;
    // Read by the lyric offset column to stand on the right rail.
    --lyrics-inset-right: calc(1rem + var(--app-shell-edge-right));
    padding-right: var(--lyrics-inset-right);
    opacity: 1;
    overflow: hidden;
    visibility: visible;
    transform: translate3d(0, 0, 0);
    transition:
      transform 0.34s var(--ease-out),
      opacity 0.18s var(--ease-out) 0.16s,
      visibility 0s linear;
    will-change: transform, opacity;

    &.lyrics-hidden {
      opacity: 0;
      visibility: hidden;
      transform: translate3d(24px, 0, 0);
      pointer-events: none;
      transition:
        opacity 0.22s var(--ease-out),
        transform 0.28s var(--ease-out),
        visibility 0s linear 0.28s;
    }
  }
}
</style>
