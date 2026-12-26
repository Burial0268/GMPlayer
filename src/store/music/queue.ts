import { tGlobal } from "@/locale";
import { activeSound, SoundManager } from "@/utils/AudioContext/sound/SoundManager";
import { isBackendSound } from "@/utils/AudioContext/sound/types";
import { asRawEntries, asRawEntry } from "@/utils/rawEntry";
import { isTauri } from "@/utils/tauri/core/runtime";
import type { MusicStore } from "../musicData";
import { createQueueShuffleState, type SongData } from "../musicTypes";
import { playbackEngine } from "../playbackEngine";
import { afterQueueReordered, applyQueueOrder, shuffleInPlace } from "./order";

/** Ends an AutoMix handoff that has begun, however far it is. */
export const cancelHandoff = (): void => {
  const autoMix = playbackEngine.getAutoMixEngine();
  if (autoMix.isHandoffActive()) autoMix.cancelCrossfade();
};

/** 把「正在播」的下标夹回队列范围内。 */
const clampCursor = ({ persistData }: MusicStore): void => {
  persistData.playSongIndex = Math.min(
    Math.max(0, persistData.playSongIndex),
    Math.max(0, persistData.playlists.length - 1),
  );
};

/** What was made ready for the old queue is of no use for the new one. */
const announceNewQueue = (music: MusicStore): void => {
  music.preloadedSongIds.clear();
  playbackEngine.getAudioPreloader().cleanup();
  playbackEngine.publishNativeManifest();
};

/** 与「播放器实际加载的歌曲」比较，而不是 playlists[playSongIndex]：队列可能刚被整表替换。 */
export const loadedSongId = (music: MusicStore): number | null | undefined =>
  music.playingSongId ?? music.getPlaySongData?.id;

export const replaceQueue = (music: MusicStore, value: SongData[]): void => {
  const { persistData } = music;
  if (isTauri() && (music.nativeFmSession || persistData.personalFmMode)) {
    music.setPersonalFmMode(false);
  }
  if (value.length === 0) {
    music.clearPlaylists();
    return;
  }
  cancelHandoff();
  playbackEngine.cancelNativeQueuePrefill();
  // asRawEntries 顺带完成 slice 的拷贝职责：新数组 + 逐项标记为 raw。
  const incoming = asRawEntries(value);
  // 整表替换视为一次新的随机序。随机模式下队列本身就是随机顺序，所以在
  // 这里一次性打乱，而不是让之后每次切歌各自摇骰子。
  // Tauri 下排列由后端持有：这里只记下打乱前的次序，并要求后端重新洗一次，
  // 结果会通过 NativeQueueOrderChanged 回来（见 adoptBackendOrder）。
  if (persistData.playSongMode === "random" && incoming.length > 1) {
    persistData.preShuffleOrder = incoming.map((song) => song.id);
    if (isTauri()) {
      playbackEngine.requestNativeReshuffle();
    } else {
      shuffleInPlace(incoming);
      persistData.shuffleState = createQueueShuffleState(true);
    }
  } else {
    persistData.preShuffleOrder = [];
    persistData.shuffleState = null;
  }
  persistData.playlists = incoming;
  clampCursor(music);
  music.resetPlaySongTime();
  announceNewQueue(music);
  // 切换播放列表时，清空旧歌词，等待新歌曲歌词加载
  music.resetSongLyricState();
};

/**
 * 采纳一起听房间的共享播放列表。
 *
 * 一起听的语义是「一份列表，两个消费者」：任何一方加歌，两边都加。所以本地
 * 要跟随房间的列表，但**跟随不等于重来** —— 别人在我前面插了一首歌，不该让
 * 我正在听的这首从头开始。
 *
 * 与 replaceQueue 的区别，逐条都是为了这个：
 * - 按 playingSongId 重新锚定索引，而不是按位置 clamp（别人插队会让位置整体后移）
 * - 不 resetPlaySongTime：进度是本地播放状态，与列表内容无关
 * - 不 resetSongLyricState：歌没变，歌词不该闪
 * - 不打乱：重新洗牌就是 rebase，不是 merge
 */
export const adoptSharedQueue = (music: MusicStore, value: SongData[]): boolean => {
  if (!value?.length) return false;
  cancelHandoff();
  playbackEngine.cancelNativeQueuePrefill();

  const { persistData } = music;
  const activeSongId = loadedSongId(music) ?? null;
  persistData.playlists = asRawEntries(value);
  // 房间的顺序就是现在的顺序，本地那份「打乱前的次序」已经不描述这张表了。
  persistData.preShuffleOrder = [];
  persistData.shuffleState = null;

  const index =
    activeSongId === null
      ? -1
      : persistData.playlists.findIndex((song) => song.id === activeSongId);
  if (index >= 0) {
    persistData.playSongIndex = index;
    music.checkpointPlaySongTime(true);
  } else {
    // 正在放的歌被移出了共享列表：夹回范围内，让 Player 的 watcher 接手换歌。
    clampCursor(music);
  }
  announceNewQueue(music);
  return true;
};

/** Plays `value` now: from its place in the queue, or added at the end. */
export const playFromQueue = (music: MusicStore, value: SongData, play: boolean): void => {
  const { persistData } = music;
  cancelHandoff();
  playbackEngine.cancelNativeQueuePrefill();
  const index = persistData.playlists.findIndex((song) => song.id === value.id);
  const identityChanged = value.id !== loadedSongId(music);
  if (identityChanged) {
    console.log("Play a song that is not the same as the last one");
    try {
      playbackEngine.stopActiveSound();
      music.isLoadingSong = true;
      // 将要播放不同歌曲，立即清空旧歌词，等待新歌词加载
      music.resetSongLyricState();
    } catch (error) {
      console.error("Error:" + error);
    }
  }
  if (index === -1) {
    persistData.playlists.push(asRawEntry(value));
    music.commitPlaySongIndex(persistData.playlists.length - 1);
  } else if (identityChanged) {
    music.commitPlaySongIndex(index);
  } else if (index !== persistData.playSongIndex) {
    // 同一首歌，只是在新队列中的位置变了：仅对齐索引，
    // 不重置进度、不重新加载声音。
    persistData.playSongIndex = index;
    music.checkpointPlaySongTime(true);
  }
  playbackEngine.publishNativeManifest();
  if (play) music.setPlayState(true);
};

/** The row a song played next goes behind: the audible one, or the one a running mix brings in. */
const playNextAnchor = (music: MusicStore, activeSongId: number | null | undefined): number => {
  const { playlists, playSongIndex } = music.persistData;
  const activeIndex = playlists.findIndex((song) => song.id === activeSongId);
  const anchor = activeIndex >= 0 ? activeIndex : playSongIndex;
  // 只有真正在交叉淡入（incoming 已发声）时才锚定到 incoming 歌曲。
  // 原生 AutoMix 在开播即 prepare，_activeTransition 会存在一整首歌，
  // 此时发声的仍是 from 歌曲，用 toSongId 当锚点会整体后移一位。
  const autoMix = playbackEngine.getAutoMixEngine();
  const target = autoMix.isCrossfading() ? autoMix.resolveActiveTransitionTargetIndex(anchor) : -1;
  return target >= 0 ? target : anchor;
};

/**
 * Writes `next` over the queue, with the playing song at `cursor`. Its new slot is written before
 * the cursor moves, so `playlists[playSongIndex]` names it at every step and Player's
 * `flush: "sync"` song watcher never treats the intermediate state as a track change.
 */
const rewriteQueue = ({ persistData }: MusicStore, next: SongData[], cursor: number): void => {
  const list = persistData.playlists;
  const playing = list[persistData.playSongIndex];
  if (playing && cursor !== persistData.playSongIndex) {
    list[cursor] = playing;
    persistData.playSongIndex = cursor;
  }
  list.splice(0, list.length, ...next);
};

/**
 * 插播。随机模式下的「下一首」也是下一格，插到当前索引后面就是插播，所以不切回顺序播放：
 * 那会把用户踢出随机模式，还会顺带还原整条队列的顺序。
 */
export const playNext = (music: MusicStore, value: SongData): true | void => {
  playbackEngine.cancelNativeQueuePrefill();
  const { persistData } = music;
  const activeSongId = loadedSongId(music);
  let anchor = playNextAnchor(music, activeSongId);
  const next = persistData.playlists.slice();
  let cursor = persistData.playSongIndex;
  const from = next.findIndex((song) => song.id === value.id);
  let row = value;
  if (from === -1) {
    row = asRawEntry(value);
  } else {
    // 已经是正在播放的歌、或已经排在锚点上：无需移动。
    if (value.id === activeSongId || from === anchor) return true;
    if (from < cursor) cursor--;
    if (from < anchor) anchor--;
    row = next.splice(from, 1)[0];
  }
  next.splice(anchor + 1, 0, row);
  if (anchor + 1 <= cursor) cursor++;
  rewriteQueue(music, next, cursor);
  playbackEngine.queueNativeOrderEdit(value, persistData.playlists[anchor] ?? null);
  // 已 prepare 但尚未发声的过渡指向的是旧的「下一首」，插队后必须作废，
  // 否则后端仍会切到原来那首。已在发声的 crossfade 不打断。
  const autoMix = playbackEngine.getAutoMixEngine();
  if (!autoMix.isCrossfading() && autoMix.isHandoffActive()) autoMix.cancelCrossfade();
  playbackEngine.publishNativeManifest();
  music.checkpointPlaySongTime(true);
  $message.success(value.name + " " + tGlobal("runtime.addSongToNext"));
};

/**
 * 拖动排序：把 `from` 处的歌移到 `to`。两端必须在正在播的这首的同一侧——之后（接下来
 * 播放）或之前（循环回到开头后播放）——所以它前面的歌数不变，游标和正在发声的歌都不动。
 * 随机模式（Tauri）下排列归后端：manifest 的 orderBase 说明这份列表建立在后端当前的排列上，
 * 后端就照单采纳；orderEdits 让洗牌途中做的移动在新排列上重放，而不是被还原。
 */
export const moveInQueue = (music: MusicStore, from: number, to: number): boolean => {
  const { playlists: list, playSongIndex: current } = music.persistData;
  const side = (index: number) =>
    index < 0 || index >= list.length || index === current ? 0 : index > current ? 1 : -1;
  if (from === to || !side(from) || side(from) !== side(to)) return false;
  const next = list.slice();
  next.splice(to, 0, next.splice(from, 1)[0]);
  if (!applyQueueOrder(music, next)) return false;
  playbackEngine.queueNativeOrderEdit(next[to], next[to - 1] ?? null);
  afterQueueReordered(music);
  playbackEngine.publishNativeManifest();
  return true;
};

/**
 * 清空待播：只留正在播的这首，播放不中断（Apple Music 的「清除」）。
 *
 * 写入次序同 applyQueueOrder：先把它放进 0 号槽（此刻两个槽位都是它），再移游标，
 * 最后截断。全程 `playlists[playSongIndex]` 都是同一首，Player 的同步 watcher 不会
 * 把中间态当成切歌。
 */
export const clearUpcoming = (music: MusicStore): boolean => {
  const { persistData } = music;
  const list = persistData.playlists;
  const playing = list[persistData.playSongIndex];
  // Mid-crossfade the song coming in is the one shown playing: keep it, after the outgoing
  // song the mix still needs. Dropped, the commit would find it gone and restart the old one.
  const target = music.getCrossfadeTargetIndex;
  const kept = target >= 0 ? [list[target]] : [];
  if (!playing || list.length <= 1 + kept.length) return false;
  list[0] = playing;
  persistData.playSongIndex = 0;
  list.splice(1, list.length - 1, ...kept);
  music.preloadedSongIds.clear();
  afterQueueReordered(music);
  playbackEngine.publishNativeManifest();
  return true;
};

export const removeFromQueue = (music: MusicStore, index: number): boolean => {
  const { persistData } = music;
  const list = persistData.playlists;
  if (index < 0 || index >= list.length) return false;
  playbackEngine.cancelNativeQueuePrefill();
  const { id, name } = list[index];
  const wasCurrent = index === persistData.playSongIndex;
  if (wasCurrent) {
    playbackEngine.stopActiveSound();
  } else {
    // 删掉的正是 AutoMix 要过渡去的那首：过渡就此结束，当前这首继续播。必须在发布
    // manifest 之前发出取消，否则后端照样把它混进来。
    playbackEngine.getAutoMixEngine().cancelIfHeadingFor(id);
  }
  $message.success(name + " " + tGlobal("runtime.removeSong"));
  if (index < persistData.playSongIndex) {
    const next = list.slice();
    next.splice(index, 1);
    rewriteQueue(music, next, persistData.playSongIndex - 1);
  } else {
    list.splice(index, 1);
  }
  music.preloadedSongIds.delete(id);
  if (persistData.playlists.length === 0) {
    music.clearPlaylists();
    return true;
  }
  // Next index may have changed after removal
  playbackEngine.getAudioPreloader().cleanup();
  if (persistData.playSongIndex >= persistData.playlists.length) {
    persistData.playSongIndex = 0;
    playbackEngine.stopActiveSound();
  }
  playbackEngine.publishNativeManifest();
  if (wasCurrent) {
    // 索引现在指向后继歌曲（由 watcher 接手加载）；实际播放身份等待 load/adopt 提交。
    music.playingSongId = null;
    music.resetPlaySongTime();
  } else {
    music.checkpointPlaySongTime(true);
  }
  return true;
};

export const emptyQueue = (music: MusicStore): true => {
  music.setPersonalFmMode(false);
  cancelHandoff();
  playbackEngine.cancelNativeQueuePrefill();
  // 强语义：清空必须在拆掉 sound 之前先撤销后端 manifest，
  // 否则 planner 仍持有整表并会继续推进。
  playbackEngine.clearNativeManifest();
  playbackEngine.getAudioPreloader().cleanup();
  const sound = activeSound.value;
  if (isBackendSound(sound)) sound.clearPlaybackQueue();
  SoundManager.unload();

  Object.assign(music.persistData, {
    personalFmMode: false,
    playlists: [],
    playSongIndex: 0,
    preShuffleOrder: [],
    shuffleState: null,
  });
  music.playingSongId = null;
  music.playState = false;
  music.isLoadingSong = false;
  music.loadingStage = "idle";
  music.preloadedSongIds.clear();
  music.resetPlaySongTime();
  music.resetSongLyricState();
  return true;
};
