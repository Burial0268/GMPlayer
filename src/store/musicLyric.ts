import { acceptHMRUpdate, defineStore } from "pinia";
import { shallowRef, ref } from "vue";
import { getLyricPresentationTimeSeconds } from "@/utils/tauri/audio/uiDelay";
import {
  getProcessedLyrics,
  hasRealLyrics,
  type LyricStatus,
  type ParsedLyricResult,
  type SongLyric,
} from "@gmplayer/lyrics";
import useSettingDataStore from "./settingData";

function createEmptySongLyric(status: LyricStatus = "loading"): SongLyric {
  return {
    status,
    lrc: [],
    yrc: [],
    lrcAMData: [],
    yrcAMData: [],
    hasTTML: false,
    translationLanguages: [],
    translationLanguage: "",
    ttml: [],
    hasLrcTran: false,
    hasLrcRoma: false,
    hasYrc: false,
    hasYrcTran: false,
    hasYrcRoma: false,
    processedLyrics: [],
    settingsHash: "",
  } as SongLyric;
}

function createInitialSongLyric(): SongLyric {
  return {
    ...createEmptySongLyric("loading"),
    hasLrcTran: true,
    hasLrcRoma: true,
    hasYrcTran: true,
    hasYrcRoma: true,
  };
}

export const useMusicLyricStore = defineStore("musicLyric", () => {
  // Lyric payloads are replaced wholesale per track and every consumer reads
  // them through toRaw()/identity watches. shallowRef keeps that contract while
  // skipping deep-Proxy wrapping of thousands of line/word objects per song.
  const songLyric = shallowRef<SongLyric>(createInitialSongLyric());
  const playSongLyricIndex = ref(-1);

  function resetSongLyricState() {
    songLyric.value = createEmptySongLyric("loading");
    playSongLyricIndex.value = -1;
  }

  function setPlaySongLyric(value: ParsedLyricResult) {
    const lyric = value as SongLyric;
    if (lyric.status !== "lyrics") playSongLyricIndex.value = -1;
    else {
      // With word times turned off, a song that has nothing else still shows its lines.
      if (!lyric.hasTTML && !lyric.lrcAMData.length) lyric.lrcAMData = [...lyric.yrcAMData];
      const { showYrc, showRoma, showTransl, showRuby } = useSettingDataStore();
      try {
        // Kept on the lyric, for whichever view shows it first.
        getProcessedLyrics(lyric, { showYrc, showRoma, showTransl, showRuby });
      } catch (error) {
        console.warn("[Lyrics] could not be prepared:", error);
      }
    }
    songLyric.value = lyric;
  }

  function syncCurrentLyricIndex(playbackCurrentTime: number) {
    if (!hasRealLyrics(songLyric.value)) {
      playSongLyricIndex.value = -1;
      return;
    }

    const settings = useSettingDataStore();
    const lyrics =
      !songLyric.value.hasYrc || !settings.showYrc ? songLyric.value.lrc : songLyric.value.yrc;

    if (!lyrics?.length) {
      playSongLyricIndex.value = -1;
      return;
    }

    let currentIndex = playSongLyricIndex.value;
    const offsetTime = getLyricPresentationTimeSeconds(
      playbackCurrentTime,
      settings.lyricTimeOffset ?? 0,
    );
    if (currentIndex > 0 && lyrics[currentIndex]?.time > offsetTime) currentIndex = -1;
    while (currentIndex < lyrics.length - 1 && lyrics[currentIndex + 1].time <= offsetTime) {
      currentIndex++;
    }
    playSongLyricIndex.value = currentIndex;
  }

  return {
    songLyric,
    playSongLyricIndex,
    resetSongLyricState,
    setPlaySongLyric,
    syncCurrentLyricIndex,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useMusicLyricStore, import.meta.hot));
}

export default useMusicLyricStore;
