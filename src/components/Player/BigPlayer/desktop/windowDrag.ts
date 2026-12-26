import { musicStore } from "@/store";
import { MOBILE_SHELL_MAX_WIDTH } from "@/utils/ui/breakpoints";
import { CONTROLS, startWindowDrag } from "@/utils/tauri/window/drag";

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
  ".n-slider",
  ".n-icon",
  CONTROLS,
].join(",");

/** The open player covers the title bar, so its empty parts move the window. */
export const dragWindow = (event: MouseEvent) => {
  if (window.innerWidth <= MOBILE_SHELL_MAX_WIDTH || !musicStore().showBigPlayer) return;
  startWindowDrag(event, NOT_BY);
};
