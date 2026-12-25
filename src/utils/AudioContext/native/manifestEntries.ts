/** The queue as the backend's manifest tells it: its entries, and what of it changed. */

import type { NativeManifestEntry, TrackDisplay, TrackIdentity } from "@gmplayer/audio-protocol";
import { identityForSong } from "@gmplayer/audio-protocol/identity";
import type { SongData } from "@/store/musicTypes";

const artistNames = (song: SongData): string =>
  Array.isArray(song?.artist)
    ? song.artist
        .map((artist) => artist?.name)
        .filter(Boolean)
        .join(" / ")
    : "";

/**
 * A track's length, as a hint for the media session until the backend has decoded it. The store
 * keeps it only as `mm:ss` (`transformSongData`), so that is read back; past an hour it is wrong.
 */
const durationMs = (song: SongData): number | null => {
  const exact = Number(song.dt ?? song.duration);
  if (Number.isFinite(exact) && exact > 0) return Math.round(exact);
  const parts = typeof song.time === "string" ? song.time.split(":").map(Number) : [];
  const total = (parts[0] * 60 + parts[1]) * 1000;
  return parts.length === 2 && Number.isFinite(total) && total > 0 ? total : null;
};

/**
 * A cover for the backend to fetch (SMTC, MPRIS, the Android notification): a local track's own
 * file, not its `asset://` URL, which nothing outside a web view can read.
 */
const artworkUrl = (song: SongData): string | null => {
  const file = song?.local?.coverPath;
  if (typeof file === "string" && file) return file;
  const url = song?.album?.picUrl;
  if (typeof url !== "string" || !url) return null;
  return `${url.replace(/^http:/, "https:")}?param=512y512`;
};

/**
 * What the media session shows of a track, or undefined with nothing to say. Sent with a queued
 * track too: the backend plays it from a temporary file, and would show that file's name.
 */
export const toTrackDisplay = (song: SongData): TrackDisplay | undefined => {
  const display: TrackDisplay = {
    title: song?.name || undefined,
    artist: artistNames(song) || undefined,
    album: song?.album?.name || undefined,
    artworkUrl: artworkUrl(song) ?? undefined,
  };
  return Object.values(display).some(Boolean) ? display : undefined;
};

const toEntry = (song: SongData, identity: TrackIdentity, index: number): NativeManifestEntry => ({
  identity,
  playlistIndex: index,
  title: song.name ?? null,
  artist: artistNames(song) || null,
  album: song.album?.name ?? null,
  artworkUrl: artworkUrl(song),
  durationMs: durationMs(song),
  fee: Number.isFinite(song.fee) ? Number(song.fee) : null,
  hasPc: song.pc !== null && song.pc !== undefined,
  sourceId: song.sourceId ? String(song.sourceId) : null,
});

/** `identityForSong(song) !== null`, without an object for every row of a probe. */
const hasIdentity = (song: SongData): boolean => {
  const uri = song?.local?.uri;
  return (typeof uri === "string" && uri !== "") || Number(song?.id) > 0;
};

/**
 * A number per row object. Queue rows are replaced, never edited (`utils/rawEntry`), so a row's
 * object stands for all it says: a title or cover that arrives later changes the signature.
 */
const serials = new WeakMap<SongData, number>();
let lastSerial = 0;
const serialOf = (song: SongData): number => {
  const known = serials.get(song);
  if (known !== undefined) return known;
  serials.set(song, ++lastSerial);
  return lastSerial;
};

/** Two 32-bit hashes, since a collision would leave the backend planning on an old list. */
const createHash = () => {
  let a = 0x811c9dc5;
  let b = 5381;
  let count = 0;
  return {
    add(token: number) {
      a = Math.imul(a ^ token, 0x01000193) >>> 0;
      b = (Math.imul(b, 33) ^ token) >>> 0;
      count++;
    },
    text: () => `${count}|${a.toString(36)}:${b.toString(36)}`,
  };
};

/** Tells whether the list changed, for one pass over it and no garbage. */
export const listSignature = (playlists: SongData[]): string => {
  const hash = createHash();
  playlists.forEach((song, index) => {
    if (!hasIdentity(song)) return;
    hash.add(serialOf(song));
    hash.add(index);
  });
  return hash.text();
};

/** The natural order by row, so mirroring a permutation of the same rows leaves it unchanged. */
export const naturalSignature = (playlists: SongData[], indices: number[] | null): string => {
  if (!indices) return "-";
  const hash = createHash();
  for (const index of indices) if (playlists[index]) hash.add(serialOf(playlists[index]));
  return `${indices.length}|${hash.text()}`;
};

export interface ToldRows {
  /** The revision the rows are told relative to, or null for the whole list. */
  entriesFrom: number | null;
  /** See `NativePlaybackManifest.entryRows`. */
  entryRows: number[];
  entries: NativeManifestEntry[];
  /** The queue rows the backend holds an entry of after this, in order. */
  rows: SongData[];
}

/**
 * The list as the rows the backend holds plus those it has not seen. A row is matched by object,
 * so a reused entry is exactly the one a full publish would build. With nothing to reuse (a
 * replaced playlist) the whole list is cheaper.
 */
export const tellRows = (
  held: { revision: number; rows: SongData[] } | null,
  playlists: SongData[],
): ToldRows => {
  const positions = new Map<SongData, number[]>();
  held?.rows.forEach((song, position) => {
    const same = positions.get(song);
    if (same) same.push(position);
    else positions.set(song, [position]);
  });
  const entryRows: number[] = [];
  const entries: NativeManifestEntry[] = [];
  const rows: SongData[] = [];
  playlists.forEach((song, index) => {
    if (!hasIdentity(song)) return;
    const position = positions.get(song)?.shift();
    if (position === undefined) {
      entryRows.push(-1 - entries.length, index);
      entries.push(toEntry(song, identityForSong(song)!, index));
    } else entryRows.push(position, index);
    rows.push(song);
  });
  return held && entries.length < rows.length
    ? { entriesFrom: held.revision, entryRows, entries, rows }
    : { entriesFrom: null, entryRows: [], entries, rows };
};

/** The row the cursor names: the last one with its id that has an entry. */
export const findCursor = (
  playlists: SongData[],
  songId: number | null | undefined,
): { cursorIdentity: TrackIdentity | null; cursorIndex: number } => {
  for (let i = playlists.length - 1; i >= 0 && songId !== null && songId !== undefined; i--) {
    const cursorIdentity = playlists[i]?.id === songId ? identityForSong(playlists[i]) : null;
    if (cursorIdentity) return { cursorIdentity, cursorIndex: i };
  }
  return { cursorIdentity: null, cursorIndex: 0 };
};
