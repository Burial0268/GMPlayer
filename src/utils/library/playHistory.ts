import type { SongData } from "@/store/musicTypes";
import { transformSongData } from "@/utils/ncm/transformSongData";

/** Max rows History shows, the same cap `setPlayHistory` keeps locally. */
export const PLAY_HISTORY_LIMIT = 100;

/**
 * `/record/recent/song` → rows with `playedAt`. The docs describe no response fields; the shape
 * (`data.list[]` of `{ playTime, resourceType, data: <song_detail song> }`) is what other clients
 * read. Anything else is skipped rather than shown half-built.
 */
export const parseRecentSongs = (res: any): SongData[] => {
  const list: any[] = Array.isArray(res?.data?.list) ? res.data.list : [];
  const records = list.filter(
    (item) => item?.resourceType === "SONG" && item.data?.id && Number.isFinite(item.playTime),
  );
  const songs = transformSongData(records.map((item) => item.data));
  return songs.map((song, i) => ({ ...song, playedAt: records[i].playTime }));
};

/**
 * This device's plays and the account's, newest first, one row per song. Local rows stay because
 * they cover what the account does not have: local files, plays whose report failed, and the
 * lag before Netease's record catches up.
 *
 * A local row from before `playedAt` existed takes its time from the nearest local row that has
 * one, its own or its song's in the account's record: the list is newest first, so it was played
 * between its neighbours. Sorted last instead, they fell under the account's 100 and the whole
 * pre-upgrade history disappeared. A row with nothing to go by keeps its place at the end and is
 * never cut for an account row, so the worst case is the local-only list History showed before.
 */
export const mergePlayHistory = (
  local: SongData[],
  cloud: SongData[],
  limit = PLAY_HISTORY_LIMIT,
): SongData[] => {
  const cloudTimes = new Map(cloud.map((song) => [String(song.id), song.playedAt]));
  const known = local.map((song) => song.playedAt ?? cloudTimes.get(String(song.id)));
  // Local first, so a tie keeps the device's own row.
  const timed: [SongData, number][] = [];
  const untimed: SongData[] = [];
  local.forEach((song, i) => {
    const time = known[i] ?? inferredTime(known, i);
    if (time === undefined) untimed.push(song);
    else timed.push([song, time]);
  });
  for (const song of cloud) timed.push([song, song.playedAt ?? 0]);
  timed.sort((a, b) => b[1] - a[1]);

  const room = Math.max(0, limit - untimed.length);
  const seen = new Set<string>();
  const merged: SongData[] = [];
  for (const [song] of timed) {
    if (merged.length >= room) break;
    const key = String(song.id);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(song);
  }
  return [...merged, ...untimed].slice(0, limit);
};

/** A neighbour's time, a millisecond per row away: just older than a newer row, else newer. */
const inferredTime = (known: (number | undefined)[], i: number): number | undefined => {
  for (let j = i - 1; j >= 0; j--) if (known[j] !== undefined) return known[j]! - (i - j);
  for (let j = i + 1; j < known.length; j++) if (known[j] !== undefined) return known[j]! + (j - i);
  return undefined;
};
