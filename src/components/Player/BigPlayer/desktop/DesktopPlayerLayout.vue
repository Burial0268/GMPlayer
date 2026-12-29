<template>
  <div
    :class="[
      'all',
      { 'cover-only': !split, immersive: isImmersive, 'stage-switching': stageSwitching },
    ]"
  >
    <Transition name="tip">
      <div v-if="tipVisible" class="tip">
        <n-text>{{ $t("other.lrcClicks") }}</n-text>
      </div>
    </Transition>

    <!-- 沉浸模式接管整块桌面布局（全幅封面 + 右侧歌词 + 浮动控制卡），因此没有 .left / .right。 -->
    <ImmersivePlayerLayout
      v-if="isImmersive"
      :showLyrics="showLyrics"
      :split="split"
      :commentsOpen="commentsOpen"
      @tip="tipVisible = $event"
      @openComments="$emit('openComments')"
      @closeComments="$emit('closeComments')"
      @openSettings="$emit('openSettings')"
    />

    <template v-else>
      <div ref="leftRef" class="left">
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
              <component
                :is="setting.playerStyle === 'record' ? PlayerRecord : PlayerCover"
                @openComments="$emit('openComments')"
              />
            </Motion>
          </AnimatePresence>
        </LayoutGroup>
        <PlayerCloseHandle ref="closeHandleRef" />
      </div>

      <div
        ref="rightRef"
        :class="['right', { 'lyrics-hidden': !showLyrics }]"
        :aria-hidden="!showLyrics"
      >
        <DesktopLyricsPanel @tip="tipVisible = $event" @openSettings="$emit('openSettings')" />
      </div>
    </template>

    <DesktopQueuePanel :show="queueOpen" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { AnimatePresence, LayoutGroup, Motion } from "motion-v";
import { useRecentChange } from "@/composables/useRecentChange";
import { musicStore, settingStore } from "@/store";
import PlayerCloseHandle from "./PlayerCloseHandle.vue";
import DesktopCommentPanel from "./DesktopCommentPanel.vue";
import DesktopLyricsPanel from "./DesktopLyricsPanel.vue";
import DesktopQueuePanel from "./DesktopQueuePanel.vue";
import ImmersivePlayerLayout from "./ImmersivePlayerLayout.vue";
import PlayerCover from "./PlayerCover.vue";
import PlayerRecord from "./PlayerRecord.vue";
import { stageExit, stagePose, stageTransition } from "./sharedStage";
import { useCloseHandlePosition } from "./useCloseHandlePosition";

const props = defineProps<{
  hasLyrics: boolean;
  lyricsVisible: boolean;
  queueOpen: boolean;
  commentsOpen: boolean;
}>();

defineEmits<{
  openComments: [];
  closeComments: [];
  openSettings: [];
}>();

const music = musicStore();
const setting = settingStore();

const leftRef = ref<HTMLElement | null>(null);
const rightRef = ref<HTMLElement | null>(null);
const closeHandleRef = ref<InstanceType<typeof PlayerCloseHandle> | null>(null);
const tipVisible = ref(false);
const showLyrics = computed(
  () => props.hasLyrics && !music.getLoadingState && props.lyricsVisible && !props.queueOpen,
);
/** The right column holds the lyrics or the queue; without either the cover has the whole width. */
const split = computed(() => showLyrics.value || props.queueOpen);
const isImmersive = computed(() => setting.playerStyle === "immersive");

// 舞台切换：<Motion> 只给出起止姿态，由里面的封面、metadata、评论面板各自过渡（见样式）。
// Bound as constants, not template literals: motion-v restarts a <Motion>'s animation on every
// update, and a fresh object each render is an update.
const stageRest = stagePose(1, 0);
const commentStageFrom = stagePose(0, -22, 8, 0.99);
const commentStageExit = stageExit(stagePose(0, -14, 5, 0.995));
const artworkStageFrom = stagePose(0, 22, 8, 0.99);
const artworkStageExit = stageExit(stagePose(0, 14, 5, 0.995));
// As long as the boxes' transitions take (`.stage-switching`): the stages change places, or the right
// column opens or closes and the artwork changes size.
const stageSwitching = useRecentChange(() => [props.commentsOpen, split.value], 1000);

useCloseHandlePosition(
  leftRef,
  () => closeHandleRef.value?.$el,
  () => props.commentsOpen,
);

defineExpose({ columns: () => ({ left: leftRef.value, right: rightRef.value }) });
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
  // Where the lyrics' text starts, for the queue in the same column (DesktopQueuePanel): the column,
  // and AMLL's 1em around a line.
  --side-text-left: calc(40% + max(5vh, 2.5vw));

  // 沉浸模式内部全部绝对定位，两栏 flex 规则不参与布局
  &.immersive {
    display: block;
    // The column of `.immersive-lyrics`, with its padding.
    --side-text-left: calc(48vw + clamp(0.75rem, 1.5vw, 2rem) + max(5vh, 2.5vw));
  }

  &.cover-only {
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

    span {
      color: #ffffffc7;
    }

    &.tip-enter-active {
      transition:
        opacity var(--duration-300) cubic-bezier(0.33, 1, 0.67, 1),
        transform var(--duration-300) cubic-bezier(0.33, 1, 0.67, 1);
    }

    &.tip-leave-active {
      transition:
        opacity var(--duration-300) cubic-bezier(0.32, 0, 0.67, 0),
        transform var(--duration-300) cubic-bezier(0.32, 0, 0.67, 0);
    }

    &.tip-enter-from,
    &.tip-leave-to {
      opacity: 0;
      transform: translateY(-20px);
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
    --column-ease: 0.34s cubic-bezier(0.25, 1, 0.5, 1);
    transition:
      flex-basis var(--column-ease),
      width var(--column-ease);
    // .left 和舞台都在 metadata、评论面板 plus-lighter 到背景画布的路上，不能成为 stacking
    // context：不挂 will-change。入场（usePlayerEnter）直接动里面的内容，舞台切换只改下面这些变量。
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
  // The width is the right column's doing and goes with `.left`. Only here, not at all times: a
  // window being resized would leave the cover behind.
  &.stage-switching .artwork-stage :deep(.cover-stage),
  &.stage-switching .artwork-stage :deep(.record-stage),
  &.stage-switching .artwork-stage :deep(.player-cover-container > .controls),
  &.stage-switching .artwork-stage :deep(.record > .controls) {
    transition:
      opacity 0.62s var(--ease-out),
      transform 0.8s cubic-bezier(0.3, 0.7, 0.5, 1),
      width var(--column-ease);
  }

  &.stage-switching .artwork-stage,
  &.stage-switching .artwork-stage :deep(.record) {
    transition: padding var(--column-ease);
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
    // No z-index: the queue after it, in the same place, must paint above it without one of its own.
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
