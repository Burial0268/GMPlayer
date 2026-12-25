import useMusicDataStore, { type MusicStore } from "@/store/musicData";
import type { SongData } from "@/store/musicTypes";
import { applyGlobalCoverPalette } from "@/utils/color/coverPalette";
import { getAudioPreloader } from "../AudioPreloader";
import { publishNativeManifest } from "../native/NativeManifestPublisher";
import { toTrackDisplay } from "../native/manifestEntries";
import { prefillNativeQueue } from "../native/NativeQueuePrefill";
import { syncNativeResolverConfig } from "../native/NativeResolverConfigSync";
import { publishSessionControls } from "../native/NativeSessionControlsSync";
import type { ISound } from "../sound/types";
import type { TrackDisplay } from "@gmplayer/audio-protocol";
import { startAnalysis, stopAnalysis, syncBackendAnalysis } from "./analysisLoop";
import { startClock, stopClock } from "./clock";

/** 更新取色。A song without a cover gets the fallback colours. */
export const applyCover = (song: SongData): void => {
  applyGlobalCoverPalette(song.album.picUrl).catch((err) => console.error("取色出错", err));
};

/** 写入播放历史，并把页面标题换成这首歌。 */
export const recordPlay = (music: MusicStore, song: SongData | undefined): void => {
  if (!song) return;
  music.setPlayHistory(song);
  document.title = [song.name, song.artist?.[0]?.name, import.meta.env.VITE_SITE_TITLE]
    .filter(Boolean)
    .join(" - ");
};

/** The page's clock and analysis follow `sound` from now on. */
export const followSound = (sound: ISound, music: MusicStore): void => {
  startClock(sound, music);
  syncBackendAnalysis(sound);
  startAnalysis(sound);
};

/** No audio flows: park the clock, and the per-frame analysis loop instead of polling it. */
export const unfollowSound = (): void => {
  stopClock();
  stopAnalysis();
};

/**
 * What the backend needs to go on without the page: the queue, how to resolve its URLs, and the
 * play mode and heart its OS session shows. The heart is per track — the backend cleared it on
 * load precisely so a stale `true` cannot survive into a song the user never liked.
 */
export const publishToBackend = (): void => {
  syncNativeResolverConfig();
  publishNativeManifest();
  publishSessionControls({ force: true });
};

/** Hands the queue over; the bounded window is the fallback for when no manifest is published. */
export const handOverQueue = (): void => {
  publishToBackend();
  void prefillNativeQueue();
};

/** 预加载下一首（浏览器自己播放时；后端自己取）。 */
export const preloadNext = (music: MusicStore): void => {
  getAudioPreloader().preloadNext();
  music.preloadUpcomingSongs();
};

/**
 * Display metadata for a song id, looked up from the store: the authoritative copy, and every
 * caller already has the id. `undefined` when the song is not in the current list, which is the
 * correct "nothing to say" signal for the backend.
 */
export const displayForSongId = (songId?: number | null): TrackDisplay | undefined => {
  if (songId === null || songId === undefined) return undefined;
  const list = useMusicDataStore().persistData.playlists;
  const song = list.find((item) => Number(item?.id) === Number(songId));
  return song ? toTrackDisplay(song) : undefined;
};
