<template>
  <div
    v-if="mounted"
    :class="['playlist-sheet-layer', { dark: isDark, closing: !music.showPlayList, suspended }]"
    :inert="!navigation.overlays.value.some((layer) => layer.presentation === 'queue-floating')"
  >
    <div ref="scrimRef" class="playlist-sheet-scrim" @click="requestClose"></div>
    <div
      ref="panelRef"
      class="playlist-sheet"
      role="dialog"
      aria-modal="true"
      :aria-label="$t('general.name.playlists')"
      v-bind="motion.listeners"
    >
      <button
        class="sheet-grip"
        type="button"
        :aria-label="$t('player.queue.collapse')"
        @click="motion.onGripClick"
      >
        <span class="sheet-grip-bar" />
      </button>
      <QueuePanel ref="queuePanelRef" class="sheet-queue" />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 移动端播放队列的底部抽屉。
 *
 * 只在移动外壳（≤768px，见 `utils/ui/playlistLayout`）里由 PlayListDrawer 挂载，
 * 769–1040px 仍是右侧 n-drawer。刻意没有复用 n-drawer：遮罩浓度要跟着拖拽进度走，
 * 而 naive 的 mask 只有开 / 关两态；面板的 transform 也由它的过渡类接管，跟手拖拽
 * 必然和过渡类抢同一个属性 —— 内联 transform 赢，于是退场动画反而失效。
 *
 * 也**没有** teleport 到 body，尽管旁边那个抽屉是。QueuePanel 通篇在读 `--n-text-color`
 * （文字色，以及 color-mix 出来的行底色），而这个变量是 naive 组件写在自己根节点上的
 * 内联变量：右侧抽屉靠 `.n-drawer-content` 提供，内联队列列靠 `.n-layout-content`。
 * 挂到 body 下就谁也继承不到，`color-mix()` 里的无效 var 会让整条声明失效 —— 行底色
 * 直接没了，而不是退成别的颜色。留在原地（DOM 上就是 `.n-layout` 的子节点，和
 * BigPlayer、迷你条同一层）变量自然继承，主题切换也跟着走。
 *
 * 层导航决定显隐，`music.showPlayList` 只是兼容投影；手势完成后请求退出队列层，
 * watch 负责视觉收尾。Escape 与系统返回统一由 useBackControls 处理。
 */
import { musicStore, settingStore } from "@/store";
import QueuePanel from "@/components/QueuePanel/index.vue";
import { useLayerNavigation } from "@/utils/navigation";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { useSheetMotion } from "@/composables/useSheetMotion";
import { useBackPreview } from "@/composables/useBackPreview";

const music = musicStore();
const navigation = useLayerNavigation();
const suspended = ref(false);
const hasFloatingQueue = () =>
  navigation.state.value.layers.some((layer) => layer.presentation === "queue-floating");
const setting = settingStore();

const scrimRef = ref<HTMLElement | null>(null);
const panelRef = ref<HTMLElement | null>(null);
const queuePanelRef = ref<{ scrollToCurrent: () => void } | null>(null);
const mounted = ref(false);
const isDark = computed(() => setting.getSiteTheme === "dark");

const requestClose = () => {
  // store 已经是 false 说明收起动画正在跑，直接续上，不然这一下点击就没有状态可翻。
  if (music.showPlayList) navigation.closeQueue();
  else closeSheet();
};

const motion = useSheetMotion({
  panel: () => panelRef.value,
  scrim: () => scrimRef.value,
  scroller: ".v-vl, .queue-scroll",
  dismiss: requestClose,
});

const locate = () => queuePanelRef.value?.scrollToCurrent();
const openSheet = async () => {
  if (suspended.value) {
    suspended.value = false;
    motion.rest(true);
    return;
  }
  const fresh = !mounted.value;
  mounted.value = true;
  await nextTick();
  if (!music.showPlayList) return;
  locate();
  // 面板是每次展开重新挂载的，第一帧虚拟列表往往还没量到视口高度，scrollTo 会被夹到 0。
  // 展开落定后再补一次；命中同一位置时没有副作用（scrollTo 不带 behavior，不会有可见跳动）。
  void motion.open(fresh, locate);
};

const closeSheet = () => {
  if (!mounted.value) return;
  if (hasFloatingQueue()) {
    suspended.value = true;
    motion.rest(true);
  } else {
    motion.close(() => (mounted.value = false));
  }
};

useBackPreview(() => {
  if (!music.showPlayList || navigation.current.value?.presentation !== "queue-floating") return;
  return motion.preview(() => music.showPlayList);
});

useMotionInterruption(() => {
  if (!mounted.value) return;
  suspended.value = !music.showPlayList && hasFloatingQueue();
  mounted.value = music.showPlayList || suspended.value;
  motion.rest(mounted.value);
});

const removeBeforeNavigation = navigation.onBeforeNavigation(motion.drag.cancel);
const removeCancelledNavigation = navigation.onNavigationCancelled(() => {
  if (music.showPlayList) void openSheet();
});

watch(
  () => music.showPlayList,
  (show) => void (show ? openSheet() : closeSheet()),
);

onMounted(() => {
  // 从平板宽度缩到手机宽度时抽屉可能已经是打开状态，这一挂载就要接手。
  if (music.showPlayList) void openSheet();
});

onBeforeUnmount(() => {
  removeBeforeNavigation();
  removeCancelledNavigation();
});
</script>

<style lang="scss" scoped>
@use "@/style/material";

.playlist-sheet-layer {
  &.suspended {
    visibility: hidden;
    pointer-events: none;
  }
  position: fixed;
  inset: 0;
  // 与搜索浮层同层；详情交接时由导航宿主临时抬高内容层。
  z-index: var(--z-overlay);

  // 收起动画期间吞掉输入：此时 store 已经是 false，若还能抓住退场中的面板，
  // 「再关一次」就没有状态可翻，面板会停在半空。
  &.closing {
    pointer-events: none;
  }
}

.playlist-sheet-scrim {
  position: absolute;
  inset: 0;
  background-color: rgb(0 0 0 / 42%);
  will-change: opacity;

  .dark & {
    background-color: rgb(0 0 0 / 56%);
  }
}

.playlist-sheet {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  // 顶部必须留一条变暗的页面，抽屉才读得出「盖在内容上」而不是「换了一页」。
  // clamp 下限是矮屏兜底（横屏 / 分屏），上限保证那条缝不会被吃掉。
  height: clamp(280px, 76vh, calc(100vh - 84px));
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--radius-sheet) var(--radius-sheet) 0 0;
  --sheet-card-radius: var(--radius-sheet-card);
  // 面板贴着屏幕底边（否则玻璃下方会露出一条外壳色），home indicator 的余量由
  // 列表自己的内边距让出。
  --queue-pad-bottom: calc(12px + var(--app-safe-area-bottom, 0px));
  // 玻璃在这一层，所以 QueuePanel 的实色外壳底要让开，不然模糊是白做的。
  --queue-surface-bg: transparent;
  // The app's glass (style/material), with GlassSheet's elevation.
  @include material.glass(0 -18px 46px var(--sheet-shadow-color));
  --sheet-shadow-color: rgb(0 0 0 / 14%);
  will-change: transform;

  .dark & {
    --sheet-shadow-color: rgb(0 0 0 / 34%);
  }
}

// 抓手既是「可以下拉」的视觉提示，也是关闭手势唯一不看列表滚动位置的抓取区，
// 因此整条 26px 都可拖、可点，而不只是那 36px 的横杠。
.sheet-grip {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  // 落在抓手上的手势一律交给我们，不去找可滚动祖先，preventDefault 才始终有效。
  touch-action: none;

  &:focus-visible {
    outline: none;
    border-radius: var(--radius-pill);
    box-shadow: var(--focus-ring);
  }

  &:active .sheet-grip-bar {
    background-color: color-mix(in srgb, var(--n-text-color) 42%, transparent);
  }
}

.sheet-grip-bar {
  width: 36px;
  height: 4px;
  border-radius: var(--radius-pill);
  background-color: color-mix(in srgb, var(--n-text-color) 24%, transparent);
  transition: background-color var(--duration-150) var(--ease-out);
}

.sheet-queue {
  flex: 1;
  min-height: 0;
}
</style>
