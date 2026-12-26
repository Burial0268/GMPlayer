/** Measures of the per-window series the outro is judged by. */
import type { BandEnergy } from "./types";

/**
 * Detect repeating period in an array via autocorrelation.
 * Returns { period, confidence } where period is in array indices.
 */
export function detectRepetitionPeriod(
  arr: number[],
  start: number,
  end: number,
): { period: number; confidence: number } {
  const len = end - start;
  if (len < 8) return { period: 0, confidence: 0 };

  // Remove DC offset
  let mean = 0;
  for (let i = start; i < end; i++) mean += arr[i];
  mean /= len;

  // Autocorrelation for lags 2..len/2
  const minLag = 2;
  const maxLag = Math.floor(len / 2);
  let zeroCorr = 0;
  for (let i = start; i < end; i++) {
    const v = arr[i] - mean;
    zeroCorr += v * v;
  }
  if (zeroCorr < 1e-10) return { period: 0, confidence: 0 };

  let bestLag = minLag;
  let bestCorr = -Infinity;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = start; i < end - lag; i++) {
      sum += (arr[i] - mean) * (arr[i + lag] - mean);
    }
    const norm = sum / zeroCorr;
    if (norm > bestCorr) {
      bestCorr = norm;
      bestLag = lag;
    }
  }

  return { period: bestLag, confidence: Math.max(0, bestCorr) };
}

/**
 * Detect tempo deceleration (slowDown) via increasing inter-onset intervals.
 * Returns { detected, slope, r2 } where slope > 0 means slowing down.
 */
export function detectSlowDown(
  flux: number[],
  start: number,
  end: number,
  medianFlux: number,
): { detected: boolean; slope: number; r2: number } {
  // Find onset peaks: flux values > 1.5× median
  const threshold = medianFlux * 1.5;
  const peakIndices: number[] = [];
  for (let i = start + 1; i < end - 1; i++) {
    if (flux[i] > threshold && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1]) {
      peakIndices.push(i);
    }
  }

  if (peakIndices.length < 6) return { detected: false, slope: 0, r2: 0 };

  // Compute inter-onset intervals
  const intervals: number[] = [];
  for (let i = 1; i < peakIndices.length; i++) {
    intervals.push(peakIndices[i] - peakIndices[i - 1]);
  }

  // Linear regression: intervals[i] = a + b*i
  const n = intervals.length;
  let sumX = 0,
    sumY = 0,
    sumXY = 0,
    sumX2 = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += intervals[i];
    sumXY += i * intervals[i];
    sumX2 += i * i;
  }
  const denom = n * sumX2 - sumX * sumX;
  if (denom === 0) return { detected: false, slope: 0, r2: 0 };

  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  const meanY = sumY / n;

  // R² calculation
  let ssTot = 0,
    ssRes = 0;
  for (let i = 0; i < n; i++) {
    const predicted = intercept + slope * i;
    ssRes += (intervals[i] - predicted) ** 2;
    ssTot += (intervals[i] - meanY) ** 2;
  }
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;

  return {
    detected: slope > 0 && r2 > 0.3,
    slope,
    r2,
  };
}

/**
 * Compute average band ratio vector for a region.
 * Returns [lowRatio, midRatio, highRatio] normalized to sum=1.
 */
export function computeLocalBandRatio(
  bands: BandEnergy,
  start: number,
  end: number,
): [number, number, number] {
  let sumLow = 0,
    sumMid = 0,
    sumHigh = 0;
  for (let i = start; i < end; i++) {
    sumLow += bands.low[i];
    sumMid += bands.mid[i];
    sumHigh += bands.high[i];
  }
  const total = sumLow + sumMid + sumHigh;
  if (total < 1e-10) return [0.33, 0.33, 0.33];
  return [sumLow / total, sumMid / total, sumHigh / total];
}

/**
 * Cosine similarity between two 3-element vectors.
 */
export function cosineSimilarity3(
  a: [number, number, number],
  b: [number, number, number],
): number {
  let dot = 0,
    n1 = 0,
    n2 = 0;
  for (let i = 0; i < 3; i++) {
    dot += a[i] * b[i];
    n1 += a[i] * a[i];
    n2 += b[i] * b[i];
  }
  const d = Math.sqrt(n1) * Math.sqrt(n2);
  return d === 0 ? 0 : dot / d;
}

/**
 * Compute R² (coefficient of determination) for a linear regression over a range.
 * Used to verify that a fade is actually linear, not just "trending down".
 */
export function linearRegressionR2(arr: number[], start: number, end: number): number {
  const n = end - start;
  if (n < 3) return 0;
  let sumX = 0,
    sumY = 0,
    sumXY = 0,
    sumX2 = 0;
  for (let i = start; i < end; i++) {
    const x = i - start;
    const y = arr[i];
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumX2 += x * x;
  }
  const denom = n * sumX2 - sumX * sumX;
  if (denom === 0) return 0;
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  const meanY = sumY / n;
  let ssTot = 0,
    ssRes = 0;
  for (let i = start; i < end; i++) {
    const x = i - start;
    const predicted = intercept + slope * x;
    ssRes += (arr[i] - predicted) ** 2;
    ssTot += (arr[i] - meanY) ** 2;
  }
  return ssTot > 0 ? 1 - ssRes / ssTot : 0;
}

/**
 * Simple linear decay rate (slope) of a band's values over a window range.
 * Returns negative value for decaying signals.
 */
export function linearDecayRate(arr: number[], start: number, end: number): number {
  const n = end - start;
  if (n < 2) return 0;
  let sumX = 0,
    sumY = 0,
    sumXY = 0,
    sumX2 = 0;
  for (let i = start; i < end; i++) {
    const x = i - start;
    const y = arr[i];
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumX2 += x * x;
  }
  const denom = n * sumX2 - sumX * sumX;
  return denom !== 0 ? (n * sumXY - sumX * sumY) / denom : 0;
}
