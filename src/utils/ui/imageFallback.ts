/**
 * Central fallback image resources and capture-phase `<img>` error recovery.
 *
 * Naive UI's `<n-image>` and `<n-avatar>` already swap to their `fallback-src`,
 * and a handful of components render bespoke icon/initial placeholders via
 * their own `@error` (opt out with `data-img-fallback="none"`). Every other raw
 * `<img>` across the main and slave windows falls back here instead of drawing
 * the browser's broken-image glyph.
 */

export const FALLBACK_IMAGES = {
  cover: "/images/fallback/cover.svg",
  avatar: "/images/fallback/avatar.svg",
  banner: "/images/fallback/banner.svg",
} as const;

export type ImageFallbackAssetKind = keyof typeof FALLBACK_IMAGES;
export type ImageFallbackKind = ImageFallbackAssetKind | "hide" | "none";

const FALLBACK_PATHS = new Set<string>(Object.values(FALLBACK_IMAGES));

const isImageFallbackKind = (value: string | undefined): value is ImageFallbackKind =>
  value === "cover" ||
  value === "avatar" ||
  value === "banner" ||
  value === "hide" ||
  value === "none";

const pathnameOf = (url: string): string => {
  if (!url) return "";
  try {
    const base = typeof window !== "undefined" ? window.location.href : "http://localhost/";
    return new URL(url, base).pathname;
  } catch {
    return url;
  }
};

export const isFallbackImageUrl = (url: string): boolean => {
  const path = pathnameOf(url);
  return FALLBACK_PATHS.has(path) || FALLBACK_PATHS.has(url);
};

export const resolveImageFallbackKind = (img: HTMLImageElement): ImageFallbackKind => {
  const declared = img.dataset.imgFallback;
  return isImageFallbackKind(declared) ? declared : "cover";
};

/**
 * Swap a broken `<img>` to its fallback asset (or hide an optional decorative
 * image). Returns `true` when the element was updated, `false` when opted out
 * or already showing the fallback so a broken asset can never loop.
 */
export function applyImageFallback(
  img: HTMLImageElement,
  kindOverride?: ImageFallbackKind,
): boolean {
  const kind = kindOverride ?? resolveImageFallbackKind(img);
  if (kind === "none") return false;

  if (kind === "hide") {
    if (img.dataset.imgFallbackHidden === "1") return false;
    img.dataset.imgFallbackHidden = "1";
    return true;
  }

  const fallbackUrl = FALLBACK_IMAGES[kind];
  const attrSrc = img.getAttribute("src") ?? "";
  if (attrSrc === fallbackUrl || pathnameOf(img.src) === fallbackUrl) {
    return false;
  }

  img.dataset.imgFallbackApplied = kind;
  img.src = fallbackUrl;
  return true;
}

export function clearImageFallbackState(img: HTMLImageElement): void {
  if (img.dataset.imgFallbackHidden) {
    delete img.dataset.imgFallbackHidden;
  }
  if (img.dataset.imgFallbackApplied && !isFallbackImageUrl(img.currentSrc || img.src)) {
    delete img.dataset.imgFallbackApplied;
  }
}

let installed = false;

/**
 * Capture `<img>` load errors document-wide (`error` does not bubble, only
 * captures) so raw `<img>` elements recover to a bundled fallback resource.
 */
export function installImageFallbackInterceptor(): () => void {
  if (installed || typeof document === "undefined") {
    return () => {};
  }
  installed = true;

  const onError = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    // Naive UI's image and avatar wrappers manage their own `fallback-src`.
    if (target.closest(".n-image, .n-avatar")) return;
    applyImageFallback(target);
  };

  const onLoad = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    clearImageFallbackState(target);
  };

  document.addEventListener("error", onError, true);
  document.addEventListener("load", onLoad, true);

  return () => {
    document.removeEventListener("error", onError, true);
    document.removeEventListener("load", onLoad, true);
    installed = false;
  };
}
