import { onBeforeUnmount } from "vue";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { useLayerNavigation } from "@/utils/navigation";
import { touchById } from "@/utils/ui/trackedTouch";

const SLOP = 8; // px before a touch is a drag
const STEEPNESS = 1.15; // how much more down than across

/** What follows the finger once it is a drag; `distance` is in pixels, down positive. */
export interface DragFollower {
  move: (distance: number) => void;
  end: () => void;
  cancel: () => void;
}

interface TrackedTouch {
  id: number;
  x: number;
  y: number;
  source: string;
  scrollTop: number;
  follower?: DragFollower;
}

/**
 * A one-finger vertical drag over one or more elements. `start` is asked once, when the touch has
 * turned out to be vertical, and answers with what follows the finger or nothing to leave it alone.
 */
export function useVerticalDrag(
  start: (touch: { source: string; down: boolean; scrollTop: number }) => DragFollower | undefined,
  { ignore, scrollTopAt }: { ignore: string; scrollTopAt?: (target: Element) => number },
) {
  let tracked: TrackedTouch | null = null;

  const begin = (event: TouchEvent, source: string) => {
    // `Element`, not `HTMLElement`: a touch on a button's icon targets the SVG path.
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(ignore)) return;
    // A second finger leaves the gesture with the first.
    if (tracked && touchById(event.touches, tracked.id)) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    tracked = {
      id: touch.identifier,
      x: touch.clientX,
      y: touch.clientY,
      source,
      scrollTop: (target && scrollTopAt?.(target)) || 0,
    };
  };

  const move = (event: TouchEvent, hold: boolean) => {
    const touch = tracked && touchById(event.changedTouches, tracked.id);
    if (!tracked || !touch) return;
    const across = Math.abs(touch.clientX - tracked.x);
    const distance = touch.clientY - tracked.y;
    if (!tracked.follower) {
      if (Math.abs(distance) < SLOP) return;
      const { source, scrollTop } = tracked;
      tracked.follower =
        Math.abs(distance) < across * STEEPNESS
          ? undefined
          : start({ source, down: distance > 0, scrollTop });
      if (!tracked.follower) return void (tracked = null);
    }
    if (hold && event.cancelable) event.preventDefault();
    tracked.follower.move(distance);
  };

  const finish = (end: "end" | "cancel") => {
    const follower = tracked?.follower;
    tracked = null;
    follower?.[end]();
  };
  const release = (event: TouchEvent) => {
    // Another finger lifting is not the release.
    if (tracked && touchById(event.changedTouches, tracked.id)) finish("end");
  };
  const cancel = () => finish("cancel");

  // Whatever interrupts it has put the surfaces at rest itself.
  useMotionInterruption(() => (tracked = null));
  onBeforeUnmount(useLayerNavigation().onBeforeNavigation(cancel));

  /**
   * The listeners of one element, as props. `source` is what `start` is told; `holdScroll` keeps a
   * list under the finger still during the drag.
   */
  const listen = (source: string, { holdScroll = false } = {}) => ({
    onTouchstartPassive: (event: TouchEvent) => begin(event, source),
    [holdScroll ? "onTouchmove" : "onTouchmovePassive"]: (event: TouchEvent) =>
      move(event, holdScroll),
    onTouchendPassive: release,
    onTouchcancel: cancel,
  });
  return { listen };
}
