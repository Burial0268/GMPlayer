import { tGlobal } from "@/locale";
import { isNativeAudioBackendAvailable } from "../../tauri/audio/backendRuntime";
import { getAutoMixEngine } from "../AutoMix/AutoMixEngine";
import { activeSound, SoundManager } from "../sound/SoundManager";
import type { ISound } from "../sound/types";
import { stopAnalysis } from "./analysisLoop";
import { startBackendSound } from "./backendSound";
import { beginLoadAttempt, type LoadContext } from "./load";

const IS_DEV = import.meta.env?.DEV ?? false;

/**
 * Loads `src` as the player's sound, in the Rust backend: native on Tauri, WebAssembly on the web.
 * Undefined when nothing could be created.
 */
export const createSound = (
  src: string,
  autoPlay = true,
  context: LoadContext = {},
): ISound | undefined => {
  try {
    // AutoMix owns sound creation only for the song it is actually handing off.
    // A manual selection can arrive during the finishing/native-hold window and
    // must be allowed to replace that sound instead of being silently swallowed.
    const autoMix = getAutoMixEngine();
    if (autoMix.isHandoffActive()) {
      const requested = Number(context.songId);
      if (Number.isFinite(requested) && requested === SoundManager.getSongId()) {
        if (IS_DEV) console.log("[createSound] AutoMix owns requested song, reusing its sound");
        return activeSound.value;
      }
      autoMix.cancelCrossfade();
    }

    // An identity attach is an explicit "adopt what is already playing"
    // request, so it must enable the attach path even when a controller
    // already exists (e.g. a retry after a failed boot load).
    const allowInitialBackendAttach =
      isNativeAudioBackendAvailable() && (!!context.attachIdentity || !SoundManager.hasSound());
    const attempt = beginLoadAttempt();
    SoundManager.unload();
    stopAnalysis();
    return startBackendSound(src, autoPlay, allowInitialBackendAttach, context, attempt);
  } catch (err) {
    window.$message.error(tGlobal("runtime.songLoadError"));
    console.error(tGlobal("runtime.songLoadError"), err);
  }
};
