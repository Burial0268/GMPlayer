/** The crossfade itself, planned as it starts: its length, curves, level, tone and effects. */
import type { TrackAnalysis } from "./analysis/types";
import {
  clamp,
  energyContrast,
  incomingGain,
  overlapHeadroom,
  overlapShape,
  spectralLean,
} from "./balance";
import { planEffects, scoreCompatibility } from "./compatibility";
import { type ArcProfile, planEmotionalArc } from "./EmotionalArc";
import { CONFIDENT, crossfadeLength, MIN_CROSSFADE, type MixOut } from "./mixOut";
import {
  type CrossfadeCurve,
  type CrossfadeParams,
  getOutroTypeCrossfadeProfile,
  type MixSettings,
  type TransitionStrategy,
} from "./types";

export interface MixPair {
  current: TrackAnalysis | null;
  next: TrackAnalysis | null;
  mixOut: MixOut;
  /** Of the outgoing song, in seconds. */
  position: number;
  songDuration: number;
  volume: number;
  /** The gain the outgoing song was brought in with. */
  activeGain: number;
}

export interface MixPlan {
  params: CrossfadeParams;
  effects: TransitionStrategy;
}

const contrastLength = (contrast: number): number => {
  if (contrast > 6) return 1.3;
  if (contrast > 3) return 1.2;
  return contrast < 0.33 ? 1.15 : 1;
};

/** The noise, gate, echo and swell would break a calm passage. */
const calmDown = (effects: TransitionStrategy): TransitionStrategy => ({
  ...effects,
  useNoiseRiser: false,
  useBeatGate: false,
  useEchoThrow: false,
  useReverseSwell: false,
  useEffects: effects.useReverbTail || effects.useFilterSweep,
});

interface Shape {
  curve: CrossfadeCurve;
  inShape: number;
  outShape: number;
}

/** The curve and its shape: the ending's, then the pair's, then the arc's, which knows both passages. */
const planShape = (
  ending: Shape | null,
  { recommendedCurve, shapeOverride }: TransitionStrategy,
  arc: ArcProfile | null,
): Shape => {
  const curve = ending?.curve ?? recommendedCurve ?? "equalPower";
  if (arc) return { curve: arc.curve ?? curve, inShape: arc.inShape, outShape: arc.outShape };
  const own = ending ?? { inShape: 1, outShape: 1 };
  if (!shapeOverride) return { curve, inShape: own.inShape, outShape: own.outShape };
  const blend = (side: "inShape" | "outShape") => {
    const wanted = shapeOverride[side];
    return clamp(ending ? (ending[side] + wanted) / 2 : wanted, 0.7, 1.3);
  };
  return { curve, inShape: blend("inShape"), outShape: blend("outShape") };
};

export const planCrossfade = (pair: MixPair, settings: MixSettings): MixPlan => {
  const { current, next, mixOut, position, songDuration, volume } = pair;
  const { outroType, atSection } = mixOut;
  const wanted = settings.crossfadeDuration;
  const contentEnd = songDuration - (current?.energy.trailingSilence ?? 0);

  // At a section cue the song has not reached its own ending yet, so neither
  // "the outgoing fades by itself" nor the outro-type profile applies.
  const confident = !atSection && (current?.outro?.outroConfidence ?? 0) >= CONFIDENT;
  const profile = outroType && confident ? getOutroTypeCrossfadeProfile(outroType) : null;
  const fadeInOnly =
    profile?.fadeInOnly ?? (!atSection && (outroType === "fadeOut" || outroType === "loopFade"));

  const score = scoreCompatibility(current, next);
  const contrast = energyContrast(current, next);
  let effects = planEffects(score, outroType);

  let duration = mixOut.duration;
  const quietIntro = next?.intro?.quietIntroDuration ?? 0;
  if (quietIntro > duration) duration = Math.min(quietIntro, wanted);
  duration *= effects.durationMultiplier;
  const stretch = contrastLength(contrast);
  if (stretch !== 1) duration = Math.min(duration * stretch, wanted);

  // Shaped by the energy of the passages that will overlap.
  const planned =
    settings.emotionalTransition && current && next
      ? planEmotionalArc(current, next, position, duration)
      : null;
  if (planned) duration *= planned.profile.durationScale;
  const arc = planned && planned.arc !== "neutral" ? planned.profile : null;

  duration = Math.max(MIN_CROSSFADE, Math.min(duration, crossfadeLength(contentEnd, wanted)));
  // What is left of the song: getting here took a moment.
  const remaining = Math.max(0, contentEnd - position);
  if (duration > remaining) duration = Math.max(0.5, remaining);

  const headroom = overlapHeadroom(contrast, score.loudness, fadeInOnly);
  // The sweep smooths the tone itself, far more aggressively.
  const lean = !fadeInOnly && !effects.useFilterSweep && spectralLean(current, next);
  const shape = planShape(
    profile && {
      curve: profile.curve,
      inShape: profile.inShape ?? 1,
      outShape: profile.outShape ?? 1,
    },
    effects,
    arc,
  );
  if (arc?.calm) effects = calmDown(effects);

  // From what overlaps (vocals, energy); scales whatever was chosen above.
  const scales = overlapShape(current, next, position, duration, contentEnd);
  const [inShape, outShape] = [shape.inShape, shape.outShape].map((own, side) =>
    scales[side] === 1 ? own : clamp(own * scales[side], 0.7, 1.3),
  );

  return {
    params: {
      duration,
      curve: shape.curve,
      incomingGain: volume,
      outgoingGain: volume,
      fadeInOnly,
      outroType: outroType ?? undefined,
      inShape,
      outShape,
      incomingGainAdjustment: settings.volumeNorm
        ? incomingGain(current, next, contrast, pair.activeGain)
        : 1,
      overlapHeadroomDb: Math.min(headroom, planned?.profile.overlapHeadroomDb ?? 0),
      spectralCrossfade: lean,
    },
    effects,
  };
};
