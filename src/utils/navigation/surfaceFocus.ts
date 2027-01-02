import type { AppLayer } from "./layers";

const FOCUSABLE = "button, a[href], input, textarea, select, [tabindex]:not([tabindex='-1'])";

const rendered = (element: HTMLElement) => element.getClientRects().length > 0;
const live = (element: HTMLElement) => !element.closest("[inert], [hidden]") && rendered(element);

/** The element a layer over the page is drawn in, once it is up. */
export function surfaceOf(layer?: AppLayer): HTMLElement | undefined {
  if (!layer || layer.presentation === "page") return;
  const selector =
    layer.presentation === "queue-floating"
      ? ".playlist-sheet-layer, .queue-popover"
      : `[data-navigation-layer='${layer.presentation}']`;
  return [...document.querySelectorAll<HTMLElement>(selector)].find(
    (element) => rendered(element) && getComputedStyle(element).visibility !== "hidden",
  );
}

/** What keeps focus inside itself while that surface is on top, if anything does. */
export function modalOf(
  surface: HTMLElement | undefined,
  presentation: AppLayer["presentation"] | undefined,
  mobile: boolean,
): HTMLElement | undefined {
  // The player's queue and lyrics share the player's controls and modal boundary, on mobile too:
  // there they sit under the player's header, above its controls.
  if (presentation === "queue-player" || presentation === "lyrics-player")
    return surface?.closest<HTMLElement>("[data-navigation-layer='player']") ?? undefined;
  if (!mobile && presentation === "queue-floating") return;
  return surface;
}

const focusableIn = (surface: HTMLElement) =>
  [...surface.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => live(element) && !element.matches(":disabled"),
  );

/**
 * Where focus starts. `[autofocus]` lets a surface name its own start, e.g. a container that should
 * take focus without drawing a ring on its first control. Leaving overlays are skipped, so closing a
 * child layer never focuses it mid-fade.
 */
export function firstFocusIn(surface: HTMLElement): HTMLElement {
  const first = (selector: string) =>
    [...surface.querySelectorAll<HTMLElement>(selector)].find(live);
  return first("[autofocus]") ?? first("input") ?? focusableIn(surface)[0] ?? surface;
}

/** Tab from the last control goes to the first, and Shift+Tab the other way. */
export function keepTabIn(
  surface: HTMLElement,
  event: KeyboardEvent,
  items = focusableIn(surface),
) {
  const [edge, target] = event.shiftKey ? [items[0], items.at(-1)] : [items.at(-1), items[0]];
  const focused = document.activeElement;
  if (focused !== (edge ?? surface) && surface.contains(focused)) return;
  event.preventDefault();
  (target ?? surface).focus({ preventScroll: true });
}

const OUTSIDE =
  // `.titlebar-area--floating` contains the window controls and their reveal strip, teleported to
  // <body> so it can out-stack the body-level BigPlayer. As a direct sibling of the player surface
  // it would otherwise be made `inert` too — leaving the controls visible but unclickable, so the
  // user cannot close the app while the player is open. OS window chrome is never trapped by an
  // in-page modal; it stays live alongside the other global chrome here.
  "script, style, link, .titlebar-area--floating, .v-binder-follower-container, .n-modal-container, .n-drawer-container, .n-message-container, .n-notification-container, .glass-sheet, .action-sheet";

/** Everything beside `modal`, all the way up to the body. */
export function behindModal(modal: HTMLElement): Set<HTMLElement> {
  const behind = new Set<HTMLElement>();
  for (let branch = modal; branch.parentElement; branch = branch.parentElement) {
    for (const sibling of branch.parentElement.children) {
      if (sibling instanceof HTMLElement && sibling !== branch && !sibling.matches(OUTSIDE))
        behind.add(sibling);
    }
    if (branch.parentElement === document.body) break;
  }
  return behind;
}
