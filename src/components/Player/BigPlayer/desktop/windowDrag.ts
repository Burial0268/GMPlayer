import { getCurrentWindow } from "@tauri-apps/api/window";
import { musicStore } from "@/store";
import { MOBILE_SHELL_MAX_WIDTH } from "@/utils/ui/breakpoints";
import { isTauri } from "@/utils/tauri/core/runtime";

// What the pointer uses for something else. The share layer's empty background still drags, like
// the player's.
const NOT_BY = [
  ".icon-menu",
  ".player-cover-container",
  ".record",
  ".right",
  ".tip",
  ".desktop-toggle-controls",
  ".desktop-queue-panel",
  ".desktop-comment-panel",
  ".immersive-dock",
  ".immersive-lyrics",
  ".immersive-comment-stage",
  ".amll-close-action",
  ".control-thumb",
  ".controls",
  ".desktop-lyric-offset",
  ".lyric-share .column",
  ".lyric-share .stage",
  ".lyric-share .dismiss",
  ".bouncing-slider",
  ".n-slider",
  ".n-icon",
  "button",
  "a",
  "input",
  "textarea",
  "select",
  "[role='button']",
  "[role='slider']",
].join(",");

/** The open player covers the title bar, so its empty parts move the window. */
export const dragWindow = (event: MouseEvent) => {
  if (!isTauri() || window.innerWidth <= MOBILE_SHELL_MAX_WIDTH) return;
  if (event.button !== 0 || event.detail > 1 || !musicStore().showBigPlayer) return;
  if (!(event.target instanceof Element) || event.target.closest(NOT_BY)) return;
  event.preventDefault();
  void getCurrentWindow()
    .startDragging()
    .catch(() => {});
};
