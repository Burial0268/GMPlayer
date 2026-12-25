import { computed, onUnmounted, ref, watch } from "vue";
import type { SongLocator } from "@/components/DataList/songs/usePlayingRow";
import { musicStore } from "@/store";
import { fuzzyFilterSongs } from "@/utils/ui/fuzzySearch";
import type { PlaylistTracks } from "./usePlaylistTracks";

/** 短于一次连续输入的键间隔，又长到「打完一个词」只驱动一次整表补齐。 */
const HYDRATE_DELAY_MS = 220;

/** 列表内搜索，和「定位到正在播放」：两者都可能需要还没取回的行。 */
export const usePlaylistSearch = (tracks: PlaylistTracks) => {
  const music = musicStore();
  const keyword = ref("");
  const term = computed(() => keyword.value.trim());
  const searching = computed(() => !!term.value);

  const shown = computed(() =>
    searching.value ? fuzzyFilterSongs(tracks.rows.value, term.value) : tracks.rows.value,
  );
  /** 列表的总高按它算。补齐后以实际行数为准：下架的曲目不会有行，按 manifest 会在末尾留空白。 */
  const shownTotal = computed(() =>
    searching.value || tracks.done.value ? shown.value.length : tracks.manifest.value.length,
  );

  // 只在本地过滤，所以一开始搜索就把剩下的块也补齐。补齐要跨很多次让位，清掉搜索框就停。
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(term, (value) => {
    clearTimeout(timer);
    if (!value || tracks.done.value) return;
    timer = setTimeout(
      () => void tracks.hydrateUntil(tracks.manifest.value.length, () => searching.value),
      HYDRATE_DELAY_MS,
    );
  });
  onUnmounted(() => clearTimeout(timer));

  const playingId = () => {
    const id = music.getPlaySongData?.id;
    return id === null || id === undefined ? undefined : Number(id);
  };
  const rowOf = (id: number) => shown.value.findIndex((song) => Number(song?.id) === id);
  const locate: SongLocator = {
    resolveIndex: () => {
      const id = playingId();
      if (id === undefined) return -1;
      const row = rowOf(id);
      // manifest 下标只是「要补齐到这附近」的提示：前面有下架的曲目时它比行号大。
      return row >= 0 || searching.value ? row : tracks.manifest.value.indexOf(id);
    },
    ensureLoaded: async () => {
      const id = playingId();
      if (id === undefined || searching.value) return;
      // 等这首歌真正落进列表，而不是「加载了多少行」：后者在有下架曲目的歌单上永远不成立。
      while (rowOf(id) < 0 && !tracks.done.value) {
        const before = tracks.rows.value.length;
        await tracks.hydrateUntil(before + 1);
        if (tracks.rows.value.length <= before) break;
      }
    },
  };

  return { keyword, searching, shown, shownTotal, locate };
};
