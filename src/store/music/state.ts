import { storeToRefs } from "pinia";
import type { NativeFmSnapshot, PlaybackPhase } from "@gmplayer/audio-protocol";
import type { SongLyric } from "@gmplayer/lyrics";
import useMusicLyricStore from "../musicLyric";
import useMusicPersistedDataStore from "../musicPersistedData";
import useMusicPlaybackDataStore from "../musicPlaybackData";
import useMusicPlaybackResumeStore from "../musicPlaybackResume";
import {
  createDefaultPlaySongTime,
  type PersistData,
  type PlaySongTime,
  type SongData,
} from "../musicTypes";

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

export interface MusicDataState {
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

/** Points the saved session at the row its song has now, or starts the current row's anew. */
const alignSavedSession = ({ playlists, playSongIndex }: PersistData): void => {
  const resumeStore = useMusicPlaybackResumeStore();
  const saved = resumeStore.session;
  if (saved.songId === null) return;
  const index = playlists.findIndex((song) => song.id === saved.songId);
  if (index < 0) {
    const songId = playlists[playSongIndex]?.id ?? null;
    resumeStore.saveSession(songId, playSongIndex, createDefaultPlaySongTime());
  } else if (playSongIndex !== index || saved.playSongIndex !== index) {
    resumeStore.saveSession(saved.songId, index, saved.playSongTime);
  }
};

export const createMusicState = (): MusicDataState => {
  const persistedStore = useMusicPersistedDataStore();
  alignSavedSession(persistedStore.persistData);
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
};
