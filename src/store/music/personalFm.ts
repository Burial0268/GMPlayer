import { nextTick } from "vue";
import type { NativeFmSnapshot } from "@gmplayer/audio-protocol";
import { getPersonalFm, setFmTrash } from "@/api/home";
import { tGlobal } from "@/locale";
import { fmSongId, isNewNativeFmSnapshot } from "@/utils/AudioContext/native/PersonalFmState";
import {
  nextNativePersonalFm,
  startNativePersonalFm,
  stopNativePersonalFm,
  trashNativePersonalFm,
} from "@/utils/AudioContext/native/NativePersonalFm";
import { SoundManager } from "@/utils/AudioContext/sound/SoundManager";
import { likedPlaylistId, notifyPlaylistNeedsReconcile } from "@/utils/library/playlistMutations";
import { asRawEntries, asRawEntry } from "@/utils/rawEntry";
import { isTauri } from "@/utils/tauri/core/runtime";
import { getSongTime } from "@/utils/timeTools";
import type { MusicStore } from "../musicData";
import type { SongData } from "../musicTypes";
import { playbackEngine } from "../playbackEngine";
import useUserDataStore from "../userData";

/** Browser/WASM FM runway. Tauri uses the native reservoir instead. */
const BUFFER_TARGET = 8;
const BUFFER_LOW_WATER = 4;
const MAX_REFILL_FETCHES = 3;
const RETRY_DELAYS_S = [5, 15, 30, 60, 120, 300];

/** 已 trash 的 FM 曲目 id（会话级）。续缓冲时据此过滤，别把刚踩掉的歌又拉回来。 */
const dislikedIds = new Set<number>();
// Answers to a request made before the mode last changed are dropped.
let generation = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;
let waiting = false;
let nativeStarting = false;

const cancelRetry = (): void => {
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
};

/** FM returns artists/alias/mvid rather than ordinary song-detail fields. */
const toFmSong = (data: any): SongData | null => {
  const id = fmSongId(data?.id);
  if (id === null) return null;
  return asRawEntry({
    id,
    name: data.name,
    artist: data.artists,
    album: data.album,
    alia: data.alias,
    time: getSongTime(data.duration),
    fee: data.fee,
    pc: data.pc ?? null,
    mv: data.mvid,
  });
};

const toNativeSeed = (song: SongData): Record<string, any> | null =>
  song?.id
    ? {
        id: String(song.id),
        name: song.name,
        artists: song.artist,
        album: song.album,
        alias: song.alia,
        fee: song.fee,
        pc: song.pc,
        mvid: song.mv,
      }
    : null;

/** FM 缓冲中游标之后仍有多少首（runway 深度）。 */
const remainingRunway = ({ persistData }: MusicStore): number =>
  persistData.playlists.length - 1 - persistData.playSongIndex;

const fetchBatch = async (): Promise<any[]> => {
  const res: any = await getPersonalFm();
  return Array.isArray(res?.data) ? res.data : [];
};

/** 把缓冲头设为当前并播放。 */
const playHead = (music: MusicStore): void => {
  music.persistData.playSongIndex = 0;
  music.commitPlaySongIndex(0);
  music.setPlayState(true);
  playbackEngine.publishNativeManifest({ force: true });
};

/**
 * 把一批 /personal_fm 原始数据并进 FM 缓冲末尾。
 *
 * 去重：跳过缓冲里已有的 id、以及已被 trash 的 id。返回实际新增数。
 */
const ingest = (music: MusicStore, list: any[]): number => {
  const buffer = music.persistData.playlists;
  const seen = new Set(buffer.map((song) => Number(song?.id)));
  const additions: SongData[] = [];
  for (const raw of list) {
    const song = toFmSong(raw);
    if (!song || seen.has(song.id) || dislikedIds.has(song.id)) continue;
    seen.add(song.id);
    additions.push(song);
  }
  if (additions.length) buffer.push(...additions);
  return additions.length;
};

const scheduleRetry = (music: MusicStore): void => {
  if (isTauri() || retryTimer !== null || !music.playState) return;
  const mine = generation;
  const delay = RETRY_DELAYS_S[Math.min(retryAttempt++, RETRY_DELAYS_S.length - 1)];
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (mine === generation && music.persistData.personalFmMode && music.playState) {
      void refillFmBuffer(music);
    }
  }, delay * 1000);
};

/** A pause stops asking for more radio; playing again resumes a wait for it. */
export const followFmPlayState = (music: MusicStore, playing: boolean): void => {
  if (!playing) cancelRetry();
  else if (waiting && !isTauri()) scheduleRetry(music);
};

export const adoptNativeFmSession = (
  music: MusicStore,
  session: NativeFmSnapshot | null,
): boolean => {
  if (session && !isNewNativeFmSnapshot(music.nativeFmSession, session)) return false;
  music.nativeFmSession = session;
  if (!session) return true;
  nativeStarting = false;
  const { persistData } = music;
  persistData.personalFmMode = true;
  const songs = session.tracks.map((track) => toFmSong(track.song)).filter(Boolean) as SongData[];
  const identity = session.currentIdentity;
  const index =
    identity?.provider === "netease"
      ? songs.findIndex((song) => String(song.id) === identity.id)
      : -1;
  // Native FM's watcher never loads; the load/status event attaches after these rows exist.
  persistData.playlists = asRawEntries(songs);
  persistData.playSongIndex = Math.max(0, index);
  if (index >= 0) persistData.personalFmData = songs[index];
  // Play state and loading follow the backend's phase (a waiting radio is
  // `resolving`); only a refill that keeps failing is radio's own to show.
  if (session.waiting && session.desiredPlaying && session.error) {
    music.isLoadingSong = true;
    music.loadingStage = "stalled";
  } else if (music.loadingStage === "stalled") {
    music.loadingStage = "idle";
    music.settleLoading();
  }
  return true;
};

export const applyNativeFmTrashResult = (
  music: MusicStore,
  result: { sessionId: number; id: string; error: string | null },
): void => {
  if (result.sessionId !== music.nativeFmSession?.sessionId) return;
  if (result.error) {
    $message.error(tGlobal("runtime.fmTrashError"));
    return;
  }
  const id = Number(result.id);
  if (Number.isSafeInteger(id)) music.applyLikeState(id, false);
  notifyPlaylistNeedsReconcile(likedPlaylistId());
};

const setNativeMode = (music: MusicStore, value: boolean): void => {
  playbackEngine.cancelNativeQueuePrefill();
  if (!value) {
    nativeStarting = false;
    stopNativePersonalFm(music.nativeFmSession?.sessionId ?? null);
    music.nativeFmSession = null;
    music.persistData.personalFmMode = false;
    return;
  }
  if (music.nativeFmSession || nativeStarting) return;
  nativeStarting = true;
  // Retire the old controller before Start, so its late load cannot pause FM.
  SoundManager.unload();
  music.persistData.personalFmMode = true;
  music.isLoadingSong = true;
  music.playState = true;
  startNativePersonalFm(toNativeSeed(music.persistData.personalFmData as SongData));
};

export const setPersonalFmMode = (music: MusicStore, value: boolean): void => {
  generation++;
  cancelRetry();
  waiting = false;
  retryAttempt = 0;
  music.fmRefilling = false;
  if (isTauri()) {
    setNativeMode(music, value);
    return;
  }
  music.persistData.personalFmMode = value;
  if (!value) {
    playbackEngine.publishNativeManifest({ force: true });
    return;
  }
  // 进入 FM：不再撤销 manifest。既然现在预取了一批曲目（见 BUFFER_* 与
  // refillFmBuffer），就把这批交给后端 planner 自行推进——这正是 Android 后台
  // JS 被 Binder 冻结时下一首仍能播出、native 线程不再卡死的关键。
  playbackEngine.stopActiveSound();
  const head = music.persistData.personalFmData as SongData;
  if (!head?.id) {
    loadPersonalFm(music);
    return;
  }
  // 已有展示头：把它作为缓冲的第一首，游标归零，随后后台续满。
  music.persistData.playlists = [head];
  playHead(music);
  void refillFmBuffer(music);
};

/**
 * 首页卡片预览：只拉一首更新展示头，不动播放队列。展示 data[2]（网易此位常是
 * "真正推荐"）或 data[0]，且不与上一次展示的同名重复。
 */
const showPreview = (music: MusicStore, list: any[]): void => {
  const preview = toFmSong(list[2] ?? list[0]);
  if (!preview) return;
  const shownName = (music.persistData.personalFmData as SongData)?.name;
  music.persistData.personalFmData =
    shownName && shownName === preview.name ? (toFmSong(list[0]) ?? preview) : preview;
};

/**
 * 播种 / 预览私人 FM。
 *
 * 非 FM 模式只更新展示头；FM 模式整批并进缓冲，把缓冲头设为当前并播放，随后续满。
 */
export const loadPersonalFm = (music: MusicStore): void => {
  if (isTauri() && music.persistData.personalFmMode) return;
  const mine = generation;
  const previewOnly = !music.persistData.personalFmMode;
  fetchBatch()
    .then((list) => {
      if (mine !== generation) return;
      if (!list.length) {
        $message.error(tGlobal("runtime.personalFmError"));
        return;
      }
      if (previewOnly) {
        showPreview(music, list);
        return;
      }
      ingest(music, list);
      const head = music.persistData.playlists[0];
      if (!head?.id) {
        $message.error(tGlobal("runtime.personalFmError"));
        return;
      }
      music.persistData.personalFmData = head;
      music.persistData.playSongIndex = 0;
      playbackEngine.stopActiveSound();
      playHead(music);
      if (remainingRunway(music) < BUFFER_TARGET) void refillFmBuffer(music);
    })
    .catch((err: any) => {
      console.error(tGlobal("runtime.personalFmError"), err);
      $message.error(tGlobal("runtime.personalFmError"));
    });
};

/** Whether the mode is still the one a refill was started for. */
const isCurrent = (music: MusicStore, mine: number): boolean =>
  mine === generation && music.persistData.personalFmMode;

/** Fetches until the buffer is full, Netease has nothing new, or the mode changed. */
const fillBuffer = async (music: MusicStore, mine: number): Promise<void> => {
  // 网易可能整批返回重复曲，用 MAX_REFILL_FETCHES 兜底避免空转。
  for (let fetches = 0; fetches < MAX_REFILL_FETCHES; fetches++) {
    if (remainingRunway(music) >= BUFFER_TARGET) return;
    let list: any[];
    try {
      list = await fetchBatch();
    } catch (err) {
      console.error(tGlobal("runtime.personalFmError"), err);
      return;
    }
    // 一首都没并进来（整批重复）就别再空转。
    if (!isCurrent(music, mine) || !ingest(music, list)) return;
    playbackEngine.publishNativeManifest({ force: true });
  }
};

/**
 * 把 FM 缓冲续满到 BUFFER_TARGET。
 *
 * 带并发闸（fmRefilling）。每成功并进一批就重发 manifest，让后端尽快拿到更长的可播缓冲。
 */
export const refillFmBuffer = async (music: MusicStore): Promise<void> => {
  if (isTauri() || !music.persistData.personalFmMode || music.fmRefilling) return;
  const mine = generation;
  music.fmRefilling = true;
  try {
    await fillBuffer(music, mine);
  } finally {
    if (mine === generation) music.fmRefilling = false;
  }
  if (!isCurrent(music, mine) || !waiting || !music.playState) return;
  if (remainingRunway(music) <= 0) {
    scheduleRetry(music);
    return;
  }
  waiting = false;
  retryAttempt = 0;
  advanceFmToNext(music);
};

/**
 * 手动切到 FM 的下一首（用户按「下一首」或踩掉当前曲）。
 *
 * FM 只往前走。丢掉已听历史、把新的当前固定在缓冲 0 位：既让 Player 的 sync
 * watcher 换歌，又把缓冲尺寸压住。缓冲见底才会现拉（正常预取下不会走到）。
 */
export const advanceFmToNext = (music: MusicStore): boolean => {
  if (isTauri()) {
    nextNativePersonalFm();
    return true;
  }
  const { persistData } = music;
  // 游标之后没被踩过的歌。
  const [next, ...rest] = persistData.playlists
    .slice(persistData.playSongIndex + 1)
    .filter((song) => song?.id && !dislikedIds.has(Number(song.id)));
  playbackEngine.stopActiveSound();
  if (!next) {
    // 缓冲见底（或剩下的全被踩过）：拉一批再前进。
    waiting = true;
    music.isLoadingSong = true;
    music.loadingStage = "stalled";
    if (retryTimer === null) void refillFmBuffer(music);
    return true;
  }
  // 先整表换成 [next, ...后续未被踩的 runway]，再把游标归零：中间态由 getPlaySongData
  // 的 generation 守卫兜住。
  persistData.playlists = [next, ...rest];
  persistData.playSongIndex = 0;
  persistData.personalFmData = next;
  music.commitPlaySongIndex(0);
  music.resetSongLyricState();
  music.isLoadingSong = true;
  void nextTick().then(() => {
    if (persistData.playlists.length > 0) music.setPlayState(true);
  });
  playbackEngine.publishNativeManifest({ force: true });
  if (remainingRunway(music) < BUFFER_LOW_WATER) void refillFmBuffer(music);
  return true;
};

export const dislikeFmSong = (music: MusicStore, id: number): void => {
  if (!useUserDataStore().userLogin) {
    $message.error(tGlobal("runtime.needLogin"));
    return;
  }
  if (isTauri() && music.nativeFmSession) {
    trashNativePersonalFm(music.nativeFmSession.sessionId, String(id));
    return;
  }
  const mine = generation;
  setFmTrash(id).then((res: any) => {
    if (mine !== generation) return;
    if (res.code !== 200) {
      $message.error(tGlobal("runtime.fmTrashError"));
      return;
    }
    // 记下被踩的 id：advanceFmToNext 会跳过它、续缓冲也会过滤它，避免刚踩掉又拉回来。
    dislikedIds.add(Number(id));
    if (isTauri()) {
      // Disliking the home preview starts fresh FM, never advances the ordinary queue.
      music.persistData.personalFmData = {};
      music.setPersonalFmMode(true);
    } else {
      music.persistData.personalFmMode = true;
      advanceFmToNext(music);
    }
    // Trashing an FM track also takes it out of 我喜欢的音乐 when it was
    // in there. Reconcile rather than patch: the exact effect is
    // Netease's to decide, and a guessed count would stay wrong until
    // the next navigation.
    notifyPlaylistNeedsReconcile(likedPlaylistId());
  });
};
