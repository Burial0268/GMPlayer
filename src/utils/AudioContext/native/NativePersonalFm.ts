import { isTauri } from "@/utils/tauri/core/runtime";
import { getAudioBackendTransport } from "@/utils/tauri/audio/transport";
import { setNativePersonalFmActive } from "@/utils/AudioContext/sound/backend/signals";
import { syncNativeResolverConfig } from "./NativeResolverConfigSync";

let accepting = true;
let stoppedSessionId: number | null = null;

/** Whether the page still wants radio; a session that arrives after it left is stopped. */
export const acceptsNativeFm = (): boolean => accepting;

/** The command pipe is shared with normal playback, preserving stop → load order. */
export const startNativePersonalFm = (seed: Record<string, any> | null): void => {
  if (!isTauri()) return;
  accepting = true;
  stoppedSessionId = null;
  setNativePersonalFmActive(true);
  syncNativeResolverConfig({ force: true });
  getAudioBackendTransport().send({ type: "startPersonalFm", seed });
};

export const stopNativePersonalFm = (sessionId: number | null): void => {
  if (!isTauri()) return;
  accepting = false;
  setNativePersonalFmActive(false);
  if (sessionId === null) {
    // The start reply may not have arrived yet; stop before the next ordinary load.
    getAudioBackendTransport().send({ type: "stopPersonalFm" });
  } else if (stoppedSessionId !== sessionId) {
    stoppedSessionId = sessionId;
    getAudioBackendTransport().send({ type: "stopPersonalFm", sessionId });
  }
};

export const sendNativeFmPlaying = (playing: boolean): void => {
  getAudioBackendTransport().send({ type: playing ? "resumeAudio" : "pauseAudio" });
};

export const nextNativePersonalFm = (): void => {
  getAudioBackendTransport().send({ type: "nextSong" });
};

export const trashNativePersonalFm = (sessionId: number, id: string): void => {
  getAudioBackendTransport().send({ type: "trashPersonalFm", sessionId, id });
};
