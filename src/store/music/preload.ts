import { resolveSongUrl } from "@/utils/AudioContext/resolveSongUrl";
import { hintTracks } from "@/utils/ncm/prefetch";
import { isAudioBackendRuntimeAvailable } from "@/utils/tauri/audio/backendRuntime";
import type { MusicStore } from "../musicData";
import type { SongData } from "../musicTypes";
import { playbackEngine } from "../playbackEngine";

const PRELOAD_COUNT = 5;
/** 集合只用来避免重复预取；清空后重新预取会直接命中浏览器 HTTP 缓存，代价可忽略。 */
const MAX_REMEMBERED = 500;

const skipReason = (music: MusicStore): string | null => {
  if (isAudioBackendRuntimeAvailable()) return "audio-backend runtime 已接管播放";
  if (playbackEngine.getAudioPreloader().isPreloading) return "AudioPreloader 正在处理下一首";
  const { personalFmMode, playlists, playSongMode } = music.persistData;
  if (personalFmMode) return "私人 FM 模式";
  // 单曲循环没有「下一首」可预取。随机模式有：顺序就装在队列里
  // （见 shuffleQueue），下一首就是下一格。
  if (playlists.length < 2 || playSongMode === "single") {
    return `歌曲数 ${playlists.length} / 播放模式 ${playSongMode}`;
  }
  return null;
};

const urlOf = async (song: SongData): Promise<{ song: SongData; url: string } | null> => {
  try {
    const result = await resolveSongUrl(song);
    if (result) return { song, url: result.url };
    console.warn(`${song.name} 无法获取 URL，跳过预加载`);
  } catch (err) {
    console.error(`获取 ${song.name} URL 失败`, err);
  }
  return null;
};

const fetchInto = async (seen: Set<number>, song: SongData, url: string): Promise<void> => {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Response status: ${response.status}`);
    console.log(`歌曲 ${song.name} 预加载完成`);
    if (seen.size >= MAX_REMEMBERED) seen.clear();
    seen.add(song.id);
  } catch (err) {
    console.warn(`歌曲 ${song.name} 预加载请求失败`, err);
  }
};

/** Web only: has the browser cache the audio of the songs coming up. */
export const preloadUpcomingSongs = async (music: MusicStore): Promise<void> => {
  const reason = skipReason(music);
  if (reason) {
    console.log(`预加载已跳过：${reason}`);
    return;
  }
  const { playlists, playSongIndex } = music.persistData;
  const seen = music.preloadedSongIds;
  const songs = Array.from(
    { length: PRELOAD_COUNT + 1 },
    (_, step) => playlists[(playSongIndex + step) % playlists.length],
  ).filter((song) => song && !seen.has(song.id));
  if (!songs.length) {
    console.log("没有需要预加载的新歌曲");
    return;
  }
  console.log("即将并行预加载歌曲:", songs.map((song) => song.name).join(", "));
  const found = (await Promise.all(songs.map(urlOf))).filter((entry) => entry !== null);
  if (!found.length) return;
  await Promise.all(found.map(({ song, url }) => fetchInto(seen, song, url)));
  console.log("本批次预加载任务全部结束");
};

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
