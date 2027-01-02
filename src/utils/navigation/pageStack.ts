import { shallowReactive, watch } from "vue";
import type { RouteLocationNormalizedLoaded, Router } from "vue-router";
import type { LayerNavigation } from "./controller";
import { pageCacheKey, type RootEntry } from "./layers";

const MAX_PAGES = 5;

/**
 * A page in memory. Its RouterView, Transition (it comes with the page, hence `appear`) and KeepAlive
 * are its own and go with it. Its route stands still while it is hidden.
 */
interface PageEntry {
  key: string;
  route: RouteLocationNormalizedLoaded;
  shown: boolean;
  used: number;
  /** The main tab the page is, where tabs are kept: it does not count towards `MAX_PAGES`. */
  tab?: RootEntry;
  /** A tab that has been shown, and stays in the document from then on. */
  stays: boolean;
}

/**
 * The pages held in memory, at most one of them shown. `AppLayerHost` renders them. `keepsTabs` is
 * asked once for each page, when it is first opened.
 */
export function createPageStack(
  router: Router,
  navigation: LayerNavigation,
  keepsTabs = () => false,
) {
  const entries = shallowReactive<PageEntry[]>([]);
  let uses = 0;
  // The page to show once the old one has begun to leave, or on wide layouts has left.
  let next: PageEntry | undefined;

  // The old page goes first, or its `onDeactivated` would undo what the new page's `onActivated` has
  // just set (the play bar, in VideoView).
  function showNext() {
    if (next) show(next);
    next = undefined;
  }

  function show(entry: PageEntry) {
    entry.stays = Boolean(entry.tab);
    entry.shown = true;
  }

  // The router sets the route just before the back stack, so with a new stack both are the new ones.
  watch(
    () => navigation.state.value.layers,
    (layers) => {
      if (!layers.length) return; // before the first route resolves
      const route = router.currentRoute.value;
      const key = pageCacheKey(route);
      let entry = entries.find((held) => held.key === key);
      if (!entry) {
        // With an id it is a page opened from the tab, one section of the settings.
        const tab = keepsTabs() && !route.query.id ? route.meta.navigationRoot : undefined;
        entry = shallowReactive<PageEntry>({
          key,
          route,
          shown: false,
          used: 0,
          tab,
          stays: false,
        });
        entries.push(entry);
      }
      entry.route = route;
      entry.used = ++uses;
      const old = entries.find((held) => held.shown && held !== entry);
      if (old) old.shown = false;
      if (old || next) next = entry;
      else show(entry);
      // Pages back does not lead to go first (-1), the one visited longest ago before the others;
      // then the one furthest down the back stack. Never `old`: it is still on screen, and the new
      // page waits for it to leave.
      const stack = layers.map((layer) => layer.pageKey);
      const depth = (held: PageEntry) => stack.lastIndexOf(held.key);
      const others = entries.filter((held) => held !== entry && held !== old);
      // In place: a new order would move the page on screen in the document and reset its scroller.
      const drop = (held: PageEntry) => entries.splice(entries.indexOf(held), 1);
      // Signing in or out moves the library tab to another page.
      others.filter((held) => held.tab && held.tab === entry.tab && depth(held) < 0).forEach(drop);
      if (entries.filter((held) => !held.tab).length <= MAX_PAGES) return;
      const [first] = others
        .filter((held) => !held.tab)
        .sort((a, b) => depth(a) - depth(b) || a.used - b.used);
      drop(first);
    },
    { immediate: true, flush: "sync" },
  );

  return { entries, showNext };
}
