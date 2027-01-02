import { watch } from "vue";
import { musicStore, settingStore } from "@/store";
import type { SongData } from "@/store/musicTypes";
import { localLyricFor } from "@/utils/library/localLibrary";
import { createEmptyLyricResult, parseLyricData } from "@gmplayer/lyrics";
import { localLyricPayload } from "@/utils/lyrics/localLyric";
import { lyricFetcher } from "@/utils/lyrics/fetcher";

/** What the parser needs to recognise a title line. */
const songInfo = (song: SongData) => ({
  name: song.name,
  artists: (song.artist ?? []).map((artist) => artist?.name).filter(Boolean),
});

/** Undefined when a newer request has taken this one's place. */
const neteaseLyrics = async (song: SongData) => {
  const { result, stale } = await lyricFetcher.fetchLyric(song.id, songInfo(song));
  return stale ? undefined : result;
};

/**
 * Lyrics for a local file: an import, then the embedded tag, then a sibling `.lrc`/`.ttml` — plus the
 * stored translation and romanisation for whichever won.
 *
 * Never through `lyricFetcher`, which is keyed on a Netease song id: a negative local id would either
 * miss forever or collide with a real track.
 */
const localLyrics = async (song: SongData) => {
  const lyric = await localLyricFor(String(song.local!.uri));
  return parseLyricData(await localLyricPayload(lyric), songInfo(song));
};

export const loadLyrics = async (song: SongData): Promise<void> => {
  const music = musicStore();
  // The user may have skipped on in the meantime.
  const isCurrent = () => Number(music.getPlaySongData?.id) === Number(song.id);
  try {
    const result = await (song.local?.uri ? localLyrics(song) : neteaseLyrics(song));
    if (result && isCurrent()) music.setPlaySongLyric(result);
  } catch (err) {
    console.error(`[Player] Failed to load the lyrics of ${song.id}:`, err);
    if (isCurrent()) music.setPlaySongLyric(createEmptyLyricResult("failed"));
  }
};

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
