import { getSongTime } from "@/utils/timeTools";
import { asRawEntry } from "@/utils/rawEntry";
import { ncmImageUrl } from "./ncmImageUrl";

interface TransformOptions {
  offset?: number;
  sourceId?: string | number;
  albumTransform?: (song: any) => any;
}

/** 确保 album 对象有 picUrl，缺失时从 pic_str/pic 推算 */
function ensureAlbumPicUrl(al: any): any {
  if (!al || al.picUrl) return al;
  const picUrl = ncmImageUrl(al.pic_str, al.pic);
  return picUrl ? { ...al, picUrl } : al;
}

const songFields = (v: any) => ({
  id: v.id,
  name: v.name,
  artist: v.ar,
  album: v.al,
  alia: v.alia,
  time: getSongTime(v.dt),
  fee: v.fee,
  pc: v.pc || null,
  mv: v.mv || null,
});

/** One song of a Netease answer as the queue keeps it: read only, so outside Vue's deep proxies (utils/rawEntry). */
export const songEntry = (v: any) => asRawEntry(songFields(v));

/** The rows of a list: numbered, with a cover, and knowing the list they came from. */
export const transformSongData = (songs: any[], options: TransformOptions = {}) => {
  const { offset = 0, sourceId, albumTransform } = options;
  return songs.map((v, i) => {
    const rawAlbum = albumTransform ? albumTransform(v) : v.al;
    return asRawEntry({
      ...songFields(v),
      num: i + 1 + offset,
      album: ensureAlbumPicUrl(rawAlbum),
      ...(sourceId !== null && sourceId !== undefined ? { sourceId } : {}),
    });
  });
};
