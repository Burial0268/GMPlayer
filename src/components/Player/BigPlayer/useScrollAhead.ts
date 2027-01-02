import { onBeforeUnmount, type Ref } from "vue";
import { viewTimelines } from "@/utils/ui/viewTimelines";

/** Frames that a drawing is ahead: one until it shows, and one for which it stands. */
const FRAMES = 2;
/** What a frame keeps of the last one's pace, if the list went less far in it. */
const EASE = 0.85;

/**
 * For a list whose edges a script draws (no `viewTimelines`). The web view scrolls on by itself
 * while the page draws, so edges drawn for where the list is stand bright where it has been. `draw`
 * gets how far the list goes before the next drawing shows (px, down is positive), to draw each edge
 * where that takes it: early at worst, which only dims. The pace eases off, since a screen faster
 * than the scroll has frames in which the list stands still, and the last `draw` of a scroll gets 0.
 */
export function useScrollAhead(scroller: Ref<HTMLElement | null>, draw: (ahead: number) => void) {
  let frame = 0;
  let drawnAt = 0;
  let pace = 0;

  const step = () => {
    frame = 0;
    const list = scroller.value;
    if (!list) return;
    const moved = list.scrollTop - drawnAt;
    drawnAt += moved;
    // At most half the list, or the fades of its two ends would meet.
    const most = list.clientHeight / 2;
    const eased = Math.abs(pace) > 1 ? pace * EASE : 0;
    // A jump (a page down, a focused row) goes no further.
    if (Math.abs(moved) > most) pace = 0;
    else if (moved * eased < 0 || Math.abs(moved) > Math.abs(eased)) pace = moved;
    else pace = eased;
    draw(Math.max(-most, Math.min(most, pace * FRAMES)));
    if (pace) frame = requestAnimationFrame(step);
  };
  onBeforeUnmount(() => cancelAnimationFrame(frame));

  return {
    /** The list scrolls. */
    follow: () => {
      if (!viewTimelines && !frame) frame = requestAnimationFrame(step);
    },
    /** The list was put somewhere or sized: it goes no further. */
    settle: () => {
      if (viewTimelines || !scroller.value) return;
      drawnAt = scroller.value.scrollTop;
      pace = 0;
      draw(0);
    },
  };
}
