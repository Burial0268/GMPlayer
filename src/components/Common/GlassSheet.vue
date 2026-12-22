<template>
  <Teleport to="body">
    <div
      v-if="mounted"
      ref="sheetRootRef"
      :class="['action-sheet', 'glass-sheet', layout, { closing: !show }]"
      :style="{ zIndex, '--sheet-width': width ? `${width}px` : undefined }"
    >
      <Motion class="glass-sheet-scrim" :style="scrimStyle" @click="dismiss" />
      <Motion
        ref="panelRef"
        class="glass-sheet-panel"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        :aria-label="label ?? title"
        :style="panelStyle"
        @touchstart.passive="onTouchStart"
        @touchmove="onTouchMove"
        @touchend.passive="onTouchEnd"
        @touchcancel.passive="onTouchCancel"
      >
        <button
          v-if="layout === 'bottom'"
          class="sheet-grip"
          type="button"
          :aria-label="$t('general.dialog.cancel')"
          @click="drag.handleGripClick"
        >
          <span class="sheet-grip-bar" />
        </button>
        <slot name="header">
          <div v-if="title" class="sheet-song">
            <div class="sheet-song-text">
              <div class="sheet-song-name">{{ title }}</div>
            </div>
          </div>
        </slot>
        <n-scrollbar class="sheet-scroll" content-class="sheet-scroll-content">
          <slot />
        </n-scrollbar>
        <div v-if="$slots.footer" class="sheet-footer">
          <slot name="footer" />
        </div>
      </Motion>
    </div>
  </Teleport>
</template>

<script lang="ts">
// Module scope, shared by every GlassSheet: the open sheets, oldest first.
const openSheets: symbol[] = [];
// Maps a mounted sheet root to its live open flag and saved focus target so a second sheet
// opening in the same tick can inherit the focus origin of a sheet that is already closing.
const sheetFocusOwners = new WeakMap<
  HTMLElement,
  { isOpen: () => boolean; isTop: () => boolean; previousFocus: () => HTMLElement | null }
>();
</script>

<script setup lang="ts">
/**
 * 玻璃面板：移动外壳（≤768px）下是可下拉关闭的底部抽屉，桌面外壳下是居中的同材质面板。
 *
 * 外观与手势和 PlayListSheet 同一套（玻璃、抓手、跟手下拉、遮罩随进度）。添加到歌单、
 * 大播放器的「更多」、歌曲列表的操作菜单共用它，行样式（`.sheet-group` / `.sheet-row` /
 * `.sheet-song`）也在这里，消费方只写自己特有的部分。
 *
 * teleport 到 body：调用方可能在带 transform 的页面层里，fixed 会相对它定位。颜色因此
 * 只读 :root 令牌（--text-primary 等），继承不到 naive 写在组件根上的 --n-text-color。
 * 根节点带 `action-sheet`：useLayerPresentation 据此把系统返回转成 Escape 交给这里。
 * PlayListSheet 不用它：那个抽屉的显隐属于层导航，挂载位置也是刻意的（见其注释）。
 */
import { Z_OVERLAY } from "@/utils/ui/layers";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { animate, Motion, useMotionValue, useTransform } from "motion-v";
import { layerMotion } from "@/utils/navigation/motion";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { hasVisibleFollowerPopup } from "@/utils/ui/followerPopup";
import { mayTakeFocus } from "@/utils/ui/pointerFocus";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";
import { PLAYLIST_SHEET_MEDIA_QUERY } from "@/utils/ui/playlistLayout";
import { useSheetDrag } from "@/composables/useSheetDrag";
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";

const show = defineModel<boolean>("show", { required: true });
const props = withDefaults(
  defineProps<{
    label?: string;
    /** Header text when no `header` slot is given; also the default `label`. */
    title?: string;
    /** Centred panel width in px (default 440). */
    width?: number;
    /** Scrim, Escape and drag do not close it (e.g. an upload in progress). */
    persistent?: boolean;
    zIndex?: number;
  }>(),
  {
    label: undefined,
    title: undefined,
    width: undefined,
    persistent: false,
    // 与 PlayListSheet / 队列抽屉同层，盖过大播放器（2000）。
    zIndex: Z_OVERLAY,
  },
);

const sheetMedia =
  typeof window !== "undefined" ? window.matchMedia(PLAYLIST_SHEET_MEDIA_QUERY) : null;
const isBottom = ref(sheetMedia?.matches ?? true);
const syncLayout = () => (isBottom.value = sheetMedia?.matches ?? true);
onMounted(() => sheetMedia?.addEventListener("change", syncLayout));
const layout = computed(() => (isBottom.value ? "bottom" : "center"));

// ── 开合：progress 0 = 收起、1 = 展开；收起动画跑完才卸载 ──
const mounted = ref(false);
const panelRef = ref<{ $el: HTMLElement } | null>(null);
const progress = useMotionValue(0);
const panelHeight = useMotionValue(0);
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const travel = () => panelHeight.get() || window.innerHeight || 1;
const sheetY = useTransform(() => (1 - clamp01(progress.get())) * travel());
const centerScale = useTransform(() => 0.96 + 0.04 * clamp01(progress.get()));
const opacity = useTransform(() => clamp01(progress.get()));
const scrimStyle = { opacity };
const panelStyle = computed(() =>
  isBottom.value ? { y: sheetY } : { scale: centerScale, opacity },
);
let settle: ReturnType<typeof animate> | null = null;

const stopSettle = () => {
  settle?.stop();
  settle = null;
};
const settleTo = (target: 0 | 1) => {
  stopSettle();
  if (prefersReducedMotion()) {
    progress.set(target);
    if (!target) mounted.value = false;
    return;
  }
  const animation = animate(progress, target, {
    ...layerMotion.settle,
    onComplete: () => {
      if (settle !== animation) return;
      settle = null;
      if (!target) mounted.value = false;
    },
  });
  settle = animation;
};

const drag = useSheetDrag({
  progress,
  travel,
  stop: stopSettle,
  settleOpen: () => settleTo(1),
  dismiss: () => (props.persistent ? settleTo(1) : (show.value = false)),
  scrollers: ".sheet-scroll",
  grip: ".sheet-grip",
});
const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

const refreshPanelHeight = () => {
  const height = panelRef.value?.$el?.clientHeight;
  if (height) panelHeight.set(height);
};

// 居中面板没有下拉手势。
const onTouchStart = (e: TouchEvent) => {
  if (!isBottom.value) return;
  refreshPanelHeight();
  drag.handleTouchStart(e);
};
const onTouchMove = (e: TouchEvent) => isBottom.value && drag.handleTouchMove(e);
const onTouchEnd = (e: TouchEvent) => isBottom.value && drag.handleTouchEnd(e);
const onTouchCancel = (e: TouchEvent) => isBottom.value && drag.handleTouchCancel(e);

const dismiss = () => {
  if (!props.persistent) show.value = false;
};

// Sheets stack (a confirmation over "manage sources", "new playlist" over "add to playlist"),
// and keydown listeners run in the order they were added: only the topmost may take Escape,
// or the first sheet opened closes underneath the one the user is looking at.
const self = Symbol("glass-sheet");
useBackPreview(() => {
  if (!show.value || props.persistent || openSheets[openSheets.length - 1] !== self) return;
  stopSettle();
  refreshPanelHeight();
  return {
    move: (value) => show.value && progress.set(1 - value * BACK_PREVIEW_DEPTH),
    cancel: () => show.value && settleTo(1),
  };
}, "sheet");
const sheetRootRef = ref<HTMLElement | null>(null);
let previousFocus: HTMLElement | null = null;

const resolvePreviousFocus = (): HTMLElement | null => {
  let candidate = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const visited = new Set<HTMLElement>();
  while (candidate) {
    const ownerRoot = candidate.closest<HTMLElement>(".glass-sheet");
    if (!ownerRoot || visited.has(ownerRoot)) break;
    visited.add(ownerRoot);
    const owner = sheetFocusOwners.get(ownerRoot);
    if (!owner || owner.isOpen()) break;
    candidate = owner.previousFocus();
  }
  return candidate;
};

const restoreFocus = () => {
  const target = previousFocus;
  previousFocus = null;
  // With sheets still open, return focus only into the top one ("new playlist" back to its
  // button in "add to playlist"). A target behind it (an ActionMenu that handed over to a
  // ConfirmSheet) is left alone: the top sheet owns focus.
  if (openSheets.length > 0) {
    const root = target?.closest<HTMLElement>(".glass-sheet");
    if (!root || !sheetFocusOwners.get(root)?.isTop()) return;
  }
  if (target && target.isConnected && !target.closest("[inert]") && mayTakeFocus(target)) {
    target.focus({ preventScroll: true });
  }
};

const onKeydown = (event: KeyboardEvent) => {
  if (openSheets[openSheets.length - 1] !== self || !show.value) return;
  if (event.key === "Tab") {
    const panel = panelRef.value?.$el;
    if (!panel) return;
    const focusables = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => el.getClientRects().length > 0 && !el.closest("[inert], [hidden]"),
    );
    if (!focusables.length) {
      event.preventDefault();
      panel.focus({ preventScroll: true });
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (event.shiftKey) {
      if (!active || active === first || !panel.contains(active)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (!active || active === last || !panel.contains(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
    return;
  }
  if (event.key !== "Escape" || event.defaultPrevented || props.persistent) return;
  // Naive UI's NSelect/NColorPicker popups handle Escape without preventDefault(); let them close first.
  if (hasVisibleFollowerPopup()) return;
  event.preventDefault();
  show.value = false;
};

watch(
  show,
  async (open) => {
    drag.reset();
    const index = openSheets.indexOf(self);
    if (index >= 0) openSheets.splice(index, 1);
    if (open) openSheets.push(self);
    if (open) document.addEventListener("keydown", onKeydown);
    else document.removeEventListener("keydown", onKeydown);
    if (!open) {
      restoreFocus();
      if (mounted.value) {
        refreshPanelHeight();
        settleTo(0);
      }
      return;
    }
    previousFocus = resolvePreviousFocus();
    const fresh = !mounted.value;
    if (fresh) {
      progress.set(0);
      mounted.value = true;
    }
    await nextTick();
    if (sheetRootRef.value) {
      sheetFocusOwners.set(sheetRootRef.value, {
        isOpen: () => show.value,
        isTop: () => openSheets[openSheets.length - 1] === self,
        previousFocus: () => previousFocus,
      });
    }
    refreshPanelHeight();
    // Its first frame, drawn out of sight, is the slow one: the spring's clock starts after it.
    if (fresh) await yieldToBrowser();
    if (show.value) {
      settleTo(1);
      const panel = panelRef.value?.$el;
      if (panel && !panel.contains(document.activeElement) && mayTakeFocus(panel)) {
        panel.focus({ preventScroll: true });
      }
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  const index = openSheets.indexOf(self);
  if (index >= 0) openSheets.splice(index, 1);
  restoreFocus();
  stopSettle();
  sheetMedia?.removeEventListener("change", syncLayout);
  document.removeEventListener("keydown", onKeydown);
});
</script>

<style lang="scss">
@use "@/style/material";

.glass-sheet {
  position: fixed;
  inset: 0;
  pointer-events: auto;
  color: var(--text-primary);
  --sheet-fill: color-mix(in srgb, var(--text-primary) 6%, transparent);
  --sheet-separator: color-mix(in srgb, var(--text-primary) 10%, transparent);

  // 收起动画期间吞掉输入：此时 show 已经是 false，再关一次没有状态可翻。
  &.closing {
    pointer-events: none;
  }

  &.center {
    display: grid;
    place-items: center;
    padding: 24px;
  }
}

// naive's floating layers (select menus, colour pickers, tooltips) take z-indexes counting up
// from 2000, under a sheet at 2200 or more, so a select inside a sheet opened behind it.
// Exclude `.queue-popover` so the mid-width queue never jumps over a modal sheet, and keep the
// hoisted layer below TitleBar (`--z-window-controls`).
body:has(> .glass-sheet:not(.closing)) .v-binder-follower-container:not(:has(.queue-popover)) {
  z-index: var(--z-floating-over-sheet) !important;
}

.glass-sheet-scrim {
  position: absolute;
  inset: 0;
  background-color: rgb(0 0 0 / 42%);
  will-change: opacity;

  html[data-theme="dark"] & {
    background-color: rgb(0 0 0 / 56%);
  }
}

.glass-sheet-panel {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  // The app's glass (style/material); the elevation is the sheet's own.
  @include material.glass(0 -18px 46px var(--sheet-shadow-color));
  --sheet-shadow-color: rgb(0 0 0 / 14%);
  will-change: transform;

  html[data-theme="dark"] .bottom > & {
    --sheet-shadow-color: rgb(0 0 0 / 34%);
  }

  .bottom > & {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    max-height: calc(100vh - 84px);
    border-radius: var(--radius-sheet) var(--radius-sheet) 0 0;
    // Cards inside read it with --radius-md as the fallback, which the centred panel keeps.
    --sheet-card-radius: var(--radius-sheet-card);
    --sheet-header-inset: clamp(20px, var(--radius-sheet) * 0.5, 24px);
  }

  .center > & {
    position: relative;
    width: min(var(--sheet-width, 440px), 100%);
    max-height: min(640px, calc(100vh - 96px));
    padding-top: 16px;
    border-radius: var(--radius-lg);
    box-shadow:
      0 24px 64px rgb(0 0 0 / 22%),
      inset 0 1px 0 var(--material-highlight);
  }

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
    // 落在抓手上的手势一律交给我们，preventDefault 才始终有效。
    touch-action: none;

    &:focus-visible {
      outline: none;
      border-radius: var(--radius-pill);
      box-shadow: var(--focus-ring);
    }
  }

  .sheet-grip-bar {
    width: 36px;
    height: 4px;
    border-radius: var(--radius-pill);
    background-color: color-mix(in srgb, var(--text-primary) 24%, transparent);
  }

  // n-scrollbar sizes its root and container to `height: 100%`, which a panel with only a
  // max-height cannot resolve; as nested flex columns they shrink to it instead.
  .sheet-scroll {
    min-height: 0;
    display: flex;
    flex-direction: column;

    > .n-scrollbar-container {
      flex: 1 1 auto;
      min-height: 0;
      height: auto;
      overscroll-behavior: contain;
    }
  }

  .sheet-scroll-content {
    padding: 0 16px calc(16px + var(--app-safe-area-bottom, 0px));
  }

  // 操作按钮（下载、匹配）：固定在面板底部，不随列表滚走；底部安全区由它让出。
  .sheet-scroll:has(+ .sheet-footer) .sheet-scroll-content {
    padding-bottom: 8px;
  }

  .sheet-footer {
    flex: 0 0 auto;
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    padding: 12px 16px calc(14px + var(--app-safe-area-bottom, 0px));
    border-top: 1px solid var(--sheet-separator);

    .bottom > & .n-button {
      flex: 1;
    }
  }

  // 头部：封面 + 两行文字（歌曲操作）或标题行（添加到歌单）。
  .sheet-song {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px var(--sheet-header-inset, 20px) 14px;
  }

  .sheet-cover {
    width: 48px;
    height: 48px;
    flex-shrink: 0;
    border-radius: var(--radius-sm);
    object-fit: cover;
    background: var(--sheet-fill);
  }

  .sheet-song-text {
    flex: 1;
    min-width: 0;
  }

  .sheet-song-name {
    font-size: 1rem;
    font-weight: 600;
    line-height: 1.3;
  }

  .sheet-song-artists {
    margin-top: 2px;
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  // 分组卡片 + 行间细线，同一种行高与图标列，和设置页的分组列表同一语法。
  .sheet-group {
    overflow: hidden;
    border-radius: var(--sheet-card-radius, var(--radius-md));
    background: var(--sheet-fill);

    & + .sheet-group {
      margin-top: 12px;
    }
  }

  .sheet-row {
    appearance: none;
    position: relative;
    width: 100%;
    min-height: 52px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 14px;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.95rem;
    text-align: left;
    box-sizing: border-box;

    // 细线从文字起点开始，不穿过图标列。
    & + .sheet-row::before {
      content: "";
      position: absolute;
      top: 0;
      right: 0;
      left: var(--sheet-row-inset, 50px);
      height: 1px;
      background: var(--sheet-separator);
    }

    &:is(button) {
      cursor: pointer;
      transition: background-color var(--duration-150) var(--ease-out);

      &:active {
        background: var(--sheet-fill);
      }

      @media (hover: hover) {
        &:hover {
          background: var(--sheet-fill);
        }
      }

      &:disabled {
        cursor: default;
        opacity: 0.6;
      }
    }

    &:focus-visible {
      outline: none;
      box-shadow: inset var(--focus-ring);
    }
  }

  .row-icon {
    flex-shrink: 0;
    color: var(--main-color);
  }

  // 破坏性操作（删除云盘歌曲）。面板在 body 下读不到 naive 的 --n-error-color，取它的默认值。
  .danger-row,
  .danger-row .row-icon {
    color: #d03050;
  }

  html[data-theme="dark"] & :is(.danger-row, .danger-row .row-icon) {
    color: #ff6b7a;
  }

  .row-label {
    flex: 1;
    min-width: 0;
  }

  .row-meta {
    flex-shrink: 0;
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  .row-chevron {
    flex-shrink: 0;
    color: var(--text-secondary);
    opacity: 0.6;
  }
}
</style>
