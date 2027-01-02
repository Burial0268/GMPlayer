import type { AnalysisAnswer, AnalysisRequest } from "./worker";
import type { TrackAnalysis } from "./types";

type Unsent<T> = T extends unknown ? Omit<T, "id"> : never;

interface PendingRequest {
  resolve: (result: TrackAnalysis) => void;
  reject: (err: Error) => void;
}

let worker: Worker | null = null;
let workerFailed = false;
let requestId = 0;
const pendingRequests = new Map<number, PendingRequest>();

function getWorker(): Worker | null {
  if (workerFailed) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  } catch (err) {
    console.warn("TrackAnalyzer: Failed to create Worker, will use main-thread fallback", err);
    workerFailed = true;
    return null;
  }
  worker.onmessage = ({ data }: MessageEvent<AnalysisAnswer>) => {
    const pending = pendingRequests.get(data.id);
    if (!pending) return;
    pendingRequests.delete(data.id);
    if (data.type === "result") pending.resolve(data);
    else pending.reject(new Error(data.error));
  };
  worker.onerror = (err) => {
    console.warn("TrackAnalyzer: Worker error", err);
    // Retire the broken worker so the next request spawns a fresh one — keeping it would make
    // every subsequent analysis burn its full timeout against a dead worker.
    worker?.terminate();
    worker = null;
    for (const { reject } of pendingRequests.values()) reject(new Error("Worker error"));
    pendingRequests.clear();
  };
  return worker;
}

/** Asks the worker, for at most `timeoutMs`. `transfer` is gone from this thread afterwards. */
function ask(
  request: Unsent<AnalysisRequest>,
  transfer: ArrayBufferLike,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<TrackAnalysis> {
  const target = getWorker();
  if (!target) return Promise.reject(new Error("Analysis Worker is unavailable"));
  const id = ++requestId;
  return new Promise<TrackAnalysis>((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingRequests.delete(id);
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    pendingRequests.set(id, {
      resolve: (result) => {
        clearTimeout(timeout);
        resolve(result);
      },
      reject: (err) => {
        clearTimeout(timeout);
        reject(err);
      },
    });
    target.postMessage({ ...request, id }, [transfer as ArrayBuffer]);
  });
}

export function hasAnalysisWorker(): boolean {
  return getWorker() !== null;
}

export function analyzePcmViaWorker(
  monoData: Float32Array,
  sampleRate: number,
  duration: number,
  analyzeBPM: boolean,
  analyzeSections: boolean,
): Promise<TrackAnalysis> {
  return ask(
    { type: "analyze", monoData, sampleRate, duration, analyzeBPM, analyzeSections },
    monoData.buffer,
    30_000,
    "Worker analysis timed out",
  );
}

export function analyzeBytesViaWorker(
  bytes: Uint8Array,
  extension: string,
  analyzeBPM: boolean,
  analyzeSections: boolean,
): Promise<TrackAnalysis> {
  // A view into a larger buffer is copied: transferring it would take the rest along.
  const whole = bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
  return ask(
    { type: "decodeAndAnalyze", bytes: whole, extension, analyzeBPM, analyzeSections },
    whole.buffer,
    60_000,
    "WASM decode+analysis timed out",
  );
}
