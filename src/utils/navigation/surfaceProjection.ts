import type { SurfaceRect } from "./sources";

export interface CoverShape {
  rect: SurfaceRect;
  radius: number;
}

/** The image owns its corners, so its transform scales the radius with its pixels. */
export function sharedImageFrames(from: CoverShape, to: CoverShape, origin: SurfaceRect) {
  const transform = ({ rect }: CoverShape) =>
    `translate3d(${rect.x - origin.x}px, ${rect.y - origin.y}px, 0) scale(${rect.width / to.rect.width}, ${rect.height / to.rect.height})`;
  const radius = (shape: CoverShape) =>
    `${(shape.radius / Math.min(shape.rect.width, shape.rect.height)) * 100}%`;
  return {
    transform: [transform(from), transform(to)],
    borderRadius: [radius(from), radius(to)],
  };
}

/** Roundness follows the image's scale; a circle is 0.5 at every size. */
export function projectedCoverFrames(from: CoverShape, to: CoverShape): CoverShape[] {
  const roundness = (shape: CoverShape) =>
    shape.radius / Math.min(shape.rect.width, shape.rect.height);
  const start = roundness(from);
  const end = roundness(to);
  const mix = (a: number, b: number, p: number) => a + (b - a) * p;
  return Array.from({ length: 129 }, (_, index) => {
    const p = index / 128;
    const rect = {
      x: mix(from.rect.x, to.rect.x, p),
      y: mix(from.rect.y, to.rect.y, p),
      width: mix(from.rect.width, to.rect.width, p),
      height: mix(from.rect.height, to.rect.height, p),
    };
    return { rect, radius: mix(start, end, p) * Math.min(rect.width, rect.height) };
  });
}

/**
 * Moves the crop, a box laid out at the size it ends at, along `frames`, and each picture in it by
 * the opposite of the crop's own scale. Transforms throughout, for the compositor.
 */
export function croppedFrames(frames: CoverShape[], origin: SurfaceRect) {
  const end = frames.at(-1)!.rect;
  const scales = frames.map(({ rect }) => [rect.width / end.width, rect.height / end.height]);
  return {
    crop: {
      transform: frames.map(
        ({ rect }, index) =>
          `translate3d(${rect.x - origin.x}px, ${rect.y - origin.y}px, 0) scale(${scales[index].join(", ")})`,
      ),
      borderRadius: frames.map(
        ({ radius }, index) => `${radius / scales[index][0]}px / ${radius / scales[index][1]}px`,
      ),
    },
    /** A picture laid out at the size of `to`, seen at `from` when the crop starts. */
    picture: (from: SurfaceRect, to: SurfaceRect) =>
      frames.map(({ rect }, index) => {
        const p = index / (frames.length - 1);
        const [x, y] = scales[index];
        const mix = (key: keyof SurfaceRect) => from[key] + (to[key] - from[key]) * p;
        return `translate3d(${(mix("x") - rect.x) / x}px, ${(mix("y") - rect.y) / y}px, 0) scale(${mix("width") / to.width / x}, ${mix("height") / to.height / y})`;
      }),
  };
}

export interface SurfaceScale {
  x: number;
  y: number;
  radiusX: number;
  radiusY: number;
}

/** Where `rect` of a card lies when the card fills `surface`: scaled by width, from its top. */
export function inExpandedCard(
  rect: SurfaceRect,
  card: SurfaceRect,
  surface: SurfaceRect,
): SurfaceRect {
  const scale = surface.width / card.width;
  return {
    x: surface.x + (rect.x - card.x) * scale,
    y: surface.y + (rect.y - card.y) * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  };
}

/** Correct the radius throughout a projection, not just at its two endpoints. */
export function projectedRadii(from: SurfaceScale, to: SurfaceScale): string[] {
  const mix = (a: number, b: number, p: number) => a + (b - a) * p;
  // Dense native keyframes keep the correction off the JS frame loop.
  return Array.from({ length: 129 }, (_, index) => {
    const p = index / 128;
    const rx = mix(from.radiusX, to.radiusX, p) / mix(from.x, to.x, p);
    const ry = mix(from.radiusY, to.radiusY, p) / mix(from.y, to.y, p);
    return `${rx}px / ${ry}px`;
  });
}
