import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../core/runtime";

const PLUGIN = "now-playing-controls";

export interface NowPlayingPlayModeRequest {
  mode: "normal" | "random" | "single";
}

async function call<T = void>(
  command: string,
  args: Record<string, unknown> = {},
): Promise<T | undefined> {
  if (!isTauri()) return undefined;
  try {
    return await invoke<T>(`plugin:${PLUGIN}|${command}`, args);
  } catch (err) {
    console.warn(`[NowPlayingControls] "${command}" failed:`, err);
    return undefined;
  }
}

export function initializeNowPlayingControls(): Promise<void | undefined> {
  return call("initialize");
}

export function updateNowPlayingPlayMode(
  req: NowPlayingPlayModeRequest,
): Promise<void | undefined> {
  return call("update_play_mode", {
    payload: {
      isShuffling: req.mode === "random",
      repeatMode: req.mode === "single" ? "track" : "list",
    },
  });
}

// There is deliberately no action listener here. System-media actions are taken
// in Rust (`media::install_controls` → `gmplayer_now_playing_controls::on_action`)
// and sent to the audio backend directly; the plugin only falls back to emitting
// `now-playing-controls:media-action` when no in-process handler is installed,
// which never happens in this app. Listening for it again would put a second
// writer on a transport the backend owns — and would reintroduce a path that
// silently does nothing whenever no page is mounted and listening.
//
// Nor is there a command for the song, the play state or the position. Rust takes those from the
// audio backend's events (`src-tauri/src/media`), which go on while a page reloads or is frozen.
