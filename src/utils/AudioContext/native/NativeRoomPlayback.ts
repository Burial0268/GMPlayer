import type { NativeRoomPlaylist, TrackIdentity } from "@gmplayer/audio-protocol";
import useListenTogetherStore from "@/store/listenTogether";
import useMusicDataStore from "@/store/musicData";
import { onBackendEvent } from "@/utils/tauri/audio/backendEvents";
import { activeSound } from "../sound/SoundManager";
import { isBackendSound } from "../sound/types";

interface RoomTrack {
  identity: TrackIdentity;
  sourceUrl: string;
  isPlaying: boolean;
}

/** An active controller takes TrackChanged itself. Joining or refilling an empty
 * room has no controller, and song_detail and the decoder may finish in either order. */
export const setupNativeRoomPlayback = (attach: (track: RoomTrack) => void) => {
  const room = useListenTogetherStore();
  const music = useMusicDataStore();
  let pending: (RoomTrack & { generation: number; localChange: number }) | null = null;
  let booting = true;
  let ownsBoot = false;

  const attachWhenReady = () => {
    if (booting || !pending) return;
    const sound = activeSound.value;
    if (
      !room.isInRoom ||
      room.roomSessionGeneration !== pending.generation ||
      room.localPlaybackCommandGeneration !== pending.localChange ||
      (isBackendSound(sound) && !sound.isDestroyed())
    ) {
      pending = null;
      return;
    }
    const track = pending;
    const { identity } = track;
    if (identity.provider !== "netease") return;
    const index = music.getPlaylists.findIndex((song) => String(song.id) === identity.id);
    if (index < 0) return;
    pending = null;
    room.mirroringNativePlaylist = true;
    try {
      if (!music.commitPlaySongIndex(index)) return;
      room.lastSyncedSongId = Number(identity.id);
      attach(track);
    } finally {
      room.mirroringNativePlaylist = false;
    }
  };

  const takeTrack = (
    identity: TrackIdentity | null | undefined,
    musicId: string,
    isPlaying: boolean,
  ) => {
    pending = null;
    if (!room.isInRoom || identity?.provider !== "netease" || !musicId.startsWith("local:")) return;
    const sourceUrl = musicId.slice("local:".length);
    if (!sourceUrl) return;
    pending = {
      identity,
      sourceUrl,
      isPlaying,
      generation: room.roomSessionGeneration,
      localChange: room.localPlaybackCommandGeneration,
    };
    attachWhenReady();
  };

  const adopt = (playlist?: NativeRoomPlaylist | null) => {
    if (!playlist || !room.adoptNativeRoomPlaylist(playlist)) return false;
    if (booting) ownsBoot = true;
    if (playlist.tracks?.length === 0) pending = null;
    attachWhenReady();
    return true;
  };
  const unsubscribe = [
    onBackendEvent("listenTogetherMultiChanged", ({ data }) => room.adoptMultiStatus(data.status)),
    onBackendEvent("listenTogetherPlaylistChanged", ({ data }) => {
      if (!data.playlist) pending = null;
      else adopt(data.playlist);
    }),
    onBackendEvent("hello", ({ data: { snapshot } }) => {
      // A resync supersedes any previously pending attach, even for a cleared room.
      pending = null;
      if (snapshot.personalFm || !adopt(snapshot.roomPlaylist)) return;
      if (snapshot.multiRoom) room.adoptMultiStatus(snapshot.multiRoom);
      if (snapshot.hasTrack && snapshot.roomPlaylist?.tracks?.length !== 0)
        takeTrack(snapshot.identity, snapshot.musicId, snapshot.isPlaying);
    }),
    onBackendEvent("trackChanged", ({ data }) => {
      if ((data.loadRequestId ?? null) === null)
        takeTrack(data.identity, data.musicId, data.isPlaying);
    }),
    onBackendEvent("audioPlayFinished", () => {
      pending = null;
    }),
  ];
  return {
    finishBoot(attached: boolean) {
      booting = false;
      if (attached) pending = null;
      const owned = ownsBoot || pending !== null;
      attachWhenReady();
      return owned;
    },
    dispose: () => unsubscribe.forEach((stop) => stop()),
  };
};
