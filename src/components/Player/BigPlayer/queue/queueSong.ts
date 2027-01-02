import { coverUrl } from "@/utils/ncm/coverUrl";
import type { QueueSong } from "./queueGroups";

export const coverOf = (song: QueueSong, size: number) => coverUrl(song.album?.picUrl, size);
export const artistsOf = (song: QueueSong) =>
  (song.artist ?? [])
    .filter(Boolean)
    .map((artist) => artist.name)
    .join(" / ");
