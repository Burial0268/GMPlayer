import { createIIRState, designBiquadBandpass, iirProcessSample } from "./filters";
import type { SpectralFingerprint } from "./types";

/** Energy in eight perceptual bands, from a few windows across the track. */
export function computeFingerprint(data: Float32Array, sampleRate: number): SpectralFingerprint {
  const length = data.length;
  const windowSize = 2048;
  const windowCount = Math.min(8, Math.floor(length / windowSize));

  // 8 perceptual frequency bands
  const bandEdges: [number, number][] = [
    [20, 150], // sub-bass
    [150, 400], // bass
    [400, 800], // low-mid
    [800, 1500], // mid
    [1500, 3000], // upper-mid
    [3000, 6000], // presence
    [6000, 10000], // brilliance
    [10000, Math.min(16000, sampleRate / 2 - 100)], // air
  ];

  const bandCount = bandEdges.length;
  const bands = Array.from({ length: bandCount }, () => 0);

  if (windowCount === 0) return { bands };

  const step = Math.floor(length / windowCount);

  for (let w = 0; w < windowCount; w++) {
    const offset = w * step;
    const end = Math.min(offset + windowSize, length);
    const wLen = end - offset;
    if (wLen < windowSize / 2) continue;

    // Create fresh IIR filter states for each window (independent measurements)
    for (let b = 0; b < bandCount; b++) {
      const [fLow, fHigh] = bandEdges[b];
      // Skip bands above Nyquist
      if (fLow >= sampleRate / 2) continue;
      const clampedHigh = Math.min(fHigh, sampleRate / 2 - 100);
      if (clampedHigh <= fLow) continue;

      const state = createIIRState(designBiquadBandpass(fLow, clampedHigh, sampleRate));

      // Warm up filter with first 64 samples (avoids transient)
      const warmupEnd = Math.min(offset + 64, end);
      for (let i = offset; i < warmupEnd; i++) {
        iirProcessSample(state, data[i]);
      }

      // Measure RMS energy in this band for this window
      let sumSq = 0;
      for (let i = offset; i < end; i++) {
        const filtered = iirProcessSample(state, data[i]);
        sumSq += filtered * filtered;
      }
      bands[b] += Math.sqrt(sumSq / wLen);
    }
  }

  // Average across windows and normalize to 0-1
  let maxB = 0.0001;
  for (let b = 0; b < bandCount; b++) {
    bands[b] /= windowCount;
    if (bands[b] > maxB) maxB = bands[b];
  }
  for (let b = 0; b < bandCount; b++) {
    bands[b] /= maxB;
  }

  return { bands };
}

/**
 * Compute similarity between two spectral fingerprints (0-1, 1 = identical).
 * Runs on main thread — cheap O(24) operation.
 */
export function spectralSimilarity(fp1: SpectralFingerprint, fp2: SpectralFingerprint): number {
  const a = fp1.bands;
  const b = fp2.bands;
  if (a.length !== b.length) return 0;

  let dot = 0,
    n1 = 0,
    n2 = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    n1 += a[i] * a[i];
    n2 += b[i] * b[i];
  }

  const denom = Math.sqrt(n1) * Math.sqrt(n2);
  return denom === 0 ? 0 : dot / denom;
}
