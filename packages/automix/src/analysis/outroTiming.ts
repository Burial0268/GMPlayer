import { WINDOW_MS } from "./bands";
import type { BandEnergy, OutroType } from "./types";

export const WINDOW_SECONDS = WINDOW_MS / 1000;

/** The end of the song as 250 ms windows, with what every judgement of it starts from. */
export interface OutroRegion {
  bands: BandEnergy;
  flux: number[];
  /** The three bands added up, per window. */
  totalEnergy: number[];
  avgEnergy: number;
  medianFlux: number;
  windowCount: number;
  /** Seconds the windows cover, up to where the silence begins. */
  seconds: number;
  duration: number;
  trailingSilence: number;
}

const mean = (values: number[], from = 0): number => {
  let sum = 0;
  for (let i = from; i < values.length; i++) sum += values[i];
  return sum / (values.length - from);
};

export function outroRegion(
  bands: BandEnergy,
  flux: number[],
  duration: number,
  trailingSilence: number,
  seconds: number,
): OutroRegion {
  const totalEnergy = bands.low.map((low, i) => low + bands.mid[i] + bands.high[i]);
  return {
    bands,
    flux,
    totalEnergy,
    avgEnergy: mean(totalEnergy),
    medianFlux: flux.slice().sort((a, b) => a - b)[Math.floor(flux.length / 2)],
    windowCount: flux.length,
    seconds,
    duration,
    trailingSilence,
  };
}

/** Seconds from the file's end to where window `i` begins. */
const fromEnd = (region: OutroRegion, i: number): number =>
  (region.windowCount - i) * WINDOW_SECONDS + region.trailingSilence;

/** The last window from `from` on whose value is above `level`, or -1. */
const lastAbove = (values: number[], from: number, level: number): number => {
  for (let i = values.length - 1; i >= from; i--) if (values[i] > level) return i;
  return -1;
};

/** The end of the last window that still has energy, or `otherwise`. */
const energyEnds = (region: OutroRegion, from: number, level: number, otherwise: number) => {
  const last = lastAbove(region.totalEnergy, from, level);
  return last < 0 ? otherwise : fromEnd(region, last + 1);
};

/** The last onset well above the tail's own flux, or where that tail begins. */
const lastOnset = (region: OutroRegion, tail: number, factor: number): number => {
  const from = Math.floor(region.windowCount * tail);
  const last = lastAbove(region.flux, from, mean(region.flux, from) * factor);
  return fromEnd(region, last < 0 ? from : last);
};

/** Where the vocals and lead have faded to half of what they were when the fade began. */
function fadeHalfway(region: OutroRegion): number {
  const { mid } = region.bands;
  const half = Math.floor(mid.length * 0.5);
  let start = half;
  for (let i = half; i < mid.length - 4; i++) {
    if (mid[i] > mid[i + 2] && mid[i + 2] > mid[i + 4]) {
      start = i;
      break;
    }
  }
  const level = (mid[start] || 0.001) * 0.5;
  for (let i = start; i < region.windowCount; i++) if (mid[i] < level) return fromEnd(region, i);
  return region.trailingSilence + 2;
}

/** Where the flux bends most sharply: music turning into applause. */
function noiseBegins(region: OutroRegion): number {
  const { flux, windowCount } = region;
  let sharpest = 0;
  let at = Math.floor(windowCount * 0.5);
  for (let i = 2; i < windowCount - 1; i++) {
    const bend = Math.abs(flux[i + 1] - flux[i] - (flux[i] - flux[i - 1]));
    if (bend > sharpest) {
      sharpest = bend;
      at = i;
    }
  }
  return fromEnd(region, at);
}

/** Seconds from the file's end to where the music effectively ends. */
export function musicalEndOf(type: OutroType, region: OutroRegion): number {
  const { totalEnergy, avgEnergy, windowCount, trailingSilence } = region;
  const half = Math.floor(windowCount * 0.5);
  switch (type) {
    case "fadeOut":
      return fadeHalfway(region);
    case "reverbTail":
      return lastOnset(region, 0.7, 2);
    case "sustained":
      return lastOnset(region, 0.6, 3);
    case "noiseEnd":
      return noiseBegins(region);
    case "hard":
      return energyEnds(region, 0, avgEnergy * 0.1, trailingSilence);
    case "musicalOutro":
      return energyEnds(region, 0, avgEnergy * 0.2, trailingSilence);
    case "slowDown":
      return energyEnds(region, half, 0.05, trailingSilence + 2);
    case "loopFade":
      return energyEnds(region, half, mean(totalEnergy, half) * 0.3, trailingSilence + 2);
    default:
      return trailingSilence;
  }
}

/** Seconds into the track at which the crossfade should begin, in proportion to the ending. */
export function crossfadeStartFor(
  type: OutroType,
  musicalEnd: number,
  { duration, trailingSilence }: OutroRegion,
  confidence: number,
): number {
  const end = duration - musicalEnd;
  // The less certain the ending, the earlier: up to 4 s.
  const margin = (1 - confidence) * 4;
  const starts: Record<OutroType, number> = {
    fadeOut: duration - musicalEnd * 1.3,
    reverbTail: end - 1,
    noiseEnd: end,
    hard: end - Math.min(4, musicalEnd * 0.5) - margin,
    slowDown: end - Math.min(4, musicalEnd * 0.3) - margin,
    sustained: end - Math.min(2, musicalEnd * 0.2) - margin,
    musicalOutro: duration - musicalEnd * 0.6 - margin,
    loopFade: duration - musicalEnd * 1.2,
    silence: duration - trailingSilence - Math.min(8, trailingSilence * 0.3),
  };
  return Math.max(15, Math.min(starts[type], duration - 2));
}
