/**
 * NativeListenTogetherSync — hand the listen-together keepalive to the app.
 *
 * The 30 s heartbeat is what keeps the room's server-side `CONNECTED` state
 * alive. Running it as a `setInterval` in the store means it dies with the
 * WebView, and on Android the WebView is destroyed while playback continues —
 * so the user silently drops out of the room mid-song. `src-tauri`'s
 * `ncm::reports` sends it instead, from the native backend's event stream.
 *
 * Only the keepalive moves. The status poll that observes *remote* commands
 * stays in JS: acting on one changes what plays, and two writers racing over
 * that is worse than a few seconds of missed observation.
 */

import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "@/utils/tauri/core/runtime";
import { isBackendSound } from "@/utils/AudioContext/sound/types";
import { logNative } from "@/utils/tauri/core/nativeLog";
import { activeSound } from "../sound/SoundManager";

/**
 * Arm the keepalive for `roomId`, or disarm with `null`.
 *
 * Returns `true` when the app took ownership. `false` means the caller must
 * keep running its own timer — either we are on web, or no native controller
 * exists yet (playback has not started, so the app knows no track to report).
 * Disarming always goes through on Tauri: a room the page has left must not
 * stay alive in the app.
 */
export const setNativeListenTogetherRoom = (roomId: string | null): boolean => {
  if (!isTauri()) return false;
  const sound = activeSound.value;
  if (roomId !== null && (!isBackendSound(sound) || sound.isDestroyed())) return false;
  invoke("listen_together_set_room", { roomId }).catch((err) =>
    logNative("warn", `[listenTogether] could not hand the keepalive over: ${String(err)}`),
  );
  return true;
};
