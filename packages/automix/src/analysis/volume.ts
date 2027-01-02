import type { VolumeAnalysis } from "./types";

const TARGET_LUFS = -14;
const REFERENCE_RMS = 0.707;

export function analyzeVolume(data: Float32Array): VolumeAnalysis {
  const length = data.length;
  let peak = 0;
  let sumSquares = 0;

  for (let i = 0; i < length; i++) {
    const abs = data[i] < 0 ? -data[i] : data[i];
    if (abs > peak) peak = abs;
    sumSquares += data[i] * data[i];
  }

  const rms = Math.sqrt(sumSquares / length);
  const estimatedLUFS = rms > 0 ? 20 * Math.log10(rms / REFERENCE_RMS) - 0.691 : -70;

  const lufsOffset = TARGET_LUFS - estimatedLUFS;
  const rawGain = Math.pow(10, lufsOffset / 20);
  const gainAdjustment = Math.max(0.1, Math.min(3.0, rawGain));

  return { peak, rms, estimatedLUFS, gainAdjustment };
}
