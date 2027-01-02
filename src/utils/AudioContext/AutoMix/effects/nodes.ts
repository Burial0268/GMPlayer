/** An effect laid over a mix, part of the audio graph until it is removed. */
export interface Effect {
  /** Scheduled curves cannot be held: what is heard is muted, and comes back at a level of its own. */
  pause(now: number): void;
  resume(now: number): void;
  /** `keepsOutgoing`: the mix was called off, and the outgoing song plays on. */
  remove(ctx: AudioContext | null, keepsOutgoing: boolean): void;
}

/** Disconnects a node that may already be gone, or never have been wired this way. */
export const detach = (node: AudioNode, from?: AudioNode): void => {
  try {
    if (from) node.disconnect(from);
    else node.disconnect();
  } catch {
    /* it is gone already */
  }
};

export const holdAt = (param: AudioParam, value: number, now: number): void => {
  param.cancelScheduledValues(now);
  param.setValueAtTime(value, now);
};

export const fromDb = (db: number): number => Math.pow(10, db / 20);

/** The nearest whole number of beats, at least one; the wish itself without a tempo. */
export const onBeats = (seconds: number, bpm: number | undefined): number => {
  if (!bpm) return seconds;
  const beat = 60 / bpm;
  return Math.max(1, Math.round(seconds / beat)) * beat;
};

/** Plays a noise once through a filter that sweeps, at a gain the caller shapes. */
export const sweepNoise = (
  ctx: AudioContext,
  buffer: AudioBuffer,
  sweep: { type: BiquadFilterType; q: number; from: number; to: number },
  start: number,
  duration: number,
): { gain: GainNode; effect: Effect } => {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = sweep.type;
  filter.Q.value = sweep.q;
  filter.frequency.setValueAtTime(sweep.from, start);
  filter.frequency.exponentialRampToValueAtTime(sweep.to, start + duration);
  const gain = ctx.createGain();
  source.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  source.start(start);
  source.stop(start + duration);
  return {
    gain,
    effect: {
      pause: (now) => holdAt(gain.gain, 0, now),
      // Its own ramp is lost; a level half way up it stands in.
      resume: (now) => gain.gain.setValueAtTime(fromDb(-18), now),
      remove() {
        source.stop();
        for (const node of [source, filter, gain]) detach(node);
      },
    },
  };
};
