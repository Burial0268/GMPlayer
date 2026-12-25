import { detectBPM } from "./bpm";
import { analyzeEnergy } from "./energy";
import { computeFingerprint } from "./fingerprint";
import { analyzeIntro, introBands } from "./intro";
import { analyzeOutro } from "./outro";
import { analyzePhrases, getEnergyCurve } from "./phrases";
import type { TrackAnalysis } from "./types";
import { analyzeVolume } from "./volume";

/** The whole analysis of a track's mono samples but its song sections, which come from Rust. */
export function analyzePcm(
  data: Float32Array,
  sampleRate: number,
  duration: number,
  withBPM: boolean,
): TrackAnalysis {
  const energy = analyzeEnergy(data, sampleRate, duration);
  const bpm = withBPM ? detectBPM(data, sampleRate, duration) : null;
  return {
    volume: analyzeVolume(data),
    energy,
    bpm,
    fingerprint: computeFingerprint(data, sampleRate),
    outro: analyzeOutro(data, sampleRate, duration, energy.trailingSilence),
    intro: analyzeIntro(energy.energyPerSecond, energy.averageEnergy, () =>
      introBands(data, sampleRate, duration),
    ),
    phrases: analyzePhrases(bpm, getEnergyCurve(data, sampleRate), energy.introEndOffset),
    sections: null,
    duration,
  };
}

const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * What the main thread can afford where no worker starts, yielding between the parts: no tempo,
 * bands or phrases.
 */
export async function analyzePcmLightly(
  data: Float32Array,
  sampleRate: number,
  duration: number,
): Promise<TrackAnalysis> {
  const volume = analyzeVolume(data);
  await yieldToMain();
  const energy = analyzeEnergy(data, sampleRate, duration, "peak");
  await yieldToMain();
  return {
    volume,
    energy,
    bpm: null,
    fingerprint: { bands: Array.from({ length: 24 }, () => 0) },
    outro: null,
    intro: analyzeIntro(energy.energyPerSecond, energy.averageEnergy),
    phrases: null,
    duration,
  };
}
