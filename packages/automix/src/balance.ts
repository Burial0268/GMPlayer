/** How the two songs of a mix sit against each other: energy, tone and level. */
import type { BandEnergy, TrackAnalysis } from "./analysis/types";
import { pairShapeScale } from "./curves";
import type { SpectralCrossfadeData } from "./types";
import { isVocalActive } from "./vocals";

export const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/** Seconds per window of the band energies. */
export const WINDOW = 0.25;
/** The windows of A's end and B's start that are compared. */
const COMPARED = 8;
const SILENT = 0.0001;

const mean = (from: number, to: number, value: (i: number) => number): number => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += value(i);
  return to > from ? sum / (to - from) : 0;
};

type BandMeans = (value: (bands: BandEnergy, i: number) => number) => [number, number];

/** Means over A's last windows and B's first, or null without enough of either. */
const meetingWindows = (
  outro: BandEnergy | null | undefined,
  intro: BandEnergy | null | undefined,
): BandMeans | null => {
  if (!outro || !intro) return null;
  const end = outro.low.length;
  const outWindows = Math.min(COMPARED, end);
  const inWindows = Math.min(COMPARED, intro.low.length);
  if (outWindows < 2 || inWindows < 2) return null;
  return (value) => [
    mean(end - outWindows, end, (i) => value(outro, i)),
    mean(0, inWindows, (i) => value(intro, i)),
  ];
};

/** Energy of A's end and B's start; null when unknown, or when either is silent. */
export const meetingEnergy = (
  outro: BandEnergy | null | undefined,
  intro: BandEnergy | null | undefined,
): { outgoing: number; incoming: number } | null => {
  const means = meetingWindows(outro, intro);
  if (!means) return null;
  const [outgoing, incoming] = means((bands, i) => bands.low[i] + bands.mid[i] + bands.high[i]);
  return outgoing < SILENT || incoming < SILENT ? null : { outgoing, incoming };
};

/** How much louder B starts than A ends; 1 when that is unknown. */
export const energyContrast = (
  current: TrackAnalysis | null,
  next: TrackAnalysis | null,
): number => {
  if (!current || !next) return 1;
  const outro = current.outro?.multibandEnergy;
  const intro = next.intro?.multibandEnergy;
  if (outro && intro) {
    const energy = meetingEnergy(outro, intro);
    return energy ? energy.incoming / energy.outgoing : 1;
  }
  const ending = current.energy.energyPerSecond;
  const opening = next.energy.energyPerSecond;
  const outgoing = mean(Math.max(0, ending.length - 5), ending.length, (i) => ending[i]);
  const incoming = mean(0, Math.min(5, opening.length), (i) => opening[i]);
  return outgoing < 0.001 || incoming < 0.001 ? 1 : incoming / outgoing;
};

const bandDifferenceDb = (outgoing: number, incoming: number): number => {
  if (outgoing < SILENT && incoming < SILENT) return 0;
  if (outgoing < SILENT) return 6;
  if (incoming < SILENT) return -6;
  return 10 * Math.log10(incoming / outgoing);
};

/** The EQ that leans both songs toward each other's tone, or false when they are close enough. */
export const spectralLean = (
  current: TrackAnalysis | null,
  next: TrackAnalysis | null,
): SpectralCrossfadeData | false => {
  const means = meetingWindows(current?.outro?.multibandEnergy, next?.intro?.multibandEnergy);
  if (!means) return false;
  const [low, mid, high] = (["low", "mid", "high"] as const).map((band) =>
    means((bands, i) => bands[band][i]),
  );
  const rawDb = [low, mid, high].map(([outgoing, incoming]) =>
    bandDifferenceDb(outgoing, incoming),
  );
  const bassSwapLow = low[0] > 0.01 && low[1] > 0.01 && Math.abs(clamp(rawDb[0], -6, 6)) >= 2;

  // Remove the bands' common offset before leaning: that part is loudness, which `incomingGain`
  // already matches, and leaning it too moves the level twice. With a bass swap the low band is
  // the swap's (it keeps its own difference as the swap's depth), so the offset comes from the
  // mids and highs only. Mirrors `choose_morph` in `audio-backend/src/player/automix/plan.rs`.
  const leaned = bassSwapLow ? [1, 2] : [0, 1, 2];
  const offset = leaned.reduce((sum, band) => sum + rawDb[band], 0) / leaned.length;
  const [l, m, h] = rawDb.map((db, band) =>
    clamp(bassSwapLow && band === 0 ? db : db - offset, -6, 6),
  );
  if (Math.max(Math.abs(l), Math.abs(m), Math.abs(h)) < 1.5) return false;
  return { outTargetDb: [l, m, h], inInitialDb: [-l, -m, -h], bassSwapLow };
};

/** The gain B plays at, during the mix and after it, so the handoff keeps its level. */
export const incomingGain = (
  current: TrackAnalysis | null,
  next: TrackAnalysis | null,
  contrast: number,
  /** The gain A was brought in with. */
  activeGain: number,
): number => {
  if (!next) return 1;
  const absolute = clamp(next.volume.gainAdjustment ?? 1, 0.55, 1.8);
  let gain = absolute;
  if (current) {
    const heardLufs = current.volume.estimatedLUFS + 20 * Math.log10(Math.max(0.001, activeGain));
    const relative = Math.pow(10, (heardLufs - next.volume.estimatedLUFS) / 20);
    // Relative matching keeps the handoff level stable; absolute targeting
    // gently pulls the playlist toward the configured loudness over time.
    gain = Math.pow(clamp(relative, 0.5, 2), 0.75) * Math.pow(absolute, 0.25);
  }
  if (contrast > 3) gain *= contrast > 6 ? 0.86 : 0.92;
  else if (contrast < 0.33) gain *= 1.08;
  return clamp(gain, 0.55, 1.8);
};

/** How far the middle of the overlap is brought down, in dB. */
export const overlapHeadroom = (
  contrast: number,
  loudnessScore: number,
  fadeInOnly: boolean,
): number => {
  let headroom = fadeInOnly ? -1.2 : -0.8;
  if (contrast > 6 || contrast < 0.2) headroom -= 1.1;
  else if (contrast > 3 || contrast < 0.33) headroom -= 0.6;
  if (loudnessScore < 0.35) headroom -= 0.8;
  else if (loudnessScore < 0.55) headroom -= 0.4;
  return clamp(headroom, -2.8, 0);
};

/** Share of the windows between two times that carry a voice; `origin` is when the first starts. */
const vocalShare = (
  bands: BandEnergy | null | undefined,
  origin: number,
  from: number,
  to: number,
): number | null => {
  if (!bands) return null;
  const first = Math.max(0, Math.floor((from - origin) / WINDOW));
  const last = Math.min(bands.mid.length, Math.ceil((to - origin) / WINDOW));
  if (last <= first) return null;
  return mean(first, last, (i) => (isVocalActive(bands, i) ? 1 : 0));
};

const meanEnergy = (perSecond: number[], from: number, to: number): number | null => {
  const first = Math.max(0, Math.floor(from));
  const last = Math.min(perSecond.length, Math.ceil(to));
  return last <= first ? null : mean(first, last, (i) => perSecond[i]);
};

/** Vocal share and mean energy of A's overlap and B's opening, through `pairShapeScale`. */
export const overlapShape = (
  current: TrackAnalysis | null,
  next: TrackAnalysis | null,
  start: number,
  duration: number,
  contentEnd: number,
): [number, number] => {
  if (!current || !next) return [1, 1];
  const outro = current.outro?.multibandEnergy;
  // The outro's windows end where the content does.
  const outroOrigin = contentEnd - (outro?.mid.length ?? 0) * WINDOW;
  return pairShapeScale(
    vocalShare(outro, outroOrigin, start, start + duration),
    vocalShare(next.intro?.multibandEnergy, 0, 0, duration),
    meanEnergy(current.energy.energyPerSecond, start, start + duration),
    meanEnergy(next.energy.energyPerSecond, 0, duration),
  );
};
