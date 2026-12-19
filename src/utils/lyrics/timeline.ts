/**
 * AMLL 0.7.2's line timing for lyric views that are not an AMLL player (desktop lyrics).
 *
 * Ported from `optimizeLyricLines` (`src/utils/optimize-lyric.ts`) and `TimelineController`
 * (`src/lyric-player/base/timeline.ts`); the package exports neither. Keep in step on an
 * AMLL upgrade so both windows light the same lines at the same moment.
 */
import type { AMLLLine } from "@/utils/LyricsProcessor";

/** AMLL `MIN_INTERLUDE_GAP` */
const MIN_INTERLUDE_GAP_MS = 7000;

export interface LyricInterlude {
  startTime: number;
  endTime: number;
  /** The line before the gap, `-1` for a gap before the first line. */
  anchorLineIndex: number;
}

export interface LyricTimeline {
  lines: AMLLLine[];
  interludes: LyricInterlude[];
  maxEndTime: number;
}

export interface LyricTimelineSnapshot {
  /** Lit lines, ascending. */
  highlighted: number[];
  /** First lit line; kept through an interlude and past the last line. */
  scrollToIndex: number;
  interlude: LyricInterlude | undefined;
  /** An interlude with nothing lit: the dots hold the focus. */
  focusOnInterlude: boolean;
}

/** AMLL's default optimisation, in place. */
export function optimizeLyricLines(lines: AMLLLine[]): AMLLLine[] {
  for (const line of lines)
    for (const word of line.words) word.word = word.word.replace(/\s+/g, " ");
  resetLineTimestamps(lines);
  convertExcessiveBackgroundLines(lines);
  syncMainAndBackgroundLines(lines);
  sortLyricLines(lines);
  cleanUnintentionalOverlaps(lines);
  tryAdvanceStartTime(lines);
  return lines;
}

function resetLineTimestamps(lines: AMLLLine[]) {
  for (const line of lines) {
    const first = line.words[0];
    if (
      line.words.length === 1 &&
      first.startTime === 0 &&
      first.endTime === 0 &&
      (line.startTime !== 0 || line.endTime !== 0)
    ) {
      first.startTime = line.startTime;
      first.endTime = line.endTime;
    } else if (line.words.length > 0) {
      line.startTime = first.startTime;
      line.endTime = line.words[line.words.length - 1].endTime;
    }
  }
}

function convertExcessiveBackgroundLines(lines: AMLLLine[]) {
  let consecutiveBg = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].isBG) {
      consecutiveBg = 0;
      continue;
    }
    consecutiveBg++;
    if (i === 0 || consecutiveBg > 1) lines[i].isBG = false;
  }
}

function syncMainAndBackgroundLines(lines: AMLLLine[]) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const bg = lines[i + 1];
    if (line.isBG || !bg?.isBG) continue;
    const words = [...line.words, ...bg.words].filter((w) => w.word.trim().length > 0);
    const start = Math.min(line.startTime, bg.startTime, ...words.map((w) => w.startTime));
    const end = Math.max(line.endTime, bg.endTime, ...words.map((w) => w.endTime));
    line.startTime = bg.startTime = start;
    line.endTime = bg.endTime = end;
  }
}

/** Stable sort by start, a background line staying behind its main line. */
function sortLyricLines(lines: AMLLLine[]) {
  const groups: { lines: AMLLLine[]; startTime: number; order: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const group = [lines[i]];
    if (!lines[i].isBG && lines[i + 1]?.isBG) group.push(lines[++i]);
    groups.push({ lines: group, startTime: group[0].startTime, order: groups.length });
  }
  groups.sort((a, b) => a.startTime - b.startTime || a.order - b.order);
  let i = 0;
  for (const group of groups) for (const line of group.lines) lines[i++] = line;
}

/** An overlap of at most 100 ms, or at most 10% of the next line, is a timing slip: trim it. */
function cleanUnintentionalOverlaps(lines: AMLLLine[]) {
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i];
    if (line.isBG) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (next.isBG) continue;
      const overlap = line.endTime - next.startTime;
      if (overlap <= 0) break;
      const intended =
        overlap >= 500 || (overlap > 100 && overlap > (next.endTime - next.startTime) * 0.1);
      if (!intended) {
        line.endTime = next.startTime;
        if (lines[i + 1]?.isBG) lines[i + 1].endTime = next.startTime;
        break;
      }
    }
  }
}

/** Light a line up to 600 ms early, 400 ms (or 70% of the overlap) when it overlaps the last. */
function tryAdvanceStartTime(lines: AMLLLine[]) {
  let prevStart = 0;
  let prevEnd = 0;
  let groupStart = 0;
  let groupEnd = 0;
  let hasPrev = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.isBG) continue;
    const originalStart = line.startTime;
    const originalEnd = line.endTime;
    let advance = 600;
    let safeBoundary = 0;
    if (hasPrev) {
      if (originalStart >= prevEnd) {
        safeBoundary = groupEnd;
      } else {
        const overlap = prevEnd - originalStart;
        advance = overlap < 400 ? overlap * 0.7 : 400;
        safeBoundary = prevStart;
      }
    }
    line.startTime = Math.min(line.startTime, Math.max(safeBoundary, line.startTime - advance));
    if (lines[i + 1]?.isBG) lines[i + 1].startTime = line.startTime;
    if (hasPrev && originalStart < groupEnd && originalEnd > groupStart) {
      groupStart = Math.min(groupStart, originalStart);
      groupEnd = Math.max(groupEnd, originalEnd);
    } else {
      groupStart = originalStart;
      groupEnd = originalEnd;
    }
    prevStart = line.startTime;
    prevEnd = originalEnd;
    hasPrev = true;
  }
}

/** `lines` must be sorted by start, as `optimizeLyricLines` leaves them. */
export function createLyricTimeline(lines: AMLLLine[]): LyricTimeline {
  const interludes: LyricInterlude[] = [];
  let maxEnd = 0;
  for (let i = -1; i < lines.length - 1; i++) {
    if (i >= 0) maxEnd = Math.max(maxEnd, lines[i].endTime);
    const gapEnd = Math.max(maxEnd, lines[i + 1].startTime);
    if (gapEnd - maxEnd >= MIN_INTERLUDE_GAP_MS) {
      interludes.push({ startTime: maxEnd, endTime: gapEnd, anchorLineIndex: i });
    }
  }
  if (lines.length > 0) maxEnd = Math.max(maxEnd, lines[lines.length - 1].endTime);
  return { lines, interludes, maxEndTime: maxEnd };
}

/**
 * A line lights at its start and stays lit after it ends, until another line starts, an
 * interlude begins or the song ends. AMLL's seek rebuild reaches the same sets as steady
 * playback, so this derives them from the time alone.
 */
export function lyricTimelineAt(timeline: LyricTimeline, timeMs: number): LyricTimelineSnapshot {
  const { lines } = timeline;
  const interlude = timeline.interludes.find((i) => timeMs >= i.startTime && timeMs < i.endTime);

  let lo = 0;
  let hi = lines.length - 1;
  let firstLater = lines.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].startTime > timeMs) {
      firstLater = mid;
      hi = mid - 1;
    } else lo = mid + 1;
  }
  let anchor = -1;
  for (let i = firstLater - 1; i >= 0; i--) {
    if (lines[i].endTime > lines[i].startTime) {
      anchor = i;
      break;
    }
  }
  if (anchor === -1) {
    return { highlighted: [], scrollToIndex: 0, interlude, focusOnInterlude: !!interlude };
  }

  // Lit: every line still running when the newest line started.
  const anchorStart = lines[anchor].startTime;
  const highlighted: number[] = [];
  let playing = false;
  for (let i = anchor; i >= 0; i--) {
    const line = lines[i];
    if (line.endTime <= anchorStart) continue;
    if (line.startTime <= timeMs && line.endTime > timeMs) playing = true;
    highlighted.push(i);
  }
  highlighted.reverse();
  const scrollToIndex = highlighted[0];
  if (!playing && (interlude || timeMs >= timeline.maxEndTime)) highlighted.length = 0;
  return {
    highlighted,
    scrollToIndex,
    interlude,
    focusOnInterlude: !!interlude && highlighted.length === 0,
  };
}
