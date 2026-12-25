import type { AudioThreadMessage } from "@gmplayer/audio-protocol";
import type { AnalysisRequest, WasmEffect, WasmReply } from "../workers/protocol";
import { ElementTap } from "./ElementTap";
import { WorkerCalls } from "./WorkerCalls";

// Keep the PCM windows overlapping, matching native analysis.rs's FFT_HOP.
const FRAME_INTERVAL_MS = 16;

type AnalysisCalls = WorkerCalls<AnalysisRequest>;

const isRunning = (audio: HTMLAudioElement | null): audio is HTMLAudioElement =>
  !!audio && !audio.paused && !audio.ended;

/**
 * The spectrum of what an `<audio>` element plays, worked out by a worker of the track's own. It is
 * sent the element's sound where that can be read. Elsewhere it downloads and decodes the file
 * again, and is asked for a frame at the element's position.
 */
export class AnalysisFeed {
  private calls: AnalysisCalls | null = null;
  /** The worker knows the track. */
  private ready = false;
  private readonly tap = new ElementTap();
  private tapped = false;
  private sampleRate = 44100;
  private lastPosition = -1;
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

  /** With the element's `duration` the sound is read off it, without one the file is fetched. */
  async load(
    track: Extract<WasmEffect, { type: "loadTrack" }>,
    duration: number | undefined,
  ): Promise<void> {
    this.reset();
    this.tapped = duration !== undefined;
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
        duration,
      });
      if (!this.fft) await calls.call({ type: "setFFT", enabled: false });
      if (this.calls !== calls) return;
      this.ready = !reply.error;
      for (const { data: event } of reply.events ?? []) {
        if (event.type === "loadAudio") this.sampleRate = event.data.quality.sampleRate;
      }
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
    const audio = this.getAudio();
    if (!audio || !this.enabled || !this.ready || this.timer !== null) return;
    if (this.tapped) this.tap.start(audio, this.sampleRate);
    this.lastFrameAt = performance.now();
    this.timer = setInterval(() => this.nextFrame(), FRAME_INTERVAL_MS);
    this.nextFrame();
  }

  stop(): void {
    this.epoch++;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.lastFrameAt = 0;
    this.tap.stop();
  }

  /** Lets go of the track, its worker with it. */
  reset(): void {
    this.stop();
    this.ready = false;
    this.frameInFlight = false;
    this.tap.release();
    this.calls?.shutdown();
    this.calls = null;
  }

  private nextFrame(): void {
    const { calls, epoch } = this;
    const audio = this.getAudio();
    if (!calls || !isRunning(audio) || this.frameInFlight) return;
    const position = audio.currentTime;
    // Waiting for data the element gives out silence: the last frame stays, as without a tap.
    if (this.tapped && position === this.lastPosition) return;
    this.lastPosition = position;
    const now = performance.now();
    const deltaMs = this.lastFrameAt > 0 ? now - this.lastFrameAt : FRAME_INTERVAL_MS;
    this.lastFrameAt = now;
    this.frameInFlight = true;
    void calls
      .call({
        type: "process",
        position,
        deltaMs,
        sound: this.tapped ? { samples: this.tap.read(), sampleRate: this.sampleRate } : undefined,
      })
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
