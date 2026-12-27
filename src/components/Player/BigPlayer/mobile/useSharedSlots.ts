import { shallowRef } from "vue";
import { mix, parseColor, type Rgba } from "./motionMath";

/** A square's top left corner in the stage, its side and its corners' radius. */
export type ArtworkFrame = Record<"left" | "top" | "size" | "radius", number>;
/** Top left corner, glyph size, and how wide a window it may run in before it is cut off. */
export type TextFrame = Record<"left" | "top" | "size" | "width", number>;
export type SharedTextKind = "name" | "artists";
export const KINDS: SharedTextKind[] = ["name", "artists"];

export interface TextSpot {
  frame: TextFrame;
  height: number;
  color: Rgba | null;
}
/** One of the places the shared elements rest at. */
export interface Spot {
  artwork: ArtworkFrame;
  texts: Partial<Record<SharedTextKind, TextSpot>>;
}

export const mixFrames = <Frame extends Record<string, number>>(
  from: Frame,
  to: Frame,
  at: number,
) =>
  Object.fromEntries(Object.keys(from).map((key) => [key, mix(from[key], to[key], at)])) as Frame;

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
export function useSharedSlots() {
  const slots = {
    stage: shallowRef<HTMLElement | null>(null),
    coverArtwork: shallowRef<HTMLElement | null>(null),
    headerArtwork: shallowRef<HTMLElement | null>(null),
    coverInfo: shallowRef<HTMLElement | null>(null),
    headerInfo: shallowRef<HTMLElement | null>(null),
  };

  /** Against the stage, which moves with the sheet, so a slot is where it always is. */
  const measureSpot = (place: "cover" | "header"): Spot | undefined => {
    const stage = slots.stage.value;
    const slot = slots[`${place}Artwork`].value;
    const size = slot && Math.min(slot.clientWidth, slot.clientHeight);
    if (!stage || !size) return;
    const origin = stage.getBoundingClientRect();
    const rect = slot.getBoundingClientRect();
    const spot: Spot = {
      artwork: {
        left: rect.x - origin.x + (rect.width - size) / 2,
        top: rect.y - origin.y + (rect.height - size) / 2,
        size,
        radius: place === "cover" ? 12 : 8,
      },
      texts: {},
    };
    for (const kind of KINDS) {
      const text = slots[`${place}Info`].value?.querySelector<HTMLElement>(`.${kind}`);
      if (!text) continue;
      const style = getComputedStyle(text);
      const box = text.getBoundingClientRect();
      const shift = ancestorShift(text, stage);
      // The slot's own colour, with its opacity folded in.
      const color = parseColor(style.color);
      if (color) color[3] *= Number(style.opacity);
      spot.texts[kind] = {
        frame: {
          left: box.left - origin.left - shift.x,
          top: box.top - origin.top - shift.y,
          size: Number.parseFloat(style.fontSize),
          width: box.width,
        },
        height: box.height,
        color,
      };
    }
    return spot;
  };

  return { slots, measureSpot };
}
