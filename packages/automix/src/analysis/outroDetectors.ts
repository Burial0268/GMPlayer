import {
  computeLocalBandRatio,
  cosineSimilarity3,
  detectRepetitionPeriod,
  detectSlowDown,
  linearDecayRate,
  linearRegressionR2,
} from "./series";
import { WINDOW_SECONDS, type OutroRegion } from "./outroTiming";
import type { OutroAnalysis, OutroType } from "./types";

interface OutroMatch {
  type: OutroType;
  /** 0-1. The planner trusts a type from 0.75 on. */
  confidence: number;
  /** Where the detector already knows it; otherwise `musicalEndOf` works it out. */
  musicalEndOffset?: number;
  /** What only this kind of ending has. */
  found?: Pick<
    OutroAnalysis,
    "decelerationStart" | "sustainOnset" | "outroSectionStart" | "loopPeriod"
  >;
}

type OutroDetector = (region: OutroRegion) => OutroMatch | null;

/** Seconds into the track at which window `i` begins. */
const timeOf = (region: OutroRegion, i: number): number =>
  Math.max(0, region.duration - region.seconds + i * WINDOW_SECONDS);

/** Whether no band's share of the sound changes by more than `factor` between two passages. */
const sameBalance = (a: readonly number[], b: readonly number[], factor: number): boolean =>
  a.every(
    (share, i) =>
      !(share > 0.01 && b[i] / share > factor) && !(b[i] > 0.01 && share / b[i] > factor),
  );

const silence: OutroDetector = ({ duration, trailingSilence, totalEnergy, seconds }) => {
  if (trailingSilence >= duration * 0.5) {
    return { type: "silence", confidence: 0.95, musicalEndOffset: trailingSilence };
  }
  if (totalEnergy.every((e) => e < 0.001)) {
    return { type: "silence", confidence: 0.9, musicalEndOffset: seconds };
  }
  return null;
};

/** Applause or a crowd: quiet, restless and bright over the last fifth. */
const noiseEnd: OutroDetector = ({
  bands,
  flux,
  totalEnergy,
  avgEnergy,
  medianFlux,
  windowCount,
}) => {
  const from = Math.floor(windowCount * 0.8);
  const length = windowCount - from;
  let noisy = 0;
  let bright = 0;
  for (let i = from; i < windowCount; i++) {
    if (flux[i] > medianFlux * 2 && totalEnergy[i] < avgEnergy * 0.3) noisy++;
    if (bands.high[i] > bands.mid[i] * 1.2 && bands.high[i] > bands.low[i]) bright++;
  }
  if (noisy <= length * 0.6 || bright <= length * 0.5) return null;
  return { type: "noiseEnd", confidence: Math.min(0.9, noisy / length) };
};

/** A loop of 0.5–8 s that repeats at least three times, ever quieter, with the same balance. */
const loopFade: OutroDetector = ({ bands, totalEnergy, windowCount }) => {
  const scanned = Math.min(120, windowCount);
  const start = windowCount - scanned;
  const { period, confidence } = detectRepetitionPeriod(totalEnergy, start, windowCount);
  if (confidence <= 0.75 || period < 2 || period > 32) return null;
  const rounds = Math.floor(scanned / period);
  if (rounds < 3) return null;

  /** Energy of round `a` and round `b`, over the part of the period both have. */
  const compare = (a: number, b: number): [number, number] => {
    let sumA = 0;
    let sumB = 0;
    for (let j = 0; j < period && start + b * period + j < windowCount; j++) {
      sumA += totalEnergy[start + a * period + j];
      sumB += totalEnergy[start + b * period + j];
    }
    return [sumA, sumB];
  };
  let quieter = 0;
  for (let round = 1; round < rounds; round++) {
    const [before, now] = compare(round - 1, round);
    if (now <= before * 1.02) quieter++;
  }
  const [first, last] = compare(0, rounds - 1);
  const drop = first > 0.0001 ? 1 - last / first : 0;
  if (quieter / (rounds - 1) <= 0.7 || drop <= 0.4) return null;

  const middle = start + Math.floor(scanned / 2);
  const balances = [
    computeLocalBandRatio(bands, start, middle),
    computeLocalBandRatio(bands, middle, windowCount),
  ] as const;
  if (!sameBalance(...balances, 2)) return null;
  return {
    type: "loopFade",
    confidence: Math.min(0.9, confidence),
    found: { loopPeriod: period * WINDOW_SECONDS },
  };
};

/** A steady, near-linear fall of 5 s or more down to under 15%, with calm flux and a kept shape. */
const fadeOut: OutroDetector = ({ bands, flux, totalEnergy, medianFlux, windowCount }) => {
  const shortest = 20;
  for (let start = Math.max(0, windowCount - 60); start < windowCount - shortest; start++) {
    const length = windowCount - start;
    let rises = 0;
    for (let i = start + 1; i < windowCount; i++) {
      if (totalEnergy[i] > totalEnergy[i - 1] * 1.05) rises++;
    }
    if (rises > Math.floor(length * 0.1)) continue;

    const from = totalEnergy[start];
    if (from < 0.01 || totalEnergy[windowCount - 1] / from >= 0.15) continue;
    const r2 = linearRegressionR2(totalEnergy, start, windowCount);
    if (r2 < 0.5) continue;

    const middle = Math.floor((start + windowCount) / 2);
    const balance = (i: number) => (bands.low[i] || 0.0001) / (bands.mid[i] || 0.0001);
    const balanceStart = balance(start);
    const shift = balanceStart > 0 ? Math.abs(balance(middle) / balanceStart - 1) : 1;

    let averageFlux = 0;
    for (let i = start; i < windowCount; i++) averageFlux += flux[i];
    averageFlux /= length;

    if (shift < 1.0 && averageFlux < medianFlux * 1.5) {
      return { type: "fadeOut", confidence: Math.min(0.95, 0.5 + (length / 40) * 0.3 + r2 * 0.15) };
    }
  }
  return null;
};

const slowDown: OutroDetector = (region) => {
  const start = region.windowCount - Math.min(60, region.windowCount);
  const { detected, r2 } = detectSlowDown(
    region.flux,
    start,
    region.windowCount,
    region.medianFlux,
  );
  if (!detected || r2 <= 0.5) return null;
  return {
    type: "slowDown",
    confidence: Math.min(0.75, 0.5 + r2 * 0.25),
    found: { decelerationStart: timeOf(region, start) },
  };
};

/** The longest run of windows with hardly any change, within the last 20 s. */
function longestCalm({ flux, medianFlux, windowCount }: OutroRegion) {
  let start = windowCount - Math.min(80, windowCount);
  let length = 0;
  let run = 0;
  for (let i = start; i < windowCount; i++) {
    run = flux[i] < medianFlux * 0.3 ? run + 1 : 0;
    if (run > length) {
      length = run;
      start = i - run + 1;
    }
  }
  return { start, length };
}

/** A note or chord held for 12 s or more, almost to the end, that neither fades nor rings out. */
const sustained: OutroDetector = (region) => {
  const { bands, totalEnergy, windowCount } = region;
  const { start, length } = longestCalm(region);
  if (length < 48 || windowCount - (start + length) > 8) return null;

  const slope = linearDecayRate(totalEnergy, start, windowCount);
  const low = linearDecayRate(bands.low, start, windowCount);
  const mid = linearDecayRate(bands.mid, start, windowCount);
  const high = linearDecayRate(bands.high, start, windowCount);
  const ringsOut = low !== 0 && !((mid + high) / 2 >= low * 1.5);
  const steady = sameBalance(
    computeLocalBandRatio(bands, start, start + 8),
    computeLocalBandRatio(bands, windowCount - 8, windowCount),
    1.5,
  );
  if (!(slope > -0.001 && slope <= 0) || ringsOut || !steady) return null;
  return {
    type: "sustained",
    confidence: Math.min(0.75, 0.5 + (length / 80) * 0.25),
    found: { sustainOnset: timeOf(region, start) },
  };
};

/** A closing section of its own: another balance than the song's middle, still loud, declining. */
const musicalOutro: OutroDetector = (region) => {
  const { bands, totalEnergy, avgEnergy, windowCount } = region;
  const length = Math.min(60, Math.floor(windowCount * 0.25));
  const start = windowCount - length;
  const middleStart = Math.floor(windowCount * 0.25);
  const middleEnd = Math.min(middleStart + 120, start);
  if (middleEnd <= middleStart + 8 || length < 20) return null;

  const similarity = cosineSimilarity3(
    computeLocalBandRatio(bands, middleStart, middleEnd),
    computeLocalBandRatio(bands, start, windowCount),
  );
  let energy = 0;
  for (let i = start; i < windowCount; i++) energy += totalEnergy[i];
  energy /= length;
  const declining = linearDecayRate(totalEnergy, start, windowCount) < 0;
  if (!(similarity < 0.5 && energy > avgEnergy * 0.3 && declining)) return null;
  return {
    type: "musicalOutro",
    confidence: Math.min(0.7, 0.4 + (0.5 - similarity) * 0.6),
    found: { outroSectionStart: timeOf(region, start) },
  };
};

/** The last 3–8 s falling, the upper bands three times faster than the low one. */
const reverbTail: OutroDetector = ({ bands, flux, totalEnergy, windowCount }) => {
  for (let start = Math.max(0, windowCount - 32); start < windowCount - 12; start++) {
    const low = linearDecayRate(bands.low, start, windowCount);
    const mid = linearDecayRate(bands.mid, start, windowCount);
    const high = linearDecayRate(bands.high, start, windowCount);
    const total = linearDecayRate(totalEnergy, start, windowCount);
    const upper = (mid + high) / 2;
    if (!(upper < 0 && low < 0 && total < 0 && upper < low * 3)) continue;

    const moves = flux.some((value, i) => i > start && value > 0.0001);
    const fluxStart = (flux[start] + flux[start + 1]) / 2;
    const fluxEnd = (flux[windowCount - 1] + flux[windowCount - 2]) / 2;
    if (moves && !(fluxStart > 0 && fluxEnd > fluxStart)) {
      return {
        type: "reverbTail",
        confidence: Math.min(0.85, 0.5 + Math.abs(upper / low - 3) * 0.1),
      };
    }
  }
  return null;
};

/** Everything else. Only a cliff in the last 2 s is a hard ending for certain. */
const hard = ({ totalEnergy, avgEnergy, windowCount }: OutroRegion): OutroMatch => {
  for (let i = Math.max(0, windowCount - 8); i < windowCount - 1; i++) {
    if (totalEnergy[i] > avgEnergy * 0.3 && totalEnergy[i + 1] < totalEnergy[i] * 0.2) {
      return { type: "hard", confidence: 0.85 };
    }
  }
  return { type: "hard", confidence: 0.3 };
};

/** In order of priority: the first to match names the ending. */
const DETECTORS: readonly OutroDetector[] = [
  silence,
  noiseEnd,
  loopFade,
  fadeOut,
  slowDown,
  sustained,
  musicalOutro,
  reverbTail,
];

export function matchOutro(region: OutroRegion): OutroMatch {
  for (const detect of DETECTORS) {
    const match = detect(region);
    if (match) return match;
  }
  return hard(region);
}
