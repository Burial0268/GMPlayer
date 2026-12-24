<template>
  <div ref="host" class="app-layer-host" @wheel.passive="cancelMotion">
    <router-view
      v-for="entry in entries"
      :key="entry.key"
      v-slot="{ Component }"
      :route="entry.route"
    >
      <Transition
        appear
        :css="false"
        @before-enter="beforeEnter"
        @enter="enter"
        @before-leave="beforeLeave"
        @leave="leave"
        @after-leave="showNext"
        @enter-cancelled="cancelMotion"
        @leave-cancelled="cancelMotion"
      >
        <KeepAlive>
          <component
            :is="Component"
            v-if="entry.shown"
            :ref="(page: unknown) => rememberPage(entry.key, page)"
          />
        </KeepAlive>
      </Transition>
    </router-view>
  </div>
</template>

<script setup lang="ts">
import { isMac, isWebKit } from "@/utils/app/platform";
import { MOBILE_SHELL_MEDIA_QUERY } from "@/utils/ui/breakpoints";
import { currentPageScroller, pageScrollerOf } from "@/utils/ui/pageScroller";
import { mayTakeFocus } from "@/utils/ui/pointerFocus";
import { frameShown } from "@/utils/ui/yieldToBrowser";
import { nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, watch } from "vue";
import { useRouter, type RouteLocationNormalizedLoaded } from "vue-router";
import { animateMini } from "motion-v";
import { useLayerNavigation, pageCacheKey } from "@/utils/navigation";
import {
  remember,
  viewStateKey,
  type AppLayer,
  type LayerTransition,
} from "@/utils/navigation/layers";
import { isHome, liveSource, restoreSourceFocus } from "@/utils/navigation/sources";
import { animateRouteLayers, type InterruptedSurface } from "@/utils/navigation/routeMotion";
import { layerMotion, motionDuration } from "@/utils/navigation/motion";
import {
  createBackSurface,
  poseTransform,
  scaleOf,
  type BackSurface,
} from "@/utils/navigation/backSurface";
import { pageHold } from "@/utils/navigation/pageChrome";
import { useLayerPresentation } from "@/composables/useLayerPresentation";
import { useEdgeSwipeBack } from "@/composables/useEdgeSwipeBack";

const props = defineProps<{
  /** The glass over the top of the page, which a back gesture carries along with it. */
  topGlass: HTMLElement | null;
}>();
const emit = defineEmits<{
  /** The page on top has scrolled. */
  scroll: [scrollTop: number];
}>();
const navigation = useLayerNavigation();
useLayerPresentation();
const host = ref<HTMLElement>();
const isMobile = ref(window.matchMedia(MOBILE_SHELL_MEDIA_QUERY).matches);
/**
 * A page in memory. Its RouterView, Transition (it comes with the page, hence `appear`) and KeepAlive
 * are its own and go with it. Its route stands still while it is hidden.
 */
interface PageEntry {
  key: string;
  route: RouteLocationNormalizedLoaded;
  shown: boolean;
  used: number;
}
const MAX_PAGES = 5;
const entries = shallowReactive<PageEntry[]>([]);
let uses = 0;
// The page to show once the old one has begun to leave, or on wide layouts has left.
let next: PageEntry | undefined;
const scrollStates = new Map<string, { top: number; left: number }>();
const originalStyles = new Map<HTMLElement, string | null>();
const leaving = new Map<HTMLElement, () => void>();
let active: ReturnType<typeof animateRouteLayers> | undefined;
let interrupted: InterruptedSurface | undefined;
let desktopAnimation: ReturnType<typeof animateMini> | undefined;
let desktopDone: (() => void) | undefined;
let frame = 0;
let run = 0;
let hostStyle: string | null | undefined;
let scrollLock: { element: HTMLElement; overflow: string } | undefined;
let lastScrollTop = 0;
let enterDone: (() => void) | undefined;
// A committed edge swipe: the page still holds the finger's pose until the pop takes over.
let gesture: { element: HTMLElement; surface: BackSurface; style: string | null } | undefined;
// What travels with that page; it outlives `gesture`, until the pop has finished.
let departing: BackSurface | undefined;
// The source on the page below, taken out while its page is held: that page is the card, enlarged.
let showHome: (() => void) | undefined;
// Pages KeepAlive holds, by cache key: a deactivated one keeps its DOM in a detached container.
const pages = new Map<string, HTMLElement>();
// An edge swipe in progress: the dragged page, and the parent page borrowed from KeepAlive to show
// under it. The parent stays deactivated; it goes back on cancel, and a pop re-inserts it itself.
let swipe:
  | {
      page: HTMLElement;
      surface: BackSurface;
      pageStyle: string | null;
      under?: { element: HTMLElement; style: string | null; home: ParentNode };
    }
  | undefined;

// Scroll events do not bubble; captured here they come from whichever scroller is in charge.
const scrolled = (event: Event) => {
  if (event.target !== currentPageScroller()) return;
  lastScrollTop = (event.target as HTMLElement).scrollTop;
  emit("scroll", lastScrollTop);
};
const routeLayer = (): AppLayer | undefined =>
  [...navigation.state.value.layers].reverse().find((layer) => layer.presentation === "page");
const writeStyle = (element: HTMLElement, style: string | null | undefined) => {
  if (style === null || style === undefined) element.removeAttribute("style");
  else element.setAttribute("style", style);
};
const saveStyle = (element: HTMLElement) => {
  if (!originalStyles.has(element)) originalStyles.set(element, element.getAttribute("style"));
};
const restoreStyle = (element: HTMLElement) => {
  if (!originalStyles.has(element)) return;
  writeStyle(element, originalStyles.get(element));
  originalStyles.delete(element);
  element.inert = false;
  element.removeAttribute("aria-hidden");
};

// The old page goes first, or its `onDeactivated` would undo what the new page's `onActivated` has
// just set (the play bar, in VideoView).
function showNext() {
  if (next) next.shown = true;
  next = undefined;
}

watch(
  useRouter().currentRoute,
  (route) => {
    if (!route.matched.length) return; // before the first route resolves
    const key = pageCacheKey(route);
    let entry = entries.find((held) => held.key === key);
    if (!entry) {
      entry = shallowReactive({ key, route, shown: false, used: 0 });
      entries.push(entry);
    }
    entry.route = route;
    entry.used = ++uses;
    const old = entries.find((held) => held.shown && held !== entry);
    if (old) old.shown = false;
    if (old || next) next = entry;
    else entry.shown = true;
    // In place: a new order would move the page on screen in the document and reset its scroller.
    if (entries.length > MAX_PAGES) {
      const oldest = entries.reduce((a, b) => (a.used < b.used ? a : b));
      entries.splice(entries.indexOf(oldest), 1);
    }
  },
  { immediate: true, flush: "sync" },
);

const savedScroll = () => {
  const layer = routeLayer();
  return (layer && scrollStates.get(viewStateKey(layer))) ?? { top: 0, left: 0 };
};

const saveScroll = () => {
  const element = currentPageScroller();
  const layer = routeLayer();
  if (element && layer)
    remember(scrollStates, viewStateKey(layer), {
      top: element.scrollTop,
      left: element.scrollLeft,
    });
};

function releaseLayout() {
  if (scrollLock) scrollLock.element.style.overflowY = scrollLock.overflow;
  scrollLock = undefined;
  if (host.value && hostStyle !== undefined) {
    if (hostStyle === null) host.value.removeAttribute("style");
    else host.value.setAttribute("style", hostStyle);
  }
  hostStyle = undefined;
  delete document.documentElement.dataset.navigationOverlayHandoff;
}

function lockScroll(element: HTMLElement) {
  scrollLock = { element, overflow: element.style.overflowY };
  element.style.overflowY = "hidden";
}

function cancelMotion() {
  run++;
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  active?.cancel();
  active = undefined;
  desktopAnimation?.cancel();
  desktopAnimation = undefined;
  desktopDone?.();
  desktopDone = undefined;
  // Once the page is leaving, its restored pre-drag style already puts it back at rest.
  if (gesture && originalStyles.has(gesture.element)) gesture = undefined;
  if (!gesture) {
    dropDeparting();
    returnHome();
  }
  originalStyles.forEach((_value, element) => restoreStyle(element));
  const callbacks = [...leaving.values()];
  leaving.clear();
  callbacks.forEach((done) => done());
  enterDone?.();
  enterDone = undefined;
  releaseLayout();
  navigation.finishTransition(navigation.transition.value.id);
}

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

/** The cached page one layer down, unless the pop reveals an overlay or the list dropped it. */
function pageBelow(current: HTMLElement) {
  const layer = navigation.state.value.layers.at(-2);
  if (layer?.presentation !== "page") return;
  const element = pages.get(layer.pageKey);
  if (!element?.parentNode || element === current) return;
  return { element, home: element.parentNode, layer };
}

function beginSwipe(page: HTMLElement, options: { card: boolean; fromRight: boolean }) {
  const below = pageBelow(page);
  const under = below && layUnder(below);
  const pageStyle = page.getAttribute("style");
  // A page that came out of a card goes back as one, whichever gesture holds it.
  const card = takeHome(under?.element) || options.card;
  const surface = createBackSurface(page, { ...options, card, glass: props.topGlass });
  swipe = { page, surface, pageStyle, under };
  return surface;
}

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

function layUnder({ element, home, layer }: NonNullable<ReturnType<typeof pageBelow>>) {
  const under = { element, home, style: element.getAttribute("style") };
  element.style.pointerEvents = "none";
  element.style.zIndex = "0";
  element.inert = true;
  host.value!.prepend(element);
  // A detached scroller has lost its offset.
  const top = scrollStates.get(viewStateKey(layer))?.top ?? 0;
  pageScrollerOf(element.firstElementChild)?.scrollTo({ top, behavior: "instant" });
  return under;
}

const restoreUnder = (under: { element: HTMLElement; style: string | null }) => {
  writeStyle(under.element, under.style);
  under.element.inert = false;
};

function endSwipe() {
  if (!swipe) return;
  const { page, surface, pageStyle, under } = swipe;
  swipe = undefined;
  if (surface !== departing) surface.dispose();
  returnHome();
  writeStyle(page, pageStyle);
  if (!under) return;
  under.home.append(under.element);
  restoreUnder(under);
}

useEdgeSwipeBack({
  page: () => {
    // A back right after a tap catches the page still opening: put it in place and take it.
    if (active || frame || leaving.size) cancelMotion();
    const page = host.value?.firstElementChild;
    if (!(page instanceof HTMLElement) || host.value!.childElementCount !== 1) return;
    // The stack can be a page ahead of what is rendered.
    const top = pages.get(navigation.current.value?.pageKey ?? "");
    return top && top !== page ? undefined : page;
  },
  begin: beginSwipe,
  end: endSwipe,
  commit: () => {
    if (!swipe) return;
    gesture = { element: swipe.page, surface: swipe.surface, style: swipe.pageStyle };
    departing = swipe.surface;
    pageHold.value = "leaving";
  },
});

function dropDeparting() {
  departing?.dispose();
  departing = undefined;
}

function dropGesture() {
  endSwipe();
  returnHome();
  gesture?.element.style.removeProperty("transform");
  gesture = undefined;
}

const removeBefore = navigation.onBeforeNavigation(() => {
  saveScroll();
  const snapshot = active?.snapshot();
  cancelMotion();
  // A committed swipe keeps the parent in view until the pop activates it.
  if (!gesture) endSwipe();
  interrupted =
    snapshot ??
    (gesture && {
      element: gesture.element,
      transform: poseTransform(gesture.surface.pose),
      contentOpacity: "1",
      scale: scaleOf(gesture.surface.pose),
      // The page below is already in view and the card's shadow is already up.
      backdropOpacity: 0,
      elevationOpacity: 1,
      back: gesture.surface,
    });
});
const removeCancelled = navigation.onNavigationCancelled(() => {
  dropGesture();
  cancelMotion();
});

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
    ) {
      const saved = scrollStates.get(viewStateKey(to)) ?? { top: 0, left: 0 };
      currentPageScroller()?.scrollTo({ ...saved, behavior: "instant" });
    }
  },
  { flush: "post" },
);

// A page that is not in the document goes at once: animated, its `done` was overwritten by the page
// coming in, and it stayed for good.
function beforeLeave(element: Element) {
  if (!(element instanceof HTMLElement) || !element.isConnected) return;
  const dragged = gesture?.element === element ? gesture : undefined;
  // Restore to the style from before the drag, and measure the page where it rests.
  if (dragged) originalStyles.set(element, dragged.style);
  saveStyle(element);
  element.inert = true;
  element.setAttribute("aria-hidden", "true");
}

// WebKit holds one frame for 100 ms or more when it moves a page of frosted badges (Home has some
// 80). On macOS they have no glass (`--badge-glass`); WebKitGTK keeps it, so there a page only fades.
const pageSlide = (from: number, to: number) =>
  isWebKit && !isMac ? {} : { transform: [`translateY(${from}px)`, `translateY(${to}px)`] };

function leave(element: Element, done: () => void) {
  if (!(element instanceof HTMLElement) || !element.isConnected) return done();
  if (!isMobile.value) {
    desktopDone = () => {
      restoreStyle(element);
      done();
    };
    desktopAnimation = animateMini(
      element,
      { opacity: [1, 0], ...pageSlide(0, -8) },
      {
        duration: motionDuration(layerMotion.desktopExit),
        ease: layerMotion.ease,
      },
    );
    void Promise.resolve(desktopAnimation).then(() => {
      desktopDone?.();
      desktopDone = undefined;
    });
    return;
  }
  leaving.set(element, done);
  element.style.pointerEvents = "none";
  element.style.zIndex = "2";
  showNext();
}

function beforeEnter(element: Element) {
  if (!(element instanceof HTMLElement) || !host.value) return;
  const revealed = swipe?.under?.element === element;
  if (swipe?.under) {
    // Vue inserts the revealed page itself; any other destination sends the borrowed one back.
    if (!revealed) swipe.under.home.append(swipe.under.element);
    restoreUnder(swipe.under);
  }
  swipe = undefined;
  saveStyle(element);
  if (isMobile.value) {
    // Visibility is inherited and can start a separate transition on cached text and icons.
    // A page already showing under a swipe stays visible.
    if (!revealed) element.style.opacity = "0";
    return;
  }
  const scroll = currentPageScroller();
  if (!scroll) return;
  const saved = savedScroll();
  hostStyle = host.value.getAttribute("style");
  // Restore before KeepAlive activation so virtual rows see the parent's position immediately.
  host.value.style.minHeight = `${Math.max(scroll.clientHeight, saved.top + scroll.clientHeight)}px`;
  scroll.scrollTo({ ...saved, behavior: "instant" });
  lockScroll(scroll);
}

async function enter(element: Element, done: () => void) {
  if (!(element instanceof HTMLElement) || !host.value) return done();
  const request = navigation.transition.value as LayerTransition;
  const token = ++run;
  enterDone = done;
  const own = isMobile.value ? pageScrollerOf(element.firstElementChild) : null;
  const saved = savedScroll();
  lastScrollTop = saved.top; // a new page fires no scroll event, and a resize puts this offset back
  // Before the page's activated hooks and the first paint: moving a page resets its scroller.
  own?.scrollTo({ ...saved, behavior: "instant" });
  if (own) lockScroll(own);
  const complete = () => {
    // A page rebuilt after eviction may have been too short to go back to its place until now.
    if (own && own.scrollTop < saved.top) own.scrollTo({ ...saved, behavior: "instant" });
    restoreStyle(element);
    leaving.forEach((leaveDone, old) => {
      restoreStyle(old);
      leaveDone();
    });
    leaving.clear();
    enterDone = undefined;
    done();
    dropDeparting();
    releaseLayout();
    navigation.finishTransition(request.id);
    if (token !== run) return;
    if (request.direction === "pop" && restoreSourceFocus(request.source)) return;
    if (navigation.current.value?.presentation !== "page" || !mayTakeFocus(element)) return;
    const heading =
      [...element.querySelectorAll<HTMLElement>("h1, [data-navigation-title]")].find(
        (candidate) => candidate.getClientRects().length > 0,
      ) ?? element;
    heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  };
  if (!isMobile.value) {
    const duration = motionDuration(request.direction === "none" ? 0 : layerMotion.desktop);
    desktopDone = complete;
    // WebKit's animation clock runs while it draws the new page, and a first visit lost half its fade
    // to that frame. Composited, or a page at opacity 0 would not be drawn until the fade.
    if (isWebKit && duration) {
      element.style.opacity = "0";
      element.style.willChange = "opacity, transform";
      await frameShown();
      if (token !== run) return;
      element.style.opacity = "";
    }
    desktopAnimation = animateMini(
      element,
      { opacity: [0, 1], ...pageSlide(8, 0) },
      {
        duration,
        ease: layerMotion.ease,
      },
    );
    void Promise.resolve(desktopAnimation).then(() => {
      if (token === run) {
        desktopDone = undefined;
        complete();
      }
    });
    return;
  }
  await nextTick();
  if (token !== run || !host.value) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (token !== run || !host.value) return;
    // Same frame as the animation's first keyframe, which carries the offset from here on.
    dropGesture();
    element.style.opacity = "";
    element.style.zIndex = request.direction === "pop" ? "1" : "3";
    if (
      request.from.at(-1)?.presentation !== "page" ||
      request.to.at(-1)?.presentation !== "page"
    ) {
      document.documentElement.dataset.navigationOverlayHandoff = "";
    }
    active = animateRouteLayers({
      incoming: element,
      outgoing: leaving.keys().next().value,
      host: host.value,
      transition: request,
      interrupted,
      complete,
    });
    interrupted = undefined;
  });
}

const resized = () => {
  cancelMotion();
  if (!gesture) endSwipe();
  const mobile = window.matchMedia(MOBILE_SHELL_MEDIA_QUERY).matches;
  if (mobile === isMobile.value) return;
  isMobile.value = mobile;
  // Turning a phone can swap the scroller; the scroll events of the swap come after this.
  currentPageScroller()?.scrollTo({ top: lastScrollTop, behavior: "instant" });
};
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
onMounted(() => {
  window.addEventListener("resize", resized);
  window.addEventListener("scroll", scrolled, { capture: true, passive: true });
  window.visualViewport?.addEventListener("resize", cancelMotion);
  window.addEventListener("gmplayer-cancel-layer-motion", cancelMotion);
  reducedMotion.addEventListener("change", cancelMotion);
});
onBeforeUnmount(() => {
  cancelMotion();
  removeBefore();
  removeCancelled();
  window.removeEventListener("resize", resized);
  window.removeEventListener("scroll", scrolled, { capture: true });
  window.visualViewport?.removeEventListener("resize", cancelMotion);
  window.removeEventListener("gmplayer-cancel-layer-motion", cancelMotion);
  reducedMotion.removeEventListener("change", cancelMotion);
});
</script>

<style lang="scss">
.app-layer-host {
  position: relative;
  min-width: 0;
}
.settings-main > .app-layer-host,
.settings-main .route-surface,
.settings-main .route-surface-scroll,
.settings-main .route-surface-content {
  height: 100%;
}
.route-surface {
  position: relative;
  min-width: 0;
}
.route-surface-content {
  display: flow-root;
}
.route-surface:focus,
.route-surface [data-navigation-title]:focus,
.route-surface h1[tabindex="-1"]:focus {
  outline: none;
}
.route-surface[data-navigation-cover-hidden] [data-navigation-cover="page"] {
  visibility: hidden !important;
}
.route-surface[data-navigation-title-hidden] [data-navigation-title="page"] {
  visibility: hidden !important;
}
.route-surface[data-navigation-cover-hidden] [data-navigation-cover="page"] .route-shadow {
  opacity: 0;
}
// In the mobile shell a page is a sheet of its own: the viewport's size, opaque, scrolling inside.
// Back gestures and transitions move the sheet and never touch its content or another page.
@media (max-width: 768px) {
  .app-layer-host {
    position: absolute;
    inset: 0;
  }
  .route-surface {
    position: absolute;
    inset: 0;
    overflow: clip;
    background: var(--app-shell-bg, #fff);
  }
  // Held as a card by a back gesture. Its scroller keeps its size, so nothing in it is laid out again.
  .route-surface[data-navigation-held] {
    bottom: var(--layout-content-bottom);
    height: auto;
    > .route-surface-scroll {
      height: calc(100% + var(--layout-content-bottom));
    }
  }
  // Apart from the sheet, so a page's fixed controls resolve against the sheet once it is
  // transformed instead of scrolling away with the content.
  .route-surface-scroll {
    height: 100%;
    overflow: hidden auto;
    scrollbar-width: none;
    scroll-padding-bottom: var(--layout-content-bottom);
    // Horizontal pans belong to the edge swipe-back (useEdgeSwipeBack), or Chrome claims the
    // gesture and cancels the pointer. Inner horizontal scrollers keep their own pan-x.
    touch-action: pan-y;
  }
  // Not on the scroller: its padding would move where sticky toolbars pin.
  .route-surface-content {
    box-sizing: border-box;
    min-height: 100%;
    // The bottom chrome is glass: content passes under it, and the last row still clears it.
    padding: calc(var(--app-mobile-nav-height) + 10px) 4vw calc(54px + var(--layout-content-bottom));
  }
  .settings-main .route-surface-content {
    height: auto;
  }
}
html[data-navigation-overlay-handoff] .app-layout > .n-layout-content {
  z-index: var(--z-overlay-raised);
}
html[data-navigation-overlay-handoff] .app-nav-overlay {
  z-index: calc(var(--z-overlay-raised) + 2);
}
html[data-navigation-overlay-handoff] .content-top-shadow {
  z-index: calc(var(--z-overlay-raised) + 1);
}
@media (prefers-reduced-motion: reduce) {
  .route-surface {
    scroll-behavior: auto;
  }
}
</style>
