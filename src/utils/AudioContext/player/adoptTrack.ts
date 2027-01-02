import type { TrackIdentity } from "@gmplayer/audio-protocol";
import useMusicDataStore, { type MusicStore } from "@/store/musicData";
import useListenTogetherStore from "@/store/listenTogether";
import type { SongData } from "@/store/musicTypes";
import { isNativeAudioBackendAvailable } from "../../tauri/audio/backendRuntime";
import { logNative } from "../../tauri/core/nativeLog";
import { isTauri } from "../../tauri/core/runtime";
import { getAutoMixEngine } from "../AutoMix/AutoMixEngine";
import { trackAdoption } from "../AutoMix/trackAdoption";
import { findQueueIndex, rowMatches } from "../native/LastBackendSession";
import { getNativeQueueRegistryEntry } from "../native/NativeQueuePrefill";
import { NativeRustSound } from "../sound/NativeRustSound";
import { activeSound, SoundManager } from "../sound/SoundManager";
import {
  isBackendSound,
  type BackendSound,
  type BackendTrackChange,
  type ISound,
} from "../sound/types";
import { beginNativeAdvanceHold } from "./advanceHold";
import {
  applyCover,
  displayForSongId,
  followSound,
  handOverQueue,
  recordPlay,
  unfollowSound,
} from "./current";
import { scheduleListenReport } from "./listenReport";
import { updateMediaSession } from "./mediaSession";
import { checkpointPosition } from "./position";

const IS_DEV = import.meta.env?.DEV ?? false;

const labelOf = (identity: TrackIdentity | null | undefined): string => {
  if (!identity) return "none";
  return identity.provider === "netease" ? `netease:${identity.id}` : `local:${identity.path}`;
};

const songIdOrNull = (songId: number): number | null =>
  Number.isFinite(songId) && songId !== 0 ? songId : null;

// A cover-less song keeps the colours of the one it was mixed out of.
const applyCoverIfAny = (song: SongData | undefined): void => {
  if (song?.album?.picUrl) applyCover(song);
};

/**
 * The backend moved to a song the queue no longer has: it was deleted while AutoMix was
 * handing over to it. Adopting the reported index would label its successor as playing.
 * Load that successor instead, without the native-advance hold, so the audio follows the
 * queue; Player's watcher cancels the handoff on the way.
 */
const loadSuccessor = (music: MusicStore, change: BackendTrackChange): void => {
  const { playlists } = music.persistData;
  const successor = change.playlistIndex % playlists.length;
  logNative(
    "warn",
    `[nativeAdvance] backend moved to ${labelOf(change.identity)}, which is no longer queued; ` +
      `loading index ${successor} (song ${playlists[successor]?.id}) instead`,
  );
  music.commitPlaySongIndex(successor);
  music.resetSongLyricState();
};

let backendTrackAdoptionGeneration = 0;

/**
 * The row the backend's track has in the queue; -1 when the queue no longer has it.
 *
 * When the native planner drives the advance it resolves the source URL in
 * Rust, so `change.musicId` (`local:<url>`) can never be found in the JS
 * prefill registry — which left the backend's index as the only,
 * unverified key. Any drift between the manifest revision the backend is
 * advancing on and the current store playlist (edits, random reshuffle)
 * then surfaces as "displayed song is not the playing song", and it
 * accumulates over a long session. Identity always wins over index.
 */
const rowOf = (music: MusicStore, change: BackendTrackChange): number => {
  const { playlists, personalFmMode, playSongIndex, playSongMode } = music.persistData;
  const { identity, playlistIndex } = change;
  // The AutoMix target explains a backend change only during that handoff: consulted always, it
  // turned a manual skip from the notification into "the AutoMix target" (logged: reported 7,
  // resolved 2). Identity below rescued Netease tracks, not local ones.
  const target = getAutoMixEngine().resolveHandoffTargetIndex(playlistIndex);
  let index = target >= 0 ? target : playlistIndex;

  if (identity && !rowMatches(playlists[index], identity)) {
    const found = findQueueIndex(playlists, identity);
    if (found < 0 && !personalFmMode) return -1;
    if (found >= 0) {
      // Rare, and exactly the symptom being hunted: the store and the backend
      // named different tracks. Worth a line in the log of a release build.
      logNative(
        "warn",
        `[nativeAdvance] index ${index} disagreed with backend identity ${labelOf(identity)}; ` +
          `corrected to ${found} (store index ${playSongIndex}, ` +
          `reported index ${playlistIndex}, mode ${playSongMode})`,
      );
      index = found;
    }
  }

  // The same check for a track the prefill window named: if the playlist was edited while the
  // backend advanced, the index may point at a different song.
  const prefilled = getNativeQueueRegistryEntry(change.musicId);
  if (prefilled && playlists[index]?.id !== prefilled.songId) {
    const found = playlists.findIndex((song) => song.id === prefilled.songId);
    if (found >= 0) index = found;
  }
  return index;
};

/**
 * Adopt a backend-initiated track change into the store. Subscribed to the
 * sound's `trackchange`, which fires once per change with the whole snapshot.
 */
export const adoptBackendTrack = (sound: BackendSound, change: BackendTrackChange): void => {
  const generation = ++backendTrackAdoptionGeneration;
  const music = useMusicDataStore();
  if (SoundManager.getCurrentSound() !== sound) return;
  if (!Number.isInteger(change.playlistIndex) || change.playlistIndex < 0) return;

  let index = rowOf(music, change);
  if (index < 0) {
    const room = isTauri() ? useListenTogetherStore() : null;
    const songId = change.identity?.provider === "netease" ? Number(change.identity.id) : NaN;
    if (room?.isInRoom && Number.isSafeInteger(songId) && songId > 0) {
      // TrackChanged can precede the room rows. A local successor would replace
      // the track Rust just loaded.
      const session = room.roomSessionGeneration;
      void room
        .locateRemoteSong(songId)
        .then((row) => {
          if (
            row < 0 ||
            session !== room.roomSessionGeneration ||
            generation !== backendTrackAdoptionGeneration ||
            SoundManager.getCurrentSound() !== sound ||
            sound.isDestroyed() ||
            !room.isInRoom ||
            !sound.isCurrentTrack(change.identity!)
          ) {
            return;
          }
          index = rowOf(music, change);
          if (index >= 0) {
            adoptBackendTrackAtIndex(music, sound, change, index);
          } else {
            logNative(
              "warn",
              `[nativeAdvance] room track ${labelOf(change.identity)} is still absent after refresh`,
            );
          }
        })
        .catch((error) => {
          logNative("warn", `[nativeAdvance] room track refresh failed: ${String(error)}`);
        });
      return;
    }
    loadSuccessor(music, change);
    return;
  }
  adoptBackendTrackAtIndex(music, sound, change, index);
};

const adoptBackendTrackAtIndex = (
  music: MusicStore,
  sound: BackendSound,
  change: BackendTrackChange,
  index: number,
): void => {
  const { playlists } = music.persistData;
  if (index >= playlists.length) return;

  // Shield the adopted song from the debounced watcher's teardown/recreate.
  const songId = playlists[index]?.id;
  const room = isTauri() ? useListenTogetherStore() : null;
  if (room?.isInRoom && songId) room.lastSyncedSongId = songId;
  beginNativeAdvanceHold(songId);
  // Move the manager's song binding *before* `commitPlaySongIndex`: Player's
  // song watcher is `flush: "sync"`, and any pause/resume landing inside it
  // must already see this sound as bound to the adopted track.
  SoundManager.setCurrentSongId(songId, sound);
  logNative(
    "info",
    `[nativeAdvance] adopting index ${index} (song ${songId}), ` +
      `store was at ${music.persistData.playSongIndex}, reported ${change.playlistIndex}, ` +
      `identity ${labelOf(change.identity)}`,
  );

  const { position, duration } = change;
  const time =
    typeof position === "number" && position >= 0 && typeof duration === "number" && duration > 0
      ? { currentTime: position, duration }
      : undefined;
  if (music.persistData.playSongIndex !== index) {
    // The native room poll already sent this track to the backend. The
    // synchronous song watcher would otherwise publish the same GOTO back to
    // the room while adopting the backend's TrackChanged event.
    const suppressRoomEcho = !!room?.isInRoom;
    const wasProcessing = room?.isProcessingRemoteCommand ?? false;
    if (suppressRoomEcho) room!.isProcessingRemoteCommand = true;
    try {
      music.commitPlaySongIndex(index, time);
    } finally {
      if (suppressRoomEcho) room!.isProcessingRemoteCommand = wasProcessing;
    }
    music.resetSongLyricState();
  } else if (time) {
    music.setPlaySongTime(time);
  }

  void syncBackendTrack(sound);
  scheduleListenReport("native-automix");
};

let syncGeneration = 0;

/**
 * Sync frontend state after the native backend has promoted its prepared deck.
 * This intentionally does not register sound event handlers because the
 * NativeRustSound instance is still the same backend controller.
 */
const syncBackendTrack = async (sound: ISound): Promise<void> => {
  const mine = ++syncGeneration;
  const music = useMusicDataStore();
  const songId = Number(music.getPlaySongData?.id);
  // Before the await: the store already names this song, and a pause or resume
  // landing in between must not read the sound as bound to the previous one.
  SoundManager.setCurrentSongId(songId, sound);
  if (isBackendSound(sound)) await sound.requestStatusSync();

  // Bail if another track change, unload, or song switch superseded this sync
  // while `requestStatusSync` was in flight.
  if (
    mine !== syncGeneration ||
    SoundManager.getCurrentSound() !== sound ||
    (isBackendSound(sound) && sound.isDestroyed()) ||
    Number(music.getPlaySongData?.id) !== songId
  ) {
    return;
  }

  unfollowSound();
  music.playingSongId = songIdOrNull(songId);
  // On Tauri the backend's phase already carried the play state of the track it
  // advanced to. The WASM backend has none: reflect the sound's (a pause that
  // landed during `requestStatusSync` must stay paused, not be overwritten).
  const isPlaying = music.nativeFmSession ? music.nativeFmSession.desiredPlaying : sound.playing();
  if (!isTauri()) music.setPlayState(isPlaying);
  music.settleLoading();
  music.setPlaySongTime({ currentTime: sound.position || 0, duration: sound.duration() });
  const song = music.getPlaySongData;
  applyCoverIfAny(song);
  if (isPlaying) {
    followSound(sound, music);
    recordPlay(music, song);
  } else {
    window.$setSiteTitle("");
  }
  updateMediaSession(music);
  handOverQueue();

  // Re-arm AutoMix on the track that is now playing. A JS-driven load does
  // this in its play handler; this funnel is the *backend*-driven equivalent
  // and used to skip it, which left the state machine holding the previous
  // track's prepared transition. Non-destructive on purpose: it resets to idle
  // and re-prepares against the new track, superseding the stale plan. It must
  // NOT be a `cancelCrossfade()` — that tears down a transition, and on the
  // path where one has just committed it unloads the sound that is playing and
  // makes the retired one current again, which is a hard stall.
  // Internally a no-op while a real crossfade is completing.
  if (songIdOrNull(songId) !== null) getAutoMixEngine().onTrackStarted(sound, songId);
};

/**
 * Adopt an incoming sound created by AutoMix: it plays already, and what `createSound` does for
 * any other sound happens here, the event handlers included.
 */
const adoptIncomingSound = (sound: ISound): void => {
  const music = useMusicDataStore();
  const songId = Number(music.getPlaySongData?.id);
  SoundManager.setCurrentSongId(songId, sound);
  music.playingSongId = songIdOrNull(songId);

  unfollowSound();
  music.setPlayState(true);
  music.isLoadingSong = false;
  scheduleListenReport("automix-adopt");
  // The song watcher does not reset the time during a crossfade (that showed a length of 0), so
  // the outgoing song's would stay without this.
  music.setPlaySongTime({ currentTime: sound.position || 0, duration: sound.duration() });
  const song = music.getPlaySongData;
  applyCoverIfAny(song);
  followSound(sound, music);
  updateMediaSession(music);
  recordPlay(music, song);

  // If this sound is no longer the active player, its events are nobody's.
  const whileActive = (handle: () => void) => () => {
    if (!activeSound.value || activeSound.value === sound) handle();
  };
  sound.on(
    "pause",
    whileActive(() => {
      if (getAutoMixEngine().isCrossfading()) return;
      checkpointPosition(sound, music);
      unfollowSound();
      music.setPlayState(false);
      window.$setSiteTitle("");
    }),
  );
  sound.on(
    "play",
    whileActive(() => {
      music.setPlayState(true);
      followSound(sound, music);
    }),
  );
  sound.on(
    "end",
    whileActive(() => {
      unfollowSound();
      if (!getAutoMixEngine().isCrossfading()) music.setPlaySongIndex("next", "ended");
    }),
  );
  sound.on("loaderror", () => music.setPlayState(false));
  sound.on("playerror", () => music.setPlayState(false));
};

const handOffToBackend = async (
  current: ISound,
  sourceUrl: string | null | undefined,
): Promise<boolean> => {
  if (!sourceUrl || !isNativeAudioBackendAvailable()) return false;
  if (isBackendSound(current) || !current.playing()) return false;

  const music = useMusicDataStore();
  const position = Math.max(0, current.position || 0);
  const sound = new NativeRustSound(sourceUrl, displayForSongId(music.playingSongId));
  try {
    await sound.load(position);
    if (SoundManager.getCurrentSound() !== current) {
      sound.unload();
      return false;
    }
    sound.seekTo(Math.max(0, current.position || position));
    sound.setVolume(music.persistData.playVolume);
    SoundManager.setCurrentSound(sound, music.getPlaySongData?.id);
    adoptIncomingSound(sound);
    sound.play();
    current.stop();
    current.unload();
    return true;
  } catch (err) {
    sound.unload();
    SoundManager.setCurrentSound(current, music.getPlaySongData?.id);
    if (IS_DEV) console.warn("[AutoMix handoff] Native backend restore failed", err);
    return false;
  }
};

Object.assign(trackAdoption, { adoptIncomingSound, syncBackendTrack, handOffToBackend });
