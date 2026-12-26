import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from "vue";
import { useMotionInterruption } from "@/composables/useMotionInterruption";
import { musicStore } from "@/store";
import type { MobilePlayerPage } from "./useMobilePages";

const IDLE_MS = 3000;

/**
 * Over the lyrics the playback controls come with a touch and go after an idle wait, as in Apple
 * Music. They stay while a finger, the focus or one of their menus is on them.
 */
export function useControlsReveal(page: Ref<MobilePlayerPage>) {
  const music = musicStore();
  const panel = shallowRef<HTMLElement | null>(null);
  /** What the lyrics and the queue leave free at their foot. */
  const height = ref(0);
  const shown = ref(false);
  const active = computed(() => page.value === "lyrics" && music.showBigPlayer);

  // Side by side (landscape) the controls sit beside the lyrics, not over them, so they stay up.
  // The stylesheets' `@media (orientation: landscape)` blocks are the same query; keep them in step.
  const landscape = window.matchMedia("(orientation: landscape)");
  const sideBySide = ref(landscape.matches);
  const syncSideBySide = () => (sideBySide.value = landscape.matches);
  const hidden = computed(() => page.value === "lyrics" && !shown.value && !sideBySide.value);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let pointer: number | null = null;
  let menusOpen = 0;

  /** No hiding for now: the focus is on them. */
  const keep = () => clearTimeout(timer);
  const hideSoon = () => {
    keep();
    if (sideBySide.value || !active.value || !shown.value || pointer !== null || menusOpen) return;
    timer = setTimeout(() => {
      if (menusOpen || panel.value?.contains(document.activeElement)) return;
      shown.value = false;
    }, IDLE_MS);
  };
  const reveal = () => {
    if (!active.value) return;
    shown.value = true;
    hideSoon();
  };

  const hold = (event: PointerEvent) => {
    // The first finger down holds them; a second one lifting must not start the timer.
    if (!active.value || !shown.value || pointer !== null) return;
    pointer = event.pointerId;
    keep();
  };
  const letGo = (event: PointerEvent) => {
    if (event.pointerId !== pointer) return;
    pointer = null;
    hideSoon();
  };
  const menuToggled = (open: boolean) => {
    menusOpen = Math.max(0, menusOpen + (open ? 1 : -1));
    if (menusOpen) keep();
    else hideSoon();
  };

  watch(
    active,
    () => {
      keep();
      pointer = null;
      shown.value = false;
      reveal();
    },
    { immediate: true },
  );
  // Turning the phone over shows the controls; back upright, they hide again after the idle wait.
  watch(sideBySide, reveal);
  useMotionInterruption(() => {
    pointer = null;
    hideSoon();
  });

  let observer: ResizeObserver | undefined;
  onMounted(() => {
    observer = new ResizeObserver(([entry]) => (height.value = entry.contentRect.height));
    if (panel.value) observer.observe(panel.value);
    window.addEventListener("pointerup", letGo, true);
    window.addEventListener("pointercancel", letGo, true);
    landscape.addEventListener("change", syncSideBySide);
  });
  onBeforeUnmount(() => {
    keep();
    observer?.disconnect();
    window.removeEventListener("pointerup", letGo, true);
    window.removeEventListener("pointercancel", letGo, true);
    landscape.removeEventListener("change", syncSideBySide);
  });

  return {
    panel,
    height,
    shown,
    hidden,
    reveal,
    /** The listeners of the scroll area that calls them up: only a finger or a wheel, never AMLL's
     * own scrolling along with the song. */
    summon: {
      onTouchmovePassiveCapture: reveal,
      onWheelPassiveCapture: (event: WheelEvent) => {
        if (event.deltaY !== 0) reveal();
      },
    },
    hold,
    keep,
    hideSoon,
    menuToggled,
  };
}
