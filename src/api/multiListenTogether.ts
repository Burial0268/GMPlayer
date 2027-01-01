import request from "@/utils/ncm/request";

type Id = number | string;

export interface MultiPlayInfo {
  version?: Id;
  playedTime?: Id;
  songDuration?: Id;
  waitSongCount?: Id;
  playSong?: { songId: Id; songBizId: Id } | null;
}

export interface MultiSnapshot {
  roomId: string;
  multiRoomInfoDTO?: {
    roomId?: string;
    creatorId?: Id;
    roomClosed?: boolean;
    roomType?: string;
  };
  multiLtRoomUserAgg?: {
    onlineNums?: number;
    onlineUserInfos?: { uid: Id; nickname: string; avatar: string }[];
  };
  roomPlaySongInfo?: MultiPlayInfo;
}

export interface MultiRoomData {
  success?: boolean;
  result?: boolean;
  failedCode?: number;
  failedMessage?: string;
  failedMsg?: string;
  status?: string;
  multiLtRoomSnapshot?: MultiSnapshot | null;
  multiRoomPermission?: { addSong?: boolean; switchSong?: boolean; specialOperate?: boolean };
  nextAddSongDuration?: number;
  roomInfo?: { roomId?: string; roomClosed?: boolean };
  heartBeatDuration?: number;
  roomPlaySongInfo?: MultiPlayInfo;
  roomSongInfo?: MultiPlayInfo;
}

export interface MultiQueuePage {
  songLists: { songInfo: { resourceId: Id; bizId: Id } }[];
  page: { cursor?: string; more: boolean };
}

interface MultiMembers {
  multiLtRoomUserDTOList: { userId: Id; nickname: string; avatarUrl: string; leave: boolean }[];
}

export interface MultiResponse<T = MultiRoomData> {
  code: number;
  message?: string;
  data?: T;
}

// Both transports expose the same upstream generic module. Only the writes
// that require a checkToken ask the selected client to supply it.
const multi = async <T = MultiRoomData>(
  path: string,
  data: Record<string, unknown>,
  checked = false,
): Promise<MultiResponse<T>> => {
  try {
    return await request<MultiResponse<T>>({
      method: "POST",
      url: "/api",
      params: { timestamp: Date.now() },
      data: {
        uri: "/api/listen/together/multi/" + path,
        crypto: "eapi",
        ...(checked && { anticheat: "android" }),
        data,
      },
      hiddenBar: true,
    });
  } catch (error) {
    // Both transports reject a Netease business code as an HTTP status.
    const reply = (error as { response?: { status: number; data?: MultiResponse<T> } })?.response;
    if (reply?.status === 488 && reply.data?.code === 488) return reply.data;
    throw error;
  }
};

export const multiListenTogether = {
  create: (songId: number, isPublic: boolean) =>
    multi(
      "room/create",
      {
        type: isPublic ? 2 : 1,
        songId: String(songId),
        groupIds: "[]",
        inviteUids: "[]",
      },
      true,
    ),
  join: (roomId: string, inviterUid: number) =>
    multi("match/ack", { roomId, inviterUid: String(inviterUid), agree: true }, true),
  invite: (roomId: string, userId: number) =>
    multi("invite", { roomId, groupIds: "[]", inviteUids: JSON.stringify([userId]) }),
  status: () => multi("match/status/get", {}),
  heartbeat: (roomId: string) => multi("match/heartbeat", { roomId }),
  exit: (roomId: string) => multi("match/exit", { roomId, exitType: "NORMAL_END" }),
  members: (roomId: string) => multi<MultiMembers>("match/room/user/list", { roomId }),
  queue: (roomId: string, cursor: string) =>
    multi<MultiQueuePage>("match/wait/song/list", {
      roomId,
      page: JSON.stringify({ size: 20, cursor }),
    }),
  add: (roomId: string, songId: number) =>
    multi("match/song/operate", { roomId, songId: String(songId), bizId: "0", operate: 1 }, true),
  skip: (roomId: string, songId: number, bizId: string) =>
    multi("match/song/operate", { roomId, songId: String(songId), bizId, operate: 4 }, true),
};
