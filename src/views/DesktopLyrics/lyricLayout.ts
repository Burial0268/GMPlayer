import type { AMLLLine, AMLLWord } from "@/utils/LyricsProcessor";
import { interludeDotsAt, type InterludeDotsFrame } from "@/utils/lyrics/interludeDots";
import { lyricTimelineAt, type LyricTimeline } from "@/utils/lyrics/timeline";

const MIN_PAUSE_MS = 1000;
const MIN_PARALLEL_SCALE = 0.6;
const SECONDARY_LINE_SCALE = 0.8;
const TRANSLATION_FONT_SCALE = 0.45;
const MIN_TRANSLATION_FONT_SIZE = 9;
const MAIN_LINE_HEIGHT = 1.18;
const SUB_LINE_HEIGHT = 1.15;
const LINE_VERTICAL_PADDING = 8;
const SUB_LINE_MARGIN_TOP = 2;

export interface LyricRow {
  key: string;
  kind: "line" | "title" | "interlude";
  isLit: boolean;
  isBG: boolean;
  words: AMLLWord[];
  text: string;
  /** What a lit row says under its text, by the display settings. */
  subs: { kind: "translation" | "roman"; text: string }[];
  startTime: number;
  endTime: number;
  dots?: InterludeDotsFrame;
  /** The size of its text next to a lit main line's. */
  textScale: number;
  top: number;
  /** Pushed out of the window by the lit rows after it: faded out above, as AMLL hides lines out of view. */
  hidden: boolean;
  /** Below 1 while lit rows share a window too short for them at full size. */
  scale: number;
}

export interface LyricLayoutInput {
  timeline: LyricTimeline;
  timeMs: number;
  /** Tells the rows of one song from those of the next. */
  generation: number;
  title: string;
  artist: string;
  showTransl: boolean;
  showRoma: boolean;
  fontSize: number;
  /** The height there is for rows. */
  available: number;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

type RowSource = Pick<LyricRow, "key" | "startTime" | "endTime"> &
  Partial<Pick<LyricRow, "kind" | "isBG" | "words" | "text" | "dots">> & {
    translation?: string;
    roman?: string;
  };

function buildRow(input: LyricLayoutInput, isLit: boolean, source: RowSource): LyricRow {
  const { translation, roman, ...row } = source;
  const subs: LyricRow["subs"] = [];
  if (isLit && input.showTransl && translation)
    subs.push({ kind: "translation", text: translation });
  if (isLit && input.showRoma && roman) subs.push({ kind: "roman", text: roman });
  return {
    kind: "line",
    isBG: false,
    words: [],
    text: "",
    ...row,
    isLit,
    subs,
    textScale: isLit && !row.isBG ? 1 : SECONDARY_LINE_SCALE,
    top: 0,
    hidden: false,
    scale: 1,
  };
}

function buildLine(input: LyricLayoutInput, index: number, isLit: boolean): LyricRow {
  const line = input.timeline.lines[index];
  return buildRow(input, isLit, {
    key: `${input.generation}-${index}`,
    isBG: line.isBG,
    words: line.words,
    text: line.words.map((w) => w.word).join(""),
    translation: line.translatedLyric,
    roman: line.romanLyric,
    startTime: line.startTime,
    endTime: line.endTime,
  });
}

const firstWordAt = (line: AMLLLine) => line.words[0]?.startTime ?? line.startTime;

/**
 * The rows at the head of the window: the lit lines, or the interlude dots or the song's title
 * when nothing is lit. `next` is the first line after them.
 */
function headRows(input: LyricLayoutInput): { rows: LyricRow[]; next: number } {
  const { timeline, timeMs, generation } = input;
  const { lines } = timeline;
  const { highlighted, focusOnInterlude, interlude, scrollToIndex } = lyricTimelineAt(
    timeline,
    timeMs,
  );
  const rows: LyricRow[] = [];
  let next = scrollToIndex;
  if (focusOnInterlude && interlude) {
    rows.push(
      buildRow(input, true, {
        key: `${generation}-interlude-${interlude.anchorLineIndex}`,
        kind: "interlude",
        startTime: interlude.startTime,
        endTime: interlude.endTime,
        dots: interludeDotsAt(interlude, timeMs),
      }),
    );
    next = interlude.anchorLineIndex + 1;
  } else if (highlighted.length === 0 && timeMs < lines[0].startTime) {
    rows.push(
      buildRow(input, true, {
        key: `${generation}-title`,
        kind: "title",
        text: input.title,
        translation: input.artist,
        startTime: 0,
        endTime: lines[0].startTime,
      }),
    );
    next = 0;
  }
  const lastLit = highlighted.at(-1) ?? -1;
  for (; next <= lastLit; next++) {
    const isLit = highlighted.includes(next);
    // AMLL shows a background line only while its group is lit, above the main line when it
    // starts singing first.
    if (lines[next].isBG && !isLit) continue;
    const bgFirst = lines[next].isBG && firstWordAt(lines[next]) < firstWordAt(lines[next - 1]);
    rows.splice(bgFirst ? rows.length - 1 : rows.length, 0, buildLine(input, next, isLit));
  }
  // Past the last line nothing is lit; the last lit line stays in place, dimmed.
  if (rows.length === 0) rows.push(buildLine(input, next++, false));
  return { rows, next };
}

/**
 * When the row next has a word to sing, as the fill sees it; never, once it is sung through. A
 * gap between words shorter than `MIN_PAUSE_MS` is still singing, so rows do not swap for a breath.
 */
function nextWordAt(row: LyricRow, time: number) {
  if (!row.isLit) return Infinity;
  const i = row.words.findIndex((w) => w.endTime > time);
  if (i === -1) return Infinity;
  const { startTime } = row.words[i];
  const waiting =
    startTime > time && (i === 0 || startTime - row.words[i - 1].endTime >= MIN_PAUSE_MS);
  return waiting ? startTime : time;
}

/** The order in which lit rows give way when they do not all fit. */
function leaveOrder(rows: LyricRow[], timeMs: number): LyricRow[] {
  return rows
    .map((row, i) => ({ row, i, at: nextWordAt(row, timeMs), end: row.words.at(-1)?.endTime ?? 0 }))
    .sort(
      (a, b) =>
        // Two rows sung through compare as NaN and are ordered by when they were done.
        b.at - a.at ||
        (a.at === Infinity ? a.end - b.end : +b.row.isBG - +a.row.isBG) ||
        a.end - b.end ||
        a.i - b.i,
    )
    .map(({ row }) => row);
}

/**
 * The lit lines head the window (the interlude dots or the song title when nothing is lit),
 * and the lines after them fill the height that is left: a taller window shows more of them.
 */
export function layoutLyricRows(input: LyricLayoutInput): {
  rows: LyricRow[];
  subFontSize: number;
} {
  const { fontSize, available, timeMs } = input;
  const { lines } = input.timeline;
  const wantedSubSize = Math.max(
    MIN_TRANSLATION_FONT_SIZE,
    Math.round(fontSize * TRANSLATION_FONT_SCALE),
  );
  if (lines.length === 0) return { rows: [], subFontSize: wantedSubSize };

  const mainHeight = (row: LyricRow) =>
    fontSize * row.textScale * MAIN_LINE_HEIGHT + LINE_VERTICAL_PADDING;
  const heightWith = (row: LyricRow, subSize: number) =>
    mainHeight(row) + row.subs.length * (subSize * SUB_LINE_HEIGHT + SUB_LINE_MARGIN_TOP);
  const sum = (of: LyricRow[], height: (row: LyricRow) => number) =>
    of.reduce((total, row) => total + height(row), 0);

  const { rows, next: firstBelow } = headRows(input);

  // Lit rows too tall for the window together (lines sung in parallel, a line and its
  // background vocals) shrink together, down to `MIN_PARALLEL_SCALE`. Past that, rows fade out
  // (AMLL gives a line out of view no opacity): those sung through first, earliest done first,
  // then the ones whose next word is furthest off, a background line before its main line. A
  // line can pause while another is sung and then resume, so the top row is not always done.
  // Sub lines shrink only when the last row left alone is too tall.
  let height = sum(rows, (row) => heightWith(row, wantedSubSize));
  for (const row of leaveOrder(rows, timeMs).slice(0, -1)) {
    if (height * MIN_PARALLEL_SCALE <= available) break;
    row.hidden = true;
    height -= heightWith(row, wantedSubSize);
  }
  const shown = rows.filter((row) => !row.hidden);
  const scale = shown.length > 1 ? Math.min(1, available / height) : 1;
  for (const row of shown) row.scale = scale;

  const subLines = sum(shown, (row) => row.subs.length);
  const subRoom = available / scale - sum(shown, mainHeight) - subLines * SUB_LINE_MARGIN_TOP;
  const subFontSize = subLines
    ? clamp(
        Math.floor(subRoom / (subLines * SUB_LINE_HEIGHT)),
        MIN_TRANSLATION_FONT_SIZE,
        wantedSubSize,
      )
    : wantedSubSize;
  const rowHeight = (row: LyricRow) => heightWith(row, subFontSize) * row.scale;

  height = sum(shown, rowHeight);
  for (let next = firstBelow; next < lines.length; next++) {
    if (lines[next].isBG) continue;
    const row = buildLine(input, next, false);
    if (height + rowHeight(row) > available) break;
    rows.push(row);
    height += rowHeight(row);
  }

  // Rows hidden above the first one shown leave upwards; a later one fades where it stood.
  const visibleTop = Math.min(0, Math.floor(available - height));
  const firstShown = rows.indexOf(shown[0]);
  let top = visibleTop;
  for (let i = firstShown - 1; i >= 0; i--) {
    top -= rowHeight(rows[i]);
    rows[i].top = top;
  }
  top = visibleTop;
  for (const row of rows.slice(firstShown)) {
    row.top = top;
    if (!row.hidden) top += rowHeight(row);
  }
  return { rows, subFontSize };
}
