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

/** The scroller of the page on top; one leaving, or showing under a back gesture, is inert. */
export const currentPageScroller = () =>
  pageScrollerOf(
    document.querySelector(
      ".app-layer-host > .route-surface:not([inert]) > .route-surface-scroll",
    ) ?? document.getElementById("mainContent"),
  );
