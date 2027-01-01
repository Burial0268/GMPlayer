/** Playback as the app uses it. What a module here needs it imports directly. */
import useListenTogetherStore from "@/store/listenTogether";
import { providePlaybackEngine } from "@/store/playbackEngine";
import { getAutoMixEngine } from "./AutoMix/AutoMixEngine";
import {
  clearNativeManifest,
  publishNativeManifest,
  queueNativeOrderEdit,
  requestNativeReshuffle,
} from "./native/NativeManifestPublisher";
import { cancelNativeQueuePrefill } from "./native/NativeQueuePrefill";
import { publishSessionControls } from "./native/NativeSessionControlsSync";
import { fadePlayOrPause, soundStop, stopActiveSound } from "./player/transport";

/**
 * Gives the stores their engine; `main.ts` calls it before there is an app. Not done on loading:
 * the stores' chunk and this one import each other, and either may still be empty then.
 */
export const installPlaybackEngine = (): void =>
  providePlaybackEngine({
    multiRoom: () => {
      const room = useListenTogetherStore();
      return room.isMultiRoom ? room : null;
    },
    cancelNativeQueuePrefill,
    clearNativeManifest,
    fadePlayOrPause,
    getAutoMixEngine,
    publishNativeManifest,
    publishSessionControls,
    queueNativeOrderEdit,
    requestNativeReshuffle,
    soundStop,
    stopActiveSound,
  });

export { fadePlayOrPause, getAutoMixEngine, publishSessionControls, stopActiveSound };
export { syncNativeResolverConfig } from "./native/NativeResolverConfigSync";
export { adoptNativeBackendSession } from "./native/NativeSessionAdopt";
export { installSessionControlsSubscriber } from "./native/NativeSessionControlsSync";
export { isNativeAdvanceHoldActiveFor } from "./player/advanceHold";
export { ensureSpectrumUpdate } from "./player/analysisLoop";
export { createSound } from "./player/createSound";
export { persistPlaybackNow } from "./player/position";
export { seekActiveSound, setSeek, setVolume } from "./player/transport";
export { setPageVisible } from "./player/visibility";
export { activeSound, SoundManager } from "./sound/SoundManager";
