/**
 * resolveSongUrl — Unified song URL resolution with NCM + UNM fallback.
 *
 * Consolidates the duplicated URL resolution logic from:
 * - Player/playback/useSongLoading.ts
 * - AudioPreloader.ts (_resolveAndPreload)
 * - AutoMix/incomingSound.ts (loadIncoming)
 * - musicData.ts (preloadUpcomingSongs)
 *
 * Handles: quality level, VIP pre-check, trial version detection,
 * UNM fallback, and kuwo proxy URL — and short-circuits an imported local file,
 * whose locator is already the answer.
 */

import { getMusicUrl, getMusicNumUrl } from "@/api/song";
import type { MusicLevel } from "@/api/types";
import useSettingDataStore from "@/store/settingData";
import { reactive } from "vue";
import { recordDeclaredMd5 } from "./native/DeclaredMd5";

const IS_DEV = import.meta.env?.DEV ?? false;
const hasUnmServer = !!import.meta.env.VITE_UNM_API;

/**
 * The level Netease actually served per song id, for the quality badge. It is routinely lower
 * than the one asked for (no VIP, no master for this track), so the setting cannot stand in for
 * it. Recorded here because every resolution — the playing song, prefill, preload, AutoMix —
 * passes through this module.
 */
const servedLevels = reactive(new Map<number, string>());
// Upcoming tracks are resolved a few at a time; this only has to outlive the gap to playback.
const SERVED_LEVELS_LIMIT = 64;

const recordServedLevel = (id: number, level: unknown): void => {
  servedLevels.delete(id);
  if (typeof level !== "string" || !level) return;
  servedLevels.set(id, level);
  if (servedLevels.size > SERVED_LEVELS_LIMIT) {
    servedLevels.delete(servedLevels.keys().next().value as number);
  }
};

/** What Netease served for `id`, or undefined when we did not resolve it from Netease. */
export const getServedLevel = (id: unknown): string | undefined => servedLevels.get(Number(id));

export interface SongUrlInput {
  id: number;
  fee?: number;
  pc?: any;
  name?: string;
  /**
   * Set for an imported local file. Its presence — never `id < 0` — is the
   * dispatch key, and it must be carried by every caller that passes a narrowed
   * object instead of the store row.
   */
  local?: { uri?: string | null } | null;
}

export interface ResolveSongUrlResult {
  url: string;
  source: "ncm" | "unm" | "local";
}

export interface ResolveSongUrlOptions {
  signal?: AbortSignal;
}

/**
 * In-flight resolution sharing.
 *
 * The same upcoming track is resolved concurrently by several independent
 * subsystems the moment a track starts — `AudioPreloader`, `NativeQueuePrefill`
 * and AutoMix's `PreBuffer` all reach for the *next* song, and
 * `musicData` resolves it again when it actually plays. Each of those was a
 * separate network round-trip for an identical answer.
 *
 * Only in-flight requests are shared, deliberately: resolved Netease CDN URLs
 * expire, so caching a completed result risks handing back a dead link, which
 * would surface as an unplayable track. Sharing the pending promise removes the
 * duplicate requests with no staleness window at all.
 *
 * Each caller races the shared promise against its own `AbortSignal`, so one
 * caller aborting (e.g. the preloader being cancelled on a track change)
 * rejects only that caller and never cancels the work the others are awaiting.
 *
 * The key omits `fee`/`pc`/`useUnmServer`, which also steer resolution: every
 * caller passes the same store song object for a given id, so they cannot
 * disagree in practice. Pass a *partial* song (id only) and you would be
 * sharing an answer resolved down the wrong branch.
 */
const inFlight = new Map<string, Promise<ResolveSongUrlResult | null>>();

function abortRejection(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      return;
    }
    signal.addEventListener(
      "abort",
      () => reject(signal.reason ?? new DOMException("Aborted", "AbortError")),
      { once: true },
    );
  });
}

/**
 * Resolve a playable URL for a song via NCM official API, with UNM fallback.
 *
 * @param song  - Song metadata (id required; fee/pc used for VIP detection)
 * @param level - Quality level (defaults to store setting or "exhigh")
 * @param options - Optional AbortSignal. NOTE: aborting **rejects** with
 *   `AbortError`; it does not resolve `null`. It also does not cancel the
 *   underlying request, which is shared with other callers — it only detaches
 *   this caller. Callers passing a signal must catch.
 * @returns `{ url, source }` or `null` if no URL could be resolved
 */
export async function resolveSongUrl(
  song: SongUrlInput,
  level?: MusicLevel | string,
  options?: ResolveSongUrlOptions,
): Promise<ResolveSongUrlResult | null> {
  // An imported local file *is* its own source: the locator is the answer, so
  // there is nothing to resolve and nothing to share in flight.
  //
  // This has to live here rather than at each call site. Six subsystems resolve
  // upcoming tracks — the preloader, `musicData.preloadUpcomingSongs`,
  // `NativeQueuePrefill`, AutoMix's pre-buffer and its native prepare, plus the
  // player itself — and a local track that slips past one of them does not fail
  // loudly: `song_url_v1` answers nothing for a negative id, the UNM fallback
  // then asks a *third-party* server about a track id that exists nowhere, and
  // AutoMix retries the prepare for as long as the track plays. That is the
  // steady stream of UNM requests seen while playing local files.
  const localUri = song.local?.uri;
  if (typeof localUri === "string" && localUri) {
    return { url: localUri, source: "local" };
  }

  // Backstop for a row that lost its `local` marker (an older persisted queue,
  // a caller that narrowed the song object). A Netease id is always positive, so
  // there is no question to ask here — and asking it is exactly what the
  // negative-id scheme exists to prevent.
  const numericId = Number(song.id);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    if (IS_DEV) {
      console.warn(`[resolveSongUrl] ${song.name ?? song.id}: not a Netease id, refusing to ask`);
    }
    return null;
  }

  const { songLevel, useUnmServer } = useSettingDataStore();
  const wanted = (level || songLevel || "exhigh") as MusicLevel;
  const key = `${song.id}:${wanted}`;
  let shared = inFlight.get(key);
  if (!shared) {
    // The shared request intentionally carries no caller signal — see above.
    shared = askForUrl(song, wanted, hasUnmServer && useUnmServer).finally(() => {
      inFlight.delete(key);
    });
    inFlight.set(key, shared);
  }
  const signal = options?.signal;
  return signal ? Promise.race([shared, abortRejection(signal)]) : shared;
}

const askForUrl = async (
  song: SongUrlInput,
  level: MusicLevel,
  mayUseUnm: boolean,
): Promise<ResolveSongUrlResult | null> => {
  // Netease only has a clip of a VIP song (1) or a paid album (4), unless it was uploaded.
  const isPaid = !song.pc && (song.fee === 1 || song.fee === 4);
  const served = mayUseUnm && isPaid ? null : await askNetease(song, level);
  recordServedLevel(song.id, served?.level);
  if (served) {
    recordDeclaredMd5(served.url, served.md5);
    return { url: served.url, source: "ncm" };
  }
  const url = mayUseUnm ? await askUnm(song) : null;
  if (IS_DEV && !url) console.warn(`[resolveSongUrl] ${song.name ?? song.id}: no URL`);
  return url ? { url, source: "unm" } : null;
};

const askNetease = async (
  song: SongUrlInput,
  level: MusicLevel,
): Promise<{ url: string; level: unknown; md5: unknown } | null> => {
  try {
    const answer = (await getMusicUrl(song.id, level))?.data?.[0];
    const url: string | undefined = answer?.url?.replace(/^http:/, "https:");
    // `jd-musicrep-ts` serves trial clips.
    if (!url || url.includes("jd-musicrep-ts")) return null;
    return { url, level: answer.level, md5: answer.md5 };
  } catch (err) {
    if (IS_DEV) console.warn(`[resolveSongUrl] ${song.name ?? song.id}: Netease failed`, err);
    return null;
  }
};

/** UnblockNeteaseMusic: the same song from another platform. */
const askUnm = async (song: SongUrlInput): Promise<string | null> => {
  try {
    const answer = await getMusicNumUrl(song.id);
    if (answer?.code !== 200 || !answer.data?.url) return null;
    const url: string = answer.data.url.replace(/^http:/, "https:");
    // Kuwo's own links only play through the proxy.
    return /kuwo\.cn/i.test(url) && answer.data.proxyUrl ? answer.data.proxyUrl : url;
  } catch (err) {
    if (IS_DEV) console.warn(`[resolveSongUrl] ${song.name ?? song.id}: UNM failed`, err);
    return null;
  }
};
