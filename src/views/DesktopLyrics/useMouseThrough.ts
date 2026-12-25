import { nextTick } from "vue";
import { invoke, isTauri, listen } from "@/utils/tauri/core/runtime";

export interface HitRegion {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface MouseThroughOptions {
  /** Where the cursor matters, first match wins. Read once the page is laid out. */
  regions: () => HitRegion[];
  /** The region the cursor is over, or none. Changes only. */
  onHit: (id: string | null) => void;
  /** A press anywhere in the regions. */
  onPress: (id: string) => void;
}

const label = "desktop-lyrics";

/** Rust's watch over the cursor, for a window that lets the mouse through and so sees none of it. */
export function useMouseThrough({ regions, onHit, onPress }: MouseThroughOptions) {
  let active = false;
  let unlisten: (() => void) | null = null;

  function release() {
    unlisten?.();
    unlisten = null;
  }

  async function start() {
    if (!isTauri()) return;
    // Wait for the DOM to settle so the regions are where they will be seen.
    await nextTick();
    const at = regions();
    // A lock after a lock would otherwise overwrite the handle and orphan the listeners.
    release();
    const offHit = await listen<string | null>("mouse-through-state", onHit);
    const offPress = await listen<string>("mouse-through-press", onPress);
    unlisten = () => {
      offHit();
      offPress();
    };
    // Last: Rust reports where the cursor is at once, and after that only changes.
    await invoke("start_mouse_through", { label, regions: at });
    active = true;
  }

  async function stop() {
    release();
    if (!isTauri()) return;
    await invoke("stop_mouse_through", { label });
    active = false;
  }

  /** Tells Rust where the regions are now, without starting again. */
  async function updateRegions() {
    if (!active) return;
    await nextTick();
    await invoke("update_mouse_through_regions", { label, regions: regions() });
  }

  return { start, stop, updateRegions };
}
