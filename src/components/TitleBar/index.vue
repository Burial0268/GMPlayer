<template>
  <!-- 悬浮变体 teleport 到 body：窗口控制的 z-index:9999 必须与同样挂在 body 上的
       BigPlayer(z-index:2000) 在同一个 stacking context 里比较，才能真正压在其上。
       留在 #app 内时，只要祖先(如带 contain/isolation 的容器)形成 stacking context，
       9999 就会被封顶，BigPlayer 反而盖住窗口控制，导致大播放器打开时无法关闭窗口。
       window 变体(从设置从窗等处内联使用)保持原地渲染。 -->
  <Teleport to="body" :disabled="variant !== 'floating'">
    <div
      v-if="showTitleBar"
      ref="titlebarArea"
      :class="['titlebar-area', `titlebar-area--${variant}`, { 'auto-hide': autoHideTitlebar }]"
      data-tauri-drag-region
      @mouseenter="titlebarHovering = true"
      @mouseleave="titlebarHovering = false"
      @focusin="titlebarFocusWithin = true"
      @focusout="onTitlebarFocusOut"
    >
      <div
        ref="titlebarEl"
        class="titlebar"
        :class="[titlebarClasses, { 'titlebar-hidden': titlebarHidden }]"
        :data-tauri-drag-region="draggable ? '' : undefined"
      >
        <div v-if="title" class="titlebar-title" data-tauri-drag-region>
          <n-icon v-if="icon" class="titlebar-icon" :component="icon" />
          <span class="titlebar-text" data-tauri-drag-region>{{ title }}</span>
        </div>
        <WindowControls :label="label" :minimizable="minimizable" :maximizable="maximizable" />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  onMounted,
  onBeforeUnmount,
  useTemplateRef,
  watch,
  type Component,
} from "vue";
import { musicStore, settingStore } from "@/store";
import { isTauri } from "@/utils/tauri/core/runtime";
import { getDesktopEnvironment, isMobile, type DesktopEnvironment } from "@/utils/tauri";
import type { WindowLabel } from "@/utils/tauri/window/types";
import { useOsTheme } from "naive-ui";
import { windowButtonLayout } from "@/utils/tauri/window/buttonLayout";
import WindowControls from "./WindowControls.vue";

const props = withDefaults(
  defineProps<{
    label?: WindowLabel;
    title?: string;
    icon?: Component;
    variant?: "floating" | "window";
    draggable?: boolean;
    minimizable?: boolean;
    maximizable?: boolean;
    showOnMac?: boolean;
  }>(),
  {
    label: "main",
    variant: "floating",
    draggable: false,
    minimizable: true,
    maximizable: true,
    showOnMac: false,
  },
);

const music = musicStore();
const setting = settingStore();
const osThemeRef = useOsTheme();
const desktopEnvironment = ref<DesktopEnvironment | null>(null);

const isDark = computed(() => {
  return setting.themeAuto ? osThemeRef.value === "dark" : setting.theme === "dark";
});
const usesNativeTrafficLights = computed(
  () => desktopEnvironment.value?.usesNativeTrafficLights ?? false,
);
// Left only where the desktop asks for it (GNOME's button-layout); App.vue reads the
// same layout to make room in the sidebar header.
const onLeft = computed(() => windowButtonLayout(desktopEnvironment.value).side === "left");
const titlebarClasses = computed(() => [
  `titlebar--${props.variant}`,
  {
    "titlebar--left": onLeft.value,
    "bigplayer-mode": props.variant === "floating" && music.showBigPlayer,
    "dark-mode": isDark.value,
    "has-title": Boolean(props.title),
    "is-mac": usesNativeTrafficLights.value,
    "is-linux": desktopEnvironment.value?.isLinux ?? false,
    "is-hyprland": desktopEnvironment.value?.isHyprland ?? false,
  },
]);
const showTitleBar = ref(false);
const titlebarArea = useTemplateRef<HTMLElement>("titlebarArea");
const autoHideTitlebar = computed(
  () => showTitleBar.value && props.variant === "floating" && music.showBigPlayer,
);
const titlebarHovering = ref(false);
const titlebarFocusWithin = ref(false);
const titlebarGracePeriodOver = ref(false);
const titlebarHidden = computed(
  () =>
    autoHideTitlebar.value &&
    titlebarGracePeriodOver.value &&
    !titlebarHovering.value &&
    !titlebarFocusWithin.value,
);
const onTitlebarFocusOut = (event: FocusEvent) => {
  const next = event.relatedTarget;
  titlebarFocusWithin.value = next instanceof Node && Boolean(titlebarArea.value?.contains(next));
};

watch(
  autoHideTitlebar,
  (hide, _, onCleanup) => {
    titlebarGracePeriodOver.value = false;
    titlebarHovering.value = titlebarArea.value?.matches(":hover") ?? false;
    if (!hide) return;
    const timer = window.setTimeout(() => {
      titlebarGracePeriodOver.value = true;
    }, 5000);
    onCleanup(() => window.clearTimeout(timer));
  },
  { flush: "post" },
);

// The nav overlay stops short of the controls by their real width: it changes with the
// platform's button size and with how many buttons the layout keeps.
const titlebarEl = useTemplateRef<HTMLElement>("titlebarEl");
const reserveProperty = computed(() =>
  onLeft.value ? "--app-titlebar-left-width" : "--app-titlebar-width",
);
let reserveObserver: ResizeObserver | null = null;
watch(titlebarEl, (element) => {
  reserveObserver?.disconnect();
  reserveObserver = null;
  if (!element || props.variant !== "floating") return;
  // Only on a width change: the big-player morph animates the height, and every write to
  // <html> restyles the whole document.
  let reserved = -1;
  reserveObserver = new ResizeObserver(() => {
    if (element.offsetWidth === reserved) return;
    reserved = element.offsetWidth;
    document.documentElement.style.setProperty(reserveProperty.value, `${reserved}px`);
  });
  reserveObserver.observe(element);
});

let disposed = false;

onMounted(async () => {
  if (!isTauri()) return;
  if (await isMobile()) return;
  if (disposed) return;

  desktopEnvironment.value = await getDesktopEnvironment();
  if (disposed) return;

  // Don't show the floating DOM titlebar on macOS; native traffic lights handle it.
  if (usesNativeTrafficLights.value && !props.showOnMac) return;

  showTitleBar.value = true;

  // 悬浮窗口控制按钮占用右上角，通知 body 级浮层（右侧抽屉、通知）让位。
  // 抽屉/通知 teleport 到 body，取不到 .app-body 上的环境类，因此挂在 <html> 上。
  if (props.variant === "floating") {
    document.documentElement.classList.add("has-floating-titlebar");
    document.documentElement.classList.toggle("floating-titlebar-left", onLeft.value);
  }
});

onBeforeUnmount(() => {
  disposed = true;
  if (showTitleBar.value && props.variant === "floating") {
    document.documentElement.classList.remove("has-floating-titlebar", "floating-titlebar-left");
    document.documentElement.style.removeProperty(reserveProperty.value);
  }
  reserveObserver?.disconnect();
});
</script>

<style lang="scss" scoped>
@use "@/style/material";

.titlebar-area {
  display: contents;
}

.titlebar-area--floating {
  // Timed to the big player's top edge, which is what the controls sit on. Its slide
  // (`.bplayer`: transform 500ms cubic-bezier(0.25, 1, 0.5, 1)) covers this 32px strip only
  // ~275-305ms into opening, and uncovers it within ~5ms of closing. So opening holds the pill
  // and morphs as the player arrives; closing gives the glass back at once.
  --titlebar-open-delay: 240ms;
  --titlebar-open-duration: 220ms;
  --titlebar-open: var(--titlebar-open-duration) var(--ease-out) var(--titlebar-open-delay);
  --titlebar-close: var(--duration-200) var(--ease-out);
  display: block;
  position: fixed;
  inset: 0 0 auto;
  z-index: var(--z-window-controls);
  height: 32px;
  pointer-events: none;

  // Leaving the big player drops the blend at once: the pill's glass comes back over the page.
  transition: mix-blend-mode 0s allow-discrete;

  // The big player's own icons are plus-lighter over the cover; the controls take the
  // same blend, except while the close button paints its red. It switches on only once the
  // pill has morphed away: plus-lighter over the glass still fading out flashes a light box.
  &.auto-hide {
    mix-blend-mode: plus-lighter;
    transition: mix-blend-mode 0s calc(var(--titlebar-open-delay) + var(--titlebar-open-duration))
      allow-discrete;

    &:has(.close:hover) {
      mix-blend-mode: normal;
      transition-delay: 0s;
    }
  }

  // Keep the reveal strip alive while the pill itself cannot receive clicks.
  &.auto-hide::before {
    content: "";
    position: absolute;
    inset: 0;
    pointer-events: auto;
  }
}

// Yield the full-width top drag/reveal strip while a modal sheet or toast is visible so clicks
// on the top 32 px dismiss the sheet or reach toast controls instead of dragging the window.
:global(
  body:has(> .glass-sheet:not(.closing), .n-message-container .n-message)
    .titlebar-area--floating.auto-hide::before
) {
  pointer-events: none;
}

.titlebar {
  display: flex;
  align-items: center;
  overflow: hidden;
  color: var(--n-text-color, #333);
  user-select: none;
  -webkit-app-region: no-drag;
  app-region: no-drag;
  transition:
    opacity var(--duration-200) var(--ease-out),
    background-color var(--duration-200) var(--ease-out),
    border-color var(--duration-200) var(--ease-out);

  &.dark-mode {
    color: rgba(255, 255, 255, 0.85);
  }
}

.titlebar--floating {
  position: fixed;
  top: var(--app-floating-control-top);
  right: var(--app-floating-control-inset, 14px);
  height: var(--app-titlebar-height, 30px);
  pointer-events: auto;
  // The Nav pills' glass: the two sit in the same row.
  border: 1px solid var(--material-border);
  border-radius: var(--radius-lg);
  @include material.glass;

  // Back to the pill (leaving the big player): at once, see `--titlebar-close`.
  transition:
    top var(--titlebar-close),
    right var(--titlebar-close),
    left var(--titlebar-close),
    height var(--titlebar-close),
    border-radius var(--titlebar-close),
    border-color var(--titlebar-close),
    background-color var(--titlebar-close),
    box-shadow var(--titlebar-close),
    backdrop-filter var(--titlebar-close),
    -webkit-backdrop-filter var(--titlebar-close),
    color var(--titlebar-close),
    opacity var(--duration-200) var(--ease-out);

  &.titlebar--left {
    right: auto;
    left: var(--app-floating-control-inset, 14px);
  }

  // Over the big player: no pill, flush in the window corner like native caption buttons,
  // and as faint as the big player's settings icon until the pointer reaches them. The
  // border stays (transparent) so the measured reserve does not change width.
  &.bigplayer-mode {
    --win-ctrl-rest-opacity: 0.3;
    top: 0;
    right: 0;
    box-sizing: border-box;
    height: 32px;
    border-color: transparent;
    border-radius: 0;
    color: var(--main-cover-mix-color, rgb(239, 239, 239));
    background-color: transparent;
    box-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    // Into the flush corner: as the player arrives, see `--titlebar-open`.
    transition:
      top var(--titlebar-open),
      right var(--titlebar-open),
      left var(--titlebar-open),
      height var(--titlebar-open),
      border-radius var(--titlebar-open),
      border-color var(--titlebar-open),
      background-color var(--titlebar-open),
      box-shadow var(--titlebar-open),
      backdrop-filter var(--titlebar-open),
      -webkit-backdrop-filter var(--titlebar-open),
      color var(--titlebar-open),
      opacity var(--duration-300) ease-in-out;

    &.titlebar--left {
      right: auto;
      left: 0;
    }

    &.titlebar-hidden {
      opacity: 0;
      pointer-events: none;
    }
  }
}

.titlebar--window {
  position: relative;
  z-index: 2;
  flex: 0 0 auto;
  justify-content: space-between;
  width: 100%;
  height: 44px;
  padding: 0 6px 0 16px;
  box-sizing: border-box;
  border-bottom: 1px solid color-mix(in srgb, var(--n-border-color) 50%, transparent);
  background-color: color-mix(in srgb, var(--n-text-color) 2.5%, transparent);
  -webkit-app-region: drag;
  app-region: drag;

  // As high as the system's own title bar, whose traffic lights sit in its middle.
  &.is-mac {
    height: 32px;
    padding-left: 78px;
  }

  &.titlebar--left {
    justify-content: flex-start;
    gap: 10px;
    padding: 0 16px 0 6px;

    .window-controls {
      order: -1;
    }
  }
}

.titlebar-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  pointer-events: none;
}

.titlebar-icon {
  flex: 0 0 auto;
  font-size: 18px;
  color: var(--main-color);
}

.titlebar-text {
  min-width: 0;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.2px;
  opacity: 0.92;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
