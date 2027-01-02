import { nextTick } from "vue";
import { nextNativePersonalFm } from "@/utils/AudioContext/native/NativePersonalFm";
import { activeSound, SoundManager } from "@/utils/AudioContext/sound/SoundManager";
import { isTauri } from "@/utils/tauri/core/runtime";
import type { MusicStore } from "../musicData";
import { playbackEngine } from "../playbackEngine";
import { advanceFmToNext } from "./personalFm";
import { beginSongSwitch } from "./phase";
import { cancelHandoff } from "./queue";

const isLoaded = (songId: number | undefined): boolean =>
  !!activeSound.value && SoundManager.getSongId(activeSound.value) === Number(songId);

/** The queue still points at the same song, so no watcher loads it: ask for it. */
const reloadCurrent = (music: MusicStore): boolean => {
  const song = music.getPlaySongData;
  music.isLoadingSong = true;
  music.setPlayState(true);
  if (song && typeof window.$getPlaySongData === "function") void window.$getPlaySongData(song);
  return !!song;
};

/** The current song again, from its start. */
const replayCurrent = (music: MusicStore): boolean => {
  if (!isLoaded(music.getPlaySongData?.id)) return reloadCurrent(music);
  const sound = activeSound.value;
  playbackEngine.soundStop(sound);
  playbackEngine.fadePlayOrPause(sound, "play", music.persistData.playVolume);
  music.isLoadingSong = false;
  music.setPlayState(true);
  return true;
};

export const skip = (music: MusicStore, type: "next" | "prev"): boolean => {
  const { persistData } = music;
  if (isTauri() && persistData.personalFmMode) {
    if (type === "next") nextNativePersonalFm();
    return true;
  }
  // Cancel AutoMix crossfade on manual skip
  cancelHandoff();
  if (persistData.personalFmMode) {
    // FM 只往前走：从预取缓冲取下一首（无需现拉网络，这正是后台不卡死的前提）。
    // "prev" 在 FM 里没有意义，保持当前不动。
    return type === "prev" || advanceFmToNext(music);
  }
  const count = persistData.playlists.length;
  if (count === 0) {
    music.clearPlaylists();
    return false;
  }
  if (persistData.playSongMode === "single") {
    console.log("单曲循环模式");
    return replayCurrent(music);
  }
  // 随机模式也走下标：队列本身已经是打乱的（见 shuffleQueue）。
  // 这里再摇一次骰子会和后端 planner 的遍历打架，一轮之内还会重复。
  const moved = persistData.playSongIndex + (type === "next" ? 1 : -1);
  const index = moved < 0 ? count - 1 : moved >= count ? 0 : moved;
  if (index === persistData.playSongIndex) return replayCurrent(music);

  const fromId = music.getPlaySongData?.id;
  if (activeSound.value) playbackEngine.soundStop(activeSound.value);
  music.isLoadingSong = true;
  if (!music.commitPlaySongIndex(index)) {
    music.isLoadingSong = false;
    music.setPlayState(false);
    return false;
  }
  // 已经切换到下一首/上一首歌曲，先清空旧歌词，等待新歌词加载
  music.resetSongLyricState();
  beginSongSwitch(music, fromId);
  void nextTick().then(() => {
    if (persistData.playlists.length > 0) music.setPlayState(true);
  });
  return true;
};

export const playAt = (music: MusicStore, index: number): void => {
  const { persistData } = music;
  cancelHandoff();
  const song = persistData.playlists[index];
  if (!Number.isInteger(index) || index < 0 || index >= persistData.playlists.length) return;
  if (index === persistData.playSongIndex) {
    if (isLoaded(song?.id) && music.loadingStage !== "error") return;
    playbackEngine.stopActiveSound();
    reloadCurrent(music);
    return;
  }
  const fromId = music.getPlaySongData?.id;
  playbackEngine.stopActiveSound();
  music.commitPlaySongIndex(index);
  music.resetSongLyricState();
  beginSongSwitch(music, fromId);
  music.setPlayState(true);
};
