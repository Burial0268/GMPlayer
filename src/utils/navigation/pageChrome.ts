import { ref } from "vue";

/**
 * The back control lives in the fixed nav, not in the page, yet it belongs to the page: under a back
 * gesture it travels with it, and stays until the page has left. Nav's `<Transition>` hands its
 * `done` here while a gesture holds the control.
 */
let current: HTMLElement | null = null;

/** A page under a back gesture: held by the finger, then leaving. What floats over it steps aside. */
export const pageHold = ref<"held" | "leaving">();
const held = new Map<HTMLElement, (() => void) | undefined>();

export const setPageChrome = (element: HTMLElement | null) => void (current = element);

export function holdPageChrome() {
  const element = current;
  if (!element) return;
  const style = element.getAttribute("style");
  held.set(element, undefined);
  return {
    element,
    release: () => {
      if (!held.has(element)) return;
      const done = held.get(element);
      held.delete(element);
      if (style === null) element.removeAttribute("style");
      else element.setAttribute("style", style);
      done?.();
    },
  };
}

/** Whether a gesture keeps the leaving control on screen; if so it calls `done` later. */
export function deferPageChromeLeave(element: HTMLElement, done: () => void) {
  if (!held.has(element)) return false;
  held.set(element, done);
  return true;
}

export const isPageChromeHeld = () => held.size > 0;
