/**
 * What the native output is fed, for the quality sheet: the device and its stream format from
 * the backend's snapshot and every `audioOutputChanged` after it, and the measured latency.
 * Tauri-only; the web build has no output to describe.
 */
import { ref, shallowRef } from "vue";
import { isTauri } from "@/utils/tauri/core/runtime";
import { onBackendEvent } from "@/utils/tauri/audio/backendEvents";
import type { AudioOutputInfo } from "@/utils/tauri/audio/protocol";

export const nativeOutput = shallowRef<AudioOutputInfo | null>(null);
export const nativeOutputLatencyMs = ref<number | null>(null);

let installed = false;

/** Idempotent. Install before the boot `hello` so its snapshot is heard. */
export const installOutputInfoSubscriber = (): void => {
  if (!isTauri() || installed) return;
  installed = true;
  // A replaced player announces itself with an empty snapshot; its first output follows.
  onBackendEvent("hello", (event) => (nativeOutput.value = event.data.snapshot.output ?? null));
  onBackendEvent("audioOutputChanged", (event) => (nativeOutput.value = event.data));
  onBackendEvent("outputLatency", (event) => (nativeOutputLatencyMs.value = event.data.latencyMs));
};
