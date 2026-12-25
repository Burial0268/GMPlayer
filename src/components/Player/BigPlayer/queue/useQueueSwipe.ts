import { onBeforeUnmount, ref, type CSSProperties } from "vue";
import { musicStore } from "@/store";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";

const REVEAL = 88; // px the delete action takes when a row rests open

type Swipe = { index: number; x: number; width: number; tracking: boolean };

/** Swiping a row left uncovers its delete action, or deletes it outright when swiped far enough. */
export function useQueueSwipe() {
  const music = musicStore();
  const swipe = ref<Swipe | null>(null);
  let origin: {
    id: number;
    index: number;
    x: number;
    y: number;
    width: number;
    base: number;
  } | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let removeTimer: ReturnType<typeof setTimeout> | undefined;
  let swallowClick = false;

  const remove = (index: number) => {
    swipe.value = null;
    music.removeSong(index);
  };

  const close = () => {
    clearTimeout(closeTimer);
    if (swipe.value) swipe.value = { ...swipe.value, x: 0, tracking: false };
    closeTimer = setTimeout(() => {
      if (swipe.value?.x === 0) swipe.value = null;
    }, 220);
  };

  const stopTracking = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    origin = null;
  };

  const move = (event: PointerEvent) => {
    if (!origin || event.pointerId !== origin.id) return;
    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;
    const { index, base, width } = origin;
    if (!swipe.value?.tracking) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      // Vertical: the list (or the page) scrolls; this was never a swipe.
      if (Math.abs(dx) < Math.abs(dy) * 1.2) return void stopTracking();
    }
    swipe.value = { index, x: Math.min(0, base + dx), width, tracking: true };
  };

  const end = (event: PointerEvent) => {
    if (event.pointerId !== origin?.id) return;
    const s = swipe.value;
    stopTracking();
    if (!s?.tracking) return;
    swallowClick = true;
    if (-s.x > s.width * 0.55) {
      // The row slides out first. By then the queue may have changed under it.
      const id = music.getPlaylists[s.index]?.id;
      swipe.value = { ...s, x: -s.width, tracking: false };
      clearTimeout(removeTimer);
      removeTimer = setTimeout(
        () => {
          if (id !== undefined && music.getPlaylists[s.index]?.id === id) remove(s.index);
          else swipe.value = null;
        },
        prefersReducedMotion() ? 0 : 180,
      );
    } else if (-s.x > REVEAL * 0.6) swipe.value = { ...s, x: -REVEAL, tracking: false };
    else close();
  };

  const start = (event: PointerEvent, index: number) => {
    // A second finger leaves the swipe with the first.
    if (origin && !event.isPrimary) return;
    // Every gesture starts clean: a swipe released off the row never got its click to swallow.
    swallowClick = false;
    if (event.pointerType !== "touch") return;
    if (swipe.value && swipe.value.index !== index) close();
    origin = {
      id: event.pointerId,
      index,
      x: event.clientX,
      y: event.clientY,
      width: (event.currentTarget as HTMLElement).getBoundingClientRect().width,
      base: swipe.value?.index === index ? swipe.value.x : 0,
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  /** The click that ends a swipe, or lands on a row resting open: it only closes it, as on iOS. */
  const takesTap = () => {
    if (!swipe.value && !swallowClick) return false;
    swallowClick = false;
    close();
    return true;
  };

  const bodyStyle = (index: number): CSSProperties | undefined => {
    const s = swipe.value;
    if (s?.index !== index) return undefined;
    return { transform: `translateX(${s.x}px)`, transition: s.tracking ? "none" : undefined };
  };

  onBeforeUnmount(() => {
    stopTracking();
    clearTimeout(closeTimer);
    clearTimeout(removeTimer);
  });

  return { swipe, start, close, remove, takesTap, bodyStyle };
}
