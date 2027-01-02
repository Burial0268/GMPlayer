/**
 * Which system and which engine this page runs on, read from the browser once.
 *
 * For the synchronous checks: what the app knows only from Rust (Hyprland, GNOME's buttons) comes
 * from `getDesktopEnvironment`, and "phone or tablet" from `isMobileDevice`. Styles that belong to
 * one platform live in `style/platform/`.
 */
const { userAgent = "", platform = "", vendor = "" } = globalThis.navigator ?? {};

export const isWindows = /Win/i.test(platform) || /Windows/i.test(userAgent);
export const isMac = /Mac/i.test(platform) || /Macintosh/i.test(userAgent);
export const isAndroid = /Android/i.test(userAgent);
export const isIos = /iPad|iPhone|iPod/i.test(userAgent);

/** Safari, WKWebView and WebKitGTK; Chromium says "Google Inc.", WebView2 included. */
export const isWebKit = vendor === "Apple Computer, Inc.";
