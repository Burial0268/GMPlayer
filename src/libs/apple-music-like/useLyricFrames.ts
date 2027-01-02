import { onBeforeUnmount, watch, type ShallowRef } from "vue";
import type { DomLyricPlayer } from "@applemusic-like-lyrics/core";

/** Frames go on for this long once nothing moves: a wheel or a fling lays out again in a moment. */
const LINGER_MS = 200;
/** How often AMLL is given the time while they rest, which is what it gets at 60 Hz. */
const CHECK_MS = 16;
/**
 * They are back this long before the lines change, so that falls on the frame it always did. More
 * than lies between two times the store or the bridge tells, so a longer way is a jump.
 */
const AHEAD_MS = 250;

/**
 * The frame loop of an AMLL view. It rests while nothing in the view moves (paused, or between two
 * lines not lit by word), since asking for a frame makes the page render one. AMLL's `calcLayout`
 * starts it again: what the next frame is to show has to go through that.
 */
export function useLyricFrames(
  player: ShallowRef<DomLyricPlayer | undefined>,
  view: {
    /** Out of sight the loop never rests: it goes on until `draw` ends it. */
    shown: () => boolean;
    /** Gives AMLL the time. False if that stands still until the next layout. */
    sync: () => boolean;
    /** The time in ms from what is reactive, which hears of a seek at once. */
    told: () => number;
    /** One frame. False ends the loop until a layout or `start`. */
    draw: (delta: number, now: number) => boolean;
  },
) {
  let frame = 0;
  let check = 0;
  let last = -1;
  let interval = 0;
  let stopped = false;
  let stillSince = -1;

  const rests = () => view.shown() && (player.value?.stillFor() ?? 0) > AHEAD_MS;

  const cancel = () => {
    cancelAnimationFrame(frame);
    clearTimeout(check);
    frame = check = 0;
  };

  const run = (now: number) => {
    // After a stop, one frame's time: the springs start as they do in a loop that never stopped.
    const delta = stopped ? interval : last < 0 ? 0 : now - last;
    stopped = false;
    last = now;
    frame = requestAnimationFrame(run);
    if (!player.value || !view.draw(delta, now)) {
      cancel();
      stopped = true;
      return;
    }
    const still = rests();
    // The shortest one while still, so a late frame does not become a jump.
    interval = still && interval ? Math.min(interval, delta) : delta;
    if (!still) stillSince = -1;
    else if (stillSince < 0) stillSince = now;
    else if (now - stillSince > LINGER_MS) {
      cancel();
      stopped = true;
      stillSince = -1;
      watchTime();
    }
  };

  const wake = () => {
    if (frame) return;
    clearTimeout(check);
    check = 0;
    frame = requestAnimationFrame(run);
  };

  /** AMLL tells a seek by how far the time went since it was last given, so it goes on getting it. */
  const watchTime = () => {
    check = window.setTimeout(() => {
      // A hidden page draws nothing and is given nothing either.
      if (document.visibilityState !== "visible" || !rests()) return wake();
      if (view.sync() && !frame) watchTime();
    }, CHECK_MS);
  };

  // A jump shows in the next frame, not after the next check.
  watch(view.told, (time, before) => {
    if (time < before || time - before > AHEAD_MS) wake();
  });

  onBeforeUnmount(() => {
    cancel();
    if (player.value) player.value.onUnsettled = undefined;
  });

  return {
    wake,
    start: () => {
      if (player.value) player.value.onUnsettled = wake;
      cancel();
      frame = requestAnimationFrame(run);
    },
  };
}
