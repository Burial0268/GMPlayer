<template>
  <div
    v-if="showControls"
    :class="['window-controls', { 'is-windows': usesWindowsGlyphs, inactive: !windowFocused }]"
  >
    <button
      v-for="button in buttons"
      :key="button"
      :class="['win-ctrl-btn', button]"
      type="button"
      :aria-label="ariaLabel(button)"
      @click="press(button)"
      @mouseenter="button === 'maximize' && armSnapLayouts()"
      @mouseleave="cancelSnapLayouts"
      @mousedown="cancelSnapLayouts"
    >
      <!-- Segoe Fluent Icons on Windows 11, MDL2 Assets on 10: the caption glyphs themselves. -->
      <span v-if="usesWindowsGlyphs" class="win-ctrl-glyph" aria-hidden="true">
        {{ glyph(button) }}
      </span>
      <svg v-else class="win-ctrl-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path v-if="button === 'minimize'" d="M3.5 8h9" />
        <template v-else-if="button === 'maximize' && isMaximized">
          <path d="M5.5 4.5h6v6h-6z" />
          <path d="M4.5 6.5h-1v6h6v-1" />
        </template>
        <path v-else-if="button === 'maximize'" d="M4.5 4.5h7v7h-7z" />
        <template v-else>
          <path class="close-path" d="M4.5 4.5l7 7" />
          <path class="close-path" d="M11.5 4.5l-7 7" />
        </template>
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import { isTauri } from "@/utils/tauri/core/runtime";
import { getDesktopEnvironment, isMobile } from "@/utils/tauri";
import { windowButtonLayout, type WindowButton } from "@/utils/tauri/window/buttonLayout";

/**
 * Reusable native window control cluster (minimize / maximize / close).
 *
 * Runs inside the window it controls, so it listens to the local
 * `tauri://resize` event to keep the maximize/restore glyph in sync.
 *
 * Follows the platform where the DOM can: GNOME's button layout picks the
 * buttons and their order (the host places the side), Windows draws its own
 * caption glyphs and opens Snap Layouts from a hovered maximize, and every
 * platform dims the glyphs while the window is inactive.
 *
 * Colour is fully inherited: icons use `currentColor` and hover surfaces
 * mix `currentColor`, so the host only needs to set `color` to retint.
 * Hidden on mobile and macOS (traffic lights handle controls there).
 */
const props = withDefaults(
  defineProps<{
    /** Target window label (defaults to the main window). */
    label?: string;
    /** Whether to render the minimize button. */
    minimizable?: boolean;
    /** Whether to render the maximize/restore button. */
    maximizable?: boolean;
  }>(),
  {
    label: "main",
    minimizable: true,
    maximizable: true,
  },
);

// Windows 11's own hover delay before the Snap Layouts flyout, as decorum measured it.
const SNAP_LAYOUTS_HOVER_MS = 620;
const WINDOWS_GLYPHS: Record<WindowButton, string> = {
  minimize: "\uE921",
  maximize: "\uE922",
  close: "\uE8BB",
};
const WINDOWS_RESTORE_GLYPH = "\uE923";

const showControls = ref(false);
const isMaximized = ref(false);
const layoutButtons = ref<WindowButton[]>([]);
const usesWindowsGlyphs = ref(false);
const supportsSnapLayouts = ref(false);
const windowFocused = ref(document.hasFocus());

const buttons = computed(() =>
  layoutButtons.value.filter(
    (button) =>
      (button !== "minimize" || props.minimizable) && (button !== "maximize" || props.maximizable),
  ),
);

let unlistenResize: (() => void) | null = null;
let snapTimer = 0;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!isTauri()) return null;
  return window.__TAURI__!.core.invoke<T>(cmd, args);
}

async function listen(event: string, handler: (payload: unknown) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  return window.__TAURI__!.event.listen(event, (e) => handler(e.payload));
}

const ariaLabel = (button: WindowButton) =>
  button === "minimize"
    ? "Minimize window"
    : button === "close"
      ? "Close window"
      : isMaximized.value
        ? "Restore window size"
        : "Maximize window size";

const glyph = (button: WindowButton) =>
  button === "maximize" && isMaximized.value ? WINDOWS_RESTORE_GLYPH : WINDOWS_GLYPHS[button];

function press(button: WindowButton) {
  cancelSnapLayouts();
  const command = button === "maximize" ? "toggle_maximize" : button;
  invoke(`plugin:window|${command}`, { label: props.label });
}

// wry hosts WebView2 as a plain child HWND, so the maximize hit-test that makes Windows
// open the flyout never reaches it; decorum's command opens it with Win+Z instead,
// which acts on the foreground window. So only while this window already is: taking
// focus for a hover pulled an inactive window to the front and pressed keys into it.
function armSnapLayouts() {
  if (!supportsSnapLayouts.value) return;
  cancelSnapLayouts();
  snapTimer = window.setTimeout(() => {
    snapTimer = 0;
    if (windowFocused.value) void invoke("plugin:decorum|show_snap_overlay");
  }, SNAP_LAYOUTS_HOVER_MS);
}

function cancelSnapLayouts() {
  window.clearTimeout(snapTimer);
  snapTimer = 0;
}

// platformVersion 13+ is Windows 11, 1–10 is Windows 10 (Microsoft's UA-CH mapping);
// Windows 10 has no Snap Layouts and Win+Z does nothing useful there.
async function isWindows11() {
  const uaData = (
    navigator as Navigator & {
      userAgentData?: {
        getHighEntropyValues(hints: string[]): Promise<{ platformVersion?: string }>;
      };
    }
  ).userAgentData;
  const values = await uaData?.getHighEntropyValues(["platformVersion"]).catch(() => null);
  return Number.parseInt(values?.platformVersion ?? "0", 10) >= 13;
}

async function checkMaximized() {
  const result = await invoke<boolean>("plugin:window|is_maximized", { label: props.label });
  if (result !== null) isMaximized.value = result;
}

const onFocus = () => (windowFocused.value = true);
const onBlur = () => (windowFocused.value = false);

let disposed = false;

onMounted(async () => {
  window.addEventListener("focus", onFocus);
  window.addEventListener("blur", onBlur);
  if (!isTauri()) return;
  if (await isMobile()) return;
  if (disposed) return;

  const desktopEnvironment = await getDesktopEnvironment();
  if (disposed || desktopEnvironment.usesNativeTrafficLights) return;

  layoutButtons.value = windowButtonLayout(desktopEnvironment).buttons;
  usesWindowsGlyphs.value = desktopEnvironment.os === "windows";
  supportsSnapLayouts.value = usesWindowsGlyphs.value && (await isWindows11());
  if (disposed) return;
  showControls.value = true;
  await checkMaximized();
  if (disposed) return;

  const unlisten = await listen("tauri://resize", () => {
    checkMaximized();
  });
  if (disposed) {
    unlisten();
    return;
  }
  unlistenResize = unlisten;
});

onBeforeUnmount(() => {
  disposed = true;
  cancelSnapLayouts();
  window.removeEventListener("focus", onFocus);
  window.removeEventListener("blur", onBlur);
  unlistenResize?.();
});
</script>

<style lang="scss" scoped>
.window-controls {
  display: flex;
  align-items: stretch;
  height: 100%;
  -webkit-app-region: no-drag;
  app-region: no-drag;
}

.win-ctrl-btn {
  width: 38px;
  height: 100%;
  min-height: 30px;
  padding: 0;
  border: none;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 0;
  box-shadow: none;
  cursor: default;
  color: inherit;
  background-color: transparent;
  transition:
    background-color var(--duration-150) var(--ease-out),
    color var(--duration-150) var(--ease-out);

  &:hover {
    background-color: color-mix(in srgb, currentColor 12%, transparent);
  }

  &:active {
    background-color: color-mix(in srgb, currentColor 18%, transparent);
  }

  // 贴着窗口边缘，环画在按钮里面，免得被裁掉。
  &:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -2px;
  }

  &.close:hover {
    background-color: rgba(232, 17, 35, 0.9);
    color: #fff;
  }

  &.close:active {
    background-color: rgba(232, 17, 35, 0.75);
    color: #fff;
  }
}

.win-ctrl-icon {
  width: 20px;
  height: 20px;
  display: block;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.55;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.close .win-ctrl-icon {
  stroke-width: 1.65;
}

// Windows caption buttons are 46 px wide with 10 px glyphs.
.is-windows .win-ctrl-btn {
  width: 46px;
}

.win-ctrl-glyph {
  font-family: "Segoe Fluent Icons", "Segoe MDL2 Assets";
  font-size: 10px;
  line-height: 1;
  pointer-events: none;
}

// A host can rest the glyphs fainter (the big player does); an inactive window's go
// fainter still, and the pointer always brings them to full.
.win-ctrl-btn > * {
  opacity: var(--win-ctrl-rest-opacity, 1);
  transition: opacity var(--duration-150) var(--ease-out);
}

.inactive .win-ctrl-btn > * {
  opacity: calc(var(--win-ctrl-rest-opacity, 1) * 0.45);
}

.window-controls .win-ctrl-btn:hover > * {
  opacity: 1;
}
</style>
