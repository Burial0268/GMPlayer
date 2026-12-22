import { onBeforeUnmount, onMounted } from "vue";
import { useLayerNavigation } from "@/utils/navigation";
import { predictivePose, type BackSurface } from "@/utils/navigation/backSurface";
import { useBackPreview } from "@/composables/useBackPreview";
import { MOBILE_SHELL_MEDIA_QUERY } from "@/utils/ui/breakpoints";

const EDGE = 24; // px from the left edge where a back swipe may start
const SLOP = 10; // px before the gesture commits to an axis
const COMMIT_RATIO = 0.35; // of the viewport width
const COMMIT_VELOCITY = 0.5; // px/ms, a flick commits even when short
const FLICK_WINDOW = 100; // ms between the last move and release for the velocity to count

export interface EdgeSwipeTarget {
  /** The page to drag. Finishes a transition still running; undefined if the page is not up yet. */
  page: () => HTMLElement | undefined;
  /**
   * The page is about to move: lay the one below under it. `card` shrinks instead of sliding, and
   * so does a page that has a card to go back to.
   */
  begin: (page: HTMLElement, options: { card: boolean; fromRight: boolean }) => BackSurface;
  /** The page is back at rest without a pop. */
  end: () => void;
  /** Hand the surface to the pop animation so it continues from the finger. */
  commit: () => void;
}

/**
 * iOS/Android-style edge swipe → pop one page layer. The page follows the finger and the pop
 * continues from where it was released; a short, slow drag springs back. Horizontal panning is
 * left to us by `touch-action: pan-y` on the page host, so these listeners stay passive.
 */
export function useEdgeSwipeBack(target: EdgeSwipeTarget) {
  const navigation = useLayerNavigation();
  const mobile = window.matchMedia(MOBILE_SHELL_MEDIA_QUERY);
  let drag:
    | {
        id: number;
        x: number;
        y: number;
        surface?: BackSurface;
        axis?: "x";
        offset: number;
        time: number;
        velocity: number;
      }
    | undefined;
  let systemBack = false;
  let settling: BackSurface | undefined;

  const stopSettle = () => {
    if (!settling) return;
    settling = undefined;
    target.end();
  };
  const springBack = (surface: BackSurface) => {
    settling = surface;
    void surface.settle().then(() => {
      if (settling === surface) stopSettle();
    });
  };

  /** Put a page under the finger back at rest at once, for whoever takes it over. */
  const dropDrag = () => {
    if (drag?.surface) target.end();
    drag = undefined;
    stopSettle();
  };

  const down = (e: PointerEvent) => {
    if (systemBack) return;
    // The next touch may be a scroll, which the page's return to rest would hold back.
    stopSettle();
    // A second finger leaves the swipe with the first; only a first finger starts over.
    if (drag && !e.isPrimary) return;
    drag = undefined;
    if (!mobile.matches || e.pointerType !== "touch" || e.clientX > EDGE) return;
    // Only plain pages: the player, queue and search layers own their gestures.
    if (navigation.current.value?.presentation !== "page") return;
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      offset: 0,
      time: e.timeStamp,
      velocity: 0,
    };
  };

  const move = (e: PointerEvent) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    if (!drag.axis) {
      const dy = Math.abs(e.clientY - drag.y);
      if (Math.max(dx, dy) < SLOP) return;
      if (dx < dy * 1.5) return void (drag = undefined);
      drag.axis = "x";
      // A popped root page has nothing under it to reveal; it still goes back on release.
      const page = navigation.state.value.layers.length > 1 ? target.page() : undefined;
      if (page) drag.surface = target.begin(page, { card: false, fromRight: false });
    }
    const offset = Math.max(0, dx);
    drag.velocity = (offset - drag.offset) / Math.max(1, e.timeStamp - drag.time);
    drag.offset = offset;
    drag.time = e.timeStamp;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    drag.surface?.paint(
      drag.surface.card
        ? predictivePose({ x: offset, y: e.clientY - drag.y }, false, viewport)
        : { x: offset, y: 0, scale: 1, radius: 0 },
    );
  };

  const release = (e: PointerEvent, cancelled: boolean) => {
    if (!drag || drag.id !== e.pointerId) return;
    const { surface, axis, offset, time } = drag;
    // No move is reported while the finger rests, so a drag held still has no flick left in it.
    const velocity = e.timeStamp - time > FLICK_WINDOW ? 0 : drag.velocity;
    drag = undefined;
    if (!axis) return;
    const commit =
      !cancelled &&
      offset > 0 &&
      (offset > window.innerWidth * COMMIT_RATIO || velocity > COMMIT_VELOCITY);
    if (commit) {
      if (surface) target.commit();
      if (navigation.closeTop()) return;
    }
    if (surface) springBack(surface);
  };
  const up = (e: PointerEvent) => release(e, false);
  const cancel = (e: PointerEvent) => release(e, true);

  // Android's own back gesture starts on the same edge and cancels the pointer once it is sure. It
  // may already have dragged the page a little, so the system's progress takes over from here.
  useBackPreview(({ fromRight }) => {
    if (!mobile.matches || navigation.current.value?.presentation !== "page") return;
    if (navigation.state.value.layers.length < 2) return;
    dropDrag();
    const page = target.page();
    if (!page) return;
    systemBack = true;
    const surface = target.begin(page, { card: true, fromRight });
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    return {
      // Three-button and older systems report no finger; progress stands in for it.
      move: (progress, finger = { x: progress * viewport.width * 0.7, y: 0 }) =>
        surface.paint(predictivePose(finger, fromRight, viewport)),
      cancel: () => {
        systemBack = false;
        springBack(surface);
      },
      commit: () => {
        systemBack = false;
        target.commit();
      },
    };
  });

  // Any other navigation takes the page as it rests, not where a finger left it.
  const stopBefore = navigation.onBeforeNavigation(dropDrag);

  onMounted(() => {
    window.addEventListener("pointerdown", down, { passive: true });
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerup", up, { passive: true });
    window.addEventListener("pointercancel", cancel, { passive: true });
  });
  onBeforeUnmount(() => {
    stopBefore();
    dropDrag();
    window.removeEventListener("pointerdown", down);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
  });
}
