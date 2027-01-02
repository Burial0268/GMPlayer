/**
 * Whether a naive select, popselect, color picker or dropdown popup is on screen. They close on
 * Escape without preventDefault(), so a layer that also listens for Escape asks this first and
 * leaves that press to the popup.
 */
export const hasVisibleFollowerPopup = (): boolean =>
  [
    ...document.querySelectorAll<HTMLElement>(
      ".v-binder-follower-container .n-base-select-menu, .v-binder-follower-container .n-color-picker-panel, .v-binder-follower-container .n-dropdown-menu",
    ),
  ].some((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden");
