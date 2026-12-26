import { computed, ref, shallowRef } from "vue";
import { useI18n } from "vue-i18n";
import { getArtistList } from "@/api/artist";
import { getNewAlbum } from "@/api/album";
import { getPersonalized } from "@/api/home";
import type { SongData } from "@/store/musicTypes";
import { asRawEntry } from "@/utils/rawEntry";
import { formatNumber, getSongTime } from "@/utils/timeTools";
import { homeCover } from "./homeCover";

export interface FeedItem {
  type: "playlist" | "album" | "artist";
  id: number;
  cover: string;
  name: string;
  meta?: string;
}

const toSong = (item: any, index: number): SongData => {
  const song = item.song ?? item;
  const album = song.album ?? song.al ?? {};
  return asRawEntry({
    id: item.id ?? song.id,
    name: item.name ?? song.name,
    artist: song.artists ?? song.ar ?? [],
    album: { ...album, picUrl: album.picUrl ?? item.picUrl ?? homeCover(undefined, 0) },
    alia: song.alias ?? song.alia ?? [],
    time: getSongTime(song.duration ?? song.dt ?? 0),
    fee: song.fee ?? 0,
    mv: song.mvid ?? song.mv ?? null,
    num: index + 1,
  });
};

/** What the home page's grid shows. A list that fails is left out. */
export const useHomeFeed = () => {
  const { t } = useI18n();
  const loading = ref(true);
  const songs = shallowRef<SongData[]>([]);
  /** Playlists, albums and artists. */
  const lists = shallowRef<FeedItem[][]>([[], [], []]);

  /** One of each in turn. */
  const items = computed(() => {
    const longest = Math.max(...lists.value.map((list) => list.length));
    return Array.from({ length: longest }, (_, index) => lists.value.map((list) => list[index]))
      .flat()
      .filter(Boolean);
  });

  const load = async () => {
    loading.value = true;
    const [playlists, albums, artists, newSongs] = await Promise.allSettled([
      getPersonalized(null, 12),
      getNewAlbum(),
      getArtistList(-1, -1, 8),
      getPersonalized("newsong", 10),
    ]);
    const rows = (result: PromiseSettledResult<any>, key: string): any[] =>
      (result.status === "fulfilled" && result.value[key]) || [];

    lists.value = [
      rows(playlists, "result").map((item) => ({
        type: "playlist",
        id: item.id,
        cover: homeCover(item.picUrl, 720),
        name: item.name,
        meta: `▶ ${formatNumber(item.playCount)}`,
      })),
      rows(albums, "albums")
        .slice(0, 12)
        .map((item) => ({
          type: "album",
          id: item.id,
          cover: homeCover(item.picUrl, 720),
          name: item.name,
          meta: item.artist?.name,
        })),
      rows(artists, "artists").map((item) => ({
        type: "artist",
        id: item.id,
        cover: homeCover(item.img1v1Url, 320),
        name: item.name,
        meta: t("general.name.songSize", { size: item.musicSize }),
      })),
    ];
    songs.value = rows(newSongs, "result").map(toSong);
    loading.value = false;
  };

  return { loading, songs, items, load };
};
