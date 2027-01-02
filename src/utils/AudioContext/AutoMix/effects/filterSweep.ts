import { detach, type Effect } from "./nodes";

const filterAfter = (
  ctx: AudioContext,
  gain: GainNode,
  type: BiquadFilterType,
  from: number,
  to: number,
  start: number,
  duration: number,
): BiquadFilterNode => {
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.Q.value = 0.707; // Butterworth: flat passband
  filter.frequency.setValueAtTime(from, start);
  filter.frequency.exponentialRampToValueAtTime(to, start + duration);
  detach(gain, ctx.destination);
  gain.connect(filter);
  filter.connect(ctx.destination);
  return filter;
};

/**
 * DJ-style: a closing lowpass lets the outgoing song recede while an opening highpass lets the
 * incoming one fill in, so the two share the spectrum rather than cover each other.
 */
export const filterSweep = (
  ctx: AudioContext,
  outgoing: GainNode,
  incoming: GainNode,
  /** 0-1: how far the cutoffs travel. */
  intensity: number,
  start: number,
  duration: number,
  fadeInOnly: boolean,
): Effect => {
  // A song that fades out by itself is muffled half as much.
  const cutoff = 2000 - (fadeInOnly ? intensity * 0.5 : intensity) * 1600;
  const lowpass = filterAfter(ctx, outgoing, "lowpass", 20000, cutoff, start, duration);
  const opening = 300 + intensity * 900;
  const highpass = filterAfter(ctx, incoming, "highpass", opening, 20, start, duration);
  return {
    pause(now) {
      lowpass.frequency.cancelScheduledValues(now);
      highpass.frequency.cancelScheduledValues(now);
    },
    resume(now) {
      // About what is left.
      const end = now + duration * 0.5;
      lowpass.frequency.exponentialRampToValueAtTime(cutoff, end);
      highpass.frequency.exponentialRampToValueAtTime(20, end);
    },
    remove(ctx, keepsOutgoing) {
      detach(lowpass);
      detach(outgoing, lowpass);
      if (keepsOutgoing && ctx) outgoing.connect(ctx.destination);
      detach(highpass);
      if (!ctx) return;
      detach(incoming, highpass);
      incoming.connect(ctx.destination);
    },
  };
};
