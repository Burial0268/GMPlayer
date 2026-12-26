import { nextTick } from "vue";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";

/** Every card and list row, and what asks for it (`data-glide`). */
const GLIDERS = "[data-navigation-identity], [data-glide]";
const TIMING = { duration: 300, easing: "cubic-bezier(0.4, 0, 0.2, 1)" }; // --ease-in-out

let run = 0;
let running: Animation[] = [];

/**
 * Carries the cards in view from where they are drawn now to where the layout about to be rendered
 * puts them. The page is laid out once and the cards move on the compositor; easing its width
 * instead repainted all of it on every frame (27-33 fps against 55-65 on a 240 Hz Mac).
 *
 * False for a page without cards: full-width rows cannot be scaled without stretching their text,
 * and are cheap enough to follow an eased width.
 */
export function glideCards(root: HTMLElement): boolean {
  const token = ++run;
  if (prefersReducedMotion()) return false;
  const cards = [...root.querySelectorAll<HTMLElement>(GLIDERS)].filter(
    (el) => !el.parentElement?.closest(GLIDERS),
  );
  const from = cards.map((el) => el.getBoundingClientRect());
  const pageWidth = root.getBoundingClientRect().width;
  if (!from.some((box) => box.width && box.width < pageWidth * 0.8)) return false;

  const play = () => {
    if (token !== run) return;
    const elapsed = running[0]?.currentTime ?? 0;
    running.forEach((animation) => animation.cancel());
    const to = cards.map((el) => el.getBoundingClientRect());
    running = cards.flatMap((el, i) => {
      const [a, b] = [from[i], to[i]];
      const inView = Math.max(a.bottom, b.bottom) > 0 && Math.min(a.top, b.top) < innerHeight;
      if (!inView || !a.width || !b.width) return [];
      const ratio = a.width / b.width;
      const sameShape = Math.abs((ratio * b.height) / a.height - 1) < 0.25;
      const scale = sameShape ? ratio : 1;
      const x = a.x - b.x - (b.width * (1 - scale)) / 2;
      const y = a.y - b.y - (b.height * (1 - scale)) / 2;
      if (scale === 1 && !x && !y) return [];
      const animation = el.animate(
        // A new shape in a new column would cross the page's edge on its way.
        sameShape || !x
          ? { transform: [`translate(${x}px, ${y}px) scale(${scale})`, "none"] }
          : { opacity: [0, 1] },
        TIMING,
      );
      animation.currentTime = elapsed;
      return [animation];
    });
  };
  void nextTick(() => {
    play();
    // Home's masonry and the banner follow the new width a frame late; aim again once they have.
    requestAnimationFrame(() => requestAnimationFrame(play));
  });
  return true;
}
