/**
 * Runs the analysis off the main thread, on mono samples or, where the page has no AudioContext to
 * decode with, on a file's bytes through the Rust decoder's WASM build. Song sections come from the
 * Rust analysis through the same package, so both backends name a song's parts identically.
 */
import { analyzePcm } from "./analyze";
import type { SectionAnalysis, TrackAnalysis } from "./types";

// The project's lib is DOM, so `self` types as Window; this file runs as a dedicated worker.
const scope = self as unknown as Worker;

interface RequestBase {
  id: number;
  analyzeBPM: boolean;
  /** Also find the song's sections. Loads the WASM backend. */
  analyzeSections: boolean;
}
interface PcmRequest extends RequestBase {
  type: "analyze";
  monoData: Float32Array;
  sampleRate: number;
  duration: number;
}
interface BytesRequest extends RequestBase {
  type: "decodeAndAnalyze";
  bytes: Uint8Array;
  extension: string;
}
export type AnalysisRequest = PcmRequest | BytesRequest;
export type AnalysisAnswer =
  | ({ type: "result"; id: number } & TrackAnalysis)
  | { type: "error"; id: number; error: string };

interface WasmDecodedAudio {
  samples(): Float32Array;
  takeSamples?(): Float32Array;
  sampleRate(): number;
  duration(): number;
  free?: () => void;
}

interface WasmAudioBackendBinding {
  decodeAudioBytes(bytes: Uint8Array, extension: string): WasmDecodedAudio;
}

interface WasmAudioBackendCtor {
  new (): WasmAudioBackendBinding;
}

interface WasmSongStructureAnalyzer {
  push(samples: Float32Array): void;
  /** Consumes the analyzer. */
  finishJson(duration: number, contentEnd: number, bpm: number, bpmConfidence: number): string;
}

interface WasmAudioBackendModule {
  WasmAudioBackend: WasmAudioBackendCtor;
  SongStructureAnalyzer: new (sampleRate: number) => WasmSongStructureAnalyzer;
}

let wasmModulePromise: Promise<WasmAudioBackendModule> | null = null;
let wasmBackendPromise: Promise<WasmAudioBackendBinding> | null = null;

function getWasmModule(): Promise<WasmAudioBackendModule> {
  if (!wasmModulePromise) {
    wasmModulePromise = import("@player-helper/gmplayer-audio-backend").then(
      (mod) => mod as unknown as WasmAudioBackendModule,
    );
  }
  return wasmModulePromise;
}

async function getWasmBackend(): Promise<WasmAudioBackendBinding> {
  if (!wasmBackendPromise) {
    wasmBackendPromise = getWasmModule().then((mod) => new mod.WasmAudioBackend());
  }
  return wasmBackendPromise;
}

/** Samples per push into WASM: bounds how much of a track sits in linear memory at once. */
const SECTION_CHUNK_SAMPLES = 1 << 16;

async function analyzeSections(
  data: Float32Array,
  sampleRate: number,
  { duration, energy, bpm }: TrackAnalysis,
): Promise<SectionAnalysis | null> {
  const { SongStructureAnalyzer } = await getWasmModule();
  const contentEnd = Math.max(0, duration - energy.trailingSilence);
  const content = data.subarray(0, Math.floor(contentEnd * sampleRate));
  const analyzer = new SongStructureAnalyzer(sampleRate);
  for (let i = 0; i < content.length; i += SECTION_CHUNK_SAMPLES) {
    analyzer.push(content.subarray(i, i + SECTION_CHUNK_SAMPLES));
  }
  return JSON.parse(analyzer.finishJson(duration, contentEnd, bpm?.bpm ?? 0, bpm?.confidence ?? 0));
}

async function analyze(
  request: AnalysisRequest,
  data: Float32Array,
  sampleRate: number,
  duration: number,
): Promise<TrackAnalysis> {
  const analysis = analyzePcm(data, sampleRate, duration, request.analyzeBPM);
  if (request.analyzeSections) {
    try {
      analysis.sections = await analyzeSections(data, sampleRate, analysis);
    } catch (err) {
      // Sections only refine transitions; the rest of the analysis stands.
      console.warn("AutoMix analysis worker: section analysis failed", err);
    }
  }
  return analysis;
}

async function answer(request: AnalysisRequest): Promise<TrackAnalysis> {
  if (request.type === "analyze") {
    return analyze(request, request.monoData, request.sampleRate, request.duration);
  }
  const decoded = (await getWasmBackend()).decodeAudioBytes(request.bytes, request.extension);
  try {
    const samples = decoded.takeSamples?.() ?? decoded.samples();
    return await analyze(request, samples, decoded.sampleRate(), decoded.duration());
  } finally {
    decoded.free?.();
  }
}

scope.onmessage = async ({ data }: MessageEvent<AnalysisRequest>) => {
  const { id } = data;
  const post = (message: AnalysisAnswer) => scope.postMessage(message);
  try {
    post({ type: "result", id, ...(await answer(data)) });
  } catch (err) {
    post({ type: "error", id, error: err instanceof Error ? err.message : String(err) });
  }
};
