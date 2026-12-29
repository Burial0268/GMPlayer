/** The queue's sections and which of their rows are rendered: arithmetic, no measuring. */

/** A row's height (px) where the host sets none, as the stylesheet has it (`--queue-row`). */
export const ROW = 56;
/** The stylesheet pins `.queue-section` to this. */
export const HEADER = 52;
/** Rows rendered beyond each edge of the viewport. */
const BUFFER = 8;
/** Enough to look back with; the store keeps about a hundred. */
const HISTORY_LIMIT = 20;

export type QueueSong = {
  id: number;
  name: string;
  artist?: { name: string }[];
  album?: { picUrl?: string };
};
export type QueueRow = { key: string; index: number; song: QueueSong; history: boolean };
export type QueueGroup = {
  key: "history" | "next" | "from-top";
  /** Clears everything after the playing song. */
  clear?: boolean;
  /** The first upcoming section, which the queue opens at. */
  anchor?: boolean;
  rows: QueueRow[];
};

export function groupQueue(list: QueueSong[], at: number, played: QueueSong[]): QueueGroup[] {
  const playing = list[at] as QueueSong | undefined;
  // Keyed by song, not slot, so a reordered row keeps its element; a repeated song gets a count.
  const seen = new Map<number, number>();
  const queued = (song: QueueSong, index: number): QueueRow => {
    const count = (seen.get(song.id) ?? 0) + 1;
    seen.set(song.id, count);
    return { key: `${song.id}#${count}`, index, song, history: false };
  };

  const groups: QueueGroup[] = [];
  const history = played.filter((song) => song.id !== playing?.id).slice(0, HISTORY_LIMIT);
  if (history.length) {
    const rows = history
      .reverse()
      .map((song) => ({ key: `history-${song.id}`, index: -1, song, history: true }));
    groups.push({ key: "history", rows });
  }
  if (!playing) return groups;

  const after = list.slice(at + 1);
  const before = list.slice(0, at);
  if (after.length) {
    const rows = after.map((song, offset) => queued(song, at + 1 + offset));
    groups.push({ key: "next", clear: true, anchor: true, rows });
  }
  if (before.length) {
    const first = !after.length;
    groups.push({ key: "from-top", clear: first, anchor: first, rows: before.map(queued) });
  }
  return groups;
}

/** Where the list opens: at what plays next. Undefined for its end. */
export function anchorTop(groups: QueueGroup[], row: number): number | undefined {
  const anchor = groups.findIndex((group) => group.anchor);
  if (anchor < 0) return undefined;
  return groups.slice(0, anchor).reduce((top, group) => top + HEADER + group.rows.length * row, 0);
}

/** Where a list scrolled to `top` goes as its rows change height, with the same row at its top. */
export function scaledTop(groups: QueueGroup[], top: number, from: number, to: number) {
  let start = 0;
  let scaled = 0;
  for (const { rows } of groups) {
    const intoRows = top - start - HEADER;
    if (intoRows < rows.length * from)
      return scaled + HEADER + (intoRows > 0 ? (intoRows * to) / from : intoRows);
    start += HEADER + rows.length * from;
    scaled += HEADER + rows.length * to;
  }
  return scaled + top - start;
}

/**
 * Each section with only the rows around the viewport, and how many are left out on either side.
 * The dragged row (its queue index) stays however far the list scrolls from its place, with the
 * rows left out between it and the window as its `gapAbove` or `gapBelow`.
 */
export function windowQueue(
  groups: QueueGroup[],
  firstRow: number,
  visibleRows: number,
  row: number,
  dragged?: number,
) {
  const from = (firstRow - BUFFER) * row;
  const to = (firstRow + visibleRows + BUFFER) * row;
  let top = 0;
  return groups.map((group) => {
    const rowsTop = top + HEADER;
    const count = group.rows.length;
    top = rowsTop + count * row;
    const first = Math.min(count, Math.max(0, Math.floor((from - rowsTop) / row)));
    const last = Math.min(count, Math.max(first, Math.ceil((to - rowsTop) / row)));
    const held = group.rows.findIndex(({ index }) => index === dragged);
    const above = held >= 0 && held < first;
    const below = held >= last;
    const rows = group.rows.slice(first, last);
    if (above) rows.unshift(group.rows[held]);
    if (below) rows.push(group.rows[held]);
    const start = above ? first - 1 : first;
    return {
      ...group,
      rows,
      before: above ? held : first,
      after: count - (below ? held + 1 : last),
      gapAbove: below ? held - last : 0,
      gapBelow: above ? first - held - 1 : 0,
      // Of `rows`: the rest are only there for the next scroll (`.buffered`).
      shownFrom: Math.floor((from - rowsTop) / row) + BUFFER - start,
      shownTo: Math.ceil((to - rowsTop) / row) - BUFFER - start,
    };
  });
}

/** A row moves within its own section: after the playing song, or "from the top" before it. */
export function dropIndex(from: number, rowsMoved: number, playing: number, count: number) {
  const [low, high] = from > playing ? [playing + 1, count - 1] : [0, playing - 1];
  return Math.min(high, Math.max(low, from + Math.round(rowsMoved)));
}
