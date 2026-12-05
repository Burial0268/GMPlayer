/**
 * NativeManifestPublisher — publishes the full playback manifest to the Rust
 * backend so it can plan and resolve track advances entirely on its own.
 *
 * This replaces the bounded-window approach of `NativeQueuePrefill`. The old
 * design pre-resolved N upcoming CDN URLs in JS; that could not survive a
 * frozen Android WebView for longer than the window (and, for random mode, was
 * hard-capped at depth 1 because duplicate `origOrder` entries broke the
 * backend's identity matching). The manifest carries stable *identities* only —
 * no temporary URLs — and the backend resolves each track when it needs it.
 *
 * Division of responsibility:
 * - JS owns policy: list contents, traversal order, play mode, credentials.
 * - Rust owns execution: when to resolve, what to play next, retry on failure.
 *
 * Traversal order is the *playlist* order in every mode but random. In random
 * mode the backend owns the permutation (`ManifestStore::set_owning_order`):
 * `entries` is a set, it carries the permutation over by identity across
 * republishes, and it reports a different order back as
 * `nativeQueueOrderChanged`, which `musicData.adoptBackendQueueOrder` mirrors
 * into the queue. That is one writer instead of two, and it is what stops the
 * screen naming a song other than the one playing after the WebView was away.
 *
 * Tauri-only. The web backend accepts and ignores these messages (playback is
 * owned by the browser media host and JS is never frozen), so callers do not
 * need to branch — but we still gate here to avoid pointless IPC.
 */

import { toRaw } from "vue";
import { isTauri } from "@/utils/tauri/core/runtime";
import type {
  EventMeta,
  NativeManifestEntry,
  NativePlaybackManifest,
  OrderEdit,
  TrackIdentity,
} from "@/utils/tauri/audio/protocol";
import type { CommandTicket } from "@/utils/tauri/audio/transport";
import { setPlannerRevisionObserver } from "@/utils/AudioContext/sound/NativeRustSound";
import { isBackendSound, type BackendSound } from "@/utils/AudioContext/sound/types";
// Import stores directly to avoid circular dependency through barrel exports
import useMusicDataStore from "@/store/musicData";
import useListenTogetherStore from "@/store/listenTogether";
import { createQueueShuffleState, type SongData } from "@/store/musicTypes";
import type { TrackDisplay } from "@/utils/tauri/audio/protocol/messages";
import { identityForSong as toIdentity, trackIdentityKey } from "@/utils/tauri/audio/identity";
import { logNative } from "@/utils/tauri/core/nativeLog";
import {
  bumpManifestRevision,
  getOrderBase,
  raiseManifestRevision,
  setOrderBase,
} from "./NativeManifestRevision";
import { activeSound } from "../sound/SoundManager";

/** Moves made since the last publish; see `queueNativeOrderEdit`. */
let pendingOrderEdits: OrderEdit[] = [];

/**
 * Record a queue move for the next manifest. A list built on the backend's current order already
 * shows it; the edit is what survives when it is not (a reshuffle still in flight), because the
 * backend rebases such a list and would otherwise put the song back.
 */
export const queueNativeOrderEdit = (song: SongData, after: SongData | null): void => {
  if (!isTauri()) return;
  const identity = toIdentity(song);
  if (!identity) return;
  pendingOrderEdits.push({ identity, after: after ? toIdentity(after) : null });
};

/** Last published fingerprint, to skip redundant IPC on unrelated store churn. */
let lastFingerprint = "";
/**
 * What the backend holds as far as we know: the revision of the last manifest sent, the signatures
 * of its list and natural order, and the row objects its entries were built from, in order. The
 * next publish is told relative to it (`entriesFrom`): nothing for a track change, where only the
 * cursor moved, and a few bytes per row for a reorder, a removal or an addition.
 */
let held: { revision: number; signature: string; natural: string; rows: SongData[] } | null = null;
/** The last manifest sent, to notice the backend refusing one told relative to its entries. */
let lastSent: { revision: number; ticket: CommandTicket; relative: boolean } | null = null;
let publishScheduled = false;
let pendingForce = false;

/**
 * Ask the backend for a new random permutation.
 *
 * Retries carry the same id until its permutation is applied to the queue.
 * The state and the queue share one persisted snapshot.
 */
export const requestNativeReshuffle = (): void => {
  if (!isTauri()) return;
  useMusicDataStore().persistData.shuffleState = createQueueShuffleState();
  publishNativeManifest({ force: true });
};

/**
 * Adopt a revision the backend reports. Covers the case where our persisted
 * counter is behind the live backend (cleared storage, a different profile):
 * without this the backend would reject everything we publish.
 */
export const reconcileNativeManifestRevision = (
  backendRevision: number,
  meta?: EventMeta,
): void => {
  if (
    lastSent?.relative &&
    meta &&
    backendRevision < lastSent.revision &&
    lastSent.ticket.acknowledgedBy(meta)
  ) {
    // It answered that publish without installing it: it no longer holds the entries we named
    // (a replaced player, a manifest it cleared). Send them.
    logNative(
      "warn",
      `[NativeManifest] rev=${lastSent.revision} was told relative to entries the backend does not hold ` +
        `(it has rev=${backendRevision}); resending them`,
    );
    lastSent = null;
    held = null;
    publishNativeManifest({ force: true });
    return;
  }
  if (!raiseManifestRevision(backendRevision)) return;
  // Our last-published state no longer describes what the backend holds.
  lastFingerprint = "";
  held = null;
  plannerEnabled = null;
};

// Adopt the backend's revision as soon as it reports one, so a reload can never
// leave us publishing manifests the backend rejects as stale.
setPlannerRevisionObserver(reconcileNativeManifestRevision);

/**
 * Stable seed for the backend's shuffles. One per session is enough: the backend
 * mixes it with the revision and the pass.
 */
const randomSeed = Math.floor(Math.random() * 0xffffffff);

/**
 * Best-effort track length in milliseconds.
 *
 * The store drops the raw `dt` during normalization (`transformSongData`) and
 * keeps only a formatted `mm:ss` string, so parse that back when no numeric
 * field survived. This is a *hint* for the media session before the track is
 * decoded — the backend replaces it with the real duration on load — so the
 * `mm:ss` wrap past one hour is acceptable here.
 */
const toDurationMs = (song: SongData): number | null => {
  const numeric = Number(song?.dt ?? song?.duration);
  if (Number.isFinite(numeric) && numeric > 0) return Math.round(numeric);

  const time = song?.time;
  if (typeof time !== "string") return null;
  const parts = time.split(":");
  if (parts.length !== 2) return null;
  const minutes = Number(parts[0]);
  const seconds = Number(parts[1]);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
  const total = (minutes * 60 + seconds) * 1000;
  return total > 0 ? total : null;
};

/** Cover art URL, normalized to https and sized for a media notification. */
const toArtworkUrl = (song: SongData): string | null => {
  // A local track's cover was extracted by the scan and lives on disk. The
  // *backend* is what fetches this (SMTC / MPRIS / the Android notification), so
  // it must be the real path, not the `asset://` URL the WebView uses — nothing
  // outside the webview can resolve that host.
  const coverPath = song?.local?.coverPath;
  if (typeof coverPath === "string" && coverPath) return coverPath;

  const picUrl = song?.album?.picUrl;
  if (typeof picUrl !== "string" || !picUrl) return null;
  return `${picUrl.replace(/^http:/, "https:")}?param=512y512`;
};

/**
 * Display metadata for one track, in the shape the backend's `TrackDisplay`
 * expects.
 *
 * Exported because the *queue* needs it too, not just the manifest: a queued
 * track arrives as `local` with an https path that Rust downloads to a temp
 * file, so without this the media session shows that temp file's random stem
 * until a decoded tag or a `/song/detail` round trip corrects it. Same
 * normalization in both places on purpose — two extractors would drift.
 */
export const toTrackDisplay = (song: SongData): TrackDisplay | undefined => {
  const artist = Array.isArray(song?.artist)
    ? song.artist
        .map((a: any) => a?.name)
        .filter(Boolean)
        .join(" / ") || undefined
    : undefined;
  const display: TrackDisplay = {
    title: song?.name || undefined,
    artist,
    album: song?.album?.name || undefined,
    artworkUrl: toArtworkUrl(song) ?? undefined,
  };
  // Omit entirely when there is nothing to say, so the backend's "no display
  // info" path stays distinguishable from "sent an empty one".
  return display.title || display.artist || display.album || display.artworkUrl
    ? display
    : undefined;
};

/**
 * Last planner gate pushed to the backend, so repeated publishes do not spam
 * IPC. `null` means "never pushed this session" — a WebView reload resets this
 * while the backend keeps its own value, so the first publish after a reload
 * must always send one.
 */
let plannerEnabled: boolean | null = null;

/**
 * Gate whether the backend may pick the next track itself.
 *
 * Manifest and planner are two different powers and must not be conflated:
 * the manifest is "tracks I may be *told* to play", the planner is "may I
 * choose the next one myself". Listen-together has its next track decided by a
 * server, so it keeps the manifest (the backend still needs identity →
 * resolvable source, e.g. to honour a remote GOTO) but loses the planner.
 *
 * Personal FM keeps *both*: it pre-fetches a buffer into the playlist, so the
 * planner advancing through that buffer is exactly the desired behaviour (and
 * the only way the next track can play while the Android JS worker is frozen).
 */
const applyPlannerGate = (sound: BackendSound, enabled: boolean): void => {
  if (plannerEnabled === enabled) return;
  plannerEnabled = enabled;
  sound.setNativePlannerEnabled(enabled);
  logNative("info", `[NativeManifest] planner ${enabled ? "enabled" : "gated off"}`);
};

/**
 * Publish the current playlist as a manifest.
 *
 * Coalesced: callers fire this from many independent store mutations (adding a
 * song, moving the cursor, changing mode), and a single user action commonly
 * triggers several in one tick. Only the last one in a tick does any work, and
 * `force` is sticky across the batch so a forced publish is never swallowed by
 * a plain one scheduled after it.
 */
export const publishNativeManifest = (options: { force?: boolean } = {}): void => {
  if (!isTauri()) return;
  pendingForce ||= options.force === true;
  if (publishScheduled) return;
  publishScheduled = true;
  // Microtask, not a timer: the manifest still lands within the same task that
  // mutated the store, so nothing can observe a stale backend cursor.
  queueMicrotask(flushNativeManifest);
};

/**
 * A number per row object. Queue rows are replaced, never edited (`utils/rawEntry`), so a row's
 * object stands for its display metadata: a title or cover that arrives later changes the
 * signature and the entries are resent.
 */
const rowSerials = new WeakMap<object, number>();
let nextRowSerial = 0;
const rowSerial = (song: SongData): number => {
  let serial = rowSerials.get(song);
  if (serial === undefined) {
    serial = ++nextRowSerial;
    rowSerials.set(song, serial);
  }
  return serial;
};

/** Mirrors `toIdentity`: a row without an identity has no entry. */
const isPlannable = (song: SongData): boolean => {
  const localUri = song?.local?.uri;
  if (typeof localUri === "string" && localUri) return true;
  const id = Number(song?.id);
  return Number.isFinite(id) && id > 0;
};

/**
 * Cheap change probe.
 *
 * Runs over the playlist *without allocating* the entry objects, so the common
 * "nothing material moved" case costs one pass and no garbage. Previously the
 * dedup happened only after building every entry (plus a 3-allocation artist
 * join per song) and an N-element fingerprint string — i.e. the expensive part
 * ran even when the result was discarded.
 *
 * Two independent 32-bit hashes are combined rather than one: a collision here
 * means the backend keeps planning on a stale list, so ~2^-64 is the right risk
 * level, whereas a single 32-bit hash is not.
 */
const listSignature = (playlists: SongData[]): string => {
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  let counted = 0;
  for (let index = 0; index < playlists.length; index++) {
    const song = playlists[index];
    if (!isPlannable(song)) continue;
    counted++;
    const token = rowSerial(song);
    h1 = Math.imul(h1 ^ token, 0x01000193) >>> 0;
    h1 = Math.imul(h1 ^ index, 0x01000193) >>> 0;
    h2 = ((Math.imul(h2, 33) ^ token) >>> 0) + index;
    h2 >>>= 0;
  }
  // No seed term: the traversal order is the playlist order (the index is mixed
  // into both hashes above), so a reshuffle *is* a playlist change.
  return `${counted}|${h1.toString(36)}:${h2.toString(36)}`;
};

/** The natural order by row, so mirroring a permutation of the same rows leaves it unchanged. */
const naturalSignature = (playlists: SongData[], naturalIndices: number[] | null): string => {
  if (!naturalIndices) return "-";
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (const index of naturalIndices) {
    const song = playlists[index];
    if (!song) continue;
    const token = rowSerial(song);
    h1 = Math.imul(h1 ^ token, 0x01000193) >>> 0;
    h2 = (Math.imul(h2, 33) ^ token) >>> 0;
  }
  return `${naturalIndices.length}|${h1.toString(36)}:${h2.toString(36)}`;
};

const toEntry = (song: SongData, identity: TrackIdentity, index: number): NativeManifestEntry => ({
  identity,
  playlistIndex: index,
  title: song.name ?? null,
  artist: Array.isArray(song.artist)
    ? song.artist
        .map((a: any) => a?.name)
        .filter(Boolean)
        .join(" / ") || null
    : null,
  album: song.album?.name ?? null,
  artworkUrl: toArtworkUrl(song),
  durationMs: toDurationMs(song),
  fee: Number.isFinite(song.fee) ? Number(song.fee) : null,
  hasPc: song.pc !== null && song.pc !== undefined,
  sourceId: song.sourceId ? String(song.sourceId) : null,
});

/**
 * The list as `entryRows` over the rows the backend holds, plus the rows it has not seen. A row is
 * matched by object, so a reused entry is exactly the one a full publish would build. `null` when
 * nothing would be reused (a replaced playlist): the whole list is cheaper then.
 */
const rowsRelativeTo = (
  base: SongData[],
  playlists: SongData[],
): { rows: number[]; added: NativeManifestEntry[]; composed: SongData[] } | null => {
  const positions = new Map<SongData, number[]>();
  base.forEach((song, position) => {
    const bucket = positions.get(song);
    if (bucket) bucket.push(position);
    else positions.set(song, [position]);
  });
  const rows: number[] = [];
  const added: NativeManifestEntry[] = [];
  const composed: SongData[] = [];
  for (let index = 0; index < playlists.length; index++) {
    const song = playlists[index];
    if (!isPlannable(song)) continue;
    const position = positions.get(song)?.shift();
    if (position === undefined) {
      rows.push(-1 - added.length, index);
      added.push(toEntry(song, toIdentity(song)!, index));
    } else rows.push(position, index);
    composed.push(song);
  }
  return added.length < composed.length ? { rows, added, composed } : null;
};

/** The row the cursor names: the last plannable one with its id, as the entries loop finds it. */
const findCursor = (
  playlists: SongData[],
  cursorSongId: number | null | undefined,
): { identity: TrackIdentity; index: number } | null => {
  if (cursorSongId === null || cursorSongId === undefined) return null;
  for (let index = playlists.length - 1; index >= 0; index--) {
    if (playlists[index]?.id !== cursorSongId) continue;
    const identity = toIdentity(playlists[index]);
    if (identity) return { identity, index };
  }
  return null;
};

const flushNativeManifest = (): void => {
  publishScheduled = false;
  const force = pendingForce;
  pendingForce = false;
  // Edits belong to the list they were made on; a publish that is skipped has no backend to tell.
  const orderEdits = pendingOrderEdits;
  pendingOrderEdits = [];

  const sound = activeSound.value;
  if (!isBackendSound(sound) || sound.isDestroyed()) return;

  const music = useMusicDataStore();
  if (music.persistData.personalFmMode) return;
  const listenTogether = useListenTogetherStore();

  // This synchronous snapshot is read-only; per-index Proxy reads add no tracking value.
  const playlists = toRaw(music.persistData.playlists);
  if (!playlists?.length) {
    clearNativeManifest();
    return;
  }

  // Listen-together keeps its manifest but cannot advance without the room.
  // Native FM returned above: Rust owns both its reservoir and its manifest.
  const serverDrivenOrder = listenTogether.isInRoom;
  applyPlannerGate(sound, !serverDrivenOrder);

  const cursorSongId = music.playingSongId ?? music.getPlaySongData?.id;
  const mode = music.persistData.playSongMode;
  // The backend needs the original order while the page is away, even after
  // entries have been replaced by a mirror of its random permutation.
  const naturalIndices = music.persistData.preShuffleOrder.length
    ? music.getNaturalPlaylistOrder
    : null;

  // Probe before building: bail on the no-op path without allocating entries.
  const list = listSignature(playlists);
  const natural = naturalSignature(playlists, naturalIndices);
  const signature = `${mode}|${cursorSongId ?? "?"}|${list}|${natural}`;
  const shuffle = music.persistData.shuffleState;
  const reshuffle = shuffle !== null && !shuffle.applied;
  if (!force && !reshuffle && signature === lastFingerprint) return;

  // Told relative to what the backend holds. An empty natural order there means "the held one" in
  // random mode and "none" otherwise, so one that went away in random mode needs the whole list.
  const naturalChanged = held !== null && natural !== held.natural;
  const base = held && !(naturalChanged && !naturalIndices && mode === "random") ? held : null;
  let entriesFrom: number | null = null;
  let entryRows: number[] = [];
  let entries: NativeManifestEntry[] = [];
  let composed: SongData[] | null = null;
  if (base && list === base.signature) {
    entriesFrom = base.revision;
    composed = base.rows;
  } else if (base) {
    const relative = rowsRelativeTo(base.rows, playlists);
    if (relative) {
      entriesFrom = base.revision;
      entryRows = relative.rows;
      entries = relative.added;
      composed = relative.composed;
    }
  }
  if (!composed) {
    composed = [];
    for (let index = 0; index < playlists.length; index++) {
      const song = playlists[index];
      const identity = toIdentity(song);
      if (!identity) continue;
      entries.push(toEntry(song, identity, index));
      composed.push(song);
    }
  }
  if (!composed.length) {
    clearNativeManifest();
    return;
  }
  const naturalOrder =
    naturalIndices && (entriesFrom === null || naturalChanged || mode !== "random")
      ? naturalIndices
          .map((index) => toIdentity(playlists[index]))
          .filter((identity): identity is TrackIdentity => identity !== null)
      : [];

  lastFingerprint = signature;

  const cursor = findCursor(playlists, cursorSongId);
  const pinSong = reshuffle ? music.getPlaySongData : null;
  const shufflePin = pinSong ? toIdentity(pinSong) : null;
  const revision = bumpManifestRevision();

  const manifest: NativePlaybackManifest = {
    schemaVersion: 1,
    revision,
    entries,
    // Empty = natural order. In random mode the backend decides the permutation
    // and ignores this; it tells us when ours is stale rather than us guessing.
    order: [],
    cursorIdentity: cursor?.identity ?? null,
    cursorIndex: cursor?.index ?? 0,
    mode: mode === "single" ? "single" : mode === "random" ? "random" : "normal",
    repeatList: true,
    randomSeed,
    shuffle,
    naturalOrder,
    reshuffle,
    shufflePin,
    orderBase: getOrderBase(),
    orderEdits,
    entriesFrom,
    entryRows,
  };

  const ticket = sound.setNativeManifest(manifest);
  held = ticket ? { revision, signature: list, natural, rows: composed } : null;
  lastSent = ticket ? { revision, ticket, relative: entriesFrom !== null } : null;
  logNative(
    "info",
    `[NativeManifest] published rev=${revision} ` +
      (entriesFrom === null
        ? `entries=${entries.length} `
        : `from=rev${entriesFrom} rows=${entryRows.length / 2} added=${entries.length} `) +
      `natural=${naturalOrder.length} mode=${manifest.mode} ` +
      `cursor=${manifest.cursorIndex}/${trackIdentityKey(manifest.cursorIdentity)} ` +
      `reshuffle=${reshuffle} shuffle=${shuffle?.id ?? "none"} pin=${trackIdentityKey(shufflePin)}`,
  );
};

/**
 * Drop the backend manifest, returning advancement to the JS-driven path.
 *
 * Unconditional: after a WebView reload `lastFingerprint` is empty even though
 * the backend still holds a manifest from the previous session, so guarding on
 * it would leave the planner advancing a stale list (e.g. through personal FM).
 */
export const clearNativeManifest = (): void => {
  if (!isTauri()) return;
  const sound = activeSound.value;
  if (!isBackendSound(sound) || sound.isDestroyed()) return;
  lastFingerprint = "";
  held = null;
  lastSent = null;
  // The backend's generation restarts with the cleared manifest; a number kept from before could
  // come round again and name an order this queue was never built on.
  setOrderBase(null);
  // `ClearNativeManifest` rebuilds the backend `Planner` from scratch, which
  // re-enables it. Drop our cached gate so the next publish always re-asserts.
  plannerEnabled = null;
  const cleared = bumpManifestRevision();
  sound.clearNativeManifest(cleared);
  logNative("info", `[NativeManifest] cleared at rev=${cleared}`);
};
