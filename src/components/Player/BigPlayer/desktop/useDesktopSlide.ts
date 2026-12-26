import { computed, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { musicStore } from "@/store";

/**
 * Once the desktop slide is over, whichever side it left out of sight stops rendering. Closed, that
 * is the player, only translated off screen (content-visibility: hidden): every 30 Hz time update
 * restyled and laid out its whole subtree. Open, it is the window underneath (`covered` in App.vue):
 * WebKit walks every layer of the page again for each frame anything moves, and half of them were
 * down there. Both read showBigPlayer too, so the next slide wakes them in the render that starts it.
 */
export function useDesktopSlide(isMobile: Ref<boolean>) {
  const music = musicStore();
  const settled = ref(true);
  // The slide's `transitionend` settles it. The timer is for a slide that never runs: reopened before
  // its closing was drawn, gone back to (`.navigation-resuming`), or closed in the phone layout.
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(
    () => music.showBigPlayer,
    () => {
      settled.value = false;
      clearTimeout(timer);
      timer = setTimeout(() => (settled.value = true), 1000);
    },
    { flush: "sync" },
  );
  const covers = computed(() => !isMobile.value && music.showBigPlayer && settled.value);
  watch(covers, (value) => (music.bigPlayerCovers = value), { flush: "sync", immediate: true });
  onBeforeUnmount(() => {
    clearTimeout(timer);
    music.bigPlayerCovers = false;
  });

  /** On the root, for its own transitions only. */
  const onTransitionEnd = (event: TransitionEvent) => {
    if (event.propertyName === "transform") settled.value = true;
  };
  return { settled, onTransitionEnd };
}
