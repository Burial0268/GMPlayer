<template>
  <div ref="host" class="app-layer-host" @wheel.passive="cancelMotion">
    <!-- A main tab stays in the document on a phone: put back into it, all of it is laid out anew
         before the switch can move. `persisted` leaves the hooks to `v-show`. -->
    <router-view
      v-for="entry in entries"
      :key="entry.key"
      v-slot="{ Component }"
      :route="entry.route"
    >
      <Transition
        appear
        :css="false"
        :persisted="entry.stays"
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
            v-if="entry.stays"
            v-show="entry.shown"
            :ref="(page: unknown) => held.rememberPage(entry.key, page)"
            :tab-shown="entry.shown"
          />
          <component
            :is="Component"
            v-else-if="entry.shown"
            :ref="(page: unknown) => held.rememberPage(entry.key, page)"
          />
        </KeepAlive>
      </Transition>
    </router-view>
  </div>
</template>

<script setup lang="ts">
import { useRouter } from "vue-router";
import { useLayerPresentation } from "@/composables/useLayerPresentation";
import { useLayerNavigation } from "@/utils/navigation";
import type { InterruptedSurface } from "@/utils/navigation/interruption";
import type { LayerTransition } from "@/utils/navigation/layers";
import { createPageStack } from "@/utils/navigation/pageStack";
import { animateRouteLayers } from "@/utils/navigation/routeMotion";
import { restoreSourceFocus } from "@/utils/navigation/sources";
import { MOBILE_SHELL_MEDIA_QUERY } from "@/utils/ui/breakpoints";
import { pageScrollerOf } from "@/utils/ui/pageScroller";
import { mayTakeFocus } from "@/utils/ui/pointerFocus";
import { createPageStyles } from "./pageStyles";
import { useHeldPage } from "./useHeldPage";
import { usePageFade } from "./usePageFade";
import { usePageScroll } from "./usePageScroll";

const props = defineProps<{
  /** The glass over the top of the page, which a back gesture carries along with it. */
  topGlass: HTMLElement | null;
}>();
const emit = defineEmits<{
  /** The page on top has scrolled. */
  scroll: [scrollTop: number];
}>();
const navigation = useLayerNavigation();
const isMobile = ref(window.matchMedia(MOBILE_SHELL_MEDIA_QUERY).matches);
const { entries, showNext } = createPageStack(useRouter(), navigation, () => isMobile.value);
useLayerPresentation();
const host = ref<HTMLElement>();
const styles = createPageStyles();
const scroll = usePageScroll(host, (top) => emit("scroll", top));
const fade = usePageFade();
const leaving = new Map<HTMLElement, () => void>();
let active: ReturnType<typeof animateRouteLayers> | undefined;
let interrupted: InterruptedSurface | undefined;
let frame = 0;
let run = 0;
let enterDone: (() => void) | undefined;
const held = useHeldPage({
  host,
  glass: () => props.topGlass,
  offsetOf: scroll.offsetOf,
  settle: () => {
    if (active || frame || leaving.size) cancelMotion();
  },
});

function releaseLayout() {
  scroll.release();
  delete document.documentElement.dataset.navigationOverlayHandoff;
}

function cancelMotion() {
  run++;
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  active?.cancel();
  active = undefined;
  fade.cancel();
  held.motionCancelled(styles.has);
  styles.restoreAll();
  const callbacks = [...leaving.values()];
  leaving.clear();
  callbacks.forEach((done) => done());
  enterDone?.();
  enterDone = undefined;
  releaseLayout();
  navigation.finishTransition(navigation.transition.value.id);
}

const removeBefore = navigation.onBeforeNavigation(() => {
  scroll.save();
  const snapshot = active?.snapshot();
  cancelMotion();
  held.endUnlessReleased();
  interrupted = snapshot ?? held.pose();
});
const removeCancelled = navigation.onNavigationCancelled(() => {
  held.drop();
  cancelMotion();
});

// A page that is not in the document goes at once: animated, its `done` was overwritten by the page
// coming in, and it stayed for good.
function beforeLeave(element: Element) {
  if (!(element instanceof HTMLElement) || !element.isConnected) return;
  // A dragged page goes back to its style from before the drag, and is measured where it rests.
  styles.save(element, held.styleBefore(element));
  // `inert` is inherited: on a phone, restyling all of the page would hold up its own animation.
  if (isMobile.value) element.setAttribute("data-passive", "");
  else element.inert = true;
  element.setAttribute("aria-hidden", "true");
}

function leave(element: Element, done: () => void) {
  if (!(element instanceof HTMLElement) || !element.isConnected) return done();
  if (!isMobile.value) {
    fade.leave(element, () => {
      styles.restore(element);
      done();
    });
    return;
  }
  leaving.set(element, done);
  element.style.zIndex = "2";
  showNext();
}

function beforeEnter(element: Element) {
  if (!(element instanceof HTMLElement) || !host.value) return;
  const revealed = held.handOver(element);
  // Of a main tab. `v-show` clears it only after this, and it is not a style to go back to.
  element.style.display = "";
  styles.save(element);
  if (!isMobile.value) return scroll.takeOver();
  // Visibility is inherited and can start a separate transition on cached text and icons.
  // A page already showing under a swipe stays visible.
  if (!revealed) element.style.opacity = "0";
}

function focusPage(element: HTMLElement, { direction, source }: LayerTransition) {
  if (direction === "pop" && restoreSourceFocus(source)) return;
  if (navigation.current.value?.presentation !== "page" || !mayTakeFocus(element)) return;
  const heading =
    [...element.querySelectorAll<HTMLElement>("h1, [data-navigation-title]")].find(
      (candidate) => candidate.getClientRects().length > 0,
    ) ?? element;
  heading.setAttribute("tabindex", "-1");
  heading.focus({ preventScroll: true });
}

async function enter(element: Element, done: () => void) {
  if (!(element instanceof HTMLElement) || !host.value) return done();
  const request = navigation.transition.value as LayerTransition;
  const token = ++run;
  enterDone = done;
  const restoreScroll = scroll.restore(
    isMobile.value ? pageScrollerOf(element.firstElementChild) : null,
  );
  const complete = () => {
    restoreScroll();
    styles.restore(element);
    leaving.forEach((leaveDone, old) => {
      styles.restore(old);
      leaveDone();
    });
    leaving.clear();
    enterDone = undefined;
    done();
    held.dropDeparting();
    releaseLayout();
    navigation.finishTransition(request.id);
    if (token === run) focusPage(element, request);
  };
  if (!isMobile.value) return fade.enter(element, request.direction !== "none", complete);
  await nextTick();
  if (token !== run || !host.value) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (token !== run || !host.value) return;
    // Same frame as the animation's first keyframe, which carries the offset from here on.
    held.drop();
    element.style.opacity = "";
    element.style.zIndex = request.direction === "pop" ? "1" : "3";
    const ends = [request.from.at(-1), request.to.at(-1)];
    if (ends.some((layer) => layer?.presentation !== "page"))
      document.documentElement.dataset.navigationOverlayHandoff = "";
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
  held.endUnlessReleased();
  const mobile = window.matchMedia(MOBILE_SHELL_MEDIA_QUERY).matches;
  if (mobile === isMobile.value) return;
  isMobile.value = mobile;
  scroll.carryOver();
};
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
onMounted(() => {
  window.addEventListener("resize", resized);
  window.addEventListener("scroll", scroll.onScroll, { capture: true, passive: true });
  window.visualViewport?.addEventListener("resize", cancelMotion);
  window.addEventListener("gmplayer-cancel-layer-motion", cancelMotion);
  reducedMotion.addEventListener("change", cancelMotion);
});
onBeforeUnmount(() => {
  cancelMotion();
  removeBefore();
  removeCancelled();
  window.removeEventListener("resize", resized);
  window.removeEventListener("scroll", scroll.onScroll, { capture: true });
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
  // A main tab out of sight keeps its layout, where `display: none` has it laid out anew each time.
  // Clipped, because its own box still paints and takes clicks; nothing here is inherited.
  @supports (content-visibility: hidden) {
    .route-surface[style*="display: none"] {
      display: block !important;
      content-visibility: hidden;
      clip-path: inset(100%);
    }
  }
  // Takes the clicks meant for a page that is leaving, or lies under a back gesture.
  .route-surface[data-passive]::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 1000;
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
