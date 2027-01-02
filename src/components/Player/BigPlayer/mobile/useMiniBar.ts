import { onBeforeUnmount } from "vue";
import { clamp, easeOutCubic, rangeProgress } from "./motionMath";
import type { PlayerMotion } from "./playerMotion";
import { sheetFade } from "./useSharedElements";

const BAR = "[data-mobile-player-bg]";
const ARTWORK = "[data-mobile-player-artwork]";
const PROGRESS = "[data-mobile-player-progress]";
const TAB_BAR = ".mobile-tab-bar";

/** Below this much of the sheet's way the bar and the tab bar are still there, fading as it rises. */
const FADE_END = 0.3;

const query = (selector: string) => document.querySelector<HTMLElement>(selector);
export const miniBarElement = () => query(BAR) ?? undefined;

/**
 * The bar the player rises out of. While it does, the bar is the sheet's top edge, instead of fading
 * in place and leaving a new sheet to appear behind it, and it gives up what the player's own
 * artwork and texts take over (`useSharedElements`; the styles are in PlayerBar).
 */
export function useMiniBar(motion: PlayerMotion) {
  /** How far the bar's top is below the screen's. */
  let lift = 0;
  let taken = false;

  const exit = (open: number) => rangeProgress(open, 0, FADE_END);
  motion.track(
    () => [query(BAR)],
    ({ open }) =>
      taken
        ? {
            // Linear: the bar is seen travelling up, so the fade must not be front-loaded.
            opacity: 1 - exit(open),
            transform: `translate3d(0, ${-clamp(open) * lift}px, 0)`,
          }
        : {},
  );
  // Its line runs from edge to edge, so it goes as the sheet's round edge comes, or its ends would
  // hang in the air over the corners.
  motion.track(
    () => [query(PROGRESS)],
    ({ open }) => (taken ? { opacity: 1 - sheetFade(open) } : {}),
  );
  motion.track(
    () => [query(TAB_BAR)],
    ({ open }) =>
      taken ? { transform: `translate3d(0, ${110 * easeOutCubic(exit(open))}%, 0)` } : {},
  );
  // The glass behind both has to dissolve with them, or its blur outlives them and smears the artwork.
  motion.track(
    () => [query(".bottom-glass")],
    ({ open }) => (taken ? { opacity: 1 - exit(open) } : {}),
  );

  /** Where one of its elements is at rest: a gesture may already have lifted the bar. */
  const restRect = (element: Element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    const bar = query(BAR);
    const risen = bar && taken ? new DOMMatrix(getComputedStyle(bar).transform).m42 : 0;
    return new DOMRect(x, y - risen, width, height);
  };

  /** The bar's parts on screen, or nothing where there is no bar. */
  const measure = () => {
    const bar = query(BAR);
    const artwork = query(ARTWORK);
    if (!bar || !artwork) return;
    lift = restRect(bar).top;
    return {
      artwork: restRect(artwork),
      radius: Number.parseFloat(getComputedStyle(artwork).borderTopLeftRadius) || 8,
    };
  };

  /** The player takes these of its texts over, on the exact same spot: never a second copy. */
  const take = (texts: string[]) => {
    taken = true;
    for (const selector of [BAR, TAB_BAR]) {
      const element = query(selector);
      if (element) element.dataset.lifted = texts.join(" ");
    }
  };

  /** The bar as it is without a player over it. */
  const release = () => {
    if (!taken) return;
    taken = false;
    for (const selector of [BAR, TAB_BAR]) delete query(selector)?.dataset.lifted;
    motion.refresh();
  };
  onBeforeUnmount(release);

  return { measure, restRect, take, release, lift: () => lift };
}
