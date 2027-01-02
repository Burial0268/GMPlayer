import type {
  AudioBackendTransport,
  AudioThreadEvent,
  AudioThreadEventCallback,
  AudioThreadMessage,
  CommandTicket,
  EventMeta,
} from "@gmplayer/audio-protocol";
import { PendingTicket } from "@gmplayer/audio-protocol/ticket";
import type { BackendRequest, WasmEffect, WasmReply } from "../workers/protocol";
import { AnalysisFeed } from "./AnalysisFeed";
import { MediaElement, messageOf } from "./MediaElement";
import { WorkerCalls } from "./WorkerCalls";

// Drive the UI position from the real <audio> clock at a few Hz. The element
// clock is the ground truth and lives on this thread, so we dispatch locally
// instead of round-tripping every heartbeat through the worker. A fast cadence
// keeps NativeRustSound's wall-clock extrapolation from outrunning real
// playback (which is what made the timeline rewind at the start of a track).
const POSITION_INTERVAL_MS = 200;
// The worker only needs its internal position for occasional syncStatus/state
// reads, so refresh it lazily rather than on every dispatch tick.
const WORKER_POSITION_INTERVAL_MS = 1000;

type LoadTrack = Extract<WasmEffect, { type: "loadTrack" }>;

/**
 * The Rust backend as WebAssembly. It holds the player's state in a worker and asks for effects;
 * an `<audio>` element here carries them out, and what the element does is reported back.
 */
class WasmTransport implements AudioBackendTransport {
  private readonly listeners = new Set<AudioThreadEventCallback>();
  private backend: WorkerCalls<BackendRequest> | null = null;
  private connected: Promise<void> | null = null;
  private lastCmd = 0;
  /** Stamped on the events made up on this side (the element's clock, output changes). */
  private lastMeta: EventMeta = { seq: 0, epoch: 0, ack: 0, at: 0 };
  private positionTimer: ReturnType<typeof setInterval> | null = null;
  private workerPositionAt = 0;
  private track: LoadTrack | null = null;

  private readonly media = new MediaElement({
    metadata: (duration) => {
      const { track } = this;
      if (!track) return;
      if (track.initialPosition > 0) this.seek(track.initialPosition);
      this.report({
        type: "applyLoadedTrack",
        duration,
        sampleRate: 44100,
        channels: 2,
        bitrate: 0,
      });
      void this.analysis.load(track, this.media.readable ? duration : undefined);
    },
    play: () => {
      this.report({ type: "applyPlaybackState", isPlaying: true });
      this.startPositions();
      this.analysis.start();
    },
    pause: () => {
      this.analysis.stop();
      this.report({ type: "applyPlaybackState", isPlaying: false });
    },
    ended: () => {
      this.stopPositions();
      this.analysis.stop();
      this.clearLowFrequencies();
      this.report({ type: "applyPlaybackFinished" });
    },
    volume: (volume) => this.report({ type: "applyVolume", volume }),
    loadError: (error) => this.report({ type: "applyLoadError", error }),
    playError: (error) => this.report({ type: "applyPlayError", error }),
    output: (event) => this.dispatch(event),
  });
  private readonly analysis = new AnalysisFeed(
    () => this.media.audio,
    (reply) => this.take(reply),
  );

  connect(): Promise<void> {
    if (this.connected) return this.connected;
    const backend = new WorkerCalls<BackendRequest>(
      new Worker(new URL("../workers/backendWorker.ts", import.meta.url), {
        type: "module",
        name: "gmplayer-audio-backend",
      }),
      "WASM audio backend",
    );
    this.backend = backend;
    this.connected = backend.call({ type: "init" }).then(
      () => {},
      (err) => {
        if (this.backend === backend) this.disconnect();
        throw err;
      },
    );
    return this.connected;
  }

  private disconnect(): void {
    this.backend?.shutdown();
    this.backend = null;
    this.connected = null;
  }

  subscribe(listener: AudioThreadEventCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  send(msg: AudioThreadMessage): CommandTicket {
    this.analysis.follow(msg);
    // The backend lives with the page, so numbering starts at 1.
    const ticket = new PendingTicket();
    const cmd = (ticket.cmd = ++this.lastCmd);
    void this.connect()
      .then(async () => {
        const { backend } = this;
        if (!backend) {
          ticket.dropped = true;
          return;
        }
        const reply = await backend.call({ type: "sendMessage", envelope: { cmd, data: msg } });
        if (this.backend === backend) this.take(reply);
      })
      .catch((err) => {
        ticket.dropped = true;
        console.warn("[audioIpc] WASM audio backend command failed", err);
      });
    return ticket;
  }

  shutdown(): void {
    this.close();
    this.disconnect();
    this.listeners.clear();
  }

  private close(): void {
    this.analysis.reset();
    this.stopPositions();
    this.media.release();
  }

  /** Tells the backend what the element did, and does what it answers. */
  private report(request: BackendRequest): void {
    const { backend } = this;
    if (!backend) return;
    void backend
      .call(request)
      .then((reply) => {
        if (this.backend === backend) this.take(reply);
      })
      .catch((err) => {
        if (this.backend === backend) {
          console.warn("[audioIpc] WASM audio backend event failed", err);
        }
      });
  }

  private take(reply: WasmReply): void {
    if (reply.error) console.warn("[audioIpc] WASM audio backend:", reply.error);
    for (const envelope of reply.events ?? []) {
      const ack = Math.max(this.lastMeta.ack, envelope.ack);
      this.lastMeta = { seq: 0, epoch: envelope.epoch, ack, at: 0 };
      this.dispatch(envelope.data, envelope);
    }
    for (const effect of reply.effects ?? []) this.apply(effect);
    if (reply.frame?.length) {
      const bins = reply.frame.subarray(0, 2);
      const fft = reply.frame.length > 2 ? reply.frame.subarray(2) : null;
      this.dispatch({ type: "analysisFrame", data: { fft, bins } });
    }
  }

  private dispatch(event: AudioThreadEvent, meta: EventMeta = this.lastMeta): void {
    for (const listener of this.listeners) {
      try {
        listener(event, meta);
      } catch {
        /* listener errors should not break dispatch */
      }
    }
  }

  private apply(effect: WasmEffect): void {
    switch (effect.type) {
      case "loadTrack":
        return this.loadTrack(effect);
      case "play":
        return this.media.play();
      case "pause":
        this.media.pause();
        return this.analysis.stop();
      case "seek":
        return this.seek(effect.position);
      case "setVolume":
        return this.media.setVolume(effect.volume);
      case "setOutputDevice":
        return this.media.setOutputDevice(effect.name);
      case "close":
        return this.close();
    }
  }

  private loadTrack(track: LoadTrack): void {
    this.close();
    this.track = track;
    this.media.load(track.src);
  }

  private seek(position: number): void {
    const { audio } = this.media;
    if (!audio) return;
    const next = Number.isFinite(position) ? Math.max(0, position) : 0;
    try {
      audio.currentTime = next;
    } catch (err) {
      this.report({ type: "applyPlayError", error: messageOf(err) });
      return;
    }
    this.clearLowFrequencies();
    this.analysis.seek(next);
    this.report({ type: "applyPlayPosition", position: next });
  }

  private clearLowFrequencies(): void {
    this.dispatch({ type: "analysisFrame", data: { fft: null, bins: [0, 0] } });
  }

  private startPositions(): void {
    if (this.positionTimer !== null) return;
    this.workerPositionAt = 0;
    this.positionTimer = setInterval(() => this.tellPosition(), POSITION_INTERVAL_MS);
    // Dispatch immediately so the position anchor is re-stamped to the real
    // element clock the instant playback starts. Otherwise the first
    // extrapolated reads inherit the stale load-time anchor, run ahead of real
    // playback, and snap backward when the first heartbeat lands.
    this.tellPosition();
  }

  private stopPositions(): void {
    if (this.positionTimer !== null) clearInterval(this.positionTimer);
    this.positionTimer = null;
  }

  private tellPosition(): void {
    const { audio } = this.media;
    if (!audio || audio.paused || audio.ended) return;
    const position = audio.currentTime;
    this.dispatch({ type: "playPosition", data: { position } });
    // Its answer would echo a position older than the one just dispatched.
    const now = performance.now();
    if (now - this.workerPositionAt < WORKER_POSITION_INTERVAL_MS) return;
    this.workerPositionAt = now;
    void this.backend?.call({ type: "applyPlayPosition", position }).catch(() => {});
  }
}

export function createWasmAudioBackendTransport(): AudioBackendTransport {
  return new WasmTransport();
}
