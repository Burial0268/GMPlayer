import { nextTick, watch, type Ref, type WatchSource } from "vue";
import { viewTimelines } from "@/utils/ui/viewTimelines";
import { edgeMask, FOOT } from "../listEdges";
import { useScrollAhead } from "../useScrollAhead";

/** Under the sticky title a row is gone this far from the top of the list, where the title's text
 * ends, and fades over so much before: from where the first row's cover rests. QueueRow's
 * `--head-end` and `--head-fade`. */
const TITLE_END = 38;
const TITLE_FADE = 20;
/** A row's boxes sit this far below its top. */
const ROW_INSET = 6;

/**
 * The list dissolves over its foot and its rows under the sticky title. With `viewTimelines` the
 * stylesheet does that (ListEdgeFade) and this does nothing; elsewhere it walks the rendered window
 * rather than hit-testing: rows take no pointer events while the queue is hidden, so the row resting
 * on the foot would be missed until the first scroll. Per box, not a mask on the list, which would
 * cut every row's plus-lighter off from the background.
 */
export function useQueueEdgeFade(scroller: Ref<HTMLElement | null>, rendered: WatchSource) {
  let faded = new Map<HTMLElement, string>();

  const draw = (ahead: number) => {
    const list = scroller.value;
    if (!list) return;
    const view = list.clientHeight;
    // Not laid out (a closed player): the resize observer calls again once it is.
    if (!view) return;
    // Where the scroll takes them: the title over the rows going up, the foot over those going down.
    const under = TITLE_END + Math.max(0, ahead);
    const bottom = view + Math.min(0, ahead);
    // Every read before the first write: a write in between would restyle the list for the next read.
    const next = new Map<HTMLElement, string>();
    for (const el of list.querySelectorAll<HTMLElement>(".queue-row, .queue-section")) {
      // Those out of view too: the scroll may bring them in before the next drawing.
      if (el.classList.contains("lifted")) continue;
      const title = el.classList.contains("queue-section");
      // Its layout place in the list (the scroller is every box's offset parent), as the timelines
      // read it: a row gliding into place or dragged is moved by a transform, and its fade would go
      // stale once the glide ends without a scroll.
      const top = el.offsetTop - list.scrollTop + (title ? 0 : ROW_INSET);
      if ((!title && top < under + TITLE_FADE) || top + el.offsetHeight > bottom - FOOT)
        next.set(el, edgeMask(title ? -TITLE_FADE : under - top, bottom - top, TITLE_FADE));
    }
    // A variable, for the boxes to read: a mask on the row would isolate its text.
    for (const el of faded.keys()) if (!next.has(el)) el.style.removeProperty("--edge-mask");
    for (const [el, mask] of next) el.style.setProperty("--edge-mask", mask);
    faded = next;
  };
  // A new window or list moves rows onto the edges without a scroll.
  if (!viewTimelines) watch(rendered, () => void nextTick(() => draw(0)));

  return useScrollAhead(scroller, draw);
}
