import assert from "node:assert/strict";
import { test } from "node:test";
import { createPinia, defineStore } from "pinia";
import { nextTick, reactive } from "vue";
import { sourceGraph, sourceModule } from "./sourceModule";
import {
  createMultiShareLink,
  parseListenTogetherInvite,
} from "../src/utils/listenTogether/invite";
import {
  confirmedMultiEntry,
  multiOperationAccepted,
  multiPermissions,
  multiPosition,
  parseMultiTimeline,
  readMultiQueue,
} from "../src/utils/listenTogether/multi";

const info = (songId = 42, bizId = "501", version = 7, playedTime = 8250) => ({
  playSong: { songId, songBizId: bizId },
  version,
  playedTime,
  songDuration: 240000,
  waitSongCount: 2,
  nextSongs: [{ songId: 404 }],
});

const page = (rows: number[][], cursor = "") => ({
  code: 200,
  data: {
    songLists: rows.map(([resourceId, bizId]) => ({ songInfo: { resourceId, bizId } })),
    page: { cursor, more: !!cursor },
  },
});

const snapshot = (roomId = "multi", playback = info()) => ({
  roomId,
  multiRoomInfoDTO: { roomId, creatorId: 7, roomType: "MULTI_MATCH_SONG", roomClosed: false },
  multiLtRoomUserAgg: {
    onlineNums: 2,
    onlineUserInfos: [{ uid: 7, nickname: "Owner", avatar: "" }],
  },
  roomPlaySongInfo: playback,
});

test("an official multi invite keeps the sharer, including special room characters, without accepting FLT", () => {
  const link = createMultiShareLink("r+4/5=_x", 17);
  assert.deepEqual(parseListenTogetherInvite("邀请你一起听 " + link), {
    multi: true,
    roomId: "r+4/5=_x",
    inviterId: 17,
  });
  assert.equal(parseListenTogetherInvite(link.replace("isFLT=false", "isFLT=true")), null);
  assert.equal(parseListenTogetherInvite(link.replace("inviterUid=17", "inviterId=17")), null);
  assert.equal(parseListenTogetherInvite(link.replace("st.music.163.com", "example.com")), null);
});

test("multi writes use the generic API, exact business IDs, positive receipts and server permissions", async () => {
  const calls: any[] = [];
  const { multiListenTogether: api } = sourceModule("src/api/multiListenTogether.ts", {
    "@/utils/ncm/request": { __esModule: true, default: (args: unknown) => calls.push(args) },
  });
  await api.create(123, false);
  await api.create(123, true);
  await api.join("room", 18);
  await api.status();
  await api.heartbeat("room");
  await api.members("room");
  await api.queue("room", "20");
  await api.add("room", 9);
  await api.skip("room", 123, "920456789012345678");
  await api.exit("room");
  assert.ok(calls.every((c) => c.url === "/api" && c.method === "POST" && c.params.timestamp > 0));
  const rows = JSON.parse(JSON.stringify(calls.map((c) => [c.data.uri, c.data.data])));
  assert.deepEqual(
    rows.map(([uri]: string[]) => uri.slice("/api/listen/together/multi/".length)),
    [
      "room/create",
      "room/create",
      "match/ack",
      "match/status/get",
      "match/heartbeat",
      "match/room/user/list",
      "match/wait/song/list",
      "match/song/operate",
      "match/song/operate",
      "match/exit",
    ],
  );
  assert.deepEqual(rows[0][1], { type: 1, songId: "123", groupIds: "[]", inviteUids: "[]" });
  assert.equal(rows[1][1].type, 2);
  assert.deepEqual(rows[2][1], { roomId: "room", inviterUid: "18", agree: true });
  assert.deepEqual(rows[3][1], {});
  assert.deepEqual(rows[4][1], { roomId: "room" });
  assert.deepEqual(JSON.parse(rows[6][1].page), { size: 20, cursor: "20" });
  assert.deepEqual(rows[7][1], { roomId: "room", songId: "9", bizId: "0", operate: 1 });
  assert.deepEqual(rows[8][1], {
    roomId: "room",
    songId: "123",
    bizId: "920456789012345678",
    operate: 4,
  });
  assert.equal(rows[9][1].exitType, "NORMAL_END");
  assert.deepEqual(
    calls.map((c) => c.data.anticheat === "android"),
    [true, true, true, false, false, false, false, true, true, false],
  );
  assert.equal(multiOperationAccepted({ code: 200, data: { failedCode: 0 } }), true);
  assert.equal(
    multiOperationAccepted({ code: 200, data: { failedCode: 0, result: false } }),
    false,
  );
  assert.equal(multiOperationAccepted({ code: 200, data: { failedCode: 10000 } }), false);
  assert.equal(multiOperationAccepted({ code: 200 }), false);
  assert.deepEqual(multiPermissions({}), { canAdd: false, canSkip: false });
  assert.deepEqual(
    multiPermissions({
      multiRoomPermission: { addSong: true, switchSong: true, specialOperate: true },
    }),
    { canAdd: false, canSkip: false },
  );
  const data = { success: true, multiLtRoomSnapshot: snapshot() };
  assert.ok(confirmedMultiEntry({ code: 200, data }, "multi"));
  assert.equal(confirmedMultiEntry({ code: 200, data }, "other"), null);
  assert.equal(confirmedMultiEntry({ code: 200, data: { ...data, success: false } }), null);
});

test("a current recommendation anchors the complete paginated queue, preserving other plays of the same song", async () => {
  const clock = parseMultiTimeline(info(), 100)!;
  assert.equal(multiPosition(clock, 2100), 10250);
  assert.equal(multiPosition(clock, 300100), 240000);
  assert.equal(parseMultiTimeline({ ...info(), playSong: null }, 200), null);
  const pages = [
    page(
      [
        [99, 503],
        [42, 501],
      ],
      "20",
    ),
    page([
      [42, 501],
      [42, 502],
    ]),
  ];
  const cursors: string[] = [];
  const ids = await readMultiQueue(
    async (cursor) => {
      cursors.push(cursor);
      return pages.shift()!;
    },
    clock,
    () => true,
  );
  assert.deepEqual(cursors, ["", "20"]);
  assert.deepEqual(ids, [42, 42, 99]);
  assert.deepEqual(
    await readMultiQueue(
      async () => page([[42, 502]]),
      clock,
      () => true,
    ),
    [42, 42],
  );
  assert.equal(
    await readMultiQueue(
      async () => page([[42, 501]], "20"),
      clock,
      () => true,
    ),
    null,
  );
  assert.equal(
    await readMultiQueue(
      async () => ({ code: 503 }),
      clock,
      () => true,
    ),
    null,
  );
  assert.equal(
    await readMultiQueue(
      async () => page([[0, 505]]),
      clock,
      () => true,
    ),
    null,
  );
});

const harness = (native = false) => {
  const calls: any[] = [];
  const timers: Function[] = [];
  const nativeRooms: any[] = [];
  const seeks: number[] = [];
  const loads: number[] = [];
  const errors: string[] = [];
  const music = reactive({
    persistData: { playlists: [{ id: 1 }], playSongIndex: 0, personalFmMode: false },
    get getPlaylists(): { id: number }[] {
      return this.persistData.playlists;
    },
    get getPlaySongData(): { id: number } | undefined {
      return this.getPlaylists[this.persistData.playSongIndex];
    },
    get getPlayState(): boolean {
      return this.playState;
    },
    playState: true,
    isLoadingSong: false,
    currentTime: 0,
    getPlaySongPlaybackCurrentTime() {
      return this.currentTime;
    },
    commitPlaySongIndex(index: number) {
      this.persistData.playSongIndex = index;
      return true;
    },
    setPlayState(play: boolean) {
      this.playState = play;
    },
    adoptSharedPlaylist(songs: { id: number }[]) {
      this.persistData.playlists = songs;
      this.persistData.playSongIndex = 0;
      if (!songs.length) this.playState = false;
      return true;
    },
  });
  const data: any = {
    success: true,
    status: "RECONNECT_SUCCESS",
    multiLtRoomSnapshot: snapshot(),
    multiRoomPermission: { addSong: true, switchSong: true, specialOperate: false },
    nextAddSongDuration: 0,
  };
  const api: Record<string, Function> = {
    "room/create": () => ({ code: 200, data }),
    "match/ack": () => ({ code: 200, data }),
    "match/status/get": () => ({ code: 200, data }),
    "match/heartbeat": () => ({
      code: 200,
      data: { roomPlaySongInfo: data.multiLtRoomSnapshot.roomPlaySongInfo, heartBeatDuration: 5 },
    }),
    "match/wait/song/list": () =>
      page([
        [42, 501],
        [42, 502],
        [99, 503],
      ]),
    "match/room/user/list": () => ({
      code: 200,
      data: {
        multiLtRoomUserDTOList: [
          { userId: 7, nickname: "host", leave: false },
          { userId: 8, nickname: "guest", leave: false },
          { userId: 9, nickname: "left", leave: true },
        ],
      },
    }),
    "match/song/operate": () => ({ code: 200, data: { failedCode: 0, result: true } }),
    invite: () => ({ code: 200, data: { result: true } }),
    "match/exit": () => ({ code: 200, data: { success: true } }),
  };
  const request = async (request: any) => {
    const path = request.data.uri.slice("/api/listen/together/multi/".length);
    calls.push({ path, ...request.data.data });
    return api[path](request.data.data);
  };
  const delays: (number | undefined)[] = [];
  const register = (fn: Function, ms?: number) => (delays.push(ms), timers.push(fn));
  const load = sourceGraph(
    /^@\/(store\/listenTogether(?:Multi)?|utils\/listenTogether\/(?:multi|invite)|api\/(?:multiListenTogether|listenTogether))$/,
    {
      pinia: { defineStore },
      vue: { nextTick },
      "@/utils/ncm/request": { __esModule: true, default: request },
      "@/api/song": {
        getMusicDetail: async (ids: number[]) => ({ songs: ids.map((id) => ({ id })).reverse() }),
      },
      "@/store/musicData": { __esModule: true, default: () => music },
      "@/store/userData": {
        __esModule: true,
        default: () => ({ userLogin: true, userData: { userId: 8 } }),
      },
      "@/store/playbackEngine": {
        playbackEngine: { publishNativeManifest() {}, cancelNativeQueuePrefill() {} },
      },
      "@/utils/tauri/core/runtime": { isTauri: () => native },
      "@/utils/AudioContext/native/NativeListenTogetherSync": {
        setNativeListenTogetherRoom: (...args: unknown[]) => (nativeRooms.push(args), native),
        isNativeListenTogetherRoomActive: async () => native,
        refreshNativeMultiRoom: async () => {},
      },
      "@/utils/AudioContext/sound/SoundManager": {
        activeSound: {
          value: {
            seekTo: (s: number) => {
              seeks.push(s);
              music.currentTime = s;
            },
          },
        },
        SoundManager: { getSongId: () => music.getPlaySongData?.id },
      },
      "@/utils/ncm/transformSongData": { songEntry: (song: unknown) => song },
      "@/locale": { tGlobal: (key: string) => key },
    },
    {
      URL,
      URLSearchParams,
      localStorage: {},
      performance,
      window: {
        setInterval: register,
        setTimeout: register,
        $getPlaySongData: (song: { id: number }) => loads.push(song.id),
      },
      clearInterval() {},
      clearTimeout() {},
      $message: { error: (msg: string) => errors.push(msg), warning() {}, success() {}, info() {} },
    },
  );
  const room = load("@/store/listenTogether").default(createPinia());
  return { room, music, calls, data, api, nativeRooms, seeks, timers, delays, errors, loads };
};

const settle = async () => {
  await new Promise(setImmediate);
  await nextTick();
};

test("web follows a multi room and can pause locally, then rejoin its clock without a pair write", async () => {
  const { room, music, calls, seeks, data } = harness();
  assert.equal(await room.joinRoom(createMultiShareLink("multi", 7)), true);
  await settle();
  assert.equal(room.isMultiRoom, true);
  assert.equal(room.roomId, "multi");
  assert.equal(new URL(room.shareLink).searchParams.get("inviterUid"), "8");
  assert.equal(room.onlineCount, 2);
  assert.equal(room.hostInfo.nickname, "host");
  assert.deepEqual(
    Array.from(music.getPlaylists, (s) => s.id),
    [42, 42, 99],
  );
  assert.ok(Math.abs(seeks[0] - 8.25) < 0.5);
  assert.equal(await room.syncCurrentPlaylist(), false);
  await room.sendPlayCommand("PAUSE");
  music.playState = false;
  data.multiLtRoomSnapshot.roomPlaySongInfo = info(42, "501", 7, 45000);
  await room.pollRoomStatus();
  await settle();
  assert.equal(music.playState, false);
  assert.ok(music.currentTime < 10);
  music.playState = true;
  await room.sendPlayCommand("PLAY");
  await settle();
  assert.ok(Math.abs(music.currentTime - 45) < 0.5);
  assert.ok(calls.every((c) => !!c.path));
  await room.leaveRoom();
  assert.equal(calls.at(-1)?.exitType, "NORMAL_END");
  assert.equal(room.isInRoom, false);
});

test("native multi sessions hand off playback, enforce permissions and skip only the current recommendation", async () => {
  const { room, calls, nativeRooms, api, data } = harness(true);
  assert.equal(await room.createMultiRoom(false), true);
  await settle();
  assert.equal(room.isMultiRoom, true);
  assert.equal(calls[0].type, 1);
  assert.equal(nativeRooms[0][0], "multi");
  assert.equal(nativeRooms[0][3], true);
  assert.ok(!calls.some((c) => /heartbeat|wait\/song/.test(c.path)));
  assert.equal(await room.requestMultiSong(100), true);
  assert.equal(await room.skipMultiSong(), true);
  const ops = calls.filter((c) => c.operate);
  assert.deepEqual(
    ops.map((c) => [c.operate, c.songId, c.bizId]),
    [
      [1, "100", "0"],
      [4, "42", "501"],
    ],
  );
  data.multiRoomPermission.switchSong = false;
  room.adoptMultiStatus({
    roomId: "multi",
    canAdd: false,
    canSkip: false,
    songId: 42,
    bizId: "501",
  });
  assert.equal(await room.requestMultiSong(101), false);
  assert.equal(await room.skipMultiSong(), false);
  assert.equal(calls.filter((c) => c.operate).length, 2);
  api["match/exit"] = () => ({ code: 200, data: { success: false } });
  await room.leaveRoom();
  assert.equal(room.isInRoom, true);
});

test("an accepted skip is sent once and read again soon while the room still names the old pick", async () => {
  const { room, calls, data, delays } = harness();
  await room.createMultiRoom();
  await settle();
  const skips = () => calls.filter((c) => c.operate === 4).length;
  assert.equal(await room.skipMultiSong(), true);
  assert.equal(room.multi.busy, false);
  assert.equal(room.canSkipMulti, false);
  assert.equal(await room.skipMultiSong(), false);
  assert.equal(skips(), 1);
  assert.equal(delays.at(-1), 800);
  data.multiLtRoomSnapshot.roomPlaySongInfo = info(42, "502", 8, 0);
  await room.pollRoomStatus();
  await settle();
  assert.equal(room.canSkipMulti, true);
  assert.equal(await room.skipMultiSong(), true);
  assert.equal(skips(), 2);
});

test("HTTP 488 ends only the expired multi session, but an outage never clears the queue", async () => {
  const { room, music, api } = harness();
  await room.createMultiRoom();
  await settle();
  api["match/status/get"] = () => Promise.reject(new Error("offline"));
  await room.pollRoomStatus();
  assert.equal(room.isInRoom, true);
  assert.equal(room.syncStatus, "error");
  assert.equal(music.getPlaySongData?.id, 42);
  api["match/status/get"] = () =>
    Promise.reject({ response: { status: 488, data: { code: 488 } } });
  await room.pollRoomStatus();
  assert.equal(room.isInRoom, false);
});

test("a clear stops playback, retires slow pages and keeps a version fence until the next pick", async () => {
  const { room, music, api, data } = harness();
  let resolve!: (answer: unknown) => void;
  api["match/wait/song/list"] = () =>
    new Promise((accept) => {
      resolve = accept;
    });
  await room.createMultiRoom();
  await settle();
  assert.equal(music.getPlaySongData?.id, 42);
  data.multiLtRoomSnapshot.roomPlaySongInfo = { playSong: null, version: 8, waitSongCount: "0" };
  await room.pollRoomStatus();
  await settle();
  assert.equal(music.getPlaylists.length, 0);
  assert.equal(music.playState, false);
  resolve(
    page([
      [42, 501],
      [99, 503],
    ]),
  );
  data.multiLtRoomSnapshot.roomPlaySongInfo = info();
  await room.pollRoomStatus();
  await settle();
  assert.equal(music.getPlaylists.length, 0);
  api["match/wait/song/list"] = () => page([]);
  data.multiLtRoomSnapshot.roomPlaySongInfo = info(43, "900", 9);
  await room.pollRoomStatus();
  await settle();
  assert.deepEqual(
    Array.from(music.getPlaylists, (s) => s.id),
    [43],
  );
  assert.equal(music.playState, true);
});

test("a local pause survives a new pick, and no paused poll moves the new decoder", async () => {
  const { room, music, api, data, seeks, calls } = harness();
  await room.createMultiRoom();
  await settle();
  music.playState = false;
  await room.sendPlayCommand("PAUSE");
  api["match/wait/song/list"] = () =>
    page([
      [44, 504],
      [42, 505],
    ]);
  data.multiLtRoomSnapshot.roomPlaySongInfo = info(44, "504", 8, 1100);
  await room.pollRoomStatus();
  await settle();
  assert.equal(music.getPlaySongData?.id, 44);
  assert.equal(music.playState, false);
  const count = seeks.length;
  data.multiLtRoomSnapshot.roomPlaySongInfo = info(44, "504", 8, 30000);
  await room.pollRoomStatus();
  await settle();
  assert.equal(seeks.length, count);
  music.playState = true;
  await room.sendPlayCommand("PLAY");
  await settle();
  assert.ok(Math.abs(seeks.at(-1)! - 30) < 0.5);
  assert.ok(!calls.some((c) => c.operate));
});

test("permissions survive partial status, pending requests and cooldowns cannot duplicate an add", async () => {
  const { room, api, calls, data } = harness();
  await room.createMultiRoom();
  await settle();
  delete data.multiRoomPermission;
  data.nextAddSongDuration = 30;
  await room.pollRoomStatus();
  assert.equal(room.multi.status.canAdd, true);
  assert.equal(await room.requestMultiSong(100), false);
  data.nextAddSongDuration = 0;
  await room.pollRoomStatus();
  let resolve!: (answer: unknown) => void;
  api["match/song/operate"] = () =>
    new Promise((accept) => {
      resolve = accept;
    });
  const pending = room.requestMultiSong(100);
  assert.equal(await room.requestMultiSong(100), false);
  await room.leaveRoom();
  resolve({ code: 200, data: { failedCode: 0 } });
  assert.equal(await pending, false);
  assert.equal(room.multi, null);
  assert.equal(calls.at(-1).path, "match/exit");
});

test("native resume confirms the account once, then only refreshes members in the renderer", async () => {
  const { room, calls, nativeRooms } = harness(true);
  room.enabled = true;
  room.roomInfo = { roomId: "multi", creatorId: 7, roomUsers: [], multi: true };
  room.lastAliveAt = 1;
  assert.equal(await room.resumePersistedRoom(), true);
  await room.pollRoomStatus();
  assert.equal(calls.filter((c) => c.path === "match/status/get").length, 1);
  assert.equal(calls.filter((c) => c.path === "match/room/user/list").length, 2);
  assert.equal(nativeRooms[0][3], true);
  room.adoptMultiStatus({ roomId: "other", closed: true });
  assert.equal(room.isInRoom, true);
  room.adoptMultiStatus({ roomId: "multi", closed: true });
  assert.equal(room.isInRoom, false);
});

test("resuming a WebView never overwrites a newer native recommendation or permission", async () => {
  const { room, api } = harness(true);
  room.enabled = true;
  room.roomInfo = { roomId: "multi", creatorId: 7, roomUsers: [], multi: true };
  let resolve!: (value: unknown) => void;
  api["match/status/get"] = () =>
    new Promise((accept) => {
      resolve = accept;
    });
  const resume = room.resumePersistedRoom();
  await settle();
  const native = {
    roomId: "multi",
    songId: 90,
    bizId: "678",
    canAdd: false,
    canSkip: false,
    addAfter: 300,
    error: false,
  };
  room.adoptMultiStatus({ ...native });
  resolve({
    code: 200,
    data: {
      status: "RECONNECT_SUCCESS",
      multiLtRoomSnapshot: snapshot(),
      multiRoomPermission: { addSong: true, switchSong: true },
      nextAddSongDuration: 0,
    },
  });
  assert.equal(await resume, true);
  assert.deepEqual({ ...room.multi.status }, native);
});

test("missing status id and another room's closed heartbeat do not retire this room", async () => {
  const { room, api, timers } = harness();
  await room.createMultiRoom();
  await settle();
  api["match/status/get"] = () => ({
    code: 200,
    data: { status: "RECONNECT_SUCCESS", multiLtRoomSnapshot: {} },
  });
  await room.pollRoomStatus();
  assert.equal(room.isInRoom, true);
  assert.equal(room.syncStatus, "error");
  api["match/heartbeat"] = () => ({
    code: 200,
    data: { roomInfo: { roomId: "another", roomClosed: true } },
  });
  timers.at(-1)!();
  await settle();
  assert.equal(room.isInRoom, true);
  assert.equal(room.syncStatus, "error");
});

test("the same song after natural end reloads once for the new recommendation without skipping", async () => {
  const { room, data, calls, loads, api } = harness();
  await room.createMultiRoom();
  await settle();
  room.finishMultiTrack();
  await settle();
  assert.deepEqual(loads, []);
  data.multiLtRoomSnapshot.roomPlaySongInfo = info(42, "502", 8, 120);
  api["match/wait/song/list"] = () =>
    page([
      [42, 502],
      [99, 503],
    ]);
  await room.pollRoomStatus();
  await settle();
  await room.pollRoomStatus();
  await settle();
  assert.deepEqual(loads, [42]);
  assert.ok(!calls.some((c) => c.operate));
  assert.equal(room.pendingWebPlayback?.songId, 42);
});

test("an invitation targets one selected user and requires a positive receipt", async () => {
  const { room, calls, api } = harness(true);
  await room.createMultiRoom();
  await settle();
  assert.equal(await room.inviteMultiUser(8), false);
  assert.equal(await room.inviteMultiUser(7), false);
  assert.equal(await room.inviteMultiUser(19), true);
  assert.deepEqual(
    calls.filter((r) => r.path === "invite"),
    [{ path: "invite", roomId: "multi", groupIds: "[]", inviteUids: "[19]" }],
  );
  api.invite = () => ({ code: 200, data: { result: false } });
  assert.equal(await room.inviteMultiUser(20), false);
  await room.leaveRoom();
  assert.equal(await room.inviteMultiUser(21), false);
});
