import type { RouteLocationNormalized } from "vue-router";
import { refFromQuery, refToQuery } from "@/utils/library/playlistSource";

/** The main tabs, in the order the tab bar shows them. */
export const ROOTS = ["home", "discover", "library", "settings"] as const;
export type RootEntry = (typeof ROOTS)[number];
export type LayerKind = "page" | "search" | "player" | "lyrics" | "queue" | "share";
/** What opens over the page instead of taking its place. */
export type OverlayKind = Exclude<LayerKind, "page">;
export type LayerDirection = "push" | "pop" | "root" | "replace" | "none";
export type SourceKind = "card" | "cover" | "control";
export type NavigationRoute = Pick<
  RouteLocationNormalized,
  "path" | "fullPath" | "query" | "matched" | "meta"
>;

export interface LayerSource {
  id: string;
  ownerId: string;
  kind: SourceKind;
  identity?: string;
}

export interface AppLayer {
  id: string;
  parentId?: string;
  kind: LayerKind;
  root: RootEntry;
  isRoot: boolean;
  route: string;
  pageKey: string;
  label: string;
  source?: LayerSource;
  presentation:
    | "page"
    | "search"
    | "player"
    | "lyrics-player"
    | "queue-player"
    | "queue-floating"
    | "share-player";
  search?: { query: string; phase: "input" | "results" };
}

export interface LayerHistory {
  version: 1;
  entryId: string;
  layers: AppLayer[];
}

export interface LayerTransition {
  id: number;
  direction: LayerDirection;
  from: AppLayer[];
  to: AppLayer[];
  source?: LayerSource;
  routeChanged: boolean;
}

export const HISTORY_KEY = "gmplayerLayers";
export const MAX_LAYERS = 32;
export const MAX_VIEW_STATES = 64;

let serial = 0;
const session = Date.now().toString(36);
export const nextLayerId = () => `${session}-${(++serial).toString(36)}`;
export const topLayer = (layers: readonly AppLayer[]) => layers.at(-1);
export const viewStateKey = (layer: AppLayer) => `${layer.id}:${layer.route}`;

// Page data, history entries and a clicked card have deliberately different keys.
export function pageCacheKey(route: NavigationRoute): string {
  const record = route.matched[0];
  const base = record?.path ?? route.path;
  if (base === "/search") return `${base}:${String(route.query.keywords ?? "")}`;
  if (base === "/local/playlist") {
    const query = Object.entries(refToQuery(refFromQuery(route.query))).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return `${base}:${JSON.stringify(query)}`;
  }
  if (base === "/local/song") return `${base}:${String(route.query.key ?? "")}`;
  const id = route.query.id;
  return `${base}${id === null || id === undefined ? "" : `:${String(id)}`}`;
}

export function pageLayer(route: NavigationRoute, parent?: AppLayer): AppLayer {
  const root = route.meta.navigationRoot;
  const isSearch = route.matched[0]?.name === "search";
  return {
    id: nextLayerId(),
    parentId: root ? undefined : parent?.id,
    kind: isSearch ? "search" : "page",
    root: root ?? parent?.root ?? route.meta.navigationFallback ?? "home",
    isRoot: Boolean(root),
    route: route.fullPath,
    pageKey: pageCacheKey(route),
    label: route.meta.navigationLabel ?? "",
    presentation: "page",
    ...(isSearch
      ? { search: { query: String(route.query.keywords ?? ""), phase: "results" as const } }
      : {}),
  };
}

/** `next` where `previous` was: the same place on the stack, opened from the same card. */
export const inPlaceOf = (previous: AppLayer, next: AppLayer): AppLayer => ({
  ...next,
  id: previous.id,
  parentId: previous.parentId,
  source: previous.source,
  root: previous.root,
  isRoot: previous.isRoot,
});

const overlayLabels: Record<OverlayKind, string> = {
  search: "navigation.search",
  player: "navigation.player",
  lyrics: "player.controls.lyrics",
  queue: "general.name.playlists",
  share: "player.share.title",
};

/** A layer over the page or player `previous`, on the same route. */
export function overlayLayer(
  kind: OverlayKind,
  previous: AppLayer,
  route: NavigationRoute,
  query?: string,
): AppLayer {
  // Lyrics and the player's queue are peers: one replaces the other, so back from either returns to
  // the player, never to the other.
  const peer =
    (kind === "lyrics" || kind === "queue") &&
    (previous.presentation === "lyrics-player" || previous.presentation === "queue-player");
  const presentations: Record<OverlayKind, AppLayer["presentation"]> = {
    search: "search",
    player: "player",
    lyrics: "lyrics-player",
    queue: previous.kind === "player" || peer ? "queue-player" : "queue-floating",
    share: "share-player",
  };
  const layer: AppLayer = {
    id: nextLayerId(),
    parentId: peer ? previous.parentId : previous.id,
    kind,
    root: previous.root,
    isRoot: false,
    route: route.fullPath,
    pageKey: pageCacheKey(route),
    label: overlayLabels[kind],
    presentation: presentations[kind],
  };
  // Over a results page the input stacks on top and starts from the field's term (the results'
  // query unless cleared): cancel pops back to those results. Turning the results layer itself into
  // the input made cancel pop it too.
  if (kind === "search") {
    const shown = previous.kind === "search" ? previous.search?.query : undefined;
    layer.search = { query: query ?? shown ?? "", phase: "input" };
  }
  return layer;
}

export function layerDirection(
  from: readonly AppLayer[],
  to: readonly AppLayer[],
  historyDirection?: "back" | "forward" | "",
): LayerDirection {
  const previous = topLayer(from);
  const next = topLayer(to);
  if (!previous || !next) return "none";
  if (previous.id === next.id) return "replace";
  if (previous.root !== next.root || (previous.isRoot && next.isRoot)) return "root";
  // A root under a page opened by its address is not in `from`.
  if (next.isRoot || from.some((layer) => layer.id === next.id)) return "pop";
  if (to.some((layer) => layer.id === previous.id)) return "push";
  return historyDirection === "back" ? "pop" : "push";
}

export function visibleOverlays(layers: readonly AppLayer[]): AppLayer[] {
  let page = -1;
  for (let i = layers.length - 1; i >= 0; i--) {
    if (layers[i].presentation === "page") {
      page = i;
      break;
    }
  }
  const overlays = layers.slice(page + 1);
  const top = topLayer(overlays);
  if (!top) return [];
  // Pages of the player show over its background, so it stays presented, and the lyrics stay under
  // a share opened from them.
  if (
    top.presentation === "lyrics-player" ||
    top.presentation === "queue-player" ||
    top.presentation === "share-player"
  ) {
    return overlays.filter(
      (layer) =>
        layer.kind === "player" || layer.presentation === "lyrics-player" || layer.id === top.id,
    );
  }
  return [top];
}

export function remember<K, V>(cache: Map<K, V>, key: K, value: V, limit = MAX_VIEW_STATES) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > limit) cache.delete(cache.keys().next().value as K);
}
