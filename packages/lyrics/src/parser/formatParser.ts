/** Parsed source lines (ms) into what the app shows: plain lines in seconds, and AMLL's lines. */

import { pairWithLines } from "../alignment";
import type { AMLLLine, InputLyricLine, LyricWord, ParsedLrcLine, ParsedYrcLine } from "../types";

/** Milliseconds as seconds, to two places. */
const msToS = (ms: number): number => Number((ms / 1000).toFixed(2));

const INTERLUDE_CHARS = /[\s♪♩♫♬🎵🎶🎼·…\-_—─●◆◇○■□▲△▼▽★☆♥♡❤💕、。，,.!！?？~～]/gu;

const LAST_LINE_MS = 5000;
/** How far from a line, in ms, its translation may start. */
const PAIR_TOLERANCE_MS = 10_000;

const finiteTime = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const textOf = (line: InputLyricLine): string => line.words.map(({ word }) => word).join("");

const lineStart = (line: InputLyricLine): number | undefined =>
  finiteTime(line.startTime) ?? finiteTime(line.words?.[0]?.startTime);

const nextLineStart = (
  lines: readonly InputLyricLine[],
  index: number,
  start: number,
): number | undefined => {
  for (let i = index + 1; i < lines.length; i++) {
    const next = lineStart(lines[i]);
    if (next !== undefined && next > start) return next;
  }
  return undefined;
};

/** `untilNext`: the line stays until the next begins, whatever end it has of its own. */
const lineEnd = (
  lines: readonly InputLyricLine[],
  index: number,
  start: number,
  untilNext: boolean,
): number => {
  const { endTime, words = [] } = lines[index];
  const next = nextLineStart(lines, index, start);
  if (untilNext && next !== undefined) return next;
  const ownEnd = finiteTime(endTime);
  if (ownEnd !== undefined && ownEnd > start) return ownEnd;
  const wordEnd = Math.max(...words.map((word) => finiteTime(word.endTime) ?? -Infinity));
  if (wordEnd > start) return wordEnd;
  return next ?? start + LAST_LINE_MS;
};

interface Span {
  startTime: number;
  endTime: number;
}

/** Whether the words tell when each is sung: one that lasts, or two that start apart. */
const hasWordTiming = (words: readonly LyricWord[]): boolean => {
  const starts = words.map((word) => finiteTime(word.startTime)).filter((t) => t !== undefined);
  return (
    starts.some((start) => start !== starts[0]) ||
    words.some((word) => finiteTime(word.endTime)! > finiteTime(word.startTime)!)
  );
};

/** Shares the line's time out by the length of each word, so it still lights up along the way. */
const shareTime = (words: readonly LyricWord[], line: Span): Span[] => {
  const lengths = words.map((word) => (word.word ?? "").trim().length);
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const span = Math.max(0, line.endTime - line.startTime);
  let startTime = line.startTime;
  return words.map((_, i) => {
    const duration = total > 0 ? (span * lengths[i]) / total : span / words.length;
    const endTime = i === words.length - 1 ? line.endTime : startTime + duration;
    const word = { startTime, endTime };
    startTime = endTime;
    return word;
  });
};

/**
 * A word with no end of its own lasts until the next one, and the last until the line's end. Never
 * a word in between until the line's end: many then covered the whole line and lit up at once.
 */
const wordTimes = (words: readonly LyricWord[], line: Span): Span[] => {
  if (!hasWordTiming(words)) return shareTime(words, line);
  let previousEnd = line.startTime;
  return words.map((word, i) => {
    const startTime = finiteTime(word.startTime) ?? previousEnd;
    const isLast = i === words.length - 1;
    const ends = [word.endTime, words[i + 1]?.startTime, isLast ? line.endTime : undefined];
    const endTime = ends.map(finiteTime).find((end) => end !== undefined && end > startTime);
    previousEnd = endTime ?? startTime;
    return { startTime, endTime: previousEnd };
  });
};

/**
 * Spreads a line's romanisation over its words, or null where it does not have one part for each
 * word that has text.
 */
export function splitRomaToWords(
  words: readonly { word: string }[],
  romaText: string,
): string[] | null {
  const parts = romaText.trim().split(/\s+/);
  const sung = words.filter(({ word }) => word.trim()).length;
  if (!romaText || !sung || parts.length !== sung) return null;
  return words.map(({ word }) => (word.trim() ? parts.shift()! : ""));
}

export const parseLrcLines = (lines: InputLyricLine[]): ParsedLrcLine[] =>
  lines.flatMap((line) => {
    const content = textOf(line).trim();
    return content ? [{ time: msToS(line.words[0].startTime), content }] : [];
  });

export const parseYrcLines = (lines: InputLyricLine[]): ParsedYrcLine[] =>
  lines.flatMap((line, i) => {
    // Word text keeps its trailing spaces: TTML relies on them to separate words.
    const TextContent = textOf(line);
    if (!TextContent) return [];
    const start = lineStart(line) ?? 0;
    return [{ time: msToS(start), endTime: msToS(lineEnd(lines, i, start, false)), TextContent }];
  });

const toAMLLLine = (
  line: InputLyricLine,
  time: Span,
  translatedLyric: string,
  romanLyric: string,
): AMLLLine => {
  const source = line.words ?? [];
  const times = wordTimes(source, time);
  return {
    // 行级音译是否拆成逐字由 processor.unifyRomanization 按整首歌统一决定
    words: source.map(({ word }, i) => ({ word, ...times[i], romanWord: "" })),
    ...time,
    translatedLyric,
    romanLyric,
    isBG: line.isBG ?? false,
    isDuet: line.isDuet ?? false,
  };
};

/** AMLL's lines, with the translation and romanisation each belongs to. */
export const buildAMLLData = (
  main: InputLyricLine[],
  translation: InputLyricLine[] = [],
  romanisation: InputLyricLine[] = [],
): AMLLLine[] => {
  const sung = (lines: InputLyricLine[]) =>
    lines.flatMap((line, index) => {
      const text = line.words?.length ? textOf(line) : "";
      return text.replace(INTERLUDE_CHARS, "")
        ? [{ index, time: line.words[0].startTime, text }]
        : [];
    });
  const lines = sung(main);
  const translated = pairWithLines(lines, sung(translation), PAIR_TOLERANCE_MS);
  const roman = pairWithLines(lines, sung(romanisation), PAIR_TOLERANCE_MS);
  return main.map((line, i) => {
    const startTime = finiteTime(line.words?.[0]?.startTime) ?? lineStart(line) ?? 0;
    const time = { startTime, endTime: lineEnd(main, i, startTime, true) };
    return toAMLLLine(line, time, translated.get(i) ?? "", roman.get(i) ?? "");
  });
};

/** The stored lines as new AMLL ones, which their reader may change. */
export const convertToAMLL = (lines: InputLyricLine[]): AMLLLine[] =>
  lines.map((line, i) => {
    const startTime = lineStart(line) ?? 0;
    const time = { startTime, endTime: lineEnd(lines, i, startTime, false) };
    return toAMLLLine(line, time, line.translatedLyric ?? "", line.romanLyric ?? "");
  });
