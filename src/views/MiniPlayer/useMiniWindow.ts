import { onBeforeUnmount, onMounted, ref } from "vue";
import { isTauri } from "@/utils/tauri/core/runtime";
import { windowManager } from "@/utils/tauri/window/manager";

const LABEL = "mini-player";
const COMPACT = { width: 350, height: 80 };
const EXPANDED = { width: 350, height: 560 };
const EXPANDED_FROM_HEIGHT = 200;
const SIZE_DRIFT_TOLERANCE_PX = 4;
/** How long a resize asked for here may take to arrive before the window's size decides again. */
const RESIZE_WAIT_MS = 500;

const isTall = () => window.innerHeight >= EXPANDED_FROM_HEIGHT;

/** The window is a bar or, expanded, a small player. Its size and that mode follow each other. */
export function useMiniWindow() {
  // `tauri_plugin_window_state` restores the size the window had, so that says which it is.
  const expanded = ref(isTall());
  let toggling = false;
  /** The mode a resize is on its way to: sizes on the way there say nothing. */
  let awaited: boolean | null = null;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;

  function stopWaiting() {
    clearTimeout(waitTimer);
    awaited = null;
  }

  function onResize() {
    if (awaited !== null) {
      if (isTall() === awaited) stopWaiting();
    } else if (!toggling) {
      expanded.value = isTall();
    }
  }

  async function toggleExpand() {
    if (toggling) return;
    toggling = true;
    const next = !expanded.value;
    stopWaiting();
    awaited = next;
    waitTimer = setTimeout(stopWaiting, RESIZE_WAIT_MS);
    const { width, height } = next ? EXPANDED : COMPACT;
    try {
      // The small player shows only in a window with room for it.
      if (!next) expanded.value = false;
      await windowManager.resizeWindow(LABEL, width, height);
      if (next) expanded.value = true;
    } catch (err) {
      stopWaiting();
      console.warn("[MiniPlayer] Could not resize window:", err);
    } finally {
      toggling = false;
    }
  }

  onMounted(() => {
    window.addEventListener("resize", onResize);
    expanded.value = isTall();
    if (!isTauri()) return;
    const { width, height } = expanded.value ? EXPANDED : COMPACT;
    if (
      Math.abs(window.innerWidth - width) > SIZE_DRIFT_TOLERANCE_PX ||
      Math.abs(window.innerHeight - height) > SIZE_DRIFT_TOLERANCE_PX
    ) {
      void windowManager.resizeWindow(LABEL, width, height).catch(() => {});
    }
  });
  onBeforeUnmount(() => {
    stopWaiting();
    window.removeEventListener("resize", onResize);
  });

  return {
    expanded,
    toggleExpand,
    openMain() {
      void windowManager.showWindow("main");
      void windowManager.focusWindow("main");
    },
    closeWindow: () => void windowManager.closeWindow(LABEL),
  };
}
