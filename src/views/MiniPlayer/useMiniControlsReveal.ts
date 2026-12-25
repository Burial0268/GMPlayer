import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch, type Ref } from "vue";

const IDLE_MS = 3000;
/** The foot of the window: the pointer there calls the controls up. */
const REVEAL_ZONE_PX = 96;

/**
 * Over the lyrics the playback controls come with the pointer and go after an idle wait, as in the
 * phone's player (`useControlsReveal`). They stay while the pointer or keyboard focus is on them.
 */
export function useMiniControlsReveal(overLyrics: Readonly<Ref<boolean>>) {
  const panel = useTemplateRef<HTMLElement>("controls");
  /** What the lyrics leave free at their foot. */
  const height = ref(0);
  const shown = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let heldBy: number | null = null;
  let hovered = false;

  const keep = () => clearTimeout(timer);

  function hideSoon() {
    keep();
    if (!overLyrics.value || !shown.value || heldBy !== null || hovered) return;
    timer = setTimeout(() => {
      // Only keyboard focus holds them: a clicked button keeps the focus after the pointer leaves.
      if (!panel.value?.querySelector(":focus-visible")) shown.value = false;
    }, IDLE_MS);
  }

  function reveal() {
    if (!overLyrics.value) return;
    shown.value = true;
    hideSoon();
  }

  watch(
    overLyrics,
    () => {
      keep();
      heldBy = null;
      hovered = false;
      shown.value = false;
      reveal();
    },
    { immediate: true },
  );

  function release(event: PointerEvent) {
    if (event.pointerId !== heldBy) return;
    heldBy = null;
    hideSoon();
  }

  const observer = new ResizeObserver(([entry]) => (height.value = entry.contentRect.height));
  onMounted(() => {
    observer.observe(panel.value!);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
  });
  onBeforeUnmount(() => {
    keep();
    observer.disconnect();
    window.removeEventListener("pointerup", release, true);
    window.removeEventListener("pointercancel", release, true);
  });

  return {
    height,
    shown,
    hidden: computed(() => overLyrics.value && !shown.value),
    reveal,
    /** A move over the player. */
    onStageMove(event: PointerEvent) {
      const { bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect();
      if (event.clientY >= bottom - REVEAL_ZONE_PX) reveal();
    },
    /** The listeners of the controls themselves. */
    holders: {
      onMouseenter() {
        hovered = true;
        keep();
      },
      onMouseleave() {
        hovered = false;
        hideSoon();
      },
      onPointerdownCapture(event: PointerEvent) {
        if (!overLyrics.value || !shown.value) return;
        heldBy = event.pointerId;
        keep();
      },
      onClickCapture: hideSoon,
      onFocusin(event: FocusEvent) {
        if (event.target instanceof Element && event.target.matches(":focus-visible")) keep();
      },
      onFocusout: hideSoon,
    },
  };
}
