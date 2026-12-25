/**
 * NativeQueuePrefill — feeds the Rust audio-backend a bounded playback window
 * (current track + pre-resolved next tracks) so the backend's own
 * `NextSongGapless` advance plays the REAL next song even when the JS runtime
 * is frozen (Android background).
 *
 * Tauri-only: the Web/WASM backend never auto-advances (playback is owned by
 * the browser media host) and pure-web playback keeps using AudioPreloader.
 *
 * Window semantics (see docs/native-queue-background-playback-plan.md):
 * - normal / random mode: [cur@i, next@(i+1)%L, ...] windowed=true (stop when
 *                 exhausted). Random needs no special case and no depth cap:
 *                 the queue itself is shuffled (`shuffleQueue`),
 *                 so "next" is the next index in both modes.
 * - single mode / single-song list: [cur@i]  windowed=false (native wrap = repeat)
 * - personal FM: prefilled like normal — it now keeps a pre-fetched buffer in the
 *                playlist, walked forward (mode forced to normal), windowed=true
 * - listen-together: no prefill (transitions need a live room round-trip)
 */

import { isTauri } from "@/utils/tauri/core/runtime";
import type { SongData as QueueSongData } from "@gmplayer/audio-protocol";
import { isBackendSound } from "@/utils/AudioContext/sound/types";
import { resolveSongUrl } from "../resolveSongUrl";
import { toTrackDisplay } from "./manifestEntries";
import { declaredMd5For } from "./DeclaredMd5";
import useMusicDataStore from "@/store/musicData";
import type { SongData } from "@/store/musicTypes";
import useListenTogetherStore from "@/store/listenTogether";
import { SoundManager, activeSound } from "../sound/SoundManager";

const IS_DEV = import.meta.env?.DEV ?? false;

/** How many upcoming tracks to resolve and hand to the backend per window. */
const PREFILL_DEPTH = 2;

const REGISTRY_STORAGE_KEY = "gmplayer:nativeQueueRegistry";
const REGISTRY_MAX_ENTRIES = 40;

export interface NativeQueueRegistryEntry {
  songId: number;
  index: number;
}

/**
 * musicId (`local:<url>`) → song identity. Lets adoption / attach paths map a
 * backend-reported track back to a store song even though resolved CDN URLs
 * differ between resolutions. Mirrored to localStorage so a killed-and-restarted
 * WebView can still reconcile with a backend that advanced while it was dead.
 */
const registry = new Map<string, NativeQueueRegistryEntry>();
let registryLoaded = false;

let abortController: AbortController | null = null;

const loadRegistryFromStorage = (): void => {
  if (registryLoaded) return;
  registryLoaded = true;
  try {
    const raw = localStorage.getItem(REGISTRY_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as [string, NativeQueueRegistryEntry][];
    if (!Array.isArray(parsed)) return;
    for (const [musicId, entry] of parsed) {
      if (typeof musicId === "string" && entry && Number.isFinite(entry.songId)) {
        registry.set(musicId, { songId: entry.songId, index: entry.index });
      }
    }
  } catch {
    /* corrupted registry is disposable */
  }
};

const persistRegistry = (): void => {
  try {
    while (registry.size > REGISTRY_MAX_ENTRIES) {
      const oldest = registry.keys().next().value;
      if (oldest === undefined) break;
      registry.delete(oldest);
    }
    localStorage.setItem(REGISTRY_STORAGE_KEY, JSON.stringify([...registry.entries()]));
  } catch {
    /* quota/unavailable — registry is best-effort */
  }
};

export const getNativeQueueRegistryEntry = (
  musicId: string | undefined | null,
): NativeQueueRegistryEntry | null => {
  if (!musicId) return null;
  loadRegistryFromStorage();
  return registry.get(musicId) ?? null;
};

export const cancelNativeQueuePrefill = (): void => {
  abortController?.abort();
  abortController = null;
};

interface WindowRow {
  songId: number;
  entry: QueueSongData;
}

const toRow = (song: SongData, index: number, url: string): WindowRow => ({
  songId: song.id,
  entry: {
    type: "local",
    filePath: url,
    md5: declaredMd5For(url),
    origOrder: index,
    // The backend plays a temporary file: without this the media session shows that file's name.
    display: toTrackDisplay(song),
  },
});

/** Null when the song has no source: the window ends before it. */
const resolveRow = async (
  song: SongData | undefined,
  index: number,
  signal: AbortSignal,
): Promise<WindowRow | null> => {
  if (!song?.id) return null;
  const result = await resolveSongUrl(song, undefined, { signal }).catch(() => null);
  return result?.url ? toRow(song, index, result.url) : null;
};

/** The rows after the current one: random mode's order is the queue's own, so none is special. */
const upcomingIndices = (current: number, length: number): number[] =>
  Array.from({ length: Math.min(PREFILL_DEPTH, length - 1) }, (_, i) => (current + 1 + i) % length);

/**
 * Resolve the upcoming window for the current play mode and push it to the
 * backend queue. Call whenever the active track (re)starts: `handleNativePlay`
 * and after a native-advance adoption.
 */
export async function prefillNativeQueue(): Promise<void> {
  if (!isTauri()) return;
  const sound = activeSound.value;
  if (!isBackendSound(sound) || sound.isDestroyed()) return;

  const music = useMusicDataStore();
  const listenTogether = useListenTogetherStore();
  cancelNativeQueuePrefill();
  // Rust owns the FM reservoir and its signed-source prefetch.
  const ownsQueue = () => !music.persistData.personalFmMode && !listenTogether.isInRoom;
  if (!ownsQueue()) return;

  const { playlists, playSongIndex: current, playSongMode: mode } = music.persistData;
  const song = playlists[current];
  if (!song?.id) return;
  abortController = new AbortController();
  const { signal } = abortController;

  // The current entry must carry the exact URL the sound was created with:
  // the backend re-anchors the replaced playlist by `local:<url>` identity.
  const rows = [toRow(song, current, sound.getSourceUrl())];
  // One entry that is not a window repeats.
  const windowed = mode !== "single" && playlists.length > 1;
  const upcoming = windowed ? upcomingIndices(current, playlists.length) : [];
  const resolved = await Promise.all(
    upcoming.map((index) => resolveRow(playlists[index], index, signal)),
  );

  if (signal.aborted || sound.isDestroyed() || activeSound.value !== sound || !ownsQueue()) return;
  // Bail if the store moved on while URLs were resolving — the new track's
  // own play handler re-runs the prefill against fresh state.
  const live = music.persistData;
  if (
    live.playSongIndex !== current ||
    live.playlists[current]?.id !== song.id ||
    music.playingSongId !== song.id ||
    SoundManager.getSongId(sound) !== Number(song.id)
  ) {
    return;
  }

  for (const row of resolved) {
    // A gap would make the backend skip a song.
    if (!row) break;
    rows.push(row);
  }
  loadRegistryFromStorage();
  for (const { songId, entry } of rows) {
    registry.set(`local:${entry.filePath}`, { songId, index: entry.origOrder });
  }
  persistRegistry();

  const armed = sound.applyNativeQueueWindow(
    rows.map(({ entry }) => entry),
    { windowed },
  );
  if (IS_DEV) {
    const indices = rows.map(({ entry }) => entry.origOrder).join(", ");
    console.log(
      `[NativeQueuePrefill] window [${indices}] sent: mode=${mode}, windowed=${windowed}, armed=${armed}`,
    );
  }
}
