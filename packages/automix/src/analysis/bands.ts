import {
  createIIRState,
  designBiquadBandpass,
  designKWeightShelf,
  iirProcessSample,
} from "./filters";
import type { BandEnergy } from "./types";

export const WINDOW_MS = 250;
/** Fewer windows than this say nothing about a passage. */
const MIN_WINDOWS = 4;
/** What the filters need to settle, where there is audio before the passage. */
const WARMUP_SAMPLES = 200;

/**
 * RMS per band for each 250 ms window of the `seconds` from `startSample` on, and its K-weighted
 * loudness where asked, in one pass over the samples. Null for a passage too short to judge.
 */
export function measureBands(
  data: Float32Array,
  sampleRate: number,
  startSample: number,
  seconds: number,
  withLoudness = false,
): { bands: BandEnergy; loudness: number[] } | null {
  const windowSamples = Math.floor((sampleRate * WINDOW_MS) / 1000);
  const totalWindows = Math.floor((seconds * 1000) / WINDOW_MS);
  if (totalWindows < MIN_WINDOWS || windowSamples < 1) return null;

  const lowState = createIIRState(designBiquadBandpass(20, 300, sampleRate));
  const midState = createIIRState(designBiquadBandpass(300, 4000, sampleRate));
  const highState = createIIRState(
    designBiquadBandpass(4000, Math.min(16000, sampleRate / 2 - 100), sampleRate),
  );
  const kState = withLoudness ? createIIRState(designKWeightShelf(sampleRate)) : null;

  for (let i = Math.max(0, startSample - WARMUP_SAMPLES); i < startSample; i++) {
    const s = data[i];
    iirProcessSample(lowState, s);
    iirProcessSample(midState, s);
    iirProcessSample(highState, s);
    if (kState) iirProcessSample(kState, s);
  }

  const bands: BandEnergy = { low: [], mid: [], high: [] };
  const loudness: number[] = [];
  const available = Math.floor((data.length - startSample) / windowSamples);
  const windows = Math.min(totalWindows, available);

  for (let w = 0, i = startSample; w < windows; w++) {
    let low = 0;
    let mid = 0;
    let high = 0;
    let weighted = 0;
    for (const end = i + windowSamples; i < end; i++) {
      const s = data[i];
      const l = iirProcessSample(lowState, s);
      const m = iirProcessSample(midState, s);
      const h = iirProcessSample(highState, s);
      low += l * l;
      mid += m * m;
      high += h * h;
      if (kState) {
        const k = iirProcessSample(kState, s);
        weighted += k * k;
      }
    }
    bands.low.push(Math.sqrt(low / windowSamples));
    bands.mid.push(Math.sqrt(mid / windowSamples));
    bands.high.push(Math.sqrt(high / windowSamples));
    if (kState) {
      const meanSquare = weighted / windowSamples;
      loudness.push(meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -70);
    }
  }
  return windows < MIN_WINDOWS ? null : { bands, loudness };
}
