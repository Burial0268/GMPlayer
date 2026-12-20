/**
 * Keyboard focus follows the keyboard. A focused control answers Enter and Space, and Windows sends
 * keys to the window clicked last even once the cursor rests over another, so a control that held
 * focus after a click, or got it from code (a layer opening on its first control, focus handed
 * back to the opener on close), was pressed again by keys meant for another window or for the
 * play/pause shortcut (the mini artwork reopened the player).
 *
 * So a pointer click releases the focus it gave, and code puts focus on anything but a field only
 * while the user moves through the page with Tab. Keyboard clicks (`detail` 0) keep focus.
 */
const FIELD = [
  "textarea",
  "select",
  "[contenteditable='']",
  "[contenteditable='true']",
  "input:not([type])",
  ...["text", "search", "email", "url", "tel", "password", "number"].map(
    (type) => `input[type='${type}']`,
  ),
].join(",");
/** naive's select trigger and menu close when they lose focus. */
const CLOSES_ON_BLUR = ".n-base-selection, .n-base-select-menu";

let tabbing = false;

/** Whether code may move focus onto `element`: a field always, anything else only while tabbing. */
export const mayTakeFocus = (element: Element) => tabbing || element.matches(FIELD);

export function installPointerFocusRelease() {
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Tab") tabbing = true;
    },
    true,
  );
  document.addEventListener("pointerdown", () => (tabbing = false), true);
  document.addEventListener(
    "click",
    (event) => {
      if (event.detail === 0) return;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        active.contains(event.target as Node) &&
        !active.matches(FIELD) &&
        !active.closest(CLOSES_ON_BLUR)
      ) {
        active.blur();
      }
    },
    true,
  );
}
