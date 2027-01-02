/** Tempo by time-domain onsets and autocorrelation: O(N), no spectrum. */
import type { BPMResult } from "./types";

const BPM_ANALYSIS_DURATION = 30; // seconds
const BPM_ANALYSIS_RATE = 11025; // downsample target
const MIN_BPM = 60;
const MAX_BPM = 200;

/**
 * Downsample mono data to target rate via nearest-neighbor.
 */
function downsample(data: Float32Array, srcRate: number, dstRate: number): Float32Array {
  if (srcRate === dstRate) return data;
  const ratio = srcRate / dstRate;
  const outLen = Math.floor(data.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    out[i] = data[(i * ratio) | 0];
  }
  return out;
}

/**
 * Extract a time window from the middle of the track.
 */
function extractWindow(
  data: Float32Array,
  sampleRate: number,
  windowSec: number,
): { samples: Float32Array; offsetSec: number } {
  const totalSamples = data.length;
  const windowSamples = Math.min((windowSec * sampleRate) | 0, totalSamples);
  const start = Math.max(0, ((totalSamples - windowSamples) / 2) | 0);
  return {
    samples: data.subarray(start, start + windowSamples),
    offsetSec: start / sampleRate,
  };
}

/**
 * Compute onset envelope using frame-level energy difference.
 * O(N) — simply computes RMS per hop and takes the half-wave rectified difference.
 * This replaces the O(N²) spectral flux DFT from the original implementation.
 */
function computeOnsetEnvelope(
  samples: Float32Array,
  hopSize: number,
  frameSize: number,
): Float32Array {
  const frameCount = Math.floor((samples.length - frameSize) / hopSize);
  if (frameCount <= 1) return new Float32Array(0);

  // Step 1: compute per-frame RMS energy — O(N)
  const energy = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const offset = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < frameSize; i++) {
      const s = samples[offset + i];
      sumSq += s * s;
    }
    energy[f] = Math.sqrt(sumSq / frameSize);
  }

  // Step 2: half-wave rectified first difference — O(frameCount)
  const envelope = new Float32Array(frameCount);
  envelope[0] = 0;
  for (let f = 1; f < frameCount; f++) {
    const diff = energy[f] - energy[f - 1];
    envelope[f] = diff > 0 ? diff : 0;
  }

  return envelope;
}

/**
 * Autocorrelation-based BPM detection on onset envelope.
 */
function detectBPMFromEnvelope(
  envelope: Float32Array,
  hopsPerSecond: number,
): { bpm: number; confidence: number } {
  if (envelope.length < 2) return { bpm: 120, confidence: 0 };

  // Remove DC offset
  let mean = 0;
  for (let i = 0; i < envelope.length; i++) mean += envelope[i];
  mean /= envelope.length;

  const len = envelope.length;
  const centered = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    centered[i] = envelope[i] - mean;
  }

  // Lag range corresponding to BPM range
  const minLag = Math.max(1, Math.floor((hopsPerSecond * 60) / MAX_BPM));
  const maxLag = Math.min(len - 1, Math.floor((hopsPerSecond * 60) / MIN_BPM));
  const correlations = new Float32Array(maxLag + 1);

  // Zero-lag autocorrelation (for confidence normalization)
  let zeroCorr = 0;
  for (let i = 0; i < len; i++) zeroCorr += centered[i] * centered[i];
  zeroCorr /= len;

  let maxCorr = 0;
  let bestLag = minLag;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const n = len - lag;
    for (let i = 0; i < n; i++) {
      sum += centered[i] * centered[i + lag];
    }
    correlations[lag] = sum / n;

    if (correlations[lag] > maxCorr) {
      maxCorr = correlations[lag];
      bestLag = lag;
    }
  }

  // Comb filter refinement
  const candidates = [
    bestLag,
    Math.round(bestLag / 2),
    bestLag * 2,
    Math.round((bestLag * 2) / 3),
    Math.round((bestLag * 3) / 2),
  ];

  let refinedLag = bestLag;
  let refinedScore = -Infinity;

  for (const c of candidates) {
    if (c < minLag || c > maxLag) continue;
    let combScore = 0;
    let combCount = 0;
    for (let mult = 1; mult <= 4; mult++) {
      const idx = c * mult;
      if (idx < correlations.length) {
        combScore += correlations[idx];
        combCount++;
      }
    }
    if (combCount > 0) combScore /= combCount;
    if (combScore > refinedScore) {
      refinedScore = combScore;
      refinedLag = c;
    }
  }

  const bpm = Math.round(((hopsPerSecond * 60) / refinedLag) * 10) / 10;
  const confidence = zeroCorr > 0 ? Math.min(1, Math.max(0, maxCorr / zeroCorr)) : 0;

  return { bpm, confidence };
}

function generateBeatGrid(bpm: number, durationSec: number): number[] {
  const interval = 60 / bpm;
  const beats: number[] = [];
  for (let t = 0; t < durationSec; t += interval) {
    beats.push(t);
  }
  return beats;
}

export function detectBPM(
  data: Float32Array,
  sampleRate: number,
  duration: number,
): BPMResult | null {
  if (duration < 5) return null;

  // Downsample to analysis rate
  const downsampled = downsample(data, sampleRate, BPM_ANALYSIS_RATE);

  // Extract 30s window from middle
  const { samples, offsetSec } = extractWindow(
    downsampled,
    BPM_ANALYSIS_RATE,
    BPM_ANALYSIS_DURATION,
  );

  // Onset envelope (efficient time-domain approach)
  const hopSize = 256;
  const frameSize = 1024;
  const hopsPerSecond = BPM_ANALYSIS_RATE / hopSize;
  const envelope = computeOnsetEnvelope(samples, hopSize, frameSize);

  if (envelope.length === 0) return null;

  const { bpm, confidence } = detectBPMFromEnvelope(envelope, hopsPerSecond);
  const windowDuration = samples.length / BPM_ANALYSIS_RATE;
  const beatGrid = generateBeatGrid(bpm, windowDuration);

  return { bpm, confidence, beatGrid, analysisOffset: offsetSec };
}
