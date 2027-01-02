import { detach, type Effect, holdAt } from "./nodes";

/**
 * Opens and closes the incoming song on the sixteenths. It takes the place of the gain's direct
 * route out, so it is only for a mix that has put nothing else there.
 */
export const beatGate = (
  ctx: AudioContext,
  incoming: GainNode,
  duration: number,
  start: number,
  bpm: number | undefined,
  intensity: number,
): Effect => {
  const gate = ctx.createGain();
  gate.gain.setValueAtTime(1, start);
  detach(incoming, ctx.destination);
  incoming.connect(gate);
  gate.connect(ctx.destination);

  const step = Math.max(0.06, (bpm ? 60 / bpm : 0.5) / 4);
  const closed = 1 - intensity * 0.45;
  const end = start + duration;
  for (let t = start; t < end; t += step) {
    const closing = Math.min(t + step * 0.58, end);
    gate.gain.setValueAtTime(1, t);
    gate.gain.linearRampToValueAtTime(1, closing);
    gate.gain.setValueAtTime(closed, closing);
    gate.gain.linearRampToValueAtTime(closed, Math.min(t + step, end));
  }
  gate.gain.linearRampToValueAtTime(1, end + 0.08);
  return {
    pause: (now) => holdAt(gate.gain, 1, now),
    resume: (now) => gate.gain.setValueAtTime(1, now),
    remove(ctx) {
      detach(gate);
      if (!ctx) return;
      detach(incoming);
      incoming.connect(ctx.destination);
    },
  };
};
