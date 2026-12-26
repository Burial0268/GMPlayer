import { isWebKit } from "@/utils/app/platform";

/**
 * Whether list rows fade over the scroller's edges with CSS `view()` timelines (`.view-fade`); if
 * not, the list's scroll handler fades them. WebKit has the timelines (Safari 26, macOS Tahoe) but
 * restyles every row on them on every frame for as long as it exists, in a closed panel too, so
 * the open player never went idle.
 */
export const viewTimelines =
  typeof CSS !== "undefined" && CSS.supports?.("animation-timeline: view()") === true && !isWebKit;
