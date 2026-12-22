/**
 * The screen's corner radius in CSS pixels, 0 where it is unknown or the window does not reach all
 * four corners. A full-screen surface can hold this radius at rest without it showing.
 */
export const screenCornerRadius = () =>
  Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--app-corner-radius"),
  ) || 0;
