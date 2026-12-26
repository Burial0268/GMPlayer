import { computed, ref } from "vue";
import { useMotionValue, useTransform, type MotionValue } from "motion-v";
import { mix } from "./motionMath";

export type ArtworkFrame = Record<"left" | "top" | "width" | "height" | "borderRadius", number>;
/** Top-left corner, glyph size, and how wide a window it may run in before it is cut off. */
export type TextFrame = Record<"left" | "top" | "size" | "width", number>;
export type Values<Frame> = { [Key in keyof Frame]: MotionValue<number> };

export const keysOf = <Frame extends object>(frame: Frame) => Object.keys(frame) as (keyof Frame)[];
export const readFrame = <Frame extends Record<string, number>>(values: Values<Frame>) =>
  Object.fromEntries(keysOf(values).map((key) => [key, values[key].get()])) as Frame;
export const setFrame = <Frame extends Record<string, number>>(
  values: Values<Frame>,
  frame: Frame,
) => keysOf(values).forEach((key) => values[key].set(frame[key]));
export const mixFrames = <Frame extends Record<string, number>>(
  from: Frame,
  to: Frame,
  progress: number,
) =>
  Object.fromEntries(keysOf(from).map((key) => [key, mix(from[key], to[key], progress)])) as Frame;

export type SharedTextKind = "name" | "artists";
export const KINDS: SharedTextKind[] = ["name", "artists"];

/**
 * What a floating text is laid out at: the larger of its two slots, for as long as it lives. The
 * size on screen is a frame value drawn as a scale of this, so a move never lays anything out.
 */
export type TextMetrics = { size: number; height: number };

/** One floating text: where it is, how large, and what it is laid out at. */
export function useSharedText(content: () => string) {
  const frame: Values<TextFrame> = {
    left: useMotionValue(0),
    top: useMotionValue(0),
    size: useMotionValue(0),
    width: useMotionValue(0),
  };
  const base = useMotionValue(0);
  // Empty is the page's own colour.
  const color = useMotionValue("");
  // Every input is read unconditionally: useTransform subscribes only to what its first run reads,
  // and `base` starts at 0, so a short-circuit left these deaf to `size` for good.
  const scale = useTransform(() => {
    const [b, s] = [base.get(), frame.size.get()];
    return b ? s / b : 1;
  });
  const width = useTransform(() => {
    const [b, s, w] = [base.get(), frame.size.get(), frame.width.get()];
    return s ? (w * b) / s : w;
  });
  const metrics = ref<TextMetrics | null>(null);
  /** Only when the numbers differ: it re-renders the text. */
  const layOut = (next: TextMetrics | null) => {
    base.set(next?.size ?? 0);
    const now = metrics.value;
    if (next?.size === now?.size && next?.height === now?.height) return;
    metrics.value = next;
  };
  const style = computed(() => ({
    x: frame.left,
    y: frame.top,
    scale,
    width,
    color,
    "--text-size": `${metrics.value?.size}px`,
    "--text-height": `${metrics.value?.height}px`,
  }));
  return { content: computed(content), frame, color, metrics, layOut, style };
}
