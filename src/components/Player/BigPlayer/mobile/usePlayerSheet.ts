import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";
import { animate, useMotionValue, useTransform } from "motion-v";
import { BACK_PREVIEW_DEPTH, useBackPreview } from "@/composables/useBackPreview";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { musicStore } from "@/store";
import { useLayerNavigation } from "@/utils/navigation";
import { layerMotion } from "@/utils/navigation/motion";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { screenCornerRadius } from "@/utils/ui/screenCorner";
import { usePlayerResuming } from "../playerLayer";
import { clamp, easeOutCubic, mix, rangeProgress } from "./motionMath";
import { miniBarElement, type MiniFrames, type useMiniBar } from "./useMiniBar";
import { FLING_VELOCITY, type useMobilePages } from "./useMobilePages";
import { SHEET_FADE_END, type useSharedElements } from "./useSharedElements";

// One spring drives everything. The sheet (offset, corners, fade) and the artwork ride the whole
// way and the content is carried by the sheet; only a few things get a window, and each window
// opens while something is already moving.
//
// What can be on screen while the sheet is still low — the handle on its top edge, and in layer 2
// the compact title row and the lyrics — sits exactly where the mini bar is carried, so it waits
// for the bar to be nearly gone (useMiniBar) and two sets of text never share a spot; the handle
// goes first. Layer 1's info and controls start below the screen edge and need no window.
const HANDLE_REVEAL = [0.25, 0.45] as const;
const CONTENT_REVEAL = [0.3, 0.55] as const;
const CONTENT_READY = 0.94;
const PEAK_RADIUS = 28;
const CORNERS_SETTLE = 0.7;
const SCRIM_OPACITY = 0.75;
const DRAG_DAMPING_POWER = 1.05;
/** Longer than any close: only one that never ran is left to it. */
const CLOSE_FALLBACK_MS = 700;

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
 * The phone player as a sheet that rises out of the mini bar and sinks back into it. `progress`
 * (0 bar, 1 open) is the one source of truth: offset, fade, corners, scrim and every reveal are
 * derived from it, so nothing is pushed or reset per frame and an interrupted gesture cannot leave
 * a stale offset behind.
 */
export function usePlayerSheet(
  travelling: Ref<boolean>,
  pages: ReturnType<typeof useMobilePages>,
  shared: ReturnType<typeof useSharedElements>,
  bar: ReturnType<typeof useMiniBar>,
) {
  const music = musicStore();
  const navigation = useLayerNavigation();
  const resuming = usePlayerResuming();

  const progress = useMotionValue(0);
  // How far below its open place the closed sheet sits: the bar's top edge. Measured per gesture; it
  // only scales (1 - progress), so it is irrelevant once the player is open.
  const lift = useMotionValue(0);
  const barRadius = useMotionValue(12);
  // The screen's own radius, 0 where unknown.
  const screenRadius = useMotionValue(0);

  const offsetAt = (value: number) => (1 - clamp(value)) * lift.get();
  const reveal = ([from, to]: readonly [number, number]) =>
    useTransform(() => rangeProgress(progress.get(), from, to));

  // Corners swell to the screen's own while the sheet rises and keep them until it arrives; where
  // those are unknown they relax to square instead. Read both radii before any return.
  const corners = useTransform(() => {
    const value = clamp(progress.get());
    const screen = screenRadius.get();
    const swelling = mix(
      barRadius.get(),
      screen || PEAK_RADIUS,
      easeOutCubic(rangeProgress(value, 0, 0.3)),
    );
    // Square at rest, where the screen hides them: the open player repaints under this clip.
    if (screen) return value < 1 ? swelling : 0;
    return mix(swelling, 0, rangeProgress(value, CORNERS_SETTLE, 1));
  });
  // The sheet is the whole shell (background + content), one rigid layer like the queue drawer's.
  const shellStyle = {
    y: useTransform(() => offsetAt(progress.get())),
    borderTopLeftRadius: corners,
    borderTopRightRadius: corners,
  };
  // Cross-fades with the glass bar it rises from. Only the background: the artwork replaces the
  // bar's own from the first pixel, so fading the whole sheet would make it blink.
  const backgroundStyle = {
    opacity: useTransform(() => easeOutCubic(rangeProgress(progress.get(), 0, SHEET_FADE_END))),
  };
  // Dims the page behind the sheet in step with it, like a drawer's backdrop.
  const scrimStyle = { opacity: useTransform(() => SCRIM_OPACITY * clamp(progress.get())) };
  const handleStyle = { opacity: reveal(HANDLE_REVEAL) };
  const contentStyle = { opacity: reveal(CONTENT_REVEAL) };
  const headerStyle = { opacity: contentStyle.opacity, y: shared.headerY };

  /** From the earliest window on: the content can show. */
  const contentShown = ref(false);
  const contentReady = ref(false);
  /** Let go toward the bar while the store may still say open: nothing below may be touched yet. */
  const closing = ref(false);

  let animation: ReturnType<typeof animate> | undefined;
  // Bumped by whatever takes the sheet over, so that a gesture still preparing gives up.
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
  const stopAnimation = () => {
    animation?.stop();
    animation = undefined;
  };

  /** What follows the progress outside the sheet's own styles. */
  const follow = (value = progress.get()) => {
    const at = clamp(value);
    contentShown.value = at >= HANDLE_REVEAL[0];
    contentReady.value = at >= CONTENT_READY;
    bar.follow(at, {
      lift: lift.get(),
      moving: travelling.value || music.showBigPlayer,
      title: shared.texts.name.metrics.value !== null,
      artists: shared.texts.artists.metrics.value !== null,
    });
    shared.travel(at, offsetAt(at), lift.get());
  };
  const stopFollowing = progress.on("change", follow);

  /** Open, without having travelled. */
  const showOpen = () => {
    progress.set(1);
    follow();
    shared.restSoon();
  };

  /** Back in the bar, whatever was under way. */
  const reset = () => {
    generation++;
    answer(false);
    stopAnimation();
    clearTimeout(closeFallback);
    travelling.value = false;
    closing.value = false;
    released = 0;
    shared.leave();
    progress.set(0);
    contentShown.value = false;
    contentReady.value = false;
    pages.rest();
    bar.release();
  };

  /** Take hold of the sheet where it is. False once something else has taken it over. */
  const begin = async (from: "bar" | "player", frames?: MiniFrames) => {
    const underWay = travelling.value && shared.onTheWay();
    const gesture = ++generation;
    answer(music.showBigPlayer);
    stopAnimation();
    shared.stop();
    released = from === "bar" ? 0 : clamp(progress.get());
    closingDrag = from === "player";
    if (from === "bar") {
      contentShown.value = false;
      contentReady.value = false;
      shared.artworkReady.value = false;
    }
    travelling.value = true;
    closing.value = false;
    clearTimeout(closeFallback);
    if (!underWay) {
      shared.arrive();
      // At once: how far a finger moves the sheet depends on it.
      const mini = bar.measure(frames);
      if (mini.background) {
        lift.set(mini.background.top);
        barRadius.set(mini.backgroundRadius || 12);
        screenRadius.set(screenCornerRadius());
      }
    }
    progress.jump(released);
    await nextTick();
    if (gesture !== generation) return false;
    // A drag has already moved by the next frame, so the artwork and the texts follow the finger
    // from the first painted one; measuring again below only refreshes the numbers.
    if (!underWay) shared.depart(from, frames);
    follow();

    await nextTick();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (gesture !== generation) return false;
    if (!underWay) shared.measureJourney(frames);
    follow();
    return true;
  };

  const beginClose = () => {
    // Undo the drag's resistance, so grabbing a partially open player does not move it.
    closeOrigin = 1 - undamp(1 - clamp(progress.get()));
    return begin("player");
  };

  const drag = (to: number) => {
    released = clamp(to);
    if (!travelling.value) return;
    progress.set(closingDrag ? 1 - damp(1 - released) : damp(released));
  };

  const animateTo = (target: 0 | 1, onComplete: () => void) => {
    stopAnimation();
    if (prefersReducedMotion()) {
      progress.set(target);
      return onComplete();
    }
    const mine = animate(progress, target, {
      ...layerMotion.settle,
      onComplete: () => {
        if (animation !== mine) return;
        animation = undefined;
        onComplete();
      },
    });
    animation = mine;
  };

  const closeLayer = () => {
    if (!music.showBigPlayer) return;
    ownClose = true;
    navigation.closePlayer();
  };

  /** Let go: to whichever end the fling or the distance says, unless told. Resolves with where. */
  const finish = (forceOpen?: boolean) =>
    new Promise<boolean>((resolve) => {
      answer(music.showBigPlayer);
      settled = resolve;
      const velocity = progress.getVelocity();
      const open =
        forceOpen ?? (Math.abs(velocity) > FLING_VELOCITY ? velocity > 0 : released >= 0.5);
      // Also when the store has already closed (back, Escape): the sheet outlives the flag.
      closing.value = !open;
      if (open) {
        clearTimeout(closeFallback);
        if (!music.showBigPlayer) void navigation.openPlayer(miniBarElement());
      } else {
        closeLayer();
      }
      animateTo(open ? 1 : 0, () => {
        if (open) {
          travelling.value = false;
          shared.arrive();
          // What the gesture left short of its slot goes the rest of the way instead of snapping.
          shared.rest({ glide: true });
          follow();
        } else {
          closeLayer();
          reset();
        }
        resolve(open);
      });
    });

  const openFromBar = async (frames?: MiniFrames) => (await begin("bar", frames)) && finish(true);
  const close = async () => (await beginClose()) && !(await finish(false));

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
        else if (progress.get() < 0.999) void openFromBar();
        else showOpen();
      } else if (navigation.hasLayer("player")) {
        // Buried under a page, as it is.
        generation++;
        answer(false);
        stopAnimation();
        clearTimeout(closeFallback);
        travelling.value = false;
        closing.value = false;
        shared.arrive();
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
    void beginClose();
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
      generation++;
      ownClose = false;
      void finish(music.showBigPlayer);
    }),
  );

  useMotionInterruption(() => {
    ownClose = false;
    if (!music.showBigPlayer) return reset();
    generation++;
    answer(true);
    stopAnimation();
    clearTimeout(closeFallback);
    shared.stop();
    shared.arrive();
    released = 1;
    travelling.value = false;
    closing.value = false;
    showOpen();
  });

  onMounted(() => {
    if (music.showBigPlayer) showOpen();
  });
  onBeforeUnmount(() => {
    generation++;
    answer(music.showBigPlayer);
    stopAnimation();
    stopFollowing();
    clearTimeout(closeFallback);
  });

  return {
    shellStyle,
    backgroundStyle,
    scrimStyle,
    handleStyle,
    contentStyle,
    headerStyle,
    contentShown,
    contentReady,
    /** Open and staying so: the shell takes every touch that reaches it. */
    settledOpen: computed(() => music.showBigPlayer && !closing.value),
    openFromBar,
    beginOpen: (frames?: MiniFrames) => begin("bar", frames),
    drag,
    beginClose,
    /** Down by this many pixels since `beginClose`: one to one, like the queue drawer. */
    dragClosed: (distance: number) =>
      drag(closeOrigin - distance / (lift.get() || window.innerHeight * 0.72)),
    finish,
    close,
    retract,
  };
}
