import { nextTick, watch, type Ref, type WatchSource } from "vue";
import { viewTimelines } from "@/utils/ui/viewTimelines";
import { HEADER } from "./queueGroups";

/** Of a row: gone by then under the title, so its text never sits on the title's. The stylesheet's
 * exit range. */
const EDGE_FADE = 0.4;

/**
 * Rows fade as they slide under the sticky title, as Apple's do, and come in over the list's foot
 * across their whole height, so the edge only cuts a row as far as it is faded. With `viewTimelines`
 * the stylesheet does that on the compositor and this does nothing; elsewhere it walks the rendered
 * window rather than hit-testing: rows take no pointer events while the queue is hidden, so the row
 * resting on the foot would be missed until the first scroll. Per box, not a mask: a mask on the
 * list would cut every row's plus-lighter off from the background.
 */
export function useQueueEdgeFade(scroller: Ref<HTMLElement | null>, rendered: WatchSource) {
  let faded = new Map<HTMLElement, number>();

  const update = () => {
    const list = scroller.value;
    if (viewTimelines || !list) return;
    const view = list.clientHeight;
    // Not laid out (a closed player): the resize observer calls again once it is.
    if (!view) return;
    // Every read before the first write: a write in between would restyle the list for the next read.
    const next = new Map<HTMLElement, number>();
    for (const el of list.querySelectorAll<HTMLElement>(".queue-row, .queue-section")) {
      // Its layout place in the list (the scroller is every box's offset parent), as the timelines
      // read it: a row gliding into place or dragged is moved by a transform, and its fade would go
      // stale once the glide ends without a scroll.
      const top = el.offsetTop - list.scrollTop;
      const height = el.offsetHeight;
      if (top + height <= 0 || top >= view || el.classList.contains("lifted")) continue;
      const title = el.classList.contains("queue-section");
      // A title stuck at the top is past its entry; it leaves when the next one pushes it out.
      const under = title ? 1 : 1 - (HEADER - top) / (height * EDGE_FADE);
      // No empty band at the foot: it read as the list ending while the next row hid in it.
      const over = (view - top) / height;
      const shown = Math.max(0, Math.min(1, under, over));
      if (shown < 1) next.set(el, shown * (el.classList.contains("history") ? 0.55 : 1));
    }
    // The variable, not the box's opacity, which would isolate its plus-lighter.
    for (const [el, opacity] of next) el.style.setProperty("--row-opacity", String(opacity));
    for (const el of faded.keys()) if (!next.has(el)) el.style.removeProperty("--row-opacity");
    faded = next;
  };
  // A new window or list moves rows onto the edges without a scroll.
  if (!viewTimelines) watch(rendered, () => void nextTick(update));

  return update;
}
