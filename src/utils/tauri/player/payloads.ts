/** What the main window tells the others: the song they show, its clock, lyrics and settings. */

import { toRaw } from "vue";
import { musicStore, settingStore, siteStore } from "@/store";
import type { SongData } from "@/store/musicTypes";
import { getProcessedLyrics, resolveLyricStatus, type AMLLLine } from "@gmplayer/lyrics";
import { SoundManager } from "@/utils/AudioContext/sound/SoundManager";
import { isBackendSound, type ISound } from "@/utils/AudioContext/sound/types";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { applyAudioUiDelay } from "../audio/uiDelay";
import type {
  PlayerLyricPayload,
  PlayerSettingsPayload,
  PlayerStatePayload,
  PlayerTimePayload,
} from "./types";

/** The mix's incoming row while it is heard and not yet committed, or -1. */
export const mixTargetIndex = (): number => {
  const music = musicStore();
  return music.autoMixState.phase === "crossfading" ? music.getCrossfadeTargetIndex : -1;
};

/** The sound of the song the store names. While that one still loads, the last one's is current. */
const liveSound = (): ISound | null => {
  const sound = SoundManager.getCurrentSound();
  if (!sound?.playing()) return null;
  return SoundManager.isCurrentSoundForSong(sound, musicStore().getPlaySongData?.id) ? sound : null;
};

/**
 * Where the song is at this moment. The store's time is as old as the page's last timer, up to a
 * second in a hidden page and a minute in one hidden for long, and these payloads go out as the
 * time now (`sentAt`): the window told it went back by as much.
 */
const positionNow = (): number => {
  const { currentTime, duration } = musicStore().getPlaySongTime;
  const sound = liveSound();
  return sound ? applyAudioUiDelay(sound.position, duration) : currentTime || 0;
};

/** Whether it moves on from there. `getPlayState` is what is wanted, also while nothing is heard. */
const isRunning = (): boolean => {
  const sound = liveSound();
  return musicStore().getPlayState && !!sound && !(isBackendSound(sound) && sound.isBuffering());
};

interface ShownTrack {
  song: SongData | undefined;
  currentTime: number;
  duration: number;
  mixing: boolean;
}

/**
 * The song the other windows show. An AutoMix's incoming song takes over as soon as it is heard,
 * as Apple Music's crossfade switches Now Playing, though the store names it only once the mix has
 * ended; its clock is the outgoing one shifted to where the backend made it enter.
 */
export const shownTrack = (): ShownTrack => {
  const music = musicStore();
  const currentTime = positionNow();
  const target = mixTargetIndex();
  if (target < 0) {
    const duration = music.getPlaySongTime?.duration || 0;
    return { song: music.getPlaySongData, currentTime, duration, mixing: false };
  }
  const { incomingTimeOffset, incomingDuration } = music.autoMixState;
  return {
    song: music.getPlaylists[target],
    // shortcut: A's clock shifted, so it stalls if A's audio ends before the fade does and the
    // commit's position corrects it; upgrade if the backend reports B's position during the mix.
    currentTime: Math.max(0, currentTime + incomingTimeOffset),
    duration: incomingDuration,
    mixing: true,
  };
};

export const statePayload = (): PlayerStatePayload => {
  const music = musicStore();
  const { song, currentTime, duration, mixing } = shownTrack();
  const artists = song?.artist ?? [];
  const picUrl = song?.album?.picUrl;
  // Without a cover an empty string, not the default image: that would paint a grey square over
  // what the window draws itself.
  const cover = (size: number) => (picUrl ? coverUrl(picUrl, size) : "");
  return {
    title: song?.name || "",
    artist: artists.map((artist) => artist.name).join(", "),
    artistList: artists.map(({ id, name }) => ({ id, name })),
    coverUrl: cover(128),
    coverUrlLarge: cover(512),
    songId: song?.id ?? null,
    isPlaying: music.getPlayState,
    isLoading: music.isLoadingSong,
    isLiked: song ? music.getSongIsLike(song.id) : false,
    accentColor: siteStore().songPicColor || "",
    currentTime,
    duration,
    volume: music.persistData.playVolume,
    playMode: music.persistData.playSongMode || "normal",
    mixing,
  };
};

let timeSeq = 0;

export const timePayload = (): Required<PlayerTimePayload> => {
  const music = musicStore();
  const { song, currentTime, duration } = shownTrack();
  timeSeq = (timeSeq + 1) >>> 0 || 1;
  return {
    currentTime,
    lyricIndex: music.playSongLyricIndex,
    duration,
    songId: song?.id ?? null,
    isPlaying: music.getPlayState,
    isRunning: isRunning(),
    seq: timeSeq,
    sentAt: Date.now(),
  };
};

export const lyricPayload = (): PlayerLyricPayload | null => {
  const music = musicStore();
  const song = music.getPlaySongData;
  const lyric = toRaw(music.songLyric);
  if (!song || !lyric) return null;
  // An AutoMix has the incoming song audible: the lyric windows show none rather than the outgoing
  // song's, like the main view.
  const status = music.autoMixHidesLyrics ? "loading" : resolveLyricStatus(lyric);
  const none = { lrc: [], amllLines: [], hasYrc: false, hasLrcTran: false, hasLrcRoma: false };
  if (status !== "lyrics") return { songId: song.id, status, ...none };
  let amllLines: AMLLLine[] = [];
  try {
    const { showYrc, showRoma, showTransl, showRuby } = settingStore();
    // The lyric keeps these lines itself, so asking again for the same settings costs nothing.
    amllLines = getProcessedLyrics(lyric, { showYrc, showRoma, showTransl, showRuby });
  } catch (err) {
    console.error("[PlayerCommunication] Failed to process lyrics for broadcast:", err);
  }
  const { lrc, hasYrc, hasLrcTran, hasLrcRoma } = lyric;
  return { songId: song.id, status, lrc, amllLines, hasYrc, hasLrcTran, hasLrcRoma };
};

export const settingsPayload = (): PlayerSettingsPayload => {
  const setting = settingStore();
  return {
    lyricTimeOffset: setting.lyricTimeOffset,
    lyricsFontSize: setting.lyricsFontSize,
    desktopLyricsFontSizeOffset: setting.desktopLyricsFontSizeOffset,
    lyricFont: setting.lyricFont,
    lyricFontWeight: setting.lyricFontWeight,
    lyricLetterSpacing: setting.lyricLetterSpacing,
    lyricLineHeight: setting.lyricLineHeight,
    lyricsBlur: setting.lyricsBlur,
    hidePassedLines: setting.hidePassedLines,
    lyricsBlock: setting.lyricsBlock,
    lyricsPosition: setting.lyricsPosition,
    showYrc: setting.showYrc,
    showYrcAnimation: setting.showYrcAnimation,
    showTransl: setting.showTransl,
    showRoma: setting.showRoma,
    springParams: setting.springParams,
  };
};
