import type { AutoMixEngine } from "@/utils/AudioContext/AutoMix/AutoMixEngine";
import type * as manifest from "@/utils/AudioContext/native/NativeManifestPublisher";
import type * as prefill from "@/utils/AudioContext/native/NativeQueuePrefill";
import type * as controls from "@/utils/AudioContext/native/NativeSessionControlsSync";
import type * as transport from "@/utils/AudioContext/player/transport";

/**
 * What the stores ask of playback.
 *
 * The engine reads and writes the stores, so they cannot import it back: `main.ts` has it fill this
 * in (`installPlaybackEngine`) before the app is created.
 */
export type PlaybackEngine = {
  multiRoom(): {
    readonly canSkipMulti: boolean;
    skipMultiSong(): Promise<boolean>;
    finishMultiTrack(): void;
  } | null;
  getAutoMixEngine(): AutoMixEngine;
} & Pick<typeof prefill, "cancelNativeQueuePrefill"> &
  Pick<typeof controls, "publishSessionControls"> &
  Pick<typeof transport, "fadePlayOrPause" | "soundStop" | "stopActiveSound"> &
  Pick<
    typeof manifest,
    | "clearNativeManifest"
    | "publishNativeManifest"
    | "queueNativeOrderEdit"
    | "requestNativeReshuffle"
  >;

export const playbackEngine = { multiRoom: () => null } as PlaybackEngine;

export const providePlaybackEngine = (engine: PlaybackEngine): void => {
  Object.assign(playbackEngine, engine);
};
