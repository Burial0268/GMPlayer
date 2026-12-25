import { onMounted, onUnmounted, ref } from "vue";
import { invoke, isTauri, listen } from "@/utils/tauri/core/runtime";

interface NativePointer {
  inside?: boolean;
  /** Physical pixels, as the size is. */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/**
 * Whether the pointer is on the box. The window lets clicks through until it is, and then the page
 * sees no pointer either, so Rust watches it and tells.
 */
export function useTaskbarHover(box: string) {
  const hovered = ref(false);

  function setHovered(value: boolean) {
    if (hovered.value === value) return;
    hovered.value = value;
    invoke("plugin:taskbar-lyric|set_click_interception", { intercept: value }).catch(() => {});
  }

  function onNativePointer({ inside, x = -1, y = -1, width, height }: NativePointer) {
    const { innerWidth, innerHeight } = window;
    const hit =
      inside &&
      document.elementFromPoint(
        (x / (width || innerWidth)) * innerWidth,
        (y / (height || innerHeight)) * innerHeight,
      );
    setHovered(Boolean(hit && hit.closest(box)));
  }

  let unlisten: (() => void) | undefined;
  onMounted(async () => {
    if (isTauri()) unlisten = await listen("taskbar-lyric:pointer", onNativePointer);
  });
  onUnmounted(() => {
    setHovered(false);
    unlisten?.();
  });

  return { hovered, setHovered };
}
