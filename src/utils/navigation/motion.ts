import { prefersReducedMotion } from "@/utils/ui/reducedMotion";

export const layerMotion = {
  shared: 0.42,
  artwork: 0.18,
  content: 0.22,
  decoration: 0.32,
  cardDetails: { hide: 0.12, show: 0.22, delay: 0.075 },
  /** The last stretch of `shared`, over which a source shows again under what lands on it. */
  home: { duration: 0.16, delay: 0.26 },
  page: 0.28,
  root: 0.18,
  // Between main tabs both pages are on screen: the new one comes in from its side of the tab bar,
  // the old one gives way. Shares of the page's width; the fades are over well before the slide.
  tabs: { duration: 0.3, enter: 0.6, exit: 0.2, fadeIn: 0.12, fadeOut: 0.14 },
  // The layer unfolds out of the Nav button: slow enough at first for the bar to be seen before it
  // comes down, then decelerating. Its rows cascade in `stagger` apart; exit is quicker.
  search: {
    enter: 0.55,
    exit: 0.36,
    stagger: 0.02,
    ease: [0.3, 0.1, 0.1, 1] as [number, number, number, number],
    exitEase: [0.3, 0, 0.2, 1] as [number, number, number, number],
  },
  desktop: 0.3,
  // Fade-through: the old page clears fast so the new one is not held behind it.
  desktopExit: 0.09,
  ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
  sharedEase: [0.2, 0.8, 0.2, 1] as [number, number, number, number],
  // Near-critical damping keeps full-height surfaces from bouncing past their bounds.
  settle: {
    type: "spring",
    stiffness: 420,
    damping: 38,
    mass: 0.9,
    restDelta: 0.001,
    restSpeed: 0.02,
  } as const,
};

export const motionDuration = (duration: number) => (prefersReducedMotion() ? 0 : duration);

export function cancelLayerMotion() {
  window.dispatchEvent(new Event("gmplayer-cancel-layer-motion"));
}
