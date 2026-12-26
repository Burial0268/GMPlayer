import type { TrackIdentity } from "@gmplayer/audio-protocol";
import { trackIdentityKey } from "@gmplayer/audio-protocol/identity";
import { setOrderBase } from "@/utils/AudioContext/native/NativeManifestRevision";
import { activeSound } from "@/utils/AudioContext/sound/SoundManager";
import { isBackendSound } from "@/utils/AudioContext/sound/types";
import { logNative } from "@/utils/tauri/core/nativeLog";
import { isTauri } from "@/utils/tauri/core/runtime";
import type { MusicStore } from "../musicData";
import { createQueueShuffleState, type PersistData, type SongData } from "../musicTypes";
import { playbackEngine } from "../playbackEngine";

type PlayMode = PersistData["playSongMode"];

/**
 * Fisher-Yates，就地打乱。
 *
 * 只在普通数组上用（调用方先 slice）：直接洗 reactive 数组的话，每次交换都是
 * 两次写入，会把整条队列的依赖反复通知一遍。
 */
export const shuffleInPlace = <T>(list: T[]): T[] => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};

/**
 * 用 `next`（同一批歌的另一种排列）就地替换队列顺序，并把游标挪到它原本那
 * 首歌的新位置。
 *
 * 写入次序是刻意安排的，不是风格问题。Player 的切歌 watcher 是
 * `flush: "sync"` 的，它唯一认的值就是 `playlists[playSongIndex]`：先整表
 * 赋值再改索引会留下一个中间态——游标指着另一首歌——watcher 立刻当成切歌，
 * 清掉进度，并在 500ms 后把正在播的这首从头加载一遍。
 *
 * 所以这里先把锚点写进它的新槽位（此刻它在新旧两个槽位上各有一份），再移动
 * 游标，最后才写其余槽位：全过程 `playlists[playSongIndex]` 始终是同一首歌，
 * watcher 一次都不会被触发。
 */
export const applyQueueOrder = ({ persistData }: MusicStore, next: SongData[]): boolean => {
  const list = persistData.playlists;
  if (!list.length || next.length !== list.length) return false;
  const anchor = list[persistData.playSongIndex];
  let cursorIndex = anchor ? next.indexOf(anchor) : -1;
  if (cursorIndex < 0) cursorIndex = next.findIndex((song) => song?.id === anchor?.id);
  if (cursorIndex < 0) return false;

  list[cursorIndex] = next[cursorIndex];
  persistData.playSongIndex = cursorIndex;
  // One batched trigger: per-slot writes ran every sync deep subscriber (Pinia devtools) n times.
  list.splice(0, next.length, ...next);
  return true;
};

/**
 * 队列顺序变了之后的善后：已经算好的「下一首」全是按旧顺序算的，一律作废。
 */
export const afterQueueReordered = (music: MusicStore): void => {
  playbackEngine.cancelNativeQueuePrefill();
  playbackEngine.getAudioPreloader().cleanup();
  // 已 prepare 但还没发声的过渡指向旧的下一首；正在发声的 crossfade 不打断。
  const autoMix = playbackEngine.getAutoMixEngine();
  if (!autoMix.isCrossfading() && autoMix.isHandoffActive()) autoMix.cancelCrossfade();
  // 索引变了，恢复快照要跟上。
  music.checkpointPlaySongTime(true);
  music.hintUpcomingSongs(music.persistData.playSongIndex);
};

/**
 * 打乱队列本身，把随机模式变成「对一个已经乱了的队列做顺序遍历」。
 *
 * 不在即将切歌时摇骰子，因为「下一首」必须在没有 JS 的情况下也算得出来。
 * 安卓后台会被 binder 直接杀掉 WebView：现摇的下标只活在那一次调用里，进程
 * 一重启就什么都不记得，于是刚放过的歌立刻又被抽中，听起来就是在几首歌之间
 * 来回打转。排列一旦落在 playlists 里，就跟着 persistData 一起持久化，前后端
 * 都只需要「当前下标 ± 1」，一轮之内每首歌恰好一次。
 *
 * 正在播的那首钉在队首：这一轮剩下的都还没放过，和后端
 * `ManifestStore::set_mode` 把它钉在 slot 0 的约定一致。
 *
 * 打乱前的次序按 id 记进 preShuffleOrder，退出随机模式时用它还原。
 *
 * 只有 Web/WASM 在这里真的洗牌；Tauri 下排列由 Rust 持有（见
 * `ManifestStore::set_owning_order`），这里只记快照。
 */
export const shuffleQueue = (music: MusicStore): boolean => {
  const { persistData } = music;
  const list = persistData.playlists;
  if (list.length < 2) return false;
  if (!persistData.preShuffleOrder.length) {
    persistData.preShuffleOrder = list.map((song) => song.id);
  }
  // Tauri：排列归后端所有，前端不洗牌，只等 NativeQueueOrderChanged。
  // 自己再洗一份就是两个写者——后端按它的顺序走，界面按另一个顺序显示。
  if (isTauri()) {
    // 还没有 sound 说明后端没见过我们的列表：它的第一份 manifest 会被当作
    // 「上次的队列」原样信任，所以得明说这次要洗。有 sound 时后端已经收到
    // 模式切换（或马上会收到 manifest），自己会洗，再请求只会洗两次。
    if (!isBackendSound(activeSound.value)) playbackEngine.requestNativeReshuffle();
    return false;
  }
  const next = shuffleInPlace<SongData>(list.slice());
  const anchorId = list[persistData.playSongIndex]?.id;
  const at = next.findIndex((song) => song?.id === anchorId);
  if (at > 0) [next[0], next[at]] = [next[at], next[0]];
  const changed = applyQueueOrder(music, next);
  if (changed) persistData.shuffleState = createQueueShuffleState(true);
  return changed;
};

/**
 * 还原打乱前的顺序。打乱期间新加进来的歌不在快照里，按当前相对次序排在末尾。
 */
export const restoreQueueOrder = (music: MusicStore): boolean => {
  const { persistData } = music;
  persistData.shuffleState = null;
  if (!persistData.preShuffleOrder.length) return false;
  const next = music.getNaturalPlaylistOrder.map((index) => persistData.playlists[index]);
  persistData.preShuffleOrder = [];
  return applyQueueOrder(music, next);
};

/**
 * 启动时只补没有 shuffle 状态的旧队列。已完成的排列原样恢复，未完成的请求
 * 由 publisher 携带同一个 id 重试；preShuffleOrder 只负责退出随机时还原。
 */
export const ensureShuffled = (music: MusicStore): void => {
  const { persistData } = music;
  if (persistData.personalFmMode || persistData.playSongMode !== "random") return;
  if (persistData.shuffleState) {
    if (!isTauri() && !persistData.shuffleState.applied && shuffleQueue(music)) {
      afterQueueReordered(music);
    }
    return;
  }
  if (isTauri()) {
    // 队列是老版本留下的自然序：快照它，并让后端洗一次。
    const list = persistData.playlists;
    if (list.length < 2) return;
    persistData.preShuffleOrder = list.map((song) => song.id);
    playbackEngine.requestNativeReshuffle();
    return;
  }
  if (shuffleQueue(music)) playbackEngine.publishNativeManifest();
};

/**
 * 让队列顺序跟上播放模式：进随机就打乱，出随机就还原。
 *
 * 单曲循环也算「出随机」——随机顺序只在 playSongMode === "random" 期间存在，
 * 这样「列表是否被打乱」永远能从模式一眼看出来，不需要额外的状态位。
 *
 * 重发 manifest 由调用方负责（它们本来就要发）。
 */
export const followPlayMode = (music: MusicStore, previousMode: PlayMode): void => {
  const mode = music.persistData.playSongMode;
  if (mode === previousMode) return;
  let reordered = false;
  if (mode === "random") reordered = shuffleQueue(music);
  else if (previousMode === "random") reordered = restoreQueueOrder(music);
  if (reordered) afterQueueReordered(music);
};

/**
 * 采纳后端上报的播放模式。
 *
 * 通知栏按钮按下时后端才是唯一权威，此时可能连 WebView 都没有。与
 * setPlaySongMode 的区别是不吐司、不回推 controls（那会绕回来），但队列顺序
 * 必须照样跟着变——随机模式的顺序就装在 playlists 里。
 */
export const adoptPlayMode = (
  music: MusicStore,
  mode: PlayMode,
  backendOrdered = false,
): boolean => {
  const { persistData } = music;
  const previousMode = persistData.playSongMode;
  if (persistData.personalFmMode || mode === previousMode) return false;
  persistData.playSongMode = mode;
  // 启动采纳：后端已经有排列，马上会通过快照交过来。这里若走
  // followPlayMode，没有 sound 的冷启动会被当成「要后端重洗」，
  // 把它手里的排列扔掉。
  if (!(backendOrdered && mode === "random")) followPlayMode(music, previousMode);
  return true;
};

const keyOf = (song: SongData): string | null =>
  song?.local?.uri
    ? trackIdentityKey({ provider: "local", path: String(song.local.uri) })
    : trackIdentityKey({ provider: "netease", id: String(song?.id) });

/**
 * `list` in the backend's order. Matched on identity: positions are what a list edit invalidates.
 * 后端没提到的歌（比如还没发布的新加歌曲）和后端的 rebase_order 一个规则：放在它在当前队列里
 * 前驱的后面，找不到前驱就放队首。
 */
const mirrorOrder = (list: SongData[], order: TrackIdentity[]): SongData[] => {
  // 同一首歌可以在队列里出现多次：每个出现只消费一次。
  const pending = new Map<string, SongData[]>();
  for (const song of list) {
    const key = keyOf(song);
    if (key === null) continue;
    const bucket = pending.get(key);
    if (bucket) bucket.push(song);
    else pending.set(key, [song]);
  }
  const next: SongData[] = [];
  const taken = new Set<SongData>();
  for (const identity of order) {
    const key = trackIdentityKey(identity);
    const song = key === null ? undefined : pending.get(key)?.shift();
    if (!song) continue;
    next.push(song);
    taken.add(song);
  }
  list.forEach((song, i) => {
    if (taken.has(song)) return;
    let before = i - 1;
    while (before >= 0 && !taken.has(list[before])) before--;
    next.splice(before < 0 ? 0 : next.indexOf(list[before]) + 1, 0, song);
    taken.add(song);
  });
  return next;
};

export interface BackendOrderOptions {
  force?: boolean;
  shuffleId?: string | null;
  orderGeneration?: number;
}

/**
 * 按后端上报的随机排列重排队列（只 Tauri）。
 *
 * 后端是排列的唯一写者：前端在这里镜像它，而不是自己洗一份。
 *
 * 默认只在随机模式下生效：模式事件晚到时，一个迟到的排列不该把已经还原的
 * 自然序队列又打乱。`force` 给启动时的快照采纳用，那时模式刚刚被采纳完。
 * 游标跟着歌走（applyQueueOrder 锚定当前这首），这里不动播放。
 *
 * shuffleId 确认的是一次请求，不是恰好更新了 manifest 的某个修订。
 */
export const adoptBackendOrder = (
  music: MusicStore,
  order: TrackIdentity[],
  revision: number,
  options: BackendOrderOptions,
): boolean => {
  const { persistData } = music;
  if (!isTauri() || persistData.personalFmMode) return false;
  const shuffle = persistData.shuffleState;
  if (shuffle && !shuffle.applied && options.shuffleId && options.shuffleId !== shuffle.id) {
    logNative("info", `[queueOrder] ignored answer for superseded shuffle ${options.shuffleId}`);
    return false;
  }
  if (!options.force && persistData.playSongMode !== "random") {
    // A late order for a mode the user already left: dropped on purpose.
    logNative(
      "info",
      `[queueOrder] ignored ${order.length} tracks, store mode=${persistData.playSongMode}`,
    );
    return false;
  }
  const list = persistData.playlists;
  if (!list.length || !order.length) return false;
  const next = mirrorOrder(list, order);

  // Restore data is independent of the proof that this permutation landed.
  if (!persistData.preShuffleOrder.length) {
    persistData.preShuffleOrder = list.map((song) => song.id);
  }
  const unchanged = next.every((song, index) => song === list[index]);
  const before = music.getPlaySongData?.id;
  if (!unchanged && !applyQueueOrder(music, next)) return false;
  const shuffleId = options.shuffleId ?? shuffle?.id ?? "legacy:applied";
  if (shuffle?.id !== shuffleId || !shuffle.applied) {
    persistData.shuffleState = { id: shuffleId, applied: true };
  }
  // Our queue now is the backend's order, so later edits of it are ours to publish.
  if (options.orderGeneration !== undefined) setOrderBase(options.orderGeneration);
  if (unchanged) return false;
  afterQueueReordered(music);
  // 后端报告前进用的是条目里的 playlistIndex，收到这份队列之前那还是镜像前的
  // 位置（按 identity 纠正只覆盖网易曲目）。它 rebase 出的是同一个排列，不会
  // 再回事件。
  playbackEngine.publishNativeManifest();
  logNative(
    "info",
    `[queueOrder] mirrored backend order at rev ${revision}: ${order.length} tracks, ${list.length} in queue, ` +
      `force=${options.force === true}, playing=${before} now at index ${persistData.playSongIndex}`,
  );
  return true;
};
