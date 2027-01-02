import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { transformSync } from "esbuild";
import {
  createRenderer,
  defineComponent,
  h,
  KeepAlive,
  nextTick,
  provide,
  ref,
  shallowRef,
} from "vue";
import { compileScript, parse } from "vue/compiler-sfc";
import {
  createRouter,
  type HistoryState,
  type Router,
  type RouterHistory,
  type NavigationCallback,
} from "vue-router";
import { tabShownKey, usePageShown } from "../src/composables/usePageShown";
import { createLayerNavigation } from "../src/utils/navigation/controller";
import { HISTORY_KEY, pageCacheKey, remember } from "../src/utils/navigation/layers";
import { readLayerHistory } from "../src/utils/navigation/history";
import { createPageStack } from "../src/utils/navigation/pageStack";
import { imagePixelRect } from "../src/utils/navigation/sources";
import {
  projectedCoverFrames,
  inExpandedCard,
  projectedRadii,
  sharedImageFrames,
  type SurfaceScale,
} from "../src/utils/navigation/surfaceProjection";
import type { SourceGeometry, TitleGeometry } from "../src/utils/navigation/sources";
import { posedGeometry, predictivePose } from "../src/utils/navigation/backSurface";
import { decorationRect, type SourceDecoration } from "../src/utils/navigation/sourceAppearance";
import {
  abandonBackPreview,
  cancelBackPreview,
  commitBackPreview,
  moveBackPreview,
  offerBackPreview,
  startBackPreview,
} from "../src/composables/useBackPreview";

test("shared image corners follow the image's own scale, including hover and interrupted states", () => {
  const avatar = { rect: { x: 25.75, y: 387.1, width: 69.7, height: 69.7 }, radius: 34.85 };
  const detail = { rect: { x: 77, y: 72, width: 235, height: 235 }, radius: 8 };
  const interrupted = { rect: { x: 54, y: 210, width: 160, height: 160 }, radius: 42 };
  for (const [from, to] of [
    [avatar, detail],
    [detail, avatar],
    [interrupted, avatar],
  ]) {
    const frames = sharedImageFrames(from, to, { x: 20, y: 60, width: 300, height: 400 });
    for (const [index, shape] of [from, to].entries()) {
      const scale = Number(frames.transform[index].split("scale(")[1].split(",")[0]);
      const fraction = Number.parseFloat(frames.borderRadius[index]) / 100;
      assert.ok(frames.borderRadius[index].endsWith("%"));
      assert.ok(Math.abs(to.rect.width * scale - shape.rect.width) < 1e-10);
      assert.ok(Math.abs(to.rect.width * scale * fraction - shape.radius) < 1e-10);
    }
  }
});

test("cover roundness and image size share the same progress in both directions and after interruption", () => {
  const avatar = { rect: { x: 26, y: 388, width: 68, height: 68 }, radius: 34 };
  const detail = { rect: { x: 77, y: 72, width: 235, height: 235 }, radius: 8 };
  const interrupted = projectedCoverFrames(avatar, detail)[50];
  for (const [from, to] of [
    [avatar, detail],
    [detail, avatar],
    [interrupted, avatar],
  ]) {
    const start = from.radius / from.rect.width;
    const end = to.radius / to.rect.width;
    const frames = projectedCoverFrames(from, to);
    assert.deepEqual(frames[0], from);
    for (const { rect, radius } of frames) {
      const sizeProgress = (rect.width - from.rect.width) / (to.rect.width - from.rect.width);
      const shapeProgress = (radius / rect.width - start) / (end - start);
      assert.ok(Math.abs(sizeProgress - shapeProgress) < 1e-10);
      assert.equal(rect.width, rect.height);
      assert.ok(radius <= rect.width / 2 && radius >= 0);
    }
  }
});

test("an enlarged card keeps its artwork's shape and starts at the page's top", () => {
  const posed = { x: 100, y: 26, width: 360, height: 780 };
  const cover = { x: 20, y: 400, width: 120, height: 120 };
  assert.deepEqual(inExpandedCard(cover, cover, posed), { ...posed, height: 360 });
  const row = { x: 16, y: 500, width: 360, height: 58 };
  const thumbnail = { x: 28, y: 509, width: 40, height: 40 };
  assert.deepEqual(inExpandedCard(thumbnail, row, posed), { x: 112, y: 35, width: 40, height: 40 });
});

test("compact-card corners stay circular and bounded throughout a non-uniform projection", () => {
  const card = { x: 359 / 390, y: 90 / 844, radiusX: 12, radiusY: 12 };
  const expanded = { x: 1, y: 1, radiusX: 0, radiusY: 0 };
  const interrupted = { x: 0.953, y: 0.48, radiusX: 7.1, radiusY: 7.1 };
  for (const [from, to] of [
    [card, expanded],
    [expanded, card],
    [interrupted, card],
  ] as [SurfaceScale, SurfaceScale][]) {
    const radii = projectedRadii(from, to);
    for (let step = 0; step <= 500; step++) {
      const p = step / 500;
      const cursor = p * (radii.length - 1);
      const low = Math.floor(cursor);
      const high = Math.min(low + 1, radii.length - 1);
      const sample = (index: number) => radii[index].split("/").map(Number.parseFloat);
      const a = sample(low);
      const b = sample(high);
      const screen = a.map(
        (value, axis) =>
          (value + (b[axis] - value) * (cursor - low)) *
          (axis ? from.y + (to.y - from.y) * p : from.x + (to.x - from.x) * p),
      );
      const expected = from.radiusX + (to.radiusX - from.radiusX) * p;
      assert.ok(
        screen.every((radius) => Math.abs(radius - expected) < 0.03),
        `${p}: ${screen}`,
      );
      assert.ok(Math.abs(screen[0] - screen[1]) < 0.03);
    }
  }
});

test("card captions follow the cover's edge without scaling their text layout", () => {
  const source = {
    surface: { x: 10, y: 400, width: 360, height: 270 },
    cover: { x: 10, y: 400, width: 360, height: 270 },
  };
  const target = {
    surface: { x: 0, y: 0, width: 390, height: 844 },
    cover: { x: 77, y: 72, width: 235, height: 235 },
  };
  const caption: SourceDecoration = {
    key: "count",
    placement: "cover-bottom-left",
    rect: { x: 20, y: 642, width: 340, height: 18 },
    text: "1.0万",
    opacity: 1,
    style: {},
  };
  assert.deepEqual(decorationRect(caption, source, target), {
    x: 87,
    y: 279,
    width: 340,
    height: 18,
  });
  assert.deepEqual(
    decorationRect(
      {
        ...caption,
        placement: "cover-bottom",
        text: undefined,
        rect: { x: 10, y: 560, width: 360, height: 110 },
      },
      source,
      target,
    ),
    { x: 77, y: 197, width: 235, height: 110 },
  );
});

test("artwork keeps its painted pixels when a cropped or hovered card becomes a square cover", () => {
  assert.deepEqual(
    imagePixelRect(
      { x: 10, y: 100, width: 360, height: 270 },
      { width: 640, height: 640 },
      "cover",
      "50% 50%",
    ),
    { x: 10, y: 55, width: 360, height: 360 },
  );
  assert.deepEqual(
    imagePixelRect(
      { x: 5, y: 95, width: 370, height: 280 },
      { width: 640, height: 640 },
      "cover",
      "50% 50%",
    ),
    { x: 5, y: 50, width: 370, height: 370 },
  );
  assert.deepEqual(
    imagePixelRect(
      { x: 78, y: 72, width: 235, height: 235 },
      { width: 400, height: 800 },
      "cover",
      "50% 0%",
    ),
    { x: 78, y: 72, width: 235, height: 470 },
  );
});

function memoryHistory(initial = "/", data: HistoryState = {}) {
  const entries = [{ path: initial, data: { position: 0, ...data } as HistoryState }];
  let cursor = 0;
  const listeners = new Set<NavigationCallback>();
  const history: RouterHistory = {
    base: "",
    get location() {
      return entries[cursor].path;
    },
    get state() {
      return entries[cursor].data;
    },
    createHref: (to) => to,
    push(to, state = {}) {
      entries.splice(++cursor);
      entries.push({ path: to, data: { ...state, position: cursor } });
    },
    replace(to, state = {}) {
      entries[cursor] = { path: to, data: { ...entries[cursor].data, ...state } };
    },
    go(delta, trigger = true) {
      const previous = cursor;
      cursor = Math.min(entries.length - 1, Math.max(0, cursor + delta));
      if (cursor !== previous && trigger)
        for (const listener of listeners)
          listener(entries[cursor].path, entries[previous].path, {
            delta: cursor - previous,
            direction: delta < 0 ? ("back" as any) : ("forward" as any),
            type: "pop" as any,
          });
    },
    listen(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    destroy() {
      listeners.clear();
    },
  };
  return { history, entries };
}

async function fixture(initial = "/", data: HistoryState = {}, libraryRoute?: () => string) {
  const { history, entries } = memoryHistory(initial, data);
  const page = { render: () => null };
  const router = createRouter({
    history,
    routes: [
      { path: "/", name: "home", component: page, meta: { navigationRoot: "home" } },
      { path: "/discover/:category?", component: page, meta: { navigationRoot: "discover" } },
      { path: "/local", component: page, meta: { navigationRoot: "library" } },
      { path: "/user", component: page, meta: { navigationRoot: "library" } },
      { path: "/library-detail", component: page, meta: { navigationFallback: "library" } },
      { path: "/local/playlist", component: page, meta: { navigationFallback: "library" } },
      { path: "/local/song", component: page },
      {
        path: "/search",
        name: "search",
        component: page,
        children: [
          { path: "songs", name: "s-songs", component: page },
          { path: "albums", name: "s-albums", component: page },
        ],
      },
      { path: "/album", component: page },
      { path: "/artist", component: page },
      { path: "/login", component: page },
    ],
  });
  const navigation = createLayerNavigation(router, libraryRoute);
  await router.push(initial);
  return { router, navigation, history, entries };
}

const traversed = (router: Router, action: () => void) =>
  new Promise<void>((resolve) => {
    const stop = router.afterEach(() => {
      stop();
      resolve();
    });
    action();
  });

test("page ancestry follows the actual entry and back direction", async () => {
  const { navigation: nav, router } = await fixture();
  const home = nav.current.value!.id;
  await nav.openPage("/album?id=1");
  const album = nav.current.value!.id;
  assert.equal(nav.current.value!.parentId, home);
  assert.equal(nav.current.value!.root, "home");
  await nav.openPage("/artist?id=8");
  assert.equal(nav.current.value!.parentId, album);
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(nav.current.value!.id, album);
  assert.equal(nav.transition.value.direction, "pop");
});

test("a page can be opened under a name of its own", async () => {
  const { navigation: nav } = await fixture();
  await nav.openPage("/album?id=1");
  const usual = nav.current.value!.label;
  await nav.openPage("/album?id=2", { label: "setting.playback" });
  assert.equal(nav.current.value!.label, "setting.playback");
  await nav.openPage("/album?id=3");
  assert.equal(nav.current.value!.label, usual);
});

test("a page already on screen is not opened a second time", async () => {
  const { navigation: nav, router, entries } = await fixture();
  await nav.openPage("/album?id=1");
  const album = nav.current.value!.id;
  await nav.openPage("/album?id=1");
  assert.equal(entries.length, 2);

  // Out of the player and its queue it is the page under them, and a second click takes no more off.
  await nav.openPlayer();
  await nav.openQueue();
  await traversed(router, () => {
    void nav.openPage("/album?id=1");
    void nav.openPage("/album?id=1");
  });
  assert.equal(nav.current.value!.id, album);
  assert.equal(nav.transition.value.direction, "pop");

  // Another tab of it, or another page, still opens; the first in place.
  await nav.openPage("/album?id=1&page=2");
  assert.equal(nav.current.value!.id, album);
  assert.equal(nav.current.value!.route, "/album?id=1&page=2");
  await nav.openPlayer();
  await traversed(router, () => void nav.openPage("/album?id=1&page=3"));
  await traversed(router, () => {});
  assert.equal(nav.current.value!.id, album);
  assert.equal(nav.current.value!.route, "/album?id=1&page=3");
  await nav.openPage("/album?id=2");
  await nav.openPage("/album?id=1");
  assert.equal(nav.state.value.layers.length, 4);
});

test("a song's title goes back to the song's page, wherever it is", async () => {
  const { navigation: nav, router } = await fixture();
  await nav.openPage("/album?id=1");
  const album = nav.current.value!.id;
  await nav.openPage("/artist?id=8");
  await nav.openPlayer();
  await traversed(router, () => void nav.openPage("/album?id=1", { reuse: true }));
  assert.equal(nav.current.value!.id, album);
  assert.equal(nav.state.value.layers.length, 2);
  await nav.openPage("/album?id=2", { reuse: true });
  assert.equal(nav.state.value.layers.length, 3);
});

test("back into a page that wants a login ends on the login, and the next back gets past it", async () => {
  const { navigation: nav, router, history, entries } = await fixture();
  let login = true;
  router.beforeEach((to) =>
    to.path === "/user" && !login
      ? { path: "/login", replace: history.location === to.fullPath }
      : undefined,
  );
  await nav.openPage("/album?id=1");
  await nav.switchRoot("library", "/user");
  login = false;
  await router.push("/");
  await traversed(router, () => router.back());
  assert.equal(entries[2].path, "/login");
  assert.equal(nav.state.value.layers.length, 1);
  await traversed(router, () => router.back());
  assert.equal(nav.current.value!.route, "/album?id=1");
  // Asked for from here, it is opened over this page.
  await nav.switchRoot("library", "/user");
  assert.equal(nav.current.value!.route, "/login");
  assert.equal(nav.state.value.layers.length, 3);
  // And what it goes on to takes its place.
  login = true;
  await nav.switchRoot("library", "/user", true);
  assert.equal(entries.length, 3);
  assert.equal(nav.state.value.layers.length, 1);
});

test("a page replaced by another is no longer under it", async () => {
  const { navigation: nav, router } = await fixture("/user");
  await router.replace("/login");
  assert.equal(nav.state.value.layers.length, 1);
  await traversed(router, () => void nav.closeTop());
  assert.equal(nav.current.value!.route, "/");
  await nav.openPage("/album?id=1");
  await router.replace("/login");
  assert.deepEqual(
    nav.state.value.layers.map((layer) => layer.route),
    ["/", "/login"],
  );
});

test("player and its queue each consume exactly one same-URL history entry", async () => {
  const { navigation: nav, router, entries } = await fixture();
  await nav.openPlayer();
  await nav.openQueue();
  assert.equal(router.currentRoute.value.fullPath, "/");
  assert.equal(entries.length, 3);
  assert.equal(nav.current.value!.presentation, "queue-player");
  await traversed(router, () => {
    nav.closeTop();
    nav.closeTop();
  });
  assert.equal(nav.current.value!.kind, "player");
  assert.equal(nav.playerVisible.value, true);
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(nav.current.value!.isRoot, true);
  assert.equal(nav.canGoBack.value, false);
});

test("lyrics and the player's queue replace each other, and back returns to the player", async () => {
  const { navigation: nav, router, entries } = await fixture();
  await nav.openPlayer();
  const player = nav.current.value!.id;
  await nav.openLyrics();
  assert.equal(nav.current.value!.presentation, "lyrics-player");
  assert.equal(nav.playerLyricsVisible.value, true);
  await nav.openQueue();
  assert.equal(nav.current.value!.presentation, "queue-player");
  assert.equal(nav.current.value!.parentId, player);
  assert.equal(nav.playerLyricsVisible.value, false);
  await nav.openLyrics();
  assert.equal(nav.current.value!.presentation, "lyrics-player");
  assert.equal(entries.length, 3);
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(nav.current.value!.id, player);
  assert.equal(nav.playerVisible.value, true);
});

test("a share over the lyrics keeps them and the player presented", async () => {
  const { navigation: nav } = await fixture();
  await nav.openPlayer();
  await nav.openLyrics();
  await nav.openShare();
  assert.equal(nav.playerShareVisible.value, true);
  assert.equal(nav.playerLyricsVisible.value, true);
  assert.equal(nav.playerVisible.value, true);
});

test("closing the player takes its pages with it in one step back", async () => {
  const { navigation: nav, router } = await fixture();
  await nav.openPage("/album?id=1");
  const album = nav.current.value!.id;
  await nav.openPlayer();
  await nav.openQueue();
  await traversed(router, () => {
    assert.equal(nav.closePlayer(), true);
  });
  assert.equal(nav.current.value!.id, album);
  assert.equal(nav.hasLayer("player"), false);
  assert.equal(nav.hasLayer("queue"), false);
  assert.equal(nav.closePlayer(), false);
});

test("a queue opened from a page returns directly to that page", async () => {
  const { navigation: nav, router } = await fixture();
  await nav.openQueue();
  assert.equal(nav.current.value!.presentation, "queue-floating");
  await traversed(router, () => {
    nav.closeQueue();
  });
  assert.equal(nav.state.value.layers.length, 1);
  assert.equal(nav.hasLayer("player"), false);
});

test("the lyrics and the docked queue take each other's place beside the page", async () => {
  const { navigation: nav, router } = await fixture();
  nav.toggleLyricPreview();
  assert.equal(nav.lyricPreviewVisible.value, true);
  // Over the page the queue is a layer of its own, and closing it leaves the lyrics.
  await nav.openQueue();
  await traversed(router, () => {
    nav.closeQueue();
  });
  assert.equal(nav.lyricPreviewVisible.value, true);
  await nav.openQueue();
  await traversed(router, () => {
    nav.syncQueueLayout(true);
  });
  assert.equal(nav.queueVisible.value, true);
  assert.equal(nav.lyricPreviewVisible.value, false);
  nav.toggleLyricPreview();
  assert.equal(nav.queueVisible.value, false);
  nav.closeQueue();
  assert.equal(nav.lyricPreviewVisible.value, true);
  nav.toggleLyricPreview();
  assert.equal(nav.lyricPreviewVisible.value, false);
});

test("search input, results and categories replace the same session", async () => {
  const { navigation: nav, router, entries } = await fixture();
  await nav.openSearch();
  const session = nav.current.value!.id;
  nav.updateSearchQuery("Miles");
  await nav.replacePage("/search/songs?keywords=Miles");
  await nav.replacePage("/search/albums?keywords=Miles&page=2");
  assert.equal(nav.current.value!.id, session);
  assert.equal(entries.length, 2);
  await nav.openPage("/album?id=2");
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(nav.current.value!.search?.query, "Miles");
  assert.equal(nav.current.value!.route, "/search/albums?keywords=Miles&page=2");
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(nav.current.value!.isRoot, true);
});

test("search reopened over results cancels back to them, and a new query stacks on them", async () => {
  const { navigation: nav, router } = await fixture();
  await nav.openSearch();
  nav.updateSearchQuery("Miles");
  await nav.replacePage("/search/songs?keywords=Miles");
  const results = nav.current.value!;
  await nav.openSearch();
  assert.equal(nav.searchVisible.value, true);
  assert.equal(nav.current.value!.search?.query, "Miles");
  await traversed(router, () => {
    nav.closeTop("search");
  });
  assert.equal(nav.current.value!.id, results.id);
  assert.equal(nav.current.value!.route, "/search/songs?keywords=Miles");
  assert.equal(nav.searchVisible.value, false);
  await nav.openSearch();
  await nav.replacePage("/search/songs?keywords=Coltrane");
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(nav.current.value!.route, "/search/songs?keywords=Miles");
});

test("a cleared field reopens empty over results, which keep their query", async () => {
  const { navigation: nav, router } = await fixture();
  await nav.openSearch();
  nav.updateSearchQuery("Miles");
  await nav.replacePage("/search/songs?keywords=Miles");
  nav.updateSearchQuery("");
  assert.equal(nav.current.value!.search?.query, "Miles");
  await nav.openSearch(undefined, "");
  assert.equal(nav.current.value!.search?.query, "");
  await traversed(router, () => {
    nav.closeTop("search");
  });
  assert.equal(nav.current.value!.search?.query, "Miles");
});

test("a suggestion retains the underlying input session", async () => {
  const { navigation: nav, router } = await fixture();
  await nav.openSearch();
  nav.updateSearchQuery("test");
  await nav.openPage("/album?id=3");
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(nav.searchVisible.value, true);
  assert.equal(nav.searchLayer.value!.search!.query, "test");
});

test("a player's child retains the player without copying playback data", async () => {
  const { navigation: nav, router } = await fixture();
  await nav.openPlayer();
  const player = nav.current.value!.id;
  await nav.openPage("/album?id=4");
  assert.equal(nav.current.value!.parentId, player);
  assert.equal(nav.playerVisible.value, true);
  nav.finishTransition(nav.transition.value.id);
  assert.equal(nav.playerVisible.value, false);
  assert.equal(nav.hasLayer("player"), true);
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(nav.playerVisible.value, true);
  assert.equal(nav.current.value!.id, player);
});

test("root switches preserve the last category and stay parallel", async () => {
  const { navigation: nav } = await fixture();
  await nav.switchRoot("discover", "/discover/artists");
  const discover = nav.current.value!.id;
  await nav.openPage("/album?id=3");
  assert.equal(nav.current.value!.root, "discover");
  await nav.switchRoot("home", "/");
  await nav.switchRoot("discover", "/discover/playlists");
  assert.equal(nav.current.value!.id, discover);
  assert.equal(nav.current.value!.route, "/discover/artists");
  assert.equal(nav.state.value.layers.length, 1);
  assert.equal(nav.transition.value.direction, "root");
});

test("cancelled and redirected navigations never commit ghost layers", async () => {
  const { navigation: nav, router } = await fixture();
  const home = nav.current.value!.id;
  let cancellations = 0;
  nav.onNavigationCancelled(() => cancellations++);
  router.beforeEach((to) =>
    to.query.id === "cancel" ? false : to.query.id === "redirect" ? "/login" : undefined,
  );
  await nav.openPage("/album?id=cancel");
  assert.equal(nav.current.value!.id, home);
  assert.equal(cancellations, 1);
  await nav.openPage("/album?id=redirect");
  assert.equal(nav.current.value!.route, "/login");
  assert.equal(nav.state.value.layers.length, 2);
  assert.equal(nav.current.value!.source, undefined);
  assert.equal(cancellations, 1);
});

for (const outcome of ["resolve", "abort", "throw"]) {
  test(`a superseded guard cannot overwrite or interrupt the final navigation (${outcome})`, async () => {
    const { navigation: nav, router } = await fixture();
    let cancellations = 0;
    nav.onNavigationCancelled(() => {
      cancellations++;
      nav.finishTransition(nav.transition.value.id);
    });
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const enteredGuard = new Promise<void>((resolve) => {
      entered = resolve;
    });
    router.beforeEach(async (to) => {
      if (to.query.id === "slow") {
        entered();
        await waiting;
        if (outcome === "abort") return false;
        if (outcome === "throw") throw new Error("Failed navigation guard");
      }
    });
    const slow = nav.openPage("/album?id=slow").catch((error) => error);
    await enteredGuard;
    await nav.openPage("/album?id=fast");
    release();
    await slow;
    assert.equal(nav.current.value!.route, "/album?id=fast");
    assert.equal(nav.state.value.layers.length, 2);
    assert.equal(cancellations, 0);
    assert.equal(nav.isTransitioning.value, true);
  });
}

test("an active navigation error rolls back its presentation once", async () => {
  const { navigation: nav, router } = await fixture();
  const home = nav.current.value!.id;
  let cancellations = 0;
  nav.onNavigationCancelled(() => cancellations++);
  const stopGuard = router.beforeEach(() => {
    throw new Error("Failed navigation guard");
  });
  await assert.rejects(async () => {
    await nav.openPlayer();
  }, /Failed navigation guard/);
  assert.equal(cancellations, 1);
  assert.equal(nav.current.value!.id, home);
  stopGuard();
  await nav.openPlayer();
  assert.equal(nav.current.value!.kind, "player");
  assert.equal(cancellations, 1);
});

test("browser back and forward restore temporary layers", async () => {
  const { navigation: nav, router } = await fixture();
  await nav.openSearch();
  await traversed(router, () => router.back());
  assert.equal(nav.searchVisible.value, false);
  await traversed(router, () => router.forward());
  assert.equal(nav.searchVisible.value, true);
});

test("reload adopts serializable layers and preserves foreign history fields", async () => {
  const first = await fixture();
  first.history.replace("/", { foreign: "kept" });
  await first.navigation.openSearch();
  first.history.replace("/", { foreign: "kept" });
  first.navigation.updateSearchQuery("resume");
  const reloaded = await fixture("/", first.history.state);
  assert.equal(reloaded.navigation.searchVisible.value, true);
  assert.equal(reloaded.navigation.searchLayer.value!.search!.query, "resume");
  assert.equal(reloaded.history.state.foreign, "kept");
  assert.ok(readLayerHistory(reloaded.history.state));
});

test("deep links have an explicit fallback without invented source geometry", async () => {
  const { navigation: nav, router } = await fixture("/local/playlist?kind=local-album&album=A");
  assert.equal(nav.current.value!.root, "library");
  assert.equal(nav.current.value!.source, undefined);
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(router.currentRoute.value.path, "/local");
  assert.equal(nav.transition.value.direction, "pop");
});

test("a deep link falls back to wherever the library root lives now", async () => {
  const { navigation: nav, router } = await fixture("/library-detail", {}, () => "/user");
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(router.currentRoute.value.path, "/user");
});

test("a local detail page always falls back to the local library", async () => {
  const { navigation: nav, router } = await fixture(
    "/local/playlist?kind=local-all",
    {},
    () => "/user",
  );
  await traversed(router, () => {
    nav.closeTop();
  });
  assert.equal(router.currentRoute.value.path, "/local");
});

test("cache keys distinguish local collections and queries but not pagination", async () => {
  const { router } = await fixture();
  const key = (path: string) => pageCacheKey(router.resolve(path));
  assert.notEqual(
    key("/local/playlist?kind=local-album&album=A"),
    key("/local/playlist?kind=local-album&album=B"),
  );
  assert.notEqual(
    key("/local/playlist?kind=local-folder&sourceId=A&folder=x"),
    key("/local/playlist?kind=local-folder&sourceId=A&folder=y"),
  );
  assert.notEqual(key("/search/albums?keywords=A"), key("/search/albums?keywords=B"));
  assert.equal(key("/album?id=1&page=1"), key("/album?id=1&page=2"));
  assert.equal(key("/search/songs?keywords=A&page=1"), key("/search/albums?keywords=A&page=2"));
});

test("history rejects malformed state and view caches remain bounded", () => {
  assert.equal(readLayerHistory({ [HISTORY_KEY]: { version: 9 } }), undefined);
  const cache = new Map<number, string>();
  for (let i = 0; i < 80; i++) remember(cache, i, String(i));
  assert.equal(cache.size, 64);
  assert.equal(cache.has(0), false);
});

const layerTarget = () => "layer" as const;
const recordingSurface = (name: string, log: string[], commit?: () => boolean | void) => ({
  move: (progress: number) => void log.push(`${name} ${progress}`),
  cancel: () => void log.push(`${name} cancel`),
  commit,
});

test("a system back gesture drives only what back closes, and ends once", () => {
  const log: string[] = [];
  const edges: boolean[] = [];
  const withdraw = [
    offerBackPreview(() => undefined),
    offerBackPreview(({ fromRight }) => {
      edges.push(fromRight);
      return recordingSurface("page", log, () => void log.push("page commit"));
    }),
    offerBackPreview(() => recordingSurface("sheet", log, () => true), "sheet"),
  ];

  startBackPreview();
  moveBackPreview(0, layerTarget);
  assert.equal(commitBackPreview("layer"), false);
  assert.deepEqual([edges, log], [[], []], "a back button press never moves and claims nothing");

  startBackPreview(true);
  moveBackPreview(0.2, layerTarget);
  moveBackPreview(1.4, layerTarget);
  moveBackPreview(0, layerTarget);
  cancelBackPreview();
  cancelBackPreview();
  assert.deepEqual(log.splice(0), ["page 0.2", "page 1", "page 0", "page cancel"]);
  assert.deepEqual(edges, [true], "claimed once, past the surface that declined");

  startBackPreview();
  moveBackPreview(0.5, layerTarget);
  assert.equal(commitBackPreview("layer"), false, "the page leaves the back itself to the caller");
  assert.equal(commitBackPreview("layer"), false);
  assert.deepEqual(log.splice(0), ["page 0.5", "page commit"]);

  startBackPreview();
  moveBackPreview(0.3, () => "sheet");
  assert.equal(commitBackPreview("sheet"), true);
  assert.deepEqual(log.splice(0), ["sheet 0.3"]);

  startBackPreview();
  moveBackPreview(0.3, layerTarget);
  assert.equal(commitBackPreview("sheet"), false);
  assert.deepEqual(
    log.splice(0),
    ["page 0.3", "page cancel"],
    "a page covered mid-gesture goes back to rest, since back closes what covers it",
  );

  startBackPreview();
  let up = false;
  const late = offerBackPreview(() => (up ? recordingSurface("late", log) : undefined), "sheet");
  withdraw.pop()!();
  moveBackPreview(0.1, () => "sheet");
  abandonBackPreview();
  up = true;
  moveBackPreview(0.2, () => "sheet");
  cancelBackPreview();
  late();
  assert.deepEqual(
    log.splice(0),
    ["late 0.2", "late cancel"],
    "a page still opening takes the gesture once it is up",
  );

  let asked = 0;
  const modal = () => {
    asked++;
    return "modal" as const;
  };
  startBackPreview();
  moveBackPreview(0.3, modal);
  moveBackPreview(0.6, modal);
  cancelBackPreview();
  assert.deepEqual([asked, log], [1, []], "a popup is left alone, and asked about only once");
  withdraw.forEach((stop) => stop());
});

test("a back preview interrupted mid-gesture returns to rest and stays there", () => {
  const log: string[] = [];
  const withdraw = offerBackPreview(() => recordingSurface("page", log, () => true));

  startBackPreview();
  moveBackPreview(0.4, layerTarget);
  abandonBackPreview();
  moveBackPreview(0.6, layerTarget);
  assert.equal(commitBackPreview("layer"), false, "the back then acts on whatever is on top");
  assert.deepEqual(log.splice(0), ["page 0.4", "page cancel"]);

  startBackPreview();
  moveBackPreview(0.4, layerTarget);
  startBackPreview();
  assert.deepEqual(log.splice(0), ["page 0.4", "page cancel"], "a lost end is cleaned up");
  moveBackPreview(0.1, layerTarget);
  withdraw();
  cancelBackPreview();
  assert.deepEqual(log, ["page 0.1", "page cancel"], "an unmounted surface is cancelled once");

  moveBackPreview(0.5, layerTarget);
  assert.equal(log.length, 2, "a move outside any gesture is ignored");
});

test("a predictive back card follows the finger the same way from either edge", () => {
  const sheet = { width: 400, height: 800, corner: 48 };
  const rest = predictivePose({ x: 0, y: 0 }, false, sheet);
  assert.deepEqual(rest, { x: 0, y: 0, scale: 1, radius: 0, lift: 0 });
  assert.deepEqual(predictivePose({ x: -30, y: 50 }, true, sheet), { ...rest });

  let previous = rest;
  for (const x of [5, 40, 120, 250, 400]) {
    const left = predictivePose({ x, y: 30 }, false, sheet);
    const right = predictivePose({ x, y: 30 }, true, sheet);
    const width = sheet.width * left.scale;
    assert.ok(Math.abs(left.x + width - (sheet.width - right.x)) < 1e-9, "mirrored");
    assert.deepEqual([left.y, left.scale, left.radius], [right.y, right.scale, right.radius]);
    assert.ok(left.x > previous.x && left.scale < previous.scale && left.scale > 0.9);
    assert.ok(left.y > 0 && left.y < sheet.height * (1 - left.scale), "stays on screen");
    assert.ok(left.lift >= previous.lift && left.lift <= 1, "the lower edge only comes up");
    assert.ok(left.radius <= sheet.corner * left.scale + 1e-9, "no rounder than the card");
    previous = left;
  }
  // Constant within the page from early on: each change of it repaints the page.
  assert.ok(previous.radius / previous.scale === sheet.corner);
  assert.equal(previous.lift, 1);
  const { lift } = predictivePose({ x: 5, y: 0 }, false, sheet);
  assert.ok(lift > 0 && lift < 0.2, "the glass bar's backdrop is not swapped at the first move");
  assert.ok(predictivePose({ x: 5, y: 0 }, false, sheet).x > 4.5, "starts out under the finger");
});

test("a released card starts its flight home from where the finger left it", () => {
  const pose = { x: 100, y: 40, scale: 0.9, radius: 28, lift: 1 };
  const rect = { x: 20, y: 60, width: 200, height: 200 };
  const at = { x: 118, y: 94, width: 180, height: 180 };
  const artwork = { src: "a", rect, size: { width: 1, height: 1 }, opacity: 1 };
  const detail = {
    surface: rect,
    cover: rect,
    coverRadius: 10,
    artworks: [{ ...artwork, shape: { rect, radius: 10 } }],
  } as unknown as SourceGeometry;
  const title = {
    rect,
    fontSize: "20px",
    lineHeight: "normal",
    letterSpacing: "-1px",
  } as TitleGeometry;
  const posed = posedGeometry(pose, detail, title);
  assert.deepEqual([posed.cover, posed.coverRadius], [at, 9]);
  assert.deepEqual(posed.artworks?.[0]?.rect, at);
  assert.deepEqual(posed.artworks?.[0]?.shape, { rect: at, radius: 9 });
  const { geometry } = posed.titles![0]!;
  assert.deepEqual(
    [geometry.rect, geometry.fontSize, geometry.lineHeight, geometry.letterSpacing],
    [at, "18px", "normal", "-0.9px"],
  );
  assert.equal(posedGeometry(pose).cover, undefined);
});

// What a host test does not provide answers with itself.
const any: any = new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === "then" ? undefined : any),
  apply: () => any,
});

/** The page host's script, run without a browser. */
function setupHost(mocks: Record<string, unknown>, Page = any) {
  const known: Record<string, unknown> = {
    ref: (value: unknown) => ({ value }),
    defineComponent: (component: unknown) => component,
  };
  mocks.vue = new Proxy(known, { get: (_, name: string) => known[name] ?? any });
  const { descriptor } = parse(readFileSync("src/components/Navigation/AppLayerHost.vue", "utf8"));
  const { code } = transformSync(
    compileScript(descriptor, { id: "host", inlineTemplate: false }).content,
    { loader: "ts", format: "cjs" },
  );
  const module = { exports: {} as any };
  const globals = {
    ref: (value: unknown) => ({ value }),
    computed: () => any,
    watch() {},
    nextTick: any,
    onMounted() {},
    onBeforeUnmount() {},
    HTMLElement: Page,
    window: { matchMedia: () => ({ matches: false }), addEventListener() {} },
    document: any,
  };
  new Function("module", "exports", "require", ...Object.keys(globals), code)(
    module,
    module.exports,
    (id: string) => mocks[id] ?? any,
    ...Object.values(globals),
  );
  return module.exports.default.setup({}, { expose() {}, emit() {} });
}

test("a page out of the document is removed at once and leaves the switch on screen alone", () => {
  class Page {
    isConnected: boolean;
    style = {};
    inert = false;
    constructor(isConnected: boolean) {
      this.isConnected = isConnected;
    }
    getAttribute = () => null;
    setAttribute() {}
    removeAttribute() {}
  }
  const animated: unknown[] = [];
  const fade = { leave: (element: unknown) => animated.push(element) };
  const host = setupHost({ "./usePageFade": { usePageFade: () => fade } }, Page);

  let removed = 0;
  const dropped = new Page(false);
  host.beforeLeave(dropped);
  host.leave(dropped, () => removed++);
  assert.equal(removed, 1);
  assert.equal(dropped.inert, false);
  assert.deepEqual(animated, []);

  const shown = new Page(true);
  host.beforeLeave(shown);
  host.leave(shown, () => removed++);
  assert.equal(removed, 1, "a page on screen waits for its animation");
  assert.deepEqual(animated, [shown]);
});

async function pageStack(keepsTabs?: () => boolean) {
  const { router, navigation: nav } = await fixture();
  const { entries, showNext } = createPageStack(router, nav, keepsTabs);
  return {
    nav,
    entries,
    showNext,
    /** The pages in memory, the one shown in brackets. */
    held: () => entries.map(({ key, shown }) => (shown ? `[${key}]` : key)).join(" "),
    open: async (path: string) => {
      await nav.openPage(path);
      showNext();
    },
    back: async () => {
      await traversed(router, () => nav.closeTop());
      showNext();
    },
  };
}

test("the page stack shows one page at a time, and a hidden one keeps its route", async () => {
  const { nav, entries, showNext, held } = await pageStack();
  assert.equal(held(), "[/]");
  await nav.openPage("/artist?id=8");
  assert.equal(held(), "/ /artist:8", "the old page goes before the new one comes");
  showNext();
  assert.equal(held(), "/ [/artist:8]");
  await nav.replacePage("/artist?id=8&page=2");
  assert.equal(held(), "/ [/artist:8]", "the same page at another address stays");
  assert.deepEqual(
    entries.map(({ route }) => route.fullPath),
    ["/", "/artist?id=8&page=2"],
  );
  await nav.openPage("/album?id=1");
  await nav.openPage("/album?id=2");
  showNext();
  assert.equal(held(), "/ /artist:8 /album:1 [/album:2]", "a page passed by is never shown");
});

test("a full page stack drops closed pages first, then the one furthest down", async () => {
  const { nav, showNext, held, open, back } = await pageStack();
  await open("/artist?id=8");
  for (const id of [1, 2, 3, 1]) {
    await open(`/album?id=${id}`);
    await back();
  }
  assert.equal(held(), "/ [/artist:8] /album:1 /album:2 /album:3");
  await open("/album?id=4");
  assert.equal(held(), "/ /artist:8 /album:1 /album:3 [/album:4]", "2 was closed longest ago");
  await open("/album?id=5");
  await open("/album?id=6");
  assert.equal(held(), "/ /artist:8 /album:4 /album:5 [/album:6]", "back leads to all of these");
  await open("/album?id=7");
  assert.equal(held(), "/artist:8 /album:4 /album:5 /album:6 [/album:7]", "no closed page is left");

  await nav.replacePage("/album?id=8");
  assert.equal(
    held(),
    "/album:4 /album:5 /album:6 /album:7 /album:8",
    "the page replaced is closed, but still has to leave the screen",
  );
  showNext();
  await open("/album?id=9");
  assert.equal(held(), "/album:4 /album:5 /album:6 /album:8 [/album:9]", "now it goes first");
});

test("main tabs stay on a phone, however many pages are opened over them", async () => {
  const { nav, entries, showNext, held, open } = await pageStack(() => true);
  const tab = async (...to: Parameters<typeof nav.switchRoot>) => {
    await nav.switchRoot(...to);
    showNext();
  };
  const staying = () =>
    entries
      .filter(({ stays }) => stays)
      .map(({ key }) => key)
      .join(" ");
  await nav.switchRoot("discover", "/discover");
  assert.equal(staying(), "/", "a tab is put in the document only once it is shown");
  showNext();
  await tab("library", "/local");
  for (const id of [1, 2, 3, 4, 5, 6]) await open(`/album?id=${id}`);
  assert.equal(staying(), "/ /discover/:category? /local");
  assert.equal(
    held(),
    "/ /discover/:category? /local /album:2 /album:3 /album:4 /album:5 [/album:6]",
    "the other pages have the limit to themselves",
  );
  await tab("home", "/");
  await tab("library", "/user");
  assert.equal(staying(), "/ /discover/:category? /user", "signing in replaces the library tab");
});

test("a tab that stays tells what is on it when it is left and comes back", async () => {
  const seen: string[] = [];
  const probe = (name: string) =>
    defineComponent(() => {
      usePageShown(
        () => seen.push(`${name} shown`),
        () => seen.push(`${name} hidden`),
      );
      return () => null;
    });
  const [First, Second, Outer] = [probe("first"), probe("second"), probe("outer")];
  const tab = ref<boolean | undefined>(true);
  const inner = shallowRef(First);
  const node = () => ({ parent: null as unknown });
  const { createApp } = createRenderer<any, any>({
    createElement: node,
    createText: node,
    createComment: node,
    insert: (el, parent) => void (el.parent = parent),
    remove: (el) => void (el.parent = null),
    parentNode: (el) => el.parent,
    nextSibling: () => null,
    patchProp() {},
    setText() {},
    setElementText() {},
  });
  createApp({
    setup() {
      provide(tabShownKey, tab);
      return () => [h(Outer), h(KeepAlive, null, () => h(inner.value))];
    },
  }).mount(node());
  await nextTick();
  inner.value = Second;
  await nextTick();
  seen.length = 0;

  tab.value = false;
  await nextTick();
  assert.deepEqual(seen.splice(0).sort(), ["outer hidden", "second hidden"]);
  tab.value = true;
  await nextTick();
  assert.deepEqual(seen.sort(), ["outer shown", "second shown"], "not the page put away inside it");
});

// macOS WebKit never frees an animation that still has a finish handler, nor the page it ran in.
test("an animation that has finished or was cancelled keeps no finish handler", async (t) => {
  const started: { onfinish: (() => void) | null; cancelled: boolean }[] = [];
  class Box extends EventTarget {
    style = { setProperty() {} };
    animate() {
      const animation = {
        onfinish: null as (() => void) | null,
        cancelled: false,
        playState: "running",
        currentTime: 0,
        playbackRate: 1,
        play() {},
        pause() {},
        cancel() {
          animation.cancelled = true;
        },
      };
      started.push(animation);
      return animation;
    }
  }
  // Imported here, it is the ES build the app ships and the patch covers, not the CommonJS one.
  const { animateMini } = await import("motion-v");
  const globals = globalThis as Record<string, unknown>;
  const saved = { Element: globals.Element, getComputedStyle: globals.getComputedStyle };
  t.after(() => Object.assign(globals, saved));
  Object.assign(globals, { Element: Box, getComputedStyle: () => ({ opacity: "1" }) });
  const fade = () =>
    animateMini(new Box() as unknown as HTMLElement, { opacity: [0, 1] }, { duration: 0.1 });

  const finished = fade();
  assert.ok(started[0].onfinish, "it waits for the end while it runs");
  started[0].onfinish();
  await finished;
  assert.equal(started[0].onfinish, null);
  assert.ok(started[0].cancelled);
  finished.play();
  assert.ok(started[0].onfinish, "played again, it can finish again");

  fade().cancel();
  assert.equal(started[1].onfinish, null);
});
