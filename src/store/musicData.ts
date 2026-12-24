import { defineStore, acceptHMRUpdate, storeToRefs } from "pinia";
import { nextTick, h, toRaw } from "vue";
import { getSongTime, getDailySongsDate } from "@/utils/timeTools";
import { getPersonalFm, setFmTrash } from "@/api/home";
import { getLikelist, setLikeSong } from "@/api/user";
import { getPlayListCatlist } from "@/api/playlist";
import { resolveSongUrl } from "@/utils/AudioContext/resolveSongUrl";
import useUserDataStore from "./userData";
import { NIcon } from "naive-ui";
import { PlayCycle, PlayOnce, ShuffleOne } from "@icon-park/vue-next";
import {
  soundStop,
  stopActiveSound,
  fadePlayOrPause,
  getAutoMixEngine,
  getAudioPreloader,
  SoundManager,
  cancelNativeQueuePrefill,
  publishNativeManifest,
  clearNativeManifest,
  requestNativeReshuffle,
  queueNativeOrderEdit,
  publishSessionControls,
} from "@/utils/AudioContext";
import { isBackendSound } from "@/utils/AudioContext/sound/types";
import { isAudioBackendRuntimeAvailable } from "@/utils/tauri/audio/backendRuntime";
import { tGlobal } from "@/locale";
import {
  likedPlaylistId,
  notifyPlaylistNeedsReconcile,
  notifyTrackInPlaylist,
} from "@/utils/library/playlistMutations";
import type { SongLyric } from "@/utils/LyricsProcessor";
import useMusicLyricStore from "./musicLyric";
import useMusicPersistedDataStore from "./musicPersistedData";
import useMusicPlaybackDataStore from "./musicPlaybackData";
import useMusicPlaybackResumeStore from "./musicPlaybackResume";
import useLocalLibraryStore from "./localLibrary";
import {
  createDefaultPlaySongTime,
  createQueueShuffleState,
  type PersistData,
  type PlaySongTime,
  type SongData,
} from "./musicTypes";
import { asRawEntries, asRawEntry } from "@/utils/rawEntry";
import { hintTracks } from "@/utils/ncm/prefetch";
import { isTauri } from "@/utils/tauri/core/runtime";
import type {
  NativeFmSnapshot,
  PlaybackPhase,
  PlaybackPhaseState,
  TrackIdentity,
} from "@/utils/tauri/audio/protocol";
import { trackIdentityKey } from "@/utils/tauri/audio/identity";
import { logNative } from "@/utils/tauri/core/nativeLog";
import { naturalQueueOrder } from "@/utils/library/playlistOrder";
import { fmSongId, isNewNativeFmSnapshot } from "@/utils/AudioContext/native/PersonalFmState";
import { setOrderBase } from "@/utils/AudioContext/native/NativeManifestRevision";
import { activeSound } from "@/utils/AudioContext/sound/SoundManager";
import {
  startNativePersonalFm,
  stopNativePersonalFm,
  nextNativePersonalFm,
  trashNativePersonalFm,
} from "@/utils/AudioContext/native/NativePersonalFm";

/**
 * Fisher-Yates，就地打乱。
 *
 * 只在普通数组上用（调用方先 slice）：直接洗 reactive 数组的话，每次交换都是
 * 两次写入，会把整条队列的依赖反复通知一遍。
 */
const shuffleInPlace = <T>(list: T[]): T[] => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};

/** Browser/WASM FM runway. Tauri uses the native reservoir instead. */
/** The loading display each backend phase that is not plain playback shows. */
const BACKEND_LOADING_STAGES: Partial<Record<PlaybackPhase, MusicDataState["loadingStage"]>> = {
  resolving: "resolving",
  loading: "buffering",
  buffering: "rebuffering",
  error: "error",
};

const FM_BUFFER_TARGET = 8;
const FM_BUFFER_LOW_WATER = 4;
const FM_MAX_REFILL_FETCHES = 3;

/** 已 trash 的 FM 曲目 id（会话级）。续缓冲时据此过滤，别把刚踩掉的歌又拉回来。 */
const fmDislikedIds = new Set<number>();
let fmGeneration = 0;
let fmRetryTimer: ReturnType<typeof setTimeout> | null = null;
let fmRetryAttempt = 0;
let fmWaiting = false;
let nativeFmStarting = false;
// setLikeList bookkeeping: the newest request or accepted like wins, and foreground refreshes
// are throttled.
let likeListSerial = 0;
let likeListFetchedAt = 0;
const cancelFmRetry = () => {
  if (fmRetryTimer !== null) clearTimeout(fmRetryTimer);
  fmRetryTimer = null;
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

interface AutoMixStateData {
  phase: "idle" | "analyzing" | "waiting" | "crossfading" | "finishing";
  outroType: string | null;
  outroConfidence: number;
  crossfadeStartTime: number;
  crossfadeDuration: number;
  crossfadeProgress: number;
  incomingSongName: string | null;
  incomingSongId: number | null;
  // The incoming audio is buffered and the cue can start the mix. Native says so itself; the web
  // path loads its incoming sound before it schedules anything.
  incomingReady: boolean;
  // Where the transition state starts, in the outgoing song's seconds: its outro, bounded by the
  // crossfade. 0 while nothing is scheduled.
  leadInStart: number;
  // The incoming song is audible in the mix: the outgoing song's lyric, hidden rather than emptied
  // so the player keeps its lyric layout. Read it through `autoMixHidesLyrics`.
  hiddenLyric: object | null;
  // The incoming song's clock while the mix is audible: its position less the outgoing song's, and
  // its length. The other windows show it from the start of the mix (see `player/communication`).
  incomingTimeOffset: number;
  incomingDuration: number;
}

interface MusicDataState {
  showBigPlayer: boolean;
  // It is created on the first open, not with the window.
  bigPlayerMounted: boolean;
  // The desktop player is open and its slide is over: nothing of the window under it shows.
  bigPlayerCovers: boolean;
  showPlayBar: boolean;
  showPlayList: boolean;
  playState: boolean;
  songLyric: SongLyric;
  playSongLyricIndex: number;
  dailySongsData: SongData[];
  dailySongsDate: string;
  catList: Record<string, any>;
  highqualityCatList: any[];
  isLoadingSong: boolean;
  loadingStage: "idle" | "resolving" | "buffering" | "rebuffering" | "stalled" | "error";
  /**
   * Seconds of the current track playable without waiting on the network, as
   * the native backend reports it. Equals the duration once the source has
   * landed. Stays 0 on the web path, which downloads a track before playing it.
   */
  bufferedTime: number;
  /** Last phase the native backend reported; `null` before any, and on the web. */
  backendPhase: PlaybackPhase | null;
  /** Why `backendPhase` is `error`; `null` in every other phase. */
  backendPhaseError: string | null;
  preloadedSongIds: Set<number>;
  // persistData.likeList 的查询索引。数组本身仍是持久化的唯一真源，
  // 这里只是派生索引：Array.includes 是 O(n)，而且会把整个数组登记为依赖，
  // 导致收藏任意一首歌就让所有列表行重新渲染。
  likeSet: Set<number>;
  autoMixState: AutoMixStateData;
  playSongTime: PlaySongTime;
  persistData: PersistData;
  playingSongId: number | null;
  // 私人 FM 续缓冲的并发闸：多处（切歌、播放开始、native 推进后 adopt）都会触发
  // refillFmBuffer，但同一时刻只允许跑一份，避免叠着打 /personal_fm。非持久化。
  fmRefilling: boolean;
  nativeFmSession: NativeFmSnapshot | null;
}

const useMusicDataStore = defineStore("musicData", {
  state: (): MusicDataState => {
    const persistedStore = useMusicPersistedDataStore();
    const resumeStore = useMusicPlaybackResumeStore();
    const snapshot = resumeStore.session;
    if (snapshot.songId !== null) {
      const snapshotIndex = persistedStore.persistData.playlists.findIndex(
        (song) => song.id === snapshot.songId,
      );
      if (snapshotIndex >= 0) {
        if (
          persistedStore.persistData.playSongIndex !== snapshotIndex ||
          snapshot.playSongIndex !== snapshotIndex
        ) {
          resumeStore.saveSession(snapshot.songId, snapshotIndex, snapshot.playSongTime);
        }
      } else {
        const currentIndex = persistedStore.persistData.playSongIndex;
        const currentSong = persistedStore.persistData.playlists[currentIndex];
        resumeStore.saveSession(currentSong?.id ?? null, currentIndex, createDefaultPlaySongTime());
      }
    }
    const playbackStore = useMusicPlaybackDataStore();
    const lyricStore = useMusicLyricStore();
    const { playSongTime } = storeToRefs(playbackStore);
    const { songLyric, playSongLyricIndex } = storeToRefs(lyricStore);

    return {
      showBigPlayer: false,
      bigPlayerMounted: false,
      bigPlayerCovers: false,
      showPlayBar: true,
      showPlayList: false,
      playState: false,
      songLyric: songLyric as unknown as SongLyric,
      playSongLyricIndex: playSongLyricIndex as unknown as number,
      dailySongsData: [],
      dailySongsDate: "",
      catList: {},
      highqualityCatList: [],
      isLoadingSong: false,
      loadingStage: "idle",
      bufferedTime: 0,
      backendPhase: null,
      backendPhaseError: null,
      preloadedSongIds: new Set(),
      likeSet: new Set(persistedStore.persistData.likeList),
      autoMixState: {
        phase: "idle",
        outroType: null,
        outroConfidence: 0,
        crossfadeStartTime: 0,
        crossfadeDuration: 0,
        crossfadeProgress: -1,
        incomingSongName: null,
        incomingSongId: null,
        incomingReady: false,
        leadInStart: 0,
        hiddenLyric: null,
        incomingTimeOffset: 0,
        incomingDuration: 0,
      },
      playSongTime: playSongTime as unknown as PlaySongTime,
      persistData: persistedStore.persistData,
      // 播放器当前实际加载的歌曲 ID。队列被 setPlaylists 整体替换时不会变，
      // 因此它是「是否切歌」的判定基准，而不是 playlists[playSongIndex]。
      playingSongId:
        persistedStore.persistData.playlists[persistedStore.persistData.playSongIndex]?.id ?? null,
      fmRefilling: false,
      nativeFmSession: null,
    };
  },
  getters: {
    getPersonalFmMode(state): boolean {
      return state.persistData.personalFmMode;
    },
    getPersonalFmData(state): SongData | Record<string, never> {
      return state.persistData.personalFmData;
    },
    getLoadingState(state): boolean {
      return state.isLoadingSong;
    },
    getLoadingStage(
      state,
    ): "idle" | "resolving" | "buffering" | "rebuffering" | "stalled" | "error" {
      return state.loadingStage;
    },
    /**
     * Play/pause cannot act while a track is being prepared. A rebuffer is the
     * exception: the user is mid-track and may pause out of the stall.
     */
    getTransportBlocked(state): boolean {
      return state.isLoadingSong && state.loadingStage !== "rebuffering";
    },
    getDailySongs(state): SongData[] {
      return state.dailySongsData;
    },
    getDailySongsDate(state): string {
      return state.dailySongsDate;
    },
    getPlaylists(state): SongData[] {
      return state.persistData.playlists;
    },
    /**
     * The row an AutoMix crossfade is playing into, or -1. The player already shows that song,
     * while `playSongIndex` names it only once the mix commits.
     */
    getCrossfadeTargetIndex(state): number {
      const { phase, incomingSongId } = state.autoMixState;
      if ((phase !== "crossfading" && phase !== "finishing") || incomingSongId === null) return -1;
      const list = state.persistData.playlists;
      const next = (state.persistData.playSongIndex + 1) % list.length;
      return list[next]?.id === incomingSongId ? next : -1;
    },
    getNaturalPlaylistOrder(state): number[] {
      // Cache positions so an invalidated getter cannot retain a replaced playlist.
      return naturalQueueOrder(state.persistData.playlists, state.persistData.preShuffleOrder);
    },
    getPlaySongMode(state): "normal" | "random" | "single" {
      return state.persistData.playSongMode;
    },
    getPlaySongData(state): SongData | undefined {
      return state.persistData.playlists[state.persistData.playSongIndex];
    },
    getPlaySongLyric(state): SongLyric {
      return state.songLyric;
    },
    getPlaySongLyricIndex(state): number {
      return state.playSongLyricIndex;
    },
    getPlaySongTime(state): PlaySongTime {
      return state.playSongTime;
    },
    /** An AutoMix hides the lyrics on screen: those of the song it is mixing out of. */
    autoMixHidesLyrics(state): boolean {
      const hidden = state.autoMixState.hiddenLyric;
      return hidden !== null && toRaw(hidden) === toRaw(state.songLyric);
    },
    getPlayState(state): boolean {
      return state.playState;
    },
    getLikeList(state): number[] {
      return state.persistData.likeList;
    },
    getPlayHistory(state): SongData[] {
      return state.persistData.playHistory;
    },
    getPlayListMode(state): string {
      return state.persistData.playListMode;
    },
    getSearchHistory(state): string[] {
      return state.persistData.searchHistory;
    },
  },
  actions: {
    /**
     * 重置当前歌曲歌词状态：
     * - 清空上一首歌的歌词与处理缓存
     * - 将歌词索引置为 -1
     * 在切换歌曲但新歌词尚未加载完成时调用，避免界面继续显示旧歌词。
     */
    resetSongLyricState() {
      useMusicLyricStore().resetSongLyricState();
    },

    preloadUpcomingSongs() {
      if (isAudioBackendRuntimeAvailable()) {
        console.log("预加载已跳过：audio-backend runtime 已接管播放");
        return;
      }
      const audioPreloader = getAudioPreloader();
      if (audioPreloader.isPreloading) {
        console.log("预加载已跳过：AudioPreloader 正在处理下一首");
        return;
      }
      if (!(this.preloadedSongIds instanceof Set)) {
        console.warn("preloadedSongIds 类型不正确，已重置。");
        this.preloadedSongIds = new Set();
      }
      if (this.persistData.personalFmMode) {
        console.log("预加载已跳过：私人 FM 模式");
        return;
      }
      const playlist = this.persistData.playlists;
      const listLength = playlist.length;
      // 单曲循环没有「下一首」可预取。随机模式有：顺序就装在队列里
      // （见 shufflePlaylistOrder），下一首就是下一格。
      if (listLength < 2 || this.persistData.playSongMode === "single") {
        console.log(
          `预加载已跳过：歌曲数 ${listLength} / 播放模式 ${this.persistData.playSongMode}`,
        );
        return;
      }

      const currentIndex = this.persistData.playSongIndex;
      const preloadCount = 5;
      const songsToPreload: SongData[] = [];

      for (let i = 0; i <= preloadCount; i++) {
        const nextIndex = (currentIndex + i) % listLength;
        const songData = playlist[nextIndex];
        if (songData && !this.preloadedSongIds.has(songData.id)) {
          songsToPreload.push(songData);
        }
      }

      if (!songsToPreload.length) {
        console.log("没有需要预加载的新歌曲");
        return;
      }

      console.log("即将并行预加载歌曲:", songsToPreload.map((s) => s.name).join(", "));

      const urlPromises = songsToPreload.map((songData) =>
        resolveSongUrl(songData)
          .then((result) => {
            if (!result) {
              console.warn(`${songData.name} 无法获取 URL，跳过预加载`);
              return null;
            }
            return {
              id: songData.id,
              name: songData.name,
              url: result.url,
            };
          })
          .catch((err: any) => {
            console.error(`获取 ${songData.name} URL 失败`, err);
            return null;
          }),
      );

      Promise.all(urlPromises).then((results) => {
        const validSongs = results.filter(Boolean) as { id: number; name: string; url: string }[];
        if (!validSongs.length) return;

        const fetchPromises = validSongs.map((song) =>
          fetch(song.url)
            .then((response) => {
              if (response.ok) {
                console.log(`歌曲 ${song.name} 预加载完成`);
                // 集合只用来避免重复预取；上限防止长会话中无限增长，
                // 清空后重新预取会直接命中浏览器 HTTP 缓存，代价可忽略。
                if (this.preloadedSongIds.size >= 500) this.preloadedSongIds.clear();
                this.preloadedSongIds.add(song.id);
              } else {
                throw new Error(`Response status: ${response.status}`);
              }
            })
            .catch((err) => {
              console.warn(`歌曲 ${song.name} 预加载请求失败`, err);
            }),
        );

        Promise.all(fetchPromises).then(() => {
          console.log("本批次预加载任务全部结束");
        });
      });
    },

    adoptNativeFmSession(session: NativeFmSnapshot | null): boolean {
      if (session && !isNewNativeFmSnapshot(this.nativeFmSession, session)) return false;
      this.nativeFmSession = session;
      if (!session) return true;
      nativeFmStarting = false;
      this.persistData.personalFmMode = true;
      const songs = session.tracks
        .map((track) => toFmSong(track.song))
        .filter(Boolean) as SongData[];
      const identity = session.currentIdentity;
      const index =
        identity?.provider === "netease"
          ? songs.findIndex((song) => String(song.id) === identity.id)
          : -1;
      // Native FM's watcher never loads; the load/status event attaches after these rows exist.
      this.persistData.playlists = asRawEntries(songs);
      this.persistData.playSongIndex = Math.max(0, index);
      if (index >= 0) this.persistData.personalFmData = songs[index];
      // Play state and loading follow the backend's phase (a waiting radio is
      // `resolving`); only a refill that keeps failing is radio's own to show.
      if (session.waiting && session.desiredPlaying && session.error) {
        this.isLoadingSong = true;
        this.loadingStage = "stalled";
      } else if (this.loadingStage === "stalled") {
        this.loadingStage = "idle";
        this.settleLoading();
      }
      return true;
    },

    applyNativeFmTrashResult(result: { sessionId: number; id: string; error: string | null }) {
      if (result.sessionId !== this.nativeFmSession?.sessionId) return;
      if (result.error) {
        $message.error(tGlobal("runtime.fmTrashError"));
        return;
      }
      const id = Number(result.id);
      if (Number.isSafeInteger(id)) this.applyLikeState(id, false);
      notifyPlaylistNeedsReconcile(likedPlaylistId());
    },

    setPersonalFmMode(value: boolean) {
      fmGeneration++;
      cancelFmRetry();
      fmWaiting = false;
      fmRetryAttempt = 0;
      this.fmRefilling = false;
      if (isTauri()) {
        cancelNativeQueuePrefill();
        if (value) {
          if (this.nativeFmSession || nativeFmStarting) return;
          nativeFmStarting = true;
          // Retire the old controller before Start, so its late load cannot pause FM.
          SoundManager.unload();
          const head = this.persistData.personalFmData as SongData;
          this.persistData.personalFmMode = true;
          this.isLoadingSong = true;
          this.playState = true;
          startNativePersonalFm(
            head?.id
              ? {
                  id: String(head.id),
                  name: head.name,
                  artists: head.artist,
                  album: head.album,
                  alias: head.alia,
                  fee: head.fee,
                  pc: head.pc,
                  mvid: head.mv,
                }
              : null,
          );
        } else {
          nativeFmStarting = false;
          stopNativePersonalFm(this.nativeFmSession?.sessionId ?? null);
          this.nativeFmSession = null;
          this.persistData.personalFmMode = false;
        }
        return;
      }
      this.persistData.personalFmMode = value;
      if (value) {
        // 进入 FM：不再撤销 manifest。既然现在预取了一批曲目（见 FM_BUFFER_* 与
        // refillFmBuffer），就把这批交给后端 planner 自行推进——这正是 Android 后台
        // JS 被 Binder 冻结时下一首仍能播出、native 线程不再卡死的关键。
        stopActiveSound();
        const head = this.persistData.personalFmData as SongData;
        if (head?.id) {
          // 已有展示头：把它作为缓冲的第一首，游标归零，随后后台续满。
          this.persistData.playlists = [head];
          this.persistData.playSongIndex = 0;
          this.commitPlaySongIndex(0);
          this.setPlayState(true);
          publishNativeManifest({ force: true });
          void this.refillFmBuffer();
        } else {
          this.setPersonalFmData();
        }
      } else {
        publishNativeManifest({ force: true });
      }
    },

    /**
     * 播种 / 预览私人 FM。
     *
     * 两种语义：
     * - 非 FM 模式（首页卡片预览）：只拉一首更新展示头，不动播放队列。
     * - FM 模式（正以 FM 播放）：整批并进缓冲，把缓冲头设为当前并播放，随后续满。
     */
    setPersonalFmData() {
      if (isTauri() && this.persistData.personalFmMode) return;
      const generation = fmGeneration;
      const previewOnly = !this.persistData.personalFmMode;
      getPersonalFm()
        .then((res: any) => {
          if (generation !== fmGeneration) return;
          const list = Array.isArray(res?.data) ? res.data : [];
          if (!list.length) {
            $message.error(tGlobal("runtime.personalFmError"));
            return;
          }
          if (previewOnly) {
            // 预览态：沿用旧行为——展示 data[2]（网易此位常是"真正推荐"）或 data[0]，
            // 且不与上一次展示的同名重复。
            const preview = toFmSong(list[2] ?? list[0]);
            if (!preview) return;
            const prevName = (this.persistData.personalFmData as SongData)?.name;
            this.persistData.personalFmData =
              prevName && prevName === preview.name ? (toFmSong(list[0]) ?? preview) : preview;
            return;
          }
          // 播放态：整批并进缓冲后从头播放。
          this.ingestFmTracks(list);
          const head = this.persistData.playlists[0];
          if (!head?.id) {
            $message.error(tGlobal("runtime.personalFmError"));
            return;
          }
          this.persistData.personalFmData = head;
          this.persistData.playSongIndex = 0;
          stopActiveSound();
          this.commitPlaySongIndex(0);
          this.setPlayState(true);
          publishNativeManifest({ force: true });
          if (this.remainingFmRunway() < FM_BUFFER_TARGET) void this.refillFmBuffer();
        })
        .catch((err: any) => {
          console.error(tGlobal("runtime.personalFmError"), err);
          $message.error(tGlobal("runtime.personalFmError"));
        });
    },

    /** FM 缓冲中游标之后仍有多少首（runway 深度）。 */
    remainingFmRunway(): number {
      return this.persistData.playlists.length - 1 - this.persistData.playSongIndex;
    },

    /**
     * 把一批 /personal_fm 原始数据并进 FM 缓冲末尾。
     *
     * 去重：跳过缓冲里已有的 id、以及已被 trash 的 id（fmDislikedIds）。返回实际新增数。
     */
    ingestFmTracks(list: any[]): number {
      const buffer = this.persistData.playlists;
      const seen = new Set<number>();
      for (const song of buffer) {
        const id = Number(song?.id);
        if (Number.isFinite(id)) seen.add(id);
      }
      const additions: SongData[] = [];
      for (const raw of list) {
        const song = toFmSong(raw);
        if (!song) continue;
        const id = Number(song.id);
        if (seen.has(id) || fmDislikedIds.has(id)) continue;
        seen.add(id);
        additions.push(song);
      }
      if (additions.length) buffer.push(...additions);
      return additions.length;
    },

    /**
     * 把 FM 缓冲续满到 FM_BUFFER_TARGET。
     *
     * 带并发闸（fmRefilling）。每成功并进一批就重发 manifest，让后端尽快拿到更长的可播
     * 缓冲；最后再预解析紧邻的下一首 URL（gapless）。网易可能整批返回重复曲，用
     * FM_MAX_REFILL_FETCHES 兜底避免空转。
     */
    async refillFmBuffer(): Promise<void> {
      if (isTauri() || !this.persistData.personalFmMode) return;
      if (this.fmRefilling) return;
      const generation = fmGeneration;
      this.fmRefilling = true;
      try {
        let fetches = 0;
        while (
          this.persistData.personalFmMode &&
          this.remainingFmRunway() < FM_BUFFER_TARGET &&
          fetches < FM_MAX_REFILL_FETCHES
        ) {
          fetches++;
          let res: any;
          try {
            res = await getPersonalFm();
          } catch (err) {
            console.error(tGlobal("runtime.personalFmError"), err);
            break;
          }
          if (generation !== fmGeneration || !this.persistData.personalFmMode) return;
          const list = Array.isArray(res?.data) ? res.data : [];
          if (!list.length) break;
          const added = this.ingestFmTracks(list);
          if (added > 0) publishNativeManifest({ force: true });
          // 一首都没并进来（整批重复）就别再空转。
          if (added === 0) break;
        }
      } finally {
        if (generation === fmGeneration) this.fmRefilling = false;
      }
      if (generation !== fmGeneration || !this.persistData.personalFmMode) return;
      if (fmWaiting && this.playState) {
        if (this.remainingFmRunway() > 0) {
          fmWaiting = false;
          fmRetryAttempt = 0;
          this.advanceFmToNext();
        } else {
          this.scheduleFmRetry();
        }
      }
    },

    scheduleFmRetry() {
      if (isTauri() || fmRetryTimer !== null || !this.playState) return;
      const generation = fmGeneration;
      const delays = [5, 15, 30, 60, 120, 300];
      const delay = delays[Math.min(fmRetryAttempt++, delays.length - 1)];
      fmRetryTimer = setTimeout(() => {
        fmRetryTimer = null;
        if (generation === fmGeneration && this.persistData.personalFmMode && this.playState) {
          void this.refillFmBuffer();
        }
      }, delay * 1000);
    },

    /**
     * 手动切到 FM 的下一首（用户按「下一首」或踩掉当前曲）。
     *
     * FM 只往前走。丢掉已听历史、把新的当前固定在缓冲 0 位：既让 Player 的 sync
     * watcher 换歌，又把缓冲尺寸压住。缓冲见底才会现拉（正常预取下不会走到）。
     */
    advanceFmToNext(): boolean {
      if (isTauri()) {
        nextNativePersonalFm();
        return true;
      }
      const buffer = this.persistData.playlists;
      const cursor = this.persistData.playSongIndex;
      const playable = (song: SongData | undefined): boolean =>
        !!song?.id && !fmDislikedIds.has(Number(song.id));
      // 游标之后第一首没被踩过的歌。
      let nextIdx = -1;
      for (let i = cursor + 1; i < buffer.length; i++) {
        if (playable(buffer[i])) {
          nextIdx = i;
          break;
        }
      }
      if (nextIdx < 0) {
        // 缓冲见底（或剩下的全被踩过）：拉一批再前进。
        stopActiveSound();
        fmWaiting = true;
        this.isLoadingSong = true;
        this.loadingStage = "stalled";
        if (fmRetryTimer === null) void this.refillFmBuffer();
        return true;
      }
      stopActiveSound();
      const next = buffer[nextIdx];
      // 先整表换成 [next, ...后续未被踩的 runway]，再把游标归零：与旧 FM 的
      // `playlists=[]; push; commit(0)` 同形，中间态由 getPlaySongData 的 generation
      // 守卫兜住。
      this.persistData.playlists = [next, ...buffer.slice(nextIdx + 1).filter(playable)];
      this.persistData.playSongIndex = 0;
      this.persistData.personalFmData = next;
      this.commitPlaySongIndex(0);
      this.resetSongLyricState();
      this.isLoadingSong = true;
      nextTick().then(() => {
        if (this.persistData.playlists.length > 0) this.setPlayState(true);
      });
      publishNativeManifest({ force: true });
      if (this.remainingFmRunway() < FM_BUFFER_LOW_WATER) void this.refillFmBuffer();
      return true;
    },

    setFmDislike(id: number) {
      const user = useUserDataStore();
      if (!user.userLogin) {
        $message.error(tGlobal("runtime.needLogin"));
        return;
      }
      if (isTauri() && this.nativeFmSession) {
        trashNativePersonalFm(this.nativeFmSession.sessionId, String(id));
        return;
      }
      const generation = fmGeneration;
      setFmTrash(id).then((res: any) => {
        if (generation !== fmGeneration) return;
        if (res.code !== 200) {
          $message.error(tGlobal("runtime.fmTrashError"));
          return;
        }
        // 记下被踩的 id：advanceFmToNext 会跳过它、续缓冲也会过滤它，避免刚踩掉又拉回来。
        fmDislikedIds.add(Number(id));
        if (isTauri()) {
          // Disliking the home preview starts fresh FM, never advances the ordinary queue.
          this.persistData.personalFmData = {};
          this.setPersonalFmMode(true);
          notifyPlaylistNeedsReconcile(likedPlaylistId());
          return;
        }
        this.persistData.personalFmMode = true;
        this.advanceFmToNext();
        // Trashing an FM track also takes it out of 我喜欢的音乐 when it was
        // in there. Reconcile rather than patch: the exact effect is
        // Netease's to decide, and a guessed count would stay wrong until
        // the next navigation.
        notifyPlaylistNeedsReconcile(likedPlaylistId());
      });
    },

    /**
     * Re-read the account's liked songs from Netease.
     *
     * Called on start, on every account change and when the app comes back to
     * the foreground, because a like made on another device has no other way in.
     * Signed out, the list is emptied: hearts belong to an account.
     */
    setLikeList() {
      const user = useUserDataStore();
      const uid = user.userLogin ? user.userData.userId : undefined;
      const serial = ++likeListSerial;
      if (!uid) {
        this.persistData.likeList = [];
        this.likeSet = new Set();
        return;
      }
      getLikelist(uid)
        .then((res: any) => {
          // A slower answer for an earlier account (or an earlier refresh) must not win.
          if (serial !== likeListSerial || !Array.isArray(res?.ids)) return;
          likeListFetchedAt = Date.now();
          this.persistData.likeList = res.ids;
          this.likeSet = new Set(res.ids);
          publishSessionControls();
        })
        .catch((err) => console.warn("[likelist] refresh failed", err));
    },

    /** {@link setLikeList}, unless it ran within `maxAgeMs`. */
    refreshLikeListIfStale(maxAgeMs: number) {
      if (Date.now() - likeListFetchedAt >= maxAgeMs) this.setLikeList();
    },

    getSongIsLike(target: number | SongData): boolean {
      // A local file's like state is its own set, keyed on the file's locator.
      // It cannot live in `likeList`: login replaces that array wholesale from
      // `/likelist`, so a local entry would be erased at every sign-in — and the
      // symptom ("my local favourites disappeared after logging in") points at
      // the login code rather than at storage.
      const local = this.localKeyOf(target);
      if (local) return useLocalLibraryStore().isFavourite(local);
      return this.likeSet.has(this.songIdOf(target));
    },

    /**
     * The locator for a track, when it is a local file.
     *
     * Prefers a whole row, because a *library* row is not in the queue and an id
     * alone cannot be resolved to a path — hearts in the local song list would
     * all read "not liked" and a press would take the Netease path and demand a
     * login. Callers that only have an id (the player chrome, which is always
     * showing the current track) still work through the queue lookup.
     */
    localKeyOf(target: number | SongData | null | undefined): string | null {
      if (target && typeof target === "object") return target.local?.uri ?? null;
      return this.localSongRef(Number(target));
    },

    songIdOf(target: number | SongData): number {
      return Number(target && typeof target === "object" ? target.id : target);
    },

    /**
     * The locator for `id`, when it names a local file.
     *
     * Looks in the queue and the currently playing track, which is where every
     * id-only caller gets its ids from. A miss just means "treat it as a Netease
     * id", which is the correct default.
     */
    localSongRef(id: number): string | null {
      if (this.playingSongId === id) {
        const uri = (this.getPlaySongData as SongData | undefined)?.local?.uri;
        if (uri) return uri;
      }
      // Only local rows can have a non-positive id, so the scan is skipped
      // entirely for the overwhelmingly common Netease case.
      if (id > 0) return null;
      const match = this.persistData.playlists.find((song) => Number(song?.id) === id);
      return match?.local?.uri ?? null;
    },

    /**
     * Record a like state the account already has, without calling the API.
     *
     * Used when the *backend* performed the `/like` — the notification's heart
     * works with no WebView alive, so by the time the frontend hears about it the
     * call is done. Refetching the likelist to learn what we were just told would
     * be a second round trip; `changeLikeList` remains the path for a change the
     * frontend originates.
     */
    applyLikeState(id: number, like: boolean) {
      const exists = this.likeSet.has(id);
      if (like === exists) return;
      // Supersede any in-flight likelist fetch that started before this backend write.
      likeListSerial++;
      const list = this.persistData.likeList;
      if (like) {
        list.push(id);
        this.likeSet.add(id);
      } else {
        const index = list.indexOf(id);
        if (index !== -1) list.splice(index, 1);
        this.likeSet.delete(id);
      }
      // 我喜欢的音乐 gained or lost a track. The account write already happened —
      // in Rust, with the page possibly not even alive at the time — so this is
      // the only moment the rest of the UI can hear about it.
      notifyTrackInPlaylist(likedPlaylistId(), this.knownSongById(id) ?? id, like);
    },

    /**
     * A full song row for `id`, if the store happens to hold one.
     *
     * Only used to make a patched row appear complete straight away. A miss is
     * not a failure: the quiet reconcile that follows fetches the real row, so
     * the id alone is enough to get the count and the refetch right.
     */
    knownSongById(id: number): SongData | undefined {
      if (this.playingSongId === id && this.getPlaySongData?.id === id) {
        return this.getPlaySongData as SongData;
      }
      return this.persistData.playlists.find((song) => song.id === id);
    },

    async changeLikeList(target: number | SongData, like: boolean = true) {
      const id = this.songIdOf(target);
      // Local files first, and without a login check: a file on disk is not the
      // account's to authorize. Nothing here touches `persistData.likeList` or
      // sends a request — the set lives in Rust next to the library index, which
      // is why it survives logout and an account switch.
      const localKey = this.localKeyOf(target);
      if (localKey) {
        const local = useLocalLibraryStore();
        const changed = await local.setFavourite(localKey, like);
        if (changed) {
          $message.info(tGlobal(like ? "runtime.loveSong" : "runtime.loveSongRemove"));
        } else if (like) {
          $message.info(tGlobal("runtime.loveSongRepeat"));
        }
        // The OS session draws a heart for the playing track and derives it from
        // the same set, so it has to hear about the change.
        publishSessionControls();
        return;
      }

      const user = useUserDataStore();
      if (!user.userLogin) {
        $message.error(tGlobal("runtime.needLogin"));
        return;
      }
      const uid = user.userData?.userId;
      // Captured before the list is edited: on an un-like the row is about to be
      // dropped from the queue lookup this reads.
      const song = this.knownSongById(id);
      let changed = false;
      try {
        const res = await setLikeSong(id, like);
        // The user logged out or switched accounts while the write was in flight.
        if (!user.userLogin || user.userData?.userId !== uid) return;
        if (res.code === 200) {
          // Read after the await: a likelist refresh may have replaced the list meanwhile, and
          // one still in flight may predate this write, so its answer is dropped.
          likeListSerial++;
          const list = this.persistData.likeList;
          const exists = this.likeSet.has(id);
          if (like && !exists) {
            list.push(id);
            this.likeSet.add(id);
            changed = true;
            $message.info(tGlobal("runtime.loveSong"));
          } else if (!like && exists) {
            const index = list.indexOf(id);
            if (index !== -1) list.splice(index, 1);
            this.likeSet.delete(id);
            changed = true;
            $message.info(tGlobal("runtime.loveSongRemove"));
          } else if (like && exists) {
            $message.info(tGlobal("runtime.loveSongRepeat"));
          }
        } else {
          if (like) {
            $message.error(tGlobal("runtime.loveSongError"));
          } else {
            $message.error(tGlobal("runtime.loveSongRemoveError"));
          }
        }
      } catch (error) {
        if (!user.userLogin || user.userData?.userId !== uid) return;
        console.error(tGlobal("runtime.loveSongError"), error);
        $message.error(tGlobal("runtime.loveSongError"));
      }
      // The OS session renders a heart for the playing track, so it has to be
      // told when the list it reflects changed under it.
      publishSessionControls();
      // Reported only for a change the account actually accepted — a refused
      // write must not move a row or a count. Gated on `changed` rather than on
      // `res.code` so a no-op ("already liked") stays silent too.
      if (changed) notifyTrackInPlaylist(likedPlaylistId(), song ?? id, like);
    },

    setPlayState(value: boolean) {
      this.playState = value;
      if (!value) cancelFmRetry();
      else if (fmWaiting && !isTauri()) this.scheduleFmRetry();
    },

    setBigPlayerState(value: boolean) {
      this.showBigPlayer = value;
    },

    setPlayBarState(value: boolean) {
      this.showPlayBar = value;
    },

    setPlayListMode(value: string) {
      this.persistData.playListMode = value;
    },

    setPlaylists(value: SongData[]) {
      if (isTauri() && (this.nativeFmSession || this.persistData.personalFmMode))
        this.setPersonalFmMode(false);
      if (value.length === 0) {
        this.clearPlaylists();
        return;
      }
      const autoMix = getAutoMixEngine();
      if (autoMix.isHandoffActive()) autoMix.cancelCrossfade();
      cancelNativeQueuePrefill();
      // asRawEntries 顺带完成 slice 的拷贝职责：新数组 + 逐项标记为 raw。
      const incoming = asRawEntries(value);
      // 整表替换视为一次新的随机序。随机模式下队列本身就是随机顺序，所以在
      // 这里一次性打乱，而不是让之后每次切歌各自摇骰子。
      // Tauri 下排列由后端持有：这里只记下打乱前的次序，并要求后端重新洗一次，
      // 结果会通过 NativeQueueOrderChanged 回来（见 adoptBackendQueueOrder）。
      if (this.persistData.playSongMode === "random" && incoming.length > 1) {
        this.persistData.preShuffleOrder = incoming.map((song) => song.id);
        if (isTauri()) requestNativeReshuffle();
        else {
          shuffleInPlace(incoming);
          this.persistData.shuffleState = createQueueShuffleState(true);
        }
      } else {
        this.persistData.preShuffleOrder = [];
        this.persistData.shuffleState = null;
      }
      this.persistData.playlists = incoming;
      this.persistData.playSongIndex = Math.min(
        Math.max(0, this.persistData.playSongIndex),
        Math.max(0, this.persistData.playlists.length - 1),
      );
      this.resetPlaySongTime();
      this.preloadedSongIds.clear();
      getAudioPreloader().cleanup();
      publishNativeManifest();
      // 切换播放列表时，清空旧歌词，等待新歌曲歌词加载
      this.resetSongLyricState();
    },

    /**
     * 采纳一起听房间的共享播放列表。
     *
     * 一起听的语义是「一份列表，两个消费者」：任何一方加歌，两边都加。所以本地
     * 要跟随房间的列表，但**跟随不等于重来** —— 别人在我前面插了一首歌，不该让
     * 我正在听的这首从头开始。
     *
     * 与 setPlaylists 的区别，逐条都是为了这个：
     * - 按 playingSongId 重新锚定索引，而不是按位置 clamp（别人插队会让位置整体后移）
     * - 不 resetPlaySongTime：进度是本地播放状态，与列表内容无关
     * - 不 resetSongLyricState：歌没变，歌词不该闪
     * - 不打乱：重新洗牌就是 rebase，不是 merge
     */
    adoptSharedPlaylist(value: SongData[]): boolean {
      if (!value?.length) return false;
      const autoMix = getAutoMixEngine();
      if (autoMix.isHandoffActive()) autoMix.cancelCrossfade();
      cancelNativeQueuePrefill();

      const activeSongId = this.playingSongId ?? this.getPlaySongData?.id ?? null;
      this.persistData.playlists = asRawEntries(value);
      // 房间的顺序就是现在的顺序，本地那份「打乱前的次序」已经不描述这张表了。
      this.persistData.preShuffleOrder = [];
      this.persistData.shuffleState = null;

      const nextIndex =
        activeSongId === null
          ? -1
          : this.persistData.playlists.findIndex((song) => song.id === activeSongId);
      if (nextIndex >= 0) {
        this.persistData.playSongIndex = nextIndex;
        this.checkpointPlaySongTime(true);
      } else {
        // 正在放的歌被移出了共享列表：夹回范围内，让 Player 的 watcher 接手换歌。
        this.persistData.playSongIndex = Math.min(
          Math.max(0, this.persistData.playSongIndex),
          this.persistData.playlists.length - 1,
        );
      }

      this.preloadedSongIds.clear();
      getAudioPreloader().cleanup();
      publishNativeManifest();
      return true;
    },

    setDailySongs(value: any[], date = getDailySongsDate()) {
      if (value) {
        this.dailySongsDate = date;
        this.dailySongsData = value.map((v) =>
          asRawEntry({
            id: v.id,
            name: v.name,
            artist: v.ar,
            album: v.al,
            alia: v.alia,
            time: getSongTime(v.dt),
            fee: v.fee,
            pc: v.pc ? v.pc : null,
            mv: v.mv ? v.mv : null,
          }),
        );
      }
    },

    setPlaySongLyric(value: any) {
      useMusicLyricStore().setPlaySongLyric(value);
    },

    setPlaySongTime(value: { currentTime: number; duration: number; displayCurrentTime?: number }) {
      const playbackStore = useMusicPlaybackDataStore();
      playbackStore.setPlaySongTime(value);
      useMusicLyricStore().syncCurrentLyricIndex(playbackStore.getPlaySongPlaybackCurrentTime());
    },

    resetPlaySongTime({ checkpoint = true }: { checkpoint?: boolean } = {}) {
      useMusicPlaybackDataStore().resetPlaySongTime({ checkpoint: false });
      if (checkpoint) this.checkpointPlaySongTime(true);
    },

    checkpointPlaySongTime(force = false) {
      if (!force) return;
      const playbackStore = useMusicPlaybackDataStore();
      useMusicPlaybackResumeStore().saveSession(
        this.playingSongId ?? this.getPlaySongData?.id ?? null,
        this.persistData.playSongIndex,
        playbackStore.playSongTime,
      );
    },

    commitPlaySongIndex(
      index: number,
      time?: { currentTime: number; duration: number; displayCurrentTime?: number },
    ) {
      if (!Number.isInteger(index) || index < 0 || index >= this.persistData.playlists.length) {
        return false;
      }
      const playbackStore = useMusicPlaybackDataStore();
      if (time) playbackStore.setPlaySongTime(time);
      else playbackStore.resetPlaySongTime({ checkpoint: false });
      const songId = this.persistData.playlists[index]?.id ?? null;
      useMusicPlaybackResumeStore().saveSession(songId, index, playbackStore.playSongTime);
      this.hintUpcomingSongs(index);
      return true;
    },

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
     *
     * 随机模式照常提示：顺序已经在队列里（见 shufflePlaylistOrder），下一首就是
     * 下一格，猜得准。
     */
    hintUpcomingSongs(currentIndex: number) {
      const playlist = this.persistData.playlists;
      if (playlist.length < 2) return;
      // 单曲循环的「下一首」就是这一首。私人 FM 现在预取了缓冲，后面几首是真实的
      // 网易 id，照常提示歌词/详情，切过去就是 0 请求。
      if (this.persistData.playSongMode === "single") return;

      const n = playlist.length;
      // The next song, the one in-app "previous" goes back to, then the one after next — last,
      // since a hint that finds no permit is dropped and that one is hinted again as the next.
      const indices = new Set([1, -1, 2].map((step) => (currentIndex + step + n) % n));
      indices.delete(currentIndex);
      const ids: Array<number | string> = [];
      for (const index of indices) {
        const song = playlist[index];
        // 本地曲目没有网易 id，提示它等于让协议层去查一首不存在的歌。
        if (song?.local?.uri) continue;
        if (song?.id !== undefined) ids.push(song.id);
      }
      if (ids.length) hintTracks(ids);
    },

    getPlaySongPlaybackCurrentTime(): number {
      return useMusicPlaybackDataStore().getPlaySongPlaybackCurrentTime();
    },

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
    applyQueueOrder(next: SongData[]): boolean {
      const list = this.persistData.playlists;
      if (!list.length || next.length !== list.length) return false;
      const anchor = list[this.persistData.playSongIndex];
      const anchorId = anchor?.id;
      let cursorIndex = anchor ? next.indexOf(anchor) : -1;
      if (cursorIndex < 0) cursorIndex = next.findIndex((song) => song?.id === anchorId);
      if (cursorIndex < 0) return false;

      list[cursorIndex] = next[cursorIndex];
      this.persistData.playSongIndex = cursorIndex;
      // One batched trigger: per-slot writes ran every sync deep subscriber (Pinia devtools) n times.
      list.splice(0, next.length, ...next);
      return true;
    },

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
    shufflePlaylistOrder(): boolean {
      const list = this.persistData.playlists;
      if (list.length < 2) return false;
      if (!this.persistData.preShuffleOrder.length) {
        this.persistData.preShuffleOrder = list.map((song) => song.id);
      }
      // Tauri：排列归后端所有，前端不洗牌，只等 NativeQueueOrderChanged。
      // 自己再洗一份就是两个写者——后端按它的顺序走，界面按另一个顺序显示。
      if (isTauri()) {
        // 还没有 sound 说明后端没见过我们的列表：它的第一份 manifest 会被当作
        // 「上次的队列」原样信任，所以得明说这次要洗。有 sound 时后端已经收到
        // 模式切换（或马上会收到 manifest），自己会洗，再请求只会洗两次。
        if (!isBackendSound(activeSound.value)) requestNativeReshuffle();
        return false;
      }
      const next = shuffleInPlace<SongData>(list.slice());
      const anchorId = list[this.persistData.playSongIndex]?.id;
      const at = next.findIndex((song) => song?.id === anchorId);
      if (at > 0) [next[0], next[at]] = [next[at], next[0]];
      const changed = this.applyQueueOrder(next);
      if (changed) this.persistData.shuffleState = createQueueShuffleState(true);
      return changed;
    },

    /**
     * 还原打乱前的顺序。打乱期间新加进来的歌不在快照里，按当前相对次序排在末尾。
     */
    restorePlaylistOrder(): boolean {
      const snapshot = this.persistData.preShuffleOrder;
      this.persistData.shuffleState = null;
      if (!snapshot.length) return false;
      const next = this.getNaturalPlaylistOrder.map((index) => this.persistData.playlists[index]);
      this.persistData.preShuffleOrder = [];
      return this.applyQueueOrder(next);
    },

    /**
     * 启动时只补没有 shuffle 状态的旧队列。已完成的排列原样恢复，未完成的请求
     * 由 publisher 携带同一个 id 重试；preShuffleOrder 只负责退出随机时还原。
     */
    ensureShuffledInRandomMode() {
      if (this.persistData.personalFmMode) return;
      if (this.persistData.playSongMode !== "random") return;
      if (this.persistData.shuffleState) {
        if (!isTauri() && !this.persistData.shuffleState.applied) {
          if (this.shufflePlaylistOrder()) this.afterQueueReordered();
        }
        return;
      }
      if (isTauri()) {
        // 队列是老版本留下的自然序：快照它，并让后端洗一次。
        const list = this.persistData.playlists;
        if (list.length < 2) return;
        this.persistData.preShuffleOrder = list.map((song) => song.id);
        requestNativeReshuffle();
        return;
      }
      if (this.shufflePlaylistOrder()) publishNativeManifest();
    },

    /**
     * 让队列顺序跟上播放模式：进随机就打乱，出随机就还原。
     *
     * 单曲循环也算「出随机」——随机顺序只在 playSongMode === "random" 期间存在，
     * 这样「列表是否被打乱」永远能从模式一眼看出来，不需要额外的状态位。
     *
     * 重发 manifest 由调用方负责（它们本来就要发）。
     */
    syncQueueOrderToMode(previousMode: "normal" | "random" | "single") {
      const mode = this.persistData.playSongMode;
      if (mode === previousMode) return;
      const reordered =
        mode === "random"
          ? this.shufflePlaylistOrder()
          : previousMode === "random"
            ? this.restorePlaylistOrder()
            : false;
      if (!reordered) return;
      this.afterQueueReordered();
    },

    /**
     * 队列顺序变了之后的善后：已经算好的「下一首」全是按旧顺序算的。
     */
    afterQueueReordered() {
      // 已经解析好的「下一首」全是按旧顺序算的，一律作废。
      cancelNativeQueuePrefill();
      getAudioPreloader().cleanup();
      // 已 prepare 但还没发声的过渡指向旧的下一首；正在发声的 crossfade 不打断。
      const autoMix = getAutoMixEngine();
      if (!autoMix.isCrossfading() && autoMix.isHandoffActive()) autoMix.cancelCrossfade();
      // 索引变了，恢复快照要跟上。
      this.checkpointPlaySongTime(true);
      this.hintUpcomingSongs(this.persistData.playSongIndex);
    },

    /**
     * 按后端上报的随机排列重排队列（只 Tauri）。
     *
     * 后端是排列的唯一写者：前端在这里镜像它，而不是自己洗一份。按 identity
     * 对号入座——位置恰恰是列表编辑会让它失效的东西。后端没提到的歌（比如
     * 还没发布的新加歌曲）和后端的 rebase_order 一个规则：放在它在当前队列里
     * 前驱的后面，找不到前驱就放队首。
     *
     * 默认只在随机模式下生效：模式事件晚到时，一个迟到的排列不该把已经还原的
     * 自然序队列又打乱。`force` 给启动时的快照采纳用，那时模式刚刚被采纳完。
     * 游标跟着歌走（applyQueueOrder 锚定当前这首），这里不动播放。
     *
     * shuffleId 确认的是一次请求，不是恰好更新了 manifest 的某个修订。
     */
    adoptBackendQueueOrder(
      order: TrackIdentity[],
      revision: number,
      options: { force?: boolean; shuffleId?: string | null; orderGeneration?: number } = {},
    ): boolean {
      if (!isTauri() || this.persistData.personalFmMode) return false;
      const shuffle = this.persistData.shuffleState;
      if (shuffle && !shuffle.applied && options.shuffleId && options.shuffleId !== shuffle.id) {
        logNative(
          "info",
          `[queueOrder] ignored answer for superseded shuffle ${options.shuffleId}`,
        );
        return false;
      }
      if (!options.force && this.persistData.playSongMode !== "random") {
        // A late order for a mode the user already left: dropped on purpose.
        logNative(
          "info",
          `[queueOrder] ignored ${order.length} tracks, store mode=${this.persistData.playSongMode}`,
        );
        return false;
      }
      const list = this.persistData.playlists;
      if (!list.length || !order.length) return false;

      const keyOf = (song: SongData): string | null =>
        song?.local?.uri
          ? trackIdentityKey({ provider: "local", path: String(song.local.uri) })
          : trackIdentityKey({ provider: "netease", id: String(song?.id) });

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
        if (song) {
          next.push(song);
          taken.add(song);
        }
      }
      for (let i = 0; i < list.length; i++) {
        const song = list[i];
        if (taken.has(song)) continue;
        let at = 0;
        for (let j = i - 1; j >= 0; j--) {
          if (taken.has(list[j])) {
            at = next.indexOf(list[j]) + 1;
            break;
          }
        }
        next.splice(at, 0, song);
        taken.add(song);
      }

      // Restore data is independent of the proof that this permutation landed.
      if (!this.persistData.preShuffleOrder.length) {
        this.persistData.preShuffleOrder = list.map((song) => song.id);
      }
      const unchanged = next.every((song, index) => song === list[index]);
      const before = this.getPlaySongData?.id;
      if (!unchanged && !this.applyQueueOrder(next)) return false;
      const shuffleId = options.shuffleId ?? shuffle?.id ?? "legacy:applied";
      if (shuffle?.id !== shuffleId || !shuffle.applied) {
        this.persistData.shuffleState = { id: shuffleId, applied: true };
      }
      // Our queue now is the backend's order, so later edits of it are ours to publish.
      if (options.orderGeneration !== undefined) setOrderBase(options.orderGeneration);
      if (unchanged) return false;
      this.afterQueueReordered();
      // 后端报告前进用的是条目里的 playlistIndex，收到这份队列之前那还是镜像前的
      // 位置（按 identity 纠正只覆盖网易曲目）。它 rebase 出的是同一个排列，不会
      // 再回事件。
      publishNativeManifest();
      logNative(
        "info",
        `[queueOrder] mirrored backend order at rev ${revision}: ${order.length} tracks, ${list.length} in queue, ` +
          `force=${options.force === true}, playing=${before} now at index ${this.persistData.playSongIndex}`,
      );
      return true;
    },

    /**
     * 采纳后端上报的播放模式。
     *
     * 通知栏按钮按下时后端才是唯一权威，此时可能连 WebView 都没有。与
     * setPlaySongMode 的区别是不吐司、不回推 controls（那会绕回来），但队列顺序
     * 必须照样跟着变——随机模式的顺序就装在 playlists 里。
     */
    adoptPlaySongMode(
      mode: "normal" | "random" | "single",
      options: { backendOrdered?: boolean } = {},
    ): boolean {
      if (this.persistData.personalFmMode) return false;
      const previousMode = this.persistData.playSongMode;
      if (mode === previousMode) return false;
      this.persistData.playSongMode = mode;
      // 启动采纳：后端已经有排列，马上会通过快照交过来。这里若走
      // syncQueueOrderToMode，没有 sound 的冷启动会被当成「要后端重洗」，
      // 把它手里的排列扔掉。
      if (options.backendOrdered && mode === "random") return true;
      this.syncQueueOrderToMode(previousMode);
      return true;
    },

    setPlaySongMode(value: "normal" | "random" | "single" | null = null) {
      if (this.persistData.personalFmMode) return;
      const modeObj = {
        normal: PlayCycle,
        random: ShuffleOne,
        single: PlayOnce,
      };
      const previousMode = this.persistData.playSongMode;
      if (value && value in modeObj) {
        this.persistData.playSongMode = value;
      } else {
        switch (this.persistData.playSongMode) {
          case "normal":
            this.persistData.playSongMode = "random";
            value = "random";
            break;
          case "random":
            this.persistData.playSongMode = "single";
            value = "single";
            break;
          default:
            this.persistData.playSongMode = "normal";
            value = "normal";
            break;
        }
      }
      // 随机模式的顺序就是队列的顺序，所以模式一变，队列跟着重排。
      this.syncQueueOrderToMode(previousMode);
      // 单曲循环没有可预加载的下一首。
      if (this.persistData.playSongMode === "single") {
        getAudioPreloader().cleanup();
      }
      // 重发 manifest，把新的遍历顺序交给后端 planner。
      publishNativeManifest({ force: true });
      // The OS session shows this too, and the backend's planner has to honour
      // it on the next hop. One writer: see NativeSessionControlsSync.
      publishSessionControls();
      $message.info(tGlobal(`runtime.${value}`), {
        icon: () =>
          h(NIcon, null, {
            default: () => h(modeObj[this.persistData.playSongMode]),
          }),
      });
    },

    setPlaySongIndex(type: "next" | "prev") {
      if (isTauri() && this.persistData.personalFmMode) {
        if (type === "next") nextNativePersonalFm();
        return true;
      }
      // Cancel AutoMix crossfade on manual skip
      const autoMix = getAutoMixEngine();
      if (autoMix.isHandoffActive()) {
        autoMix.cancelCrossfade();
      }
      if (this.persistData.personalFmMode) {
        // FM 只往前走：从预取缓冲取下一首（无需现拉网络，这正是后台不卡死的前提）。
        // "prev" 在 FM 里没有意义，保持当前不动。
        if (type === "prev") return true;
        return this.advanceFmToNext();
      } else {
        const listLength = this.persistData.playlists.length;
        if (listLength === 0) {
          this.clearPlaylists();
          return false;
        }

        const activePlayer = activeSound.value;
        const listMode = this.persistData.playSongMode;
        let nextIndex = this.persistData.playSongIndex;
        if (listMode === "normal" || listMode === "random") {
          // 随机模式也走下标：队列本身已经是打乱的（见 shufflePlaylistOrder）。
          // 这里再摇一次骰子会和后端 planner 的遍历打架，一轮之内还会重复。
          nextIndex += type === "next" ? 1 : -1;
        } else if (listMode === "single") {
          console.log("单曲循环模式");
          const currentSong = this.persistData.playlists[this.persistData.playSongIndex];
          if (activePlayer && SoundManager.getSongId(activePlayer) === Number(currentSong?.id)) {
            soundStop(activePlayer);
            fadePlayOrPause(activePlayer, "play", this.persistData.playVolume);
            this.isLoadingSong = false;
            this.setPlayState(true);
            return true;
          }
          this.isLoadingSong = true;
          this.setPlayState(true);
          if (currentSong && typeof window.$getPlaySongData === "function") {
            void window.$getPlaySongData(currentSong);
          }
          return !!currentSong;
        } else {
          $message.error(tGlobal("runtime.playError"));
          return false;
        }

        if (nextIndex < 0) {
          nextIndex = listLength - 1;
        } else if (nextIndex >= listLength) {
          nextIndex = 0;
        }

        const currentSong = this.persistData.playlists[this.persistData.playSongIndex];
        if (nextIndex === this.persistData.playSongIndex) {
          const activeSongId = activePlayer ? SoundManager.getSongId(activePlayer) : null;
          if (activePlayer && activeSongId === Number(currentSong?.id)) {
            soundStop(activePlayer);
            fadePlayOrPause(activePlayer, "play", this.persistData.playVolume);
            this.isLoadingSong = false;
            this.setPlayState(true);
            return true;
          }
          this.isLoadingSong = true;
          this.setPlayState(true);
          if (currentSong && typeof window.$getPlaySongData === "function") {
            void window.$getPlaySongData(currentSong);
          }
          return !!currentSong;
        }

        if (activePlayer) soundStop(activePlayer);
        this.isLoadingSong = true;
        if (!this.commitPlaySongIndex(nextIndex)) {
          this.isLoadingSong = false;
          this.setPlayState(false);
          return false;
        }
        // 已经切换到下一首/上一首歌曲，先清空旧歌词，等待新歌词加载
        this.resetSongLyricState();
        this.beginSongSwitch(currentSong?.id);
        nextTick().then(() => {
          if (this.persistData.playlists.length > 0) this.setPlayState(true);
        });
        return true;
      }
    },

    selectPlaySongByIndex(index: number) {
      const autoMix = getAutoMixEngine();
      if (autoMix.isHandoffActive()) autoMix.cancelCrossfade();
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        index >= this.persistData.playlists.length ||
        (index === this.persistData.playSongIndex &&
          SoundManager.getSongId(activeSound.value) ===
            Number(this.persistData.playlists[index]?.id) &&
          this.loadingStage !== "error")
      ) {
        return;
      }
      if (index === this.persistData.playSongIndex) {
        stopActiveSound();
        this.isLoadingSong = true;
        this.setPlayState(true);
        const song = this.persistData.playlists[index];
        if (song && typeof window.$getPlaySongData === "function") {
          void window.$getPlaySongData(song);
        }
        return;
      }
      const fromId = this.getPlaySongData?.id;
      stopActiveSound();
      this.commitPlaySongIndex(index);
      this.resetSongLyricState();
      this.beginSongSwitch(fromId);
      this.setPlayState(true);
    },

    addSongToPlaylists(value: SongData, play: boolean = true) {
      const autoMix = getAutoMixEngine();
      if (autoMix.isHandoffActive()) autoMix.cancelCrossfade();
      cancelNativeQueuePrefill();
      const index = this.persistData.playlists.findIndex((o) => o.id === value.id);
      // 与「播放器实际加载的歌曲」(playingSongId) 比较，而不是 playlists[playSongIndex]：
      // playSong / playAllSong 等调用方会先用 setPlaylists 替换队列，旧索引在新队列中
      // 指向的只是恰好同位置的歌，相同 index 不代表同一首歌。
      const activeSongId = this.playingSongId ?? this.getPlaySongData?.id;
      const identityChanged = value.id !== activeSongId;
      try {
        if (identityChanged) {
          console.log("Play a song that is not the same as the last one");
          stopActiveSound();
          this.isLoadingSong = true;
          // 将要播放不同歌曲，立即清空旧歌词，等待新歌词加载
          this.resetSongLyricState();
        }
      } catch (error) {
        console.error("Error:" + error);
      }
      if (index !== -1) {
        if (identityChanged) {
          this.commitPlaySongIndex(index);
        } else if (index !== this.persistData.playSongIndex) {
          // 同一首歌，只是在新队列中的位置变了：仅对齐索引，
          // 不重置进度、不重新加载声音。
          this.persistData.playSongIndex = index;
          this.checkpointPlaySongTime(true);
        }
      } else {
        this.persistData.playlists.push(asRawEntry(value));
        this.commitPlaySongIndex(this.persistData.playlists.length - 1);
      }
      publishNativeManifest();
      if (play) this.setPlayState(true);
    },

    addSongToNext(value: SongData) {
      cancelNativeQueuePrefill();
      // 不再强制切回顺序播放：随机模式下的「下一首」也是下一格，插到当前索引后面
      // 就是插播。原先那行会把用户踢出随机模式，还会顺带还原整条队列的顺序。
      const autoMix = getAutoMixEngine();
      // 与 addSongToPlaylists 一致：以 playingSongId 为「正在发声的歌」的唯一判据。
      // playSongIndex 可能因 setPlaylists 的 clamp 而落在别的歌上。
      const activeSongId = this.playingSongId ?? this.getPlaySongData?.id;
      const activeIndex = this.persistData.playlists.findIndex((o) => o.id === activeSongId);
      let insertAfterIndex = activeIndex >= 0 ? activeIndex : this.persistData.playSongIndex;
      // 只有真正在交叉淡入（incoming 已发声）时才锚定到 incoming 歌曲。
      // 原生 AutoMix 在开播即 prepare，_activeTransition 会存在一整首歌，
      // 此时发声的仍是 from 歌曲，用 toSongId 当锚点会整体后移一位。
      if (autoMix.isCrossfading()) {
        const autoMixTargetIndex = autoMix.resolveActiveTransitionTargetIndex(insertAfterIndex);
        if (autoMixTargetIndex >= 0) {
          insertAfterIndex = autoMixTargetIndex;
        }
      }

      const list = this.persistData.playlists;
      const index = list.findIndex((o) => o.id === value.id);
      const playing = list[this.persistData.playSongIndex];
      let nextPlayIndex = this.persistData.playSongIndex;
      const next = list.slice();
      if (index !== -1) {
        // 已经是正在播放的歌、或已经排在下一位：无需移动。
        if (value.id === activeSongId || index === insertAfterIndex) return true;
        if (index < nextPlayIndex) nextPlayIndex--;
        const arr = next.splice(index, 1)[0];
        if (index < insertAfterIndex) insertAfterIndex--;
        const insertIndex = insertAfterIndex + 1;
        next.splice(insertIndex, 0, arr);
        if (insertIndex <= nextPlayIndex) nextPlayIndex++;
      } else {
        const insertIndex = insertAfterIndex + 1;
        next.splice(insertIndex, 0, asRawEntry(value));
        if (insertIndex <= nextPlayIndex) nextPlayIndex++;
      }
      // Keep `playlists[playSongIndex]` naming the playing song at every step so Player's
      // `flush: "sync"` song watcher never treats the intermediate state as a track change.
      if (playing && nextPlayIndex !== this.persistData.playSongIndex) {
        list[nextPlayIndex] = playing;
        this.persistData.playSongIndex = nextPlayIndex;
      }
      list.splice(0, list.length, ...next);
      queueNativeOrderEdit(value, this.persistData.playlists[insertAfterIndex] ?? null);
      // 已 prepare 但尚未发声的过渡指向的是旧的「下一首」，插队后必须作废，
      // 否则后端仍会切到原来那首。已在发声的 crossfade 不打断。
      if (!autoMix.isCrossfading() && autoMix.isHandoffActive()) {
        autoMix.cancelCrossfade();
      }
      publishNativeManifest();
      this.checkpointPlaySongTime(true);
      $message.success(value.name + " " + tGlobal("runtime.addSongToNext"));
    },

    /**
     * 拖动排序：把 `from` 处的歌移到 `to`。两端必须在正在播的这首的同一侧——之后（接下来
     * 播放）或之前（循环回到开头后播放）——所以它前面的歌数不变，游标和正在发声的歌都不动。
     * 随机模式（Tauri）下排列归后端：manifest 的 orderBase 说明这份列表建立在后端当前的排列上，
     * 后端就照单采纳；orderEdits 让洗牌途中做的移动在新排列上重放，而不是被还原。
     */
    moveSong(from: number, to: number) {
      const list = this.persistData.playlists;
      const current = this.persistData.playSongIndex;
      const side = (index: number) =>
        index < 0 || index >= list.length || index === current ? 0 : index > current ? 1 : -1;
      if (from === to || !side(from) || side(from) !== side(to)) return false;
      const next = list.slice();
      next.splice(to, 0, next.splice(from, 1)[0]);
      if (!this.applyQueueOrder(next)) return false;
      queueNativeOrderEdit(next[to], next[to - 1] ?? null);
      this.afterQueueReordered();
      publishNativeManifest();
      return true;
    },

    /**
     * 清空待播：只留正在播的这首，播放不中断（Apple Music 的「清除」）。
     *
     * 写入次序同 applyQueueOrder：先把它放进 0 号槽（此刻两个槽位都是它），再移游标，
     * 最后截断。全程 `playlists[playSongIndex]` 都是同一首，Player 的同步 watcher 不会
     * 把中间态当成切歌。
     */
    clearUpcoming() {
      const list = this.persistData.playlists;
      const playing = list[this.persistData.playSongIndex];
      // Mid-crossfade the song coming in is the one shown playing: keep it, after the outgoing
      // song the mix still needs. Dropped, the commit would find it gone and restart the old one.
      const target = this.getCrossfadeTargetIndex;
      const kept = target >= 0 ? [list[target]] : [];
      if (!playing || list.length <= 1 + kept.length) return false;
      list[0] = playing;
      this.persistData.playSongIndex = 0;
      list.splice(1, list.length - 1, ...kept);
      this.preloadedSongIds.clear();
      this.afterQueueReordered();
      publishNativeManifest();
      return true;
    },

    removeSong(index: number) {
      const list = this.persistData.playlists;
      if (index < 0 || index >= list.length) return false;
      cancelNativeQueuePrefill();
      const songId = list[index].id;
      const name = list[index].name;
      const removedCurrentSong = index === this.persistData.playSongIndex;
      if (removedCurrentSong) {
        stopActiveSound();
      }
      // 删掉的正是 AutoMix 要过渡去的那首：过渡就此结束，当前这首继续播。必须在发布
      // manifest 之前发出取消，否则后端照样把它混进来。
      if (!removedCurrentSong) getAutoMixEngine().cancelIfHeadingFor(songId);
      $message.success(name + " " + tGlobal("runtime.removeSong"));
      if (index < this.persistData.playSongIndex) {
        // Keep `playlists[playSongIndex]` naming the playing song at every step: decrementing the
        // index before splicing would trip Player's `flush: "sync"` watcher and restart playback.
        const playing = list[this.persistData.playSongIndex];
        const next = list.slice();
        next.splice(index, 1);
        const nextIndex = this.persistData.playSongIndex - 1;
        list[nextIndex] = playing;
        this.persistData.playSongIndex = nextIndex;
        list.splice(0, list.length, ...next);
      } else {
        list.splice(index, 1);
      }
      this.preloadedSongIds.delete(songId);
      if (this.persistData.playlists.length === 0) {
        this.clearPlaylists();
        return true;
      }
      // Next index may have changed after removal
      getAudioPreloader().cleanup();
      if (this.persistData.playSongIndex >= this.persistData.playlists.length) {
        this.persistData.playSongIndex = 0;
        stopActiveSound();
      }
      publishNativeManifest();
      if (removedCurrentSong) {
        // 索引现在指向后继歌曲（由 watcher 接手加载）；实际播放身份等待 load/adopt 提交。
        this.playingSongId = null;
        this.resetPlaySongTime();
      } else this.checkpointPlaySongTime(true);
      return true;
    },

    clearPlaylists() {
      this.setPersonalFmMode(false);
      const autoMix = getAutoMixEngine();
      if (autoMix.isHandoffActive()) {
        autoMix.cancelCrossfade();
      }
      cancelNativeQueuePrefill();
      // 强语义：清空必须在拆掉 sound 之前先撤销后端 manifest，
      // 否则 planner 仍持有整表并会继续推进。
      clearNativeManifest();
      getAudioPreloader().cleanup();

      const activePlayer = activeSound.value;
      if (isBackendSound(activePlayer)) {
        activePlayer.clearPlaybackQueue();
      }
      SoundManager.unload();

      this.persistData.personalFmMode = false;
      this.persistData.playlists = [];
      this.persistData.playSongIndex = 0;
      this.persistData.preShuffleOrder = [];
      this.persistData.shuffleState = null;
      this.playingSongId = null;
      this.playState = false;
      this.isLoadingSong = false;
      this.loadingStage = "idle";
      this.preloadedSongIds.clear();
      this.resetPlaySongTime();
      this.resetSongLyricState();
      return true;
    },

    setCatList(highquality: boolean = false) {
      getPlayListCatlist().then((res: any) => {
        if (res.code === 200) {
          this.catList = res;
        } else {
          $message.error(tGlobal("runtime.getDataError"));
        }
      });
      if (highquality) {
        getPlayListCatlist(true).then((res: any) => {
          if (res.code === 200) {
            this.highqualityCatList = res.tags;
          } else {
            $message.error(tGlobal("runtime.getDataError"));
          }
        });
      }
    },

    setPlayHistory(data: SongData | null, clean: boolean = false) {
      if (clean) {
        this.persistData.playHistory = [];
      } else if (data) {
        const index = this.persistData.playHistory.findIndex((item) => item.id === data.id);
        if (index !== -1) {
          this.persistData.playHistory.splice(index, 1);
        }
        if (this.persistData.playHistory.length > 100) this.persistData.playHistory.pop();
        // playedAt is what History merges this device's plays with the account's by.
        this.persistData.playHistory.unshift(asRawEntry({ ...data, playedAt: Date.now() }));
      }
    },

    setSearchHistory(name: string | null, clean: boolean = false) {
      if (clean) {
        this.persistData.searchHistory = [];
      } else if (name) {
        const index = this.persistData.searchHistory.indexOf(name);
        if (index !== -1) {
          this.persistData.searchHistory.splice(index, 1);
        }
        this.persistData.searchHistory.unshift(name);
        if (this.persistData.searchHistory.length > 30) {
          this.persistData.searchHistory.pop();
        }
      }
    },

    updateCurrentTime(time: number) {
      (this as any).currentTime = Math.floor(time * 1000);
    },

    /**
     * Follow the backend's play-state machine — on Tauri the one writer of what
     * it decides. `wantsPlaying` is the play/pause state, and the caller passes
     * it only from an event that acknowledges the page's newest play-intent
     * command (`playIntentAcknowledgedBy`), so an edge produced before the
     * user's latest press cannot bounce it back. The phase owns loading once a
     * request has reached the backend (resolving, loading, rebuffering, playing,
     * failing); the page owns only what happens before that or without it — its
     * own `resolving`, `stalled`, a load error it is retrying — so those survive
     * a phase that says nothing about them.
     */
    adoptBackendPlaybackPhase({ phase, error, wantsPlaying }: PlaybackPhaseState) {
      if (wantsPlaying !== undefined && wantsPlaying !== this.playState) {
        this.setPlayState(wantsPlaying);
      }
      const previous = this.backendPhase;
      this.backendPhase = phase;
      this.backendPhaseError = phase === "error" ? (error ?? null) : null;
      // Says nothing about loading: a seek into a stall must not blink the spinner.
      if (phase === "seeking") return;
      const stage = BACKEND_LOADING_STAGES[phase];
      // The page knows more about a source it failed to get than the backend
      // still waiting for it: radio failing to refill (`stalled`), or a URL that
      // would not resolve after the page announced its track (`error`). A load
      // that actually starts (`loading`) ends either.
      if (
        phase === "resolving" &&
        (this.loadingStage === "stalled" || this.loadingStage === "error")
      ) {
        return;
      }
      if (stage) {
        this.isLoadingSong = phase !== "error";
        this.loadingStage = stage;
        return;
      }
      const pageOwned =
        // A `resolving` the backend reported is its to end (a planner advance
        // that gave up while the old track plays on); only the page's survives.
        (this.loadingStage === "resolving" && previous !== "resolving") ||
        this.loadingStage === "stalled" ||
        // A failed load ends in `idle`/`paused`; only audio clears the error.
        (this.loadingStage === "error" && phase !== "playing");
      if (pageOwned) return;
      this.isLoadingSong = false;
      this.loadingStage = "idle";
    },

    /**
     * The page believes loading is over (a sound loaded, an advance was
     * adopted). The backend's phase outranks that belief: while it still says
     * resolving, loading or buffering, its own edge ends the spinner, not this call.
     */
    settleLoading() {
      const phase = this.backendPhase;
      if (phase && phase !== "error" && BACKEND_LOADING_STAGES[phase]) {
        this.adoptBackendPlaybackPhase({ phase });
        return;
      }
      this.isLoadingSong = false;
      this.loadingStage = "idle";
    },

    /**
     * Until the new song's load reaches the backend the spinner is the page's (`resolving`), so
     * the old track's `paused` phase cannot end it. Skipped when the song watcher starts no load
     * (no song, same id, native FM): nothing would end the stage.
     */
    beginSongSwitch(fromId: number | undefined) {
      this.isLoadingSong = true;
      const toId = this.getPlaySongData?.id;
      if (!toId || Number(toId) === Number(fromId)) return;
      if (isTauri() && this.persistData.personalFmMode) return;
      this.loadingStage = "resolving";
    },

    setLoadingState(state: boolean) {
      this.isLoadingSong = state;
      if (!state) this.loadingStage = "idle";
    },
  },
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useMusicDataStore, import.meta.hot));
}

export default useMusicDataStore;
