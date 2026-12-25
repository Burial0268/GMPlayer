import type { EnergyAnalysis } from "./types";

/** Absolute silence threshold: ~-50dB RMS in linear amplitude */
const SILENCE_THRESHOLD = 0.003;

/**
 * Energy per second (normalised to the song's loud passages), and what follows from it: where the
 * silence at the end begins, where the outro and the intro are, and whether the song fades out.
 *
 * `loudest` is what counts as 1: the 95th percentile, or the main thread fallback's plain peak.
 */
export function analyzeEnergy(
  data: Float32Array,
  sampleRate: number,
  duration: number,
  loudest: "p95" | "peak" = "p95",
): EnergyAnalysis {
  const length = data.length;
  const secondCount = Math.ceil(duration);
  const energyPerSecond: number[] = Array.from({ length: secondCount });

  for (let sec = 0; sec < secondCount; sec++) {
    const start = (sec * sampleRate) | 0;
    const end = Math.min(((sec + 1) * sampleRate) | 0, length);
    const count = end - start;
    if (count <= 0) {
      energyPerSecond[sec] = 0;
      continue;
    }

    let sumSq = 0;
    for (let i = start; i < end; i++) {
      sumSq += data[i] * data[i];
    }
    energyPerSecond[sec] = Math.sqrt(sumSq / count);
  }

  // ── Trailing silence detection (absolute threshold) ──
  // Scan from the end backward using 100ms windows for sub-second precision.
  // Uses absolute RMS threshold (~-50dB) to find where actual audio content ends.
  const windowSamples = Math.min(Math.floor(sampleRate * 0.1), length); // 100ms
  let trailingSilence = 0;

  if (windowSamples > 0) {
    for (let pos = length - windowSamples; pos >= 0; pos -= windowSamples) {
      let sumSq = 0;
      const winEnd = Math.min(pos + windowSamples, length);
      for (let i = pos; i < winEnd; i++) {
        sumSq += data[i] * data[i];
      }
      const rms = Math.sqrt(sumSq / (winEnd - pos));
      if (rms > SILENCE_THRESHOLD) {
        trailingSilence = (length - pos - windowSamples) / sampleRate;
        break;
      }
    }
    // If we scanned the entire track and everything is silent
    if (trailingSilence === 0 && energyPerSecond[0] < SILENCE_THRESHOLD) {
      trailingSilence = duration;
    }
    // Round to 0.1s
    trailingSilence = Math.round(trailingSilence * 10) / 10;
  }

  // ── Normalize energy to 0-1 (for outro/intro detection) ──
  // Without the silent seconds at the end, which would skew it, and by the 95th percentile, so
  // that one loud transient does not flatten the whole curve.
  const contentSeconds = Math.max(1, secondCount - Math.floor(trailingSilence));

  const sorted = energyPerSecond.slice(0, contentSeconds).sort((a, b) => a - b);
  const rank = loudest === "peak" ? 1 : 0.95;
  const reference = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * rank))];
  const normFactor = Math.max(0.001, reference);
  for (let i = 0; i < secondCount; i++) {
    energyPerSecond[i] = Math.min(1, energyPerSecond[i] / normFactor);
  }

  // Average energy (content portion only)
  let sum = 0;
  for (let i = 0; i < contentSeconds; i++) sum += energyPerSecond[i];
  const averageEnergy = sum / contentSeconds;

  // ── Outro detection ──
  // Scan from the last content second backward to find where energy drops.
  // outroStartOffset is measured from the content end (not file end).
  const outroThreshold = averageEnergy * 0.3;
  const lastContentSecond = Math.max(0, contentSeconds - 1);
  let outroStartOffset = 8; // default fallback

  for (let i = lastContentSecond; i >= Math.max(0, lastContentSecond - 45); i--) {
    if (energyPerSecond[i] > outroThreshold) {
      outroStartOffset = lastContentSecond - i + 1;
      break;
    }
  }
  // Add trailing silence so the offset is from the file end
  outroStartOffset = outroStartOffset + trailingSilence;
  // Minimum 3s from file end, no upper cap (let AutoMixEngine handle max)
  outroStartOffset = Math.max(3, outroStartOffset);

  // ── Intro detection ──
  const introThreshold = averageEnergy * 0.4;
  let introEndOffset = 2;
  for (let i = 0; i < Math.min(secondCount, 30); i++) {
    if (energyPerSecond[i] > introThreshold) {
      introEndOffset = i;
      break;
    }
  }
  introEndOffset = Math.max(0, Math.min(introEndOffset, 10));

  // ── Fade-out detection ──
  // A fade-out song has gradually decreasing energy in the outro region.
  // Compare energy at the start vs end of the outro content (excluding silence).
  // If the energy ratio drops below 0.3 over >5s, it's a fade-out.
  let isFadeOut = false;
  const outroContentDuration = outroStartOffset - trailingSilence;

  if (outroContentDuration > 5) {
    const fadeStartSec = Math.max(0, lastContentSecond - Math.floor(outroContentDuration));
    const fadeEndSec = Math.max(0, lastContentSecond - 1);
    const startEnergy = energyPerSecond[fadeStartSec] || 0;
    const endEnergy = energyPerSecond[fadeEndSec] || 0;

    if (startEnergy > 0.05 && endEnergy / startEnergy < 0.3) {
      // Verify it's a gradual decrease, not a cliff: check the midpoint
      const midSec = Math.floor((fadeStartSec + fadeEndSec) / 2);
      const midEnergy = energyPerSecond[midSec] || 0;
      // Midpoint energy should be between start and end (gradual slope)
      if (midEnergy < startEnergy * 0.85 && midEnergy > endEnergy * 0.8) {
        isFadeOut = true;
      }
    }
  }

  return {
    energyPerSecond,
    outroStartOffset,
    introEndOffset,
    averageEnergy,
    trailingSilence,
    isFadeOut,
  };
}
