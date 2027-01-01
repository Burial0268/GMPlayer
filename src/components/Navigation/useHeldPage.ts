import type { Ref } from "vue";
import { useEdgeSwipeBack } from "@/composables/useEdgeSwipeBack";
import { useLayerNavigation } from "@/utils/navigation";
import {
  createBackSurface,
  poseTransform,
  scaleOf,
  type BackSurface,
} from "@/utils/navigation/backSurface";
import type { InterruptedSurface } from "@/utils/navigation/interruption";
import { pageHold } from "@/utils/navigation/pageChrome";
import { isHome, liveSource } from "@/utils/navigation/sources";
import { HIDDEN_PAGE, pageScrollerOf } from "@/utils/ui/pageScroller";
import { writeStyle } from "./pageStyles";
import type { PageScroll } from "./usePageScroll";

/** The parent page and the container it goes back to: KeepAlive's, or the host for a main tab. */
interface Under {
  element: HTMLElement;
  style: string | null;
  home: ParentNode;
}

/** The page a back gesture holds, until it is let go or the pop takes it over. */
export function useHeldPage(options: {
  host: Ref<HTMLElement | undefined>;
  /** The glass over the top of the page, which a gesture carries along with it. */
  glass: () => HTMLElement | null;
  offsetOf: PageScroll["offsetOf"];
  /** Puts pages still on their way in place. */
  settle: () => void;
}) {
  const { host } = options;
  const navigation = useLayerNavigation();
  // Pages KeepAlive holds, by cache key: a deactivated one keeps its DOM in a detached container.
  const pages = new Map<string, HTMLElement>();
  // An edge swipe in progress: the dragged page, and its parent shown under it. The parent stays
  // deactivated; it goes back on cancel, and a pop re-inserts it itself.
  let swipe:
    | { page: HTMLElement; surface: BackSurface; pageStyle: string | null; under?: Under }
    | undefined;
  // A committed edge swipe: the page still holds the finger's pose until the pop takes over.
  let released: { element: HTMLElement; surface: BackSurface; style: string | null } | undefined;
  // What travels with that page; it outlives `released`, until the pop has finished.
  let departing: BackSurface | undefined;
  // The source on the page below, taken out while its page is held: that page is the card, enlarged.
  let showHome: (() => void) | undefined;

  function rememberPage(key: string, page: unknown) {
    // Null on deactivation, when the DOM is still wanted.
    const element = (page as { $el?: unknown } | null)?.$el;
    if (!(element instanceof HTMLElement)) return;
    // A page dropped from the list is in no container at all.
    pages.forEach((held, heldKey) => {
      if (!held.parentNode) pages.delete(heldKey);
    });
    pages.set(key, element);
  }

  /** Lays the cached page one layer down under `current`, unless a pop reveals an overlay or the list dropped it. */
  function layUnder(current: HTMLElement): Under | undefined {
    const layer = navigation.state.value.layers.at(-2);
    if (layer?.presentation !== "page") return;
    const element = pages.get(layer.pageKey);
    if (!element?.parentNode || element === current) return;
    const under = { element, home: element.parentNode, style: element.getAttribute("style") };
    element.style.display = "";
    element.style.zIndex = "0";
    element.dataset.passive = "";
    // A main tab is there already, scrolled as it was, and moving it would lay it out again.
    if (under.home === host.value) return under;
    host.value!.prepend(element);
    // A detached scroller has lost its offset.
    const { top } = options.offsetOf(layer);
    pageScrollerOf(element.firstElementChild)?.scrollTo({ top, behavior: "instant" });
    return under;
  }

  const restoreUnder = ({ element, style }: Under) => {
    writeStyle(element, style);
    delete element.dataset.passive;
  };
  const sendHome = ({ element, home }: Under) => {
    if (home !== host.value) home.append(element);
  };

  function takeHome(below: HTMLElement | undefined) {
    const source = navigation.current.value?.source;
    const element = below && isHome(source) ? liveSource(source, below)?.element : undefined;
    if (!element) return false;
    const { opacity, transition } = element.style;
    element.style.transition = "none";
    element.style.opacity = "0";
    showHome = () => {
      element.style.opacity = opacity;
      // Committed before transitions are back on, or the element would fade in from nothing.
      getComputedStyle(element).getPropertyValue("opacity");
      element.style.transition = transition;
    };
    return true;
  }

  function returnHome() {
    showHome?.();
    showHome = undefined;
  }

  function begin(page: HTMLElement, how: { card: boolean; fromRight: boolean }) {
    // The search shows itself (SearchInp), and this lays it under the page.
    if (navigation.state.value.layers.at(-2)?.presentation === "search")
      document.documentElement.dataset.navigationOverlayHandoff = "";
    const under = layUnder(page);
    const pageStyle = page.getAttribute("style");
    // A page that came out of a card goes back as one, whichever gesture holds it.
    const card = takeHome(under?.element) || how.card;
    const surface = createBackSurface(page, { ...how, card, glass: options.glass() });
    swipe = { page, surface, pageStyle, under };
    return surface;
  }

  function end() {
    if (!swipe) return;
    const { page, surface, pageStyle, under } = swipe;
    swipe = undefined;
    delete document.documentElement.dataset.navigationOverlayHandoff;
    if (surface !== departing) surface.dispose();
    returnHome();
    writeStyle(page, pageStyle);
    if (!under) return;
    sendHome(under);
    restoreUnder(under);
  }

  useEdgeSwipeBack({
    page: () => {
      // A back right after a tap catches the page still opening: put it in place and take it.
      options.settle();
      const [page, another] = [...(host.value?.children ?? [])].filter(
        (element) => !element.matches(HIDDEN_PAGE),
      );
      if (!(page instanceof HTMLElement) || another) return;
      // The stack can be a page ahead of what is rendered.
      const top = pages.get(navigation.current.value?.pageKey ?? "");
      return top && top !== page ? undefined : page;
    },
    begin,
    end,
    commit: () => {
      if (!swipe) return;
      released = { element: swipe.page, surface: swipe.surface, style: swipe.pageStyle };
      departing = swipe.surface;
      pageHold.value = "leaving";
    },
  });

  function dropDeparting() {
    departing?.dispose();
    departing = undefined;
  }

  return {
    rememberPage,
    dropDeparting,
    /** The style a page let go had before the drag, for its transition to restore. */
    styleBefore: (element: HTMLElement) => (released?.element === element ? released : undefined),
    /** A page not let go goes back; one that is keeps the parent in view until the pop takes it. */
    endUnlessReleased: () => {
      if (!released) end();
    },
    /** The transition that was to take the page over is off. `isLeaving`: it had begun to. */
    motionCancelled: (isLeaving: (element: HTMLElement) => boolean) => {
      // Once the page is leaving, its restored pre-drag style already puts it back at rest.
      if (released && isLeaving(released.element)) released = undefined;
      if (released) return;
      dropDeparting();
      returnHome();
    },
    drop: () => {
      end();
      returnHome();
      released?.element.style.removeProperty("transform");
      released = undefined;
    },
    /** Vue inserts `entering` itself. Returns whether it is the page already in view under a swipe. */
    handOver: (entering: HTMLElement) => {
      const under = swipe?.under;
      const revealed = under?.element === entering;
      if (under) {
        // Any other destination sends the borrowed one back.
        if (!revealed) sendHome(under);
        restoreUnder(under);
      }
      swipe = undefined;
      return revealed;
    },
    /** Where the finger left the page, for the pop to go on from. */
    pose: (): InterruptedSurface | undefined =>
      released && {
        element: released.element,
        transform: poseTransform(released.surface.pose),
        contentOpacity: "1",
        scale: scaleOf(released.surface.pose),
        // The page below is already in view and the card's shadow is already up.
        backdropOpacity: 0,
        elevationOpacity: 1,
        back: released.surface,
      },
  };
}
