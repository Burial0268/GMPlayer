import { hintTracks } from "@/utils/ncm/prefetch";
import type { MusicStore } from "../musicData";

/**
 * 告诉内嵌协议层：接下来大概会用到哪几首歌的歌词和详情。
 *
 * 每次切歌都要取歌词，而歌词是永远不变的——所以在当前这首还在播的时候就先取
 * 好，切过去就是 0 请求。这里只发提示，不等结果：Rust 侧对提示做了限流（并发
 * 有上限、被网易限速时直接丢弃、排不上就不排队），所以猜错了也不会让用户正在
 * 等的请求变慢。
 *
 * **只提示后面的歌，不提示当前这首。** 当前这首的歌词/详情马上就会有真实请求
 * 发出去，提示和它是同一瞬间，`inflight` 会把两者合成一个请求——也就是说提示
 * 当前这首不省任何东西，只是白占一个并发额度，把真正有用的提示挤掉。
 *
 * 播放链路的 URL 不在这里预取——它是带签名会过期的，那是
 * `NativeQueuePrefill` 的事。
 */
export const hintUpcomingSongs = ({ persistData }: MusicStore, currentIndex: number): void => {
  const playlist = persistData.playlists;
  const n = playlist.length;
  // 单曲循环的「下一首」就是这一首。随机模式照常提示：顺序已经在队列里，猜得准。
  if (n < 2 || persistData.playSongMode === "single") return;
  // The next song, the one in-app "previous" goes back to, then the one after next — last,
  // since a hint that finds no permit is dropped and that one is hinted again as the next.
  const indices = new Set([1, -1, 2].map((step) => (currentIndex + step + n) % n));
  indices.delete(currentIndex);
  const ids = [...indices]
    .map((index) => playlist[index])
    // 本地曲目没有网易 id，提示它等于让协议层去查一首不存在的歌。
    .filter((song) => song?.id !== undefined && !song.local?.uri)
    .map((song) => song.id);
  if (ids.length) hintTracks(ids);
};
