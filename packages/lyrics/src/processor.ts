/**
 * What the player shows of a song's lyric: the source the settings ask for, without what they turn
 * off, and one style of romanisation for the whole song.
 */

import { toRaw } from "vue";
import type { LyricLine as AMLLLine } from "@applemusic-like-lyrics/core";
import { convertToAMLL, splitRomaToWords } from "./parser/formatParser";
import { hasRealLyrics } from "./status";
import { medianPositiveGap } from "./timeUtils";
import type { InputLyricLine, ProcessingSettings, SongLyric, StoredLyricLine } from "./types";

const finiteTime = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

type Source = "ttml" | "yrc" | "lrc";

/** TTML before word times before line times. */
const sourceOf = (
  lyric: SongLyric,
  { showYrc }: ProcessingSettings,
): { kind: Source; lines: StoredLyricLine[] } | null => {
  if (lyric.hasTTML && lyric.ttml?.length) return { kind: "ttml", lines: toRaw(lyric.ttml) };
  if (showYrc && lyric.yrcAMData?.length) return { kind: "yrc", lines: toRaw(lyric.yrcAMData) };
  if (lyric.lrcAMData?.length) return { kind: "lrc", lines: toRaw(lyric.lrcAMData) };
  return null;
};

const startOf = (line: StoredLyricLine | AMLLLine): number =>
  finiteTime(line.startTime) || finiteTime(line.words?.[0]?.startTime);

const endOf = (line: StoredLyricLine): number =>
  finiteTime(line.endTime) || Math.max(0, ...(line.words ?? []).map((w) => finiteTime(w.endTime)));

/** Names what `processLyrics` would give, so its last result can be taken again. */
const hashOf = (lyric: SongLyric, settings: ProcessingSettings): string => {
  const { showRuby, showYrc, showRoma, showTransl } = settings;
  const flags = [showRuby, showYrc, showRoma, showTransl].map(Number).join("");
  const source = sourceOf(lyric, settings);
  if (!source) return flags;
  const { kind, lines } = source;
  return `${flags}:${kind}:${lines.length}:${startOf(lines[0])}:${endOf(lines.at(-1)!)}`;
};

const hasText = (line: AMLLLine): boolean => !!line.words?.some(({ word }) => word?.trim());

const hasWordRoma = (line: AMLLLine): boolean =>
  line.words.some(({ romanWord }) => romanWord?.trim());

const joinWordRoma = (line: AMLLLine): string =>
  line.words
    .map(({ romanWord }) => romanWord?.trim())
    .filter(Boolean)
    .join(" ");

/**
 * Some LRC sources encode [ss:cc.xx], but AMLL parses it as [mm:ss.xx]. That inflates adjacent
 * line gaps by roughly 60x, e.g. 11.003s -> 663000ms.
 */
const isInflated = (lines: readonly AMLLLine[]): boolean => {
  const gap = medianPositiveGap(lines.map(startOf));
  return gap >= 30000 && gap <= 1_500_000;
};

const deflate = (timeMs: number): number => {
  const time = Math.max(0, Math.round(timeMs));
  const fraction = Math.round((time % 60000) / 1000);
  return Math.floor(time / 60000) * 1000 + (fraction < 10 ? fraction : fraction * 10);
};

const deflateLine = (line: AMLLLine): AMLLLine => {
  const fix = <T extends { startTime: number; endTime: number }>(timed: T): T => ({
    ...timed,
    startTime: deflate(timed.startTime),
    endTime: deflate(timed.endTime),
  });
  return { ...fix(line), words: line.words.map(fix) };
};

/** Each line's own romanisation as one part per word, or null if a line cannot be split so. */
const splitLineRoma = (lines: readonly AMLLLine[]): Map<number, string[]> | null => {
  const parts = new Map<number, string[]>();
  for (const [i, line] of lines.entries()) {
    const roma = line.romanLyric?.trim();
    if (!roma || hasWordRoma(line)) continue;
    const words = splitRomaToWords(line.words, roma);
    if (!words) return null;
    parts.set(i, words);
  }
  return parts;
};

/**
 * 整首歌统一决定音译样式（逐字 vs 行级），避免混排且不丢行：
 * - 只有行级音译时：仅对真正有逐字结构（存在多词行）的歌词，在所有行级音译都能
 *   1:1 拆成逐字时才整体升级为逐字，否则整首保持行级。
 * - 同时存在原生逐字音译与行级音译时：能把其余行级音译全部拆成逐字则整首逐字，
 *   否则把原生逐字音译拼回行级，整首统一行级。
 */
function unifyRomanization(lines: AMLLLine[], own: (i: number) => AMLLLine): void {
  const anyWord = lines.some(hasWordRoma);
  const anyLine = lines.some((line) => !hasWordRoma(line) && line.romanLyric?.trim());
  if (!anyWord && !anyLine) return;

  const hasManyWords = lines.some((line) => line.words.filter((w) => w.word.trim()).length > 1);
  const parts = !anyLine ? new Map<number, string[]>() : hasManyWords ? splitLineRoma(lines) : null;
  for (const i of lines.keys()) {
    if (parts) {
      parts.get(i)?.forEach((roma, j) => (own(i).words[j].romanWord = roma));
      if (lines[i].romanLyric) own(i).romanLyric = "";
    } else if (hasWordRoma(lines[i])) {
      const line = own(i);
      if (!line.romanLyric?.trim()) line.romanLyric = joinWordRoma(line);
      for (const word of line.words) word.romanWord = "";
    }
  }
}

/**
 * The lines the player shows, its own to change: a TTML track's are the store's own, so a line of
 * those is copied before anything in it is changed.
 */
export function processLyrics(songLyric: SongLyric, settings: ProcessingSettings): AMLLLine[] {
  const source = hasRealLyrics(songLyric) ? sourceOf(songLyric, settings) : null;
  if (!source) return [];

  let lines: AMLLLine[];
  if (source.kind === "ttml") lines = source.lines as unknown as AMLLLine[];
  else {
    lines = convertToAMLL(source.lines as InputLyricLine[]);
    if (source.kind === "lrc" && isInflated(lines)) lines = lines.map(deflateLine);
  }
  lines = lines.filter(hasText);

  const owned = new Set<AMLLLine>();
  const own = (i: number): AMLLLine => {
    const line = lines[i];
    if (source.kind !== "ttml" || owned.has(line)) return line;
    const copy = { ...line, words: line.words.map((word) => ({ ...word })) };
    owned.add(copy);
    lines[i] = copy;
    return copy;
  };

  const { showRuby, showRoma, showTransl } = settings;
  lines.forEach((line, i) => {
    if (!showRuby && line.words.some((word) => word.ruby)) {
      for (const word of own(i).words) delete word.ruby;
    }
    if (!showRoma && (line.romanLyric || hasWordRoma(line))) {
      own(i).romanLyric = "";
      for (const word of own(i).words) word.romanWord = "";
    }
    if (!showTransl && line.translatedLyric) own(i).translatedLyric = "";
  });
  if (showRoma) unifyRomanization(lines, own);
  return lines;
}

/** `processLyrics`, or what it gave last time for the same lyric and settings. */
export function getProcessedLyrics(songLyric: SongLyric, settings: ProcessingSettings): AMLLLine[] {
  const hash = hashOf(songLyric, settings);
  const cached = songLyric.processedLyrics;
  // StoredLyricLine 与 AMLLLine 结构兼容
  if (cached?.length && songLyric.settingsHash === hash) return cached as unknown as AMLLLine[];
  const processed = processLyrics(songLyric, settings);
  songLyric.processedLyrics = processed as unknown as StoredLyricLine[];
  songLyric.settingsHash = hash;
  return processed;
}
