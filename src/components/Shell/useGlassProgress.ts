import { onBeforeUnmount, ref, type Ref } from "vue";
import { layerMotion } from "@/utils/navigation/motion";
import { pageHold } from "@/utils/navigation/pageChrome";

/** Scrolled this far, the glass is all there. */
const RANGE_PX = 72;
// The least time for the whole way. A limit on the speed, not a lag: while the scroll is slower, as it
// mostly is, the glass follows it frame for frame; only a jump (a flick to the top, a new page) is
// held back. Leaving is slower, since that is what the eye follows.
const RISE_MS = 180;
const FALL_MS = 340;
/** With a page flying back into its card, the glass goes as fast as the back control does. */
const LEAVE_MS = layerMotion.cardDetails.hide * 1000;

/**
 * Drives `--nav-glass-progress` (0 to 1) on `element` from the page's scroll offset. Why this is
 * neither a transition nor a plain scrub is in LESSONS.md ("The top glass").
 */
export const useGlassProgress = (element: Ref<HTMLElement | null>) => {
  /** Off only at exactly zero, where there is nothing left to see: it stops the backdrop passes. */
  const shown = ref(false);
  let target = 0;
  let current = 0;
  let written = -1;
  let frame = 0;
  // Each frame is worked out from where the move began and when, so that a dropped frame costs
  // smoothness and not time.
  let from = 0;
  let since = 0;

  const write = () => {
    if (!element.value) return;
    // It drives opacity, where steps of 1/200 show as bands.
    const next = Math.round(current * 1000) / 1000;
    if (next === written) return;
    written = next;
    element.value.style.setProperty("--nav-glass-progress", String(next));
    shown.value = next > 0;
  };

  const step = (now: number) => {
    frame = 0;
    const span = target - from;
    const fall = pageHold.value === "leaving" ? LEAVE_MS : FALL_MS;
    const duration = Math.abs(span) * (span > 0 ? RISE_MS : fall);
    // A frame's time is its start, which can be before `since`.
    const done = duration > 0 ? Math.min(Math.max((now - since) / duration, 0), 1) : 1;
    current = done >= 1 ? target : from + span * done;
    write();
    if (current !== target) frame = requestAnimationFrame(step);
  };

  const follow = (scrollTop: number) => {
    // A page let go by a back gesture takes the glass with it; the next page's comes once it is gone.
    const next = pageHold.value === "leaving" ? 0 : Math.min(Math.max(scrollTop, 0) / RANGE_PX, 1);
    if (next === target) return;
    target = next;
    from = current;
    since = performance.now();
    if (current !== target) frame ||= requestAnimationFrame(step);
  };

  onBeforeUnmount(() => cancelAnimationFrame(frame));

  return { shown, follow };
};
