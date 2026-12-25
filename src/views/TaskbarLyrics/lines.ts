import type { AMLLLine } from "@/utils/LyricsProcessor";
import type { PlayerLyricPayload, PlayerSettingsPayload } from "@/utils/tauri/player/types";

type LrcLine = PlayerLyricPayload["lrc"][number];

/** At most two: what is sung, and under it a translation or what comes next. */
export interface DisplayLine {
  key: string;
  text: string;
  role: "primary" | "secondary";
  active: boolean;
  /** A line with both scrolls along with the song. */
  startTime?: number;
  endTime?: number;
}

const MIN_LINE_DURATION_MS = 800;
/** For the last line, and for one that does not say. */
const DEFAULT_LINE_DURATION_MS = 5000;

/** The last line begun by then, or -1. */
export function lastBegun<T>(lines: readonly T[], startOf: (line: T) => number, timeMs: number) {
  let lo = 0;
  let hi = lines.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (startOf(lines[mid]) <= timeMs) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi;
}

const wordsOf = (line?: AMLLLine) =>
  line?.words
    ?.map(({ word }) => word)
    .join("")
    .trim() ?? "";

export function amllDisplayLines(
  lines: readonly AMLLLine[],
  index: number,
  { showTransl, showRoma }: Pick<PlayerSettingsPayload, "showTransl" | "showRoma">,
): DisplayLine[] {
  const line = lines[index];
  const text = wordsOf(line);
  if (!text) return [];

  const next = lines[index + 1];
  const { startTime, translatedLyric, romanLyric } = line;
  const endTime =
    line.endTime > startTime
      ? line.endTime
      : (next?.startTime ?? startTime + DEFAULT_LINE_DURATION_MS);
  const shown: DisplayLine[] = [
    {
      key: `amll-primary-${index}-${startTime}`,
      text,
      role: "primary",
      active: true,
      startTime,
      endTime,
    },
  ];
  const under =
    (showTransl && translatedLyric?.trim()) || (showRoma && romanLyric?.trim()) || wordsOf(next);
  if (under) {
    shown.push({
      key: `amll-secondary-${index}-${under}`,
      text: under,
      role: "secondary",
      active: Boolean(translatedLyric || romanLyric),
      startTime,
      endTime,
    });
  }
  return shown;
}

export function lrcDisplayLines(lines: readonly LrcLine[], index: number): DisplayLine[] {
  const text = lines[index]?.content?.trim();
  if (!text) return [];

  const next = lines[index + 1];
  const startTime = lines[index].time * 1000;
  const endTime = next ? next.time * 1000 : startTime + DEFAULT_LINE_DURATION_MS;
  const shown: DisplayLine[] = [
    {
      key: `lrc-primary-${index}-${startTime}`,
      text,
      role: "primary",
      active: true,
      startTime,
      endTime,
    },
  ];
  const under = next?.content?.trim();
  if (under) {
    shown.push({
      key: `lrc-secondary-${index + 1}-${next.time}`,
      text: under,
      role: "secondary",
      active: false,
    });
  }
  return shown;
}

/** The song itself: under the pointer, and while there are no lyrics. */
export function songLines(title: string, artist: string): DisplayLine[] {
  const shown: DisplayLine[] = [
    { key: `meta-title-${title}`, text: title, role: "primary", active: true },
  ];
  if (artist) {
    shown.push({ key: `meta-artist-${artist}`, text: artist, role: "secondary", active: true });
  }
  return shown;
}

/** How far through the line the song is, 0 to 1. */
export function lineProgress({ active, startTime, endTime }: DisplayLine, timeMs: number) {
  if (!active || startTime === undefined || endTime === undefined) return 0;
  const duration = Math.max(MIN_LINE_DURATION_MS, endTime - startTime);
  return Math.min(1, Math.max(0, (timeMs - startTime) / duration));
}
