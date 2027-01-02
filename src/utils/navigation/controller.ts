import { computed, readonly, ref, shallowRef } from "vue";
import type { RouteLocationNormalized, RouteLocationRaw, Router } from "vue-router";
import {
  inPlaceOf,
  layerDirection,
  nextLayerId,
  overlayLayer,
  pageCacheKey,
  pageLayer,
  topLayer,
  visibleOverlays,
  type AppLayer,
  type LayerHistory,
  type LayerKind,
  type LayerSource,
  type LayerTransition,
  type OverlayKind,
  type RootEntry,
  type SourceKind,
} from "./layers";
import { boundLayers, historyData, readLayerHistory, writeLayerHistory } from "./history";
import { captureSource } from "./sources";

export interface OpenPageOptions {
  origin?: Event | HTMLElement;
  kind?: SourceKind;
  identity?: string;
  /** What the back control of a page opened from this one says; its route's label otherwise. */
  label?: string;
  /** Goes back to the page wherever it is on the stack, closing what was opened over it. */
  reuse?: boolean;
}

/** `libraryRoute` answers where the library root lives now; it moves on login/logout. */
export function createLayerNavigation(router: Router, libraryRoute: () => string = () => "/local") {
  const state = shallowRef<LayerHistory>({ version: 1, entryId: nextLayerId(), layers: [] });
  const transition = shallowRef<LayerTransition>({
    id: 0,
    direction: "none",
    from: [],
    to: [],
    routeChanged: false,
  });
  const transitioning = ref(false);
  /** What stands beside the page without being a layer over it: one at a time. */
  const docked = ref<"queue" | "lyrics">();
  const beforeListeners = new Set<() => void>();
  const cancelListeners = new Set<() => void>();
  const roots = new Map<RootEntry, AppLayer>();
  let backPending = false;
  let pendingNavigation: RouteLocationNormalized | undefined;
  let pop:
    | { state?: LayerHistory; position?: number; direction: "back" | "forward" | "" }
    | undefined;
  const transactions = new WeakMap<
    RouteLocationNormalized,
    { from: LayerHistory; pop: typeof pop }
  >();

  const current = computed(() => topLayer(state.value.layers));
  const overlays = computed(() => visibleOverlays(state.value.layers));
  const presentedOverlays = computed(() => {
    if (transitioning.value && !overlays.value.length)
      return visibleOverlays(transition.value.from);
    return overlays.value;
  });
  const playerVisible = computed(() =>
    presentedOverlays.value.some((layer) => layer.kind === "player"),
  );
  const queueVisible = computed(
    () =>
      docked.value === "queue" ||
      presentedOverlays.value.some((layer) => layer.presentation === "queue-floating"),
  );
  const lyricPreviewVisible = computed(() => docked.value === "lyrics");
  const playerQueueVisible = computed(() =>
    overlays.value.some((layer) => layer.presentation === "queue-player"),
  );
  const playerLyricsVisible = computed(() =>
    overlays.value.some((layer) => layer.presentation === "lyrics-player"),
  );
  const playerShareVisible = computed(() => current.value?.presentation === "share-player");
  const searchVisible = computed(() => current.value?.presentation === "search");
  const searchLayer = computed(() =>
    [...state.value.layers].reverse().find((layer) => layer.kind === "search"),
  );
  const canGoBack = computed(
    () => state.value.layers.length > 1 || Boolean(current.value && !current.value.isRoot),
  );

  /** The router numbers the history's entries: the same number again is an entry replaced. */
  const positionNow = () => router.options.history.state.position as number | undefined;
  let position: number | undefined;
  const stopHistory = router.options.history.listen((_to, _from, info) => {
    pop = {
      state: readLayerHistory(router.options.history.state),
      position: positionNow(),
      direction: info.direction,
    };
  });

  const stopBefore = router.beforeEach((to) => {
    pendingNavigation = to;
    transactions.set(to, { from: state.value, pop });
    beforeListeners.forEach((listener) => listener());
  });

  /** `replaced`: the top of `from` has lost its history entry to `to`, and back does not lead to it. */
  function inferLayers(
    to: RouteLocationNormalized,
    from: AppLayer[],
    replaced: boolean,
  ): AppLayer[] {
    const previous = topLayer(from);
    const below = replaced ? from.slice(0, -1) : from;
    const next = pageLayer(to, topLayer(below));
    const sameSearch = previous?.kind === "search" && next.kind === "search";
    if (previous && (previous.pageKey === next.pageKey || sameSearch)) {
      return [...from.slice(0, -1), inPlaceOf(previous, next)];
    }
    return next.isRoot ? [next] : [...below, next];
  }

  const stopAfter = router.afterEach((to, from, failure) => {
    const transaction = transactions.get(to);
    if (failure) {
      // A late failure belongs to its own request, not the surface now being presented.
      if (pendingNavigation !== to) return;
      pendingNavigation = undefined;
      if (transaction?.pop === pop) pop = undefined;
      backPending = false;
      cancelListeners.forEach((listener) => listener());
      return;
    }
    pendingNavigation = undefined;
    if (to.meta.standalone) return;
    const previous = transaction?.from ?? state.value;
    const requested = readLayerHistory(router.options.history.state) ?? transaction?.pop?.state;
    const requestedTop = requested && topLayer(requested.layers);
    const matches =
      requestedTop &&
      (requestedTop.route === to.fullPath || requestedTop.pageKey === pageCacheKey(to));
    const adopts =
      matches &&
      (requested.entryId !== previous.entryId || transaction?.pop || !previous.layers.length);
    // A back into a page that turns visitors away ends on the entry it went to, not on the one it left.
    const at = transaction?.pop ?? { state: previous, position };
    const replaced = at.position !== undefined && at.position === positionNow();
    const layers = boundLayers(
      adopts
        ? requested.layers.map((layer, index) =>
            index === requested.layers.length - 1 ? { ...layer, route: to.fullPath } : layer,
          )
        : inferLayers(to, (replaced ? at.state?.layers : previous.layers) ?? [], replaced),
    );
    const entryId = adopts ? requested.entryId : nextLayerId();
    const direction = layerDirection(previous.layers, layers, transaction?.pop?.direction);
    const next = topLayer(layers)!;
    const routeChanged =
      from.fullPath !== to.fullPath &&
      (!previous.layers.length || pageCacheKey(from) !== pageCacheKey(to));
    transition.value = {
      id: transition.value.id + 1,
      direction,
      from: previous.layers,
      to: layers,
      source: direction === "pop" ? topLayer(previous.layers)?.source : next.source,
      routeChanged,
    };
    transitioning.value = routeChanged && previous.layers.length > 0;
    state.value = { version: 1, entryId, layers };
    if (next.isRoot) roots.set(next.root, next);
    writeLayerHistory(router.options.history, state.value);
    position = positionNow();
    if (transaction?.pop === pop) pop = undefined;
    backPending = false;
  });

  const stopError = router.onError((_error, to) => {
    if (pendingNavigation !== to) return;
    pendingNavigation = undefined;
    pop = undefined;
    backPending = false;
    cancelListeners.forEach((listener) => listener());
  });

  function go(to: RouteLocationRaw, layers: AppLayer[], replace = false) {
    const resolved = router.resolve(to);
    const value: LayerHistory = { version: 1, entryId: nextLayerId(), layers: boundLayers(layers) };
    return router[replace ? "replace" : "push"]({
      path: resolved.path,
      query: resolved.query,
      hash: resolved.hash,
      force: true,
      state: historyData(value),
    });
  }

  function sourceFor(options: OpenPageOptions): LayerSource | undefined {
    return current.value
      ? captureSource(options.origin, current.value.id, options.kind, options.identity)
      : undefined;
  }

  function openPage(to: RouteLocationRaw, options: OpenPageOptions = {}) {
    const parent = current.value;
    const next = pageLayer(router.resolve(to), parent);
    const layers = state.value.layers;
    let shown = layers.length - 1;
    while (
      shown > 0 &&
      (layers[shown].presentation !== "page" ||
        (options.reuse && layers[shown].pageKey !== next.pageKey))
    )
      shown--;
    // The page on screen, or the one right under the player: two entries of it would make a back that
    // changes nothing, and a back gesture with nothing below to show.
    if (layers[shown]?.presentation === "page" && layers[shown].pageKey === next.pageKey) {
      // It may stand on another tab or section.
      const arrive = () => (current.value?.route === next.route ? undefined : replacePage(to));
      if (shown === layers.length - 1) return arrive();
      if (backPending) return;
      backPending = true;
      const stop = router.afterEach((_to, _from, failure) => {
        stop();
        if (!failure) void arrive();
      });
      router.go(shown + 1 - layers.length);
      return;
    }
    if (parent) {
      next.isRoot = false;
      next.root = parent.root;
      next.parentId = parent.id;
    }
    if (options.label) next.label = options.label;
    next.source = sourceFor(options);
    return go(to, [...layers, next]);
  }

  function replacePage(to: RouteLocationRaw) {
    const previous = current.value;
    if (!previous) return router.replace(to);
    const next = inPlaceOf(previous, pageLayer(router.resolve(to)));
    return go(to, [...state.value.layers.slice(0, -1), next], true);
  }

  function switchRoot(root: RootEntry, fallback: RouteLocationRaw, replace = false) {
    const saved = roots.get(root);
    const fallbackRoute = router.resolve(fallback);
    // The library destination can change after login/logout.
    const to =
      saved && pageCacheKey(router.resolve(saved.route)) === pageCacheKey(fallbackRoute)
        ? saved.route
        : fallback;
    if (
      current.value?.isRoot &&
      current.value.root === root &&
      current.value.route === router.resolve(to).fullPath
    )
      return;
    const next = saved && saved.route === to ? saved : pageLayer(router.resolve(to));
    return go(
      to,
      [{ ...next, root, isRoot: true, parentId: undefined, source: undefined }],
      replace,
    );
  }

  function openTemporary(kind: OverlayKind, options: OpenPageOptions = {}, query?: string) {
    const previous = current.value;
    if (!previous || (previous.kind === kind && previous.presentation !== "page")) return;
    const next = overlayLayer(kind, previous, router.currentRoute.value, query);
    next.source = sourceFor(options);
    const layers = state.value.layers;
    return next.parentId === previous.id
      ? go(next.route, [...layers, next])
      : go(next.route, [...layers.slice(0, -1), next], true);
  }

  function closeTop(expected?: LayerKind): boolean {
    if (backPending) return true;
    const top = current.value;
    if (!top || (expected && expected !== top.kind)) return false;
    if (state.value.layers.length > 1) {
      backPending = true;
      router.back();
      return true;
    }
    if (!top.isRoot) {
      backPending = true;
      const target = rootRoute(top);
      void go(target, [pageLayer(router.resolve(target))], true);
      return true;
    }
    return false;
  }

  /** Where the root a page without parents belongs to lives. */
  function rootRoute({ root, route }: AppLayer): string {
    if (root === "discover") return "/discover";
    if (root !== "library") return "/";
    // A local detail page belongs to the local library whoever is signed in.
    return route.startsWith("/local") ? "/local" : libraryRoute();
  }

  /** The player with its pages (lyrics, queue, share) over it, in one step back. */
  function closePlayer(): boolean {
    if (backPending) return true;
    const layers = state.value.layers;
    let player = layers.length - 1;
    while (player > 0 && layers[player].kind !== "player") player--;
    if (player < 1) return false;
    backPending = true;
    router.go(player - layers.length);
    return true;
  }

  function updateSearchQuery(query: string) {
    const top = current.value;
    // Only the input layer: a results layer's query is its route's, kept in history.
    if (top?.search?.phase !== "input" || top.search.query === query) return;
    const next: AppLayer = { ...top, search: { query, phase: "input" } };
    state.value = { ...state.value, layers: [...state.value.layers.slice(0, -1), next] };
    writeLayerHistory(router.options.history, state.value);
  }

  function openQueue(options: OpenPageOptions = {}) {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1041px)").matches &&
      current.value?.kind !== "player"
    ) {
      docked.value = "queue";
      return;
    }
    return openTemporary("queue", options);
  }

  function closeQueue() {
    if (current.value?.kind === "queue") return closeTop("queue");
    if (docked.value === "queue") docked.value = undefined;
    return true;
  }

  /** The lyrics beside the page, in the queue's place or over the page where that does not fit. */
  function toggleLyricPreview() {
    docked.value = lyricPreviewVisible.value ? undefined : "lyrics";
  }

  return {
    state: readonly(state),
    current,
    transition: readonly(transition),
    isTransitioning: readonly(transitioning),
    overlays,
    presentedOverlays,
    playerVisible,
    queueVisible,
    lyricPreviewVisible,
    playerQueueVisible,
    playerLyricsVisible,
    playerShareVisible,
    searchVisible,
    searchLayer,
    canGoBack,
    openPage,
    replacePage,
    switchRoot,
    openQueue,
    closeQueue,
    toggleLyricPreview,
    closeTop,
    closePlayer,
    updateSearchQuery,
    syncQueueLayout: (inline: boolean) => {
      if (inline && current.value?.presentation === "queue-floating") {
        docked.value = "queue";
        closeTop("queue");
      } else if (!inline && docked.value === "queue") {
        docked.value = undefined;
        void openTemporary("queue");
      }
    },
    openSearch: (origin?: Event | HTMLElement, query?: string) =>
      openTemporary("search", { origin }, query),
    openPlayer: (origin?: Event | HTMLElement) => openTemporary("player", { origin }),
    // Over the player or its queue, which they replace.
    openLyrics: () =>
      current.value?.kind === "player" || current.value?.presentation === "queue-player"
        ? openTemporary("lyrics")
        : undefined,
    closeLyrics: () => closeTop("lyrics"),
    // Only over the player (its queue page included): the share layer is one of its pages.
    openShare: () =>
      overlays.value.some((layer) => layer.kind === "player") ? openTemporary("share") : undefined,
    hasLayer: (kind: LayerKind) => state.value.layers.some((layer) => layer.kind === kind),
    finishTransition: (id: number) => {
      if (transition.value.id === id) transitioning.value = false;
    },
    onBeforeNavigation: (listener: () => void) => {
      beforeListeners.add(listener);
      return () => beforeListeners.delete(listener);
    },
    onNavigationCancelled: (listener: () => void) => {
      cancelListeners.add(listener);
      return () => cancelListeners.delete(listener);
    },
    dispose: () => {
      stopHistory();
      stopBefore();
      stopAfter();
      stopError();
      beforeListeners.clear();
      cancelListeners.clear();
    },
  };
}

export type LayerNavigation = ReturnType<typeof createLayerNavigation>;
