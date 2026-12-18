/**
 * LyricsProcessor Lyric Parser
 * 歌词解析主模块 (优化版)
 */

import {
  parseEslrc as parseAMLLEslrc,
  parseLrc as parseAMLLLrc,
  parseQrc as parseAMLLQrc,
  parseYrc as parseAMLLYrc,
  type LyricLine as AMLLParsedLyricLine,
} from "@applemusic-like-lyrics/lyric";
import { musicStore } from "@/store";
import {
  parseLrcLines as convertLrcLines,
  parseYrcLines as convertYrcLines,
  buildAMLLData,
} from "./parser/formatParser";
import { alignByIndex } from "./alignment";
import { stripNonLyricLines } from "./parser/nonLyricLines";
import { normalizeLrcTimestampText, detectWordTimedLyricFormat } from "./timeUtils";
import type { RawLyricData, ParsedLyricResult, LyricSongInfo, LyricStatus } from "./types";

/** 网易云 / QQ 音乐等来源写在正文里的纯音乐提示行（剔除署名后仅剩此类行时按纯音乐处理） */
const PURE_MUSIC_LINE =
  /^(?:此歌曲为没有填词的)?纯音乐(?:[，,\s]*(?:请(?:您)?欣赏|无歌词))?[。！!~～]*$/;

function isOnlyPureMusicLines(lines: readonly string[]): boolean {
  return lines.length > 0 && lines.every((line) => PURE_MUSIC_LINE.test(line.trim()));
}

type ParsedSourceLine = AMLLParsedLyricLine;

const parseLrcText = (lyricText: string): ParsedSourceLine[] =>
  parseAMLLLrc(normalizeLrcTimestampText(lyricText));

// The yrc slot is not always NCM YRC: some lyric sources deliver QRC or ESLrc
// word-timed content through it. Running the YRC parser on those produces
// empty/wordless lines, so pick the parser by detected format instead.
const parseYrcText = (lyricText: string): ParsedSourceLine[] => {
  switch (detectWordTimedLyricFormat(lyricText)) {
    case "qrc":
      return parseAMLLQrc(lyricText);
    case "eslrc":
      return parseAMLLEslrc(lyricText);
    default:
      return parseAMLLYrc(lyricText);
  }
};

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function lineStartTime(line: ParsedSourceLine): number | undefined {
  return finiteNumber(line.startTime) ?? finiteNumber(line.words?.[0]?.startTime);
}

function detectTTMLTimeScale(lines: ParsedSourceLine[]): 1 | 1000 {
  if (lines.length < 2) return 1;

  const starts: number[] = [];
  let maxTime = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const start = lineStartTime(line);
    if (start !== undefined) starts.push(start);
    maxTime = Math.max(maxTime, start ?? 0, line.endTime ?? 0);

    const words = line.words;
    for (let j = 0; j < words.length; j++) {
      maxTime = Math.max(maxTime, words[j].startTime, words[j].endTime);
    }
  }

  // AMLL lyric parsers use milliseconds. Only scale when the whole timeline
  // looks like seconds; this avoids multiplying valid short millisecond clips.
  if (maxTime <= 0 || maxTime > 3600 || starts.length < 2) return 1;

  starts.sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let i = 1; i < starts.length; i++) {
    const gap = starts[i] - starts[i - 1];
    if (gap > 0) gaps.push(gap);
  }
  if (!gaps.length) return 1;

  gaps.sort((a, b) => a - b);
  const medianGap = gaps[gaps.length >> 1];
  return medianGap > 0 && medianGap < 30 ? 1000 : 1;
}

function normalizeTTMLLines(lines: ParsedSourceLine[]): ParsedSourceLine[] {
  const scale = detectTTMLTimeScale(lines);
  if (scale === 1) return lines;

  return lines.map((line) => ({
    ...line,
    startTime: line.startTime * scale,
    endTime: line.endTime * scale,
    words: line.words.map((word) => ({
      ...word,
      startTime: word.startTime * scale,
      endTime: word.endTime * scale,
    })),
  }));
}

// Backward compat alias
export type LyricData = RawLyricData;

// Creates the default empty state
export const createEmptyLyricResult = (status: LyricStatus = "none"): ParsedLyricResult => ({
  status,
  hasLrcTran: false,
  hasLrcRoma: false,
  hasYrc: false,
  hasYrcTran: false,
  hasYrcRoma: false,
  hasTTML: false,
  translationLanguages: [],
  translationLanguage: "",
  lrc: [],
  yrc: [],
  ttml: [],
  lrcAMData: [],
  yrcAMData: [],
});

// 恢复默认
export const resetSongLyric = (): void => {
  const music = musicStore();
  const defaultLyric = createEmptyLyricResult("loading");
  // @ts-ignore
  music.songLyric = { ...defaultLyric } as any;
};

/**
 * Parse lyric data from API response (优化版)
 * @param data API response data or null on fetch error
 * @param song 歌词所属的歌，用来去掉歌词里重复写的标题行；不给就不认标题
 * @returns Parsed lyric data (always returns a valid object)
 */
export const parseLyricData = (
  data: RawLyricData | null,
  song?: LyricSongInfo,
): ParsedLyricResult => {
  if (!data || data.code !== 200) {
    return createEmptyLyricResult("none");
  }

  const result: ParsedLyricResult = createEmptyLyricResult("none");

  try {
    const { lrc, tlyric, romalrc, yrc, ytlrc, yromalrc } = data;
    const lrcData = {
      lrc: lrc?.lyric || null,
      tlyric: tlyric?.lyric || null,
      romalrc: romalrc?.lyric || null,
      yrc: yrc?.lyric || null,
      ytlrc: ytlrc?.lyric || null,
      yromalrc: yromalrc?.lyric || null,
    };
    const directTTMLLines =
      data.hasTTML && Array.isArray(data.ttml) && data.ttml.length > 0
        ? normalizeTTMLLines(data.ttml as ParsedSourceLine[])
        : [];

    // TTML 的署名来自它的元数据；其余来源的署名、声明、标题行混在歌词文本里，先拿出来
    result.credits = directTTMLLines.length > 0 ? data.credits : stripNonLyricLines(lrcData, song);
    result.translationLanguages = data.meta?.translationLanguages ?? [];
    result.translationLanguage = data.meta?.translationLanguage ?? "";

    // 纯音乐不写入占位 LRC，由各展示端按 status === "pureMusic" 专门处理
    if (data.pureMusic && directTTMLLines.length === 0) {
      result.status = "pureMusic";
      return result;
    }

    // --- LAAPI data parsing ---
    let laapiTranslationLyricLines: ParsedSourceLine[] | null = null;
    const laapiTranslation = (data as any).translation;
    if (laapiTranslation && typeof laapiTranslation === "string" && laapiTranslation.trim()) {
      try {
        const laapiTranslationText = laapiTranslation.replace(/\\n/g, "\n").replace(/\r/g, "");
        const parsedLines = parseLrcText(laapiTranslationText);
        if (parsedLines && parsedLines.length > 0) {
          laapiTranslationLyricLines = parsedLines;
        }
      } catch {
        // Silently fail for LAAPI parsing
      }
    }

    let laapiRomajiLyricLines: ParsedSourceLine[] | null = null;
    const laapiRomaji = (data as any).romaji;
    if (laapiRomaji && typeof laapiRomaji === "string" && laapiRomaji.trim()) {
      try {
        const laapiRomajiText = laapiRomaji.replace(/\\n/g, "\n").replace(/\r/g, "");
        laapiRomajiLyricLines = parseLrcText(laapiRomajiText);
      } catch {
        // Silently fail for LAAPI parsing
      }
    }

    // --- Determine effective sources and update flags ---
    result.hasYrc = !!lrcData.yrc || directTTMLLines.length > 0;

    // Effective LRC translation source
    let effectiveLrcTranSource: ParsedSourceLine[] = [];
    if (lrcData.tlyric?.trim()) {
      effectiveLrcTranSource = parseLrcText(lrcData.tlyric);
    } else if (laapiTranslationLyricLines?.length) {
      effectiveLrcTranSource = laapiTranslationLyricLines;
    }
    result.hasLrcTran = effectiveLrcTranSource.length > 0;

    // Effective LRC romaji source
    let effectiveLrcRomaSource: ParsedSourceLine[] = [];
    if (lrcData.romalrc?.trim()) {
      effectiveLrcRomaSource = parseLrcText(lrcData.romalrc);
    } else if (laapiRomajiLyricLines?.length) {
      effectiveLrcRomaSource = laapiRomajiLyricLines;
    }
    result.hasLrcRoma = effectiveLrcRomaSource.length > 0;

    // Effective YRC translation source
    let effectiveYrcTranSource: ParsedSourceLine[] = [];
    if (lrcData.ytlrc?.trim()) {
      effectiveYrcTranSource = parseLrcText(lrcData.ytlrc);
    } else if (lrcData.tlyric?.trim()) {
      effectiveYrcTranSource = parseLrcText(lrcData.tlyric);
    } else if (laapiTranslationLyricLines?.length) {
      effectiveYrcTranSource = laapiTranslationLyricLines;
    }
    result.hasYrcTran = effectiveYrcTranSource.length > 0;

    // Effective YRC romaji source
    let effectiveYrcRomaSource: ParsedSourceLine[] = [];
    if (lrcData.yromalrc?.trim()) {
      effectiveYrcRomaSource = parseLrcText(lrcData.yromalrc);
    } else if (lrcData.romalrc?.trim()) {
      effectiveYrcRomaSource = parseLrcText(lrcData.romalrc);
    } else if (laapiRomajiLyricLines?.length) {
      effectiveYrcRomaSource = laapiRomajiLyricLines;
    }
    result.hasYrcRoma = effectiveYrcRomaSource.length > 0;

    // Parse normal lyrics (LRC)
    if (lrcData.lrc) {
      try {
        const lrcParsedRaw = parseLrcText(lrcData.lrc);
        result.lrc = convertLrcLines(lrcParsedRaw);

        if (effectiveLrcTranSource.length > 0) {
          result.lrc = alignByIndex(result.lrc, convertLrcLines(effectiveLrcTranSource), "tran");
        }
        if (effectiveLrcRomaSource.length > 0) {
          result.lrc = alignByIndex(result.lrc, convertLrcLines(effectiveLrcRomaSource), "roma");
        }

        // TTML tracks never read lrcAMData: processLyrics() returns the canonical
        // TTML lines before it ever looks at the LRC source. Building it anyway
        // costs a full word-level object graph per track that nothing renders.
        // (`result.lrc` above is still needed — the lyric index sync and the
        // slave-window payload both read it.)
        if (directTTMLLines.length === 0) {
          result.lrcAMData = buildAMLLData(
            lrcParsedRaw,
            effectiveLrcTranSource,
            effectiveLrcRomaSource,
          );
        }
      } catch {
        result.lrc = [];
        result.lrcAMData = [];
      }
    }

    // Parse YRC lyrics or handle pre-parsed TTML lyrics.
    if (lrcData.yrc || directTTMLLines.length > 0) {
      let yrcParsedRawLines: ParsedSourceLine[] = directTTMLLines;

      if (directTTMLLines.length > 0) {
        result.hasTTML = true;
        result.ttml = directTTMLLines;
      } else {
        const TTML_PREFIX = "___PARSED_LYRIC_LINES___";
        if (lrcData.yrc?.startsWith(TTML_PREFIX)) {
          // Compatibility with old in-memory results that carried parsed TTML via yrc.lyric.
          // New TTML data should arrive through data.ttml directly.
          try {
            const jsonPart = lrcData.yrc.substring(TTML_PREFIX.length);
            yrcParsedRawLines = normalizeTTMLLines(JSON.parse(jsonPart) as ParsedSourceLine[]);
            result.hasTTML = true;
            result.ttml = yrcParsedRawLines;
          } catch {
            yrcParsedRawLines = [];
          }
        } else if (lrcData.yrc) {
          yrcParsedRawLines = parseYrcText(lrcData.yrc);
        }
      }

      result.yrc = convertYrcLines(yrcParsedRawLines);

      if (effectiveYrcTranSource.length > 0) {
        try {
          result.yrc = alignByIndex(result.yrc, convertLrcLines(effectiveYrcTranSource), "tran");
        } catch {
          // Fallback: simple index-based assignment
          if (result.yrc.length > 0 && effectiveYrcTranSource.length > 0) {
            const parsedTran = convertLrcLines(effectiveYrcTranSource);
            const minLength = Math.min(result.yrc.length, parsedTran.length);
            for (let i = 0; i < minLength; i++) {
              result.yrc[i].tran = parsedTran[i].content;
            }
          }
        }
      }

      if (effectiveYrcRomaSource.length > 0) {
        try {
          result.yrc = alignByIndex(result.yrc, convertLrcLines(effectiveYrcRomaSource), "roma");
        } catch {
          // Fallback: simple index-based assignment
          if (result.yrc.length > 0 && effectiveYrcRomaSource.length > 0) {
            const parsedRoma = convertLrcLines(effectiveYrcRomaSource);
            const minLength = Math.min(result.yrc.length, parsedRoma.length);
            for (let i = 0; i < minLength; i++) {
              result.yrc[i].roma = parsedRoma[i].content;
            }
          }
        }
      }

      result.yrcAMData = result.hasTTML
        ? yrcParsedRawLines
        : buildAMLLData(yrcParsedRawLines, effectiveYrcTranSource, effectiveYrcRomaSource);

      // The yrc slot yielded no usable word-timed lines (unrecognized format or
      // wordless content). Downgrade to line-timed lyrics so consumers fall back
      // to the LRC data instead of reading empty word arrays.
      if (!result.hasTTML && result.yrc.length === 0) {
        result.hasYrc = false;
        result.yrcAMData = [];
      }
    }
  } catch {
    return createEmptyLyricResult();
  }

  // Final check: create basic lrc from yrc if needed
  if ((!result.lrc || result.lrc.length === 0) && result.yrc && result.yrc.length > 0) {
    result.lrc = result.yrc.map((yrcLine) => ({
      time: yrcLine.time,
      content: yrcLine.TextContent,
    }));
  }

  // 某些来源（本地 LRC 或未标 pureMusic 的接口返回）只在正文写了一行「纯音乐，请欣赏」
  const lrcOnlyPureMusic =
    !result.hasTTML &&
    result.lrc.length > 0 &&
    isOnlyPureMusicLines(result.lrc.map((line) => line.content)) &&
    (result.yrc.length === 0 || isOnlyPureMusicLines(result.yrc.map((line) => line.TextContent)));

  if (lrcOnlyPureMusic) {
    result.status = "pureMusic";
    result.lrc = [];
    result.yrc = [];
    result.lrcAMData = [];
    result.yrcAMData = [];
    result.hasYrc = false;
    result.hasLrcTran = false;
    result.hasLrcRoma = false;
    result.hasYrcTran = false;
    result.hasYrcRoma = false;
    return result;
  }

  result.status = result.lrc.length > 0 || result.ttml.length > 0 ? "lyrics" : "none";
  return result;
};

// Backward compatibility aliases
export const parseLyric = parseLyricData;
export const getDefaultLyricResult = createEmptyLyricResult;

export default parseLyricData;
