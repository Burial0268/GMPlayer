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
 * lag before Netease's record catches up. A local row from before `playedAt` existed sorts last.
 */
export const mergePlayHistory = (
  local: SongData[],
  cloud: SongData[],
  limit = PLAY_HISTORY_LIMIT,
): SongData[] => {
  const all = [...local, ...cloud].sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0));
  const seen = new Set<string>();
  const merged: SongData[] = [];
  for (const song of all) {
    const key = String(song.id);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(song);
    if (merged.length === limit) break;
  }
  return merged;
};
