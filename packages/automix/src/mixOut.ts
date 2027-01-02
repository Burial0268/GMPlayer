/** Where the outgoing song hands over, and when that has to wait a moment longer. */
import type { OutroAnalysis, OutroType, TrackAnalysis } from "./analysis/types";
import { WINDOW } from "./balance";
import { findNearestBeat } from "./beats";
import { sectionMixOutCue } from "./EmotionalArc";
import type { MixSettings } from "./types";
import { isVocalActive } from "./vocals";

export const MIN_CROSSFADE = 2;
/** The longest lead-in an outro may give the transition state: the energy outro looks back 45 s. */
const MAX_LEAD_IN = 45;
/** From here on an outro's type is trusted. */
export const CONFIDENT = 0.75;

export interface MixOut {
  /** Where the crossfade starts, in the outgoing song's seconds. */
  start: number;
  duration: number;
  /** Where the song's content ends: its length less the silence behind it. */
  contentEnd: number;
  outroType: OutroType | null;
  /** The start is a section boundary, not the song's own ending. */
  atSection: boolean;
}

/** The wanted crossfade, but at most a quarter of the song. */
export const crossfadeLength = (songDuration: number, wanted: number): number =>
  Math.max(MIN_CROSSFADE, Math.min(wanted, songDuration / 4));

/**
 * Where a song's outro begins: the last section the section analysis calls an outro, else the
 * classifier's distinct outro section, else where the energy last drops. Mirrors Rust's
 * `outro_start_of` (automix/prepare.rs); keep the two in step.
 */
export const outroStartOf = (analysis: TrackAnalysis | null | undefined): number | null => {
  if (!analysis) return null;
  const sections = analysis.sections?.sections ?? [];
  for (let i = sections.length - 1; i >= 0; i--) {
    if (sections[i].sectionType === "outro") return Math.max(0, sections[i].start);
  }
  const start =
    analysis.outro?.outroSectionStart ?? analysis.duration - analysis.energy.outroStartOffset;
  return Math.max(0, start);
};

/**
 * Where the player starts to show the transition: the outro, but never after the mix itself nor
 * more than MAX_LEAD_IN before it; without an analysis, one crossfade length ahead. 0 while
 * nothing is scheduled.
 */
export const leadInStart = (
  crossfadeStart: number,
  crossfadeDuration: number,
  outroStart: number | null,
): number => {
  if (crossfadeStart <= 0) return 0;
  const wanted = outroStart ?? crossfadeStart - crossfadeDuration;
  return Math.max(0, crossfadeStart - MAX_LEAD_IN, Math.min(crossfadeStart, wanted));
};

/**
 * The section cue a plan of this song could take. As early as `planMixOut` could put its baseline,
 * so the estimate never rules out a cue the real plan would take.
 */
export const estimateSectionCue = (
  analysis: TrackAnalysis,
  songDuration: number,
  wanted: number,
): number | null => {
  const contentEnd = songDuration - analysis.energy.trailingSilence;
  const baseline = Math.min(
    contentEnd - crossfadeLength(contentEnd, wanted),
    analysis.outro?.suggestedCrossfadeStart ?? Infinity,
  );
  return sectionMixOutCue(analysis.sections, baseline, contentEnd, MIN_CROSSFADE);
};

/** How long each kind of ending wants to be mixed over; the others take the full length. */
const endingLength = (outro: OutroAnalysis, remaining: number): number => {
  switch (outro.outroType) {
    case "hard":
      return 3;
    case "fadeOut":
    case "loopFade":
      return remaining * 0.8;
    case "slowDown":
      return remaining * 0.7;
    case "musicalOutro":
      return remaining * 0.6;
    case "reverbTail":
      return outro.musicalEndOffset;
    case "sustained":
      return outro.musicalEndOffset + 2;
    default:
      return Infinity;
  }
};

type Window = Pick<MixOut, "start" | "duration" | "outroType">;

const atEnding = (
  outro: OutroAnalysis,
  songDuration: number,
  contentEnd: number,
  longest: number,
): Window => {
  const { outroType } = outro;
  const confident = outro.outroConfidence >= CONFIDENT;
  const start = confident ? outro.suggestedCrossfadeStart : contentEnd - longest;
  const wanted = endingLength(outro, songDuration - start);
  const duration = Math.max(MIN_CROSSFADE, Math.min(wanted, longest));
  const late = outroType === "hard" && !confident;
  return { start: late ? contentEnd - duration : start, duration, outroType };
};

/** Without a classified ending, from where the energy drops. */
const atEnergyDrop = (
  { energy }: TrackAnalysis,
  songDuration: number,
  duration: number,
): Window => {
  if (!energy.isFadeOut) {
    return {
      start: Math.max(0, songDuration - energy.outroStartOffset),
      duration,
      outroType: "hard",
    };
  }
  const fade = energy.outroStartOffset - energy.trailingSilence;
  return {
    start: Math.max(0, songDuration - energy.trailingSilence - fade * 0.5),
    duration,
    outroType: "fadeOut",
  };
};

/** Endings that carry no beat to land on. */
const UNTIMED: ReadonlySet<OutroType | null> = new Set([
  "fadeOut",
  "reverbTail",
  "sustained",
  "loopFade",
]);

export const planMixOut = (
  analysis: TrackAnalysis | null,
  songDuration: number,
  settings: MixSettings,
): MixOut => {
  const contentEnd = songDuration - (analysis?.energy.trailingSilence ?? 0);
  const longest = crossfadeLength(contentEnd, settings.crossfadeDuration);
  const latest = contentEnd - MIN_CROSSFADE;
  let { start, duration, outroType }: Window = {
    start: contentEnd - longest,
    duration: longest,
    outroType: null,
  };
  if (analysis?.outro) {
    ({ start, duration, outroType } = atEnding(analysis.outro, songDuration, contentEnd, longest));
  } else if (analysis) {
    ({ start, duration, outroType } = atEnergyDrop(analysis, songDuration, longest));
  }

  // DJ-style: on the start of a 16-beat phrase, if one is near.
  const phrase = analysis?.phrases?.mixOutPhrase;
  if (phrase && Math.abs(phrase.start - start) <= duration * 0.75 && phrase.start < latest) {
    start = phrase.start;
  }

  // Emotional transitions: hand over where the last chorus ends.
  const cue = settings.emotionalTransition
    ? sectionMixOutCue(analysis?.sections, start, contentEnd, MIN_CROSSFADE)
    : null;
  if (cue !== null) {
    start = cue;
    // The outro type describes the song's final seconds, which a fade this
    // early no longer blends.
    duration = longest;
  }

  if (settings.beatAlign && analysis?.bpm && !UNTIMED.has(outroType)) {
    const { beatGrid, analysisOffset, bpm } = analysis.bpm;
    const beat = findNearestBeat(beatGrid, start, analysisOffset);
    // The grid only spans the 30s BPM window mid-song; a start outside it
    // would otherwise be dragged back into that window. Same bound as native.
    if (Math.abs(beat - start) <= Math.min(0.6, 30 / bpm)) start = beat;
  }

  if (start > latest) start = contentEnd - duration;
  return { start: Math.max(0, start), duration, contentEnd, outroType, atSection: cue !== null };
};

/** Endings whose sound is on its way out already: nothing to wait for. */
const DECLINING: ReadonlySet<OutroType | null> = new Set([
  "fadeOut",
  "silence",
  "reverbTail",
  "loopFade",
]);

/** Someone sings where the mix would start. */
const singsAtStart = ({ outro }: TrackAnalysis, { start, contentEnd }: MixOut): boolean => {
  const bands = outro?.multibandEnergy;
  if (!bands) return false;
  const origin = contentEnd - bands.mid.length * WINDOW;
  return start >= origin && isVocalActive(bands, Math.floor((start - origin) / WINDOW));
};

/** The song is still at full strength at this second, neither quiet nor falling. */
const isAtStrength = ({ energy }: TrackAnalysis, second: number): boolean => {
  const { energyPerSecond, averageEnergy } = energy;
  if (second < 3 || second >= energyPerSecond.length) return false;
  const before = energyPerSecond[second - 3];
  const last = energyPerSecond[second - 1];
  const now = energyPerSecond[second];
  if (now < averageEnergy * 0.5) return false;
  if (before > 0.05 && now / before < 0.75) return false;
  return !(before > last && last > now && now / before < 0.85);
};

/** Whether a mix that is due waits for a voice or a loud passage to pass, for a few seconds. */
export const shouldDeferStart = (
  time: number,
  mixOut: MixOut,
  analysis: TrackAnalysis | null,
  settings: MixSettings,
): boolean => {
  if (!analysis || DECLINING.has(mixOut.outroType)) return false;
  const budget = Math.min(
    Math.min(mixOut.duration * 0.5, 5),
    Math.max(0, mixOut.contentEnd - mixOut.start - MIN_CROSSFADE),
  );
  if (time >= mixOut.start + budget) return false;
  return (
    (settings.vocalGuard && singsAtStart(analysis, mixOut)) ||
    isAtStrength(analysis, Math.floor(time))
  );
};
