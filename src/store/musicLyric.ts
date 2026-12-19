import { acceptHMRUpdate, defineStore } from "pinia";
import { shallowRef, ref } from "vue";
import { tGlobal } from "@/locale";
import { getLyricPresentationTimeSeconds } from "@/utils/tauri/audio/uiDelay";
import {
  hasRealLyrics,
  hasSongLyricLines,
  preprocessLyrics,
  type LyricStatus,
  type ParsedLrcLine,
  type ParsedYrcLine,
  type SongLyric,
} from "@/utils/LyricsProcessor";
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

  function setPlaySongLyric(value: any) {
    if (!value) {
      console.log("该歌曲暂无歌词");
      songLyric.value = createEmptySongLyric("none");
      playSongLyricIndex.value = -1;
      return;
    }

    try {
      if (value.hasTTML === undefined) value.hasTTML = false;
      if (value.ttml === undefined) value.ttml = [];
      if (!Array.isArray(value.lrc)) value.lrc = [];
      if (!Array.isArray(value.yrc)) value.yrc = [];

      if (value.lrc.length === 0 && value.yrc.length > 0) {
        value.lrc = value.yrc.map((yrcLine: ParsedYrcLine) => ({
          time: yrcLine.time,
          content: yrcLine.TextContent,
        }));
      }

      if (!value.status) {
        value.status = hasSongLyricLines(value) ? "lyrics" : "none";
      }

      // 纯音乐或无歌词不伪造占位 LRC/AMLL 行，保留真实状态与署名供各界面判断
      if (value.status !== "lyrics") {
        value.lrc = [];
        value.yrc = [];
        value.lrcAMData = [];
        value.yrcAMData = [];
        value.processedLyrics = [];
        value.settingsHash = "";
        playSongLyricIndex.value = -1;
        songLyric.value = value;
        return;
      }

      // TTML tracks resolve through processLyrics()'s canonical-TTML branch, so
      // synthesising lrcAMData for them would allocate an array nothing reads.
      const ttmlCanonical = value.hasTTML && value.ttml.length > 0;

      if (!ttmlCanonical && (!value.lrcAMData || value.lrcAMData.length === 0)) {
        if (value.yrcAMData && value.yrcAMData.length > 0) {
          console.log("使用yrcAMData作为lrcAMData的备用");
          value.lrcAMData = [...value.yrcAMData];
        } else {
          console.log("创建基本的lrcAMData数组");
          value.lrcAMData = value.lrc.map((line: ParsedLrcLine) => ({
            startTime: line.time * 1000,
            endTime: (line.time + 5) * 1000,
            words: [
              {
                word: line.content,
                startTime: line.time * 1000,
                endTime: (line.time + 5) * 1000,
              },
            ],
            translatedLyric: "",
            romanLyric: "",
            isBG: false,
            isDuet: false,
          }));
        }
      }

      console.time("预处理歌词");
      const settings = useSettingDataStore();
      try {
        preprocessLyrics(value, {
          showYrc: settings.showYrc,
          showRoma: settings.showRoma,
          showTransl: settings.showTransl,
          showRuby: settings.showRuby,
        });
        console.log("歌词数据预处理完成");
      } catch (error) {
        console.warn("歌词预处理出错，将使用原始数据:", error);
      }
      console.timeEnd("预处理歌词");

      songLyric.value = value;
    } catch (error) {
      $message.error(tGlobal("runtime.getLrcError"));
      console.error(tGlobal("runtime.getLrcError"), error);
      playSongLyricIndex.value = -1;
      songLyric.value = createEmptySongLyric("none");
    }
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
