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
const titlebarGracePeriodOver = ref(false);
const titlebarHidden = computed(
  () => autoHideTitlebar.value && titlebarGracePeriodOver.value && !titlebarHovering.value,
);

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
  reserveObserver = new ResizeObserver(() => {
    document.documentElement.style.setProperty(reserveProperty.value, `${element.offsetWidth}px`);
  });
  reserveObserver.observe(element);
});

onMounted(async () => {
  if (!isTauri()) return;
  if (await isMobile()) return;

  desktopEnvironment.value = await getDesktopEnvironment();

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
  if (showTitleBar.value && props.variant === "floating") {
    document.documentElement.classList.remove("has-floating-titlebar", "floating-titlebar-left");
    document.documentElement.style.removeProperty(reserveProperty.value);
  }
  reserveObserver?.disconnect();
});
</script>

<style lang="scss" scoped>
.titlebar-area {
  display: contents;
}

.titlebar-area--floating {
  display: block;
  position: fixed;
  inset: 0 0 auto;
  z-index: 9999;
  height: 32px;
  pointer-events: none;

  // The big player's own icons are plus-lighter over the cover; the controls take the
  // same blend, except while the close button paints its red.
  &.auto-hide {
    mix-blend-mode: plus-lighter;

    &:has(.close:hover) {
      mix-blend-mode: normal;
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
    --titlebar-bg: rgba(24, 24, 24, 0.56);
    color: rgba(255, 255, 255, 0.85);
  }
}

.titlebar--floating {
  position: fixed;
  top: var(--app-floating-control-top);
  right: var(--app-floating-control-inset, 14px);
  height: var(--app-titlebar-height, 30px);
  pointer-events: auto;
  border: 1px solid var(--acrylic-border, rgba(0, 0, 0, 0.06));
  border-radius: var(--radius-lg);
  background-color: var(--titlebar-bg, rgba(255, 255, 255, 0.52));
  box-shadow:
    0 8px 20px rgb(0 0 0 / 8%),
    inset 0 1px 0 rgb(255 255 255 / 26%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  backdrop-filter: blur(18px) saturate(160%);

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
    transition:
      opacity 0.3s ease-in-out,
      background-color var(--duration-200) var(--ease-out),
      border-color var(--duration-200) var(--ease-out);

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

  &.is-mac {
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
  font-size: 13.5px;
  font-weight: 600;
  letter-spacing: 0.2px;
  opacity: 0.92;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
