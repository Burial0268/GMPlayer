/**
 * NativeListenTogetherSync — hand the listen-together keepalive to the app.
 *
 * The 30 s heartbeat is what keeps the room's server-side `CONNECTED` state
 * alive. Running it as a `setInterval` in the store means it dies with the
 * WebView, and on Android the WebView is destroyed while playback continues —
 * so the user silently drops out of the room mid-song. `src-tauri`'s
 * `ncm::reports` sends it instead, from the native backend's event stream.
 *
 * On Tauri the app also polls and applies remote room state, so playback keeps
 * following the room while the WebView is asleep. Web keeps its page-owned
 * status poll and playback adoption path.
 */

import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "@/utils/tauri/core/runtime";
import { logNative } from "@/utils/tauri/core/nativeLog";

/**
 * Arm the keepalive for `roomId`, or disarm with `null`.
 *
 * Returns `true` when the app took ownership. `false` means the caller must
 * keep running its own timer, which is the Web path. The app's report service
 * exists before a native audio controller is created, and waits for the next
 * track event when there is no track yet. Disarming always goes through on
 * Tauri so a room the page has left cannot stay alive in the app.
 */
export const setNativeListenTogetherRoom = (
  roomId: string | null,
  localCommands: number[] = [],
  initialSongId?: number | null,
  multi = false,
): boolean => {
  if (!isTauri()) return false;
  const args = {
    roomId,
    ...(multi && { multi: true }),
    ...(localCommands.length && { localCommands: [...localCommands] }),
    ...(initialSongId && { initialSongId }),
  };
  invoke("listen_together_set_room", args).catch((err) =>
    logNative("warn", `[listenTogether] could not hand the keepalive over: ${String(err)}`),
  );
  return true;
};

/** Reread the server after a successful request, or a skip of `skipped`. Never replay a write. */
export const refreshNativeMultiRoom = async (roomId: string, skipped?: string): Promise<void> => {
  if (!isTauri()) return;
  try {
    await invoke("listen_together_refresh_multi", { roomId, skipped });
  } catch (err) {
    logNative("warn", `[listenTogether] could not refresh multi room: ${String(err)}`);
  }
};

/** True when the app retained this room while its WebView was recreated. */
export const isNativeListenTogetherRoomActive = async (roomId: string): Promise<boolean> => {
  if (!isTauri()) return false;
  try {
    return await invoke<boolean>("listen_together_room_is_active", { roomId });
  } catch (err) {
    logNative("warn", `[listenTogether] could not check native room ownership: ${String(err)}`);
    return false;
  }
};

/** A read started either before or during this write can return the previous room state. */
export const reportNativeRoomChange = async (
  roomId: string,
  clientSeq: number | null,
  clear = false,
): Promise<(() => Promise<void>) | undefined> => {
  if (!isTauri()) return;
  const command = "listen_together_local_change";
  try {
    const finished = await invoke<[number, number] | null>(command, { roomId, clientSeq, clear });
    if (!finished) return;
    return async () => {
      try {
        await invoke(command, { roomId, finished });
      } catch (err) {
        logNative("warn", `[listenTogether] could not finish a local change: ${String(err)}`);
      }
    };
  } catch (err) {
    logNative("warn", `[listenTogether] could not mark a local change: ${String(err)}`);
  }
};
