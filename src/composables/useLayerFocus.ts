import { nextTick, onBeforeUnmount, watch } from "vue";
import { musicStore } from "@/store";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useLayerNavigation } from "@/utils/navigation";
import { restoreSourceFocus } from "@/utils/navigation/sources";
import { behindModal, firstFocusIn, modalOf, surfaceOf } from "@/utils/navigation/surfaceFocus";
import { mayTakeFocus } from "@/utils/ui/pointerFocus";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";

/** Makes elements inert, and gives each back the value it had. */
function createInertSet() {
  const applied = new Map<HTMLElement, boolean>();
  let next: Set<HTMLElement> | undefined;
  return {
    // Only what changed: moving between the player's pages keeps the same set, and toggling `inert`
    // on the page behind restyles all of it.
    release(keep?: Set<HTMLElement>) {
      next = keep;
      applied.forEach((value, element) => {
        if (keep?.has(element)) return;
        element.inert = value;
        applied.delete(element);
      });
    },
    /** Makes what the last `release` kept inert, once. */
    apply() {
      next?.forEach((element) => {
        if (applied.has(element)) return;
        applied.set(element, element.inert);
        element.inert = true;
      });
      next = undefined;
    },
  };
}

/** Moves focus into the layer on top, and takes what is behind a modal one out of reach. */
export function useLayerFocus() {
  const navigation = useLayerNavigation();
  const { isMobile } = useResponsiveLayout();
  const music = musicStore();
  const behind = createInertSet();
  let generation = 0;

  watch(
    () => music.bigPlayerCovers,
    (covers) => covers && behind.apply(),
  );

  const surfaceUp = async (resized: boolean) => {
    await nextTick();
    // Other resize listeners replace the player layout after the watcher below runs.
    if (resized) await new Promise((resolve) => requestAnimationFrame(resolve));
    // Open at start-up, the player is still being created: without its surface nothing behind it
    // would be made inert.
    if (music.showBigPlayer && !music.bigPlayerMounted) {
      await new Promise((resolve) => watch(() => music.bigPlayerMounted, resolve, { once: true }));
    }
    // Focus brings up the keyboard, which resizes the window under the page that is still leaving.
    if (isMobile.value && navigation.searchVisible.value && navigation.isTransitioning.value) {
      await new Promise((resolve) => watch(navigation.isTransitioning, resolve, { once: true }));
    }
  };

  watch(
    () => [navigation.current.value?.id, navigation.current.value?.presentation, isMobile.value],
    async ([, , mobile], previous) => {
      const mine = ++generation;
      await surfaceUp(Boolean(previous && mobile !== previous[2]));
      if (mine !== generation) return;
      const layer = navigation.current.value;
      const surface = surfaceOf(layer);
      if (!surface) {
        behind.release();
        const { routeChanged, direction, source } = navigation.transition.value;
        if (!routeChanged && direction === "pop") restoreSourceFocus(source);
        return;
      }
      const modal = modalOf(surface, layer?.presentation, isMobile.value);
      behind.release(modal ? behindModal(modal) : new Set());
      // Not in the frame that starts the entrance, which took about half as long again with this
      // restyle in it. Under the desktop player it waits for the one that hides the window (the
      // watch above).
      if (mobile || !music.showBigPlayer || music.bigPlayerCovers)
        void yieldToBrowser().then(behind.apply);
      const target = firstFocusIn(surface);
      if (!mayTakeFocus(target)) return;
      if (target === surface) surface.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    },
    { immediate: true, flush: "post" },
  );

  onBeforeUnmount(() => {
    generation++;
    behind.release();
  });
}
