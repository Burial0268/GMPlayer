import { musicStore } from "@/store";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { touchById } from "@/utils/ui/trackedTouch";
import { miniFrames, type BigPlayerHost } from "../useBigPlayer";

const START_PX = 8;
/** px/ms, upwards: a flick opens the player however short it was. */
const FLING_VELOCITY = -0.42;

const fallbackTravel = () => Math.min(760, Math.max(460, window.innerHeight * 0.72 || 560));

/** A finger on the bar pulls the big player up; a click opens it. */
export const useBarPull = (bigPlayer: BigPlayerHost) => {
  const music = musicStore();
  let pull: {
    id: number;
    x: number;
    y: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
    /** What the finger has to cross for the player to be fully open. */
    travel: number;
    dragging: boolean;
  } | null = null;
  /** The browser still sends a click after a pull. */
  let ignoreClick = false;

  const onClick = (opens: boolean) => {
    if (ignoreClick) ignoreClick = false;
    else if (opens) void bigPlayer.openFromBar();
  };
  const allowClickSoon = () => {
    window.setTimeout(() => (ignoreClick = false), 240);
  };

  useMotionInterruption(() => {
    if (!pull) return;
    // Releasing an interrupted drag must not open a new player layer.
    ignoreClick = true;
    pull = null;
  });

  const onTouchStart = (event: TouchEvent) => {
    if (music.showBigPlayer || !music.getPlaylists[0] || !music.showPlayBar) return;
    // A second finger leaves the pull with the first.
    if (pull && touchById(event.touches, pull.id)) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    // With its code already here, it is there before the first move.
    if (!bigPlayer.instance.value) void bigPlayer.create();
    pull = {
      id: touch.identifier,
      x: touch.clientX,
      y: touch.clientY,
      lastY: touch.clientY,
      lastTime: performance.now(),
      velocityY: 0,
      travel: 0,
      dragging: false,
    };
  };

  const onTouchMove = (event: TouchEvent) => {
    const touch = pull && touchById(event.changedTouches, pull.id);
    if (!pull || !touch) return;
    const deltaX = touch.clientX - pull.x;
    const deltaY = touch.clientY - pull.y;
    const now = performance.now();
    pull.velocityY = (touch.clientY - pull.lastY) / Math.max(1, now - pull.lastTime);
    pull.lastY = touch.clientY;
    pull.lastTime = now;
    if (!pull.dragging) {
      if (Math.abs(deltaY) < START_PX) return;
      if (deltaY >= 0 || Math.abs(deltaY) < Math.abs(deltaX) * 1.15) {
        pull = null;
        return;
      }
      pull.dragging = true;
      ignoreClick = true;
      const frames = miniFrames();
      // The bar rises with the finger one to one: its distance to the screen top is the travel.
      pull.travel = frames.background?.top || fallbackTravel();
      bigPlayer.instance.value?.beginMobileInteractiveOpen(frames);
    }
    const progress = Math.min(1, Math.max(0, -deltaY / pull.travel));
    bigPlayer.instance.value?.updateMobileInteractiveProgress(progress);
  };

  const onTouchEnd = (event: TouchEvent) => {
    if (pull && !touchById(event.changedTouches, pull.id)) return;
    if (pull?.dragging) {
      bigPlayer.instance.value?.finishMobileInteractiveOpen(
        pull.velocityY < FLING_VELOCITY ? true : undefined,
      );
    }
    if (ignoreClick) allowClickSoon();
    pull = null;
  };

  const onTouchCancel = () => {
    if (pull?.dragging) bigPlayer.instance.value?.finishMobileInteractiveOpen(false);
    pull = null;
    allowClickSoon();
  };

  return { onClick, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel };
};
