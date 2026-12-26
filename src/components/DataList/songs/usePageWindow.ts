import {
  computed,
  nextTick,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
} from "vue";
import type { SongData } from "@/store/musicTypes";
import { PageWindowLayout } from "@/utils/ui/pageWindowLayout";
import { pageScrollerOf } from "@/utils/ui/pageScroller";
import { whenIdle } from "@/utils/ui/whenIdle";

/** A list of up to this many ends up rendered whole, a batch at a time once idle. */
const WHOLE_LIST_ROWS = 40;
/** What a row is taken to measure until one has been. */
const ROW_ESTIMATE = 54;
/** Rows kept above and below the ones in view, and the size of a short list's batches. */
const OVERSCAN = 8;
/** How close to the last loaded row the next chunk is asked for. */
const REACH_END_PX = 400;

/**
 * One screenful: what a visit to the page waits for, at about 30 elements a row. If it falls short,
 * `recompute` fills up what is in view before the first paint; the overscan comes once idle.
 */
const firstScreenRows = () => Math.ceil(window.innerHeight / ROW_ESTIMATE);

interface PageWindowOptions {
  rows: () => SongData[];
  /** All rows there will be, loaded or not: the page has its final height from the first frame. */
  total: () => number;
  /** The end of the loaded rows comes near. */
  onReachEnd: () => void;
}

/**
 * Renders the rows of a long list that are in view, measured against the page's own scroller, so
 * the page keeps its one scrollbar. Two spacers hold the place of the rest.
 *
 * Rows differ in height (titles wrap, an alias adds a line), so `PageWindowLayout` keeps each
 * row's measured one: a row that leaves the window is replaced by exactly its own height.
 */
export const usePageWindow = ({ rows, total, onReachEnd }: PageWindowOptions) => {
  const endsWhole = () => rows().length <= WHOLE_LIST_ROWS;
  /** A short list is as high as the rows it has, even where the server says there are more. */
  const rowCount = () => (endsWhole() ? rows().length : total());
  const rootRef = ref<HTMLElement | null>(null);
  const layout = new PageWindowLayout(0, ROW_ESTIMATE);
  /** The layout is a plain object; this tells the spacers it has changed. */
  const layoutVersion = ref(0);
  const start = ref(0);
  const end = ref(firstScreenRows());
  /**
   * "pending" has not looked for the scroller, or was taken out of the page; "missing" looked, and
   * there is none. Only the second may render the whole list: with one flag for both, every
   * opened playlist mounted hundreds of rows and dropped them a tick later.
   */
  const scrollerState = shallowRef<"pending" | "ready" | "missing">("pending");

  let scroller: HTMLElement | null = null;
  let scrollFrame = 0;
  let reachEndFired = false;
  /** None from a list's first rows until the app is idle or the user scrolls. */
  let overscan = 0;
  let measuredWidth = 0;
  let estimateMeasured = false;
  let scaledFrame = 0;

  /** Too many to render at once. */
  const isLong = computed(() => rows().length > Math.min(firstScreenRows(), WHOLE_LIST_ROWS));
  const active = computed(() => isLong.value && scrollerState.value !== "missing");

  const layoutChanged = () => {
    layoutVersion.value += 1;
  };

  const resetLayout = () => {
    estimateMeasured = false;
    layout.reset(rowCount(), ROW_ESTIMATE);
    layoutChanged();
  };

  const stopWaitingForScale = () => {
    if (scaledFrame) cancelAnimationFrame(scaledFrame);
    scaledFrame = 0;
  };

  /** The page's entrance scales it, and rows measured then would be wrong for good. */
  const measureOnceUnscaled = () => {
    scaledFrame ||= requestAnimationFrame(() => {
      scaledFrame = 0;
      if (!active.value) return;
      measure();
      recompute();
    });
  };

  /** Median height of the first screen, for the rows not measured yet. Only at rest at the top. */
  const takeEstimate = (heights: number[]) => {
    if (estimateMeasured || !heights.length || start.value !== 0) return false;
    if (scroller && scroller.scrollTop > 1) return false;
    heights.sort((a, b) => a - b);
    layout.setDefaultHeight(heights[Math.floor(heights.length / 2)]);
    estimateMeasured = true;
    return true;
  };

  /** Writes the rendered rows' heights into the layout. */
  const measure = () => {
    const root = rootRef.value;
    if (!root || root.offsetWidth === 0) return;
    const cards = root.querySelectorAll<HTMLElement>(".songs[data-row-index]");
    const first = cards[0];
    if (!first) return;
    const firstHeight = first.getBoundingClientRect().height;
    if (!(firstHeight > 0)) return;
    const scale = first.offsetHeight > 0 ? firstHeight / first.offsetHeight : 1;
    if (Math.abs(scale - 1) > 0.02) {
      measureOnceUnscaled();
      return;
    }
    stopWaitingForScale();

    measuredWidth = root.clientWidth;
    const margin = parseFloat(getComputedStyle(first).marginBottom) || 0;
    const viewTop = scroller?.getBoundingClientRect().top ?? null;
    const heights: number[] = [];
    let changed = false;
    let shift = 0;
    for (const card of cards) {
      const index = Number(card.dataset.rowIndex);
      if (index >= layout.count) continue;
      const rect = card.getBoundingClientRect();
      const height = rect.height + margin;
      if (!(height > 0)) continue;
      heights.push(height);
      const delta = layout.setHeight(index, height);
      if (delta === 0) continue;
      changed = true;
      // A row above the view pushes everything in it by the difference.
      if (viewTop !== null && rect.bottom <= viewTop + 1) shift += delta;
    }
    if (takeEstimate(heights)) changed = true;
    if (!changed) return;
    layoutChanged();
    if (shift !== 0 && scroller) scroller.scrollTop += shift;
  };

  /** Asks for the next chunk near the end of the loaded rows, once for each time it comes near. */
  const checkReachEnd = (distance: number, loaded: number) => {
    if (distance > REACH_END_PX) {
      reachEndFired = false;
    } else if (!reachEndFired && loaded < rowCount()) {
      reachEndFired = true;
      onReachEnd();
    }
  };

  /** Where the list begins in the scroller's content. */
  const listTop = (root: HTMLElement, box: HTMLElement) =>
    root.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;

  const recompute = (force = false) => {
    const root = rootRef.value;
    if (!isLong.value || !root || !scroller) return;
    const loaded = rows().length;
    if (layout.count !== rowCount()) {
      layout.resize(rowCount());
      layoutChanged();
    }
    const top = listTop(root, scroller);
    const viewTop = scroller.scrollTop - top;
    // Kept within the loaded rows: a filter shortens the list and leaves `scrollTop` where it was.
    const range = layout.computeRange(
      viewTop,
      viewTop + scroller.clientHeight,
      loaded,
      // A short list that has grown long keeps no more than a long one.
      endsWhole() ? overscan : Math.min(overscan, OVERSCAN),
      start.value,
      end.value,
      force && overscan > 0,
    );
    start.value = range.start;
    end.value = range.end;
    checkReachEnd(
      top + layout.offsetOf(loaded) - (scroller.scrollTop + scroller.clientHeight),
      loaded,
    );
  };

  const addOverscan = () => {
    if (overscan >= (endsWhole() ? rows().length : OVERSCAN)) return;
    overscan += OVERSCAN;
    recompute(true);
    if (endsWhole()) whenIdle(addOverscan);
  };

  const onScroll = () => {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      overscan ||= OVERSCAN;
      recompute();
    });
  };

  const onResize = () => {
    // A phone's address bar changes the height only; rows wrap differently at another width.
    const width = rootRef.value?.clientWidth ?? 0;
    if (width > 0 && Math.abs(width - measuredWidth) > 1) {
      resetLayout();
      measure();
    }
    // The phone layout scrolls in another element.
    if (pageScrollerOf(rootRef.value) !== scroller) {
      detach();
      attach();
      return;
    }
    recompute(true);
  };

  const attach = () => {
    const root = rootRef.value;
    if (!isLong.value || scroller || !root) return;
    const found = pageScrollerOf(root);
    if (!found) {
      // A page kept alive is out of the document and has no scroller there; that is not "missing".
      if (root.isConnected) scrollerState.value = "missing";
      return;
    }
    scroller = found;
    scroller.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    scrollerState.value = "ready";
    measure();
    recompute(true);
  };

  /** Leaves the range as it is, so a page that comes back shows the rows it left with. */
  const detach = () => {
    stopWaitingForScale();
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    scroller?.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onResize);
    scroller = null;
    scrollerState.value = "pending";
  };

  watch(
    rowCount,
    (count) => {
      layout.resize(count);
      layoutChanged();
    },
    { immediate: true },
  );

  watch(
    [start, end],
    () => {
      if (active.value) measure();
    },
    { flush: "post" },
  );

  // The array, not its length: two searches can find equally many songs.
  watch(rows, (next, prev) => {
    if (!isLong.value) return;
    // After a chunk the user is often still at the end and scrolls no more: allow the next request.
    reachEndFired = false;
    const appended =
      prev.length > 0 &&
      next.length >= prev.length &&
      next[0]?.id === prev[0]?.id &&
      next[prev.length - 1]?.id === prev[prev.length - 1]?.id;
    if (appended) {
      layout.resize(rowCount());
      layoutChanged();
    } else {
      resetLayout();
    }
    // Rows where there were none are another list, which starts at its top.
    if (!prev.length) {
      start.value = 0;
      end.value = firstScreenRows();
      overscan = 0;
    }
    whenIdle(addOverscan);
    nextTick(() => {
      attach();
      measure();
      recompute(!appended);
    });
  });

  // The list can appear later than its rows do: the empty state fades out first (`out-in`), and
  // none of the other places that look for the scroller runs again after that.
  watch(
    rootRef,
    (root) => {
      if (!root) return;
      attach();
      measure();
      recompute(true);
    },
    { flush: "post" },
  );

  const attachSoon = () => {
    if (isLong.value) nextTick(attach);
  };
  onMounted(() => {
    whenIdle(addOverscan);
    attachSoon();
  });
  onActivated(attachSoon);
  onDeactivated(detach);
  onUnmounted(detach);

  const visibleRows = computed(() => {
    const from = active.value ? start.value : 0;
    const shown = active.value ? rows().slice(from, end.value) : rows();
    return shown.map((song, i) => ({ song, index: from + i }));
  });

  /** Heights of the rows before and after the rendered ones, not loaded ones included. */
  const spacers = computed(() => {
    void layoutVersion.value;
    if (!active.value) return null;
    return {
      top: Math.max(0, layout.offsetOf(start.value)),
      bottom: Math.max(0, layout.totalHeight() - layout.offsetOf(end.value)),
    };
  });

  return {
    rootRef,
    active,
    visibleRows,
    spacers,
    attach,
    scroller: () => scroller,
    /** Renders the rows of where the page was just scrolled to, without waiting for the event. */
    sync: () => {
      recompute(true);
      return nextTick();
    },
    /** Scrolls so that a row, rendered or not, has its middle about `bandMiddle` down the view. */
    jumpTo: (index: number, box: HTMLElement, bandMiddle: number) => {
      const root = rootRef.value;
      if (!root) return;
      box.scrollTop =
        listTop(root, box) + layout.offsetOf(index) + layout.heightOf(index) / 2 - bandMiddle;
    },
  };
};
