import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { musicStore } from "@/store";
import { useLayerNavigation } from "@/utils/navigation";
import { screenCornerRadius } from "@/utils/ui/screenCorner";
import type { DragFollower } from "@/utils/ui/verticalDrag";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";
import { usePlayerResuming } from "../playerLayer";
import { clamp, rangeProgress } from "./motionMath";
import type { PlayerMotion } from "./playerMotion";
import { miniBarElement, type useMiniBar } from "./useMiniBar";
import { FLING_VELOCITY, type useMobilePages } from "./useMobilePages";
import { sheetFade, type useSharedElements } from "./useSharedElements";

const DRAG_DAMPING_POWER = 1.05;
/** Longer than any close: only one that never ran is left to it. */
const CLOSE_FALLBACK_MS = 700;
/** The sheet's corners on a screen that does not tell its own. */
const CORNER_RADIUS = 28;
/** By here the bar's square edge is the sheet's round one, as in Material's container transform. */
const ROUNDED = 0.75;
const SCRIM_OPACITY = 0.75;

const damp = (value: number) => Math.pow(clamp(value), DRAG_DAMPING_POWER);
const undamp = (value: number) => Math.pow(value, 1 / DRAG_DAMPING_POWER);

// closeTop's router.back() lands asynchronously, and under reduced motion the animation does not
// outlast it.
const whenGone = (present: () => boolean) =>
  present()
    ? new Promise<void>((resolve) => {
        const stop = watch(present, (still) => {
          if (still) return;
          stop();
          resolve();
        });
      })
    : Promise.resolve();

/**
 * The phone player as a sheet that rises out of the mini bar and sinks back into it. Its place is the
 * `open` axis of the player's motion; this says who moves it and what follows from where it ends.
 */
export function usePlayerSheet(
  motion: PlayerMotion,
  travelling: Ref<boolean>,
  pages: ReturnType<typeof useMobilePages>,
  shared: ReturnType<typeof useSharedElements>,
  bar: ReturnType<typeof useMiniBar>,
) {
  const music = musicStore();
  const navigation = useLayerNavigation();
  const resuming = usePlayerResuming();

  const elements = {
    shell: ref<HTMLElement | null>(null),
    background: ref<HTMLElement | null>(null),
    scrim: ref<HTMLElement | null>(null),
  };
  // The screen's own radius, 0 where unknown.
  let corner = 0;
  // Android's way for a screen that collapses into a bar: the bar's own corners at one end, the
  // screen's at the other. Round from the start, they would cut the bar's artwork. On a screen that
  // does not tell its own the corners would show at the end of an opening, so there they relax to
  // square again over its last part.
  const radiusAt = (open: number) => {
    const radius = (corner || CORNER_RADIUS) * rangeProgress(open, 0, ROUNDED);
    if (corner || motion.target("open") <= 0) return radius;
    return radius * (1 - rangeProgress(open, ROUNDED, 1));
  };
  // The sheet is the whole shell (background and content), one rigid layer like the queue drawer's.
  motion.track(
    () => [elements.shell.value],
    ({ open }) => {
      if (!travelling.value) return open >= 1 ? {} : { opacity: 0 };
      const radius = `${radiusAt(open)}px`;
      return {
        transform: `translate3d(0, ${(1 - clamp(open)) * bar.lift()}px, 0)`,
        borderRadius: `${radius} ${radius} 0px 0px`,
        // Opaque, Chromium takes it to cover its corners too and leaves the scrim out there.
        opacity: 0.999,
      };
    },
  );
  // Cross-fades with the glass bar it rises from. Only the background: the artwork replaces the bar's
  // own from the first pixel, so fading the whole sheet would make it blink.
  motion.track(
    () => [elements.background.value],
    ({ open }) => ({ opacity: sheetFade(open) }),
  );
  // Dims the page behind the sheet in step with it, like a drawer's backdrop.
  motion.track(
    () => [elements.scrim.value],
    ({ open }) => ({ opacity: SCRIM_OPACITY * clamp(open) }),
  );

  /** Let go toward the bar while the store may still say open: nothing below may be touched yet. */
  const closing = ref(false);

  // Bumped by whatever takes the sheet over.
  let generation = 0;
  let settled: ((open: boolean) => void) | undefined;
  // Where the finger is, undamped: what decides a slow release.
  let released = 0;
  let closeOrigin = 1;
  let closingDrag = false;
  // The close is this sheet's own: when the store follows, there is nothing left to animate.
  let ownClose = false;
  let closeFallback: ReturnType<typeof setTimeout> | undefined;

  const answer = (open: boolean) => {
    settled?.(open);
    settled = undefined;
  };
  /** Whatever was under way is not any more. */
  const takeOver = () => {
    generation++;
    clearTimeout(closeFallback);
    answer(music.showBigPlayer);
  };

  /** Open, without having travelled. */
  const showOpen = () => {
    travelling.value = false;
    closing.value = false;
    released = 1;
    motion.jump({ open: 1 });
    shared.restSoon();
  };

  /** Back in the bar, whatever was under way. */
  const reset = () => {
    takeOver();
    travelling.value = false;
    closing.value = false;
    released = 0;
    pages.rest();
    motion.jump({ open: 0 });
    bar.release();
  };

  /** Take hold of the sheet where it is. */
  const begin = (from: "bar" | "player") => {
    takeOver();
    closing.value = false;
    released = from === "bar" ? 0 : clamp(motion.get("open"));
    closingDrag = from === "player";
    if (!travelling.value) {
      // Everything is read before the first write, so it costs no layout of its own.
      corner = screenCornerRadius();
      shared.depart();
      travelling.value = true;
    }
    motion.hold("open");
    motion.refresh();
  };

  const beginClose = () => {
    // Undo the drag's resistance, so grabbing a partially open player does not move it.
    closeOrigin = 1 - undamp(1 - clamp(motion.get("open")));
    begin("player");
  };

  const drag = (to: number) => {
    released = clamp(to);
    if (!travelling.value) return;
    motion.set("open", closingDrag ? 1 - damp(1 - released) : damp(released));
  };

  const closeLayer = () => {
    if (!music.showBigPlayer) return;
    ownClose = true;
    navigation.closePlayer();
  };

  /** Let go: to whichever end the fling or the distance says, unless told. Resolves with where. */
  const finish = (forceOpen?: boolean) =>
    new Promise<boolean>((resolve) => {
      takeOver();
      const own = generation;
      settled = resolve;
      const velocity = motion.velocity("open");
      const open =
        forceOpen ?? (Math.abs(velocity) > FLING_VELOCITY ? velocity > 0 : released >= 0.5);
      // Also when the store has already closed (back, Escape): the sheet outlives the flag.
      closing.value = !open;
      motion.settle({ open: open ? 1 : 0 }, () => {
        settled = undefined;
        if (open) {
          travelling.value = false;
          motion.refresh();
        } else {
          closeLayer();
          reset();
        }
        resolve(open);
      });
      // The page underneath and this one both answer to the store, which takes several frames; by
      // then the way is the compositor's.
      void yieldToBrowser().then(() => {
        if (own !== generation) return;
        if (!open) closeLayer();
        else if (!music.showBigPlayer) void navigation.openPlayer(miniBarElement());
      });
    });

  const openFromBar = () => {
    begin("bar");
    return finish(true);
  };
  const close = async () => {
    beginClose();
    return !(await finish(false));
  };

  /** A finger on the bar, pulling the sheet up one to one. */
  const pullUp = (): DragFollower => {
    begin("bar");
    return {
      move: (distance) => drag(-distance / (bar.lift() || window.innerHeight)),
      end: () => void finish(),
      cancel: () => void finish(false),
    };
  };
  /** A finger on the open player, pulling it down. */
  const pullDown = (): DragFollower => {
    beginClose();
    return {
      move: (distance) =>
        drag(closeOrigin - Math.max(0, distance) / (bar.lift() || window.innerHeight)),
      end: () => void finish(),
      cancel: () => void finish(true),
    };
  };

  /**
   * For a page opened from the player: retract first, so the page lands on the one underneath and
   * back returns there rather than to a parked player. True only once the player layer has really
   * left the stack; the lyrics or the queue over it leave with it (`closePlayer`).
   */
  const retract = async () => {
    if (!(await close())) return false;
    await whenGone(() => navigation.hasLayer("player"));
    return true;
  };

  watch(
    () => music.showBigPlayer,
    (open) => {
      if (open) {
        closing.value = false;
        clearTimeout(closeFallback);
        if (resuming.value) showOpen();
        else if (travelling.value) return;
        else if (motion.get("open") < 0.999) void openFromBar();
        else showOpen();
      } else if (navigation.hasLayer("player")) {
        // Buried under a page, as it is.
        takeOver();
        travelling.value = false;
        closing.value = false;
        motion.jump({ open: 1 });
        bar.release();
      } else if (ownClose) {
        ownClose = false;
      } else {
        // Back and Escape close the way a drag does: the sheet sinks into the bar with its content,
        // instead of fading where it stands.
        void close();
        closeFallback = setTimeout(() => {
          if (music.showBigPlayer) closing.value = false;
          else reset();
        }, CLOSE_FALLBACK_MS);
      }
    },
  );

  // The lyrics and the queue over the player answer for themselves (useMobilePages).
  useBackPreview(() => {
    if (navigation.current.value?.presentation !== "player" || travelling.value) return;
    beginClose();
    return {
      move: (value) => drag(closeOrigin - value * BACK_PREVIEW_DEPTH),
      cancel: () => {
        if (music.showBigPlayer) void finish(true);
      },
      commit: () => {
        if (!music.showBigPlayer) return false;
        void finish(false);
        return true;
      },
    };
  });

  onBeforeUnmount(
    navigation.onNavigationCancelled(() => {
      if (!travelling.value) return;
      ownClose = false;
      void finish(music.showBigPlayer);
    }),
  );

  useMotionInterruption(() => {
    ownClose = false;
    if (!music.showBigPlayer) return reset();
    takeOver();
    showOpen();
  });

  onMounted(() => {
    if (music.showBigPlayer) return showOpen();
    // The artwork and the texts are in the document by the first pull.
    shared.measure();
    motion.refresh();
  });
  onBeforeUnmount(takeOver);

  return {
    elements,
    /** Open and staying so: the shell takes every touch that reaches it. */
    settledOpen: computed(() => music.showBigPlayer && !closing.value),
    /** Its parts can be touched, so also on the way down. Not while the bar is still being pulled: the
     * switch restyles all of them, and that would be the pull's first frame. */
    touchable: computed(() => music.showBigPlayer || closing.value),
    openFromBar,
    pullUp,
    pullDown,
    close,
    retract,
  };
}
