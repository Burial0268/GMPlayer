import { watch, type Ref } from "vue";
import { useLayerNavigation } from "@/utils/navigation";
import { remember, viewStateKey, type AppLayer } from "@/utils/navigation/layers";
import { currentPageScroller } from "@/utils/ui/pageScroller";

interface Offset {
  top: number;
  left: number;
}

/** Where every page was left, and the scroller while one page takes over from another. */
export function usePageScroll(host: Ref<HTMLElement | undefined>, scrolled: (top: number) => void) {
  const navigation = useLayerNavigation();
  const offsets = new Map<string, Offset>();
  let unlock: (() => void) | undefined;
  let hostStyle: string | null | undefined;
  let lastTop = 0;

  const page = (): AppLayer | undefined =>
    [...navigation.state.value.layers].reverse().find((layer) => layer.presentation === "page");
  const offsetOf = (layer: AppLayer | undefined): Offset =>
    (layer && offsets.get(viewStateKey(layer))) ?? { top: 0, left: 0 };

  const save = () => {
    const element = currentPageScroller();
    const layer = page();
    if (element && layer)
      remember(offsets, viewStateKey(layer), { top: element.scrollTop, left: element.scrollLeft });
  };

  const lock = (element: HTMLElement, property: "overflow-y" | "touch-action", value: string) => {
    const before = element.style.getPropertyValue(property);
    element.style.setProperty(property, value);
    unlock = () => element.style.setProperty(property, before);
  };

  const release = () => {
    unlock?.();
    unlock = undefined;
    if (host.value && hostStyle !== undefined) {
      if (hostStyle === null) host.value.removeAttribute("style");
      else host.value.setAttribute("style", hostStyle);
    }
    hostStyle = undefined;
  };

  /** Wide layouts have one scroller for all pages: it goes to where the page coming in was left. */
  const takeOver = () => {
    const scroller = currentPageScroller();
    if (!host.value || !scroller) return;
    const saved = offsetOf(page());
    hostStyle = host.value.getAttribute("style");
    // Restore before KeepAlive activation so virtual rows see the parent's position immediately.
    host.value.style.minHeight = `${Math.max(scroller.clientHeight, saved.top + scroller.clientHeight)}px`;
    scroller.scrollTo({ ...saved, behavior: "instant" });
    lock(scroller, "overflow-y", "hidden");
  };

  /** A phone's page has its own scroller, `own`. Returns what puts it back again once it is up. */
  const restore = (own: HTMLElement | null) => {
    const saved = offsetOf(page());
    lastTop = saved.top; // a new page fires no scroll event, and a resize puts this offset back
    // Before the page's activated hooks and the first paint: moving a page resets its scroller.
    own?.scrollTo({ ...saved, behavior: "instant" });
    // Not by `overflow`: the scroller would lose its layer, and all of the page is drawn anew when it
    // gets one back, which showed as a blank frame at the end on a phone.
    if (own) lock(own, "touch-action", "none");
    return () => {
      // A page rebuilt after eviction may have been too short to go back to its place until now.
      if (own && own.scrollTop < saved.top) own.scrollTo({ ...saved, behavior: "instant" });
    };
  };

  // Another view of the page already up (its tab, its search) has an offset of its own.
  watch(
    () => navigation.transition.value.id,
    () => {
      const change = navigation.transition.value;
      const from = change.from.at(-1);
      const to = change.to.at(-1);
      if (
        !change.routeChanged &&
        from?.presentation === "page" &&
        to?.presentation === "page" &&
        from.route !== to.route
      )
        currentPageScroller()?.scrollTo({ ...offsetOf(to), behavior: "instant" });
    },
    { flush: "post" },
  );

  return {
    offsetOf,
    save,
    release,
    takeOver,
    restore,
    /** Turning a phone can swap the scroller; the scroll events of the swap come after this. */
    carryOver: () => currentPageScroller()?.scrollTo({ top: lastTop, behavior: "instant" }),
    // Scroll events do not bubble; captured, they come from whichever scroller is in charge.
    onScroll: (event: Event) => {
      if (event.target !== currentPageScroller()) return;
      lastTop = (event.target as HTMLElement).scrollTop;
      scrolled(lastTop);
    },
  };
}

export type PageScroll = ReturnType<typeof usePageScroll>;
