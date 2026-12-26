import { computed, ref, shallowRef } from "vue";
import type { SongData } from "@/store/musicTypes";
import { fetchSongDetail } from "@/utils/ncm/projectedRequest";
import { transformSongData } from "@/utils/ncm/transformSongData";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";
import { renumber, rowId, trackIdsOf } from "./playlistRows";

/**
 * 一块的大小，也是 `song/detail` 一次吃得下的上限（数据见 LESSONS「A long playlist is a manifest
 * and a prefix」）。所有补齐都用同一个值：缓存键里是整份 id 列表，换个分块就等于全部重下。
 */
export const HYDRATE_CHUNK = 1000;

/**
 * 歌单的曲目：manifest（有序 id 全集，一次取到）和已经取回的行，后者是前者密集的前缀，按块追加。
 *
 * 两份列表都是 `shallowRef`，而且只整体替换：深层代理会让每次索引读取都过一遍 handler。
 */
export const usePlaylistTracks = () => {
  const manifest = shallowRef<number[]>([]);
  const rows = shallowRef<SongData[]>([]);
  /**
   * 已经向 manifest **请求**到哪了。和行数分开：下架的曲目不会返回，拿行数当下标会反复重取同一段，
   * 拿它当终止条件则永远不成立。
   */
  const cursor = ref(0);
  const hydrating = ref(false);
  let sourceId = 0;
  /** 换歌单或重载时自增。迟到的响应据此作废，否则上一个歌单的块会接到新列表的尾巴上。 */
  let token = 0;

  /** manifest 全部请求过了。 */
  const done = computed(() => manifest.value.length > 0 && cursor.value >= manifest.value.length);

  /** 清空，并返回新一次加载的令牌。 */
  const reset = (playlistId: number) => {
    sourceId = playlistId;
    manifest.value = [];
    rows.value = [];
    cursor.value = 0;
    return ++token;
  };
  const currentToken = () => token;
  const isCurrent = (own: number) => own === token;

  /**
   * 用 `/playlist/detail` 自己带回来的 `tracks` 铺开头那一段，省掉一次请求。只采信与 manifest 前缀
   * 对得上的部分：顺序一旦错位，行号和后续分块的起点会跟着一起错。
   */
  const seed = (playlist: any) => {
    const ids = trackIdsOf(playlist);
    manifest.value = ids;
    const tracks: any[] = Array.isArray(playlist?.tracks) ? playlist.tracks : [];
    const mismatch = tracks.findIndex((track, index) => Number(track?.id) !== ids[index]);
    const matching = mismatch < 0 ? tracks.length : mismatch;
    if (!matching) return;
    rows.value = transformSongData(tracks.slice(0, matching), { offset: 0, sourceId });
    cursor.value = matching;
  };

  /** 取一块并追加。返回「是否还值得继续要下一块」。 */
  const fetchChunk = async (ids: number[], own: number): Promise<boolean> => {
    try {
      const songs: any[] = (await fetchSongDetail(ids))?.songs ?? [];
      if (!isCurrent(own)) return false;
      cursor.value += ids.length;
      if (!songs.length) return true;
      // 不保证按请求顺序返回，不重排的话 num 会和行对不上。
      const byId = new Map(songs.map((song) => [Number(song.id), song]));
      const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
      const added = transformSongData(ordered, { offset: rows.value.length, sourceId });
      rows.value = [...rows.value, ...added];
      return true;
    } catch (err) {
      console.error("[playlist] hydrate failed", err);
      return false;
    }
  };

  /** 在途的那一块。滚到底和整表补齐可能同时要，共享同一个 promise；跨歌单不共享。 */
  let inFlight: { token: number; promise: Promise<boolean> } | null = null;

  /** 按 manifest 顺序补足下一块。 */
  const hydrateMore = (): Promise<boolean> => {
    if (inFlight?.token === token) return inFlight.promise;
    const ids = manifest.value.slice(cursor.value, cursor.value + HYDRATE_CHUNK);
    if (!ids.length) return Promise.resolve(false);
    const entry = { token } as { token: number; promise: Promise<boolean> };
    entry.promise = fetchChunk(ids, token).finally(() => {
      // 迟到的旧块不能把新块的状态清掉。
      if (inFlight !== entry) return;
      inFlight = null;
      hydrating.value = false;
    });
    inFlight = entry;
    hydrating.value = true;
    return entry.promise;
  };

  /** 连续补块直到至少有 `count` 行，或 `keepGoing` 说不必了。 */
  const hydrateUntil = async (count: number, keepGoing = () => true) => {
    const own = token;
    const wanted = () =>
      isCurrent(own) && cursor.value < manifest.value.length && rows.value.length < count;
    while (wanted() && (await hydrateMore())) {
      // 一块要解析 JSON 再建一千个行对象，缓存全中时十块会连成一个长任务。
      if (wanted()) await yieldToBrowser();
      if (!keepGoing()) return;
    }
  };

  /**
   * 采用服务端的 manifest。前缀长度不变（用户滚到哪就还在哪），成员与顺序以它为准；前缀里缺的那几行
   * ——也只有那几行——补一次请求。
   */
  const adopt = async (ids: number[], own: number) => {
    manifest.value = ids;
    const target = ids.slice(0, rows.value.length);
    const have = new Map(rows.value.map((row) => [rowId(row), row]));
    const missing = target.filter((id) => !have.has(id));
    if (missing.length) {
      try {
        const songs = (await fetchSongDetail(missing))?.songs ?? [];
        for (const row of transformSongData(songs, { sourceId })) have.set(rowId(row), row);
      } catch (err) {
        console.error("[playlist] adopt hydrate failed", err);
      }
    }
    if (!isCurrent(own)) return;
    rows.value = renumber(target.map((id) => have.get(id)).filter(Boolean));
    if (target.length) cursor.value = target.length;
  };

  return {
    manifest,
    rows,
    hydrating,
    done,
    reset,
    currentToken,
    isCurrent,
    seed,
    hydrateMore,
    hydrateUntil,
    adopt,
  };
};

export type PlaylistTracks = ReturnType<typeof usePlaylistTracks>;
