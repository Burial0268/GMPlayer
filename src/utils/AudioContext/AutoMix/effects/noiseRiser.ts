import { type Effect, fromDb, onBeats, sweepNoise } from "./nodes";

/** White noise that rises into the incoming song, quietly. */
export const noiseRiser = (
  ctx: AudioContext,
  wanted: number,
  start: number,
  bpm: number | undefined,
): Effect => {
  const duration = Math.max(1, Math.min(2, onBeats(wanted, bpm)));
  const length = Math.ceil(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;

  const sweep = { type: "bandpass", q: 2, from: 200, to: 2000 } as const;
  const { gain, effect } = sweepNoise(ctx, buffer, sweep, start, duration);
  gain.gain.setValueAtTime(fromDb(-24), start);
  gain.gain.exponentialRampToValueAtTime(fromDb(-12), start + duration * 0.9);
  gain.gain.linearRampToValueAtTime(0, start + duration);
  return effect;
};
