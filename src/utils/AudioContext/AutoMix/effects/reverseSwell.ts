import { type Effect, fromDb, onBeats, sweepNoise } from "./nodes";

/** Soft noise that swells like a cymbal played backwards. */
const swell = (ctx: AudioContext, duration: number): AudioBuffer => {
  const length = Math.ceil(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let last = 0;
    for (let i = 0; i < length; i++) {
      last = last * 0.72 + (Math.random() * 2 - 1) * 0.28;
      data[i] = last * Math.pow(i / Math.max(1, length - 1), 2.4);
    }
  }
  return buffer;
};

export const reverseSwell = (
  ctx: AudioContext,
  wanted: number,
  start: number,
  bpm: number | undefined,
  intensity: number,
): Effect => {
  const duration = Math.max(0.6, Math.min(2.5, onBeats(wanted, bpm)));
  const sweep = { type: "highpass", q: 0.8, from: 500, to: 2800 + intensity * 5200 } as const;
  const { gain, effect } = sweepNoise(ctx, swell(ctx, duration), sweep, start, duration);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(fromDb(-20 + intensity * 8), start + duration * 0.92);
  gain.gain.linearRampToValueAtTime(0, start + duration);
  return effect;
};
