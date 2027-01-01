import { nextTick, watch, type Ref } from "vue";
import { listenTogetherStore, musicStore } from "@/store";
import type { SongData } from "@/store/musicTypes";
import {
  activeSound,
  fadePlayOrPause,
  getAutoMixEngine,
  setVolume,
  SoundManager,
} from "@/utils/AudioContext";
import { sendNativeFmPlaying } from "@/utils/AudioContext/native/NativePersonalFm";
import { isBackendSound } from "@/utils/AudioContext/sound/types";
import { isTauri } from "@/utils/tauri";
import { broadcastPlayerState, broadcastPlayerTime } from "@/utils/tauri/player/communication";

/** Makes the sound follow the store's play state and volume. */
export const usePlayStateSync = (
  bootAdopting: Ref<boolean>,
  loadNow: (song: SongData) => Promise<void>,
) => {
  const music = musicStore();
  const room = listenTogetherStore();

  const fadeTo = (playing: boolean) => {
    const sound = activeSound.value;
    if (!sound || sound.playing() === playing) return;
    fadePlayOrPause(sound, playing ? "play" : "pause", music.persistData.playVolume);
  };

  /** Something else than the sound decides now: personal FM's backend, or the lack of a song. */
  const isRefused = (playing: boolean): boolean => {
    const song = music.getPlaySongData;
    const songId = Number(song?.id);
    // `!== 0`, not `> 0`: a local file's id is a negative hash of its path.
    if (playing && (!Number.isFinite(songId) || songId === 0)) {
      music.setPlayState(false);
      return true;
    }
    const soundSongId = SoundManager.getSongId(activeSound.value);
    if (!playing || !activeSound.value || soundSongId === songId) return false;
    console.warn("[Player] Refusing to resume a sound bound to another song", {
      songId,
      soundSongId,
    });
    if (!music.isLoadingSong && song) {
      music.isLoadingSong = true;
      void loadNow(song);
    }
    return true;
  };

  /**
   * During an AutoMix the crossfade schedules the gain itself, and `fadePlayOrPause` would replace its
   * ramp with a fast 300 ms one. False when there is no crossfade to freeze or thaw any more.
   */
  const applyToCrossfade = (playing: boolean): boolean => {
    const autoMix = getAutoMixEngine();
    if (!autoMix.isCrossfading()) return false;
    if (!playing) return autoMix.pauseCrossfade();
    autoMix.resumeCrossfade();
    return autoMix.isCrossfading();
  };

  watch(
    () => music.persistData.playVolume,
    (volume) => {
      if (activeSound.value) setVolume(activeSound.value, volume);
    },
  );

  watch(
    () => music.getPlayState,
    async (playing) => {
      console.log(`[Player] Play state changed to: ${playing}`);
      if (bootAdopting.value) return;
      if (isTauri() && music.persistData.personalFmMode) {
        if (music.nativeFmSession?.desiredPlaying !== playing) sendNativeFmPlaying(playing);
        broadcastPlayerState();
        broadcastPlayerTime(true);
        return;
      }
      // A room phase can precede its queue row. Rust is already playing or paused.
      if (isTauri() && room.isInRoom && room.isProcessingRemoteCommand) {
        broadcastPlayerState();
        broadcastPlayerTime(true);
        return;
      }
      if (isRefused(playing)) return;

      const direct =
        isBackendSound(activeSound.value) &&
        !music.getTransportBlocked &&
        !getAutoMixEngine().isCrossfading();
      if (direct) fadeTo(playing);

      broadcastPlayerState();
      broadcastPlayerTime(true);
      // 一起听歌：发送播放状态同步（房主和房客均可）
      if (room.isInRoom && !room.isProcessingRemoteCommand) {
        room.sendPlayCommand(playing ? "PLAY" : "PAUSE");
      }
      if (direct) return;

      await nextTick();
      if (music.getPlayState !== playing || applyToCrossfade(playing)) return;
      if (!music.getTransportBlocked) fadeTo(playing);
    },
  );
};
