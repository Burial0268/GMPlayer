import { MOBILE_SHELL_MEDIA_QUERY } from "./breakpoints";

const mobile = window.matchMedia(MOBILE_SHELL_MEDIA_QUERY);

/**
 * What scrolls `element`. In the mobile shell every page is a sheet with its own scroller; on wide
 * layouts all pages share the shell's one scrollport.
 */
export const pageScrollerOf = (element: Element | null | undefined) =>
  element?.closest<HTMLElement>(
    mobile.matches ? ".route-surface-scroll, .n-scrollbar-container" : ".n-scrollbar-container",
  ) ?? null;

/** A main tab that stays in the document while another page is shown (`v-show`). */
export const HIDDEN_PAGE = '[style*="display: none"]';

/**
 * The scroller of the page on top. One leaving, or showing under a back gesture, is out of reach:
 * `data-passive` on a phone, `inert` in wide layouts.
 */
export const currentPageScroller = () =>
  pageScrollerOf(
    document.querySelector(
      `.app-layer-host > .route-surface:not([inert], [data-passive], ${HIDDEN_PAGE}) > .route-surface-scroll`,
    ) ?? document.getElementById("mainContent"),
  );
