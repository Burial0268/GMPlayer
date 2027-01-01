/**
 * NativeSessionAdopt — reconcile the frontend with a backend that is already
 * playing, before the frontend commits to loading anything.
 *
 * Why this exists
 * ---------------
 * On Android the WebView is destroyed and the page reloaded (Activity teardown
 * under memory pressure) while the Rust process — and playback — keeps running.
 * The reloaded frontend rehydrates Pinia from persisted storage, which
 * describes the track that was playing when the app was *backgrounded*, not
 * what is playing now. Without this step the boot path would:
 *
 *   1. resolve a fresh CDN URL for the stale persisted track,
 *   2. fail the existing `allowInitialBackendAttach` check — that compares
 *      `local:<url>` ids, and the URL is re-resolved with a new token every
 *      session, so it can never match,
 *   3. `SetPlaylist` + play the stale track, cutting off live audio, and
 *   4. publish a manifest whose `cursorIdentity` is the stale track, dragging
 *      the planner cursor backwards too (revisions are monotonic across
 *      reloads, so the backend accepts it).
 *
 * i.e. playback visibly rewinds to wherever it was when the app went to the
 * background. Asking the backend first — and matching on `TrackIdentity`, the
 * only key that survives URL re-resolution — turns that into an adoption.
 *
 * Tauri-only. Everywhere else the JS runtime and the audio host share a
 * lifetime, so there is nothing to reconcile.
 */

import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "@/utils/tauri/core/runtime";
import { getAudioBackendTransport } from "@/utils/tauri/audio/transport";
import type { NativeSessionSnapshot, TrackIdentity } from "@gmplayer/audio-protocol";
import { trackIdentityKey } from "@gmplayer/audio-protocol/identity";
import useMusicDataStore from "@/store/musicData";
import { reconcileNativeManifestRevision } from "./NativeManifestPublisher";
import { setOrderBase } from "./NativeManifestRevision";
import { adoptNativePersonalFm } from "./NativePersonalFmSession";
import { logNative } from "@/utils/tauri/core/nativeLog";
import {
  findQueueIndex,
  pickResume,
  planQueueAdoption,
  type LastBackendResume,
} from "./LastBackendSession";
import {
  installPlaybackPhaseSubscriber,
  installQueueOrderSubscriber,
} from "./NativeQueueOrderSync";
import { installOutputInfoSubscriber } from "./NativeOutputInfo";

const MUSIC_ID_PREFIX = "local:";

export interface AdoptedBackendSession {
  songId: number;
  playlistIndex: number;
  identity: TrackIdentity;
  /**
   * Source the backend is decoding, recovered from its `local:<url>` music id.
   * Reusing it means the adopting controller's expected id matches exactly,
   * on top of the identity check.
   */
  sourceUrl: string;
  position: number;
  duration: number;
  isPlaying: boolean;
}

/**
 * Ask the backend what it is playing and, when that track is in the restored
 * playlist, move the store onto it.
 *
 * Returns the adoption descriptor when the caller should attach to live
 * playback instead of starting a fresh load, or `null` to proceed normally
 * (nothing playing, unknown track, or not running under Tauri).
 *
 * Only touches store fields that describe *which* track and *where* — never
 * the playlist itself, which the frontend still owns.
 */
export const adoptNativeBackendSession = async (): Promise<AdoptedBackendSession | null> => {
  if (!isTauri()) return null;
  // Before the snapshot: an order or phase event arriving after it must be heard.
  // This is the one boot-time install point (a sound, and so a manifest, cannot
  // exist before this runs).
  installQueueOrderSubscriber();
  installPlaybackPhaseSubscriber();
  installOutputInfoSubscriber();

  // The snapshot is adopted inside the `hello` handler, in stream order: every
  // event after it is newer and reaches the subscribers above after it, so
  // nothing adopted here can overwrite a later change. Read beside the stream,
  // as it used to be, it could. A fresh `hello` is asked for because something
  // else may already have connected and consumed the first one.
  const transport = getAudioBackendTransport();
  let adopted: AdoptedBackendSession | null = null;
  let idle = false;
  let freshProcess = false;
  let received = false;
  const unsubscribe = transport.subscribe((event) => {
    if (received || event.type !== "hello") return;
    received = true;
    const { snapshot } = event.data;
    adopted = adoptSnapshot(snapshot);
    idle = !snapshot.hasTrack && !snapshot.personalFm && !snapshot.roomPlaylist;
    // A process that has seen no manifest: the queue half of the snapshot is a
    // default, and the previous process's record is the backend's answer.
    freshProcess = snapshot.manifestRevision === 0;
  });
  try {
    await transport.resync?.();
  } catch (err) {
    logNative("warn", `[NativeSessionAdopt] could not read the backend session: ${String(err)}`);
  } finally {
    unsubscribe();
  }
  if (idle) await resumeLastBackendSession(freshProcess);
  return adopted;
};

/**
 * Nothing is loaded: resume where the backend's on-disk record says it was,
 * since this page's queue and cursor are stale whenever the backend advanced,
 * or a notification press changed the mode, while the page was frozen. The
 * normal startup path then loads the track.
 */
const resumeLastBackendSession = async (freshProcess: boolean): Promise<void> => {
  const music = useMusicDataStore();
  if (music.persistData.personalFmMode) return;
  let resume: LastBackendResume;
  try {
    resume = await invoke<LastBackendResume>("last_session_get");
  } catch (err) {
    logNative(
      "warn",
      `[NativeSessionAdopt] could not read the last backend session: ${String(err)}`,
    );
    return;
  }

  // Queue first: mirroring an order moves the row the track is found at.
  if (freshProcess) {
    const { mode, backendOrdered, order } = planQueueAdoption(resume?.queue);
    if (mode) music.adoptPlaySongMode(mode, { backendOrdered });
    if (order) {
      music.adoptBackendQueueOrder(order.order, order.manifestRevision, {
        force: true,
        shuffleId: order.shuffleId,
      });
    }
    if (mode) {
      logNative(
        "info",
        `[NativeSessionAdopt] last backend queue: mode=${mode} order=${order?.order.length ?? 0}`,
      );
    }
  }

  const last = resume?.track ?? null;
  const picked = pickResume(
    last,
    music.persistData.playlists ?? [],
    music.persistData.playSongIndex,
  );
  if (!last || !picked) return;
  const { index, position, duration } = picked;
  if (!music.commitPlaySongIndex(index, { currentTime: position, duration })) return;
  // The song watcher, fired by an index move, may reset the clock; re-apply.
  music.setPlaySongTime({ currentTime: position, duration });
  logNative(
    "info",
    `[NativeSessionAdopt] resuming backend's last track ${trackIdentityKey(last.identity)} ` +
      `@ index ${index}, ${position.toFixed(1)}s (saved ${new Date(last.savedAt).toISOString()})`,
  );
};

/**
 * Catches the queue up with the backend, before the playing track is looked for in it. The backend
 * owns the random permutation, and a notification press while the page was away may have changed
 * the mode or the order under the persisted queue.
 */
const catchUpQueue = (snapshot: NativeSessionSnapshot): void => {
  const { manifestRevision, playMode, order, shuffleId, orderGeneration } = snapshot;
  if (manifestRevision <= 0) {
    // A process that has seen no frontend: its mode is a default, not a choice. It takes the first
    // manifest as it is, so whatever queue we publish (this one, or the last session's adopted
    // later) is already its order.
    if (orderGeneration !== undefined) setOrderBase(orderGeneration);
    return;
  }
  const music = useMusicDataStore();
  if (playMode) music.adoptPlaySongMode(playMode, { backendOrdered: true });
  if (order?.length) {
    // Our queue is this order from here, so our first publish needs no stale-base answer.
    music.adoptBackendQueueOrder(order, manifestRevision, {
      force: true,
      shuffleId,
      orderGeneration,
    });
  }
};

/** The backend's track as a row of the queue, or null where there is nothing to attach to. */
const locateTrack = ({ hasTrack, identity, musicId }: NativeSessionSnapshot) => {
  if (!hasTrack || !identity || !musicId.startsWith(MUSIC_ID_PREFIX)) return null;
  const sourceUrl = musicId.slice(MUSIC_ID_PREFIX.length);
  const { playlists } = useMusicDataStore().persistData;
  if (!sourceUrl || !playlists?.length) return null;
  const index = findQueueIndex(playlists, identity);
  if (index < 0) {
    // The playlist was edited in another window, or storage rolled back. The normal start replaces
    // the track rather than adopting something the UI cannot describe.
    logNative(
      "warn",
      `[NativeSessionAdopt] backend track ${trackIdentityKey(identity)} not in the ` +
        `${playlists.length}-track queue; falling back to a normal start`,
    );
    return null;
  }
  const songId = Number(playlists[index]?.id);
  // A local id is negative; 0 is what a missing one coerces to.
  return Number.isFinite(songId) && songId !== 0 ? { index, songId, identity, sourceUrl } : null;
};

const knownSeconds = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);

/** Synchronous by design — see the caller. */
const adoptSnapshot = (snapshot: NativeSessionSnapshot): AdoptedBackendSession | null => {
  const music = useMusicDataStore();
  const { personalFm, isPlaying } = snapshot;
  // A page recreated mid-track (or mid-radio) starts from the phase it missed the edge for.
  if ((snapshot.hasTrack || personalFm) && snapshot.phase) {
    music.adoptBackendPlaybackPhase({
      phase: snapshot.phase,
      error: snapshot.phaseError,
      // Radio is the backend's to play; a track's intent waits for its adoption below.
      wantsPlaying: personalFm ? snapshot.wantsPlaying : undefined,
    });
  }
  if (snapshot.hasTrack) music.bufferedTime = snapshot.bufferedPosition ?? 0;

  // Keep our manifest counter ahead of the backend's even when we do not adopt:
  // a reload resets the in-memory counter, and publishing a revision the
  // backend already holds would be rejected for the rest of the session.
  reconcileNativeManifestRevision(snapshot.manifestRevision);
  if (personalFm) adoptNativePersonalFm(personalFm);
  logNative(
    "info",
    `[NativeSessionAdopt] snapshot rev=${snapshot.manifestRevision} hasTrack=${snapshot.hasTrack} ` +
      `identity=${trackIdentityKey(snapshot.identity)} mode=${snapshot.playMode} ` +
      `order=${snapshot.order?.length ?? 0} store(mode=${music.persistData.playSongMode}, ` +
      `index=${music.persistData.playSongIndex})`,
  );
  if (!personalFm && !snapshot.roomPlaylist) catchUpQueue(snapshot);

  // A room clear is published as its stop enters the FIFO. A hello in between
  // can still carry the retired track.
  if (snapshot.roomPlaylist?.tracks?.length === 0) return null;
  const track = locateTrack(snapshot);
  if (!track) return null;
  const { index, songId, identity, sourceUrl } = track;
  const duration = knownSeconds(snapshot.duration);
  const position = knownSeconds(snapshot.position);

  // Move the cursor and the clock together. `commitPlaySongIndex` also writes
  // `persistData.playSongIndex` and the resume snapshot, so a *second* reload
  // starts from the adopted track rather than the original stale one.
  if (!music.commitPlaySongIndex(index, { currentTime: position, duration })) return null;
  music.playingSongId = songId;
  // Moving the index fires the Player's `flush: "sync"` song watcher, which
  // resets the clock for what it believes is a track change. Re-apply after it
  // so the UI shows the live position instead of 0 until the first sync event.
  music.setPlaySongTime({ currentTime: position, duration });
  music.adoptBackendPlaybackPhase({
    phase: snapshot.phase ?? (isPlaying ? "playing" : "paused"),
    error: snapshot.phaseError,
    wantsPlaying: snapshot.wantsPlaying ?? isPlaying,
  });
  logNative(
    "info",
    `[NativeSessionAdopt] adopting ${trackIdentityKey(identity)} @ index ${index}, ` +
      `${position.toFixed(1)}s / ${duration.toFixed(1)}s, playing=${music.getPlayState}`,
  );
  return { songId, playlistIndex: index, identity, sourceUrl, position, duration, isPlaying };
};
