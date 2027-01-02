interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Design 2nd-order Butterworth bandpass biquad filter.
 * Uses bilinear transform: w0 = 2π × center / sampleRate, Q = center / bandwidth.
 */
export function designBiquadBandpass(
  fLow: number,
  fHigh: number,
  sampleRate: number,
): BiquadCoeffs {
  const center = Math.sqrt(fLow * fHigh);
  const bandwidth = fHigh - fLow;
  const w0 = (2 * Math.PI * center) / sampleRate;
  const Q = center / bandwidth;
  const alpha = Math.sin(w0) / (2 * Q);

  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * Math.cos(w0)) / a0,
    a2: (1 - alpha) / a0,
  };
}

/**
 * Design approximate K-weighting high-shelf biquad at ~2kHz.
 * Boosts high frequencies by ~4dB for perceptual loudness approximation.
 */
export function designKWeightShelf(sampleRate: number): BiquadCoeffs {
  const f0 = 2000;
  const gainDB = 4;
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const A = Math.pow(10, gainDB / 40);
  const alpha = Math.sin(w0) / (2 * 0.707); // Q = 0.707 (Butterworth)

  const a0 = A + 1 - (A - 1) * Math.cos(w0) + 2 * Math.sqrt(A) * alpha;
  return {
    b0: (A * (A + 1 + (A - 1) * Math.cos(w0) + 2 * Math.sqrt(A) * alpha)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * Math.cos(w0))) / a0,
    b2: (A * (A + 1 + (A - 1) * Math.cos(w0) - 2 * Math.sqrt(A) * alpha)) / a0,
    a1: (2 * (A - 1 - (A + 1) * Math.cos(w0))) / a0,
    a2: (A + 1 - (A - 1) * Math.cos(w0) - 2 * Math.sqrt(A) * alpha) / a0,
  };
}

/** IIR filter state for Direct Form II transposed */
export interface IIRState {
  coeffs: BiquadCoeffs;
  z1: number;
  z2: number;
}

export function createIIRState(coeffs: BiquadCoeffs): IIRState {
  return { coeffs, z1: 0, z2: 0 };
}

/** Apply one sample through IIR filter (Direct Form II transposed). Returns filtered sample. */
export function iirProcessSample(state: IIRState, x: number): number {
  const { b0, b1, b2, a1, a2 } = state.coeffs;
  const y = b0 * x + state.z1;
  state.z1 = b1 * x - a1 * y + state.z2;
  state.z2 = b2 * x - a2 * y;
  return y;
}
