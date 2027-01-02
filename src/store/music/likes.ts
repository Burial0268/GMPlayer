import { getLikelist, setLikeSong } from "@/api/user";
import { tGlobal } from "@/locale";
import { likedPlaylistId, notifyTrackInPlaylist } from "@/utils/library/playlistMutations";
import useLocalLibraryStore from "../localLibrary";
import type { MusicStore } from "../musicData";
import type { SongData } from "../musicTypes";
import { playbackEngine } from "../playbackEngine";
import useUserDataStore from "../userData";

type LikeTarget = number | SongData;

// The newest request or accepted like wins, and foreground refreshes are throttled.
let serial = 0;
let fetchedAt = 0;

/** Re-read the account's liked songs. Signed out, the list is emptied: hearts belong to an account. */
export const refreshLikeList = (music: MusicStore): void => {
  const user = useUserDataStore();
  const uid = user.userLogin ? user.userData.userId : undefined;
  const mine = ++serial;
  if (!uid) {
    music.persistData.likeList = [];
    music.likeSet = new Set();
    return;
  }
  getLikelist(uid)
    .then((res: any) => {
      // A slower answer for an earlier account (or an earlier refresh) must not win.
      if (mine !== serial || !Array.isArray(res?.ids)) return;
      fetchedAt = Date.now();
      music.persistData.likeList = res.ids;
      music.likeSet = new Set(res.ids);
      playbackEngine.publishSessionControls();
    })
    .catch((err) => console.warn("[likelist] refresh failed", err));
};

export const refreshLikeListIfStale = (music: MusicStore, maxAgeMs: number): void => {
  if (Date.now() - fetchedAt >= maxAgeMs) refreshLikeList(music);
};

const songIdOf = (target: LikeTarget): number =>
  Number(target && typeof target === "object" ? target.id : target);

/**
 * The locator for `id`, when it names a local file.
 *
 * Looks in the queue and the currently playing track, which is where every
 * id-only caller gets its ids from. A miss just means "treat it as a Netease
 * id", which is the correct default.
 */
const localSongRef = (music: MusicStore, id: number): string | null => {
  if (music.playingSongId === id) {
    const uri = music.getPlaySongData?.local?.uri;
    if (uri) return uri;
  }
  // Only local rows can have a non-positive id, so the scan is skipped
  // entirely for the overwhelmingly common Netease case.
  if (id > 0) return null;
  const match = music.persistData.playlists.find((song) => Number(song?.id) === id);
  return match?.local?.uri ?? null;
};

/**
 * The locator for a track, when it is a local file.
 *
 * Prefers a whole row, because a *library* row is not in the queue and an id
 * alone cannot be resolved to a path — hearts in the local song list would
 * all read "not liked" and a press would take the Netease path and demand a
 * login. Callers that only have an id (the player chrome, which is always
 * showing the current track) still work through the queue lookup.
 */
export const localKeyOf = (
  music: MusicStore,
  target: LikeTarget | null | undefined,
): string | null =>
  target && typeof target === "object"
    ? (target.local?.uri ?? null)
    : localSongRef(music, Number(target));

export const isLiked = (music: MusicStore, target: LikeTarget): boolean => {
  // A local file's like state is its own set, keyed on the file's locator.
  // It cannot live in `likeList`: login replaces that array wholesale from
  // `/likelist`, so a local entry would be erased at every sign-in — and the
  // symptom ("my local favourites disappeared after logging in") points at
  // the login code rather than at storage.
  const local = localKeyOf(music, target);
  if (local) return useLocalLibraryStore().isFavourite(local);
  return music.likeSet.has(songIdOf(target));
};

/**
 * A full song row for `id`, if the store happens to hold one.
 *
 * Only used to make a patched row appear complete straight away. A miss is
 * not a failure: the quiet reconcile that follows fetches the real row, so
 * the id alone is enough to get the count and the refetch right.
 */
const knownSong = (music: MusicStore, id: number): SongData | undefined => {
  const playing = music.getPlaySongData;
  if (music.playingSongId === id && playing?.id === id) return playing;
  return music.persistData.playlists.find((song) => song.id === id);
};

/** Puts `id` in the list and its index, or takes it out. Returns whether that changed anything. */
const writeLike = (music: MusicStore, id: number, like: boolean): boolean => {
  if (like === music.likeSet.has(id)) return false;
  const list = music.persistData.likeList;
  if (like) {
    list.push(id);
    music.likeSet.add(id);
  } else {
    const index = list.indexOf(id);
    if (index !== -1) list.splice(index, 1);
    music.likeSet.delete(id);
  }
  return true;
};

/**
 * Record a like state the account already has, without calling the API.
 *
 * Used when the *backend* performed the `/like` — the notification's heart
 * works with no WebView alive, so by the time the frontend hears about it the
 * call is done. Refetching the likelist to learn what we were just told would
 * be a second round trip; `changeLike` remains the path for a change the
 * frontend originates.
 */
export const applyLikeState = (music: MusicStore, id: number, like: boolean): void => {
  if (!writeLike(music, id, like)) return;
  // Supersede any in-flight likelist fetch that started before this backend write.
  serial++;
  // 我喜欢的音乐 gained or lost a track. The account write already happened —
  // in Rust, with the page possibly not even alive at the time — so this is
  // the only moment the rest of the UI can hear about it.
  notifyTrackInPlaylist(likedPlaylistId(), knownSong(music, id) ?? id, like);
};

const announce = (like: boolean, changed: boolean): void => {
  if (changed) $message.info(tGlobal(like ? "runtime.loveSong" : "runtime.loveSongRemove"));
  else if (like) $message.info(tGlobal("runtime.loveSongRepeat"));
};

/** The accepted write's effect on the list, or false when nothing changed or it was refused. */
const settleLike = (music: MusicStore, id: number, like: boolean, accepted: boolean): boolean => {
  if (!accepted) {
    $message.error(tGlobal(like ? "runtime.loveSongError" : "runtime.loveSongRemoveError"));
    return false;
  }
  // Read after the await: a likelist refresh may have replaced the list meanwhile, and
  // one still in flight may predate this write, so its answer is dropped.
  serial++;
  const changed = writeLike(music, id, like);
  announce(like, changed);
  return changed;
};

export const changeLike = async (
  music: MusicStore,
  target: LikeTarget,
  like: boolean,
): Promise<void> => {
  const id = songIdOf(target);
  // Local files first, and without a login check: a file on disk is not the
  // account's to authorize. Nothing here touches `persistData.likeList` or
  // sends a request — the set lives in Rust next to the library index, which
  // is why it survives logout and an account switch.
  const localKey = localKeyOf(music, target);
  if (localKey) {
    announce(like, await useLocalLibraryStore().setFavourite(localKey, like));
    // The OS session draws a heart for the playing track and derives it from
    // the same set, so it has to hear about the change.
    playbackEngine.publishSessionControls();
    return;
  }

  const user = useUserDataStore();
  if (!user.userLogin) {
    $message.error(tGlobal("runtime.needLogin"));
    return;
  }
  const uid = user.userData?.userId;
  // The user logged out or switched accounts while the write was in flight.
  const switched = () => !user.userLogin || user.userData?.userId !== uid;
  // Captured before the list is edited: on an un-like the row is about to be
  // dropped from the queue lookup this reads.
  const song = knownSong(music, id);
  let changed = false;
  try {
    const res = await setLikeSong(id, like);
    if (switched()) return;
    changed = settleLike(music, id, like, res.code === 200);
  } catch (error) {
    if (switched()) return;
    console.error(tGlobal("runtime.loveSongError"), error);
    $message.error(tGlobal("runtime.loveSongError"));
  }
  // The OS session renders a heart for the playing track, so it has to be
  // told when the list it reflects changed under it.
  playbackEngine.publishSessionControls();
  // Reported only for a change the account actually accepted — a refused
  // write must not move a row or a count, nor may a no-op ("already liked").
  if (changed) notifyTrackInPlaylist(likedPlaylistId(), song ?? id, like);
};
