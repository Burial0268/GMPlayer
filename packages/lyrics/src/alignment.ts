import type { ParsedLrcLine, ParsedYrcLine } from "./types";

/** An interlude's line, symbols and blanks only: it has no translation of its own. */
const INTERLUDE_CHARS = /[\s♪♩♫♬🎵🎶🎼·…\-_—─]/gu;
const isInterlude = (text: string): boolean => !text.replace(INTERLUDE_CHARS, "");

export interface TimedLine {
  index: number;
  time: number;
}

export interface TimedText {
  time: number;
  text: string;
}

const nearestLine = (sorted: TimedLine[], time: number): { index: number; gap: number } => {
  let left = 0;
  let right = sorted.length - 1;
  let nearest = { index: -1, gap: Infinity };
  while (left <= right) {
    const mid = (left + right) >> 1;
    const line = sorted[mid];
    const gap = Math.abs(line.time - time);
    if (gap < nearest.gap) nearest = { index: line.index, gap };
    if (line.time < time) left = mid + 1;
    else right = mid - 1;
  }
  return nearest;
};

/**
 * Which line each translation or romanisation belongs to: one by one where there are as many of
 * them as lines, else the line nearest in time, if it is within `tolerance`.
 */
export const pairWithLines = (
  lines: TimedLine[],
  texts: TimedText[],
  tolerance: number,
): Map<number, string> => {
  if (lines.length === texts.length) {
    return new Map(texts.map(({ text }, i) => [lines[i].index, text]));
  }
  const sorted = [...lines].sort((a, b) => a.time - b.time);
  const pairs = new Map<number, string>();
  for (const { time, text } of texts) {
    const { index, gap } = nearestLine(sorted, time);
    if (gap < tolerance) pairs.set(index, text);
  }
  return pairs;
};

const contentOf = (line: ParsedLrcLine | ParsedYrcLine): string =>
  "TextContent" in line ? line.TextContent : line.content;

/** Writes the translation or romanisation into the lines it belongs to. */
export const attachToLines = (
  lines: (ParsedLrcLine | ParsedYrcLine)[],
  extra: ParsedLrcLine[],
  key: "tran" | "roma",
): void => {
  const pairs = pairWithLines(
    lines.flatMap((line, index) =>
      isInterlude(contentOf(line)) ? [] : [{ index, time: line.time }],
    ),
    extra.flatMap(({ time, content }) => (isInterlude(content) ? [] : [{ time, text: content }])),
    10, // seconds
  );
  for (const [index, text] of pairs) lines[index][key] = text;
};
