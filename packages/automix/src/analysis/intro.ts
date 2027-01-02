import { measureBands } from "./bands";
import type { BandEnergy, IntroAnalysis } from "./types";

const INTRO_SECONDS = 20;

/** The first second from which two in a row reach `level`; `scanned` when none do. */
function firstSustained(energyPerSecond: number[], level: number, scanned: number): number {
  for (let i = 0; i < scanned - 1; i++) {
    if (energyPerSecond[i] >= level && energyPerSecond[i + 1] >= level) return i;
  }
  return scanned;
}

/** How long the song stays quiet and when it is fully there, from its energy per second. */
export function analyzeIntro(
  energyPerSecond: number[],
  averageEnergy: number,
  multibandEnergy: () => BandEnergy | null = () => null,
): IntroAnalysis | null {
  const scanned = Math.min(INTRO_SECONDS, energyPerSecond.length);
  if (scanned < 4) return null;

  let sum = 0;
  for (let i = 0; i < scanned; i++) sum += energyPerSecond[i];

  return {
    quietIntroDuration: firstSustained(energyPerSecond, averageEnergy * 0.5, scanned),
    energyBuildDuration: firstSustained(energyPerSecond, averageEnergy * 0.8, scanned),
    introEnergyRatio: averageEnergy > 0.001 ? sum / scanned / averageEnergy : 1,
    multibandEnergy: multibandEnergy(),
  };
}

/** The bands of the first 20 s, as the outro has them, to compare the two. */
export function introBands(
  data: Float32Array,
  sampleRate: number,
  duration: number,
): BandEnergy | null {
  if (duration < 5) return null;
  return measureBands(data, sampleRate, 0, Math.min(INTRO_SECONDS, duration))?.bands ?? null;
}
