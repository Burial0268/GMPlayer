interface EqPreset {
  label: string;
  value: string;
  gainAt: (frequency: number) => number;
}

/** Gain at a frequency, straight between the points on a log scale. */
const curve = (points: Array<[number, number]>) => (frequency: number) => {
  const x = Math.log2(frequency);
  const mapped = points.map(([freq, gain]) => [Math.log2(freq), gain] as const);
  if (x <= mapped[0][0]) return mapped[0][1];
  for (let i = 1; i < mapped.length; i += 1) {
    const [nextFreq, nextGain] = mapped[i];
    const [prevFreq, prevGain] = mapped[i - 1];
    if (x <= nextFreq) {
      const t = (x - prevFreq) / (nextFreq - prevFreq);
      return prevGain + (nextGain - prevGain) * t;
    }
  }
  return mapped[mapped.length - 1][1];
};

export const EQ_PRESETS: EqPreset[] = [
  { label: "setting.dspPresetFlat", value: "flat", gainAt: () => 0 },
  {
    label: "setting.dspPresetBass",
    value: "bass",
    gainAt: curve([
      [20, 5],
      [63, 4],
      [125, 3],
      [250, 1.5],
      [500, 0],
      [20000, 0],
    ]),
  },
  {
    label: "setting.dspPresetVocal",
    value: "vocal",
    gainAt: curve([
      [20, -2],
      [125, -1],
      [250, 0],
      [500, 2],
      [1000, 3],
      [2500, 2.5],
      [5000, 0],
      [20000, -2],
    ]),
  },
  {
    label: "setting.dspPresetRock",
    value: "rock",
    gainAt: curve([
      [20, 3],
      [80, 2],
      [250, -1],
      [500, -2],
      [1000, 0],
      [4000, 3],
      [8000, 2],
      [20000, 1],
    ]),
  },
  {
    label: "setting.dspPresetElectronic",
    value: "electronic",
    gainAt: curve([
      [20, 4],
      [80, 3],
      [250, 1],
      [500, -1],
      [1000, 0],
      [4000, 3],
      [10000, 4],
      [20000, 3],
    ]),
  },
  {
    label: "setting.dspPresetClassical",
    value: "classical",
    gainAt: curve([
      [20, 0],
      [2000, 0],
      [4000, -1],
      [8000, 0],
      [16000, 2],
      [20000, 2],
    ]),
  },
];

export const formatDb = (value: number) => {
  const fixed = value.toFixed(value % 1 === 0 ? 0 : 1);
  return `${value > 0 ? "+" : ""}${fixed} dB`;
};
