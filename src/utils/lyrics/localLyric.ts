import type { LocalLyric } from "@/utils/library/localLibrary";
import { detectWordTimedLyricFormat, type RawLyricData } from "@gmplayer/lyrics";
import { ttmlCreditsOf } from "@gmplayer/lyrics/parser/ttmlCredits";

interface TimedLine {
  words: { startTime: number; word: string }[];
}

/** Flatten parsed word-timed lines back into plain LRC text. */
export const linesToLrc = (lines: readonly TimedLine[]): string =>
  lines
    .filter((line) => line.words?.length)
    .map((line) => {
      const timeMs = line.words[0].startTime;
      const minutes = String(Math.floor(timeMs / 60000)).padStart(2, "0");
      const seconds = ((timeMs % 60000) / 1000).toFixed(2).padStart(5, "0");
      return `[${minutes}:${seconds}]${line.words.map((word) => word.word).join("")}`;
    })
    .join("\n");

const ttmlLyric = async (raw: string): Promise<RawLyricData | null> => {
  try {
    const { parseTTML } = await import("@applemusic-like-lyrics/lyric");
    const { lines, metadata } = parseTTML(raw);
    if (!lines.length) return null;
    return {
      lrc: { lyric: linesToLrc(lines) },
      hasTTML: true,
      ttml: lines,
      credits: ttmlCreditsOf(metadata),
    };
  } catch (err) {
    console.warn("[Lyrics] local TTML could not be parsed, ignoring:", err);
    return null;
  }
};

/** Null for a file labelled word-timed whose content is not. */
const wordTimedLyric = async (
  raw: string,
  format: ReturnType<typeof detectWordTimedLyricFormat>,
): Promise<RawLyricData | null> => {
  try {
    // Named, not the whole namespace: that kept every format's writer, and pako with them.
    const { parseQrc, parseEslrc, parseYrc } = await import("@applemusic-like-lyrics/lyric");
    const parse = { qrc: parseQrc, eslrc: parseEslrc, yrc: parseYrc }[format ?? "yrc"];
    const lines = parse(raw);
    return lines.length ? { lrc: { lyric: linesToLrc(lines) }, yrc: { lyric: raw } } : null;
  } catch (err) {
    console.warn("[Lyrics] local word-timed lyric could not be parsed:", err);
    return null;
  }
};

/**
 * Shape a local lyric into what `parseLyricData` accepts.
 *
 * `code: 200` is not decoration — the parser returns an empty result for anything else, so a
 * perfectly good `.lrc` would render as "no lyrics".
 *
 * A rich form (TTML, word-timed) needs a *plain* LRC alongside: `parseLyricData` fills the line-level
 * view from `lrc` and the word-level view from `yrc`/`ttml` independently, so shipping only the rich
 * half leaves the mini player and the plain lyric list empty.
 *
 * Rust's `kind` is only a hint (it comes from the file extension). The word-timed dialect is decided by
 * `detectWordTimedLyricFormat` on the content, the same rule the Netease path uses.
 */
export const localLyricPayload = async (lyric: LocalLyric | null): Promise<RawLyricData | null> => {
  const raw = lyric?.text?.trim();
  if (!raw) return null;

  // `parseLyricData` aligns the translation and romanisation onto the LRC *and* the word-timed view,
  // so they belong on every shape below.
  const base: RawLyricData = {
    code: 200,
    tlyric: lyric.tlyric ? { lyric: lyric.tlyric } : null,
    romalrc: lyric.romalrc ? { lyric: lyric.romalrc } : null,
  };

  if (lyric.kind === "ttml" || raw.startsWith("<")) {
    const ttml = await ttmlLyric(raw);
    return ttml && { ...base, ...ttml };
  }
  const format = detectWordTimedLyricFormat(raw);
  const wordTimed = lyric.kind === "word" || format ? await wordTimedLyric(raw, format) : null;
  return { ...base, ...(wordTimed ?? { lrc: { lyric: raw } }) };
};
