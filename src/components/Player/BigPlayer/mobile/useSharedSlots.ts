import { shallowRef } from "vue";
import type { MotionValue } from "motion-v";
import { parseColor } from "./motionMath";
import type { ArtworkFrame, SharedTextKind, TextFrame, TextMetrics } from "./sharedFrames";

// A rect carries the translation of every ancestor: layer 2's header rides the cover during a
// gesture, and the controls sit low while hidden and rise as they come back. A slot is where the
// text is in the page without those; measured with them, a text lands as far off as they were at
// the moment of measuring. Computed styles and rects are read from the same state, so they agree.
const ancestorShift = (el: HTMLElement, root: HTMLElement) => {
  let x = 0;
  let y = 0;
  for (let node = el.parentElement; node && node !== root; node = node.parentElement) {
    const { transform } = getComputedStyle(node);
    if (transform === "none") continue;
    const matrix = new DOMMatrixReadOnly(transform);
    x += matrix.m41;
    y += matrix.m42;
  }
  return { x, y };
};

/** The room the cover page and the compact header keep for what is shared, and where it is. */
export function useSharedSlots(
  /** 0 = cover, 1 = compact header. */
  compact: MotionValue<number>,
) {
  const slots = {
    stage: shallowRef<HTMLElement | null>(null),
    coverArtwork: shallowRef<HTMLElement | null>(null),
    headerArtwork: shallowRef<HTMLElement | null>(null),
    coverInfo: shallowRef<HTMLElement | null>(null),
    headerInfo: shallowRef<HTMLElement | null>(null),
  };

  const inHeader = () => compact.get() >= 0.5;

  // Measured against the stage, which moves with the sheet, so a slot is where it always is.
  const artworkSlot = (header = inHeader()): ArtworkFrame | null => {
    const stage = slots.stage.value?.getBoundingClientRect();
    const slot = (header ? slots.headerArtwork : slots.coverArtwork).value;
    const size = slot && Math.min(slot.clientWidth, slot.clientHeight);
    if (!stage || !slot || !size) return null;
    const rect = slot.getBoundingClientRect();
    return {
      left: rect.x - stage.x + (rect.width - size) / 2,
      top: rect.y - stage.y + (rect.height - size) / 2,
      width: size,
      height: size,
      borderRadius: header ? 8 : 12,
    };
  };

  const textMetrics = (kind: SharedTextKind): TextMetrics | null => {
    let best: TextMetrics | null = null;
    for (const info of [slots.coverInfo.value, slots.headerInfo.value]) {
      const el = info?.querySelector<HTMLElement>(`.${kind}`);
      const size = el ? Number.parseFloat(getComputedStyle(el).fontSize) : 0;
      if (el && size > (best?.size ?? 0))
        best = { size, height: el.getBoundingClientRect().height };
    }
    return best;
  };

  /** Where a text rests, and in what colour: the slot's own, with its opacity folded in. */
  const textSlot = (kind: SharedTextKind, header = inHeader()) => {
    const stage = slots.stage.value;
    const info = (header ? slots.headerInfo : slots.coverInfo).value;
    const el = info?.querySelector<HTMLElement>(`.${kind}`);
    const metrics = textMetrics(kind);
    if (!stage || !el || !metrics) return null;
    const style = getComputedStyle(el);
    const origin = stage.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const shift = ancestorShift(el, stage);
    const color = parseColor(style.color);
    if (color) color[3] *= Number(style.opacity);
    return {
      metrics,
      color,
      frame: {
        left: rect.left - origin.left - shift.x,
        top: rect.top - origin.top - shift.y,
        size: Number.parseFloat(style.fontSize),
        width: rect.width,
      } satisfies TextFrame,
    };
  };

  return { slots, artworkSlot, textSlot };
}
