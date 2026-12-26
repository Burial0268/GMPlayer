import { detach, type Effect, holdAt } from "./nodes";

const LEVEL = 0.15;

/** Noise that dies away: the impulse response of a room that does not exist. */
const impulse = (ctx: AudioContext, decay: number): AudioBuffer => {
  const length = Math.ceil(ctx.sampleRate * decay);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      // -3: about 95% gone after `decay` seconds.
      data[i] = (Math.random() * 2 - 1) * Math.exp((-3 * (i / ctx.sampleRate)) / decay);
    }
  }
  return buffer;
};

/** A reverb beside the outgoing song, whose own chain stays as it is; it fades with the last 20%. */
export const reverbTail = (
  ctx: AudioContext,
  outgoing: GainNode,
  decay: number,
  start: number,
  duration: number,
): Effect => {
  const convolver = ctx.createConvolver();
  convolver.buffer = impulse(ctx, decay);
  const wet = ctx.createGain();
  wet.gain.setValueAtTime(LEVEL, start);
  outgoing.connect(convolver);
  convolver.connect(wet);
  wet.connect(ctx.destination);
  wet.gain.setValueAtTime(LEVEL, start + duration * 0.8);
  wet.gain.linearRampToValueAtTime(0, start + duration);
  return {
    pause: (now) => holdAt(wet.gain, 0, now),
    resume: (now) => wet.gain.setValueAtTime(LEVEL, now),
    remove() {
      // From the source too, or its gain node keeps the convolver and its buffer alive.
      detach(outgoing, convolver);
      detach(convolver);
      detach(wet);
    },
  };
};
