/**
 * TrackAnalyzer - Offline audio analysis for AutoMix
 *
 * Thin main-thread wrapper that:
 *   1. Decodes audio using the GLOBAL AudioContext (no new contexts)
 *   2. Mixes to mono
 *   3. Transfers PCM data to a Web Worker (zero-copy)
 *   4. Worker performs all heavy computation off the main thread
 *   5. Falls back to yielding main-thread execution if Worker is unavailable
 *
 * Public API unchanged — `analyzeTrack()` and `spectralSimilarity()`.
 */

import { AudioContextManager } from "../AudioContextManager";
import { analyzePcmLightly, type TrackAnalysis } from "@gmplayer/automix";

const IS_DEV = import.meta.env?.DEV ?? false;

declare const __GMPLAYER_TAURI_BUILD__: boolean;

export interface AnalyzeOptions {
  analyzeBPM?: boolean;
  /** Song sections for emotional transitions. Loads the WASM backend in the worker. */
  analyzeSections?: boolean;
}

interface AnalysisFetchResult {
  bytes: Uint8Array;
  responseUrl: string;
}

type WorkerClient = typeof import("@gmplayer/automix/analysis/workerClient");

let workerClientPromise: Promise<WorkerClient | null> | null = null;

function getWorkerClient(): Promise<WorkerClient | null> {
  if (__GMPLAYER_TAURI_BUILD__) return Promise.resolve(null);
  if (!workerClientPromise) {
    workerClientPromise = import("@gmplayer/automix/analysis/workerClient");
  }
  return workerClientPromise;
}

// ─── Audio decoding (main thread, using global AudioContext) ───────

async function decodeBlob(blobUrl: string, ctx: AudioContext): Promise<AudioBuffer> {
  const response = await fetch(blobUrl, { credentials: "omit" });
  const arrayBuffer = await response.arrayBuffer();

  // Use callback form for maximum browser compatibility
  return new Promise<AudioBuffer>((resolve, reject) => {
    ctx.decodeAudioData(arrayBuffer, resolve, reject);
  });
}

/**
 * Decode and immediately mix down to mono inside a narrow scope, so the
 * multi-channel AudioBuffer (~2× the mono PCM for stereo, ~85MB for a 4-min
 * 44.1kHz track) becomes collectable as soon as this helper returns, instead
 * of staying pinned by the caller's async frame for the entire Worker
 * analysis (up to 30s).
 */
async function decodeToMonoPcm(
  sourceUrl: string,
  ctx: AudioContext,
): Promise<{ monoData: Float32Array; sampleRate: number; duration: number }> {
  const buffer = await decodeBlob(sourceUrl, ctx);
  return {
    monoData: mixToMono(buffer),
    sampleRate: buffer.sampleRate,
    duration: buffer.duration,
  };
}

/**
 * Mix AudioBuffer to mono Float32Array.
 */
function mixToMono(buffer: AudioBuffer): Float32Array {
  const length = buffer.length;
  const channels = buffer.numberOfChannels;

  if (channels === 1) {
    // Copy to avoid neutering the AudioBuffer's internal storage
    return new Float32Array(buffer.getChannelData(0));
  }

  const mono = new Float32Array(length);
  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += data[i];
    }
  }

  // Normalize
  const scale = 1 / channels;
  for (let i = 0; i < length; i++) {
    mono[i] *= scale;
  }

  return mono;
}

// ─── Public API ────────────────────────────────────────────────────

/**
 * Perform full track analysis. Decodes on main thread, runs computation in Worker.
 * Falls back to main-thread execution with periodic yields if Worker is unavailable.
 */
export async function analyzeTrack(
  sourceUrl: string,
  options?: AnalyzeOptions,
): Promise<TrackAnalysis> {
  const analyzeBPM = options?.analyzeBPM ?? true;
  const analyzeSections = options?.analyzeSections ?? false;

  if (IS_DEV) {
    console.log("TrackAnalyzer: Starting analysis for", sourceUrl.substring(0, 50));
  }

  const workerClient = await getWorkerClient();
  const ctx = AudioContextManager.getContext();

  if (!ctx) {
    if (!workerClient?.hasAnalysisWorker()) {
      throw new Error("No AudioContext or analysis Worker available for decoding");
    }
    const fetchResult = await fetchAnalysisBytes(sourceUrl);
    const extension = extensionFromSrc(fetchResult.responseUrl) || extensionFromSrc(sourceUrl);
    return workerClient.analyzeBytesViaWorker(
      fetchResult.bytes,
      extension,
      analyzeBPM,
      analyzeSections,
    );
  }

  // Steps 1-2: decode on main thread using the global AudioContext and mix
  // to mono. Done inside a helper so the decoded AudioBuffer is released for
  // GC before the analysis phase below runs (identical samples — only the
  // buffer's lifetime changes).
  const { monoData, sampleRate, duration } = await decodeToMonoPcm(sourceUrl, ctx);

  // Step 3: dispatch to Worker or fall back
  if (workerClient?.hasAnalysisWorker()) {
    return workerClient.analyzePcmViaWorker(
      monoData,
      sampleRate,
      duration,
      analyzeBPM,
      analyzeSections,
    );
  } else {
    if (IS_DEV) {
      console.log("TrackAnalyzer: Using main-thread fallback");
    }
    return analyzePcmLightly(monoData, sampleRate, duration);
  }
}

async function fetchAnalysisBytes(sourceUrl: string): Promise<AnalysisFetchResult> {
  let lastError: unknown = null;
  for (const url of [sourceUrl, analysisProxyUrl(sourceUrl)]) {
    if (!url) continue;
    const attempts = buildAnalysisFetchAttempts(url);
    for (const attempt of attempts) {
      try {
        const response = await fetch(url, attempt.init);
        if (!response.ok) {
          lastError = new Error(
            `HTTP ${response.status} ${response.statusText || ""}`.trim() +
              ` (${attempt.label}, ${url === sourceUrl ? "direct" : "proxy"})`,
          );
          continue;
        }

        const buffer = await response.arrayBuffer();
        if (buffer.byteLength === 0) {
          lastError = new Error(
            `empty response (${attempt.label}, ${url === sourceUrl ? "direct" : "proxy"})`,
          );
          continue;
        }

        return {
          bytes: new Uint8Array(buffer),
          responseUrl: response.headers.get("x-audio-source-url") || response.url || sourceUrl,
        };
      } catch (err) {
        lastError = err;
      }
    }
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`unable to fetch audio for WASM analysis: ${detail}; url=${sourceUrl}`);
}

function buildAnalysisFetchAttempts(url: string): Array<{ label: string; init: RequestInit }> {
  if (isSameOriginUrl(url)) {
    return [
      {
        label: "range+credentials",
        init: { credentials: "include", headers: { Range: "bytes=0-" } },
      },
      {
        label: "range",
        init: { credentials: "same-origin", headers: { Range: "bytes=0-" } },
      },
      { label: "credentials", init: { credentials: "include" } },
      { label: "default", init: { credentials: "same-origin" } },
    ];
  }

  return [
    {
      label: "range",
      init: { credentials: "omit", headers: { Range: "bytes=0-" } },
    },
    { label: "default", init: { credentials: "omit" } },
  ];
}

function isSameOriginUrl(src: string): boolean {
  try {
    return new URL(src, self.location.href).origin === self.location.origin;
  } catch {
    return false;
  }
}

function analysisProxyUrl(src: string): string | null {
  try {
    const url = new URL(src, self.location.href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.origin === self.location.origin) return null;
    return `/api/audio-proxy?url=${encodeURIComponent(url.href)}`;
  } catch {
    return null;
  }
}

function extensionFromSrc(src: string): string {
  const withoutHash = src.split("#", 1)[0] ?? src;
  const withoutQuery = withoutHash.split("?", 1)[0] ?? withoutHash;
  const name = withoutQuery.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}
