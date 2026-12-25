import {
  computed,
  nextTick,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  watch,
  type Ref,
} from "vue";
import type { SongData } from "@/store/musicTypes";
import { musicStore } from "@/store";
import { locateRow, type LocateHandle } from "@/utils/ui/locateRow";
import { pageScrollerOf } from "@/utils/ui/pageScroller";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import type { usePageWindow } from "./usePageWindow";

/** For pages that hold only the first part of their list, where the playing song may be further. */
export interface SongLocator {
  /**
   * The playing song's row; past the end of the loaded rows while it is not loaded, -1 if it is not
   * in the list. Read in a computed, so what it reads has to be reactive.
   */
  resolveIndex: () => number;
  /** Loads the rows up to that one, or up to the end. */
  ensureLoaded: (index: number) => Promise<void>;
}

interface PlayingRowOptions {
  /** The list's root: rows are looked up in it. */
  listRef: Ref<HTMLElement | null>;
  rows: () => SongData[];
  locator: () => SongLocator | null;
  pageWindow: ReturnType<typeof usePageWindow>;
}

/** Whether the playing song's row is out of view, and the way to it. */
export const usePlayingRow = ({ listRef, rows, locator, pageWindow }: PlayingRowOptions) => {
  const music = musicStore();
  /** The page shows the list and its playing row is not in view. */
  const outOfView = ref(false);
  const locating = ref(false);
  let listening = false;
  let updateFrame = 0;
  let handle: LocateHandle | null = null;

  const playingIndex = computed(() => {
    const found = locator();
    if (found) return found.resolveIndex();
    const id = music.getPlaySongData?.id;
    if (id === null || id === undefined) return -1;
    return rows().findIndex((song) => String(song?.id) === String(id));
  });

  const rowElement = (index: number) =>
    listRef.value?.querySelector<HTMLElement>(`#song${index}`) ?? null;
  const pageScroller = () => pageWindow.scroller() ?? pageScrollerOf(listRef.value);

  // An unregistered property reads back as its `calc(…)`, which only an element can work out.
  // Kept by that text: it changes with the variables under it.
  const lengths = new Map<string, number>();
  const cssPx = (name: string) => {
    const root = listRef.value;
    const raw = root ? getComputedStyle(root).getPropertyValue(name).trim() : "";
    if (!root || !raw) return 0;
    let length = lengths.get(raw);
    if (length === undefined) {
      const probe = document.createElement("div");
      probe.style.cssText = `position:absolute;visibility:hidden;height:${raw}`;
      root.appendChild(probe);
      length = probe.getBoundingClientRect().height || 0;
      probe.remove();
      lengths.set(raw, length);
    }
    return length;
  };

  /**
   * What covers the page's scroller: the nav and any toolbar pinned before the list above, the
   * shell's bars below. A phone's search field is as wide as the row it would hide.
   */
  const pageInsets = () => {
    let top = cssPx("--content-sticky-top");
    let before = listRef.value?.previousElementSibling;
    for (; before; before = before.previousElementSibling) {
      const style = getComputedStyle(before);
      if (style.position !== "sticky") continue;
      top = Math.max(top, (parseFloat(style.top) || 0) + before.getBoundingClientRect().height);
    }
    return { top, bottom: cssPx("--content-sticky-bottom") };
  };

  /** A row counts as in view while its middle is. */
  const isInView = (index: number) => {
    const row = rowElement(index);
    const scroller = pageScroller();
    if (!row || !scroller) return false;
    const box = scroller.getBoundingClientRect();
    const inset = pageInsets();
    const rect = row.getBoundingClientRect();
    const middle = rect.top + rect.height / 2;
    return middle > box.top + inset.top && middle < box.bottom - inset.bottom;
  };

  const update = () => {
    const index = playingIndex.value;
    outOfView.value = listening && index >= 0 && (locating.value || !isInView(index));
  };
  const updateSoon = () => {
    updateFrame ||= requestAnimationFrame(() => {
      updateFrame = 0;
      update();
    });
  };

  /** Lands near a row that is not rendered; `locateRow` corrects the rest from the row itself. */
  const jumpNear = (index: number, scroller: HTMLElement) => {
    const inset = pageInsets();
    pageWindow.jumpTo(index, scroller, (inset.top + scroller.clientHeight - inset.bottom) / 2);
  };

  const scrollToPlaying = async () => {
    await locator()?.ensureLoaded(playingIndex.value);
    await nextTick();
    // The page may have been left while the rows loaded.
    if (!listening) return;
    const index = playingIndex.value;
    const scroller = pageScroller();
    if (index < 0 || index >= rows().length || !scroller) return;
    const windowed = pageWindow.active.value;
    if (windowed) pageWindow.attach();
    handle = locateRow({
      scroller,
      findRow: () => rowElement(index),
      align: "center",
      insets: pageInsets,
      materialize: windowed ? () => jumpNear(index, scroller) : undefined,
      sync: windowed ? pageWindow.sync : undefined,
      instant: prefersReducedMotion(),
    });
    await handle.done;
  };

  const locate = async () => {
    if (locating.value) return;
    locating.value = true;
    handle?.cancel();
    try {
      await scrollToPlaying();
    } finally {
      locating.value = false;
      updateSoon();
    }
  };

  // Captured on the window: the page's scroller differs by layout, and `scroll` does not bubble.
  const listen = () => {
    if (listening) return;
    listening = true;
    window.addEventListener("scroll", updateSoon, { capture: true, passive: true });
    window.addEventListener("resize", updateSoon, { passive: true });
    updateSoon();
  };
  const stop = () => {
    listening = false;
    window.removeEventListener("scroll", updateSoon, { capture: true });
    window.removeEventListener("resize", updateSoon);
    if (updateFrame) cancelAnimationFrame(updateFrame);
    updateFrame = 0;
    handle?.cancel();
    outOfView.value = false;
  };

  watch([playingIndex, rows], updateSoon);
  onMounted(listen);
  onActivated(listen);
  onDeactivated(stop);
  onUnmounted(stop);

  return { outOfView, locating, locate };
};
