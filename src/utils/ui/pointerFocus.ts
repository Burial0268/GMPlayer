/**
 * A control clicked with the pointer keeps no keyboard focus. Windows sends keys to the window
 * clicked last even once the cursor rests over another, so Enter or Space typed "there" pressed
 * the GMPlayer control clicked last. A click from the keyboard (`detail` 0) keeps focus. Only
 * controls a key presses are released: fields, and triggers whose menu closes on blur, keep it.
 */
const PRESSED_BY_KEYS = [
  "button",
  "a[href]",
  '[role="button"]',
  '[role="switch"]',
  '[role="checkbox"]',
  '[role="tab"]',
  '[role="menuitem"]',
].join(",");

export function installPointerFocusRelease() {
  document.addEventListener(
    "click",
    (event) => {
      if (event.detail === 0) return;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active.matches(PRESSED_BY_KEYS) &&
        active.contains(event.target as Node)
      ) {
        active.blur();
      }
    },
    true,
  );
}
