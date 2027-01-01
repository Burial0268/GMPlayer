import type { NativeMultiRoomStatus } from "@gmplayer/audio-protocol";
import {
  multiListenTogether as api,
  type MultiPlayInfo,
  type MultiRoomData,
  type MultiSnapshot,
} from "@/api/multiListenTogether";
import { tGlobal } from "@/locale";
import { refreshNativeMultiRoom } from "@/utils/AudioContext/native/NativeListenTogetherSync";
import { isTauri } from "@/utils/tauri/core/runtime";
import {
  confirmedMultiEntry,
  multiOperationAccepted,
  multiPermissions,
  parseMultiTimeline,
  readMultiQueue,
  uint,
  type MultiTimeline,
} from "@/utils/listenTogether/multi";
import type { ListenTogetherStore } from "./listenTogether";
import useMusicDataStore from "./musicData";
import useUserDataStore from "./userData";

export interface MultiRoomState {
  status: NativeMultiRoomStatus;
  paused: boolean;
  busy: boolean;
  clock: MultiTimeline | null;
  watermark: { version: number; sampledAt: number } | null;
  finishedBizId: string | null;
  /** An accepted skip. The room can go on naming this pick for a moment. */
  skipped: { bizId: string; at: number } | null;
  readRevision: number;
  queueFailed: boolean;
  queueRevision: number;
  queueLoadedAt: number;
  hasMembers: boolean;
  nativeConfirmed: boolean;
  membersFailed: boolean;
  online: number;
}

export const createMultiState = (roomId: string): MultiRoomState => ({
  status: {
    roomId,
    songId: null,
    bizId: null,
    canAdd: false,
    canSkip: false,
    addAfter: 0,
    error: false,
  },
  paused: false,
  busy: false,
  clock: null,
  watermark: null,
  finishedBizId: null,
  skipped: null,
  readRevision: 0,
  queueFailed: false,
  queueRevision: 0,
  queueLoadedAt: 0,
  hasMembers: false,
  nativeConfirmed: false,
  membersFailed: false,
  online: 0,
});

const SKIP_READ_MS = 800;
const SKIP_READ_WINDOW_MS = 5000;

const message = (data?: MultiRoomData) => data?.failedMessage || data?.failedMsg;
const current = (room: ListenTogetherStore, state: MultiRoomState) =>
  room.isMultiRoom && room.multi === state;

export const enterMultiRoom = async (
  room: ListenTogetherStore,
  request: { songId: number; isPublic: boolean } | { roomId: string; inviterId: number },
): Promise<boolean> => {
  const joining = "roomId" in request;
  const failed = tGlobal(joining ? "runtime.ltJoinFailed" : "runtime.ltCreateFailed");
  const generation = room.roomSessionGeneration;
  const sampled = performance.now();
  const response = await (
    joining
      ? api.join(request.roomId, request.inviterId)
      : api.create(request.songId, request.isPublic)
  ).catch(() => null);
  if (room.roomSessionGeneration !== generation) return false;
  const snapshot = response && confirmedMultiEntry(response, joining ? request.roomId : undefined);
  if (!response || !snapshot) {
    $message.error(message(response?.data) || response?.message || failed);
    return false;
  }
  room.resetRoomSync();
  const id = String(snapshot.roomId);
  const creator =
    Number(snapshot.multiRoomInfoDTO?.creatorId) ||
    (joining ? null : Number(useUserDataStore().userData.userId));
  room.roomInfo = { roomId: id, creatorId: creator, roomUsers: [], multi: true };
  room.multi = createMultiState(id);
  room.role = joining ? "guest" : "host";
  room.enabled = true;
  room.syncStatus = "syncing";
  adoptSnapshot(room, room.multi, snapshot, response.data!, sampled);
  room.startHeartbeat();
  room.startPolling();
  void updateMembers(room, room.multi);
  $message.success(tGlobal(joining ? "runtime.ltJoinSuccess" : "runtime.ltCreateSuccess"));
  return true;
};

const updateMembers = async (room: ListenTogetherStore, state: MultiRoomState) => {
  const id = state.status.roomId;
  const response = await api.members(id).catch(() => null);
  if (!current(room, state)) return;
  const rows = response?.data?.multiLtRoomUserDTOList;
  if (response?.code !== 200 || !Array.isArray(rows)) {
    state.membersFailed = true;
    room.syncStatus = "error";
    return;
  }
  const users = rows
    .filter((row) => !row.leave)
    .map((row) => ({
      userId: Number(row.userId),
      nickname: row.nickname,
      avatarUrl: row.avatarUrl,
    }));
  state.hasMembers = true;
  state.membersFailed = false;
  state.online = users.length;
  room.updateRoomInfo(id, { roomUsers: users });
  if (!state.status.error && !state.queueFailed && !room.resumePending) room.syncStatus = "idle";
};

const adoptSnapshot = (
  room: ListenTogetherStore,
  state: MultiRoomState,
  snapshot: MultiSnapshot,
  data: MultiRoomData,
  sampledAt: number,
) => {
  const agg = snapshot.multiLtRoomUserAgg;
  const id = state.status.roomId;
  const creatorId = Number(snapshot.multiRoomInfoDTO?.creatorId) || undefined;
  if (!state.hasMembers) {
    const roomUsers = agg?.onlineUserInfos?.map((member) => ({
      userId: Number(member.uid),
      nickname: member.nickname,
      avatarUrl: member.avatar,
    }));
    state.online = agg?.onlineNums ?? roomUsers?.length ?? 0;
    room.updateRoomInfo(id, { creatorId, roomUsers });
  }
  // An in-flight resume check can finish after the ordered native hello.
  if (state.nativeConfirmed) return;
  if (data.multiRoomPermission) Object.assign(state.status, multiPermissions(data));
  if (isTauri()) {
    const clock = parseMultiTimeline(snapshot.roomPlaySongInfo, sampledAt);
    if (clock) {
      state.status.songId = clock.songId;
      state.status.bizId = clock.bizId;
    }
    if (data.nextAddSongDuration !== undefined) state.status.addAfter = cooldown(data);
    return;
  }
  observePlayback(room, state, data, snapshot.roomPlaySongInfo, sampledAt);
};

const cooldown = (data: MultiRoomData) =>
  data.nextAddSongDuration && data.nextAddSongDuration > 0
    ? Date.now() + data.nextAddSongDuration * 1000
    : 0;

export const pollMultiRoom = async (room: ListenTogetherStore): Promise<void> => {
  const id = room.roomId;
  if (!id || !room.isMultiRoom) return;
  room.multi ??= createMultiState(id);
  const state = room.multi;
  if (room.resumePending || !isTauri()) {
    const sampled = performance.now();
    const revision = state.readRevision;
    const response = await api.status();
    if (!current(room, state) || revision !== state.readRevision) return;
    const snapshot = response.data?.multiLtRoomSnapshot;
    if (
      response.code === 488 ||
      (response.code === 200 &&
        ((snapshot?.roomId &&
          (String(snapshot.roomId) !== id || snapshot.multiRoomInfoDTO?.roomClosed)) ||
          (snapshot === null &&
            response.data?.status &&
            response.data.status !== "RECONNECT_SUCCESS")))
    ) {
      $message.warning(tGlobal("runtime.ltRoomClosed"));
      room.resetState();
      return;
    }
    if (
      response.code !== 200 ||
      !snapshot?.roomId ||
      response.data?.status !== "RECONNECT_SUCCESS"
    ) {
      room.syncStatus = "error";
      return;
    }
    adoptSnapshot(room, state, snapshot, response.data, sampled);
    if (room.resumePending) {
      room.resumePending = false;
      room.startHeartbeat();
      room.startPolling();
    }
  }
  room.markRoomAlive();
  await updateMembers(room, state);
};

const queueLoads = new WeakMap<MultiRoomState, number>();

const refreshQueue = async (
  room: ListenTogetherStore,
  state: MultiRoomState,
  clock: MultiTimeline,
) => {
  const revision = state.queueRevision;
  if (queueLoads.get(state) === revision) return;
  queueLoads.set(state, revision);
  const valid = () => current(room, state) && state.queueRevision === revision;
  try {
    const ids = await readMultiQueue(
      (cursor) => api.queue(state.status.roomId, cursor),
      clock,
      valid,
    );
    if (!valid()) return;
    if (!ids || !(await room.adoptWebMultiQueue(ids, revision))) {
      if (valid()) {
        state.queueFailed = true;
        room.syncStatus = "error";
      }
      return;
    }
    if (valid()) {
      state.queueFailed = false;
      state.queueLoadedAt = performance.now();
    }
  } catch {
    if (valid()) {
      state.queueFailed = true;
      room.syncStatus = "error";
    }
  } finally {
    if (queueLoads.get(state) === revision) queueLoads.delete(state);
  }
};

const observePlayback = (
  room: ListenTogetherStore,
  state: MultiRoomState,
  data: MultiRoomData,
  info: MultiPlayInfo | undefined,
  sampledAt: number,
) => {
  const previous = state.clock;
  const clock = parseMultiTimeline(info, sampledAt);
  if (data.nextAddSongDuration !== undefined) state.status.addAfter = cooldown(data);
  const clear = info?.playSong === null && uint(info.waitSongCount) === 0;
  if (!clock && !clear) return;
  const last = state.watermark;
  const version = uint(info?.version) ?? last?.version ?? 0;
  if (last && (version < last.version || (version === last.version && sampledAt < last.sampledAt)))
    return;
  state.watermark = { version, sampledAt };
  if (!clock) {
    if (state.clock || room.lastPlaylistSignature !== "") {
      state.clock = null;
      state.status.songId = state.status.bizId = null;
      state.finishedBizId = null;
      state.queueFailed = false;
      void room.adoptWebMultiQueue([], ++state.queueRevision);
    }
    return;
  }
  state.status.songId = clock.songId;
  state.status.bizId = clock.bizId;
  state.clock = clock;
  const switched = previous?.bizId !== clock.bizId || previous.songId !== clock.songId;
  const replay =
    switched && previous?.songId === clock.songId && state.finishedBizId === previous.bizId;
  if (switched) state.finishedBizId = null;
  const changed =
    switched || previous?.version !== clock.version || previous?.waitCount !== clock.waitCount;
  if (changed) {
    state.queueRevision++;
    state.queueLoadedAt = 0;
  }
  // A large queue can still be paging while the new song is already due.
  if (
    !useMusicDataStore().getPlaylists.some((song) => song.id === clock.songId) &&
    queueLoads.get(state) !== state.queueRevision
  )
    void room.adoptWebMultiQueue([clock.songId], state.queueRevision, true).catch(() => {
      if (current(room, state)) room.syncStatus = "error";
    });
  if (replay) {
    const music = useMusicDataStore();
    if (music.getPlaySongData?.id === clock.songId) {
      music.isLoadingSong = true;
      void window.$getPlaySongData(music.getPlaySongData);
    }
  }
  void room.followWebMultiClock(switched);
  if (!state.queueLoadedAt || performance.now() - state.queueLoadedAt >= 30000)
    void refreshQueue(room, state, clock);
};

const heartbeatReads = new WeakMap<MultiRoomState, Promise<void>>();

export const webMultiHeartbeat = async (room: ListenTogetherStore): Promise<void> => {
  const state = room.multi;
  if (!state || isTauri() || !current(room, state)) return;
  const pending = heartbeatReads.get(state);
  if (pending) return pending;
  const read = (async () => {
    let delay = 5000;
    const revision = state.readRevision;
    const sampled = performance.now();
    try {
      const res = await api.heartbeat(state.status.roomId);
      if (!current(room, state) || state.readRevision !== revision) return;
      const otherRoom =
        res.data?.roomInfo?.roomId && String(res.data.roomInfo.roomId) !== room.roomId;
      if (res.code === 488 || (res.code === 200 && !otherRoom && res.data?.roomInfo?.roomClosed)) {
        room.resetState();
        $message.warning(tGlobal("runtime.ltRoomClosed"));
        return;
      }
      if (res.code !== 200 || !res.data || otherRoom) {
        state.status.error = true;
        room.syncStatus = "error";
        return;
      }
      room.markRoomAlive();
      state.status.error = false;
      observePlayback(room, state, res.data, res.data.roomPlaySongInfo, sampled);
      delay = Math.min(30, Math.max(3, res.data.heartBeatDuration || 5)) * 1000;
    } catch {
      if (current(room, state) && state.readRevision === revision) {
        room.syncStatus = "error";
        state.status.error = true;
      }
    } finally {
      if (current(room, state)) {
        const { skipped } = state;
        if (
          skipped?.bizId === state.status.bizId &&
          performance.now() - (skipped?.at ?? 0) < SKIP_READ_WINDOW_MS
        )
          delay = SKIP_READ_MS;
        if (room.heartbeatTimer !== null) clearTimeout(room.heartbeatTimer);
        room.heartbeatTimer = window.setTimeout(() => void webMultiHeartbeat(room), delay);
      }
    }
  })();
  heartbeatReads.set(state, read);
  try {
    await read;
  } finally {
    heartbeatReads.delete(state);
  }
};

export const inviteMultiUser = async (
  room: ListenTogetherStore,
  userId: number,
): Promise<boolean> => {
  const state = room.multi;
  if (
    !state ||
    !current(room, state) ||
    state.busy ||
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    Number(useUserDataStore().userData.userId) === userId ||
    room.roomInfo?.roomUsers.some((member) => member.userId === userId)
  )
    return false;
  state.busy = true;
  try {
    const response = await api.invite(state.status.roomId, userId).catch(() => null);
    if (!current(room, state)) return false;
    if (response?.code !== 200 || response.data?.result !== true) {
      $message.error(
        message(response?.data) ||
          response?.message ||
          tGlobal("other.listenTogether.inviteFailed"),
      );
      return false;
    }
    $message.success(tGlobal("other.listenTogether.inviteSent"));
    return true;
  } finally {
    state.busy = false;
  }
};

export const operateMultiRoom = async (
  room: ListenTogetherStore,
  add?: number,
): Promise<boolean> => {
  const state = room.multi;
  if (!state || !current(room, state) || state.busy) return false;
  const { roomId, canAdd, songId, bizId, addAfter } = state.status;
  if (add !== undefined) {
    if (!canAdd || !Number.isSafeInteger(add) || add <= 0 || addAfter > Date.now()) return false;
  } else if (!room.canSkipMulti) return false;
  state.busy = true;
  try {
    const res = await (add === undefined
      ? api.skip(roomId, songId!, bizId!)
      : api.add(roomId, add));
    if (!current(room, state)) return false;
    if (!multiOperationAccepted(res)) {
      $message.error(
        message(res.data) || res.message || tGlobal("other.listenTogether.operationFailed"),
      );
      return false;
    }
    if (add !== undefined) $message.success(tGlobal("other.listenTogether.added"));
    else state.skipped = { bizId: bizId!, at: performance.now() };
    if (res.data?.nextAddSongDuration !== undefined) state.status.addAfter = cooldown(res.data);
    if (isTauri()) await refreshNativeMultiRoom(roomId, add === undefined ? bizId! : undefined);
    else {
      state.readRevision++;
      state.queueLoadedAt = 0;
      state.queueRevision++;
      // A pre-write heartbeat must not satisfy the read that confirms this operation.
      await heartbeatReads.get(state);
      if (current(room, state)) await Promise.all([webMultiHeartbeat(room), room.pollRoomStatus()]);
    }
    return true;
  } catch {
    if (current(room, state)) $message.error(tGlobal("other.listenTogether.operationFailed"));
    return false;
  } finally {
    state.busy = false;
  }
};
