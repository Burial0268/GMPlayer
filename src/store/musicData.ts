import { acceptHMRUpdate, defineStore } from "pinia";
import { h, toRaw } from "vue";
import { NIcon } from "naive-ui";
import { PlayCycle, PlayOnce, ShuffleOne } from "@icon-park/vue-next";
import type { NativeFmSnapshot, PlaybackPhaseState, TrackIdentity } from "@gmplayer/audio-protocol";
import type { ParsedLyricResult, SongLyric } from "@gmplayer/lyrics";
import { getPlayListCatlist } from "@/api/playlist";
import { tGlobal } from "@/locale";
import { naturalQueueOrder } from "@/utils/library/playlistOrder";
import { songEntry } from "@/utils/ncm/transformSongData";
import { asRawEntry } from "@/utils/rawEntry";
import { getDailySongsDate } from "@/utils/timeTools";
import { playAt, skip } from "./music/advance";
import * as likes from "./music/likes";
import { refreshLocalRows } from "./music/localRows";
import * as order from "./music/order";
import * as fm from "./music/personalFm";
import * as phases from "./music/phase";
import { hintUpcomingSongs } from "./music/preload";
import * as queue from "./music/queue";
import { createMusicState } from "./music/state";
import useMusicLyricStore from "./musicLyric";
import useMusicPlaybackDataStore from "./musicPlaybackData";
import useMusicPlaybackResumeStore from "./musicPlaybackResume";
import type { PersistData, PlaySongTime, SongData } from "./musicTypes";
import { playbackEngine } from "./playbackEngine";

type PlayMode = PersistData["playSongMode"];
type SongTime = { currentTime: number; duration: number; displayCurrentTime?: number };

const PLAY_MODES: Record<PlayMode, { icon: typeof PlayCycle; next: PlayMode }> = {
  normal: { icon: PlayCycle, next: "random" },
  random: { icon: ShuffleOne, next: "single" },
  single: { icon: PlayOnce, next: "normal" },
};

/**
 * Playback as the app sees it: the queue, the song in it, whether and what it is loading.
 *
 * The state and the interface are here; what an action does is in `music/`, by concern. An action
 * needs its return type written out: `MusicStore` is this store's type, and the modules use it.
 */
const useMusicDataStore = defineStore("musicData", {
  state: createMusicState,
  getters: {
    isMultiRoom(): boolean {
      return !!playbackEngine.multiRoom();
    },
    nextTrackBlocked(): boolean {
      const room = playbackEngine.multiRoom();
      return !!room && !room.canSkipMulti;
    },
    getPersonalFmMode(state): boolean {
      return state.persistData.personalFmMode;
    },
    getPersonalFmData(state): SongData | Record<string, never> {
      return state.persistData.personalFmData;
    },
    getLoadingState(state): boolean {
      return state.isLoadingSong;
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
    // Personal FM (music/personalFm)
    adoptNativeFmSession(session: NativeFmSnapshot | null): boolean {
      return fm.adoptNativeFmSession(this, session);
    },
    applyNativeFmTrashResult(result: {
      sessionId: number;
      id: string;
      error: string | null;
    }): void {
      fm.applyNativeFmTrashResult(this, result);
    },
    setPersonalFmMode(value: boolean): void {
      if (this.isMultiRoom && !this.persistData.personalFmMode) {
        if (value) this.queueIsReadOnly();
        return;
      }
      fm.setPersonalFmMode(this, value);
    },
    setPersonalFmData(): void {
      fm.loadPersonalFm(this);
    },
    refillFmBuffer(): Promise<void> {
      return fm.refillFmBuffer(this);
    },
    setFmDislike(id: number): void {
      fm.dislikeFmSong(this, id);
    },

    // Liked songs (music/likes)
    /**
     * Re-read the account's liked songs from Netease.
     *
     * Called on start, on every account change and when the app comes back to
     * the foreground, because a like made on another device has no other way in.
     */
    setLikeList(): void {
      likes.refreshLikeList(this);
    },
    /** {@link setLikeList}, unless it ran within `maxAgeMs`. */
    refreshLikeListIfStale(maxAgeMs: number): void {
      likes.refreshLikeListIfStale(this, maxAgeMs);
    },
    getSongIsLike(target: number | SongData): boolean {
      return likes.isLiked(this, target);
    },
    localKeyOf(target: number | SongData | null | undefined): string | null {
      return likes.localKeyOf(this, target);
    },
    applyLikeState(id: number, like: boolean): void {
      likes.applyLikeState(this, id, like);
    },
    changeLikeList(target: number | SongData, like: boolean = true): Promise<void> {
      return likes.changeLike(this, target, like);
    },

    // What the queue holds (music/queue)
    queueIsReadOnly(): boolean {
      if (!this.isMultiRoom) return false;
      $message.info(tGlobal("other.listenTogether.roomControlsQueue"));
      return true;
    },
    setPlaylists(value: SongData[]): void {
      if (!this.isMultiRoom) queue.replaceQueue(this, value);
    },
    adoptSharedPlaylist(value: SongData[], options?: { fromBackend?: boolean }): boolean {
      return queue.adoptSharedQueue(this, value, options);
    },
    addSongToPlaylists(value: SongData, play: boolean = true): void {
      if (!this.queueIsReadOnly()) queue.playFromQueue(this, value, play);
    },
    addSongToNext(value: SongData): true | void {
      if (!this.queueIsReadOnly()) return queue.playNext(this, value);
    },
    moveSong(from: number, to: number): boolean {
      return !this.isMultiRoom && queue.moveInQueue(this, from, to);
    },
    clearUpcoming(): boolean {
      return !this.isMultiRoom && queue.clearUpcoming(this);
    },
    removeSong(index: number): boolean {
      return !this.isMultiRoom && queue.removeFromQueue(this, index);
    },
    clearPlaylists(): boolean {
      return !this.isMultiRoom && queue.emptyQueue(this);
    },
    refreshLocalRows(): Promise<void> {
      return refreshLocalRows(this.persistData);
    },

    // Its order and the play mode (music/order)
    ensureShuffledInRandomMode(): void {
      if (!this.isMultiRoom) order.ensureShuffled(this);
    },
    adoptBackendQueueOrder(
      identities: TrackIdentity[],
      revision: number,
      options: order.BackendOrderOptions = {},
    ): boolean {
      return !this.isMultiRoom && order.adoptBackendOrder(this, identities, revision, options);
    },
    adoptPlaySongMode(mode: PlayMode, options: { backendOrdered?: boolean } = {}): boolean {
      return !this.isMultiRoom && order.adoptPlayMode(this, mode, options.backendOrdered);
    },
    setPlaySongMode(value: PlayMode | null = null): void {
      if (this.persistData.personalFmMode || this.isMultiRoom) return;
      const previousMode = this.persistData.playSongMode;
      const mode = value ?? PLAY_MODES[previousMode].next;
      this.persistData.playSongMode = mode;
      // 随机模式的顺序就是队列的顺序，所以模式一变，队列跟着重排。
      order.followPlayMode(this, previousMode);
      // 重发 manifest，把新的遍历顺序交给后端 planner。
      playbackEngine.publishNativeManifest({ force: true });
      // The OS session shows this too, and the backend's planner has to honour
      // it on the next hop. One writer: see NativeSessionControlsSync.
      playbackEngine.publishSessionControls();
      $message.info(tGlobal(`runtime.${mode}`), {
        icon: () => h(NIcon, null, { default: () => h(PLAY_MODES[mode].icon) }),
      });
    },

    // Which song plays (music/advance)
    setPlaySongIndex(type: "next" | "prev", source: "manual" | "ended" = "manual"): boolean {
      const room = playbackEngine.multiRoom();
      if (!room) return skip(this, type);
      if (source === "ended") {
        room.finishMultiTrack();
        return false;
      }
      if (type !== "next" || !room.canSkipMulti) return false;
      void room.skipMultiSong();
      return true;
    },
    selectPlaySongByIndex(index: number): void {
      if (!this.isMultiRoom) playAt(this, index);
    },
    commitPlaySongIndex(index: number, time?: SongTime): boolean {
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
    hintUpcomingSongs(currentIndex: number): void {
      hintUpcomingSongs(this, currentIndex);
    },

    // Whether it plays, and what it is loading (music/phase)
    setPlayState(value: boolean): void {
      this.playState = value;
      fm.followFmPlayState(this, value);
    },
    adoptBackendPlaybackPhase(state: PlaybackPhaseState): void {
      phases.adoptBackendPhase(this, state);
    },
    settleLoading(): void {
      phases.settleLoading(this);
    },

    // Its time and lyric, which have stores of their own
    setPlaySongTime(value: SongTime): void {
      const playbackStore = useMusicPlaybackDataStore();
      playbackStore.setPlaySongTime(value);
      useMusicLyricStore().syncCurrentLyricIndex(playbackStore.getPlaySongPlaybackCurrentTime());
    },
    resetPlaySongTime({ checkpoint = true }: { checkpoint?: boolean } = {}): void {
      useMusicPlaybackDataStore().resetPlaySongTime({ checkpoint: false });
      if (checkpoint) this.checkpointPlaySongTime(true);
    },
    checkpointPlaySongTime(force = false): void {
      if (!force) return;
      useMusicPlaybackResumeStore().saveSession(
        this.playingSongId ?? this.getPlaySongData?.id ?? null,
        this.persistData.playSongIndex,
        useMusicPlaybackDataStore().playSongTime,
      );
    },
    getPlaySongPlaybackCurrentTime(): number {
      return useMusicPlaybackDataStore().getPlaySongPlaybackCurrentTime();
    },
    setPlaySongLyric(value: ParsedLyricResult): void {
      useMusicLyricStore().setPlaySongLyric(value);
    },
    /**
     * 清空上一首歌的歌词与处理缓存，歌词索引置为 -1。
     * 在切换歌曲但新歌词尚未加载完成时调用，避免界面继续显示旧歌词。
     */
    resetSongLyricState(): void {
      useMusicLyricStore().resetSongLyricState();
    },

    setBigPlayerState(value: boolean): void {
      this.showBigPlayer = value;
    },
    setPlayBarState(value: boolean): void {
      this.showPlayBar = value;
    },
    setPlayListMode(value: string): void {
      if (!this.isMultiRoom) this.persistData.playListMode = value;
    },
    setDailySongs(value: any[], date = getDailySongsDate()): void {
      if (!value) return;
      this.dailySongsDate = date;
      this.dailySongsData = value.map(songEntry);
    },
    setCatList(highquality: boolean = false): void {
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

    setPlayHistory(data: SongData | null, clean: boolean = false): void {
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

    setSearchHistory(name: string | null, clean: boolean = false): void {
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
  },
});

export type MusicStore = ReturnType<typeof useMusicDataStore>;

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useMusicDataStore, import.meta.hot));
}

export default useMusicDataStore;
