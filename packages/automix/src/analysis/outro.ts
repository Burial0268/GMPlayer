import { measureBands } from "./bands";
import { matchOutro } from "./outroDetectors";
import { crossfadeStartFor, musicalEndOf, outroRegion } from "./outroTiming";
import type { BandEnergy, OutroAnalysis } from "./types";

/** How much of the song's end is judged. */
const OUTRO_SECONDS = 60;

/** Half-wave rectified change from window to window, over the three bands. */
function spectralFlux({ low, mid, high }: BandEnergy): number[] {
  const rise = (band: number[], i: number) => {
    const d = band[i] - band[i - 1];
    return d > 0 ? d : 0;
  };
  return low.map((_, i) => (i === 0 ? 0 : rise(low, i) + rise(mid, i) + rise(high, i)));
}

/** How the song ends, and where a crossfade out of it should begin. */
export function analyzeOutro(
  data: Float32Array,
  sampleRate: number,
  duration: number,
  trailingSilence: number,
): OutroAnalysis | null {
  const contentDuration = duration - trailingSilence;
  if (contentDuration < 10) return null; // too short for meaningful analysis

  const seconds = Math.min(OUTRO_SECONDS, contentDuration);
  const contentEnd = Math.floor(contentDuration * sampleRate);
  const start = Math.max(0, contentEnd - Math.floor(seconds * sampleRate));
  const measured = measureBands(data, sampleRate, start, seconds, true);
  if (!measured) return null;

  const { bands, loudness } = measured;
  const flux = spectralFlux(bands);
  const region = outroRegion(bands, flux, duration, trailingSilence, seconds);
  const match = matchOutro(region);
  const musicalEndOffset = match.musicalEndOffset ?? musicalEndOf(match.type, region);

  return {
    outroType: match.type,
    outroConfidence: match.confidence,
    musicalEndOffset,
    suggestedCrossfadeStart: crossfadeStartFor(
      match.type,
      musicalEndOffset,
      region,
      match.confidence,
    ),
    ...match.found,
    multibandEnergy: bands,
    spectralFlux: flux,
    shortTermLoudness: loudness,
  };
}
