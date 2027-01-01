import type {
  MultiPlayInfo,
  MultiQueuePage,
  MultiResponse,
  MultiRoomData,
} from "@/api/multiListenTogether";

export interface MultiTimeline {
  songId: number;
  bizId: string;
  version: number;
  playedMs: number;
  durationMs: number;
  waitCount: number | null;
  sampledAt: number;
}

export const uint = (value: unknown): number | null => {
  if (typeof value === "string" && /^\d+$/.test(value)) value = Number(value);
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
};

const businessId = (value: unknown): string | null =>
  typeof value === "string" && /^[1-9]\d*$/.test(value)
    ? value
    : uint(value)
      ? String(value)
      : null;

export const parseMultiTimeline = (
  info: MultiPlayInfo | undefined,
  sampledAt: number,
): MultiTimeline | null => {
  const songId = uint(info?.playSong?.songId);
  const bizId = businessId(info?.playSong?.songBizId);
  const version = uint(info?.version);
  const playedMs = uint(info?.playedTime);
  if (!songId || !bizId || version === null || playedMs === null) return null;
  return {
    songId,
    bizId,
    version,
    playedMs,
    sampledAt,
    durationMs: uint(info?.songDuration) ?? 0,
    waitCount: uint(info?.waitSongCount),
  };
};

export const multiPosition = (clock: MultiTimeline, now: number): number => {
  const progress = clock.playedMs + Math.max(0, now - clock.sampledAt);
  return clock.durationMs > 0 ? Math.min(progress, clock.durationMs) : progress;
};

export const confirmedMultiEntry = (response: MultiResponse, expectedId?: string) => {
  const snapshot = response.data?.multiLtRoomSnapshot;
  if (
    response.code !== 200 ||
    response.data?.success !== true ||
    !snapshot?.roomId ||
    (expectedId && String(snapshot.roomId) !== expectedId) ||
    snapshot.multiRoomInfoDTO?.roomClosed ||
    snapshot.multiRoomInfoDTO?.roomType === "FOLLOW_LISTEN"
  )
    return null;
  return snapshot;
};

export const multiOperationAccepted = (response: MultiResponse) =>
  response.code === 200 && response.data?.failedCode === 0 && response.data.result !== false;

export const multiPermissions = (data: MultiRoomData) => {
  const permission = data.multiRoomPermission;
  return {
    canAdd: permission?.addSong === true && !permission.specialOperate,
    canSkip: permission?.switchSong === true && !permission.specialOperate,
  };
};

/** The same song can be recommended more than once. Only a repeated recommendation is a duplicate. */
export const readMultiQueue = async (
  read: (cursor: string) => Promise<MultiResponse<MultiQueuePage>>,
  current: MultiTimeline,
  isCurrent: () => boolean,
): Promise<number[] | null> => {
  const rows = new Map<string, number>();
  const cursors = new Set<string>();
  let cursor = "";
  while (isCurrent()) {
    const { code, data } = await read(cursor);
    if (
      code !== 200 ||
      !isCurrent() ||
      !Array.isArray(data?.songLists) ||
      typeof data.page?.more !== "boolean"
    )
      return null;
    for (const row of data.songLists) {
      const id = uint(row?.songInfo?.resourceId);
      const biz = businessId(row?.songInfo?.bizId);
      if (!id || !biz) return null;
      if (rows.has(biz) && rows.get(biz) !== id) return null;
      rows.set(biz, id);
    }
    if (!data.page.more) {
      const ids = [...rows.values()];
      const at = [...rows.keys()].indexOf(current.bizId);
      if (at < 0) return [current.songId, ...ids];
      if (ids[at] !== current.songId) return null;
      return [...ids.slice(at), ...ids.slice(0, at)];
    }
    cursor = data.page.cursor ?? "";
    if (!cursor || cursors.has(cursor) || !data.songLists.length) return null;
    cursors.add(cursor);
  }
  return null;
};
