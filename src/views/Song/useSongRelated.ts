import { computed, reactive, ref, shallowRef, watch, type Ref } from "vue";
import { getArtistAlbums } from "@/api/album";
import { getMusicDetail, getSongWiki } from "@/api/song";
import { useCommentThread } from "@/composables/useCommentThread";
import type { SongData } from "@/store/musicTypes";
import { parseSongWiki, type SongWiki } from "@/utils/ncm/songWiki";
import { transformSongData } from "@/utils/ncm/transformSongData";
import { getLongTime } from "@/utils/timeTools";

/** A row of covers. With fewer similar songs or playlists than that, the artist's releases are shown too. */
const ROW = 6;

/**
 * What the song page shows below its header. Each part is asked for on its own, without waiting for
 * the header, and is null until it is there.
 */
export function useSongRelated(id: Ref<number | null>, song: Ref<any | null>) {
  const wiki = shallowRef<SongWiki | null>(null);
  const similar = shallowRef<SongData[] | null>(null);
  const failed = ref(false);
  let serial = 0;

  const load = async () => {
    const request = ++serial;
    wiki.value = null;
    similar.value = null;
    failed.value = false;
    if (!id.value) return;
    try {
      const res = await getSongWiki(id.value);
      if (request !== serial) return;
      if (res?.code !== 200) throw new Error(`song wiki returned code ${res?.code}`);
      const parsed = parseSongWiki(res);
      wiki.value = parsed;
      // The wiki names a song and its cover; to play one takes the rest.
      const songs = parsed.songIds.length ? (await getMusicDetail(parsed.songIds)).songs : [];
      if (request !== serial) return;
      similar.value = transformSongData(songs ?? []);
    } catch (error) {
      if (request !== serial) return;
      failed.value = true;
      console.error("[song] related content failed to load", error);
    }
  };
  watch(id, load, { immediate: true });

  /** The song's artist, if the wiki leaves room for their releases. */
  const artist = computed(() => {
    const sparse = wiki.value
      ? wiki.value.songIds.length < ROW || wiki.value.playlists.length < ROW
      : failed.value;
    const first = song.value?.ar?.[0];
    return sparse && first?.id ? first : null;
  });
  const albums = shallowRef<Record<string, any>[] | null>(null);
  watch(artist, async (current) => {
    albums.value = null;
    if (!current) return;
    let releases: any[] = [];
    try {
      const res = await getArtistAlbums(current.id, ROW + 1, 0, { hiddenBar: true });
      releases = res.hotAlbums ?? [];
    } catch (error) {
      console.warn("[song] artist releases failed to load", error);
    }
    if (artist.value !== current) return;
    albums.value = releases
      .filter((album) => album.id !== song.value.al?.id)
      .slice(0, ROW)
      .map((album) => ({
        id: album.id,
        cover: album.picUrl,
        name: album.name,
        artist: album.artists,
        time: getLongTime(album.publishTime),
      }));
  });

  return reactive({
    id,
    wiki,
    similar,
    failed,
    load,
    artist,
    albums,
    comments: useCommentThread(id),
  });
}
