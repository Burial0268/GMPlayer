import type { CommandEnvelope, EventEnvelope } from "@gmplayer/audio-protocol";

/** What the backend asks of the `<audio>` element, which only the page can reach. */
export type WasmEffect =
  | {
      type: "loadTrack";
      src: string;
      initialPosition: number;
      musicId: string;
      currentPlayIndex: number;
    }
  | { type: "play" }
  | { type: "pause" }
  | { type: "seek"; position: number }
  | { type: "setVolume"; volume: number }
  | { type: "setOutputDevice"; name: string }
  | { type: "close" };

export interface WasmReply {
  events?: EventEnvelope[];
  effects?: WasmEffect[];
  error?: string;
  /** The answer to `process`: two low bins, then the spectrum if one was due. Empty: no news. */
  frame?: Float32Array;
}

/** `sendMessage` is the page's command; the `apply*` ones report what the element did. */
export type BackendRequest =
  | { type: "init" }
  | { type: "sendMessage"; envelope: CommandEnvelope }
  | {
      type: "applyLoadedTrack";
      duration: number;
      sampleRate: number;
      channels: number;
      bitrate: number;
    }
  | { type: "applyPlaybackState"; isPlaying: boolean }
  | { type: "applyPlayPosition"; position: number }
  | { type: "applyPlaybackFinished" }
  | { type: "applyVolume"; volume: number }
  | { type: "applyLoadError"; error: string }
  | { type: "applyPlayError"; error: string };

export type AnalysisRequest =
  | {
      type: "load";
      src: string;
      musicId: string;
      currentPlayIndex: number;
      initialPosition: number;
      /** Given for a track whose sound comes with each `process`: only its format is looked up. */
      duration?: number;
    }
  | {
      type: "process";
      position: number;
      deltaMs: number;
      sound?: { samples: Float32Array; sampleRate: number };
    }
  | { type: "seek"; position: number }
  | { type: "setFreqRange"; fromFreq: number; toFreq: number }
  | { type: "setFFT"; enabled: boolean };

export type WorkerAnswer =
  | { id: number; ok: true; reply?: WasmReply }
  | { id: number; ok: false; error: string };
