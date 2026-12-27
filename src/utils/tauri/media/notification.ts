/**
 * JS/TS bridge to `tauri-plugin-media-session`: only the handshake.
 *
 * Metadata, playback state and position are written by Rust
 * (`src-tauri/src/media`) from the audio backend's events, and the *control*
 * direction — buttons, media keys, audio focus — never comes back through here
 * either; see the note at the bottom of this file.
 *
 * Plugin identifier : "media-session"
 * Vendored at      : `src-tauri/crates/tauri-plugin-media-session`
 *
 * Safe to call outside Tauri (browser / desktop): it checks `isTauri()` first
 * and returns silently if the environment is wrong.
 */

import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "../core/runtime";

// ═══════════════════════════════════════════════════════════════════════════════
// Internal
// ═══════════════════════════════════════════════════════════════════════════════

const PLUGIN = "media-session";

async function call<T = void>(
  command: string,
  args: Record<string, unknown> = {},
): Promise<T | undefined> {
  if (!isTauri()) return undefined;
  try {
    return await invoke<T>(`plugin:${PLUGIN}|${command}`, args);
  } catch (err) {
    console.warn(`[MediaSession] "${command}" failed:`, err);
    return undefined;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Commands  (JS → Android / iOS)
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Initialize the native MediaSession bridge when the plugin exposes an explicit
 * lifecycle command. Older plugin builds may no-op here through `call`.
 */
export function initializeMediaNotification(): Promise<void | undefined> {
  return call("initialize");
}

// ═══════════════════════════════════════════════════════════════════════════════
// Events  (native → Rust)
// ═══════════════════════════════════════════════════════════════════════════════
//
// There is deliberately no listener here.
//
// Media buttons, the lock screen and audio focus are delivered by the Android
// plugin over its Rust `Channel` and handled in `src-tauri/src/media` — a JNI
// hop with no WebView in it. That is not a preference: the WebView is destroyed
// while playback continues, and a notification whose buttons only reach JS
// stops working exactly when the notification is the only UI left. Routing them
// back through here would also make two writers for one transport.
