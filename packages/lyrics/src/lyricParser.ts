import {
  parseEslrc as parseAMLLEslrc,
  parseLrc as parseAMLLLrc,
  parseQrc as parseAMLLQrc,
  parseYrc as parseAMLLYrc,
  type LyricLine as AMLLParsedLyricLine,
} from "@applemusic-like-lyrics/lyric";
import {
  buildAMLLData,
  parseLrcLines as convertLrcLines,
  parseYrcLines as convertYrcLines,
} from "./parser/formatParser";
import { attachToLines } from "./alignment";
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

/** The first of the texts there is, parsed. */
const parseFirst = (...texts: (string | null)[]): ParsedSourceLine[] => {
  const text = texts.find((each) => each?.trim());
  return text ? parseLrcText(text) : [];
};

const readLyric = (data: RawLyricData, song?: LyricSongInfo): ParsedLyricResult => {
  const result = createEmptyLyricResult();
  const texts = {
    lrc: data.lrc?.lyric || null,
    tlyric: data.tlyric?.lyric || null,
    romalrc: data.romalrc?.lyric || null,
    yrc: data.yrc?.lyric || null,
    ytlrc: data.ytlrc?.lyric || null,
    yromalrc: data.yromalrc?.lyric || null,
  };
  const ttml =
    data.hasTTML && Array.isArray(data.ttml) && data.ttml.length > 0
      ? normalizeTTMLLines(data.ttml as ParsedSourceLine[])
      : [];
  const hasTTML = ttml.length > 0;

  // TTML 的署名来自它的元数据；其余来源的署名、声明、标题行混在歌词文本里，先拿出来
  result.credits = hasTTML ? data.credits : stripNonLyricLines(texts, song);
  result.translationLanguages = data.meta?.translationLanguages ?? [];
  result.translationLanguage = data.meta?.translationLanguage ?? "";

  // 纯音乐不写入占位 LRC，由各展示端按 status === "pureMusic" 专门处理
  if (data.pureMusic && !hasTTML) return { ...result, status: "pureMusic" };

  const translation = parseFirst(texts.tlyric);
  const romanisation = parseFirst(texts.romalrc);
  const wordTranslation = parseFirst(texts.ytlrc, texts.tlyric);
  const wordRomanisation = parseFirst(texts.yromalrc, texts.romalrc);
  result.hasLrcTran = translation.length > 0;
  result.hasLrcRoma = romanisation.length > 0;
  result.hasYrcTran = wordTranslation.length > 0;
  result.hasYrcRoma = wordRomanisation.length > 0;

  if (texts.lrc) {
    const lines = parseLrcText(texts.lrc);
    result.lrc = convertLrcLines(lines);
    attachToLines(result.lrc, convertLrcLines(translation), "tran");
    attachToLines(result.lrc, convertLrcLines(romanisation), "roma");
    // A TTML track never reads these (`processLyrics` takes its lines as they are): a whole
    // word-level graph per track that nothing shows. `lrc` it does need, for the line index and
    // the other windows.
    if (!hasTTML) result.lrcAMData = buildAMLLData(lines, translation, romanisation);
  }

  const words = hasTTML ? ttml : texts.yrc ? parseYrcText(texts.yrc) : [];
  result.yrc = convertYrcLines(words);
  attachToLines(result.yrc, convertLrcLines(wordTranslation), "tran");
  attachToLines(result.yrc, convertLrcLines(wordRomanisation), "roma");
  result.hasTTML = hasTTML;
  result.ttml = ttml;
  // Without a usable word-timed line (an unknown format, no words) the song has line times only.
  result.hasYrc = hasTTML || result.yrc.length > 0;
  if (hasTTML) result.yrcAMData = ttml;
  else if (result.hasYrc) {
    result.yrcAMData = buildAMLLData(words, wordTranslation, wordRomanisation);
  }

  if (!result.lrc.length) {
    result.lrc = result.yrc.map(({ time, TextContent }) => ({ time, content: TextContent }));
  }

  // 某些来源（本地 LRC 或未标 pureMusic 的接口返回）只在正文写了一行「纯音乐，请欣赏」
  if (
    !hasTTML &&
    isOnlyPureMusicLines(result.lrc.map((line) => line.content)) &&
    (!result.yrc.length || isOnlyPureMusicLines(result.yrc.map((line) => line.TextContent)))
  ) {
    const { credits, translationLanguages, translationLanguage } = result;
    return {
      ...createEmptyLyricResult("pureMusic"),
      credits,
      translationLanguages,
      translationLanguage,
    };
  }

  result.status = result.lrc.length > 0 || hasTTML ? "lyrics" : "none";
  return result;
};

/** What the app shows of a lyric answer. `song` lets a title line in the text be left out. */
export const parseLyricData = (
  data: RawLyricData | null,
  song?: LyricSongInfo,
): ParsedLyricResult => {
  if (!data || data.code !== 200) return createEmptyLyricResult();
  try {
    return readLyric(data, song);
  } catch (err) {
    console.warn("[Lyrics] could not be parsed:", err);
    return createEmptyLyricResult();
  }
};
