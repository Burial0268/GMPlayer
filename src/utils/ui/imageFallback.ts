/**
 * Central fallback image resources, capture-phase `<img>` error recovery, and
 * automatic restoration from fallback back to the original image once available.
 *
 * Naive UI's `<n-image>` and `<n-avatar>` already swap to their `fallback-src`,
 * and a handful of components render bespoke icon/initial placeholders via
 * their own `@error` (opt out with `data-img-fallback="none"`). Every other raw
 * `<img>` across the main and slave windows falls back here instead of drawing
 * the browser's broken-image glyph.
 */

export const FALLBACK_IMAGES = {
  cover: "/images/pic/default.png",
  avatar: "/images/ico/user-filling.svg",
  banner: "/images/pic/pic.jpg",
} as const;

export type ImageFallbackAssetKind = keyof typeof FALLBACK_IMAGES;
export type ImageFallbackKind = ImageFallbackAssetKind | "hide" | "none";

const FALLBACK_PATHS = new Set<string>(Object.values(FALLBACK_IMAGES));
const RETRY_DELAYS_MS = [2000, 6000, 15000] as const;

const activeProbes = new WeakMap<HTMLImageElement, string>();
const retryAttempts = new WeakMap<HTMLImageElement, number>();
const retryTimers = new WeakMap<HTMLImageElement, ReturnType<typeof setTimeout>>();
const pendingTimerHandles = new Set<ReturnType<typeof setTimeout>>();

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

const cancelRetryTimer = (img: HTMLImageElement): void => {
  const timer = retryTimers.get(img);
  if (timer !== undefined) {
    clearTimeout(timer);
    retryTimers.delete(img);
    pendingTimerHandles.delete(timer);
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

  const attrSrc = (img.getAttribute("src") ?? "").trim();
  const rawSrc = attrSrc || img.src;
  const rememberOriginal = () => {
    if (rawSrc && !isFallbackImageUrl(rawSrc)) {
      // A reused cover `<img>` has its full set of retries for every song.
      if (img.dataset.imgFallbackOriginalSrc !== rawSrc) retryAttempts.delete(img);
      img.dataset.imgFallbackOriginalSrc = rawSrc;
    }
  };

  if (kind === "hide") {
    if (img.dataset.imgFallbackHidden === "1") return false;
    rememberOriginal();
    img.dataset.imgFallbackHidden = "1";
    return true;
  }

  const fallbackUrl = FALLBACK_IMAGES[kind];
  if (attrSrc === fallbackUrl || pathnameOf(img.src) === fallbackUrl) {
    return false;
  }

  rememberOriginal();
  img.dataset.imgFallbackApplied = kind;
  img.src = fallbackUrl;
  return true;
}

export function clearImageFallbackState(img: HTMLImageElement): void {
  const loadedUrl = img.currentSrc || img.src;
  if (img.dataset.imgFallbackHidden) {
    delete img.dataset.imgFallbackHidden;
  }
  if (!loadedUrl || !isFallbackImageUrl(loadedUrl)) {
    cancelRetryTimer(img);
    activeProbes.delete(img);
    retryAttempts.delete(img);
    if (img.dataset.imgFallbackApplied) {
      delete img.dataset.imgFallbackApplied;
    }
    if (img.dataset.imgFallbackOriginalSrc) {
      delete img.dataset.imgFallbackOriginalSrc;
    }
  }
}

/**
 * Unconditionally clear fallback tracking and pending retries (for example,
 * when the bound source intentionally switches to a default placeholder).
 */
export function resetImageFallback(img: HTMLImageElement): void {
  cancelRetryTimer(img);
  activeProbes.delete(img);
  retryAttempts.delete(img);
  delete img.dataset.imgFallbackHidden;
  delete img.dataset.imgFallbackApplied;
  delete img.dataset.imgFallbackOriginalSrc;
}

/**
 * Probe the original (or newly expected) URL offscreen and swap `img.src` back
 * only once it loads, preventing any broken-image flash while still offline.
 */
export function retryImageFallback(
  img: HTMLImageElement,
  expectedSrc?: string,
  onStillBroken?: () => void,
): boolean {
  if (img.isConnected === false) return false;
  const targetSrc = (expectedSrc ?? img.dataset.imgFallbackOriginalSrc ?? "").trim();
  if (!targetSrc || isFallbackImageUrl(targetSrc)) return false;

  if (expectedSrc) {
    img.dataset.imgFallbackOriginalSrc = targetSrc;
  }
  if (activeProbes.get(img) === targetSrc) return false;

  if (typeof Image !== "function") {
    cancelRetryTimer(img);
    retryAttempts.delete(img);
    delete img.dataset.imgFallbackHidden;
    delete img.dataset.imgFallbackApplied;
    delete img.dataset.imgFallbackOriginalSrc;
    img.src = targetSrc;
    return true;
  }

  activeProbes.set(img, targetSrc);
  const probe = new Image();
  if (img.crossOrigin) probe.crossOrigin = img.crossOrigin;
  if (img.referrerPolicy) probe.referrerPolicy = img.referrerPolicy;

  probe.onload = () => {
    if (activeProbes.get(img) !== targetSrc) return;
    activeProbes.delete(img);
    cancelRetryTimer(img);
    if (img.isConnected === false) return;
    if (img.dataset.imgFallbackOriginalSrc !== targetSrc) return;
    // The bound source moved on (a reused cover <img> now loading the next song): leave it.
    const attrSrc = (img.getAttribute("src") ?? "").trim();
    if (attrSrc !== targetSrc && !isFallbackImageUrl(attrSrc)) return;
    retryAttempts.delete(img);
    delete img.dataset.imgFallbackHidden;
    delete img.dataset.imgFallbackApplied;
    delete img.dataset.imgFallbackOriginalSrc;
    img.src = targetSrc;
  };

  probe.onerror = () => {
    if (activeProbes.get(img) !== targetSrc) return;
    activeProbes.delete(img);
    onStillBroken?.();
  };

  probe.src = targetSrc;
  return true;
}

export function retryAllImageFallbacks(
  options: { resetAttempts?: boolean; matchSrc?: string } = {},
): number {
  if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") {
    return 0;
  }
  let started = 0;
  const candidates = document.querySelectorAll<HTMLImageElement>(
    "img[data-img-fallback-original-src]",
  );
  for (const img of candidates) {
    const originalSrc = img.dataset.imgFallbackOriginalSrc;
    if (!originalSrc) continue;
    if (options.matchSrc && originalSrc !== options.matchSrc) continue;
    if (options.resetAttempts) {
      retryAttempts.delete(img);
    }
    if (retryImageFallback(img)) {
      started++;
    }
  }
  return started;
}

let installed = false;

/**
 * Capture `<img>` load errors document-wide (`error` does not bubble, only
 * captures) so raw `<img>` elements recover to a bundled fallback resource
 * and automatically restore once the original URL becomes loadable again.
 */
export function installImageFallbackInterceptor(): () => void {
  if (installed || typeof document === "undefined") {
    return () => {};
  }
  installed = true;

  const scheduleRetry = (img: HTMLImageElement) => {
    if (!img.dataset.imgFallbackOriginalSrc) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const attempt = retryAttempts.get(img) ?? 0;
    if (attempt >= RETRY_DELAYS_MS.length) return;
    cancelRetryTimer(img);
    const delay = RETRY_DELAYS_MS[attempt];
    const timer = setTimeout(() => {
      retryTimers.delete(img);
      pendingTimerHandles.delete(timer);
      if (img.isConnected === false || !img.dataset.imgFallbackOriginalSrc) return;
      retryAttempts.set(img, attempt + 1);
      retryImageFallback(img, undefined, () => scheduleRetry(img));
    }, delay);
    retryTimers.set(img, timer);
    pendingTimerHandles.add(timer);
  };

  const onError = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    // Naive UI's image and avatar wrappers manage their own `fallback-src`.
    if (target.closest(".n-image, .n-avatar")) return;
    if (applyImageFallback(target)) {
      scheduleRetry(target);
    }
  };

  const onLoad = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    const attrSrc = (target.getAttribute("src") ?? "").trim();
    const loadedUrl = target.currentSrc || target.src;
    clearImageFallbackState(target);
    const match = attrSrc && !isFallbackImageUrl(attrSrc) ? attrSrc : loadedUrl;
    if (match && !isFallbackImageUrl(match)) {
      retryAllImageFallbacks({ matchSrc: match });
    }
  };

  const onOnline = () => {
    retryAllImageFallbacks({ resetAttempts: true });
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      retryAllImageFallbacks();
    }
  };

  document.addEventListener("error", onError, true);
  document.addEventListener("load", onLoad, true);
  document.addEventListener("visibilitychange", onVisibilityChange);
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("online", onOnline);
  }

  return () => {
    document.removeEventListener("error", onError, true);
    document.removeEventListener("load", onLoad, true);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("online", onOnline);
    }
    for (const timer of pendingTimerHandles) {
      clearTimeout(timer);
    }
    pendingTimerHandles.clear();
    installed = false;
  };
}
