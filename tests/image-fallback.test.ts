import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  FALLBACK_IMAGES,
  applyImageFallback,
  clearImageFallbackState,
  installImageFallbackInterceptor,
  resetImageFallback,
  retryImageFallback,
} from "../src/utils/ui/imageFallback";
import { effectScope, nextTick, ref } from "vue";
import { usePerFrame } from "../src/composables/usePerFrame";
import { cardCoverUrl, coverUrl } from "../src/utils/ncm/coverUrl";
import getCoverUrl from "../src/utils/ncm/getCoverUrl";

class MockImage {
  dataset: Record<string, string | undefined> = {};
  currentSrc = "";
  isConnected = true;
  crossOrigin: string | null = null;
  referrerPolicy = "";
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

test("bundled fallback assets exist under public/images and SVG assets declare intrinsic size", () => {
  for (const relPath of Object.values(FALLBACK_IMAGES)) {
    const absPath = resolve(process.cwd(), "public", relPath.replace(/^\//, ""));
    const stats = statSync(absPath);
    assert.ok(stats.isFile() && stats.size > 0, `${relPath} must exist and be non-empty`);
    if (relPath.endsWith(".svg")) {
      const svg = readFileSync(absPath, "utf8");
      assert.match(svg, /<svg\b[^>]*width="\d+"[^>]*height="\d+"/);
    }
  }
});

test("applyImageFallback swaps broken images once, records originalSrc, and respects kinds", () => {
  const coverImg = new MockImage(
    "https://p1.music.126.net/broken.jpg",
  ) as unknown as HTMLImageElement;
  assert.equal(applyImageFallback(coverImg), true);
  assert.equal(coverImg.getAttribute("src"), FALLBACK_IMAGES.cover);
  assert.equal(coverImg.dataset.imgFallbackApplied, "cover");
  assert.equal(coverImg.dataset.imgFallbackOriginalSrc, "https://p1.music.126.net/broken.jpg");
  // Second error on the fallback URL itself must not loop or erase originalSrc.
  assert.equal(applyImageFallback(coverImg), false);
  assert.equal(coverImg.dataset.imgFallbackOriginalSrc, "https://p1.music.126.net/broken.jpg");

  // Loading the fallback image itself keeps fallback state intact for later recovery.
  clearImageFallbackState(coverImg);
  assert.equal(coverImg.dataset.imgFallbackApplied, "cover");
  assert.equal(coverImg.dataset.imgFallbackOriginalSrc, "https://p1.music.126.net/broken.jpg");

  // Changing to a new broken song cover re-enables fallback and updates originalSrc.
  coverImg.src = "https://p1.music.126.net/another-broken.jpg";
  assert.equal(applyImageFallback(coverImg), true);
  assert.equal(coverImg.getAttribute("src"), FALLBACK_IMAGES.cover);
  assert.equal(
    coverImg.dataset.imgFallbackOriginalSrc,
    "https://p1.music.126.net/another-broken.jpg",
  );

  // Loading a valid cover clears fallback state.
  coverImg.src = "https://p1.music.126.net/valid.jpg";
  clearImageFallbackState(coverImg);
  assert.equal(coverImg.dataset.imgFallbackApplied, undefined);
  assert.equal(coverImg.dataset.imgFallbackOriginalSrc, undefined);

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

test("retryImageFallback probes offscreen and restores fallback -> current when available", () => {
  const probes: Array<{ src: string; onload: (() => void) | null; onerror: (() => void) | null }> =
    [];
  const prevImage = (globalThis as { Image?: unknown }).Image;
  (globalThis as { Image?: unknown }).Image = class ProbeImage {
    src = "";
    crossOrigin: string | null = null;
    referrerPolicy = "";
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      probes.push(this);
    }
  };

  try {
    const img = new MockImage("https://p1.music.126.net/album.jpg") as unknown as HTMLImageElement;
    assert.equal(applyImageFallback(img), true);
    assert.equal(img.getAttribute("src"), FALLBACK_IMAGES.cover);

    // First probe fails: image remains on fallback cleanly.
    assert.equal(retryImageFallback(img), true);
    assert.equal(probes.length, 1);
    assert.equal(probes[0].src, "https://p1.music.126.net/album.jpg");
    probes[0].onerror?.();
    assert.equal(img.getAttribute("src"), FALLBACK_IMAGES.cover);
    assert.equal(img.dataset.imgFallbackApplied, "cover");

    // Second probe succeeds: image transitions automatically back to current URL.
    assert.equal(retryImageFallback(img), true);
    assert.equal(probes.length, 2);
    probes[1].onload?.();
    assert.equal(img.getAttribute("src"), "https://p1.music.126.net/album.jpg");
    assert.equal(img.dataset.imgFallbackApplied, undefined);
    assert.equal(img.dataset.imgFallbackOriginalSrc, undefined);

    // Resetting while a probe is in flight prevents stale overwrite.
    const stale = new MockImage("https://p1.music.126.net/old.jpg") as unknown as HTMLImageElement;
    applyImageFallback(stale);
    assert.equal(retryImageFallback(stale), true);
    resetImageFallback(stale);
    probes[2].onload?.();
    assert.equal(stale.getAttribute("src"), FALLBACK_IMAGES.cover);

    // A reused <img> bound to the next cover before the old probe lands keeps the next cover.
    const reused = new MockImage("https://p1.music.126.net/a.jpg") as unknown as HTMLImageElement;
    applyImageFallback(reused);
    assert.equal(retryImageFallback(reused), true);
    reused.src = "https://p1.music.126.net/b.jpg";
    probes[3].onload?.();
    assert.equal(reused.getAttribute("src"), "https://p1.music.126.net/b.jpg");
  } finally {
    (globalThis as { Image?: unknown }).Image = prevImage;
  }
});

test("document interceptor recovers raw images, ignores Naive UI wrappers, and restores on online", (t) => {
  const docListeners = new Map<string, Array<(event: Event) => void>>();
  const winListeners = new Map<string, Array<(event: Event) => void>>();
  const probes: Array<{ src: string; onload: (() => void) | null; onerror: (() => void) | null }> =
    [];
  const rawImg = new MockImage("https://p1.music.126.net/broken.jpg");
  const nImageChild = new MockImage("https://p1.music.126.net/broken.jpg", ".n-image");
  const nAvatarChild = new MockImage("https://p1.music.126.net/broken.jpg", ".n-avatar");
  const allImgs = [rawImg, nImageChild, nAvatarChild];

  const prevHtmlImage = (globalThis as { HTMLImageElement?: unknown }).HTMLImageElement;
  const prevImage = (globalThis as { Image?: unknown }).Image;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { HTMLImageElement?: unknown }).HTMLImageElement = MockImage;
  (globalThis as { Image?: unknown }).Image = class ProbeImage {
    src = "";
    crossOrigin: string | null = null;
    referrerPolicy = "";
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      probes.push(this);
    }
  };
  (globalThis as { document?: unknown }).document = {
    visibilityState: "visible",
    addEventListener(type: string, fn: (event: Event) => void) {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type: string, fn: (event: Event) => void) {
      const list = docListeners.get(type) ?? [];
      docListeners.set(
        type,
        list.filter((item) => item !== fn),
      );
    },
    querySelectorAll() {
      return allImgs.filter((img) => Boolean(img.dataset.imgFallbackOriginalSrc));
    },
  };
  (globalThis as { window?: unknown }).window = {
    location: { href: "http://localhost:5173/" },
    addEventListener(type: string, fn: (event: Event) => void) {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, fn: (event: Event) => void) {
      const list = winListeners.get(type) ?? [];
      winListeners.set(
        type,
        list.filter((item) => item !== fn),
      );
    },
  };

  const uninstall = installImageFallbackInterceptor();
  try {
    for (const target of allImgs) {
      for (const fn of docListeners.get("error") ?? []) {
        fn({ target } as unknown as Event);
      }
    }

    assert.equal(rawImg.getAttribute("src"), FALLBACK_IMAGES.cover);
    assert.equal(nImageChild.getAttribute("src"), "https://p1.music.126.net/broken.jpg");
    assert.equal(nAvatarChild.getAttribute("src"), "https://p1.music.126.net/broken.jpg");

    // Coming back online probes the broken raw image and restores it once loadable.
    for (const fn of winListeners.get("online") ?? []) {
      fn({} as Event);
    }
    assert.equal(probes.length, 1);
    assert.equal(probes[0].src, "https://p1.music.126.net/broken.jpg");
    probes[0].onload?.();
    assert.equal(rawImg.getAttribute("src"), "https://p1.music.126.net/broken.jpg");
    assert.equal(rawImg.dataset.imgFallbackApplied, undefined);

    // A song whose retries ran out leaves the next one on the same <img> its own.
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const fail = () => {
      for (const fn of docListeners.get("error") ?? []) fn({ target: rawImg } as unknown as Event);
    };
    fail();
    for (const delay of [2000, 6000, 15000, 60000]) {
      t.mock.timers.tick(delay);
      probes.at(-1)?.onerror?.();
    }
    assert.equal(probes.length, 4);
    rawImg.src = "https://p1.music.126.net/another-broken.jpg";
    fail();
    t.mock.timers.tick(2000);
    assert.equal(probes.at(-1)?.src, "https://p1.music.126.net/another-broken.jpg");
  } finally {
    uninstall();
    (globalThis as { HTMLImageElement?: unknown }).HTMLImageElement = prevHtmlImage;
    (globalThis as { Image?: unknown }).Image = prevImage;
    (globalThis as { document?: unknown }).document = prevDocument;
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test("a card's cover is asked for at the size it is shown, whatever its format", () => {
  const url = "http://p1.music.126.net/a==/1.jpg";
  const at = (ratio: number, width: number) => {
    Object.assign(globalThis, { devicePixelRatio: ratio });
    return Number(cardCoverUrl(url, width).match(/^https:.*\?param=(\d+)y\1$/)?.[1]);
  };
  assert.deepEqual(
    [68, 200, 280, 350, 576].map((width) => at(1, width)),
    [128, 256, 384, 384, 768],
  );
  assert.deepEqual(
    [68, 200, 280, 350, 576].map((width) => at(2, width)),
    [128, 384, 512, 768, 768],
  );
  assert.equal(at(3, 200), at(2, 200));
  assert.match(getCoverUrl("https://p1.music.126.net/a==/1.png", 300), /1\.png\?param=384y384$/);
  assert.equal(coverUrl("asset://localhost/a.jpg", 300), "asset://localhost/a.jpg");
});

test("a value held per frame takes the first change, then the newest when a frame is drawn", async () => {
  const frames: (() => void)[] = [];
  Object.assign(globalThis, {
    requestAnimationFrame: (run: () => void) => frames.push(run),
    cancelAnimationFrame: () => {},
  });
  const song = ref(0);
  const scope = effectScope();
  const shown = scope.run(() => usePerFrame(() => song.value))!;
  const play = async (id: number) => {
    song.value = id;
    await nextTick();
    return shown.value;
  };
  assert.equal(await play(1), 1);
  // Minimized: no frame comes, and songs go on changing.
  assert.deepEqual([await play(2), await play(3), await play(4)], [1, 1, 1]);
  assert.equal(frames.length, 1);
  frames.shift()!();
  assert.equal(shown.value, 4);
  assert.equal(await play(5), 5);
  scope.stop();
});
