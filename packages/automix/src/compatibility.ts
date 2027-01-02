/** How well two songs go together, and which effects help where they do not. */
import { spectralSimilarity } from "./analysis/fingerprint";
import type { BandEnergy, OutroType, TrackAnalysis } from "./analysis/types";
import { meetingEnergy } from "./balance";
import type { CompatibilityScore, TransitionStrategy } from "./types";

/** What an unknown pair scores. */
const NEUTRAL = 0.5;

/** 1 up to `good`, 0 from `poor`, straight in between. */
const falling = (value: number, good: number, poor: number): number => {
  if (value < good) return 1;
  if (value > poor) return 0;
  return 1 - (value - good) / (poor - good);
};

/** Tempos an octave or a fifth apart count as the same. */
const scoreBpm = (a: number | undefined, b: number | undefined): number => {
  if (!a || !b) return NEUTRAL;
  const off = [1, 2, 0.5, 1.5, 2 / 3].map((ratio) => Math.abs(a * ratio - b) / b);
  return falling(Math.min(...off), 0.05, 0.2);
};

const scoreIntensity = (
  outro: BandEnergy | null | undefined,
  intro: BandEnergy | null | undefined,
): number => {
  const energy = meetingEnergy(outro, intro);
  if (!energy) return NEUTRAL;
  return falling(Math.abs(Math.log2(energy.incoming / energy.outgoing)), 0.5, 2);
};

export const scoreCompatibility = (
  current: TrackAnalysis | null,
  next: TrackAnalysis | null,
): CompatibilityScore => {
  if (!current || !next) {
    return {
      overall: NEUTRAL,
      bpm: NEUTRAL,
      intensity: NEUTRAL,
      loudness: NEUTRAL,
      spectral: NEUTRAL,
    };
  }
  const bpm = scoreBpm(current.bpm?.bpm, next.bpm?.bpm);
  const intensity = scoreIntensity(current.outro?.multibandEnergy, next.intro?.multibandEnergy);
  const apart = Math.abs(current.volume.estimatedLUFS - next.volume.estimatedLUFS);
  const loudness = falling(apart, 2, 8);
  const spectral = spectralSimilarity(current.fingerprint, next.fingerprint);
  // Spectral balance and intensity matter most for the quality of a crossfade.
  const overall = bpm * 0.15 + intensity * 0.3 + loudness * 0.2 + spectral * 0.35;
  return { overall, bpm, intensity, loudness, spectral };
};

const isOneOf = (type: OutroType | null, ...types: OutroType[]): boolean =>
  type !== null && types.includes(type);

export const planEffects = (
  score: CompatibilityScore,
  outroType: OutroType | null,
): TransitionStrategy => {
  const { overall, bpm, loudness, spectral } = score;
  // Synthetic sweeps, noise and gates only where the songs would clash without them.
  const useFilterSweep = spectral < 0.35 || overall < 0.3;
  const useNoiseRiser = overall < 0.4;
  const useReverseSwell = isOneOf(outroType, "hard", "noiseEnd") || overall < 0.5;
  const useEchoThrow = isOneOf(outroType, "hard", "sustained", "reverbTail") || loudness < 0.45;
  const useBeatGate = bpm > 0.65 && overall < 0.55 && spectral < 0.7;
  // A sweep wants a reverb under it: with the whole spectrum in it the song recedes.
  const useReverbTail = isOneOf(outroType, "hard", "musicalOutro", "sustained") || useFilterSweep;
  return {
    // Similar songs mix shorter, different ones longer.
    durationMultiplier: 0.85 + (1 - overall) * 0.45,
    useEffects: useReverbTail || useNoiseRiser || useReverseSwell || useEchoThrow || useBeatGate,
    useReverbTail,
    useNoiseRiser,
    useFilterSweep,
    useReverseSwell,
    useEchoThrow,
    useBeatGate,
    filterSweepIntensity: useFilterSweep ? Math.min(1, Math.max(0, 1 - spectral * 2)) : 0,
    advancedIntensity: Math.min(1, Math.max(0, 1 - overall)),
    recommendedCurve: overall < 0.3 ? "sCurve" : null,
    shapeOverride: overall < 0.3 ? { inShape: 1.15, outShape: 0.95 } : null,
  };
};
