import { detach, type Effect, fromDb, holdAt } from "./nodes";

/** An echo on the eighths beside the outgoing song. */
export const echoThrow = (
  ctx: AudioContext,
  outgoing: GainNode,
  duration: number,
  start: number,
  bpm: number | undefined,
  intensity: number,
): Effect => {
  const delay = ctx.createDelay(1);
  delay.delayTime.setValueAtTime(bpm ? Math.max(0.16, Math.min(0.55, 30 / bpm)) : 0.32, start);
  const feedback = ctx.createGain();
  feedback.gain.setValueAtTime(0.22 + intensity * 0.18, start);
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(4200 - intensity * 1800, start);
  filter.Q.value = 0.7;
  const wet = ctx.createGain();
  wet.gain.setValueAtTime(0, start);
  wet.gain.linearRampToValueAtTime(fromDb(-22 + intensity * 8), start + duration * 0.15);
  wet.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  outgoing.connect(delay);
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(filter);
  filter.connect(wet);
  wet.connect(ctx.destination);
  return {
    pause: (now) => holdAt(wet.gain, 0, now),
    resume: (now) => wet.gain.setValueAtTime(fromDb(-24), now),
    remove() {
      detach(outgoing, delay);
      for (const node of [delay, feedback, filter, wet]) detach(node);
    },
  };
};
