import type { AudioThreadEvent } from "@gmplayer/audio-protocol";
import { isTauri } from "../../../tauri/core/runtime";
import { LowFreqVolumeAnalyzer } from "../../analysis/LowFreqVolumeAnalyzer";

const IS_DEV = import.meta.env?.DEV ?? false;
const LOG_INTERVAL_MS = 1000;
const SILENCE_WARN_MS = 5000;

/** The latest analysis frame of the backend, in the forms the visuals ask for. */
export class SpectrumFeed {
  /** Raw magnitudes. */
  fft: number[] = [];
  /** What the backend was last told to send; null before the first word. */
  analysisWanted: boolean | null = null;
  fftWanted: boolean | null = null;

  private bytes: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  /** The lowest raw bins: AMLL's low-pass runs on them once per frame shown. */
  private lowBins: number[] | null = null;
  private readonly lowFreq = new LowFreqVolumeAnalyzer();
  /** From a backend that sends the volume computed. */
  private lowVolume = 0;

  private received = false;
  private loggedAt = 0;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;

  /** Whether the event was one of the analysis. */
  handle(event: AudioThreadEvent): boolean {
    switch (event.type) {
      case "analysisFrame":
        if (event.data.fft) this.accept(event.data.fft);
        if (event.data.bins) this.lowBins = event.data.bins;
        return true;
      case "fftData":
        this.accept(event.data.data);
        return true;
      case "lowFreqBins":
        this.lowBins = event.data.bins;
        return true;
      case "lowFrequencyVolume":
        this.lowVolume = event.data.volume;
        return true;
      default:
        return false;
    }
  }

  private accept(fft: number[]): void {
    this.fft = fft;
    this.received = true;
    clearTimeout(this.silenceTimer);
    if (!IS_DEV) return;
    const now = Date.now();
    if (now - this.loggedAt <= LOG_INTERVAL_MS) return;
    this.loggedAt = now;
    console.debug(`[FFT recv] len=${fft.length} first=${fft[0]?.toFixed(4) ?? "?"}`);
  }

  /** The magnitudes as bytes, the loudest at 255. */
  toBytes(): Uint8Array<ArrayBuffer> {
    const { fft } = this;
    if (this.bytes.length !== fft.length) this.bytes = new Uint8Array(fft.length);
    let max = 0;
    for (const v of fft) if (v > max) max = v;
    if (max <= 0) return this.bytes.fill(0);
    for (let i = 0; i < fft.length; i++) {
      this.bytes[i] = Math.min(255, Math.round((fft[i] / max) * 255));
    }
    return this.bytes;
  }

  /** Once per frame shown, the pace AMLL's smoothing is defined on. */
  readLowVolume(): number {
    return this.lowBins ? this.lowFreq.analyze(this.lowBins) : this.lowVolume;
  }

  clearFFT(): void {
    this.fft = [];
    this.bytes = new Uint8Array(0);
    clearTimeout(this.silenceTimer);
  }

  /** Not for a seek or a track change: AMLL keeps its smoothing through those. */
  clearLow(): void {
    this.lowVolume = 0;
    this.lowBins = null;
    this.lowFreq.reset();
  }

  /** In development, says so when a playing backend sends no spectrum. */
  warnIfSilent(isPlaying: () => boolean): void {
    if (!IS_DEV || !isTauri() || this.analysisWanted === false || this.fftWanted === false) return;
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      if (this.received || !isPlaying()) return;
      console.warn(
        `[NativeRustSound] No fftData event received within ${SILENCE_WARN_MS}ms of load. ` +
          `Check Rust logs for "FFT broadcast: ... empty ticks" or the event Channel state.`,
      );
    }, SILENCE_WARN_MS);
  }
}
