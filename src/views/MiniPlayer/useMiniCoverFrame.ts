import { ref, computed, type Ref, type ComputedRef } from "vue";
import { animate, useMotionTemplate, useMotionValue, type MotionValue } from "motion-v";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";

type MaybeComputedRef<T> = Ref<T> | ComputedRef<T>;
type MotionStyleRecord = Record<string, string | number | MotionValue | undefined>;

interface CoverFrameRect {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius: number;
}

// Same critically-damped spring BigPlayer uses for mobile Layer 1 <-> Layer 2 artwork travel.
const ALBUM_LAYOUT_SPRING = {
  type: "spring",
  stiffness: 380,
  damping: 42,
  mass: 0.95,
  restDelta: 0.001,
  restSpeed: 0.02,
} as const;

export function useMiniCoverFrame(
  containerRef: MaybeComputedRef<HTMLElement | null>,
  phonyBigRef: MaybeComputedRef<HTMLElement | null>,
  phonySmallRef: MaybeComputedRef<HTMLElement | null>,
  currentLayer: Ref<1 | 2>,
) {
  const left = useMotionValue(0);
  const top = useMotionValue(0);
  const width = useMotionValue(0);
  const height = useMotionValue(0);
  const borderRadius = useMotionValue(12);
  const coverReady = ref(false);

  // Format length values with `px`: motion-v's initial `createStyles` writes non-transform
  // MotionValue values verbatim to `element.style`, so unitless numbers are dropped on mount
  // and leave the frame at its 0x0 CSS fallback until an animation fires.
  const leftPx = useMotionTemplate`${left}px`;
  const topPx = useMotionTemplate`${top}px`;
  const widthPx = useMotionTemplate`${width}px`;
  const heightPx = useMotionTemplate`${height}px`;
  const borderRadiusPx = useMotionTemplate`${borderRadius}px`;

  let activeAnimations: ReturnType<typeof animate>[] = [];
  let layoutResizeObserver: ResizeObserver | null = null;

  const stopAnimations = () => {
    activeAnimations.forEach((control) => control.stop());
    activeAnimations = [];
  };

  const calcCoverLayout = (isBigCover: boolean): CoverFrameRect | undefined => {
    const root = containerRef.value;
    if (!root) return undefined;
    const target = isBigCover ? phonyBigRef.value : phonySmallRef.value;
    if (!target) return undefined;

    let rootEl: HTMLElement = root;
    while (getComputedStyle(rootEl).display === "contents" && rootEl.parentElement) {
      rootEl = rootEl.parentElement;
    }
    const rootB = rootEl.getBoundingClientRect();
    const targetB = target.getBoundingClientRect();
    const size = Math.min(target.clientWidth, target.clientHeight);
    if (size <= 0) return undefined;

    return {
      width: size,
      height: size,
      left: targetB.x - rootB.x + (targetB.width - size) / 2,
      top: targetB.y - rootB.y + (targetB.height - size) / 2,
      borderRadius: isBigCover ? 12 : 8,
    };
  };

  const applyFrame = (frame: CoverFrameRect) => {
    left.set(frame.left);
    top.set(frame.top);
    width.set(frame.width);
    height.set(frame.height);
    borderRadius.set(frame.borderRadius);
    coverReady.value = true;
  };

  const syncCoverFrame = () => {
    const frame = calcCoverLayout(currentLayer.value === 1);
    if (!frame) return;
    stopAnimations();
    applyFrame(frame);
  };

  const animateCoverFrame = () => {
    const frame = calcCoverLayout(currentLayer.value === 1);
    if (!frame) return;
    stopAnimations();
    if (!coverReady.value || prefersReducedMotion()) {
      applyFrame(frame);
      return;
    }
    activeAnimations = [
      animate(left, frame.left, ALBUM_LAYOUT_SPRING),
      animate(top, frame.top, ALBUM_LAYOUT_SPRING),
      animate(width, frame.width, ALBUM_LAYOUT_SPRING),
      animate(height, frame.height, ALBUM_LAYOUT_SPRING),
      animate(borderRadius, frame.borderRadius, ALBUM_LAYOUT_SPRING),
    ];
  };

  const coverFrameStyle = computed<MotionStyleRecord>(() => ({
    left: leftPx,
    top: topPx,
    width: widthPx,
    height: heightPx,
    borderRadius: borderRadiusPx,
  }));

  const setupResizeObserver = () => {
    cleanupResizeObserver();
    syncCoverFrame();
    layoutResizeObserver = new ResizeObserver(() => {
      syncCoverFrame();
    });
    if (phonyBigRef.value) layoutResizeObserver.observe(phonyBigRef.value);
    if (phonySmallRef.value) layoutResizeObserver.observe(phonySmallRef.value);
    if (containerRef.value) layoutResizeObserver.observe(containerRef.value);
  };

  const cleanupResizeObserver = () => {
    stopAnimations();
    layoutResizeObserver?.disconnect();
    layoutResizeObserver = null;
  };

  const resetCoverFrame = () => {
    cleanupResizeObserver();
    coverReady.value = false;
  };

  return {
    coverReady,
    coverFrameStyle,
    syncCoverFrame,
    animateCoverFrame,
    setupResizeObserver,
    cleanupResizeObserver,
    resetCoverFrame,
  };
}
