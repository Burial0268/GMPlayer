import type { RouteLocationRaw } from "vue-router";
import type { SongData } from "@/store/musicTypes";
import { useLayerNavigation } from "@/utils/navigation";

/** Marks a song's row, so that a page opened from it finds the row again on the way back. */
export const rowIdentity = (song: SongData) => `song:${song?.local?.uri ?? song?.id}`;

/**
 * Where a song row leads. The page grows out of the row that was clicked; a menu item has no such
 * event, so `list` is searched for the song's row.
 */
export const useSongLinks = (list?: () => HTMLElement | null) => {
  const navigation = useLayerNavigation();

  const openFromRow = (to: RouteLocationRaw, song: SongData, event?: Event) => {
    const identity = rowIdentity(song);
    const origin =
      (event?.currentTarget as Element | null | undefined)?.closest<HTMLElement>(
        "[data-navigation-identity]",
      ) ??
      list?.()?.querySelector<HTMLElement>(`[data-navigation-identity="${CSS.escape(identity)}"]`);
    navigation.openPage(to, { origin: origin ?? undefined, kind: "card", identity });
  };

  // A local track's album id is 0: the page would load, ask for it, and stay empty.
  const openAlbum = (song: SongData, event?: Event) => {
    if (Number(song.album?.id) > 0) openFromRow(`/album?id=${song.album.id}`, song, event);
  };

  /** A local file is known by its locator; its negative id is only for display. */
  const openSong = (song: SongData, event?: Event) => {
    const key = song.local?.uri;
    if (key) openFromRow({ path: "/local/song", query: { key: String(key) } }, song, event);
    else if (Number(song.id) > 0) openFromRow(`/song?id=${song.id}`, song, event);
  };

  const openVideo = (song: SongData, event?: Event) =>
    openFromRow(`/video?id=${song.mv}`, song, event);

  return { navigation, openSong, openAlbum, openVideo };
};
