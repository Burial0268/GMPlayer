/**
 * AMLL 0.7.2's interlude dots (`src/lyric-player/base/interlude-dots.ts`, not exported):
 * three dots light in turn while the group breathes, then swell, shrink and fade out
 * in the last second. Derived from the time alone, as if the interlude played from its
 * start; AMLL restarts the performance after a seek into it.
 */
import { cubicBezier } from "motion-v";
import type { LyricInterlude } from "./timeline";

const DOT3_TRAILING_MS = 750;
const EXIT_PHASE1_MS = 750;
const EXIT_PHASE2_MS = 250;
const EXIT_TOTAL_MS = 1000;
const EXIT_FADE_MS = 250;
const ENTER_HOLD_MS = 500;
const ENTER_FADE_MS = 180;
const DOT_ENTER_FADE_MS = 750;
const DOT_ENTER_STAGGER_MS = 80;
const DOT_ENTER_TOTAL_MS = 910;
const BREATHE_BASE_PERIOD_MS = 4000;
const FALLBACK_HOLD_THRESHOLD_MS = 3000;
const BREATHE_MAX_SCALE = 1.25;
const DOT_INACTIVE_OPACITY = 0.2;

const lightingEasing = cubicBezier(0.56, 0.01, 0.45, 1);
const enterFadeEasing = cubicBezier(0.59, 0.02, 0.07, 1);
const exitPhase1Easing = cubicBezier(0.14, 0.06, 0.25, 1);
const exitPhase2Easing = cubicBezier(0.29, 0.03, 1, 0.38);
const exitFadeEasing = cubicBezier(0.43, 0.08, 0.83, 0.31);

export interface InterludeDotsFrame {
  opacity: number;
  scale: number;
  dots: [number, number, number];
}

const HIDDEN: InterludeDotsFrame = { opacity: 0, scale: 1, dots: [0, 0, 0] };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function breathingProgress(t: number) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const s = Math.sin(4 * Math.PI * t);
  const c = Math.cos(4 * Math.PI * t);
  return t - 0.084 * s + 0.008 * (1 - c) + 0.0046 * s * (c - s);
}

export function interludeDotsAt(interlude: LyricInterlude, timeMs: number): InterludeDotsFrame {
  const delayEndMs = interlude.anchorLineIndex === -1 ? 0 : ENTER_HOLD_MS;
  const bodyMs = interlude.endTime - interlude.startTime - delayEndMs - EXIT_TOTAL_MS;
  const elapsedMs = timeMs - interlude.startTime;
  const bodyEndMs = delayEndMs + bodyMs;
  if (
    bodyMs < DOT_ENTER_TOTAL_MS ||
    elapsedMs < delayEndMs ||
    elapsedMs >= bodyEndMs + EXIT_TOTAL_MS
  ) {
    return HIDDEN;
  }

  const internalMs = elapsedMs - delayEndMs;
  const hold = bodyMs < FALLBACK_HOLD_THRESHOLD_MS;
  const segmentMs = Math.round((bodyMs + DOT3_TRAILING_MS) / 3);
  const dot3DurationMs = bodyMs - segmentMs * 2;
  const dot3Target = hold ? 1 : dot3DurationMs / segmentMs;
  const enterOpacity = enterFadeEasing(clamp01(internalMs / ENTER_FADE_MS));
  const dots = (fractions: number[]) =>
    fractions.map((f, i) => {
      const enter = clamp01((internalMs - i * DOT_ENTER_STAGGER_MS) / DOT_ENTER_FADE_MS);
      return (DOT_INACTIVE_OPACITY + 0.7 * clamp01(f)) * enter * enter;
    }) as InterludeDotsFrame["dots"];

  if (elapsedMs >= bodyEndMs) {
    const exitMs = elapsedMs - bodyEndMs;
    const fade = exitFadeEasing(clamp01((exitMs - EXIT_PHASE1_MS) / EXIT_FADE_MS));
    const scale =
      exitMs < EXIT_PHASE1_MS
        ? 1 + exitPhase1Easing(exitMs / EXIT_PHASE1_MS) * 0.25
        : BREATHE_MAX_SCALE -
          exitPhase2Easing(clamp01((exitMs - EXIT_PHASE1_MS) / EXIT_PHASE2_MS)) * 0.85;
    const trailing = clamp01(exitMs / DOT3_TRAILING_MS);
    return {
      opacity: enterOpacity * (1 - fade),
      scale,
      dots: dots([1, 1, dot3Target + (1 - dot3Target) * trailing]),
    };
  }
  if (hold) return { opacity: enterOpacity, scale: 1, dots: dots([1, 1, 1]) };

  const periodMs = bodyMs / Math.max(1, Math.floor(bodyMs / BREATHE_BASE_PERIOD_MS));
  const breath = breathingProgress((internalMs % periodMs) / periodMs);
  const lit = (startMs: number, durationMs: number, target: number) =>
    internalMs <= startMs
      ? 0
      : lightingEasing(clamp01((internalMs - startMs) / durationMs)) * target;
  return {
    opacity: enterOpacity,
    scale: breath <= 0.5 ? 1 + breath * 0.5 : BREATHE_MAX_SCALE - (breath - 0.5) * 0.5,
    dots: dots([
      lit(0, segmentMs, 1),
      lit(segmentMs, segmentMs, 1),
      lit(segmentMs * 2, dot3DurationMs, dot3Target),
    ]),
  };
}
