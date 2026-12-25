import { animateMini } from "motion-v";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";

type Animations = ReturnType<typeof animateMini>[];

// Whole `transform`s, and power2.out as the bezier it equals: motion writes `scale` from JS and turns
// a function easing into linear(), which WebKit does not composite, and then every frame repaints
// the cover.
const PLAYER_ENTER = { duration: 0.5, ease: [1 / 3, 1, 2 / 3, 1] } as const;
const FADE_IN = { opacity: [0, 1] };
const SCALE_IN = { ...FADE_IN, transform: ["scale(0.96)", "none"] };

const enter = (
  els: Iterable<HTMLElement>,
  keyframes: Parameters<typeof animateMini>[1],
  delay: number,
): Animations =>
  Array.from(els, (el) => {
    const animation = animateMini(el, keyframes, { ...PLAYER_ENTER, delay });
    // Finishing leaves the last keyframe inline; a cancelled one never gets here.
    void animation.then(() => {
      el.style.removeProperty("opacity");
      el.style.removeProperty("transform");
    });
    return animation;
  });

/**
 * The player's contents arriving while it slides up.
 *
 * The artwork column cannot move as one: it is on its metadata's plus-lighter path to the
 * background, and an opacity or a transform on it would hold their brightening back until it
 * settles. So the picture, the controls and the handle come in each by itself.
 */
export function usePlayerEnter(
  columns: () => { left?: HTMLElement | null; right?: HTMLElement | null },
) {
  let left: Animations = [];
  let right: Animations = [];

  const stopLeft = () => {
    left.forEach((animation) => animation.cancel());
    left = [];
  };
  const stopRight = () => {
    right.forEach((animation) => animation.cancel());
    right = [];
  };
  const stop = () => {
    stopLeft();
    stopRight();
  };

  const play = () => {
    stop();
    if (prefersReducedMotion()) return;
    const { left: artwork, right: lyrics } = columns();
    if (artwork) {
      const stage = ".artwork-stage :is(.cover-stage, .record-stage, .controls)";
      left = [
        ...enter(artwork.querySelectorAll<HTMLElement>(stage), SCALE_IN, 0.15),
        ...enter(
          artwork.querySelectorAll<HTMLElement>(".player-close-handle button"),
          FADE_IN,
          0.15,
        ),
      ];
    }
    if (lyrics) right = enter([lyrics], SCALE_IN, 0.25);
  };

  return { play, stop, stopLeft, stopRight };
}
