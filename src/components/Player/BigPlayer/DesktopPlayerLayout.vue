<template>
  <div
    :class="[
      'all',
      { noLrc: !showLyrics, immersive: isImmersive, 'stage-switching': stageSwitching },
    ]"
  >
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
              :transition="stageTransition"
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
              :transition="stageTransition"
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
        <PlayerCloseHandle ref="closeHandleRef" />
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
import { stageExit, stagePose, stageTransition } from "../desktopSharedLayout";
import { useRecentChange } from "@/composables/useRecentChange";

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
const closeHandleRef = ref<InstanceType<typeof PlayerCloseHandle> | null>(null);
const lyricsReady = computed(() => props.hasLyrics && !music.getLoadingState);
const showLyrics = computed(() => lyricsReady.value && props.lyricsVisible);
// 沉浸模式接管整块桌面布局（全幅封面 + 右侧歌词 + 浮动控制卡），
// 因此不渲染 .left / .right 两栏，也不需要下面的关闭手柄测量。
const isImmersive = computed(() => setting.playerStyle === "immersive");
// 舞台切换：<Motion> 只给出起止姿态，由里面的封面、metadata、评论面板各自过渡（见样式）。
// Bound as constants, not template literals: motion-v restarts a <Motion>'s animation on every
// update, and a fresh object each render is an update (this layout re-renders with menuShow).
const stageRest = stagePose(1, 0);
const commentStageFrom = stagePose(0, -22, 8, 0.99);
const commentStageExit = stageExit(stagePose(0, -14, 5, 0.995));
const artworkStageFrom = stagePose(0, 22, 8, 0.99);
const artworkStageExit = stageExit(stagePose(0, 14, 5, 0.995));
// As long as the boxes' transitions take (`.stage-switching`).
const stageSwitching = useRecentChange(() => props.commentsOpen, 1000);

// 关闭手柄跟随封面/唱片舞台：取「舞台顶部上方 1.5rem」那一点作为手柄中心（复刻封面/唱片
// 视图里 bottom: calc(100% + 1.5rem) 的定位），写到手柄自己身上（写在 .left 上会让整列重算样式），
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
  const handle = closeHandleRef.value?.$el as HTMLElement | undefined;
  handle?.style.setProperty(
    "--close-handle-x",
    `${Math.round(offset.x + anchor.offsetWidth / 2)}px`,
  );
  handle?.style.setProperty("--close-handle-y", `${Math.max(16, Math.round(offset.y - 24))}px`);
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
// Only <Motion> reads it, off the stage itself.
@property --stage-hold {
  syntax: "<number>";
  inherits: false;
  initial-value: 0;
}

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
    // context：不挂 will-change。入场（index.vue）直接动里面的内容，舞台切换只改下面这些变量。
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

  // 舞台切换的淡入和位移由内容各自套用，入场也各自动。封面/唱片朝下、metadata 朝上收缩，
  // 合起来近似整列围绕两者之间缩放。
  .artwork-stage :deep(.cover-stage),
  .artwork-stage :deep(.record-stage),
  .artwork-stage :deep(.player-cover-container > .controls),
  .artwork-stage :deep(.record > .controls) {
    // The comment panel applies these per box (DesktopCommentPanel): on the panel they would
    // isolate its plus-lighter.
    opacity: var(--stage-opacity, 1);
    transform: translate(calc(var(--stage-x, 0) * 1px), calc(var(--stage-y, 0) * 1px))
      scale(var(--stage-scale, 1));
  }

  // The bezier stands in for an overdamped spring (stiffness 180, damping 42, mass 1.35): slower
  // than the mobile artwork's, since the desktop hand-off travels farther.
  &.stage-switching .artwork-stage :deep(.cover-stage),
  &.stage-switching .artwork-stage :deep(.record-stage),
  &.stage-switching .artwork-stage :deep(.player-cover-container > .controls),
  &.stage-switching .artwork-stage :deep(.record > .controls) {
    transition:
      opacity 0.62s var(--ease-out),
      transform 0.8s cubic-bezier(0.3, 0.7, 0.5, 1);
  }

  .artwork-stage :deep(.cover-stage),
  .artwork-stage :deep(.record-stage) {
    transform-origin: 50% 100%;
  }

  .artwork-stage :deep(.player-cover-container > .controls),
  .artwork-stage :deep(.record > .controls) {
    transform-origin: 50% 0;
  }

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
