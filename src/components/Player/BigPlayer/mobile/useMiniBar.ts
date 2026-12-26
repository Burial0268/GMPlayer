import { onBeforeUnmount } from "vue";
import { clamp, easeOutCubic, mix, rangeProgress } from "./motionMath";

export type MiniFrames = {
  artwork?: DOMRect;
  background?: DOMRect;
};

const BAR = "[data-mobile-player-bg]";
const ARTWORK = "[data-mobile-player-artwork]";
// What the variables reach: the bar, the tab bar and the glass behind both. On <html> they
// restyled the whole document on every frame of the transition.
const ROOTS = `${BAR}, .mobile-tab-bar, .bottom-glass`;

/** Below this much of the sheet's way the bar and the tab bar are still there, fading as it rises. */
const FADE_END = 0.3;

const radiusOf = (el: Element | null, fallback: number) => {
  const value = el ? Number.parseFloat(getComputedStyle(el).borderTopLeftRadius) : NaN;
  return Number.isFinite(value) ? value : fallback;
};

export const miniBarElement = () => document.querySelector<HTMLElement>(BAR) ?? undefined;

/**
 * The bar the player rises out of. While it does, the bar rides the sheet's edge and fades with the
 * tab bar, and gives up its artwork, title and artists to the player's own (`useSharedElements`).
 */
export function useMiniBar() {
  const written = new Map<string, string>();
  let roots: HTMLElement[] = [];
  let risen: HTMLElement | undefined;
  let rise = 0;
  let textShift = 0;

  /** One mounted since the last frame has none of the variables yet. */
  const syncRoots = () => {
    const found = [...document.querySelectorAll<HTMLElement>(ROOTS)];
    if (found.every((root) => roots.includes(root))) return;
    roots = found;
    written.clear();
  };

  const set = (name: string, value: string) => {
    if (written.get(name) === value) return;
    written.set(name, value);
    roots.forEach((root) => root.style.setProperty(`--mobile-mini-player-${name}`, value));
  };

  /**
   * The bar is the sheet's top while it lifts, instead of fading in place and leaving a new sheet to
   * appear behind it. A transform on its own element: it changes for the whole way, and a variable
   * would restyle what is under it. None at rest, where the bar's rect is what a gesture measures.
   */
  const setRise = (y: number) => {
    if (rise === y) return;
    if (!risen?.isConnected) risen = miniBarElement();
    if (!risen) return;
    rise = y;
    risen.style.transform = y ? `translate3d(0, ${y}px, 0)` : "";
  };

  /** Where one of its elements sits at rest: a gesture may already have lifted the bar. */
  const restRect = (el: Element | null | undefined) => {
    const rect = el?.getBoundingClientRect();
    return rect && rise ? new DOMRect(rect.x, rect.y - rise, rect.width, rect.height) : rect;
  };

  /** The same for a text, which also rides up inside the bar as the bar sheds its chrome. */
  const textRect = (el: Element) => {
    const { x, y, width, height } = restRect(el)!;
    return new DOMRect(x, y - textShift, width, height);
  };

  const measure = (frames?: MiniFrames) => {
    const artwork = document.querySelector(ARTWORK);
    const bar = miniBarElement() ?? null;
    return {
      artwork: frames?.artwork ?? restRect(artwork),
      background: frames?.background ?? restRect(bar),
      artworkRadius: radiusOf(artwork, 8),
      backgroundRadius: radiusOf(bar, 16),
    };
  };

  /**
   * Everything the bar sheds is a function of the progress, never a switch: a switch is a one-frame
   * cut, and the cut is what read as the bar blinking out before the sheet arrived.
   */
  const follow = (
    progress: number,
    {
      lift,
      moving,
      title,
      artists,
    }: Record<"moving" | "title" | "artists", boolean> & { lift: number },
  ) => {
    syncRoots();
    const taken = progress > 0.001 || moving;
    // Linear: the bar is seen travelling up, so the fade must not be front-loaded.
    const exit = rangeProgress(progress, 0, FADE_END);
    textShift = mix(0, -8, exit);
    set("z-index", taken && progress < FADE_END ? "2102" : "2");
    set("pointer-events", taken ? "none" : "auto");
    // .bottom-glass in Shell/BottomGlass.vue too, the glass behind both bars: it has to dissolve with them, or
    // its blur outlives them and smears the expanding artwork.
    set("ui-opacity", String(1 - exit));
    set("ui-y", `${mix(0, -4, exit)}px`);
    set("text-y", `${textShift}px`);
    // What is shared hands over to its floating element in one frame, on the exact same spot, so
    // there is never a second copy. A lyric line is not shared and fades with the bar.
    set("title-opacity", title ? "0" : "1");
    set("artists-opacity", artists ? "0" : "1");
    set("artwork-opacity", taken ? "0" : "1");
    set("bottom-y", `${mix(0, 110, easeOutCubic(exit))}%`);
    set("bottom-z-index", taken && progress < FADE_END ? "2101" : "1000");
    set("bottom-pointer-events", taken ? "none" : "auto");
    setRise(progress > 0.001 && progress < 0.999 ? -clamp(progress) * lift : 0);
  };

  /** The bar as it is without a player over it. */
  const release = () => {
    setRise(0);
    textShift = 0;
    for (const name of written.keys()) {
      roots.forEach((root) => root.style.removeProperty(`--mobile-mini-player-${name}`));
    }
    written.clear();
  };
  onBeforeUnmount(release);

  return { measure, textRect, follow, release };
}
