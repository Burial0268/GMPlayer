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
  CommandTicket,
  EventMeta,
  NativePlaybackManifest,
  OrderEdit,
  TrackIdentity,
} from "@gmplayer/audio-protocol";
import { setPlannerRevisionObserver } from "@/utils/AudioContext/sound/backend/signals";
import { isBackendSound, type BackendSound } from "@/utils/AudioContext/sound/types";
import useMusicDataStore from "@/store/musicData";
import useListenTogetherStore from "@/store/listenTogether";
import { createQueueShuffleState, type SongData } from "@/store/musicTypes";
import { identityForSong as toIdentity, trackIdentityKey } from "@gmplayer/audio-protocol/identity";
import { logNative } from "@/utils/tauri/core/nativeLog";
import {
  bumpManifestRevision,
  getOrderBase,
  raiseManifestRevision,
  setOrderBase,
} from "./NativeManifestRevision";
import {
  findCursor,
  listSignature,
  naturalSignature,
  tellRows,
  type ToldRows,
} from "./manifestEntries";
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

const logPublished = (manifest: NativePlaybackManifest): void => {
  const { revision, entriesFrom, entries, entryRows, naturalOrder, shuffle } = manifest;
  const told =
    entriesFrom === null
      ? `entries=${entries.length}`
      : `from=rev${entriesFrom} rows=${entryRows!.length / 2} added=${entries.length}`;
  logNative(
    "info",
    `[NativeManifest] published rev=${revision} ${told} ` +
      `natural=${naturalOrder!.length} mode=${manifest.mode} ` +
      `cursor=${manifest.cursorIndex}/${trackIdentityKey(manifest.cursorIdentity)} ` +
      `reshuffle=${manifest.reshuffle} shuffle=${shuffle?.id ?? "none"} ` +
      `pin=${trackIdentityKey(manifest.shufflePin)}`,
  );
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
  // Rust owns both the reservoir and the manifest of native FM.
  if (music.persistData.personalFmMode) return;
  if (useListenTogetherStore().isMultiRoom) {
    // The app already installs the room queue, including its pending target.
    applyPlannerGate(sound, false);
    held = null;
    lastSent = null;
    lastFingerprint = "";
    return;
  }
  // Read only: tracking each of its rows would add nothing.
  const playlists = toRaw(music.persistData.playlists);
  if (!playlists?.length) {
    clearNativeManifest();
    return;
  }
  // Listen-together keeps its manifest but cannot advance without the room.
  applyPlannerGate(sound, !useListenTogetherStore().isInRoom);

  const { playSongMode: mode, shuffleState: shuffle, preShuffleOrder } = music.persistData;
  const cursorSongId = music.playingSongId ?? music.getPlaySongData?.id;
  // The backend needs the original order while the page is away, even after
  // entries have been replaced by a mirror of its random permutation.
  const naturalIndices = preShuffleOrder.length ? music.getNaturalPlaylistOrder : null;
  const list = listSignature(playlists);
  const natural = naturalSignature(playlists, naturalIndices);
  const fingerprint = `${mode}|${cursorSongId ?? "?"}|${list}|${natural}`;
  const reshuffle = shuffle !== null && !shuffle.applied;
  if (!force && !reshuffle && fingerprint === lastFingerprint) return;

  // An empty natural order means "the one you hold" in random mode and "none" otherwise, so one
  // that went away in random mode needs the whole list.
  const naturalChanged = held !== null && natural !== held.natural;
  const base = naturalChanged && !naturalIndices && mode === "random" ? null : held;
  const { rows, ...told }: ToldRows =
    base?.signature === list
      ? { entriesFrom: base.revision, entryRows: [], entries: [], rows: base.rows }
      : tellRows(base, playlists);
  if (!rows.length) {
    clearNativeManifest();
    return;
  }
  const tellsNatural = told.entriesFrom === null || naturalChanged || mode !== "random";

  lastFingerprint = fingerprint;
  const revision = bumpManifestRevision();
  const manifest: NativePlaybackManifest = {
    schemaVersion: 1,
    revision,
    ...told,
    // Empty = natural order. In random mode the backend decides the permutation
    // and ignores this; it tells us when ours is stale rather than us guessing.
    order: [],
    ...findCursor(playlists, cursorSongId),
    mode: mode === "single" || mode === "random" ? mode : "normal",
    repeatList: true,
    randomSeed,
    shuffle,
    naturalOrder: ((tellsNatural && naturalIndices) || [])
      .map((index) => toIdentity(playlists[index]))
      .filter((identity): identity is TrackIdentity => identity !== null),
    reshuffle,
    shufflePin: reshuffle ? toIdentity(music.getPlaySongData) : null,
    orderBase: getOrderBase(),
    orderEdits,
  };
  const ticket = sound.setNativeManifest(manifest);
  held = ticket ? { revision, signature: list, natural, rows } : null;
  lastSent = ticket ? { revision, ticket, relative: told.entriesFrom !== null } : null;
  logPublished(manifest);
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
  // A new sound may attach after leaving an empty room. Reassert the gate on its first publish.
  plannerEnabled = null;
  const cleared = bumpManifestRevision();
  sound.clearNativeManifest(cleared);
  logNative("info", `[NativeManifest] cleared at rev=${cleared}`);
};
