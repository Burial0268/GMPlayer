import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  FALLBACK_IMAGES,
  applyImageFallback,
  clearImageFallbackState,
  installImageFallbackInterceptor,
} from "../src/utils/ui/imageFallback";

class MockImage {
  dataset: Record<string, string | undefined> = {};
  currentSrc = "";
  private _attrSrc: string | null = null;
  private _closestMatch: string | null = null;

  constructor(src: string | null = null, closestMatch: string | null = null) {
    this._attrSrc = src;
    this._closestMatch = closestMatch;
  }

  get src(): string {
    if (!this._attrSrc) return "";
    return this._attrSrc.startsWith("/") ? `http://localhost:5173${this._attrSrc}` : this._attrSrc;
  }

  set src(value: string) {
    this._attrSrc = value;
    this.currentSrc = this.src;
  }

  getAttribute(name: string): string | null {
    return name === "src" ? this._attrSrc : null;
  }

  closest(selector: string): object | null {
    if (!this._closestMatch) return null;
    return selector.includes(this._closestMatch) ? {} : null;
  }
}

test("bundled fallback SVG assets exist with explicit intrinsic dimensions", () => {
  for (const relPath of Object.values(FALLBACK_IMAGES)) {
    const absPath = resolve(process.cwd(), "public", relPath.replace(/^\//, ""));
    const svg = readFileSync(absPath, "utf8");
    assert.match(svg, /<svg\b[^>]*width="\d+"[^>]*height="\d+"/);
  }
});

test("applyImageFallback swaps broken images once and respects kind declarations", () => {
  const coverImg = new MockImage(
    "https://p1.music.126.net/broken.jpg",
  ) as unknown as HTMLImageElement;
  assert.equal(applyImageFallback(coverImg), true);
  assert.equal(coverImg.getAttribute("src"), FALLBACK_IMAGES.cover);
  assert.equal(coverImg.dataset.imgFallbackApplied, "cover");
  // Second error on the fallback URL itself must not loop.
  assert.equal(applyImageFallback(coverImg), false);

  // Changing to a new broken song cover re-enables fallback.
  coverImg.src = "https://p1.music.126.net/another-broken.jpg";
  assert.equal(applyImageFallback(coverImg), true);
  assert.equal(coverImg.getAttribute("src"), FALLBACK_IMAGES.cover);

  // Loading a valid cover clears fallback state.
  coverImg.src = "https://p1.music.126.net/valid.jpg";
  clearImageFallbackState(coverImg);
  assert.equal(coverImg.dataset.imgFallbackApplied, undefined);

  const avatarImg = new MockImage(
    "https://p1.music.126.net/avatar.jpg",
  ) as unknown as HTMLImageElement;
  avatarImg.dataset.imgFallback = "avatar";
  assert.equal(applyImageFallback(avatarImg), true);
  assert.equal(avatarImg.getAttribute("src"), FALLBACK_IMAGES.avatar);

  const bannerImg = new MockImage(
    "https://p1.music.126.net/banner.jpg",
  ) as unknown as HTMLImageElement;
  bannerImg.dataset.imgFallback = "banner";
  assert.equal(applyImageFallback(bannerImg), true);
  assert.equal(bannerImg.getAttribute("src"), FALLBACK_IMAGES.banner);

  const badgeImg = new MockImage("https://p1.music.126.net/vip.png") as unknown as HTMLImageElement;
  badgeImg.dataset.imgFallback = "hide";
  assert.equal(applyImageFallback(badgeImg), true);
  assert.equal(badgeImg.dataset.imgFallbackHidden, "1");
  clearImageFallbackState(badgeImg);
  assert.equal(badgeImg.dataset.imgFallbackHidden, undefined);

  const optedOut = new MockImage(
    "https://p1.music.126.net/custom.jpg",
  ) as unknown as HTMLImageElement;
  optedOut.dataset.imgFallback = "none";
  assert.equal(applyImageFallback(optedOut), false);
  assert.equal(optedOut.getAttribute("src"), "https://p1.music.126.net/custom.jpg");
});

test("document interceptor recovers raw images and leaves Naive UI wrappers alone", () => {
  const listeners = new Map<string, Array<(event: Event) => void>>();
  const prevHtmlImage = (globalThis as { HTMLImageElement?: unknown }).HTMLImageElement;
  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { HTMLImageElement?: unknown }).HTMLImageElement = MockImage;
  (globalThis as { document?: unknown }).document = {
    addEventListener(type: string, fn: (event: Event) => void) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type: string, fn: (event: Event) => void) {
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((item) => item !== fn),
      );
    },
  };

  const uninstall = installImageFallbackInterceptor();
  try {
    const rawImg = new MockImage("https://p1.music.126.net/broken.jpg");
    const nImageChild = new MockImage("https://p1.music.126.net/broken.jpg", ".n-image");
    const nAvatarChild = new MockImage("https://p1.music.126.net/broken.jpg", ".n-avatar");

    for (const target of [rawImg, nImageChild, nAvatarChild]) {
      for (const fn of listeners.get("error") ?? []) {
        fn({ target } as unknown as Event);
      }
    }

    assert.equal(rawImg.getAttribute("src"), FALLBACK_IMAGES.cover);
    assert.equal(nImageChild.getAttribute("src"), "https://p1.music.126.net/broken.jpg");
    assert.equal(nAvatarChild.getAttribute("src"), "https://p1.music.126.net/broken.jpg");
  } finally {
    uninstall();
    (globalThis as { HTMLImageElement?: unknown }).HTMLImageElement = prevHtmlImage;
    (globalThis as { document?: unknown }).document = prevDocument;
  }
});
