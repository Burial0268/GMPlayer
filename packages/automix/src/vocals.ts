import type { BandEnergy } from "./analysis/types";

/** The mids (300-4000 Hz) hold more than this share of the energy where someone sings. */
const VOCAL_SHARE = 0.6;

export const isVocalActive = (bands: BandEnergy, window: number): boolean => {
  if (window < 0 || window >= bands.mid.length) return false;
  const low = bands.low[window] || 0;
  const mid = bands.mid[window] || 0;
  const high = bands.high[window] || 0;
  const total = low + mid + high;
  return total >= 0.001 && mid / total > VOCAL_SHARE;
};
