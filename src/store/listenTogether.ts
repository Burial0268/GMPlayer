import { defineStore, acceptHMRUpdate } from "pinia";
import { nextTick } from "vue";
import type { NativeMultiRoomStatus, NativeRoomPlaylist } from "@gmplayer/audio-protocol";
import { multiListenTogether } from "@/api/multiListenTogether";
import { multiPosition } from "@/utils/listenTogether/multi";
import {
  createMultiState,
  enterMultiRoom,
  inviteMultiUser,
  operateMultiRoom,
  pollMultiRoom,
  webMultiHeartbeat,
  type MultiRoomState,
} from "./listenTogetherMulti";
import {
  listenTogether,
  type RoomInfo,
  type RoomActionResponse,
  type RoomUser,
  type PlayStatus,
  type RoomStatus,
  type RoomPlayCommand,
} from "@/api/listenTogether";
import { getMusicDetail } from "@/api/song";
import useMusicDataStore from "./musicData";
import type { SongData } from "./musicTypes";
import useUserDataStore from "./userData";
import { playbackEngine } from "./playbackEngine";
import { isTauri } from "@/utils/tauri/core/runtime";
// 直接引模块而非 barrel：NativeManifestPublisher 会读本 store 判断房间状态，
// 走 barrel 会把这个环放大到整个 AudioContext。两侧都只在运行时互相调用。
import {
  isNativeListenTogetherRoomActive,
  reportNativeRoomChange,
  setNativeListenTogetherRoom,
} from "@/utils/AudioContext/native/NativeListenTogetherSync";
import { activeSound, SoundManager } from "@/utils/AudioContext/sound/SoundManager";
import { songEntry } from "@/utils/ncm/transformSongData";
import {
  createListenTogetherShareLink,
  createMultiShareLink,
  parseListenTogetherInvite,
} from "@/utils/listenTogether/invite";
import { tGlobal } from "@/locale";

/**
 * 房间角色类型
 */
export type RoomRole = "host" | "guest" | "none";

/**
 * 同步状态
 */
export type SyncStatus = "idle" | "syncing" | "error";

/**
 * 「重载后恢复房间」的时效上界。
 *
 * WebView 被销毁重建只隔几秒；超过这个窗口说明是一次真正的冷启动（应用被关掉
 * 过），此时静默重新入房是意外行为，宁可让用户重新点一次。
 */
const ROOM_RESUME_MAX_AGE_MS = 5 * 60 * 1000;

const PLAYBACK_POLL_MS = 1000;
const STATUS_POLL_MS = 5000;
const PLAYLIST_WRITE_ATTEMPTS = 3;
const PLAYLIST_WRITE_RETRY_BASE_MS = 400;
const REMOTE_SONG_RETRY_MS = 10_000;

/** 按 100 一批取详情：超过 100 首的房间列表一次取会静默丢掉后面的。 */
const songDetails = async (
  ids: number[],
  known: readonly SongData[],
  stillCurrent: () => boolean,
  target?: number,
) => {
  const songsById = new Map(known.map((song) => [song.id, song]));
  const missing = [...new Set(ids)].filter((id) => !songsById.has(id));
  if (target && missing.length > 100 && missing.includes(target)) {
    missing.splice(missing.indexOf(target), 1);
    missing.unshift(target);
  }
  for (let offset = 0; offset < missing.length && stillCurrent(); offset += 100) {
    const answer = await getMusicDetail(missing.slice(offset, offset + 100));
    if (answer?.code !== undefined && answer.code !== 200) break;
    for (const rawSong of answer?.songs ?? []) {
      const id = positiveId(rawSong?.id);
      if (id) songsById.set(id, songEntry(rawSong.id === id ? rawSong : { ...rawSong, id }));
    }
  }
  return {
    songs: ids.every((id) => songsById.has(id)) ? ids.map((id) => songsById.get(id)!) : null,
    current: target ? songsById.get(target) : undefined,
  };
};

const playlistSignature = (songs: readonly { id: number }[]): string =>
  songs.map((song) => song.id).join(",");

const positiveId = (value: number | string | null | undefined): number | null => {
  const id = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : null;
};

const roomProgress = (value: number | string | undefined): number | null => {
  const progress = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof progress === "number" && Number.isFinite(progress) && progress >= 0
    ? progress
    : null;
};

const roomPlayStatus = (value: string | undefined): PlayStatus | null => {
  switch (typeof value === "string" ? value.trim().toUpperCase() : "") {
    case "PLAY":
    case "PLAYING":
      return "PLAY";
    case "PAUSE":
    case "PAUSED":
      return "PAUSE";
    case "STOP":
      return "STOP";
    default:
      return null;
  }
};

type RoomPlayback = Pick<RoomStatus, "currentSongId" | "currentProgress" | "playStatus"> & {
  explicitSeek?: boolean;
};

const parseRoomCommand = (command: RoomPlayCommand | null | undefined) => {
  const target = positiveId(command?.targetSongId);
  if (!command || target === null) return null;
  const kind =
    typeof command.commandType === "string" ? command.commandType.trim().toUpperCase() : "";
  const status =
    roomPlayStatus(command.playStatus) ??
    (["PLAY", "GOTO", "NEXT", "PREV"].includes(kind)
      ? "PLAY"
      : kind === "PAUSE"
        ? "PAUSE"
        : undefined);
  const progress = roomProgress(command.progress) ?? undefined;
  const user = positiveId(command.userId);
  const client = roomProgress(command.clientSeq);
  const server = roomProgress(command.serverSeq);
  return {
    user,
    client,
    server,
    songId: target,
    autoPlay: status === undefined ? undefined : status === "PLAY",
    position: progress === undefined ? undefined : progress / 1000,
    key: JSON.stringify([server, client, user, kind, target, progress, status]),
    data: {
      currentSongId: target,
      playStatus: status,
      currentProgress: progress,
      explicitSeek: kind === "SEEK" || kind === "PROGRESS",
    },
  };
};

type RoomRequest<T> = {
  roomId: string;
  generation: number;
  promise: Promise<T>;
};

const statusPolls = new WeakMap<object, RoomRequest<void>>();
const playlistFetches = new WeakMap<object, RoomRequest<boolean>>();
const playlistWrites = new WeakMap<object, RoomRequest<boolean>>();
const commandWrites = new WeakMap<object, RoomRequest<boolean>>();
const remoteSongLookups = new WeakMap<object, RoomRequest<boolean> & { songId: number }>();
// TrackChanged may beat song_detail. The next ordered room update supplies its row.
const waitingForNativeRow = new WeakMap<
  object,
  { songId: number; resolve: (row: number) => void }
>();
const remoteCommandGuards = new WeakMap<object, { depth: number; previous: boolean }>();

const setRemoteCommandGuard = (store: object, room: { isProcessingRemoteCommand: boolean }) => {
  const existing = remoteCommandGuards.get(store);
  const guard = existing ?? { depth: 0, previous: room.isProcessingRemoteCommand };
  guard.depth++;
  remoteCommandGuards.set(store, guard);
  room.isProcessingRemoteCommand = true;
  return () => {
    guard.depth--;
    if (guard.depth === 0) {
      remoteCommandGuards.delete(store);
      room.isProcessingRemoteCommand = guard.previous;
    }
  };
};

type RoomSessionInfo = Pick<RoomInfo, "roomId" | "roomUsers"> & {
  creatorId: number | null;
  multi?: true;
};

const accepted = (result: RoomActionResponse) =>
  result.code === 200 && result.data?.success !== false && result.data?.result !== false;

const checkAcceptedRoom = async (roomId: string) => {
  try {
    await listenTogether.checkRoom(roomId);
  } catch {
    // Acceptance already succeeded. The status poll can still confirm membership.
    console.warn("[listenTogether] Room check unavailable after acceptance");
  }
};

/**
 * 一起听歌状态
 */
export interface ListenTogetherState {
  /** 是否启用一起听歌 */
  enabled: boolean;
  /** 当前房间信息 */
  roomInfo: RoomSessionInfo | null;
  multi: MultiRoomState | null;
  /** 用户角色 */
  role: RoomRole;
  /** 房间中的用户列表（不含房主自身） */
  users: RoomUser[];
  /** 客户端序列号（用于同步） */
  clientSeq: number;
  /** 同步状态 */
  syncStatus: SyncStatus;
  /** 轮询定时器 */
  pollTimer: number | null;
  /** 心跳定时器 */
  heartbeatTimer: number | null;
  /** 最后同步的歌曲ID */
  lastSyncedSongId: number | null;
  /** 最后同步的播放进度 */
  lastSyncedProgress: number;
  /** 最后同步的播放状态 */
  lastSyncedStatus: PlayStatus;
  /** 是否正在处理远程命令 */
  isProcessingRemoteCommand: boolean;
  /** Null until the first successful read or write. An empty string confirms a clear. */
  lastPlaylistSignature: string | null;
  playbackTimer: number | null;
  lastCommandKey: string | null;
  lastStatusKey: string | null;
  resumePending: boolean;
  awaitingHeartbeat: boolean;
  pendingWebPlayback: ReturnType<typeof parseRoomCommand>;
  retryPlaylistWrite: boolean;
  initializingHost: boolean;
  lastServerSeq: number | null;
  localCommandSeqs: number[];
  /** The synchronous song watcher must not start another player for a native queue event. */
  mirroringNativePlaylist: boolean;
  /**
   * 最后一次确认房间还活着的时间戳（心跳成功时刷新）。
   *
   * 用来给「重载后恢复」加一个上界：WebView 重建只会隔几秒，而关掉应用几天后
   * 再开不该静默重新入房。故意不用 sessionStorage —— 它绑定顶层浏览上下文，
   * Activity 重建后就是全新上下文、内容为空，恰好在最需要恢复的场景下失效。
   */
  lastAliveAt: number;
  /** Incremented when a room is replaced or retired, so late requests cannot revive it. */
  roomSessionGeneration: number;
  /** Prevents an older remote status response from overwriting a newer one. */
  remoteSyncGeneration: number;
  /** Local room commands invalidate remote replies that were fetched before them. */
  localPlaybackCommandGeneration: number;
  /** Web playback load retry backoff for a room target that failed locally. */
  lastRemoteSongRetryAt: number;
  lastRemoteSongRetryId: number | null;
}

/**
 * 一起听歌 Store
 */
const useListenTogetherStore = defineStore("listenTogether", {
  state: (): ListenTogetherState => ({
    enabled: false,
    roomInfo: null,
    multi: null,
    role: "none",
    users: [],
    clientSeq: 0,
    syncStatus: "idle",
    pollTimer: null,
    heartbeatTimer: null,
    lastSyncedSongId: null,
    lastSyncedProgress: 0,
    lastSyncedStatus: "STOP",
    isProcessingRemoteCommand: false,
    lastPlaylistSignature: null,
    playbackTimer: null,
    lastCommandKey: null,
    lastStatusKey: null,
    resumePending: false,
    awaitingHeartbeat: false,
    pendingWebPlayback: null,
    retryPlaylistWrite: false,
    initializingHost: false,
    lastServerSeq: null,
    localCommandSeqs: [],
    mirroringNativePlaylist: false,
    lastAliveAt: 0,
    roomSessionGeneration: 0,
    remoteSyncGeneration: 0,
    localPlaybackCommandGeneration: 0,
    lastRemoteSongRetryAt: 0,
    lastRemoteSongRetryId: null,
  }),

  getters: {
    /**
     * 是否处于房间中
     */
    isInRoom: (state): boolean => {
      return state.enabled && state.roomInfo !== null;
    },
    isMultiRoom: (state): boolean => state.enabled && state.roomInfo?.multi === true,
    canSkipMulti: ({ multi }): boolean =>
      !!(
        multi &&
        !multi.busy &&
        multi.status.canSkip &&
        multi.status.songId &&
        multi.status.bizId &&
        multi.status.bizId !== multi.finishedBizId &&
        multi.status.bizId !== multi.skipped?.bizId
      ),

    /**
     * 是否是房主
     */
    isHost: (state): boolean => {
      return state.role === "host";
    },

    /**
     * 是否是房客
     */
    isGuest: (state): boolean => {
      return state.role === "guest";
    },

    /**
     * 房间ID
     */
    roomId: (state): string | null => {
      return state.roomInfo?.roomId || null;
    },

    /**
     * 房主信息
     * RoomInfo 不再有 hostXxx 字段，改为从 roomUsers 中按 creatorId 匹配
     */
    hostInfo: (state): RoomUser | null => {
      if (!state.roomInfo) return null;
      return state.roomInfo.roomUsers.find((u) => u.userId === state.roomInfo!.creatorId) ?? null;
    },

    /**
     * 在线用户数量
     */
    onlineCount: (state): number => {
      if (state.multi) return state.multi.online;
      return state.roomInfo?.roomUsers.length || (state.role === "host" ? 1 : 0);
    },

    /**
     * 分享链接
     */
    shareLink: (state): string => {
      if (!state.roomInfo) return "";
      if (state.roomInfo.multi) {
        const inviter = positiveId(useUserDataStore().userData?.userId);
        return inviter ? createMultiShareLink(state.roomInfo.roomId, inviter) : "";
      }
      const musicData = useMusicDataStore();
      return createListenTogetherShareLink(
        state.roomInfo.roomId,
        state.roomInfo.creatorId,
        musicData.getPlaySongData?.id ?? state.lastSyncedSongId,
      );
    },
  },

  actions: {
    updateRoomInfo(roomId: string, info?: Partial<RoomInfo>, inviterId?: number): void {
      const creatorId =
        positiveId(info?.creatorId) ?? positiveId(inviterId) ?? this.roomInfo?.creatorId ?? null;
      const roomUsers = (info?.roomUsers ?? this.roomInfo?.roomUsers ?? []).map((member) => ({
        ...member,
        userId: Number(member.userId),
      }));
      this.roomInfo = { ...this.roomInfo, roomId, creatorId, roomUsers };
      this.users = roomUsers.filter((member) => member.userId !== creatorId);
    },

    resetRoomSync(): void {
      this.forgetRoomTrack();
      this.roomInfo = null;
      this.multi = null;
      this.roomSessionGeneration++;
      this.lastPlaylistSignature = null;
      this.lastCommandKey = null;
      this.lastStatusKey = null;
      this.resumePending = false;
      this.awaitingHeartbeat = false;
      this.retryPlaylistWrite = false;
      this.initializingHost = false;
      this.lastServerSeq = null;
      this.localCommandSeqs = [];
      this.clientSeq = 0;
    },

    async createMultiRoom(isPublic = false): Promise<boolean> {
      if (!useUserDataStore().userLogin) {
        $message.error(tGlobal("runtime.needLogin"));
        return false;
      }
      const songId = positiveId(useMusicDataStore().getPlaySongData?.id);
      if (!songId) {
        $message.error(tGlobal("other.listenTogether.onlineSongRequired"));
        return false;
      }
      return enterMultiRoom(this, { songId, isPublic });
    },

    inviteMultiUser(userId: number): Promise<boolean> {
      return inviteMultiUser(this, userId);
    },

    requestMultiSong(songId: number): Promise<boolean> {
      return operateMultiRoom(this, songId);
    },

    skipMultiSong(): Promise<boolean> {
      return this.canSkipMulti ? operateMultiRoom(this) : Promise.resolve(false);
    },

    finishMultiTrack(): void {
      if (!this.multi || isTauri()) return;
      this.multi.finishedBizId = this.multi.status.bizId;
      this.pendingWebPlayback = null;
      void webMultiHeartbeat(this);
    },

    adoptMultiStatus(status: NativeMultiRoomStatus): void {
      if (!this.isMultiRoom || status.roomId !== this.roomId) return;
      if (status.closed) {
        this.resetState();
        $message.warning(tGlobal("runtime.ltRoomClosed"));
        return;
      }
      this.multi ??= createMultiState(status.roomId);
      this.multi.nativeConfirmed = true;
      this.multi.status = { ...status };
      this.syncStatus = status.error || this.multi.membersFailed ? "error" : "idle";
    },

    /**
     * 创建房间（房主）
     */
    async createRoom(): Promise<boolean> {
      const musicStore = useMusicDataStore();
      const userStore = useUserDataStore();

      if (!userStore.userLogin) {
        $message.error(tGlobal("runtime.needLogin"));
        return false;
      }

      const currentSong = musicStore.getPlaySongData;
      if (!currentSong || !positiveId(currentSong.id)) {
        $message.error(tGlobal("other.listenTogether.onlineSongRequired"));
        return false;
      }

      let generation = this.roomSessionGeneration;
      try {
        const res = await listenTogether.createRoom();
        if (generation !== this.roomSessionGeneration) return false;
        if (accepted(res) && res.data?.roomInfo?.roomId) {
          this.resetRoomSync();
          generation = this.roomSessionGeneration;
          const info = res.data.roomInfo;
          this.updateRoomInfo(String(info.roomId), info, userStore.userData?.userId);
          this.role = "host";
          this.enabled = true;
          this.lastSyncedSongId = currentSong.id;
          await checkAcceptedRoom(String(info.roomId));
          if (generation !== this.roomSessionGeneration) return false;

          // The first empty server list must not clear a host queue that has yet to be sent.
          this.initializingHost = true;
          await this.initializeHostPlaylist();
          if (generation !== this.roomSessionGeneration) return false;
          this.startPolling();

          $message.success(tGlobal("runtime.ltCreateSuccess"));
          return true;
        } else {
          $message.error(res.message || tGlobal("runtime.ltCreateFailed"));
          return false;
        }
      } catch (error) {
        if (generation !== this.roomSessionGeneration) return false;
        console.error("Create room failed:", error);
        $message.error(tGlobal("runtime.ltCreateFailed"));
        return false;
      }
    },

    async initializeHostPlaylist(): Promise<void> {
      const generation = this.roomSessionGeneration;
      const uploaded = await this.syncCurrentPlaylist();
      if (this.roomSessionGeneration !== generation || !this.initializingHost) return;
      const music = useMusicDataStore();
      if (!uploaded && this.lastPlaylistSignature !== playlistSignature(music.getPlaylists)) {
        this.syncStatus = "error";
        return;
      }
      const ready =
        !music.getPlaySongData?.id ||
        (await this.sendPlayCommand(music.getPlayState ? "PLAY" : "PAUSE"));
      if (this.roomSessionGeneration !== generation) return;
      if (!ready) {
        this.syncStatus = "error";
        return;
      }
      this.initializingHost = false;
      this.syncStatus = "idle";
      this.startHeartbeat();
    },

    /**
     * 加入房间（房客）
     */
    async joinRoom(input: string): Promise<boolean> {
      const userStore = useUserDataStore();
      const invite = parseListenTogetherInvite(input);
      if (!invite) {
        $message.error(tGlobal("runtime.ltJoinFailed"));
        return false;
      }

      if (!userStore.userLogin) {
        $message.error(tGlobal("runtime.needLogin"));
        return false;
      }
      if (invite.multi && invite.inviterId) {
        return enterMultiRoom(this, { roomId: invite.roomId, inviterId: invite.inviterId });
      }

      let generation = this.roomSessionGeneration;
      try {
        // 参考实现流程：先 accept（joinRoom），再 checkRoom，再 getPlaylist
        const res = await listenTogether.joinRoom(invite.roomId, invite.inviterId);
        if (generation !== this.roomSessionGeneration) return false;
        const returnedId = res.data?.roomInfo?.roomId ?? res.data?.roomId;
        if (accepted(res) && res.data && (!returnedId || String(returnedId) === invite.roomId)) {
          this.resetRoomSync();
          generation = this.roomSessionGeneration;
          const info = res.data.roomInfo;
          const roomId = invite.roomId;
          this.updateRoomInfo(roomId, info, res.data.hostUserId ?? invite.inviterId);
          this.role = "guest";
          this.enabled = true;
          await checkAcceptedRoom(roomId);
          if (generation !== this.roomSessionGeneration) return false;

          // Native polling outlives this page. Web starts its first read here.
          this.startHeartbeat();
          this.startPolling();
          if (!isTauri()) void this.fetchRoomPlaylist();

          $message.success(tGlobal("runtime.ltJoinSuccess"));
          return true;
        } else {
          $message.error(res.message || tGlobal("runtime.ltJoinFailed"));
          return false;
        }
      } catch (error) {
        if (generation !== this.roomSessionGeneration) return false;
        console.error("Join room failed:", error);
        $message.error(tGlobal("runtime.ltJoinFailed"));
        return false;
      }
    },

    /**
     * 退出/关闭房间
     */
    async leaveRoom(): Promise<void> {
      if (!this.roomInfo) return;

      const host = this.role === "host" && !this.isMultiRoom;
      const generation = this.roomSessionGeneration;
      const failure = tGlobal(host ? "runtime.ltCloseFailed" : "runtime.ltLeaveFailed");
      try {
        const res = await (this.isMultiRoom
          ? multiListenTogether.exit(this.roomInfo.roomId)
          : listenTogether.endRoom(this.roomInfo.roomId));
        if (generation !== this.roomSessionGeneration) return;
        if (res.code !== 200 || res.data?.success !== true) {
          $message.error(res.message || failure);
          return;
        }
        // Retire the timers and local session only after the server accepted the exit.
        this.resetState();
        $message.success(tGlobal(host ? "runtime.ltCloseSuccess" : "runtime.ltLeaveSuccess"));
      } catch (error) {
        if (generation !== this.roomSessionGeneration) return;
        console.error("Leave room error:", error);
        $message.error(failure);
      }
    },

    /**
     * 发送播放命令（房主或房客均可）
     */
    async sendPlayCommand(
      commandType: "PLAY" | "PAUSE" | "GOTO" | "seek",
      progress?: number,
    ): Promise<boolean> {
      if (!this.isInRoom || !this.roomInfo) return false;
      if (this.isMultiRoom) {
        if (!isTauri() && this.multi && (commandType === "PLAY" || commandType === "PAUSE")) {
          this.multi.paused = commandType === "PAUSE";
          if (!this.multi.paused) {
            await this.followWebMultiClock(true);
            await webMultiHeartbeat(this);
          }
        }
        return false;
      }
      const musicStore = useMusicDataStore();
      const currentSong = musicStore.getPlaySongData;
      if (!currentSong?.id) return false;
      const roomId = this.roomInfo.roomId;
      const generation = this.roomSessionGeneration;
      const command = ++this.localPlaybackCommandGeneration;
      if (this.pendingWebPlayback) {
        this.lastCommandKey = this.pendingWebPlayback.key;
        this.pendingWebPlayback = null;
      }
      const clientSeq = ++this.clientSeq;
      const currentProgress =
        progress ?? Math.floor(musicStore.getPlaySongPlaybackCurrentTime() * 1000);
      const playStatus =
        commandType === "PLAY" || commandType === "PAUSE"
          ? commandType
          : musicStore.getPlayState
            ? "PLAY"
            : "PAUSE";
      const formerSongId =
        commandType === "GOTO" && this.lastSyncedSongId ? String(this.lastSyncedSongId) : "-1";
      this.localCommandSeqs.push(clientSeq);
      if (this.localCommandSeqs.length > 16) this.localCommandSeqs.shift();

      // Preserve the order of rapid GOTO → PAUSE or PLAY → seek requests.
      const previous = commandWrites.get(this);
      const write = (async () => {
        let finish: (() => Promise<void>) | undefined;
        try {
          if (previous?.generation === generation) await previous.promise;
          if (this.roomSessionGeneration !== generation || this.roomId !== roomId) return false;
          if (isTauri()) finish = await reportNativeRoomChange(roomId, clientSeq);
          if (this.roomSessionGeneration !== generation || this.roomId !== roomId) return false;
          const res = await listenTogether.sendPlayCommand({
            roomId,
            progress: currentProgress,
            commandType,
            formerSongId,
            targetSongId: currentSong.id,
            clientSeq,
            playStatus,
          });
          if (
            !accepted(res) ||
            this.roomSessionGeneration !== generation ||
            this.localPlaybackCommandGeneration !== command ||
            musicStore.getPlaySongData?.id !== currentSong.id
          )
            return false;
          this.lastSyncedSongId = currentSong.id;
          this.lastSyncedProgress = currentProgress;
          this.lastSyncedStatus = playStatus;
          if (!isTauri() && commandType === "GOTO") this.sendHeartbeat();
          return true;
        } catch (error) {
          console.error("Send play command failed:", error);
          return false;
        } finally {
          await finish?.();
        }
      })();
      const operation = { roomId, generation, promise: write };
      commandWrites.set(this, operation);
      try {
        return await write;
      } finally {
        if (commandWrites.get(this) === operation) commandWrites.delete(this);
      }
    },

    forgetRoomTrack(): void {
      waitingForNativeRow.get(this)?.resolve(-1);
      waitingForNativeRow.delete(this);
      this.remoteSyncGeneration++;
      this.localPlaybackCommandGeneration++;
      this.pendingWebPlayback = null;
      this.lastSyncedSongId = null;
      this.lastSyncedProgress = 0;
      this.lastSyncedStatus = "STOP";
      this.lastRemoteSongRetryAt = 0;
      this.lastRemoteSongRetryId = null;
    },

    /** Both members publish complete ordered replacements. Queue writes must finish in order. */
    async syncCurrentPlaylist(): Promise<boolean> {
      const roomId = this.roomId;
      const generation = this.roomSessionGeneration;
      if (!this.isInRoom || !roomId || this.isMultiRoom) return false;
      const pending = playlistWrites.get(this);
      const previous =
        pending?.roomId === roomId && pending.generation === generation
          ? pending.promise
          : Promise.resolve(false);
      const write = previous
        .catch(() => false)
        .then(async () => {
          if (this.roomId !== roomId || this.roomSessionGeneration !== generation) return false;

          const musicStore = useMusicDataStore();
          const userStore = useUserDataStore();
          const trackIds = playlistSignature(musicStore.getPlaylists);
          if (trackIds === this.lastPlaylistSignature) {
            this.retryPlaylistWrite = false;
            return false;
          }
          if (!trackIds) this.forgetRoomTrack();

          for (let attempt = 0; attempt < PLAYLIST_WRITE_ATTEMPTS; attempt++) {
            if (this.roomId !== roomId || this.roomSessionGeneration !== generation) return false;
            if (playlistSignature(musicStore.getPlaylists) !== trackIds) return false;
            const finish = isTauri()
              ? await reportNativeRoomChange(roomId, null, !trackIds)
              : undefined;
            try {
              if (
                this.roomSessionGeneration !== generation ||
                playlistSignature(musicStore.getPlaylists) !== trackIds
              )
                return false;
              const res = await listenTogether.syncPlaylist({
                roomId,
                commandType: "REPLACE",
                userId: userStore.userData.userId || 0,
                version: ++this.clientSeq,
                playMode: musicStore.getPlaySongMode.toUpperCase(),
                displayList: trackIds,
                randomList: trackIds,
              });

              if (accepted(res)) {
                if (this.roomId !== roomId || this.roomSessionGeneration !== generation)
                  return false;
                this.lastPlaylistSignature = trackIds;
                if (this.retryPlaylistWrite) this.syncStatus = "idle";
                this.retryPlaylistWrite = false;
                return true;
              }
              if (attempt === PLAYLIST_WRITE_ATTEMPTS - 1)
                console.error("Sync playlist rejected:", res.message || res.code);
            } catch (error) {
              if (attempt === PLAYLIST_WRITE_ATTEMPTS - 1)
                console.error("Sync playlist failed:", error);
            } finally {
              await finish?.();
            }
            if (attempt < PLAYLIST_WRITE_ATTEMPTS - 1)
              await new Promise((resolve) =>
                setTimeout(resolve, PLAYLIST_WRITE_RETRY_BASE_MS * (attempt + 1)),
              );
          }
          if (this.roomSessionGeneration === generation) {
            this.retryPlaylistWrite = true;
            this.syncStatus = "error";
          }
          return false;
        });
      const operation = { roomId, generation, promise: write };
      playlistWrites.set(this, operation);
      try {
        return await write;
      } finally {
        if (playlistWrites.get(this) === operation) playlistWrites.delete(this);
      }
    },

    /** Keep the shared guard through the Vue flush, including overlapping queue and phase events. */
    mirrorRemoteChange(apply: () => void): void {
      const release = setRemoteCommandGuard(this, this);
      try {
        apply();
      } finally {
        void nextTick().then(release);
      }
    },

    /** The same ordered update arrives at boot in hello and live as a playlist event. */
    adoptNativeRoomPlaylist(playlist: NativeRoomPlaylist): boolean {
      if (!this.isInRoom || this.roomId !== playlist.roomId) return false;
      if (!playlist.tracks) return true;
      const music = useMusicDataStore();
      const songs = playlist.tracks.map(songEntry);
      const signature = playlistSignature(songs);
      const local = playlistSignature(music.getPlaylists);
      if (signature === this.lastPlaylistSignature && local === signature) return true;
      if (
        !this.isMultiRoom &&
        (playlistWrites.get(this)?.generation === this.roomSessionGeneration ||
          (this.lastPlaylistSignature !== null &&
            local !== this.lastPlaylistSignature &&
            local !== signature))
      )
        return false;
      const releaseGuard = setRemoteCommandGuard(this, this);
      this.mirroringNativePlaylist = true;
      try {
        if (!music.adoptSharedPlaylist(songs, { fromBackend: true })) return false;
        this.lastPlaylistSignature = signature;
        if (!songs.length) this.forgetRoomTrack();
        const pending = waitingForNativeRow.get(this);
        if (pending) {
          const index = songs.findIndex((song) => song.id === pending.songId);
          if (index >= 0 || !songs.length) {
            waitingForNativeRow.delete(this);
            pending.resolve(index);
          }
        }
        return true;
      } finally {
        this.mirroringNativePlaylist = false;
        void nextTick().then(releaseGuard);
      }
    },

    /** A group room has a running server clock. A pair command is a fixed position. */
    async followWebMultiClock(force = false): Promise<void> {
      const state = this.multi;
      const clock = state?.clock;
      if (!state || !clock || isTauri() || state.finishedBizId === clock.bizId) return;
      const music = useMusicDataStore();
      const same = music.getPlaySongData?.id === clock.songId;
      if (
        state.paused &&
        same &&
        !force &&
        activeSound.value &&
        SoundManager.getSongId() === clock.songId
      )
        return;
      const command = parseRoomCommand({
        targetSongId: clock.songId,
        commandType: force ? "PROGRESS" : "GOTO",
        playStatus: state.paused ? "PAUSE" : "PLAY",
        progress: multiPosition(clock, performance.now()),
      });
      this.pendingWebPlayback = command;
      await this.applyPendingWebPlayback();
    },

    async adoptWebMultiQueue(
      ids: number[],
      revision: number,
      targetOnly = false,
    ): Promise<boolean> {
      const state = this.multi;
      if (!state || isTauri() || state.queueRevision !== revision) return false;
      const music = useMusicDataStore();
      if (
        ids.join(",") === this.lastPlaylistSignature &&
        !targetOnly &&
        playlistSignature(music.getPlaylists) === this.lastPlaylistSignature
      )
        return true;
      const valid = () => state === this.multi && state.queueRevision === revision;
      const { songs } = ids.length
        ? await songDetails(
            ids,
            this.lastPlaylistSignature === null ? [] : music.getPlaylists,
            valid,
          )
        : { songs: [] };
      if (!songs || !valid()) return false;
      if (targetOnly) {
        if (music.getPlaylists.some((song) => song.id === ids[0])) return true;
        if (this.lastPlaylistSignature !== null) songs.push(...music.getPlaylists);
      }
      this.mirrorRemoteChange(() => {
        music.adoptSharedPlaylist(songs);
        if (!songs.length) this.forgetRoomTrack();
        this.lastPlaylistSignature = playlistSignature(songs);
      });
      await this.followWebMultiClock();
      return true;
    },

    /** Web polls the shared list and its playback command together. */
    async fetchRoomPlaylist(): Promise<boolean> {
      const roomId = this.roomId;
      if (!roomId || this.initializingHost || this.isMultiRoom) return false;
      const generation = this.roomSessionGeneration;
      const pending = playlistFetches.get(this);
      if (pending?.roomId === roomId && pending.generation === generation) return pending.promise;
      if (
        playlistWrites.get(this)?.generation === generation ||
        commandWrites.get(this)?.generation === generation
      )
        return false;

      const musicStore = useMusicDataStore();
      const localSignature = playlistSignature(musicStore.getPlaylists);
      const agreed = this.lastPlaylistSignature;
      const localChange = this.localPlaybackCommandGeneration;
      const stillCurrent = () =>
        this.roomId === roomId &&
        this.roomSessionGeneration === generation &&
        this.localPlaybackCommandGeneration === localChange &&
        this.lastPlaylistSignature === agreed &&
        playlistSignature(musicStore.getPlaylists) === localSignature &&
        playlistWrites.get(this)?.generation !== generation;
      const fetch = (async () => {
        try {
          const res = await listenTogether.getPlaylist(roomId);
          if (res.code !== 200 || !stillCurrent()) return false;
          const playlist = res.data?.playlist ?? res.data?.playList;
          const display = Array.isArray(playlist?.displayList)
            ? playlist.displayList
            : playlist?.displayList?.result;
          const parsed = !isTauri() ? parseRoomCommand(res.data?.playCommand) : null;
          if (!Array.isArray(display) && (playlist || !parsed)) return false;
          const random = Array.isArray(playlist?.randomList)
            ? playlist.randomList
            : playlist?.randomList?.result;
          const useRandom = display?.length && /RANDOM|SHUFFLE/i.test(playlist?.playMode ?? "");
          const result = useRandom && Array.isArray(random) && random.length ? random : display;
          // A command-only answer carries no information about removals.
          const songIds = (result ?? musicStore.getPlaylists.map((song) => song.id)).map(
            positiveId,
          );
          if (!songIds.every((id) => id !== null)) return false;

          const command =
            parsed &&
            parsed.server !== null &&
            this.lastServerSeq !== null &&
            parsed.server < this.lastServerSeq
              ? null
              : parsed;
          const fresh = command && command.key !== this.lastCommandKey;
          const own =
            fresh &&
            command.user !== null &&
            command.client !== null &&
            Number(useUserDataStore().userData.userId) === command.user &&
            this.localCommandSeqs.includes(command.client);
          // A switch may precede a list edit. Once cleared, wait until the room supplies the row.
          if (
            command &&
            agreed !== "" &&
            (songIds.length || !result) &&
            !songIds.includes(command.songId) &&
            (fresh || this.lastSyncedSongId === command.songId)
          )
            songIds.push(command.songId);
          const signature = songIds.join(",");
          if (result && signature === agreed && localSignature !== signature)
            return this.syncCurrentPlaylist();
          if (signature !== agreed && (result || signature !== localSignature)) {
            // Controls for a loaded song need no metadata from the other rows.
            if (
              fresh &&
              !own &&
              command.songId === musicStore.getPlaySongData?.id &&
              songIds.includes(command.songId)
            ) {
              this.pendingWebPlayback = command;
              if (command.server !== null) this.lastServerSeq = command.server;
              await this.applyPendingWebPlayback();
              if (!stillCurrent()) return false;
            }
            const known = agreed === null ? [] : musicStore.getPlaylists;
            const { songs, current } = await songDetails(
              songIds,
              known,
              stillCurrent,
              command?.songId,
            );
            if (!stillCurrent()) return false;
            if (!songs) {
              // Keep the last usable queue and add only the new playing row.
              if (fresh && !own && current && songIds.includes(command.songId)) {
                if (!musicStore.getPlaylists.some((song) => song.id === command.songId)) {
                  const rows = [...known, current];
                  this.mirrorRemoteChange(() => {
                    musicStore.adoptSharedPlaylist(rows);
                    this.lastPlaylistSignature = playlistSignature(rows);
                  });
                }
                if (command.key !== this.lastCommandKey) {
                  if (command.server !== null) this.lastServerSeq = command.server;
                  this.pendingWebPlayback = command;
                  await this.applyPendingWebPlayback();
                }
              }
              return false;
            }
            const releaseGuard = setRemoteCommandGuard(this, this);
            try {
              if (!musicStore.adoptSharedPlaylist(songs)) return false;
              if (!songs.length) this.forgetRoomTrack();
              this.lastPlaylistSignature = signature;
              await nextTick();
            } finally {
              releaseGuard();
            }
          }
          if (this.roomSessionGeneration !== generation || this.roomId !== roomId) return false;
          if (fresh && command.key !== this.lastCommandKey) {
            if (command.server !== null) this.lastServerSeq = command.server;
            if (
              own ||
              (!songIds.length && agreed !== "") ||
              (agreed === "" && songIds.length && !songIds.includes(command.songId))
            ) {
              this.lastCommandKey = command.key;
              this.pendingWebPlayback = null;
            } else if (localChange === this.localPlaybackCommandGeneration) {
              this.pendingWebPlayback = command;
            }
          }
          if (songIds.length) await this.applyPendingWebPlayback();
          if (
            this.awaitingHeartbeat &&
            !command &&
            songIds.includes(musicStore.getPlaySongData?.id) &&
            !musicStore.isLoadingSong &&
            SoundManager.getSongId() === musicStore.getPlaySongData?.id
          ) {
            this.lastSyncedSongId = musicStore.getPlaySongData.id;
            this.sendHeartbeat();
          }
          return true;
        } catch (error) {
          console.error("Fetch room playlist failed:", error);
          return false;
        }
      })();
      const operation = { roomId, generation, promise: fetch };
      playlistFetches.set(this, operation);
      try {
        return await fetch;
      } finally {
        if (playlistFetches.get(this) === operation) playlistFetches.delete(this);
      }
    },

    async applyPendingWebPlayback(): Promise<void> {
      const command = this.pendingWebPlayback;
      if (!command || !useMusicDataStore().getPlaylists.some((song) => song.id === command.songId))
        return;
      const clock = this.multi?.clock;
      if (clock && clock.songId === command.songId) {
        command.data.currentProgress = multiPosition(clock, performance.now());
        command.data.playStatus = this.multi?.paused ? "PAUSE" : "PLAY";
      }
      if ((await this.handleRemoteSync(command.data)) && this.pendingWebPlayback === command) {
        this.lastCommandKey = command.key;
        this.pendingWebPlayback = null;
      }
    },

    /**
     * 轮询房间状态
     */
    async pollRoomStatus(): Promise<void> {
      const roomId = this.roomId;
      if (!roomId) return;
      const generation = this.roomSessionGeneration;
      const localChange = this.localPlaybackCommandGeneration;
      const pending = statusPolls.get(this);
      if (pending?.roomId === roomId && pending.generation === generation) return pending.promise;

      const poll = (async () => {
        try {
          if (this.isMultiRoom) return await pollMultiRoom(this);
          const res = await listenTogether.getRoomStatus();
          if (this.roomId !== roomId || this.roomSessionGeneration !== generation) return;
          if (res.code !== 200 || typeof res.data?.inRoom !== "boolean") {
            this.syncStatus = "error";
            return;
          }
          if (
            !res.data.inRoom ||
            (res.data.roomInfo?.roomId && String(res.data.roomInfo.roomId) !== roomId)
          ) {
            $message.warning(tGlobal("runtime.ltRoomClosed"));
            this.resetState();
            return;
          }
          this.syncStatus = "idle";
          this.markRoomAlive();

          this.updateRoomInfo(roomId, res.data.roomInfo);
          if (this.resumePending) {
            this.resumePending = false;
            this.startHeartbeat();
            this.startPolling();
            if (!isTauri()) void this.fetchRoomPlaylist();
            return;
          }
          if (this.initializingHost) {
            await this.initializeHostPlaylist();
            return;
          }
          if (this.retryPlaylistWrite && !playlistWrites.has(this)) {
            await this.syncCurrentPlaylist();
            return;
          }

          // Some servers include playback in status. A repeated position is a
          // command snapshot and cannot be used to correct a running clock.
          if (
            !isTauri() &&
            !this.lastCommandKey &&
            !this.pendingWebPlayback &&
            this.isInRoom &&
            !commandWrites.has(this) &&
            localChange === this.localPlaybackCommandGeneration &&
            this.lastPlaylistSignature !== "" &&
            positiveId(res.data.currentSongId) !== null
          ) {
            const { currentSongId, currentProgress, playStatus } = res.data;
            const key = JSON.stringify([
              positiveId(currentSongId),
              roomProgress(currentProgress),
              roomPlayStatus(playStatus),
            ]);
            if (
              this.lastStatusKey !== key &&
              (await this.handleRemoteSync(res.data)) &&
              this.roomSessionGeneration === generation
            )
              this.lastStatusKey = key;
          }
        } catch (error) {
          if (this.roomId !== roomId || this.roomSessionGeneration !== generation) return;
          console.error("Poll room status failed:", error);
          this.syncStatus = "error";
        }
      })();
      const operation = { roomId, generation, promise: poll };
      statusPolls.set(this, operation);
      try {
        await poll;
      } finally {
        if (statusPolls.get(this) === operation) statusPolls.delete(this);
      }
    },

    /**
     * 处理远程同步（房主和房客均可）
     * 当服务端报告的 currentSongId 与本地不同时，切换到对应歌曲
     */
    async handleRemoteSync(data: RoomPlayback): Promise<boolean> {
      const songId = positiveId(data.currentSongId);
      if (!this.isInRoom || songId === null) return false;
      const roomId = this.roomId;
      const generation = this.roomSessionGeneration;
      const syncGeneration = ++this.remoteSyncGeneration;
      const localCommandGeneration = this.localPlaybackCommandGeneration;
      try {
        if (!(await this.followRemoteSong(songId, localCommandGeneration))) return false;
        if (
          this.roomId !== roomId ||
          this.roomSessionGeneration !== generation ||
          this.remoteSyncGeneration !== syncGeneration ||
          this.localPlaybackCommandGeneration !== localCommandGeneration
        )
          return false;

        const musicStore = useMusicDataStore();
        if (
          musicStore.getPlaySongData?.id !== songId ||
          musicStore.isLoadingSong ||
          !activeSound.value ||
          SoundManager.getSongId() !== songId
        )
          return false;

        const releaseGuard = setRemoteCommandGuard(this, this);
        try {
          this.followRemotePlayback(data);
          if (this.awaitingHeartbeat) this.sendHeartbeat();
          await nextTick();
        } finally {
          releaseGuard();
        }
        return true;
      } catch (error) {
        console.error("Apply remote room playback failed:", error);
        return false;
      }
    },

    async followRemoteSong(
      songId?: number,
      localCommandGeneration = this.localPlaybackCommandGeneration,
    ): Promise<boolean> {
      if (!songId || !this.roomId || this.lastPlaylistSignature === "") return false;
      const roomId = this.roomId;
      const generation = this.roomSessionGeneration;

      const musicStore = useMusicDataStore();
      if (musicStore.getPlaySongData?.id === songId) {
        if (musicStore.loadingStage === "error") {
          const now = Date.now();
          if (this.lastRemoteSongRetryId !== songId) {
            this.lastRemoteSongRetryAt = 0;
            this.lastRemoteSongRetryId = songId;
          }
          if (
            !this.lastRemoteSongRetryAt ||
            now - this.lastRemoteSongRetryAt >= REMOTE_SONG_RETRY_MS
          ) {
            this.lastRemoteSongRetryAt = now;
            if (this.isMultiRoom) {
              musicStore.isLoadingSong = true;
              void window.$getPlaySongData(musicStore.getPlaySongData);
            } else musicStore.selectPlaySongByIndex(musicStore.persistData.playSongIndex);
          }
          return false;
        }
        if (musicStore.isLoadingSong) return false;
        if (
          this.isMultiRoom &&
          !isTauri() &&
          (!activeSound.value || SoundManager.getSongId() !== songId)
        ) {
          musicStore.isLoadingSong = true;
          void window.$getPlaySongData(musicStore.getPlaySongData);
          return false;
        }
        this.lastRemoteSongRetryAt = 0;
        this.lastRemoteSongRetryId = null;
        this.lastSyncedSongId = songId;
        return true;
      }
      const pending = remoteSongLookups.get(this);
      if (
        pending?.roomId === roomId &&
        pending.generation === generation &&
        pending.songId === songId
      )
        return pending.promise;

      const lookup = (async () => {
        const index = await this.locateRemoteSong(songId, localCommandGeneration);
        if (
          index < 0 ||
          this.roomId !== roomId ||
          this.roomSessionGeneration !== generation ||
          this.localPlaybackCommandGeneration !== localCommandGeneration
        )
          return false;

        const releaseGuard = setRemoteCommandGuard(this, this);
        let committed = false;
        try {
          committed = musicStore.commitPlaySongIndex(index);
        } finally {
          releaseGuard();
        }
        if (!committed || musicStore.getPlaySongData?.id !== songId) return false;
        this.lastSyncedSongId = songId;
        return true;
      })();
      const operation = { roomId, generation, songId, promise: lookup };
      remoteSongLookups.set(this, operation);
      try {
        return await lookup;
      } finally {
        if (remoteSongLookups.get(this) === operation) remoteSongLookups.delete(this);
      }
    },

    /** 对方那首歌在本地列表里的位置；本地没有就先拉房间列表，再不行单独取来接在最后。 */
    async locateRemoteSong(
      songId: number,
      localCommandGeneration = this.localPlaybackCommandGeneration,
    ): Promise<number> {
      const roomId = this.roomId;
      const generation = this.roomSessionGeneration;
      if (!roomId) return -1;
      const musicStore = useMusicDataStore();
      const locate = () => musicStore.getPlaylists.findIndex((song) => song.id === songId);

      const known = locate();
      if (known !== -1) return known;
      if (isTauri()) {
        waitingForNativeRow.get(this)?.resolve(-1);
        return new Promise<number>((resolve) => {
          waitingForNativeRow.set(this, { songId, resolve });
        });
      }
      await this.fetchRoomPlaylist();
      if (
        this.lastPlaylistSignature === "" ||
        this.roomId !== roomId ||
        this.roomSessionGeneration !== generation ||
        this.localPlaybackCommandGeneration !== localCommandGeneration
      )
        return -1;
      const shared = locate();
      if (shared !== -1) return shared;

      try {
        const before = playlistSignature(musicStore.getPlaylists);
        const [song] = (await getMusicDetail([songId])).songs ?? [];
        if (
          !song ||
          Number(song.id) !== songId ||
          playlistSignature(musicStore.getPlaylists) !== before ||
          this.roomId !== roomId ||
          this.roomSessionGeneration !== generation ||
          this.localPlaybackCommandGeneration !== localCommandGeneration
        )
          return -1;
        const releaseGuard = setRemoteCommandGuard(this, this);
        try {
          return musicStore.persistData.playlists.push(songEntry(song)) - 1;
        } finally {
          releaseGuard();
        }
      } catch (e) {
        console.error("Fetch song detail for sync failed:", e);
        return -1;
      }
    },

    followRemotePlayback({ playStatus, currentProgress, explicitSeek }: RoomPlayback): void {
      const normalizedStatus = roomPlayStatus(playStatus);

      const musicStore = useMusicDataStore();
      const progress = roomProgress(currentProgress);
      const position = progress === null ? null : progress / 1000;
      if (
        position !== null &&
        Number.isFinite(position) &&
        position >= 0 &&
        Math.abs(musicStore.getPlaySongPlaybackCurrentTime() - position) > (explicitSeek ? 0 : 3)
      ) {
        // Raw seek: `setSeek` would report this back to the room as ours.
        activeSound.value?.seekTo(position);
      }

      if (normalizedStatus === "PLAY" && !musicStore.getPlayState) musicStore.setPlayState(true);
      else if (
        (normalizedStatus === "PAUSE" || normalizedStatus === "STOP") &&
        musicStore.getPlayState
      )
        musicStore.setPlayState(false);

      if (progress !== null) this.lastSyncedProgress = progress;
      if (normalizedStatus) this.lastSyncedStatus = normalizedStatus;
    },

    startPolling(): void {
      this.stopPolling();
      this.pollTimer = window.setInterval(() => void this.pollRoomStatus(), STATUS_POLL_MS);
      if (!isTauri() && !this.resumePending && !this.isMultiRoom) {
        this.playbackTimer = window.setInterval(
          () => void this.fetchRoomPlaylist(),
          PLAYBACK_POLL_MS,
        );
      }
    },

    stopPolling(): void {
      if (this.pollTimer !== null) clearInterval(this.pollTimer);
      if (this.playbackTimer !== null) clearInterval(this.playbackTimer);
      this.pollTimer = null;
      this.playbackTimer = null;
    },

    /**
     * 发送一次心跳（携带完整播放信息）
     * 服务端依赖心跳中的 songId/playStatus/progress 维持房间 CONNECTED 状态
     */
    sendHeartbeat(): void {
      if (!this.roomId || isTauri() || this.isMultiRoom) return;
      const musicStore = useMusicDataStore();
      const currentSong = musicStore.getPlaySongData;
      if (
        !currentSong?.id ||
        this.lastSyncedSongId !== currentSong.id ||
        musicStore.isLoadingSong
      ) {
        this.awaitingHeartbeat = true;
        return;
      }
      this.awaitingHeartbeat = false;
      const generation = this.roomSessionGeneration;
      const progress = Math.floor(musicStore.getPlaySongPlaybackCurrentTime() * 1000);
      const playStatus: PlayStatus = musicStore.getPlayState ? "PLAY" : "PAUSE";

      listenTogether
        .heartbeat({
          roomId: this.roomId,
          songId: currentSong.id,
          playStatus,
          progress,
        })
        .then((res) => {
          // 心跳成功是「房间此刻还活着」的最新证据，恢复窗口以此为基准。
          if (this.roomSessionGeneration === generation && accepted(res))
            this.lastAliveAt = Date.now();
        })
        .catch((err) => {
          console.error("Heartbeat failed:", err);
        });
    },

    startHeartbeat(): void {
      if (!this.isInRoom) return;
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      // A page can disappear before the first heartbeat finishes.
      this.lastAliveAt = Date.now();

      // Only the host already knows which song belongs to the room.
      if (
        setNativeListenTogetherRoom(
          this.roomId,
          this.localCommandSeqs,
          this.role === "host" ? this.lastSyncedSongId : null,
          this.isMultiRoom,
        )
      )
        return;

      // Web only: Tauri hands ownership to the app even before playback starts.
      if (this.isMultiRoom) {
        void webMultiHeartbeat(this);
        return;
      }
      this.sendHeartbeat();
      this.heartbeatTimer = window.setInterval(() => {
        this.sendHeartbeat();
      }, 30000);
    },

    stopHeartbeat(): void {
      setNativeListenTogetherRoom(null);
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
    },

    /**
     * 刷新「房间还活着」的时间戳（恢复窗口的基准）。
     *
     * 后端接管心跳后 JS 不再有心跳回调，所以改由轮询成功来喂。轮询是 5s 一次，
     * 而这个值要落持久化，所以按 30s 节流 —— 与心跳周期同量级即可。
     */
    markRoomAlive(): void {
      const now = Date.now();
      if (now - this.lastAliveAt < 30_000) return;
      this.lastAliveAt = now;
    },

    resetState(): void {
      this.resetRoomSync();
      this.enabled = false;
      this.role = "none";
      this.users = [];
      this.syncStatus = "idle";
      this.stopPolling();
      this.stopHeartbeat();
      this.isProcessingRemoteCommand = false;
      this.lastAliveAt = 0;
      // 房间的存在与否决定后端能不能自己决定下一首。不重新发布的话，门闸会一直
      // 关到下一次曲目开始（handleNativePlay 才会发布），这中间后端不会接管
      // 换歌 —— 恰好是启动时探活失败那一下最需要它的时候。
      playbackEngine.publishNativeManifest();
    },

    async joinFromUrl(): Promise<boolean> {
      const urlParams = new URLSearchParams(window.location.search);
      const roomId = urlParams.get("listenTogether");
      if (roomId) {
        const newUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, "", newUrl);
        return await this.joinRoom(roomId);
      }
      return false;
    },

    /**
     * WebView 重建后恢复已持久化的房间状态。
     *
     * Tauri 侧由 app service 持续保活并同步远端播放。这里确认原生房间仍活着，
     * 再恢复页面的成员信息轮询。Web 侧只在最近仍观测到房间时恢复。
     */
    async resumePersistedRoom(): Promise<boolean> {
      const roomId = this.roomId;
      if (!roomId) return false;

      // 恢复窗口：心跳每 30s 刷新一次 lastAliveAt，所以死亡瞬间最多滞后 30s；
      // 冷启动超过窗口后不静默重新入房。Tauri 另查 app 级 owner，因为 WebView
      // 冻结期间由 Rust 保活，页面里持久化的时间戳不会继续更新。
      const generation = this.roomSessionGeneration;
      const age = Date.now() - this.lastAliveAt;
      const nativeRoomIsActive = isTauri() && (await isNativeListenTogetherRoomActive(roomId));
      if (this.roomId !== roomId || generation !== this.roomSessionGeneration) return false;
      const pageRecentlySawRoom = this.lastAliveAt > 0 && age <= ROOM_RESUME_MAX_AGE_MS;
      if (!pageRecentlySawRoom && !nativeRoomIsActive) {
        this.resetState();
        return false;
      }

      const userStore = useUserDataStore();
      if (!userStore.userLogin) {
        this.resetState();
        return false;
      }

      // Keep membership polling alive through transport errors. Only an explicit
      // departure or another room can retire a running native session.
      this.resumePending = true;
      this.startPolling();
      await this.pollRoomStatus();
      return (
        this.roomId === roomId && this.roomSessionGeneration === generation && !this.resumePending
      );
    },
  },

  // 只持久化「房间身份」+ 存活时间戳。计时器 id 重载后必然失效，成员列表和
  // 同步游标由恢复时的 getRoomStatus() 重新拉取。
  persist: [
    {
      storage: localStorage,
      pick: ["enabled", "roomInfo", "role", "clientSeq", "lastAliveAt"],
    },
  ],
});

export type ListenTogetherStore = ReturnType<typeof useListenTogetherStore>;

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useListenTogetherStore, import.meta.hot));
}

export default useListenTogetherStore;
