import type { AudioThreadEvent, NativeFmSnapshot } from "@gmplayer/audio-protocol";
import useMusicDataStore from "@/store/musicData";
import { setNativePersonalFmActive } from "@/utils/AudioContext/sound/NativeRustSound";
import { getAudioBackendTransport } from "@/utils/tauri/audio/transport";
import { isTauri } from "@/utils/tauri/core/runtime";
import { acceptsNativeFm, stopNativePersonalFm } from "./NativePersonalFm";

/** Also used by the boot snapshot, before the first audio controller exists. */
export const adoptNativePersonalFm = (session: NativeFmSnapshot | null): boolean => {
  if (session && !acceptsNativeFm()) {
    // An enter immediately followed by exit may precede the first session-id reply.
    stopNativePersonalFm(session.sessionId);
    return false;
  }
  const music = useMusicDataStore();
  const accepted = music.adoptNativeFmSession(session);
  if (accepted) setNativePersonalFmActive(session !== null);
  return accepted;
};

/** Subscribe before boot adoption so a renderer reload cannot miss radio state. */
export const setupNativePersonalFm = async (
  onPlayback: (event: Extract<AudioThreadEvent, { type: "loadAudio" | "syncStatus" }>) => void,
): Promise<() => void> => {
  if (!isTauri()) return () => {};
  const transport = getAudioBackendTransport();
  // Subscribed before connecting: the transport delivers every event once, in
  // order, starting with the `hello` this connect produces.
  const unsubscribe = transport.subscribe((event) => {
    if (event.type === "personalFmChanged") {
      adoptNativePersonalFm(event.data.session);
    } else if (event.type === "personalFmTrashResult") {
      useMusicDataStore().applyNativeFmTrashResult(event.data);
    } else if (
      (event.type === "loadAudio" || event.type === "syncStatus") &&
      useMusicDataStore().nativeFmSession &&
      acceptsNativeFm()
    ) {
      onPlayback(event);
    }
  });
  await transport.connect();
  return unsubscribe;
};
