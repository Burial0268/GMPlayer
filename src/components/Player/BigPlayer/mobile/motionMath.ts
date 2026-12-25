export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;
export const easeOutCubic = (value: number) => 1 - Math.pow(1 - clamp(value), 3);
/** How far `value` has come through a window of the way, 0 before it and 1 after. */
export const rangeProgress = (value: number, from: number, to: number) =>
  clamp((value - from) / (to - from));

export type Rgba = [number, number, number, number];

/** A computed colour. color-mix() computes to `color(srgb …)`, the rest to `rgb()`/`rgba()`. */
export const parseColor = (css: string): Rgba | null => {
  const srgb = css.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)/);
  if (srgb) {
    return [
      Number(srgb[1]) * 255,
      Number(srgb[2]) * 255,
      Number(srgb[3]) * 255,
      srgb[4] === undefined ? 1 : Number(srgb[4]),
    ];
  }
  const match = css.match(
    /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)/,
  );
  if (!match) return null;
  const alpha = match[4] === undefined ? 1 : Number(match[4]) / (match[5] ? 100 : 1);
  return [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
};
