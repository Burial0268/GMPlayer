import { onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";
import { animate, useMotionTemplate, useMotionValue } from "motion-v";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";

type ElementRef = Readonly<Ref<HTMLElement | null>>;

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

interface CoverSlots {
  /** What the cover moves in, and the two places it moves between. */
  stage: ElementRef;
  big: ElementRef;
  small: ElementRef;
}

export function useMiniCoverFrame(layer: Readonly<Ref<1 | 2>>, { stage, big, small }: CoverSlots) {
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

  const stopAnimations = () => {
    activeAnimations.forEach((control) => control.stop());
    activeAnimations = [];
  };

  const measure = (): CoverFrameRect | undefined => {
    const isBig = layer.value === 1;
    const slot = isBig ? big.value : small.value;
    const size = slot && Math.min(slot.clientWidth, slot.clientHeight);
    if (!size || !stage.value) return undefined;
    const from = stage.value.getBoundingClientRect();
    const at = slot.getBoundingClientRect();
    return {
      width: size,
      height: size,
      left: at.x - from.x + (at.width - size) / 2,
      top: at.y - from.y + (at.height - size) / 2,
      borderRadius: isBig ? 12 : 8,
    };
  };

  const place = (animated: boolean) => {
    const frame = measure();
    if (!frame) return;
    stopAnimations();
    if (animated && coverReady.value && !prefersReducedMotion()) {
      activeAnimations = [
        animate(left, frame.left, ALBUM_LAYOUT_SPRING),
        animate(top, frame.top, ALBUM_LAYOUT_SPRING),
        animate(width, frame.width, ALBUM_LAYOUT_SPRING),
        animate(height, frame.height, ALBUM_LAYOUT_SPRING),
        animate(borderRadius, frame.borderRadius, ALBUM_LAYOUT_SPRING),
      ];
      return;
    }
    left.set(frame.left);
    top.set(frame.top);
    width.set(frame.width);
    height.set(frame.height);
    borderRadius.set(frame.borderRadius);
    coverReady.value = true;
  };

  // A frame after the patch: the layers' classes have moved the slots by then.
  watch(layer, () => requestAnimationFrame(() => place(true)), { flush: "post" });

  const observer = new ResizeObserver(() => place(false));
  onMounted(() => {
    place(false);
    for (const slot of [stage, big, small]) observer.observe(slot.value!);
  });
  onBeforeUnmount(() => {
    observer.disconnect();
    stopAnimations();
  });

  /** Constant: the motion values in it change, so the frame is not rendered again as it moves. */
  const coverFrameStyle = {
    left: leftPx,
    top: topPx,
    width: widthPx,
    height: heightPx,
    borderRadius: borderRadiusPx,
  };

  return { coverReady, coverFrameStyle };
}
