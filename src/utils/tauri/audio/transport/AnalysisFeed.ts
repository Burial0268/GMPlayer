import type { AudioThreadMessage } from "@gmplayer/audio-protocol";
import type { AnalysisRequest, WasmEffect, WasmReply } from "../workers/protocol";
import { WorkerCalls } from "./WorkerCalls";

// Keep the PCM windows overlapping, matching native analysis.rs's FFT_HOP.
const FRAME_INTERVAL_MS = 16;

type AnalysisCalls = WorkerCalls<AnalysisRequest>;

const isRunning = (audio: HTMLAudioElement | null): audio is HTMLAudioElement =>
  !!audio && !audio.paused && !audio.ended;

/**
 * The spectrum of what an `<audio>` element plays. The element does not give out its samples, so
 * a worker of the track's own fetches and decodes the file again, and is asked for a frame at the
 * element's position.
 */
export class AnalysisFeed {
  private calls: AnalysisCalls | null = null;
  /** The worker has the track decoded. */
  private ready = false;
  private enabled = true;
  private fft = true;
  private range: { fromFreq: number; toFreq: number } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private frameInFlight = false;
  private lastFrameAt = 0;
  /** Moves on wherever the window under analysis breaks: a frame asked for before is dropped. */
  private epoch = 0;

  constructor(
    private readonly getAudio: () => HTMLAudioElement | null,
    private readonly take: (reply: WasmReply) => void,
  ) {}

  /** The page's commands that are about the analysis. The backend proper gets them as well. */
  follow(msg: AudioThreadMessage): void {
    switch (msg.type) {
      case "setAnalysis":
        this.enabled = msg.enabled;
        if (!msg.enabled) this.stop();
        else if (isRunning(this.getAudio())) this.start();
        break;
      case "setFFT":
        this.fft = msg.enabled;
        this.tell({ type: "setFFT", enabled: msg.enabled });
        break;
      case "setFFTRange":
        this.range = { fromFreq: msg.fromFreq, toFreq: msg.toFreq };
        this.tell({ type: "setFreqRange", ...this.range });
        break;
    }
  }

  async load(track: Extract<WasmEffect, { type: "loadTrack" }>): Promise<void> {
    this.reset();
    const calls: AnalysisCalls = new WorkerCalls(
      new Worker(new URL("../workers/analysisWorker.ts", import.meta.url), {
        type: "module",
        name: "gmplayer-audio-analysis",
      }),
      "WASM audio analysis",
    );
    this.calls = calls;
    try {
      if (this.range) await calls.call({ type: "setFreqRange", ...this.range });
      const { src, musicId, currentPlayIndex, initialPosition } = track;
      const reply = await calls.call({
        type: "load",
        src,
        musicId,
        currentPlayIndex,
        initialPosition,
      });
      if (!this.fft) await calls.call({ type: "setFFT", enabled: false });
      if (this.calls !== calls) return;
      this.ready = !reply.error;
      this.take(reply);
      if (isRunning(this.getAudio())) this.start();
    } catch (err) {
      if (this.calls === calls) {
        console.warn("[audioIpc] WASM audio analysis load failed", err);
      }
    }
  }

  seek(position: number): void {
    this.epoch++;
    this.lastFrameAt = 0;
    this.tell({ type: "seek", position });
  }

  start(): void {
    if (!this.enabled || !this.ready || this.timer !== null) return;
    this.lastFrameAt = performance.now();
    this.timer = setInterval(() => this.nextFrame(), FRAME_INTERVAL_MS);
    this.nextFrame();
  }

  stop(): void {
    this.epoch++;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.lastFrameAt = 0;
  }

  /** Lets go of the track, its worker with it. */
  reset(): void {
    this.stop();
    this.ready = false;
    this.frameInFlight = false;
    this.calls?.shutdown();
    this.calls = null;
  }

  private nextFrame(): void {
    const { calls, epoch } = this;
    const audio = this.getAudio();
    if (!calls || !isRunning(audio) || this.frameInFlight) return;
    const now = performance.now();
    const deltaMs = this.lastFrameAt > 0 ? now - this.lastFrameAt : FRAME_INTERVAL_MS;
    this.lastFrameAt = now;
    this.frameInFlight = true;
    void calls
      .call({ type: "process", position: audio.currentTime, deltaMs })
      .then((reply) => {
        if (this.epoch === epoch) this.take(reply);
      })
      .catch((err) => {
        if (this.calls === calls) {
          console.warn("[audioIpc] WASM audio analysis frame failed", err);
        }
      })
      .finally(() => {
        if (this.calls === calls) this.frameInFlight = false;
      });
  }

  private tell(request: AnalysisRequest): void {
    const { calls } = this;
    if (!calls) return;
    void calls
      .call(request)
      .then((reply) => {
        if (this.calls === calls) this.take(reply);
      })
      .catch((err) => {
        if (this.calls === calls) {
          console.warn("[audioIpc] WASM audio analysis control failed", err);
        }
      });
  }
}
