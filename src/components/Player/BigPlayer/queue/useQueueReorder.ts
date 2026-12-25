import { onBeforeUnmount, ref, watch, type CSSProperties, type Ref } from "vue";
import { musicStore } from "@/store";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { dropIndex } from "./queueGroups";

const EDGE = 56; // px from the list edge where dragging scrolls it
const MAX_SCROLL = 14; // px per frame at the very edge
const DROP_MS = 160; // the stylesheet's `.lifted.released`

type Drag = {
  from: number;
  to: number;
  dy: number;
  height: number;
  pointerY: number;
  startY: number;
  startScroll: number;
  released: boolean;
};

/** Dragging a row by its ≡ handle, the list scrolling under it at the edges. */
export function useQueueReorder(scroller: Ref<HTMLElement | null>, playing: Ref<number>) {
  const music = musicStore();
  const drag = ref<Drag | null>(null);
  // One frame with transitions off while the committed order replaces the transforms.
  const settling = ref(false);
  let autoScroll = 0;
  let commitTimer: ReturnType<typeof setTimeout> | undefined;

  const update = () => {
    const d = drag.value;
    if (!d || !scroller.value) return;
    d.dy = d.pointerY - d.startY + (scroller.value.scrollTop - d.startScroll);
    d.to = dropIndex(d.from, d.dy / d.height, playing.value, music.getPlaylists.length);
  };

  const scrollStep = () => {
    const d = drag.value;
    if (!d || d.released || !scroller.value) return;
    const { top, bottom } = scroller.value.getBoundingClientRect();
    const above = top + EDGE - d.pointerY;
    const below = d.pointerY - (bottom - EDGE);
    const speed = above > 0 ? -above : below > 0 ? below : 0;
    if (speed) {
      scroller.value.scrollTop += (MAX_SCROLL * speed) / EDGE;
      update();
    }
    autoScroll = requestAnimationFrame(scrollStep);
  };

  const move = (event: PointerEvent) => {
    if (!drag.value) return;
    drag.value.pointerY = event.clientY;
    update();
  };
  const stopTracking = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", drop);
    window.removeEventListener("pointercancel", drop);
    cancelAnimationFrame(autoScroll);
  };

  const drop = () => {
    stopTracking();
    const d = drag.value;
    if (!d || d.released) return;
    // Settle the lifted row into its slot, then commit; the commit frame runs without transitions
    // so the new order replaces the transforms in place instead of animating from them.
    d.released = true;
    d.dy = (d.to - d.from) * d.height;
    commitTimer = setTimeout(
      () => {
        settling.value = true;
        if (d.to !== d.from) music.moveSong(d.from, d.to);
        drag.value = null;
        requestAnimationFrame(() => requestAnimationFrame(() => (settling.value = false)));
      },
      prefersReducedMotion() ? 0 : DROP_MS,
    );
  };

  const start = (event: PointerEvent, index: number) => {
    const row = (event.currentTarget as HTMLElement).closest(".queue-row");
    if (!row || !scroller.value || drag.value) return;
    event.preventDefault();
    drag.value = {
      from: index,
      to: index,
      dy: 0,
      height: row.getBoundingClientRect().height,
      pointerY: event.clientY,
      startY: event.clientY,
      startScroll: scroller.value.scrollTop,
      released: false,
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", drop);
    autoScroll = requestAnimationFrame(scrollStep);
  };

  /** The lifted row under the finger, the ones it passed making room. */
  const rowStyle = (index: number): CSSProperties | undefined => {
    const d = drag.value;
    if (!d) return undefined;
    if (index === d.from) return { transform: `translateY(${d.dy}px)`, zIndex: 2 };
    if (index > d.from && index <= d.to) return { transform: `translateY(${-d.height}px)` };
    if (index >= d.to && index < d.from) return { transform: `translateY(${d.height}px)` };
    return undefined;
  };

  // The song changing under a drag moves the "Playing Next" boundary the indices were taken
  // against; `moveSong` would refuse the drop anyway, so let go now rather than mid-air.
  watch(playing, () => {
    if (!drag.value || drag.value.released) return;
    stopTracking();
    drag.value = null;
  });
  onBeforeUnmount(() => {
    stopTracking();
    clearTimeout(commitTimer);
  });

  return { drag, settling, start, rowStyle };
}
