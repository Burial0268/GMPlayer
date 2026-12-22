<template>
  <div ref="host" class="app-layer-host" @wheel.passive="cancelMotion">
    <router-view v-slot="{ Component, route }">
      <Transition
        :css="false"
        :mode="isMobile ? undefined : 'out-in'"
        @before-enter="beforeEnter"
        @enter="enter"
        @before-leave="beforeLeave"
        @leave="leave"
        @enter-cancelled="cancelMotion"
        @leave-cancelled="cancelMotion"
      >
        <KeepAlive :max="10">
          <component
            :is="Component"
            :key="pageCacheKey(route)"
            :ref="(page: unknown) => rememberPage(pageCacheKey(route), page)"
          />
        </KeepAlive>
      </Transition>
    </router-view>
  </div>
</template>

<script setup lang="ts">
import { MOBILE_SHELL_MEDIA_QUERY } from "@/utils/ui/breakpoints";
import { mayTakeFocus } from "@/utils/ui/pointerFocus";
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { animateMini } from "motion-v";
import { useLayerNavigation, pageCacheKey } from "@/utils/navigation";
import {
  remember,
  viewStateKey,
  type AppLayer,
  type LayerTransition,
} from "@/utils/navigation/layers";
import { rectOf, restoreSourceFocus, type SurfaceRect } from "@/utils/navigation/sources";
import {
  animateRouteLayers,
  layRouteSurface,
  type InterruptedSurface,
} from "@/utils/navigation/routeMotion";
import { layerMotion, motionDuration } from "@/utils/navigation/motion";
import {
  createBackSurface,
  poseTransform,
  scaleOf,
  type BackSurface,
} from "@/utils/navigation/backSurface";
import { useLayerPresentation } from "@/composables/useLayerPresentation";
import { useEdgeSwipeBack } from "@/composables/useEdgeSwipeBack";

// How far the page showing under an edge swipe is scrolled; 0 once none is.
const emit = defineEmits<{ reveal: [scrollTop: number] }>();
const navigation = useLayerNavigation();
useLayerPresentation();
const host = ref<HTMLElement>();
const isMobile = ref(window.matchMedia(MOBILE_SHELL_MEDIA_QUERY).matches);
const scrollStates = new Map<string, { top: number; left: number }>();
const originalStyles = new Map<HTMLElement, string | null>();
const leaving = new Map<HTMLElement, () => void>();
const outgoingRects = new Map<HTMLElement, SurfaceRect>();
let active: ReturnType<typeof animateRouteLayers> | undefined;
let interrupted: InterruptedSurface | undefined;
let desktopAnimation: ReturnType<typeof animateMini> | undefined;
let desktopDone: (() => void) | undefined;
let frame = 0;
let run = 0;
let hostStyle: string | null | undefined;
let scrollOverflow: string | undefined;
let enterDone: (() => void) | undefined;
// A committed edge swipe: the page still holds the finger's pose until the pop takes over.
let gesture: { element: HTMLElement; surface: BackSurface; style: string | null } | undefined;
// What travels with that page; it outlives `gesture`, until the pop has finished.
let departing: BackSurface | undefined;
// Pages KeepAlive holds, by cache key: a deactivated one keeps its DOM in a detached container.
const pages = new Map<string, HTMLElement>();
// An edge swipe in progress: the dragged page, and the parent page borrowed from KeepAlive to show
// under it. The parent stays deactivated; it goes back on cancel, and a pop re-inserts it itself.
let swipe:
  | {
      page: HTMLElement;
      surface: BackSurface;
      pageStyle: string | null;
      unlock?: () => void;
      under?: { element: HTMLElement; style: string | null; home: ParentNode };
    }
  | undefined;

const scroller = () => host.value?.closest<HTMLElement>(".n-scrollbar-container");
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
  delete element.dataset.navigationSurface;
  originalStyles.delete(element);
  element.inert = false;
  element.removeAttribute("aria-hidden");
};

const saveScroll = () => {
  const element = scroller();
  const layer = routeLayer();
  if (element && layer)
    remember(scrollStates, viewStateKey(layer), {
      top: element.scrollTop,
      left: element.scrollLeft,
    });
};

function positionLeavingPages() {
  if (!host.value) return;
  const bounds = rectOf(host.value);
  leaving.forEach((_done, element) => {
    const rect = outgoingRects.get(element)!;
    element.style.left = `${rect.x - bounds.x}px`;
    element.style.top = `${rect.y - bounds.y}px`;
  });
}

function releaseLayout() {
  const element = scroller();
  if (element && scrollOverflow !== undefined) element.style.overflowY = scrollOverflow;
  scrollOverflow = undefined;
  if (host.value && hostStyle !== undefined) {
    if (hostStyle === null) host.value.removeAttribute("style");
    else host.value.setAttribute("style", hostStyle);
  }
  hostStyle = undefined;
  delete document.documentElement.dataset.navigationOverlayHandoff;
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
  if (!gesture) dropDeparting();
  originalStyles.forEach((_value, element) => restoreStyle(element));
  const callbacks = [...leaving.values()];
  leaving.clear();
  outgoingRects.clear();
  callbacks.forEach((done) => done());
  enterDone?.();
  enterDone = undefined;
  releaseLayout();
  navigation.finishTransition(navigation.transition.value.id);
}

function rememberPage(key: string, page: unknown) {
  // Null on deactivation, when the DOM is still wanted; a comment before the first route resolves.
  const element = (page as { $el?: unknown } | null)?.$el;
  if (!(element instanceof HTMLElement)) return;
  // A page KeepAlive evicted is in no container at all.
  pages.forEach((held, heldKey) => {
    if (!held.parentNode) pages.delete(heldKey);
  });
  pages.set(key, element);
}

/** The cached page one layer down, unless the pop reveals an overlay or KeepAlive dropped it. */
function pageBelow(current: HTMLElement) {
  const layer = navigation.state.value.layers.at(-2);
  if (layer?.presentation !== "page") return;
  const element = pages.get(layer.pageKey);
  if (!element?.parentNode || element === current) return;
  return { element, home: element.parentNode, layer };
}

/**
 * Every page shares this scrollport, so a fling still running would carry the page, its clip and
 * the page below away from the finger.
 */
function lockScroll() {
  const scroll = scroller();
  if (!scroll) return;
  const { scrollTop, scrollLeft } = scroll;
  const overflow = scroll.style.overflowY;
  scroll.style.overflowY = "hidden";
  // The compositor can be a frame ahead: what it had already scrolled still arrives.
  const hold = () => scroll.scrollTo({ top: scrollTop, left: scrollLeft, behavior: "instant" });
  scroll.addEventListener("scroll", hold);
  return () => {
    scroll.removeEventListener("scroll", hold);
    scroll.style.overflowY = overflow;
  };
}

function beginSwipe(page: HTMLElement, options: { card: boolean; fromRight: boolean }) {
  const unlock = lockScroll();
  const below = pageBelow(page);
  const pageStyle = page.getAttribute("style");
  const surface = createBackSurface(page, host.value!, options);
  swipe = { page, surface, pageStyle, unlock };
  layRouteSurface(page, surface.rest);
  page.style.setProperty("--route-surface-shadow", "var(--shadow-3)");
  page.style.zIndex = "3";
  const scroll = scroller();
  if (below && scroll) layUnder(below, scroll);
  return surface;
}

function layUnder(below: NonNullable<ReturnType<typeof pageBelow>>, scroll: HTMLElement) {
  if (!swipe || !host.value) return;
  const { element, home, layer } = below;
  swipe.under = { element, home, style: element.getAttribute("style") };
  // The scrollport is shared: shift the page to where it will be once its own scroll is restored.
  const parentTop = scrollStates.get(viewStateKey(layer))?.top ?? 0;
  const top = scroll.scrollTop - parentTop;
  const bottom = rectOf(scroll).y + scroll.clientHeight - rectOf(host.value).y;
  Object.assign(element.style, {
    position: "absolute",
    top: `${top}px`,
    left: "0",
    width: "100%",
    // A parent longer than this page must not lengthen the shared scroll range.
    maxHeight: `${bottom - top}px`,
    overflowY: "clip",
    pointerEvents: "none",
    zIndex: "0",
  });
  element.inert = true;
  host.value.prepend(element);
  emit("reveal", parentTop);
}

const restoreUnder = (under: { element: HTMLElement; style: string | null }) => {
  writeStyle(under.element, under.style);
  under.element.inert = false;
};

function endSwipe() {
  if (!swipe) return;
  const { page, surface, pageStyle, under, unlock } = swipe;
  swipe = undefined;
  unlock?.();
  if (surface !== departing) surface.dispose();
  writeStyle(page, pageStyle);
  delete page.dataset.navigationSurface;
  if (!under) return;
  under.home.append(under.element);
  restoreUnder(under);
  emit("reveal", 0);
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
  },
});

function dropDeparting() {
  departing?.dispose();
  departing = undefined;
}

function dropGesture() {
  endSwipe();
  gesture?.element.style.removeProperty("transform");
  gesture?.element.style.removeProperty("clip-path");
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
      scroller()?.scrollTo({ ...saved, behavior: "instant" });
    }
  },
  { flush: "post" },
);

function beforeLeave(element: Element) {
  if (!(element instanceof HTMLElement)) return;
  const dragged = gesture?.element === element ? gesture : undefined;
  // Restore to the style from before the drag, and measure the page where it rests.
  if (dragged) originalStyles.set(element, dragged.style);
  saveStyle(element);
  outgoingRects.set(element, dragged?.surface.rest ?? rectOf(element));
  element.inert = true;
  element.setAttribute("aria-hidden", "true");
}

function leave(element: Element, done: () => void) {
  if (!(element instanceof HTMLElement)) return done();
  if (!isMobile.value) {
    desktopDone = () => {
      restoreStyle(element);
      done();
    };
    desktopAnimation = animateMini(
      element,
      { opacity: [1, 0], transform: ["translateY(0px)", "translateY(-8px)"] },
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
  // Remove the leaving page from flow before restoring the shared scrollport.
  const rect = outgoingRects.get(element)!;
  Object.assign(element.style, {
    position: "absolute",
    width: `${rect.width}px`,
    margin: "0",
    pointerEvents: "none",
    zIndex: "2",
  });
  positionLeavingPages();
}

function beforeEnter(element: Element) {
  if (!(element instanceof HTMLElement) || !host.value) return;
  const revealed = swipe?.under?.element === element;
  if (swipe?.under) {
    // Vue inserts the revealed page itself; any other destination sends the borrowed one back.
    if (!revealed) swipe.under.home.append(swipe.under.element);
    restoreUnder(swipe.under);
    emit("reveal", 0);
  }
  swipe?.unlock?.();
  swipe = undefined;
  saveStyle(element);
  const scroll = scroller();
  const layer = routeLayer();
  if (!scroll || !layer) return;
  const saved = scrollStates.get(viewStateKey(layer)) ?? { top: 0, left: 0 };
  hostStyle = host.value.getAttribute("style");
  // Restore before KeepAlive activation so virtual rows see the parent's position immediately.
  host.value.style.minHeight = `${Math.max(scroll.clientHeight, saved.top + scroll.clientHeight)}px`;
  scroll.scrollTo({ top: saved.top, left: saved.left, behavior: "instant" });
  scrollOverflow = scroll.style.overflowY;
  scroll.style.overflowY = "hidden";
  // Visibility is inherited and can start a separate transition on cached text and icons.
  // A page already showing under a swipe stays visible.
  if (isMobile.value && !revealed) element.style.opacity = "0";
  // Scroll restoration must not move the visible page while its projection is being staged.
  positionLeavingPages();
}

async function enter(element: Element, done: () => void) {
  if (!(element instanceof HTMLElement) || !host.value) return done();
  const request = navigation.transition.value as LayerTransition;
  const token = ++run;
  enterDone = done;
  const complete = () => {
    restoreStyle(element);
    leaving.forEach((leaveDone, old) => {
      restoreStyle(old);
      leaveDone();
    });
    leaving.clear();
    outgoingRects.clear();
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
    desktopDone = complete;
    desktopAnimation = animateMini(
      element,
      { opacity: [0, 1], transform: ["translateY(8px)", "translateY(0px)"] },
      {
        duration: motionDuration(request.direction === "none" ? 0 : layerMotion.desktop),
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
    positionLeavingPages();
    // Same frame as the animation's first keyframe, which carries the offset from here on.
    dropGesture();
    element.style.opacity = "";
    element.style.position = "relative";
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
  isMobile.value = window.matchMedia(MOBILE_SHELL_MEDIA_QUERY).matches;
};
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
onMounted(() => {
  window.addEventListener("resize", resized);
  window.visualViewport?.addEventListener("resize", cancelMotion);
  window.addEventListener("gmplayer-cancel-layer-motion", cancelMotion);
  reducedMotion.addEventListener("change", cancelMotion);
});
onBeforeUnmount(() => {
  cancelMotion();
  removeBefore();
  removeCancelled();
  window.removeEventListener("resize", resized);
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
.route-surface[data-navigation-surface]::before {
  content: "";
  position: absolute;
  top: var(--route-surface-top, 0px);
  left: var(--route-surface-left, 0px);
  width: var(--route-surface-width, 100%);
  height: var(--route-surface-height, 100%);
  z-index: -1;
  background: var(--app-shell-bg, #fff);
  // The page below shows next to a dragged one, so its edge needs a shadow.
  box-shadow: var(--route-surface-shadow, none);
  pointer-events: none;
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
