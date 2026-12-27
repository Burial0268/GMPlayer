import { animateMini } from "motion-v";
import { layerMotion } from "./motion";
import { rectOf, type SurfaceRect } from "./sources";

type Keyframes = Parameters<typeof animateMini>[1];
type Ease = "linear" | [number, number, number, number];

/** Moves a box laid out at the top left of `origin` to `rect`. */
export const placeAt = (rect: SurfaceRect, origin: SurfaceRect) =>
  `translate3d(${rect.x - origin.x}px, ${rect.y - origin.y}px, 0)`;

/** All that one transition animates, overrides and lays over the pages. `end` undoes it, once. */
export function createMotionScope(host: HTMLElement, complete: () => void) {
  const hostRect = rectOf(host);
  const styles = new Map<HTMLElement, Map<string, { value: string; priority: string }>>();
  const cleanups: (() => void)[] = [];
  const animations: ReturnType<typeof animateMini>[] = [];
  let ended = false;

  const save = (element: HTMLElement, properties: string[]) => {
    if (!styles.has(element)) styles.set(element, new Map());
    const saved = styles.get(element)!;
    for (const property of properties) {
      const name = property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      if (!saved.has(name))
        saved.set(name, {
          value: element.style.getPropertyValue(name),
          priority: element.style.getPropertyPriority(name),
        });
    }
  };

  const override = (element: HTMLElement, style: Partial<CSSStyleDeclaration>) => {
    save(element, Object.keys(style));
    Object.assign(element.style, style);
  };

  const animate = (
    element: HTMLElement,
    keyframes: Keyframes,
    duration: number,
    { delay = 0, ease = layerMotion.ease }: { delay?: number; ease?: Ease } = {},
  ) => {
    save(element, Object.keys(keyframes));
    animations.push(animateMini(element, keyframes, { duration, delay, ease }));
  };

  /** Moves what travels between a source and its page: all of it on one curve. */
  const fly = (element: HTMLElement, keyframes: Keyframes) =>
    animate(element, keyframes, layerMotion.shared, { ease: layerMotion.sharedEase });

  /** A stand-in over the pages, or inside another one that lies at `rect`. Reads no layout. */
  const proxy = (
    className: string,
    rect: SurfaceRect,
    zIndex = "4",
    container?: { element: HTMLElement; rect: SurfaceRect },
  ) => {
    const element = document.createElement("div");
    element.className = className;
    element.setAttribute("aria-hidden", "true");
    Object.assign(element.style, {
      position: "absolute",
      left: "0",
      top: "0",
      margin: "0",
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      transform: placeAt(rect, container?.rect ?? hostRect),
      pointerEvents: "none",
      zIndex,
      contain: "layout paint style",
    });
    (container?.element ?? host).append(element);
    cleanups.push(() => element.remove());
    return element;
  };

  /** Marks an element for the styles that hide what a stand-in shows. */
  const mark = (element: HTMLElement, name: string) => {
    element.dataset[name] = "";
    cleanups.push(() => {
      delete element.dataset[name];
    });
  };

  const end = () => {
    if (ended) return;
    ended = true;
    animations.forEach((animation) => animation.cancel());
    styles.forEach((properties, element) => {
      for (const [name, { value, priority }] of properties) {
        if (value) element.style.setProperty(name, value, priority);
        else element.style.removeProperty(name);
      }
    });
    cleanups.forEach((fn) => fn());
    complete();
  };

  return {
    hostRect,
    override,
    animate,
    fly,
    proxy,
    mark,
    onEnd: (fn: () => void) => void cleanups.push(fn),
    end,
    endWhenDone: () =>
      void Promise.all(animations.map((animation) => Promise.resolve(animation))).then(end),
    get ended() {
      return ended;
    },
  };
}

export type MotionScope = ReturnType<typeof createMotionScope>;
