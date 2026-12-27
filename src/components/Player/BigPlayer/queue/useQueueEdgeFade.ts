import { nextTick, watch, type Ref, type WatchSource } from "vue";
import { viewTimelines } from "@/utils/ui/viewTimelines";
import { edgeMask, FOOT } from "../listEdges";
import { HEADER } from "./queueGroups";

/** Of a row: gone by then under the title, so its text never sits on the title's. The stylesheet's
 * exit range. */
const EDGE_FADE = 0.4;
/** A row's boxes sit this far below its top. */
const ROW_INSET = 6;

/**
 * Rows fade as they slide under the sticky title, as Apple's do, and the list dissolves over its
 * foot. With `viewTimelines` the stylesheet does both (QueueRow, ListFootFade) and this does
 * nothing; elsewhere it walks the rendered window rather than hit-testing: rows take no pointer
 * events while the queue is hidden, so the row resting on the foot would be missed until the first
 * scroll. Per box, not a mask on the list, which would cut every row's plus-lighter off from the
 * background.
 */
export function useQueueEdgeFade(scroller: Ref<HTMLElement | null>, rendered: WatchSource) {
  let faded = new Map<HTMLElement, [name: string, value: string]>();

  const update = () => {
    const list = scroller.value;
    if (viewTimelines || !list) return;
    const view = list.clientHeight;
    // Not laid out (a closed player): the resize observer calls again once it is.
    if (!view) return;
    // Every read before the first write: a write in between would restyle the list for the next read.
    const next = new Map<HTMLElement, [name: string, value: string]>();
    for (const el of list.querySelectorAll<HTMLElement>(".queue-row, .queue-section")) {
      // Its layout place in the list (the scroller is every box's offset parent), as the timelines
      // read it: a row gliding into place or dragged is moved by a transform, and its fade would go
      // stale once the glide ends without a scroll.
      const top = el.offsetTop - list.scrollTop;
      const height = el.offsetHeight;
      // Those below the list too: a scroll the page has yet to hear of may have brought them in.
      if (top + height <= 0 || el.classList.contains("lifted")) continue;
      const title = el.classList.contains("queue-section");
      if (top + height > view - FOOT) {
        next.set(el, ["--edge-mask", edgeMask(-top - (title ? 0 : ROW_INSET), view)]);
      } else if (!title && top < HEADER) {
        const shown = Math.max(0, 1 - (HEADER - top) / (height * EDGE_FADE));
        const rest = el.classList.contains("history") ? 0.55 : 1;
        next.set(el, ["--row-opacity", String(shown * rest)]);
      }
    }
    // Variables, for the boxes to read: an opacity or a mask on the row would isolate its text.
    for (const [el, [name]] of faded) if (next.get(el)?.[0] !== name) el.style.removeProperty(name);
    for (const [el, [name, value]] of next) el.style.setProperty(name, value);
    faded = next;
  };
  // A new window or list moves rows onto the edges without a scroll.
  if (!viewTimelines) watch(rendered, () => void nextTick(update));

  return update;
}
