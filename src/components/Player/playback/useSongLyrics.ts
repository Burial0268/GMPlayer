import { nextTick, watch } from "vue";
import { musicStore, settingStore } from "@/store";
import type { SongData } from "@/store/musicTypes";
import { localLyricFor } from "@/utils/library/localLibrary";
import { parseLyricData } from "@/utils/LyricsProcessor";
import { localLyricPayload } from "@/utils/LyricsProcessor/localLyric";
import { lyricFetcher } from "@/utils/lyrics/fetcher";
import { broadcastPlayerLyrics } from "@/utils/tauri/player/communication";

/** What the parser needs to recognise a title line. */
const songInfo = (song: SongData) => ({
  name: song.name,
  artists: (song.artist ?? []).map((artist) => artist?.name).filter(Boolean),
});

const loadNeteaseLyrics = async (song: SongData) => {
  const music = musicStore();
  try {
    const { result, stale } = await lyricFetcher.fetchLyric(song.id, songInfo(song));
    if (stale) {
      console.log(`[Player] Lyric fetch for ${song.id} is stale, discarding`);
      return;
    }
    music.setPlaySongLyric(result);
  } catch (err) {
    console.error(`[Player] Failed to fetch lyric for ${song.id}:`, err);
    music.setPlaySongLyric(parseLyricData(null));
  }
  void nextTick(() => broadcastPlayerLyrics(true));
};

/**
 * Lyrics for a local file: an import, then the embedded tag, then a sibling `.lrc`/`.ttml` — plus the
 * stored translation and romanisation for whichever won.
 *
 * Never through `lyricFetcher`, which is keyed on a Netease song id: a negative local id would either
 * miss forever or collide with a real track.
 */
const loadLocalLyrics = async (song: SongData) => {
  const music = musicStore();
  // The user may have skipped on while the file was being read.
  const current = () => Number(music.getPlaySongData?.id) === Number(song.id);
  try {
    const lyric = await localLyricFor(String(song.local!.uri));
    if (!current()) return;
    music.setPlaySongLyric(parseLyricData(await localLyricPayload(lyric), songInfo(song)));
  } catch (err) {
    console.error("[Player] Failed to read local lyrics:", err);
    if (!current()) return;
    music.setPlaySongLyric(parseLyricData(null));
  }
  void nextTick(() => broadcastPlayerLyrics(true));
};

export const loadLyrics = (song: SongData): Promise<void> =>
  song.local?.uri ? loadLocalLyrics(song) : loadNeteaseLyrics(song);

/** The playing song's lyrics, apart from loading them with the song itself. */
export const useSongLyrics = () => {
  const music = musicStore();
  const setting = settingStore();

  // Queue emptied: no track is live any more, so let the lyric cache drop the processed-line graph it
  // keeps warm for the playing song. Not from `resetSongLyricState()`, which also fires on every
  // ordinary track switch, where the graph is about to be needed.
  watch(
    () => music.getPlaySongData?.id ?? null,
    (id) => {
      if (id === null) lyricFetcher.releaseDerived();
    },
  );

  // 切换 TTML 翻译语言：原文在 IndexedDB 里，重新取词只是重新解析一遍
  watch(
    () => [setting.lyricTranslationLanguage, setting.language],
    () => {
      const song = music.getPlaySongData;
      if (!song || song.local?.uri || music.songLyric.translationLanguages.length < 2) return;
      void loadLyrics(song);
    },
  );
};
