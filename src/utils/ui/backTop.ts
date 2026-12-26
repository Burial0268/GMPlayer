import { ref } from "vue";
import { locateRow } from "@/utils/ui/locateRow";
import { currentPageScroller } from "@/utils/ui/pageScroller";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";

// Shell/BackToTop.vue 是否正显示。同列的「定位到正在播放」据此决定叠在它上面还是落进它的位置。
export const backTopShown = ref(false);

/**
 * Scrolls the page to its top; false if there is no page to scroll. Not the native smooth scroll:
 * any `scrollTop` write cancels that, and a song list writes one whenever a row above the view
 * measures differently. `locateRow` reads the target again every frame.
 */
export const glideToTop = (): boolean => {
  const scroller = currentPageScroller();
  const content = scroller?.firstElementChild;
  if (!scroller || !(content instanceof HTMLElement)) return false;
  const instant = prefersReducedMotion();
  // As when locating a row: land a screen away and glide the rest, not through every row.
  if (!instant) scroller.scrollTop = Math.min(scroller.scrollTop, scroller.clientHeight);
  void locateRow({ scroller, findRow: () => content, align: "start", instant });
  return true;
};
