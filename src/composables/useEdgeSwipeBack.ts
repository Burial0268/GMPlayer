import { onBeforeUnmount, onMounted } from "vue";
import { animateMini } from "motion-v";
import { useLayerNavigation } from "@/utils/navigation";
import { layerMotion, motionDuration } from "@/utils/navigation/motion";
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";
import { MOBILE_SHELL_MEDIA_QUERY } from "@/utils/ui/breakpoints";

const EDGE = 24; // px from the left edge where a back swipe may start
const SLOP = 10; // px before the gesture commits to an axis
const COMMIT_RATIO = 0.35; // of the viewport width
const COMMIT_VELOCITY = 0.5; // px/ms, a flick commits even when short
const FLICK_WINDOW = 100; // ms between the last move and release for the velocity to count

export interface EdgeSwipeTarget {
  /** The page to drag, or undefined while a transition owns the host. */
  page: () => HTMLElement | undefined;
  /** The page is about to move: lay the one below under it. */
  begin: (page: HTMLElement) => void;
  /** The page is back at rest without a pop. */
  end: () => void;
  /** Hand the drag to the pop animation so it continues from the finger. */
  commit: (page: HTMLElement, offset: number, style: string | null) => void;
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
        page?: HTMLElement;
        style: string | null;
        axis?: "x";
        offset: number;
        time: number;
        velocity: number;
      }
    | undefined;
  let systemBack = false;
  let settle: { page: HTMLElement; animation: ReturnType<typeof animateMini> } | undefined;

  const stopSettle = () => {
    if (!settle) return;
    settle.animation.cancel();
    settle.page.style.removeProperty("transform");
    settle = undefined;
    target.end();
  };

  const slide = (page: HTMLElement, offset: number) =>
    page.style.setProperty("transform", `translate3d(${offset}px, 0px, 0px)`);
  const springBack = (page: HTMLElement, offset: number) => {
    const animation = animateMini(
      page,
      { transform: [`translate3d(${offset}px, 0px, 0px)`, "translate3d(0px, 0px, 0px)"] },
      { duration: motionDuration(layerMotion.page), ease: layerMotion.ease },
    );
    settle = { page, animation };
    void Promise.resolve(animation).then(() => {
      if (settle?.animation === animation) stopSettle();
    });
  };

  /** Put a page under the finger back at rest at once, for whoever takes it over. */
  const dropDrag = () => {
    if (drag?.axis && drag.page) target.end();
    drag = undefined;
    stopSettle();
  };

  const down = (e: PointerEvent) => {
    if (systemBack) return;
    // A second finger leaves the swipe with the first; only a first finger starts over.
    if (drag && !e.isPrimary) return;
    drag = undefined;
    if (!mobile.matches || e.pointerType !== "touch" || e.clientX > EDGE) return;
    // Only plain pages: the player, queue and search layers own their gestures.
    if (navigation.current.value?.presentation !== "page") return;
    stopSettle();
    // A popped root page has nothing under it to reveal; it still goes back on release.
    const page = navigation.state.value.layers.length > 1 ? target.page() : undefined;
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      page,
      style: page?.getAttribute("style") ?? null,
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
      if (drag.page) target.begin(drag.page);
      drag.page?.style.setProperty("will-change", "transform");
    }
    const offset = Math.max(0, dx);
    drag.velocity = (offset - drag.offset) / Math.max(1, e.timeStamp - drag.time);
    drag.offset = offset;
    drag.time = e.timeStamp;
    if (drag.page) slide(drag.page, offset);
  };

  const release = (e: PointerEvent, cancelled: boolean) => {
    if (!drag || drag.id !== e.pointerId) return;
    const { page, style, axis, offset, time } = drag;
    // No move is reported while the finger rests, so a drag held still has no flick left in it.
    const velocity = e.timeStamp - time > FLICK_WINDOW ? 0 : drag.velocity;
    drag = undefined;
    if (!axis) return;
    page?.style.removeProperty("will-change");
    const commit =
      !cancelled &&
      offset > 0 &&
      (offset > window.innerWidth * COMMIT_RATIO || velocity > COMMIT_VELOCITY);
    if (commit) {
      if (page) target.commit(page, offset, style);
      if (navigation.closeTop()) return;
    }
    if (page) springBack(page, offset);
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
    const style = page.getAttribute("style");
    // From the left the page follows the finger; from the right it would run against it.
    const travel = window.innerWidth * (fromRight ? BACK_PREVIEW_DEPTH : 1);
    let offset = 0;
    systemBack = true;
    target.begin(page);
    page.style.setProperty("will-change", "transform");
    return {
      move: (progress) => {
        offset = progress * travel;
        slide(page, offset);
      },
      cancel: () => {
        systemBack = false;
        page.style.removeProperty("will-change");
        springBack(page, offset);
      },
      commit: () => {
        systemBack = false;
        page.style.removeProperty("will-change");
        target.commit(page, offset, style);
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
