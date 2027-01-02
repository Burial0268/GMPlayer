import { localTracksBySongIds, localTrackToSongData } from "@/utils/library/localLibrary";
import type { SongData } from "../musicTypes";

/**
 * Re-reads the queue's local songs. A queued row is a snapshot from when it was added, and the queue
 * is persisted: after an edit or a re-scan it keeps the old title, and a cover file that is gone.
 *
 * The rows go into the queue as it is when they arrive: it may have changed since they were asked
 * for. A track the library no longer knows stays as it was, or the queue would silently get shorter.
 */
export const refreshLocalRows = async (persistData: { playlists: SongData[] }): Promise<void> => {
  const ids = persistData.playlists
    .filter((song) => song?.local?.uri)
    .map((song) => Number(song.id))
    .filter(Number.isFinite);
  if (!ids.length) return;
  const rows = new Map((await localTracksBySongIds(ids)).map((row) => [row.songId, row]));
  if (!rows.size) return;
  // Replaced, not mutated: queue entries are `markRaw`'d (see `utils/rawEntry`).
  persistData.playlists = persistData.playlists.map((song) => {
    const row = song?.local?.uri ? rows.get(Number(song.id)) : undefined;
    return row ? localTrackToSongData(row) : song;
  });
};
