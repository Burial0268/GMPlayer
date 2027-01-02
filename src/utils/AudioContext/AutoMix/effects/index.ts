import type { MixPlan } from "@gmplayer/automix";
import { beatGate } from "./beatGate";
import { echoThrow } from "./echoThrow";
import { filterSweep } from "./filterSweep";
import type { Effect } from "./nodes";
import { noiseRiser } from "./noiseRiser";
import { reverbTail } from "./reverbTail";
import { reverseSwell } from "./reverseSwell";

const between = (min: number, value: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/** Lays the effects a plan asks for over its crossfade, starting now. */
export const startEffects = (
  ctx: AudioContext,
  outgoing: GainNode,
  incoming: GainNode,
  { params, effects }: MixPlan,
  bpm: number | undefined,
): Effect[] => {
  if (!effects.useEffects) return [];
  const now = ctx.currentTime;
  const { duration, outroType, fadeInOnly = false, spectralCrossfade } = params;
  const { advancedIntensity: intensity, filterSweepIntensity: sweep } = effects;
  const running: Effect[] = [];
  if (effects.useFilterSweep) {
    running.push(filterSweep(ctx, outgoing, incoming, sweep, now, duration, fadeInOnly));
  }
  if (effects.useReverbTail) {
    running.push(reverbTail(ctx, outgoing, outroType === "hard" ? 1.5 : 2.5, now, duration));
  }
  if (effects.useEchoThrow) {
    running.push(echoThrow(ctx, outgoing, between(1, duration * 0.55, 4), now, bpm, intensity));
  }
  if (effects.useReverseSwell) {
    running.push(reverseSwell(ctx, between(0.8, duration * 0.35, 2.5), now, bpm, intensity));
  }
  if (effects.useBeatGate && !effects.useFilterSweep && spectralCrossfade === false) {
    const length = between(0.6, duration * 0.35, 2.5);
    running.push(beatGate(ctx, incoming, length, now, bpm, Math.min(0.75, intensity)));
  }
  if (effects.useNoiseRiser) {
    running.push(noiseRiser(ctx, Math.min(1.5 + sweep, duration * 0.25), now, bpm));
  }
  return running;
};
