/**
 * Lyric service: fetching and choosing a source; parsing is `@gmplayer/lyrics`.
 * 歌词服务 - 歌词获取与处理
 */

import type { LyricLine as AMLLLine } from "@applemusic-like-lyrics/lyric";
import useSettingDataStore from "@/store/settingData";
import request from "@/utils/ncm/request";
import type { RawLyricData } from "@gmplayer/lyrics";
import { ttmlCreditsOf } from "@gmplayer/lyrics/parser/ttmlCredits";
import { parseTTMLForLanguage } from "@gmplayer/lyrics/parser/ttmlLanguage";
import {
  detectLrcTimestampMode,
  formatLrcTime,
  parseFirstLrcTimestamp,
  stripLrcTimestampTags,
} from "@gmplayer/lyrics/timeUtils";
import { getCachedTTML, setCachedTTML } from "./ttmlCache";

const fetchNeteaseLyric = async (id: number): Promise<RawLyricData | null> => {
  try {
    const answer: RawLyricData | null = await request({
      method: "GET",
      hiddenBar: true,
      url: "/lyric/new",
      params: { id },
    });
    if (answer?.lrc || answer?.tlyric || answer?.yrc)
      return { ...answer, code: answer.code ?? 200 };
    if (answer?.code === 200) return answer;
    // A summary, not the response: a retained console reference pins the whole payload for every
    // failed track once devtools is open.
    console.warn(`[LyricService] no lyric from Netease (id: ${id}, code: ${answer?.code})`);
  } catch (error) {
    console.error("[LyricService] Netease lyric request failed:", error);
  }
  return null;
};

/** Mirrors of the AMLL TTML DB: word-timed lyrics, better than Netease's own. */
const TTML_MIRRORS = [
  "https://amll-ttml-db.gbclstudio.cn/ncm-lyrics/{id}.ttml",
  "https://amlldb.bikonoo.com/ncm-lyrics/{id}.ttml",
  "https://raw.githubusercontent.com/amll-dev/amll-ttml-db/refs/heads/main/ncm-lyrics/{id}.ttml",
  "https://amll.mirror.dimeta.top/api/db/ncm-lyrics/{id}.ttml",
];
const MIRROR_TIMEOUT_MS = 8000;

/**
 * The file from the first mirror that has it. `isAbsent` only when every mirror answered and none
 * had it: a timeout or a network error says nothing about the library.
 */
const downloadTTML = async (id: number): Promise<{ content: string | null; isAbsent: boolean }> => {
  let isAbsent = true;
  for (const mirror of TTML_MIRRORS) {
    const url = mirror.replace("{id}", String(id));
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), MIRROR_TIMEOUT_MS);
    try {
      const response = await fetch(url, { signal: abort.signal });
      clearTimeout(timeout);
      if (response.ok) {
        const content = await response.text();
        if (content.includes("<tt")) return { content, isAbsent: false };
      } else if (response.status !== 404) isAbsent = false;
      console.log(`[LyricService] no TTML for ${id} (HTTP ${response.status}): ${url}`);
    } catch (error) {
      isAbsent = false;
      console.log(`[LyricService] TTML mirror failed for ${id}: ${url}`, error);
    }
  }
  return { content: null, isAbsent };
};

/** IndexedDB 命中且新鲜就不上网；失败时用过期内容兜底，查不到的记负缓存 */
const loadTTML = async (id: number): Promise<string | null> => {
  const cached = await getCachedTTML(id);
  if (cached?.fresh) return cached.content;
  const { content, isAbsent } = await downloadTTML(id);
  if (content || isAbsent) void setCachedTTML(id, content);
  return content ?? cached?.content ?? null;
};

/** 逐字音译拼回整行，供只读行级音译的界面使用；渲染仍用逐字的那份 */
const lineRoma = (line: AMLLLine): string =>
  line.romanLyric ||
  line.words
    .map(({ romanWord }) => romanWord ?? "")
    .join(" ")
    .trim();

const fetchRepositoryLyric = async (id: number): Promise<RawLyricData | null> => {
  try {
    const content = await loadTTML(id);
    if (!content) return null;
    const { language, lyricTranslationLanguage } = useSettingDataStore();
    const { lyric, translationLanguages, translationLanguage } = parseTTMLForLanguage(
      content,
      language,
      lyricTranslationLanguage,
    );
    // 行级 LRC，以及 TTML 自带的翻译/音译：接到 tlyric / romalrc，和网易云来源走同一条路径
    const sung = lyric.lines.filter((line) => line.words?.length);
    const toLrc = (textOf: (line: AMLLLine) => string): string =>
      sung
        .map((line) => [formatLrcTime(line.words[0].startTime), textOf(line)])
        .map(([time, text]) => (text ? `[${time}]${text}\n` : ""))
        .join("");
    const lrc = toLrc((line) => line.words.map(({ word }) => word).join(""));
    if (!lrc) return null;
    return {
      code: 200,
      lrc: { lyric: lrc },
      tlyric: { lyric: toLrc((line) => line.translatedLyric) },
      romalrc: { lyric: toLrc(lineRoma) },
      hasTTML: true,
      ttml: lyric.lines,
      credits: ttmlCreditsOf(lyric.metadata),
      meta: { source: "repository", translationLanguages, translationLanguage },
    };
  } catch (error) {
    console.error(`[LyricService] TTML of ${id} could not be read:`, error);
    return null;
  }
};

interface TimedText {
  time: number;
  text: string;
}

const readLrc = (lrc: string): TimedText[] => {
  const mode = detectLrcTimestampMode(lrc);
  return lrc.split("\n").flatMap((line) => {
    const stamp = parseFirstLrcTimestamp(line, mode);
    const text = stripLrcTimestampTags(line).trim();
    return stamp && text && !line.slice(0, stamp.index).trim()
      ? [{ time: stamp.timeMs, text }]
      : [];
  });
};

const nearestTo = (time: number, times: number[]): number =>
  times.reduce((best, each) => (Math.abs(each - time) < Math.abs(best - time) ? each : best));

/**
 * Gives a translation or romanisation the times of the lyric's own lines: one by one where there
 * are as many, else each the nearest.
 */
const alignTo = (times: number[], lrc: string): string => {
  const lines = readLrc(lrc).sort((a, b) => a.time - b.time);
  if (!times.length || !lines.length) return lrc;
  const oneByOne = lines.length === times.length;
  return lines
    .map(({ time, text }, i) => [oneByOne ? times[i] : nearestTo(time, times), text] as const)
    .map(([time, text]) => `[${formatLrcTime(time)}]${text}\n`)
    .join("");
};

/** A song's lyric, from the TTML repository first if asked, or null if there is none. */
export const fetchLyric = async (id: number, useTTMLRepo = false): Promise<RawLyricData | null> => {
  const answer =
    (useTTMLRepo ? await fetchRepositoryLyric(id) : null) ?? (await fetchNeteaseLyric(id));
  if (!answer?.lrc?.lyric) return answer;
  const times = [...new Set(readLrc(answer.lrc.lyric).map(({ time }) => time))].sort(
    (a, b) => a - b,
  );
  const align = (part: RawLyricData["tlyric"]) =>
    part?.lyric ? { ...part, lyric: alignTo(times, part.lyric) } : part;
  return {
    ...answer,
    tlyric: align(answer.tlyric),
    // The repository's romanisation is timed with its lines already.
    romalrc: answer.meta ? answer.romalrc : align(answer.romalrc),
  };
};
