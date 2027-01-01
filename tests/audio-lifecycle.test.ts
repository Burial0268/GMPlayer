import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";
import { effectScope, isReactive, nextTick, reactive, ref, toRaw, watch } from "vue";
import { createPinia, defineStore } from "pinia";
import { identityForSong } from "@gmplayer/audio-protocol/identity";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { sourceGraph, sourceModule } from "./sourceModule";

const require = createRequire(resolve("package.json"));

const listenTogetherHarness = (
  options: {
    playlists?: Array<{ id: number }>;
    getPlaylist?: () => Promise<any>;
    getMusicDetail?: (ids: number[]) => Promise<any>;
    getRoomStatus?: () => Promise<any>;
    syncPlaylist?: (params: any) => Promise<any>;
    sendPlayCommand?: (params: any) => Promise<any>;
    createRoom?: () => Promise<any>;
    joinRoom?: () => Promise<any>;
    endRoom?: () => Promise<any>;
    checkRoom?: () => Promise<any>;
    heartbeat?: (params: any) => Promise<any>;
    userId?: number;
    nativeActive?: boolean;
    isTauri?: boolean;
  } = {},
) => {
  const playlistAdoptionGuards: boolean[] = [];
  const seeks: number[] = [];
  const commands: any[] = [];
  const music: any = {
    persistData: { playlists: options.playlists ?? [{ id: 1 }], playSongIndex: 0 },
    get getPlaylists() {
      return this.persistData.playlists;
    },
    get getPlaySongData() {
      return this.persistData.playlists[this.persistData.playSongIndex];
    },
    get getPlayState() {
      return this.playState;
    },
    playState: true,
    isLoadingSong: false,
    loadingStage: "idle",
    loadRetries: [] as number[],
    getPlaySongMode: "normal",
    getPlaySongPlaybackCurrentTime: () => 0,
    commitPlaySongIndex(index: number) {
      if (index < 0 || index >= this.persistData.playlists.length) return false;
      this.persistData.playSongIndex = index;
      return true;
    },
    selectPlaySongByIndex(index: number) {
      this.loadRetries.push(index);
      this.isLoadingSong = true;
      this.loadingStage = "resolving";
    },
    setPlayState(value: boolean) {
      this.playState = value;
    },
    adoptSharedPlaylist(songs: Array<{ id: number }>) {
      playlistAdoptionGuards.push(room.isProcessingRemoteCommand);
      const activeId = this.getPlaySongData?.id;
      this.persistData.playlists = songs;
      this.persistData.playSongIndex = Math.max(
        0,
        songs.findIndex((song) => song.id === activeId),
      );
      if (!songs.length) this.playState = false;
      return true;
    },
  };
  const nativeRooms: any[] = [];
  const activeSound: any = { value: { seekTo: (position: number) => seeks.push(position) } };
  const invite = sourceModule("src/utils/listenTogether/invite.ts", {}, { URL, URLSearchParams });
  const useRoom = sourceModule(
    "src/store/listenTogether.ts",
    {
      pinia: { defineStore },
      vue: { nextTick },
      "@/api/listenTogether": {
        listenTogether: {
          createRoom:
            options.createRoom ??
            (async () => ({
              code: 200,
              data: { roomInfo: { roomId: "created", creatorId: 7, roomUsers: [] } },
            })),
          joinRoom: options.joinRoom,
          endRoom: options.endRoom,
          checkRoom: options.checkRoom ?? (async () => ({ code: 200 })),
          heartbeat: options.heartbeat ?? (async () => ({ code: 200 })),
          getPlaylist:
            options.getPlaylist ??
            (async () => ({ code: 200, data: { playlist: { displayList: { result: [] } } } })),
          getRoomStatus:
            options.getRoomStatus ?? (async () => ({ code: 200, data: { inRoom: true } })),
          syncPlaylist: options.syncPlaylist ?? (async () => ({ code: 200 })),
          sendPlayCommand:
            options.sendPlayCommand ??
            (async (params: any) => (commands.push(params), { code: 200 })),
        },
      },
      "@/api/song": {
        getMusicDetail: options.getMusicDetail ?? (async () => ({ songs: [] })),
      },
      "./musicData": { __esModule: true, default: () => music },
      "./userData": {
        __esModule: true,
        default: () => ({ userLogin: true, userData: { userId: options.userId ?? 7 } }),
      },
      "./playbackEngine": { playbackEngine: { publishNativeManifest() {} } },
      "@/utils/tauri/core/runtime": { isTauri: () => options.isTauri ?? false },
      "@/utils/AudioContext/native/NativeListenTogetherSync": {
        reportNativeRoomChange: async () => {},
        isNativeListenTogetherRoomActive: async () => !!options.nativeActive,
        setNativeListenTogetherRoom: (id: string, seq: number[]) => {
          if (options.isTauri) nativeRooms.push([id, Array.from(seq ?? [])]);
          return !!options.isTauri;
        },
      },
      "@/utils/AudioContext/sound/SoundManager": {
        activeSound,
        SoundManager: { getSongId: () => music.getPlaySongData?.id },
      },
      "@/utils/ncm/transformSongData": { songEntry: (song: unknown) => song },
      "@/utils/listenTogether/invite": invite,
      "@/locale": { tGlobal: (key: string) => key },
    },
    {
      localStorage: {},
      window: { setInterval: () => 1, clearInterval() {} },
      clearInterval() {},
      setTimeout: (run: () => void) => (run(), 1),
      $message: { warning() {}, error() {}, success() {} },
    },
  ).default;
  const room = useRoom(createPinia());
  room.$patch({
    enabled: true,
    roomInfo: { roomId: "room", creatorId: 7, roomUsers: [] },
    role: "guest",
  });
  room.playlistAdoptionGuards = playlistAdoptionGuards;
  return { room, music, seeks, commands, activeSound, nativeRooms };
};

test("a guest heartbeats the adopted track, never the song playing before joining", async () => {
  const beats: number[] = [];
  const { room, music } = listenTogetherHarness({
    heartbeat: async ({ songId }) => (beats.push(songId), { code: 200 }),
    joinRoom: async () => ({ code: 200, data: { roomId: "joined" } }),
    getPlaylist: async () => ({
      code: 200,
      data: {
        playlist: { displayList: { result: [2, 1] } },
        playCommand: { targetSongId: 2, commandType: "PAUSE", progress: 3000 },
      },
    }),
    getMusicDetail: async (ids) => ({ songs: ids.map((id) => ({ id })) }),
  });
  assert.equal(await room.joinRoom("joined"), true);
  await room.fetchRoomPlaylist();
  assert.equal(music.getPlaySongData.id, 2);
  assert.deepEqual(beats, [2]);
});

test("a native GOTO leaves the heartbeat to the actual track change", async () => {
  const beats: number[] = [];
  const { room } = listenTogetherHarness({
    isTauri: true,
    heartbeat: async ({ songId }) => (beats.push(songId), { code: 200 }),
  });
  await room.sendPlayCommand("GOTO");
  assert.deepEqual(beats, []);
});

test("an unavailable status during page recreation never disarms a live native room", async () => {
  for (const reject of [true, false]) {
    const { room, nativeRooms } = listenTogetherHarness({
      isTauri: true,
      nativeActive: true,
      getRoomStatus: async () => {
        if (reject) throw new Error("offline");
        return { code: 503 };
      },
    });
    await room.resumePersistedRoom();
    assert.equal(room.roomId, "room");
    assert.ok(room.pollTimer);
    assert.equal(room.syncStatus, "error");
    assert.deepEqual(nativeRooms, []);
  }
});

test("a status fallback is applied just once while unchanged", async () => {
  const { room, seeks } = listenTogetherHarness({
    getRoomStatus: async () => ({
      code: 200,
      data: { inRoom: true, currentSongId: 1, currentProgress: 9000 },
    }),
  });
  for (let i = 0; i < 2; ++i) {
    await room.pollRoomStatus();
    await nextTick();
  }
  assert.deepEqual(seeks, [9]);
});

test("two room clients follow a switch, pause, short seek, clear and refill without echo", async () => {
  let ids = [1, 2];
  let latest: any;
  let reports = 0;
  let queueReports = 0;
  const client = (userId: number) =>
    listenTogetherHarness({
      userId,
      getPlaylist: async () => ({
        code: 200,
        data: {
          playlist: { displayList: { result: ids } },
          playCommand: latest,
        },
      }),
      getMusicDetail: async (ids) => ({ songs: ids.map((id) => ({ id })).reverse() }),
      syncPlaylist: async ({ displayList }) => {
        ids = displayList ? displayList.split(",").map(Number) : [];
        ++queueReports;
        return { code: 200 };
      },
      sendPlayCommand: async (params) => {
        latest = { ...params, userId, serverSeq: ++reports };
        return { code: 200 };
      },
    });
  const a = client(7);
  const b = client(8);
  await Promise.all([a.room.fetchRoomPlaylist(), b.room.fetchRoomPlaylist()]);
  a.music.commitPlaySongIndex(1);
  await a.room.sendPlayCommand("GOTO");
  await b.room.fetchRoomPlaylist();
  assert.equal(b.music.getPlaySongData.id, 2);
  a.music.setPlayState(false);
  await a.room.sendPlayCommand("PAUSE");
  await b.room.fetchRoomPlaylist();
  assert.equal(b.music.playState, false);
  await a.room.sendPlayCommand("seek", 1200);
  await a.room.fetchRoomPlaylist();
  await b.room.fetchRoomPlaylist();
  await b.room.fetchRoomPlaylist();
  assert.deepEqual(a.seeks, []);
  assert.deepEqual(b.seeks, [1.2]);
  b.music.adoptSharedPlaylist([]);
  await b.room.syncCurrentPlaylist();
  await a.room.fetchRoomPlaylist();
  assert.equal(a.music.getPlaylists.length, 0);
  assert.equal(a.music.playState, false);
  await a.room.syncCurrentPlaylist();
  a.music.adoptSharedPlaylist([{ id: 3 }]);
  a.music.setPlayState(true);
  await a.room.sendPlayCommand("GOTO");
  await b.room.fetchRoomPlaylist();
  assert.equal(b.music.getPlaylists.length, 0);
  await a.room.syncCurrentPlaylist();
  await b.room.fetchRoomPlaylist();
  assert.equal(b.music.getPlaySongData.id, 3);
  assert.equal(b.music.playState, true);
  assert.equal(reports, 4);
  assert.equal(queueReports, 2);
});

test("web consumes playCommand on an unchanged playlist, once per remote command", async () => {
  let seq = 9;
  const { room, music, seeks } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: {
        playlist: { displayList: { result: [1, 2] } },
        playCommand: {
          userId: "9",
          serverSeq: String(seq),
          clientSeq: 4,
          commandType: "GOTO",
          playStatus: "PAUSED",
          targetSongId: "2",
          progress: "12500",
        },
      },
    }),
    getMusicDetail: async () => ({ songs: [{ id: 2 }, { id: 1 }] }),
  });
  await room.fetchRoomPlaylist();
  assert.equal(music.getPlaySongData.id, 2);
  assert.equal(music.playState, false);
  assert.deepEqual(seeks, [12.5]);
  await room.fetchRoomPlaylist();
  assert.deepEqual(seeks, [12.5], "the returned command is a point in time, not a live clock");
  seq = 10;
  await room.fetchRoomPlaylist();
  assert.deepEqual(seeks, [12.5, 12.5]);
  seq = 9;
  await room.fetchRoomPlaylist();
  assert.equal(seeks.length, 2, "older commands cannot supersede a newer one");
});

test("web does not drop a clear beside an old command or a new GOTO that beats the refill", async () => {
  let list = [1];
  let seq = 7;
  let target = 1;
  const { room, music, seeks } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: {
        playlist: { displayList: { result: list } },
        playCommand: { serverSeq: seq, targetSongId: target, commandType: "GOTO", progress: 9100 },
      },
    }),
    getMusicDetail: async (ids) => ({ songs: ids.map((id) => ({ id })) }),
  });
  await room.fetchRoomPlaylist();
  list = [];
  seq = 6;
  await room.fetchRoomPlaylist();
  assert.equal(music.getPlaylists.length, 0);
  assert.equal(music.playState, false);
  seq = 8;
  target = 2;
  await room.fetchRoomPlaylist();
  assert.equal(music.getPlaylists.length, 0);
  assert.equal(music.playState, false);
  list = [3, 2];
  await room.fetchRoomPlaylist();
  assert.equal(music.getPlaySongData.id, 2);
  assert.equal(music.playState, true);
  assert.deepEqual(seeks, [9.1, 9.1]);
});

test("a web command without a list can pause the current song and never erases a row", async () => {
  const { room, music, seeks } = listenTogetherHarness({
    playlists: [{ id: 1 }, { id: 2 }],
    getPlaylist: async () => ({
      code: 200,
      data: {
        playCommand: {
          commandType: "PAUSE",
          targetSongId: 1,
          progress: 12500,
          serverSeq: 1,
        },
      },
    }),
  });
  await room.fetchRoomPlaylist();
  assert.equal(music.getPlaylists.length, 2);
  assert.equal(music.playState, false);
  assert.deepEqual(seeks, [12.5]);
});

test("web keeps a paused jump until the matching sound can open at its requested position", async () => {
  const { room, music, activeSound, seeks } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: {
        playlist: { displayList: { result: [2, 1] } },
        playCommand: { targetSongId: 2, commandType: "GOTO", playStatus: "PAUSE", progress: 12750 },
      },
    }),
    getMusicDetail: async (ids) => ({ songs: ids.map((id) => ({ id })) }),
  });
  const oldSound = activeSound.value;
  activeSound.value = null;
  await room.fetchRoomPlaylist();
  assert.equal(music.getPlaySongData.id, 2);
  assert.equal(room.lastCommandKey, null, "a missing sound did not consume the command");
  assert.equal(room.pendingWebPlayback?.songId, 2);
  assert.equal(room.pendingWebPlayback?.autoPlay, false);
  assert.equal(room.pendingWebPlayback?.position, 12.75);
  activeSound.value = oldSound;
  await room.fetchRoomPlaylist();
  assert.equal(music.playState, false);
  assert.deepEqual(seeks, [12.75]);
  assert.equal(room.pendingWebPlayback, null);
});

test("a paused web GOTO opens its sound paused at the room position, even with resume off", async () => {
  const { room, music, activeSound } = listenTogetherHarness();
  room.pendingWebPlayback = {
    songId: 1,
    autoPlay: false,
    position: 12.75,
    data: { currentSongId: 1, currentProgress: 12750, playStatus: "PAUSE" },
  };
  const opened: any[] = [];
  const listeners: any = {};
  const { useSongLoading } = sourceModule("src/components/Player/playback/useSongLoading.ts", {
    "throttle-debounce": {
      debounce: (_delay: number, fn: Function) => Object.assign(fn, { cancel() {} }),
    },
    vue: { watch() {}, onMounted() {}, onUnmounted() {} },
    "vue-i18n": { useI18n: () => ({ t: (key: string) => key }) },
    "@/store": {
      musicStore: () => music,
      listenTogetherStore: () => room,
      settingStore: () => ({}),
    },
    "@/utils/tauri": { isTauri: () => false },
    "@/utils/AudioContext": {
      activeSound,
      createSound: (_url: string, play: boolean, context: any) => {
        opened.push([play, context.songId, context.initialPosition]);
        return {
          once: (event: string, fn: Function) => {
            listeners[event] = fn;
          },
        };
      },
      isNativeAdvanceHoldActiveFor: () => false,
      getAutoMixEngine: () => ({ isHandoffActive: () => false }),
    },
    "@/utils/AudioContext/native/manifestEntries": { toTrackDisplay: () => ({}) },
    "@/utils/AudioContext/resolveSongUrl": {
      resolveSongUrl: async () => ({ source: "mock", url: "mock" }),
    },
    "@/utils/AudioContext/sound/backend/signals": { announceNativeTrack() {} },
    "./useSongLyrics": { loadLyrics() {} },
  });
  await useSongLoading(ref(false)).loadNow(music.getPlaySongData);
  assert.deepEqual(opened, [[false, 1, 12.75]]);
  assert.equal(music.playState, false);
  music.isLoadingSong = false;
  await listeners.load();
  assert.equal(room.pendingWebPlayback, null);
  const { SoundLoad } = sourceModule("src/utils/AudioContext/player/load.ts", {
    "@/store/musicData": { __esModule: true, default: () => music },
    "@/store/settingData": {
      __esModule: true,
      default: () => ({ memoryLastPlaybackPosition: false }),
    },
    "./position": sourceModule("src/utils/AudioContext/player/position.ts", {}),
  });
  music.getPlaySongTime = { duration: 0 };
  const sound = { duration: () => 120, position: 12.75 };
  const load = new SoundLoad(sound, 1, 1, 12.75);
  assert.equal(load.savedPosition, 12.75);
  assert.equal(load.remembers, true);
  assert.equal(new SoundLoad(sound, 1, 2).savedPosition, 0);
});

test("a guest keeps the room owner and invite link across nested acceptance and member updates", async () => {
  const { room } = listenTogetherHarness({
    isTauri: true,
    joinRoom: async () => ({
      code: 200,
      data: {
        roomInfo: {
          roomId: "joined",
          creatorId: "9",
          roomUsers: [{ userId: "9", nickname: "host" }],
        },
      },
    }),
    getRoomStatus: async () => ({
      code: 200,
      data: {
        inRoom: true,
        roomInfo: {
          roomId: "joined",
          creatorId: 9,
          roomUsers: [{ userId: 9, nickname: "new" }, { userId: 7 }],
        },
      },
    }),
  });
  assert.equal(
    await room.joinRoom(
      "https://st.music.163.com/listen-together/share/?roomId=joined&inviterId=8",
    ),
    true,
  );
  assert.equal(new URL(room.shareLink).searchParams.get("inviterId"), "9");
  assert.equal(room.hostInfo.nickname, "host");
  await room.pollRoomStatus();
  assert.equal(room.hostInfo.nickname, "new");
  assert.equal(room.onlineCount, 2);
  assert.deepEqual(
    Array.from(room.users, (user: any) => user.userId),
    [7],
  );
});

test("an accepted guest remains synchronized when the follow-up room check fails", async () => {
  const { room, nativeRooms } = listenTogetherHarness({
    isTauri: true,
    joinRoom: async () => ({ code: 200, data: {} }),
    checkRoom: async () => {
      throw new Error("offline");
    },
  });
  assert.equal(
    await room.joinRoom(
      "https://st.music.163.com/listen-together/share/?roomId=joined&inviterId=8",
    ),
    true,
  );
  assert.equal(new URL(room.shareLink).searchParams.get("inviterId"), "8");
  assert.deepEqual(nativeRooms, [["joined", []]]);
  assert.ok(room.pollTimer);
});

test("a 200 response with a negative action receipt never confirms a playlist or playback write", async () => {
  for (const data of [{ result: false }, { success: false }]) {
    const reject = async () => ({ code: 200, data });
    const { room } = listenTogetherHarness({ syncPlaylist: reject, sendPlayCommand: reject });
    assert.equal(await room.syncCurrentPlaylist(), false);
    assert.equal(room.lastPlaylistSignature, null);
    assert.equal(await room.sendPlayCommand("PLAY"), false);
    assert.equal(room.lastSyncedSongId, null);
  }
});

test("a failed host upload keeps the local song until membership polling can start native sync", async () => {
  let writes = 0;
  const { room, music, nativeRooms, commands } = listenTogetherHarness({
    isTauri: true,
    syncPlaylist: async () => ({ code: ++writes <= 3 ? 500 : 200 }),
  });
  music.playState = false;
  assert.equal(await room.createRoom(), true);
  assert.equal(room.syncStatus, "error");
  assert.equal(music.getPlaySongData.id, 1);
  assert.deepEqual(nativeRooms, [], "the initial server list is still empty");
  assert.equal(commands.length, 0);
  await room.pollRoomStatus();
  assert.equal(writes, 4);
  assert.equal(room.lastPlaylistSignature, "1");
  assert.deepEqual(
    commands.map((c) => c.commandType),
    ["PAUSE"],
  );
  assert.deepEqual(nativeRooms, [["created", [commands[0].clientSeq]]]);
  assert.equal(room.syncStatus, "idle");
});

test("the host retries a rejected first command with current state and no duplicate playlist", async () => {
  for (const isTauri of [false, true]) {
    let uploads = 0;
    const sent: any[] = [];
    const { room, music, nativeRooms } = listenTogetherHarness({
      isTauri,
      syncPlaylist: async () => (++uploads, { code: 200 }),
      sendPlayCommand: async (params) => {
        sent.push(params);
        return { code: 200, data: { success: sent.length > 1 } };
      },
    });
    assert.equal(await room.createRoom(), true);
    assert.equal(room.syncStatus, "error");
    assert.equal(room.initializingHost, true);
    assert.deepEqual(nativeRooms, []);
    assert.equal(await room.fetchRoomPlaylist(), false);
    music.playState = false;
    music.getPlaySongPlaybackCurrentTime = () => 12.5;
    await room.pollRoomStatus();
    assert.equal(room.initializingHost, false);
    assert.equal(room.syncStatus, "idle");
    assert.equal(uploads, 1);
    assert.deepEqual(
      sent.map((c) => [c.commandType, c.progress]),
      [
        ["PLAY", 0],
        ["PAUSE", 12500],
      ],
    );
    if (isTauri) assert.deepEqual(nativeRooms, [["created", [2, 3]]]);
    else assert.ok(room.heartbeatTimer);
  }
});

test("a delayed create, join or leave receipt cannot replace a newer room", async () => {
  for (const action of ["createRoom", "joinRoom", "leaveRoom"]) {
    const pending = deferred();
    const { room, nativeRooms } = listenTogetherHarness({
      isTauri: true,
      [action]: async () => {
        await pending.promise;
        return { code: 200, data: { success: true, roomInfo: { roomId: "late" } } };
      },
    });
    const before = room[action]("late");
    room.resetRoomSync();
    room.updateRoomInfo("new");
    pending.resolve();
    await before;
    assert.equal(room.roomId, "new", action);
    assert.deepEqual(nativeRooms, []);
  }
});

test("membership accepts a numeric room ID without dropping the current room", async () => {
  const { room } = listenTogetherHarness({
    getRoomStatus: async () => ({ code: 200, data: { inRoom: true, roomInfo: { roomId: 42 } } }),
  });
  room.roomInfo.roomId = "42";
  await room.pollRoomStatus();
  assert.equal(room.roomId, "42");
});

test("the first room write uses a positive sequence for the host and the guest", async () => {
  let version = 0;
  const { room, commands } = listenTogetherHarness({
    syncPlaylist: async (params) => ((version = params.version), { code: 200 }),
  });
  await room.createRoom();
  assert.equal(version, 1);
  assert.equal(commands[0].clientSeq, 2);
  const guest = listenTogetherHarness();
  await guest.room.sendPlayCommand("PLAY");
  assert.equal(guest.commands[0].clientSeq, 1);
});

test("an unavailable extra row keeps the queue intact without blocking commands for a loaded song", async () => {
  const { room, music, seeks } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: {
        playlist: { displayList: { result: [1, 2] } },
        playCommand: { serverSeq: 12, commandType: "PAUSE", targetSongId: 1, progress: 8900 },
      },
    }),
    getMusicDetail: async () => ({ songs: [{ id: 1 }] }),
  });
  assert.equal(await room.fetchRoomPlaylist(), false);
  assert.equal(music.getPlaylists.length, 1);
  assert.equal(music.playState, false);
  assert.deepEqual(seeks, [8.9]);
  await room.fetchRoomPlaylist();
  assert.deepEqual(seeks, [8.9]);
});

test("a late status fallback does not overwrite a newer playback command", async () => {
  let finish!: (value: unknown) => void;
  const { room, music, seeks } = listenTogetherHarness({
    getRoomStatus: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
    getPlaylist: async () => ({
      code: 200,
      data: { playCommand: { targetSongId: 1, commandType: "PAUSE", progress: 12000 } },
    }),
  });
  const status = room.pollRoomStatus();
  await room.fetchRoomPlaylist();
  finish({
    code: 200,
    data: { inRoom: true, currentSongId: 1, playStatus: "PLAY", currentProgress: 25000 },
  });
  await status;
  assert.equal(music.playState, false);
  assert.deepEqual(seeks, [12]);
});

test("membership polling retries a rejected native queue write without pulling it through JS", async () => {
  let writes = 0;
  const { room, music } = listenTogetherHarness({
    isTauri: true,
    syncPlaylist: async () => ({ code: ++writes <= 3 ? 500 : 200 }),
  });
  room.lastPlaylistSignature = "1";
  music.persistData.playlists = [];
  assert.equal(await room.syncCurrentPlaylist(), false);
  assert.equal(room.syncStatus, "error");
  await room.pollRoomStatus();
  assert.equal(writes, 4);
  assert.equal(room.lastPlaylistSignature, "");
  assert.equal(room.syncStatus, "idle");
});

test("a clear consumes its old command and a fresh remote GOTO can refill a web room", async () => {
  let ids: number[] = [];
  let target = 1;
  const { room, music, seeks } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: {
        playlist: {
          playMode: "RANDOM",
          displayList: { result: ids },
          randomList: { result: [3, 2] },
        },
        playCommand: {
          serverSeq: target,
          targetSongId: target,
          commandType: "PLAY",
          progress: 13000,
        },
      },
    }),
    getMusicDetail: async (requested) => ({ songs: requested.map((id) => ({ id })) }),
  });
  await room.fetchRoomPlaylist();
  assert.equal(music.getPlaylists.length, 0);
  ids = [2, 3];
  await room.fetchRoomPlaylist();
  assert.equal(room.lastPlaylistSignature, "3,2");
  assert.equal(music.playState, false);
  assert.deepEqual(seeks, []);
  target = 2;
  await room.fetchRoomPlaylist();
  assert.equal(music.getPlaySongData.id, 2);
  assert.equal(music.playState, true);
  assert.deepEqual(seeks, [13]);
});

test("an echoed web command is recognized by both its author and client sequence", async () => {
  let sender = "7";
  const { room, music, seeks, commands } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: {
        playlist: { displayList: { result: [1] } },
        playCommand: {
          userId: sender,
          clientSeq: commands[0].clientSeq,
          commandType: "PAUSE",
          targetSongId: 1,
          progress: 12000,
        },
      },
    }),
    getMusicDetail: async () => ({ songs: [{ id: 1 }] }),
  });
  await room.sendPlayCommand("PAUSE");
  await room.fetchRoomPlaylist();
  assert.equal(music.playState, true);
  assert.deepEqual(seeks, []);
  sender = "8";
  await room.fetchRoomPlaylist();
  assert.equal(music.playState, false);
  assert.deepEqual(seeks, [12]);
});

test("native room rows are adopted synchronously without replaying the queue or another room", async () => {
  const { room, music } = listenTogetherHarness({ isTauri: true });
  const snapshot = { roomId: "room", tracks: [{ id: 3 }, { id: 2 }] };
  assert.equal(room.adoptNativeRoomPlaylist({ ...snapshot, roomId: "other" }), false);
  assert.equal(room.adoptNativeRoomPlaylist(snapshot), true);
  assert.equal(room.lastPlaylistSignature, "3,2");
  assert.equal(room.adoptNativeRoomPlaylist({ roomId: "room", tracks: [] }), true);
  assert.equal(music.getPlaylists.length, 0);
  assert.equal(music.playState, false);
  assert.equal(room.lastSyncedSongId, null);
  assert.equal(room.adoptNativeRoomPlaylist({ roomId: "room", tracks: [] }), true);
  assert.deepEqual(room.playlistAdoptionGuards, [true, true]);
  assert.equal(await room.syncCurrentPlaylist(), false);
});

test("all user seek controls publish the clamped position once and an internal stop stays local", () => {
  const reports: unknown[][] = [];
  const seeks: number[] = [];
  const sound = { duration: () => 180, stop() {}, seekTo: (pos: number) => seeks.push(pos) };
  const activeSound: any = { value: sound };
  const room = { isInRoom: true, sendPlayCommand: (...args: unknown[]) => reports.push(args) };
  const music = {
    getPlaySongTime: { duration: 180 },
    getPlaySongPlaybackCurrentTime: () => 0,
    setPlaySongTime() {},
    checkpointPlaySongTime() {},
  };
  const transport = sourceModule("src/utils/AudioContext/player/transport.ts", {
    "@/store/musicData": { __esModule: true, default: () => music },
    "@/store/listenTogether": { __esModule: true, default: () => room },
    "../AutoMix/AutoMixEngine": { getAutoMixEngine: () => ({ interruptForSeek() {} }) },
    "../sound/SoundManager": {
      activeSound,
      SoundManager: { getCurrentSound: () => activeSound.value },
    },
    "../sound/types": { isBackendSound: () => false },
    "../../tauri/audio/uiDelay": { armLyricSeekPresentationHold() {} },
    "./position": sourceModule("src/utils/AudioContext/player/position.ts", {}),
  });
  transport.seekActiveSound(23.25);
  transport.setSeek(sound, 181);
  transport.soundStop(sound);
  room.isInRoom = false;
  transport.seekActiveSound(45);
  assert.deepEqual(seeks, [23.25, 180, 0, 45]);
  assert.deepEqual(reports, [
    ["seek", 23250],
    ["seek", 180000],
  ]);
});

const nativeRoomHarness = () => {
  const { room, music } = listenTogetherHarness({ isTauri: true });
  const activeSound: any = { value: null };
  const events = new Map<string, (event: any) => void>();
  const { setupNativeRoomPlayback } = sourceModule(
    "src/utils/AudioContext/native/NativeRoomPlayback.ts",
    {
      "@/store/musicData": { __esModule: true, default: () => music },
      "@/store/listenTogether": { __esModule: true, default: () => room },
      "@/utils/tauri/audio/backendEvents": {
        onBackendEvent(type: string, callback: (event: any) => void) {
          events.set(type, callback);
          return () => events.delete(type);
        },
      },
      "../sound/SoundManager": { activeSound },
      "../sound/types": { isBackendSound: (sound: any) => !!sound },
    },
  );
  const attached: any[] = [];
  const owner = setupNativeRoomPlayback((track: any) => {
    attached.push([music.getPlaySongData.id, track.sourceUrl, track.isPlaying]);
    activeSound.value = { isDestroyed: () => false };
  });
  const track = (id: number) => ({
    identity: { provider: "netease", id: String(id) },
    musicId: "local:url-" + id,
    isPlaying: false,
  });
  const rows = (ids: number[]) => ({ roomId: "room", tracks: ids.map((id) => ({ id })) });
  const emit = (type: string, data: any) => events.get(type)?.({ type, data });
  return { owner, room, music, events, attached, activeSound, track, rows, emit };
};

test("live native room attachment pairs metadata with a decoder in either order, exactly once", () => {
  for (const detailsFirst of [true, false]) {
    const { owner, music, emit, track, rows, attached, events } = nativeRoomHarness();
    emit("hello", { snapshot: { hasTrack: true, ...track(1), roomPlaylist: rows([]) } });
    assert.equal(
      owner.finishBoot(false),
      true,
      "an explicit empty room owns boot even before the stop",
    );
    assert.equal(music.getPlaylists.length, 0);
    const adopt = () => emit("listenTogetherPlaylistChanged", { playlist: rows([3, 2]) });
    if (detailsFirst) adopt();
    emit("trackChanged", track(2));
    if (!detailsFirst) adopt();
    emit("trackChanged", track(2));
    emit("hello", { snapshot: { hasTrack: true, ...track(2), roomPlaylist: rows([3, 2]) } });
    assert.deepEqual(attached, [[2, "url-2", false]]);
    owner.dispose();
    assert.equal(events.size, 0);
  }
});

test("recreating the page between a room jump and its details cannot load a stale persisted row", () => {
  const { owner, music, emit, track, rows, attached } = nativeRoomHarness();
  emit("hello", {
    snapshot: { hasTrack: true, ...track(2), roomPlaylist: { roomId: "room", tracks: null } },
  });
  assert.equal(owner.finishBoot(false), true);
  assert.equal(music.getPlaySongData.id, 1, "pending details are not a clear");
  assert.deepEqual(attached, []);
  emit("listenTogetherPlaylistChanged", { playlist: rows([3, 2]) });
  assert.deepEqual(attached, [[2, "url-2", false]]);
});

test("an unrelated hello and a retired room cannot start or restore a room track", () => {
  for (const roomPlaylist of [null, { roomId: "another", tracks: [{ id: 1 }] }]) {
    const { owner, room, emit, track, rows, attached } = nativeRoomHarness();
    emit("hello", { snapshot: { hasTrack: true, ...track(1), roomPlaylist } });
    assert.equal(owner.finishBoot(false), false);
    assert.deepEqual(attached, []);
    emit("trackChanged", track(2));
    room.resetRoomSync();
    emit("listenTogetherPlaylistChanged", { playlist: rows([2]) });
    assert.deepEqual(attached, []);
    emit("trackChanged", track(3));
    emit("listenTogetherPlaylistChanged", { playlist: rows([]) });
    emit("listenTogetherPlaylistChanged", { playlist: rows([3]) });
    assert.deepEqual(attached, []);
  }
});

test("room playlist adoption preserves the server order and rejects incomplete details", async () => {
  const makePlaylist = (detailSongs: Array<{ id: number }>) =>
    listenTogetherHarness({
      getPlaylist: async () => ({
        code: 200,
        data: { playlist: { displayList: { result: [3, 2] } } },
      }),
      getMusicDetail: async () => ({ songs: detailSongs }),
    });

  const complete = makePlaylist([{ id: 2 }, { id: 3 }]);
  assert.equal(await complete.room.fetchRoomPlaylist(), true);
  assert.deepEqual(
    complete.music.getPlaylists.map((song: { id: number }) => song.id),
    [3, 2],
    "metadata response order must not replace room playlist order",
  );
  assert.equal(complete.room.lastPlaylistSignature, "3,2");
  assert.deepEqual(complete.room.playlistAdoptionGuards, [true]);

  const incomplete = makePlaylist([{ id: 2 }]);
  assert.equal(await incomplete.room.fetchRoomPlaylist(), false);
  assert.deepEqual(
    incomplete.music.getPlaylists.map((song: { id: number }) => song.id),
    [1],
    "a partial detail response must leave the current queue untouched",
  );
  assert.equal(incomplete.room.lastPlaylistSignature, null);
});

test("an explicit empty room queue stops playback even on the first fetch and blocks stale GOTO", async () => {
  for (const isTauri of [true, false]) {
    let ids: Array<string | number> = [];
    const writes: string[] = [];
    const details: number[][] = [];
    const { room, music } = listenTogetherHarness({
      isTauri,
      getPlaylist: async () => ({
        code: 200,
        data: { playlist: { displayList: { result: ids } } },
      }),
      getMusicDetail: async (requested) => {
        details.push(Array.from(requested));
        return { songs: requested.map((id) => ({ id })) };
      },
      syncPlaylist: async (params) => (writes.push(params.displayList), { code: 200 }),
    });
    room.lastSyncedSongId = 1;
    room.lastSyncedStatus = "PLAY";
    room.lastSyncedProgress = 20_000;
    assert.equal(await room.fetchRoomPlaylist(), true);
    assert.equal(music.getPlaylists.length, 0);
    assert.equal(music.playState, false);
    assert.equal(room.lastSyncedSongId, null);
    assert.equal(room.lastSyncedProgress, 0);
    assert.equal(room.lastSyncedStatus, "STOP");
    assert.equal(room.lastPlaylistSignature, "");
    assert.equal(await room.syncCurrentPlaylist(), false);
    assert.equal(await room.followRemoteSong(1), false);
    assert.equal(await room.fetchRoomPlaylist(), true);
    assert.deepEqual(room.playlistAdoptionGuards, [true], "a repeated clear is a no-op");
    assert.deepEqual(writes, []);
    assert.deepEqual(details, [], "a stale status cannot resurrect the removed track");
    ids = ["42", 43];
    assert.equal(await room.fetchRoomPlaylist(), true);
    assert.deepEqual(details, [[42, 43]]);
    assert.equal(await room.followRemoteSong(43), true);
    assert.equal(music.getPlaySongData.id, 43);
  }
});

test("a rejected or malformed room list never clears or republishes the local queue", async () => {
  for (const response of [
    { code: 500, data: { playlist: { displayList: { result: [] } } } },
    { code: 200, data: {} },
    { code: 200, data: { playlist: { displayList: { result: [""] } } } },
  ]) {
    const { room, music } = listenTogetherHarness({ getPlaylist: async () => response });
    assert.equal(await room.fetchRoomPlaylist(), false);
    assert.equal(music.getPlaySongData.id, 1);
    assert.equal(music.playState, true);
    assert.deepEqual(room.playlistAdoptionGuards, []);
  }
});

test("a local clear publishes once and a stale playlist response cannot undo it", async () => {
  let finish!: () => void;
  const writes: any[] = [];
  const { room, music } = listenTogetherHarness({
    getPlaylist: () =>
      new Promise((resolve) => {
        finish = () => resolve({ code: 200, data: { playlist: { displayList: { result: [1] } } } });
      }),
    getMusicDetail: async () => ({ songs: [{ id: 1 }] }),
    syncPlaylist: async (params) => (writes.push(params), { code: 200 }),
  });
  room.lastPlaylistSignature = "1";
  room.lastSyncedSongId = 1;
  music.persistData.playlists = [];
  const stale = room.fetchRoomPlaylist();
  assert.equal(await room.syncCurrentPlaylist(), true);
  finish();
  assert.equal(await stale, false);
  assert.equal(await room.syncCurrentPlaylist(), false);
  assert.equal(music.getPlaylists.length, 0);
  assert.equal(room.lastSyncedSongId, null);
  assert.equal(room.lastPlaylistSignature, "");
  assert.deepEqual(
    writes.map(({ commandType, displayList, randomList }) => [
      commandType,
      displayList,
      randomList,
    ]),
    [["REPLACE", "", ""]],
  );
});

test("a room playlist response is discarded if the local queue changes during detail lookup", async () => {
  let finishDetails!: () => void;
  const { room, music } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: { playlist: { displayList: { result: [2, 3] } } },
    }),
    getMusicDetail: async () =>
      new Promise((resolve) => {
        finishDetails = () => resolve({ songs: [{ id: 2 }, { id: 3 }] });
      }),
  });

  const fetching = room.fetchRoomPlaylist();
  await new Promise((resolve) => setImmediate(resolve));
  music.persistData.playlists.push({ id: 9 });
  finishDetails();
  assert.equal(await fetching, false);
  assert.deepEqual(
    music.getPlaylists.map((song: { id: number }) => song.id),
    [1, 9],
  );
});

test("room status requests dedupe in flight and discard a response from a replaced room", async () => {
  const statusResolvers: Array<(value: any) => void> = [];
  let requests = 0;
  const { room } = listenTogetherHarness({
    getRoomStatus: () => {
      requests++;
      return new Promise((resolve) => statusResolvers.push(resolve));
    },
  });

  const first = room.pollRoomStatus();
  const duplicate = room.pollRoomStatus();
  assert.equal(requests, 1, "overlapping ticks share one status request");

  room.roomInfo = { roomId: "new-room", creatorId: 7, roomUsers: [] };
  room.roomSessionGeneration++;
  const second = room.pollRoomStatus();
  assert.equal(requests, 2, "a new room does not wait for the retired request");
  statusResolvers[1]({
    code: 200,
    data: { inRoom: true, roomInfo: { roomUsers: [{ userId: 9 }] } },
  });
  await second;
  statusResolvers[0]({
    code: 200,
    data: { inRoom: true, roomInfo: { roomUsers: [{ userId: 8 }] } },
  });
  await Promise.all([first, duplicate]);
  assert.deepEqual(
    room.users.map((user: { userId: number }) => user.userId),
    [9],
  );
});

test("failed shared playlist writes retry and publish only the latest queue", async () => {
  const writes: string[] = [];
  let calls = 0;
  const { room, music } = listenTogetherHarness({
    syncPlaylist: async (params) => {
      calls++;
      writes.push(params.displayList);
      return { code: calls < 3 ? 500 : 200 };
    },
  });

  assert.equal(await room.syncCurrentPlaylist(), true);
  assert.equal(calls, 3);
  assert.deepEqual(writes, ["1", "1", "1"]);
  assert.equal(room.lastPlaylistSignature, "1");

  music.persistData.playlists = [{ id: 2 }, { id: 3 }];
  let releaseFirstWrite!: () => void;
  const orderedWrites: string[] = [];
  const ordered = listenTogetherHarness({
    syncPlaylist: async (params) => {
      orderedWrites.push(params.displayList);
      if (orderedWrites.length === 1)
        await new Promise<void>((resolve) => {
          releaseFirstWrite = resolve;
        });
      return { code: 200 };
    },
  });
  const older = ordered.room.syncCurrentPlaylist();
  await new Promise((resolve) => setImmediate(resolve));
  ordered.music.persistData.playlists = [{ id: 4 }, { id: 5 }];
  const newer = ordered.room.syncCurrentPlaylist();
  releaseFirstWrite();
  assert.equal(await older, true);
  assert.equal(await newer, true);
  assert.deepEqual(orderedWrites, ["1", "4,5"]);
  assert.equal(ordered.room.lastPlaylistSignature, "4,5");
});

test("room polling retries a local playlist that never left the last agreed signature", async () => {
  let writes = 0;
  const { room, music } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: { playlist: { displayList: { result: [1] } } },
    }),
    syncPlaylist: async () => {
      writes++;
      return { code: 500 };
    },
  });
  room.lastPlaylistSignature = "1";
  music.persistData.playlists = [{ id: 2 }];

  assert.equal(await room.syncCurrentPlaylist(), false);
  assert.equal(writes, 3, "the immediate write gives up after its bounded retries");
  assert.equal(await room.fetchRoomPlaylist(), false);
  assert.equal(writes, 6, "a poll retries the local queue while the server remains unchanged");
  assert.deepEqual(
    music.getPlaylists.map((song: { id: number }) => song.id),
    [2],
    "the last agreed remote queue must not erase a local change awaiting sync",
  );
});

test("failed remote song lookup is retried and playback status does not require a progress value", async () => {
  let details: Array<{ id: number }> = [];
  const { room, music } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: { playlist: { displayList: { result: [1] } } },
    }),
    getMusicDetail: async (ids) => ({ songs: ids[0] === 1 ? [{ id: 1 }] : details }),
  });

  assert.equal(await room.followRemoteSong(42), false);
  assert.equal(room.lastSyncedSongId, null, "failed lookup must not mark the target as adopted");
  details = [{ id: 42 }];
  assert.equal(await room.followRemoteSong(42), true, "the same target must be retried later");
  assert.equal(music.getPlaySongData.id, 42);
  music.playState = true;
  room.followRemotePlayback({ inRoom: true, playStatus: "PAUSE" });
  assert.equal(music.getPlayState, false, "a status-only room update still pauses playback");
  room.followRemotePlayback({
    inRoom: true,
    playStatus: "playing",
    currentProgress: "25000",
  });
  assert.equal(music.getPlayState, true, "string progress and status values are normalized");
  assert.equal(room.lastSyncedProgress, 25_000);
  assert.equal(
    await room.handleRemoteSync({ inRoom: true, currentSongId: "42", playStatus: "PAUSED" }),
    true,
    "a string room song id resolves to the numeric queue entry",
  );
  assert.equal(music.getPlayState, false);

  music.loadingStage = "error";
  music.isLoadingSong = false;
  assert.equal(
    await room.followRemoteSong(42),
    false,
    "do not adopt state onto the failed old sound",
  );
  assert.deepEqual(
    music.loadRetries,
    [1],
    "a failed remote target is retried from its current row",
  );
  assert.equal(music.isLoadingSong, true);
  assert.equal(await room.followRemoteSong(42), false);
  assert.deepEqual(
    music.loadRetries,
    [1],
    "retries are throttled while the remote target keeps failing",
  );
});

test("listen-together invite links use the Netease share page and accept pasted links or room IDs", () => {
  const { createListenTogetherShareLink, parseListenTogetherInvite } = sourceModule(
    "src/utils/listenTogether/invite.ts",
    {},
    { URL, URLSearchParams },
  );
  const link = createListenTogetherShareLink("room 42", 17, 99);
  assert.equal(
    link,
    "https://st.music.163.com/listen-together/share/?songId=99&roomId=room+42&inviterId=17",
  );
  assert.deepEqual(JSON.parse(JSON.stringify(parseListenTogetherInvite(link))), {
    roomId: "room 42",
    inviterId: 17,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(parseListenTogetherInvite("  room-42  "))), {
    roomId: "room-42",
  });
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        parseListenTogetherInvite("st.music.163.com/listen-together/share/?roomId=42&inviterId=0"),
      ),
    ),
    { roomId: "42" },
  );
  const shared = parseListenTogetherInvite(
    "邀请你一起听 https://st.music.163.com/listen-together/share/?roomId=room-42&amp;inviterUid=17 打开链接",
  );
  assert.equal(shared?.roomId, "room-42");
  assert.equal(shared?.inviterId, 17);
  assert.equal(parseListenTogetherInvite("https://example.com/?roomId=42"), null);
  assert.equal(parseListenTogetherInvite("https://st.music.163.com/other/?roomId=42"), null);
});

test("official two-person invitations accept the explicit H5 index but never a multi-room URL", async () => {
  const { room, nativeRooms } = listenTogetherHarness({
    isTauri: true,
    joinRoom: async () => ({ code: 200, data: {} }),
  });
  const share = "https://st.music.163.com/listen-together/";
  const id = "compound_room_42";
  assert.equal(
    await room.joinRoom(share + "multishare/index.html?roomId=42&isFLT=true&inviterUid=7"),
    false,
  );
  assert.equal(
    await room.joinRoom(share + "share/index.html?roomId=" + id + "&inviterId=8&songId=100"),
    true,
  );
  assert.equal(room.roomId, id);
  assert.equal(room.roomInfo.creatorId, 8);
  assert.deepEqual(nativeRooms, [[id, []]]);
});

for (const native of [false, true]) {
  test(`joining with a pasted invite forwards both IDs and leaves playlist fetching to ${native ? "Rust" : "the page"}`, async () => {
    const joined: unknown[][] = [];
    let resolvePlaylist!: (value: any) => void;
    const invite = sourceModule("src/utils/listenTogether/invite.ts", {}, { URL, URLSearchParams });
    const options = sourceModule(
      "src/store/listenTogether.ts",
      {
        vue: { nextTick },
        pinia: {
          defineStore: (_id: string, store: any) => store,
          acceptHMRUpdate: () => () => {},
        },
        "@/api/listenTogether": {
          listenTogether: {
            joinRoom: async (...args: unknown[]) => {
              joined.push(args);
              return { code: 200, data: { roomId: "room-42", hostUserId: 17 } };
            },
            checkRoom: async () => ({ code: 200 }),
            getPlaylist: () => new Promise((resolve) => (resolvePlaylist = resolve)),
          },
        },
        "@/api/song": { getMusicDetail: async () => ({ songs: [] }) },
        "./musicData": {
          __esModule: true,
          default: () => ({ getPlaylists: [], adoptSharedPlaylist: () => false }),
        },
        "./userData": { __esModule: true, default: () => ({ userLogin: true }) },
        "./playbackEngine": { playbackEngine: { publishNativeManifest() {} } },
        "@/utils/tauri/core/runtime": { isTauri: () => native },
        "@/utils/AudioContext/native/NativeListenTogetherSync": {
          isNativeListenTogetherRoomActive: async () => true,
          setNativeListenTogetherRoom: () => native,
        },
        "@/utils/listenTogether/invite": invite,
        "@/utils/AudioContext/sound/SoundManager": { activeSound: { value: null } },
        "@/utils/ncm/transformSongData": { songEntry: (song: unknown) => song },
        "@/locale": { tGlobal: (key: string) => key },
      },
      {
        window: { setInterval: () => 1, clearInterval() {} },
        localStorage: {},
        $message: { success() {}, error() {} },
      },
    ).default;
    const room: any = options.state();
    Object.defineProperty(room, "roomId", { get: () => room.roomInfo?.roomId ?? null });
    Object.defineProperty(room, "isInRoom", { get: () => room.enabled && room.roomInfo !== null });
    for (const [key, action] of Object.entries(options.actions))
      room[key] = (action as Function).bind(room);

    assert.equal(
      await room.joinRoom(
        "https://st.music.163.com/listen-together/share/?songId=99&roomId=room-42&inviterId=17",
      ),
      true,
    );
    assert.deepEqual(JSON.parse(JSON.stringify(joined)), [["room-42", 17]]);
    assert.equal(
      typeof resolvePlaylist,
      native ? "undefined" : "function",
      "only the web page starts a playlist fetch",
    );
    if (!native)
      resolvePlaylist({ code: 200, data: { playlist: { displayList: { result: [] } } } });
  });
}

test("the shown time follows playback on a timer, never by asking for frames", () => {
  // Everything the time loop does not touch answers with itself.
  const any: any = new Proxy(function () {}, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : any),
    apply: () => any,
  });
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].run();
    }
    now = end;
  };
  let playing = true;
  let frames = 0;
  const handlers: Record<string, () => void> = {};
  const shown: number[] = [];
  const sound = {
    playing: () => playing,
    duration: () => 200,
    get position() {
      return now / 1000;
    },
    on: (event: string, handler: () => void) => (handlers[event] = handler),
  };
  const music = {
    setPlayState() {},
    setPlaySongTime: (time: { currentTime: number }) => shown.push(time.currentTime),
    preloadUpcomingSongs() {},
    checkpointPlaySongTime() {},
    getPlaySongTime: { currentTime: 0, duration: 200 },
    getPlaySongPlaybackCurrentTime: () => 0,
    persistData: {},
  };
  const store = (value: unknown) => ({ __esModule: true, default: () => value });
  const mocks: Record<string, unknown> = {
    "@/store/musicData": store(music),
    "@/store/settingData": store({}),
    "@/store/userData": store({}),
    "@/utils/AudioContext/sound/SoundManager": {
      SoundManager: { getCurrentSound: () => sound, setCurrentSongId() {} },
      activeSound: { value: sound },
    },
    "@/utils/AudioContext/sound/types": { isBackendSound: () => false },
    "@/utils/AudioContext/AutoMix/AutoMixEngine": {
      getAutoMixEngine: () => ({ isCrossfading: () => false }),
    },
    "@/utils/tauri/core/runtime": { isTauri: () => false, getTauri: () => null },
  };
  const load = sourceGraph(
    /AudioContext\/(player\/|AutoMix\/trackAdoption$)/,
    new Proxy(mocks, { get: (known, id: string) => known[id] ?? any }),
    {
      window: any,
      navigator: {},
      performance: { now: () => now },
      setTimeout: (run: () => void, ms = 0) => (
        timers.set(nextId, { at: now + ms, run }), nextId++
      ),
      clearTimeout: (id: number) => timers.delete(id),
      requestAnimationFrame: () => ++frames,
      cancelAnimationFrame() {},
    },
  );

  load("@/utils/AudioContext/player/adoptTrack");
  load("@/utils/AudioContext/AutoMix/trackAdoption").trackAdoption.adoptIncomingSound(sound);
  shown.length = 0;
  advance(1000);
  assert.ok(shown.length >= 29 && shown.length <= 32, `${shown.length} updates in a second`);
  assert.ok(shown.at(-1)! > 0.95);
  assert.equal(frames, 0);

  playing = false;
  handlers.pause();
  shown.length = 0;
  advance(1000);
  assert.equal(shown.length, 0);

  playing = true;
  handlers.play();
  advance(500);
  assert.ok(shown.length >= 14 && shown.at(-1)! > 2.4);
});

test("listen-together hands native room ownership to the app before a sound exists", () => {
  const calls: unknown[] = [];
  const { setNativeListenTogetherRoom } = sourceModule(
    "src/utils/AudioContext/native/NativeListenTogetherSync.ts",
    {
      "@tauri-apps/api/core": {
        invoke: (...args: unknown[]) => {
          calls.push(args);
          return Promise.resolve();
        },
      },
      "@/utils/tauri/core/runtime": { isTauri: () => true },
    },
  );
  assert.equal(setNativeListenTogetherRoom("room"), true);
  assert.equal(setNativeListenTogetherRoom("other"), true, "native room polling needs no sound");
  assert.equal(setNativeListenTogetherRoom(null), true, "leave must retire the app's room");
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["listen_together_set_room", { roomId: "room" }],
    ["listen_together_set_room", { roomId: "other" }],
    ["listen_together_set_room", { roomId: null }],
  ]);
});

test("a native write returns its own receipt for the matching room and generation", async () => {
  const calls: unknown[] = [];
  const { reportNativeRoomChange } = sourceModule(
    "src/utils/AudioContext/native/NativeListenTogetherSync.ts",
    {
      "@tauri-apps/api/core": {
        invoke: async (command: string, args: any) => {
          calls.push([command, args]);
          return [9, calls.length];
        },
      },
      "@/utils/tauri/core/runtime": { isTauri: () => true },
    },
  );
  const list = await reportNativeRoomChange("room", null, true);
  const play = await reportNativeRoomChange("room", 8);
  await play();
  await list();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["listen_together_local_change", { roomId: "room", clientSeq: null, clear: true }],
    ["listen_together_local_change", { roomId: "room", clientSeq: 8, clear: false }],
    ["listen_together_local_change", { roomId: "room", finished: [9, 2] }],
    ["listen_together_local_change", { roomId: "room", finished: [9, 1] }],
  ]);
});

test("a recreated Tauri page can ask whether the app still owns its listen-together room", async () => {
  const calls: unknown[] = [];
  const { isNativeListenTogetherRoomActive } = sourceModule(
    "src/utils/AudioContext/native/NativeListenTogetherSync.ts",
    {
      "@tauri-apps/api/core": {
        invoke: (...args: unknown[]) => {
          calls.push(args);
          return Promise.resolve(true);
        },
      },
      "@/utils/tauri/core/runtime": { isTauri: () => true },
      "@/utils/tauri/core/nativeLog": { logNative() {} },
    },
  );
  assert.equal(await isNativeListenTogetherRoomActive("room"), true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["listen_together_room_is_active", { roomId: "room" }],
  ]);
});

test("web listen-together keeps its page-owned heartbeat", () => {
  const { setNativeListenTogetherRoom } = sourceModule(
    "src/utils/AudioContext/native/NativeListenTogetherSync.ts",
    { "@/utils/tauri/core/runtime": { isTauri: () => false } },
  );
  assert.equal(setNativeListenTogetherRoom("room"), false);
  assert.equal(setNativeListenTogetherRoom(null), false);
});

test("Tauri room polling leaves remote playback adoption to the app, while web keeps JS sync", async () => {
  const run = async (native: boolean, responseCode = 200) => {
    let remoteAdoptions = 0;
    let statusRequests = 0;
    const options = sourceModule(
      "src/store/listenTogether.ts",
      {
        pinia: {
          defineStore: (_id: string, store: any) => store,
          acceptHMRUpdate: () => () => {},
        },
        "@/api/listenTogether": {
          listenTogether: {
            getRoomStatus: async () => {
              statusRequests++;
              return {
                code: responseCode,
                data: {
                  inRoom: true,
                  roomInfo: { roomUsers: [{ userId: 4 }] },
                  currentSongId: 42,
                  currentProgress: 12_000,
                  playStatus: "PLAY",
                },
              };
            },
          },
        },
        "@/api/song": { getMusicDetail: async () => ({ songs: [] }) },
        "./musicData": { __esModule: true, default: () => ({}) },
        "./userData": { __esModule: true, default: () => ({}) },
        "./playbackEngine": { playbackEngine: { publishNativeManifest() {} } },
        "@/utils/tauri/core/runtime": { isTauri: () => native },
        "@/utils/AudioContext/native/NativeListenTogetherSync": {
          setNativeListenTogetherRoom: () => native,
        },
        "@/utils/AudioContext/sound/SoundManager": { activeSound: { value: null } },
        "@/utils/ncm/transformSongData": { songEntry: (song: unknown) => song },
        "@/locale": { tGlobal: (key: string) => key },
      },
      { localStorage: {} },
    ).default;
    const room: any = {
      ...options.state(),
      enabled: true,
      isInRoom: true,
      roomId: "room",
      roomInfo: { roomId: "room", creatorId: 1, roomUsers: [] },
      role: "guest",
      syncStatus: "error",
      handleRemoteSync: async () => {
        remoteAdoptions++;
      },
    };
    for (const [key, action] of Object.entries(options.actions))
      room[key] = (action as Function).bind(room);
    room.handleRemoteSync = async () => {
      remoteAdoptions++;
    };
    await room.pollRoomStatus();
    return { remoteAdoptions, room, statusRequests };
  };

  const native = await run(true);
  assert.equal(native.remoteAdoptions, 0);
  assert.equal(native.statusRequests, 1, "the page still polls status for room metadata");
  assert.equal(native.room.syncStatus, "idle", "a successful poll clears a prior error");
  const web = await run(false);
  assert.equal(web.remoteAdoptions, 1);
  assert.equal(web.statusRequests, 1);
  const failed = await run(true, 500);
  assert.equal(failed.room.syncStatus, "error");
  assert.equal(failed.remoteAdoptions, 0);
});

test("persisted Tauri room resumes after the page heartbeat timestamp ages while native ownership stays active", async () => {
  let statusRequests = 0;
  let nativeOwnsRoom = true;
  const nativeRoomCalls: unknown[] = [];
  const options = sourceModule(
    "src/store/listenTogether.ts",
    {
      pinia: {
        defineStore: (_id: string, store: any) => store,
        acceptHMRUpdate: () => () => {},
      },
      "@/api/listenTogether": {
        listenTogether: {
          getRoomStatus: async () => {
            statusRequests++;
            return { code: 200, data: { inRoom: true, roomInfo: { roomUsers: [] } } };
          },
        },
      },
      "@/api/song": { getMusicDetail: async () => ({ songs: [] }) },
      "./musicData": { __esModule: true, default: () => ({}) },
      "./userData": { __esModule: true, default: () => ({ userLogin: true }) },
      "./playbackEngine": { playbackEngine: { publishNativeManifest() {} } },
      "@/utils/tauri/core/runtime": { isTauri: () => true },
      "@/utils/AudioContext/native/NativeListenTogetherSync": {
        isNativeListenTogetherRoomActive: async () => nativeOwnsRoom,
        setNativeListenTogetherRoom: (roomId: unknown) => (nativeRoomCalls.push(roomId), true),
      },
      "@/utils/AudioContext/sound/SoundManager": { activeSound: { value: null } },
      "@/utils/ncm/transformSongData": { songEntry: (song: unknown) => song },
      "@/locale": { tGlobal: (key: string) => key },
    },
    {
      localStorage: {},
      window: { setInterval: () => 1, clearInterval() {} },
      clearInterval() {},
    },
  ).default;
  const room: any = {
    ...options.state(),
    enabled: true,
    roomId: "room",
    roomInfo: { roomId: "room", creatorId: 1, roomUsers: [] },
    role: "guest",
    lastAliveAt: Date.now() - 10 * 60_000,
    isInRoom: true,
  };
  for (const [key, action] of Object.entries(options.actions))
    room[key] = (action as Function).bind(room);

  assert.equal(await room.resumePersistedRoom(), true);
  assert.equal(statusRequests, 1);
  assert.deepEqual(nativeRoomCalls, ["room"], "resume must not disarm the app-owned poll first");

  nativeOwnsRoom = false;
  room.lastAliveAt = Date.now() - 10 * 60_000;
  assert.equal(await room.resumePersistedRoom(), false, "a stale cold-start session is discarded");
  assert.equal(statusRequests, 1, "the stale cold-start path does not probe the room");
});

test("creating a room preserves the current paused state", async () => {
  const initialCommands: string[] = [];
  const options = sourceModule(
    "src/store/listenTogether.ts",
    {
      pinia: {
        defineStore: (_id: string, store: any) => store,
        acceptHMRUpdate: () => () => {},
      },
      "@/api/listenTogether": {
        listenTogether: {
          createRoom: async () => ({
            code: 200,
            data: {
              roomInfo: {
                roomId: "room",
                creatorId: 1,
                roomUsers: [],
              },
            },
          }),
          checkRoom: async () => ({ code: 200 }),
        },
      },
      "@/api/song": { getMusicDetail: async () => ({ songs: [] }) },
      "./musicData": {
        __esModule: true,
        default: () => ({ getPlaySongData: { id: 42 }, getPlayState: false }),
      },
      "./userData": { __esModule: true, default: () => ({ userLogin: true }) },
      "./playbackEngine": { playbackEngine: { publishNativeManifest() {} } },
      "@/utils/tauri/core/runtime": { isTauri: () => false },
      "@/utils/AudioContext/native/NativeListenTogetherSync": {
        isNativeListenTogetherRoomActive: async () => false,
        setNativeListenTogetherRoom: () => false,
      },
      "@/utils/AudioContext/sound/SoundManager": { activeSound: { value: null } },
      "@/utils/ncm/transformSongData": { songEntry: (song: unknown) => song },
      "@/locale": { tGlobal: (key: string) => key },
    },
    {
      localStorage: {},
      $message: { success() {}, error() {} },
    },
  ).default;
  const room: any = { ...options.state() };
  for (const [key, action] of Object.entries(options.actions))
    room[key] = (action as Function).bind(room);
  room.syncCurrentPlaylist = async () => true;
  room.sendPlayCommand = async (command: string) => (initialCommands.push(command), true);
  room.startHeartbeat = () => {};
  room.startPolling = () => {};

  assert.equal(await room.createRoom(), true);
  assert.deepEqual(initialCommands, ["PAUSE"]);
});

test("the web report calls scrobble_v1 and requires both NCBL upload receipts", async () => {
  const calls: any[] = [];
  const api = sourceModule("src/api/song.ts", {
    "@/utils/ncm/request": {
      __esModule: true,
      default: (config: any) => {
        calls.push(config);
        return Promise.resolve({ code: 200 });
      },
    },
  });
  await api.songScrobble(42, 9, 215, { name: "Song", artist: "Artist", level: "lossless" });
  const request = calls[0];
  assert.equal(request.url, "/scrobble/v1");
  assert.equal(request.method, "POST");
  assert.ok(request.params.timestamp > 0);
  assert.deepEqual(JSON.parse(JSON.stringify(request.data)), {
    id: 42,
    sourceid: 9,
    source: "list",
    time: 215,
    total: 215,
    name: "Song",
    artist: "Artist",
    level: "lossless",
  });
  const plv = { fileName: "plv-file", payloadSize: 100 };
  const pld = { fileName: "pld-file", payloadSize: 200 };
  assert.equal(api.isScrobbleUploadAccepted({ code: 200, details: { plv, pld } }), true);
  for (const response of [
    { code: 200 },
    { code: 200, msg: "PLV 上报失败", details: { code: 200 } },
    { code: 200, details: { plv } },
    { code: 200, details: { startplay: { code: 200 }, play: { code: 200 } } },
    { code: 401, details: { plv, pld } },
  ]) {
    assert.equal(api.isScrobbleUploadAccepted(response), false);
  }
});

test("deployed NCBL identity keeps app version and build code separate", () => {
  const client = sourceModule("src/utils/ncm/neteaseClient.ts", {});
  const raw =
    "MUSIC_U=token; __csrf=csrf; os=android; appver=9.5.61.260802021928; versioncode=9005061; osver=12";
  const cookie = client.buildNeteaseNcblCookie(raw);
  const fields = Object.fromEntries(
    cookie.split(";").map((part: string) => {
      const [key, ...value] = part.trim().split("=");
      return [key, value.join("=")];
    }),
  );
  assert.equal(fields.MUSIC_U, "token");
  assert.equal(fields.__csrf, "csrf");
  assert.equal(fields.os, "pc");
  assert.equal(fields.appver, "3.1.35");
  assert.equal(fields.versioncode, "205293");
  assert.equal(fields.appver + "." + fields.versioncode, "3.1.35.205293");
  assert.ok(fields.osver.startsWith("Microsoft-Windows-"));
});

test("playlist writes normalize single and multiple ids at the endpoint boundary", async () => {
  const calls: any[] = [];
  const { playlist } = sourceModule("src/api/playlist.ts", {
    "@/utils/ncm/request": {
      __esModule: true,
      default: async (config: any) => {
        calls.push(config);
      },
    },
  });
  await playlist.updateTracks(9, 42);
  await playlist.updateTracks(9, [42, 43]);
  assert.deepEqual(
    calls.map((call) => call.params.tracks),
    ["42", "42,43"],
  );
  assert.ok(calls.every((call) => call.url === "/playlist/tracks" && call.params.pid === 9));
});

test("playlist subscribe and unsubscribe send t, id and timestamp without waiting on WebView Watchman", async () => {
  const calls: any[] = [];
  const { playlist } = sourceModule("src/api/playlist.ts", {
    "@/utils/ncm/request": {
      __esModule: true,
      default: async (config: any) => {
        calls.push(config);
      },
    },
  });
  await playlist.subscribe(100, 1);
  await playlist.subscribe(100, 2);
  assert.deepEqual(
    calls.map((call) => ({
      url: call.url,
      t: call.params.t,
      id: call.params.id,
      hasTimestamp: typeof call.params.timestamp === "number" && call.params.timestamp > 0,
      hasAntiCheatToken: "antiCheatToken" in call.params,
    })),
    [
      { url: "/playlist/subscribe", t: 1, id: 100, hasTimestamp: true, hasAntiCheatToken: false },
      { url: "/playlist/subscribe", t: 2, id: 100, hasTimestamp: true, hasAntiCheatToken: false },
    ],
  );
});

test("a room clear reaches the list command as two empty arrays, without an empty song ID", async () => {
  const calls: any[] = [];
  const { listenTogether } = sourceModule("src/api/listenTogether.ts", {
    "@/utils/ncm/request": { __esModule: true, default: async (config: any) => calls.push(config) },
  });
  const base = { roomId: "room", commandType: "REPLACE", userId: 7, version: 42 };
  await listenTogether.syncPlaylist({ ...base, displayList: "", randomList: "" });
  await listenTogether.syncPlaylist({ ...base, displayList: "1,2", randomList: "1,2" });
  assert.equal(calls[0].url, "/api");
  assert.equal(calls[0].method, "POST");
  assert.ok(calls[0].params.timestamp > 0);
  assert.equal(calls[0].data.uri, "/api/listen/together/sync/list/command/report");
  assert.equal(calls[0].data.data.roomId, "room");
  assert.deepEqual(JSON.parse(calls[0].data.data.playlistParam), {
    commandType: "REPLACE",
    version: [{ userId: 7, version: 42 }],
    anchorSongId: "",
    anchorPosition: -1,
    displayList: [],
    randomList: [],
  });
  assert.equal(calls[1].url, "/listentogether/sync/list/command");
  assert.equal(calls[1].data.displayList, "1,2");
});

test("host and guest exits both use the existing listentogether_end endpoint", async () => {
  const calls: any[] = [];
  const { listenTogether } = sourceModule(
    "src/api/listenTogether.ts",
    {
      "@/utils/ncm/request": {
        __esModule: true,
        default: async (config: any) => {
          calls.push(config);
        },
      },
    },
    { Date: { now: () => 123 } },
  );
  await listenTogether.endRoom("host-room");
  await listenTogether.leaveRoom("guest-room");
  assert.ok(calls.every((call) => call.url === "/listentogether/end" && call.params.timestamp > 0));
  assert.deepEqual(
    calls.map((call) => call.data.roomId),
    ["host-room", "guest-room"],
  );
  assert.deepEqual(
    calls.map((call) => call.params.timestamp),
    [123, 124],
    "same-millisecond writes need distinct timestamps to avoid the deployed response cache",
  );
});

function roomExitEnvironment(role: "host" | "guest", response: any) {
  const successes: string[] = [];
  const errors: string[] = [];
  const retired: unknown[] = [];
  const options = sourceModule(
    "src/store/listenTogether.ts",
    {
      pinia: { defineStore: (_id: string, options: any) => options },
      "@/api/listenTogether": {
        listenTogether: {
          endRoom: async () => {
            if (response instanceof Error) throw response;
            return response;
          },
        },
      },
      "@/locale": { tGlobal: (key: string) => key },
      "@/utils/AudioContext/native/NativeListenTogetherSync": {
        setNativeListenTogetherRoom: (id: unknown) => retired.push(id),
      },
      "./playbackEngine": { playbackEngine: { publishNativeManifest() {} } },
    },
    {
      localStorage: {},
      window: { clearInterval() {} },
      clearInterval() {},
      console: { ...console, error() {} },
      $message: {
        success: (text: string) => successes.push(text),
        error: (text: string) => errors.push(text),
      },
    },
  ).default;
  const room: any = {
    ...options.state(),
    enabled: true,
    roomInfo: { roomId: "room" },
    role,
    pollTimer: 1,
    heartbeatTimer: 2,
  };
  for (const [key, action] of Object.entries(options.actions))
    room[key] = (action as Function).bind(room);
  return { room, successes, errors, retired };
}

test("a refused or failed room exit keeps the session and its keepalive", async () => {
  for (const role of ["host", "guest"] as const) {
    for (const response of [
      { code: 200, data: { success: false } },
      { code: 200 },
      { code: 500, data: { success: true } },
      new Error("network down"),
    ]) {
      const { room, successes, errors, retired } = roomExitEnvironment(role, response);
      await room.leaveRoom();
      assert.equal(room.roomInfo.roomId, "room");
      assert.equal(room.enabled, true);
      assert.equal(room.pollTimer, 1);
      assert.equal(room.heartbeatTimer, 2);
      assert.equal(successes.length, 0);
      assert.equal(errors.length, 1);
      assert.equal(retired.length, 0);
    }
  }
});

test("a confirmed room exit retires the local session for both roles", async () => {
  for (const role of ["host", "guest"] as const) {
    const { room, successes, errors, retired } = roomExitEnvironment(role, {
      code: 200,
      data: { success: true },
    });
    await room.leaveRoom();
    assert.equal(room.roomInfo, null);
    assert.equal(room.enabled, false);
    assert.equal(room.pollTimer, null);
    assert.equal(room.heartbeatTimer, null);
    assert.equal(errors.length, 0);
    assert.deepEqual(successes, [
      role === "host" ? "runtime.ltCloseSuccess" : "runtime.ltLeaveSuccess",
    ]);
    assert.deepEqual(retired, [null]);
  }
});

test("signing out revokes the session it clears, and asks nothing when there is none", () => {
  const requests: any[] = [];
  const { login } = sourceModule("src/api/login.ts", {
    "@/utils/ncm/request": {
      __esModule: true,
      default: (config: any) => requests.push(config),
    },
  });
  const { default: options } = sourceModule(
    "src/store/userData.ts",
    {
      pinia: { defineStore: (_: string, store: any) => store },
      "@/api/user": { userLogOut: login.logout },
    },
    { localStorage: { removeItem() {} } },
  );
  const user = { cookie: "MUSIC_U=session" as string | null };
  options.actions.userLogOut.call(user);
  assert.equal(user.cookie, null);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/logout");
  assert.equal(requests[0].data.cookie, "MUSIC_U=session");
  options.actions.userLogOut.call(user);
  assert.equal(requests.length, 1);
});

test("a native advance shields its song only while the sound still plays it", () => {
  let bound = 2;
  const hold = sourceModule("src/utils/AudioContext/player/advanceHold.ts", {
    "../sound/SoundManager": { SoundManager: { getSongId: () => bound } },
  });
  hold.beginNativeAdvanceHold(2);
  assert.equal(hold.isNativeAdvanceHoldActiveFor(2), true);
  assert.equal(hold.isNativeAdvanceHoldActiveFor(1), false);
  // Back to the previous song, which loaded: returning to this one has to load it again.
  bound = 1;
  assert.equal(hold.isNativeAdvanceHoldActiveFor(2), false);
});

test("downloads push the selected resolver config before enqueue, even without playback", async () => {
  let transport = "remote";
  const user = { userLogin: true, cookie: "MUSIC_U=x", userData: { userId: 42 } };
  const config = sourceModule("src/utils/AudioContext/native/NativeResolverConfigSync.ts", {
    "@/store/settingData": {
      __esModule: true,
      default: () => ({ songLevel: "exhigh", useUnmServer: false }),
    },
    "@/store/userData": { __esModule: true, default: () => user },
    "@/utils/ncm/request": { getNcmTransport: () => transport },
    "@/utils/ncm/neteaseClient": {
      neteaseRemoteIdentity: (cookie: string) => ({ cookie, ua: "pc", crypto: "eapi" }),
      buildNeteaseNcblCookie: (cookie: string) => cookie,
    },
  });
  const calls: any[] = [];
  let release!: () => void;
  let gate: Promise<void> | undefined = new Promise((resolve) => {
    release = resolve;
  });
  const api = sourceModule("src/utils/library/download.ts", {
    "@/utils/tauri/core/runtime": { isTauri: () => true },
    "@/utils/AudioContext/native/NativeResolverConfigSync": config,
    "@tauri-apps/api/core": {
      invoke: (command: string, args: any) => {
        calls.push({ command, args });
        if (command === "download_set_credentials") return gate ?? Promise.resolve();
        return Promise.resolve([]);
      },
    },
  });
  const queued = api.downloadEnqueue([{ songId: 42, title: "Song" }]);
  assert.equal(calls.length, 1, "enqueue waits for config acknowledgement");
  assert.equal(calls[0].args.config.useLocalNcm, false);
  assert.equal(calls[0].args.config.ncmBaseUrl, "https://ncm.example.test");
  assert.equal(calls[0].args.cookie, "MUSIC_U=x");
  release();
  await queued;
  assert.equal(calls[1].command, "download_enqueue");
  transport = "local";
  user.cookie = "MUSIC_U=new";
  gate = undefined;
  await api.downloadSyncResolverConfig();
  assert.equal(calls[2].args.config.useLocalNcm, true);
  assert.equal(calls[2].args.config.cookie, "MUSIC_U=new");
  assert.equal(calls[2].args.config.ncmRemoteIdentity.cookie, "MUSIC_U=new");
});

test("ncm transport change notifies listeners on toggle and fallback demotion", () => {
  let triggerUnavailable: ((reason: string) => void) | undefined;
  let resetCalls = 0;
  const axiosStub = Object.assign(() => Promise.resolve({}), {
    defaults: { headers: { common: {} }, adapter: undefined as unknown },
    getAdapter: () => () => Promise.resolve({}),
    interceptors: { request: { use: () => 0 }, response: { use: () => 0 } },
  });
  const req = sourceModule("src/utils/ncm/request.ts", {
    axios: { __esModule: true, default: axiosStub, AxiosHeaders: class {} },
    "@tauri-apps/plugin-http": { fetch: () => Promise.resolve({}) },
    "@/utils/tauri/platform/mobile": { isMobileDevice: () => false },
    "@/utils/tauri/core/runtime": { isTauri: () => true },
    "@/utils/ncm/localTransport": {
      createLocalNcmAdapter: (_fallback: unknown, onUnavailable?: (reason: string) => void) => {
        triggerUnavailable = onUnavailable;
        const adapter = Object.assign(() => Promise.resolve({}), {
          resetFailures: () => {
            resetCalls += 1;
          },
        });
        return adapter;
      },
      currentCookie: () => "",
      setNcmCookieProvider: () => {},
    },
    "@/utils/ncm/neteaseClient": {
      buildNeteaseNcblCookie: () => "",
      neteaseRemoteIdentity: () => ({}),
    },
  });

  const seen: Array<{ mode: string; current: string }> = [];
  const stop = req.onNcmTransportChange((mode: string) => {
    seen.push({ mode, current: req.getNcmTransport() });
  });

  // Initial transport is remote; switching to remote is a no-op.
  req.setNcmTransport("remote");
  assert.deepEqual(seen, []);

  req.setNcmTransport("local");
  assert.equal(resetCalls, 1);
  assert.deepEqual(seen, [{ mode: "local", current: "local" }]);

  // Embedded transport failure demotes back to remote and notifies once.
  triggerUnavailable?.("isolate crashed");
  triggerUnavailable?.("isolate crashed again");
  assert.equal(req.getNcmTransport(), "remote");
  assert.deepEqual(seen, [
    { mode: "local", current: "local" },
    { mode: "remote", current: "remote" },
  ]);

  stop();
  req.setNcmTransport("local");
  assert.equal(seen.length, 2, "unsubscribed listener is not called again");
});

test("remote API cache busters are monotonic within a renderer", () => {
  let requestHandler: ((request: any) => any) | undefined;
  const axiosStub = Object.assign(() => Promise.resolve({}), {
    defaults: { headers: { common: {} }, adapter: undefined as unknown },
    getAdapter: () => () => Promise.resolve({}),
    interceptors: {
      request: { use: (handler: (request: any) => any) => (requestHandler = handler) },
      response: { use: () => 0 },
    },
  });
  sourceModule(
    "src/utils/ncm/request.ts",
    {
      axios: { __esModule: true, default: axiosStub, AxiosHeaders: class {} },
      "@tauri-apps/plugin-http": { fetch: () => Promise.resolve({}) },
      "@/utils/tauri/platform/mobile": { isMobileDevice: () => false },
      "@/utils/tauri/core/runtime": { isTauri: () => true },
      "@/utils/ncm/localTransport": {
        createLocalNcmAdapter: () =>
          Object.assign(() => Promise.resolve({}), { resetFailures: () => {} }),
        currentCookie: () => "",
        setNcmCookieProvider: () => {},
      },
      "@/utils/ncm/neteaseClient": {
        buildNeteaseNcblCookie: () => "",
        neteaseRemoteIdentity: () => ({}),
      },
    },
    { Date: { now: () => 123 }, URLSearchParams },
  );
  assert.ok(requestHandler);

  const makeRequest = (timestamp: number) =>
    requestHandler!({
      headers: { has: () => true, set: () => {} },
      params: { timestamp },
      hiddenBar: true,
    });
  const first = makeRequest(123).params.timestamp;
  const second = makeRequest(123).params.timestamp;
  assert.equal(first % 2048, second % 2048);
  assert.equal(first % 2, 0, "the renderer uses an even timestamp namespace");
  assert.equal(second - first, 2048, "same-millisecond calls must still have unique URLs");
});

const musicTypes = sourceModule("src/store/musicTypes.ts", {});
const playlistOrder = sourceModule("src/utils/library/playlistOrder.ts", {});
const soundTypes = sourceModule("src/utils/AudioContext/sound/types.ts", {});
const keyOf = (identity: any) =>
  identity ? `${identity.provider}:${identity.id ?? identity.path}` : null;
const identities = (ids: number[]) => ids.map((id) => ({ provider: "netease", id: String(id) }));

function queueEnvironment(native = true) {
  const group = reactive({
    isInRoom: false,
    isMultiRoom: false,
    canSkipMulti: false,
    skips: 0,
    ends: 0,
    skipMultiSong() {
      this.skips++;
    },
    finishMultiTrack() {
      this.ends++;
    },
  });
  let music: any;
  const autoMixCancels: unknown[] = [];
  let publisher: any;
  let shuffleDraws = 0;
  const math = Object.assign(Object.create(Math), {
    random: () => {
      shuffleDraws++;
      return 0.25;
    },
  });
  const window: any = {};
  const activeSound: { value: any } = { value: undefined };
  let revision: any;
  let revisionObserver: any = null;
  const storage = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  };
  class NativeRustSound {
    kind = "backend";
    manifests: any[] = [];
    /** Hand out tickets, acknowledged by an event whose `ack` reaches the command's number. */
    tickets = false;
    isDestroyed() {
      return false;
    }
    setNativePlannerEnabled() {}
    setNativeManifest(manifest: any) {
      this.manifests.push(manifest);
      const sent = this.manifests.length;
      return this.tickets ? { acknowledgedBy: (meta: any) => meta.ack >= sent } : null;
    }
  }
  const load = sourceGraph(
    /^@\/store\/(musicData$|music\/(?!state|preload|personalFm|likes))/,
    {
      pinia: { defineStore: (_id: string, options: any) => options },
      vue: { nextTick },
      "@/store/musicTypes": musicTypes,
      "@/store/music/personalFm": { followFmPlayState() {}, setPersonalFmMode() {} },
      "@/store/music/preload": { preloadUpcomingSongs() {}, hintUpcomingSongs() {} },
      "@/locale": { tGlobal: (key: string) => key },
      "@/utils/tauri/core/runtime": { isTauri: () => native },
      "@/utils/AudioContext/sound/types": soundTypes,
      "@/utils/AudioContext/sound/SoundManager": {
        activeSound,
        SoundManager: { unload: () => (activeSound.value = undefined) },
      },
      "@gmplayer/audio-protocol/identity": { trackIdentityKey: keyOf },
      "@/utils/tauri/core/nativeLog": { logNative() {} },
      "@/utils/library/playlistOrder": playlistOrder,
      "@/utils/AudioContext/native/NativeManifestRevision": {
        setOrderBase: (generation: number) => revision.setOrderBase(generation),
      },
      "@/utils/rawEntry": {
        asRawEntries: (songs: any[]) => songs.slice(),
        asRawEntry: (song: any) => song,
      },
      "@/store/playbackEngine": {
        playbackEngine: {
          multiRoom: () => (group.isMultiRoom ? group : null),
          requestNativeReshuffle: () => publisher.requestNativeReshuffle(),
          clearNativeManifest: () => publisher.clearNativeManifest(),
          publishNativeManifest: (...args: any[]) => publisher.publishNativeManifest(...args),
          queueNativeOrderEdit: (...args: any[]) => publisher.queueNativeOrderEdit(...args),
          publishSessionControls() {},
          cancelNativeQueuePrefill() {},
          getAutoMixEngine: () => ({
            isHandoffActive: () => false,
            isCrossfading: () => false,
            cancelIfHeadingFor: (songId: unknown) => {
              autoMixCancels.push(songId);
              return false;
            },
          }),
          stopActiveSound() {},
        },
      },
    },
    { window, Math: math, $message: { info() {}, success() {} } },
  );
  const storeOptions = load("@/store/musicData").default;
  function restore(saved?: any) {
    music?.$dispose();
    const useStore = defineStore("musicData-lifecycle", {
      ...storeOptions,
      state: () => ({
        persistData: reactive(saved ?? musicTypes.createDefaultPersistData()),
        playingSongId: saved?.playlists?.[saved.playSongIndex]?.id ?? 1,
      }),
    });
    music = useStore(createPinia());
    music.checkpointPlaySongTime = () => {};
    music.resetPlaySongTime = () => {};
    music.resetSongLyricState = () => {};
    revision = sourceModule(
      "src/utils/AudioContext/native/NativeManifestRevision.ts",
      {},
      { localStorage },
    );
    publisher = sourceModule(
      "src/utils/AudioContext/native/NativeManifestPublisher.ts",
      {
        vue: { toRaw },
        "@/utils/tauri/core/runtime": { isTauri: () => native },
        "@/store/musicTypes": musicTypes,
        "@/utils/AudioContext/sound/backend/signals": {
          setPlannerRevisionObserver: (observer: any) => (revisionObserver = observer),
        },
        "@/utils/AudioContext/sound/types": soundTypes,
        "@/store/musicData": { __esModule: true, default: () => music },
        "@/store/listenTogether": { __esModule: true, default: () => group },
        "@gmplayer/audio-protocol/identity": { trackIdentityKey: keyOf, identityForSong },
        "@/utils/tauri/core/nativeLog": { logNative() {} },
        "./NativeManifestRevision": revision,
        "./manifestEntries": sourceModule("src/utils/AudioContext/native/manifestEntries.ts", {
          "@gmplayer/audio-protocol/identity": { identityForSong },
        }),
        "../sound/SoundManager": { activeSound },
      },
      { window },
    );
    return music;
  }
  restore();
  return {
    restore,
    group,
    get music() {
      return music;
    },
    get publisher() {
      return publisher;
    },
    get shuffleDraws() {
      return shuffleDraws;
    },
    autoMixCancels,
    restoreOrder: () => load("@/store/music/order").restoreQueueOrder(music),
    /** A planner status from the backend, as `NativeRustSound` forwards it. */
    plannerStatus(manifestRevision: number, ack: number) {
      revisionObserver?.(manifestRevision, { ack });
    },
    attach() {
      activeSound.value = new NativeRustSound();
      return activeSound.value;
    },
  };
}

test("group rooms block local queue edits, automatic ends never request a skip", async () => {
  const env = queueEnvironment();
  const { music, group } = env;
  music.setPlaylists([{ id: 1 }, { id: 2 }, { id: 3 }]);
  await nextTick();
  const sound = env.attach();
  group.isInRoom = group.isMultiRoom = true;
  music.setPlaylists([{ id: 55 }]);
  music.addSongToPlaylists({ id: 56 });
  music.addSongToNext({ id: 57 });
  music.selectPlaySongByIndex(1);
  music.setPlaySongMode("random");
  assert.equal(music.getPlaySongMode, "normal");
  assert.equal(music.clearPlaylists(), false);
  assert.equal(music.moveSong(1, 2), false);
  assert.equal(music.clearUpcoming(), false);
  assert.equal(music.removeSong(2), false);
  assert.equal(music.setPlaySongIndex("prev"), false);
  assert.equal(music.setPlaySongIndex("next"), false);
  assert.equal(group.skips, 0);
  group.canSkipMulti = true;
  music.setPlaySongIndex("next", "ended");
  assert.equal(group.ends, 1);
  assert.equal(group.skips, 0);
  music.setPlaySongIndex("next");
  assert.equal(group.skips, 1);
  assert.deepEqual(
    Array.from(music.getPlaylists, (s: any) => s.id),
    [1, 2, 3],
  );
  env.publisher.publishNativeManifest({ force: true });
  await nextTick();
  assert.equal(sound.manifests.length, 0);
  group.isInRoom = group.isMultiRoom = false;
  env.publisher.publishNativeManifest();
  await nextTick();
  assert.equal(sound.manifests.length, 1);
});

function persistModule(window: any) {
  return sourceModule(
    "src/store/musicPersistedData.ts",
    {
      pinia: { defineStore: (_id: string, setup: any) => setup },
      vue: { isReactive, reactive, watch, toRaw },
      "throttle-debounce": require("throttle-debounce"),
      "./musicTypes": musicTypes,
      "@/utils/rawEntry": { asRawEntry: (song: any) => song },
    },
    { window: { addEventListener() {}, ...window }, document: { addEventListener() {} } },
  );
}

async function hydrateQueue(saved: any) {
  const scope = effectScope();
  const mod = persistModule({
    localStorage: { getItem: () => JSON.stringify({ persistData: saved }) },
  });
  await mod.loadMusicPersist();
  const store = scope.run(() => mod.default());
  scope.stop();
  return store.persistData;
}

function randomQueue() {
  return {
    ...musicTypes.createDefaultPersistData(),
    playSongMode: "random",
    playlists: [3, 1, 4, 2].map((id) => ({ id, name: String(id) })),
    preShuffleOrder: [1, 2, 3, 4],
    shuffleState: { id: "saved-pass", applied: true },
  };
}

test("natural order preserves stable ranks, duplicate occurrences and additions", () => {
  let random = 17;
  const next = () => (random = (Math.imul(random, 1664525) + 1013904223) >>> 0);
  for (let scenario = 0; scenario < 250; scenario++) {
    const snapshot = Array.from({ length: next() % 50 }, () => next() % 25);
    const list = Array.from({ length: next() % 80 }, (_, occurrence) => ({
      id: next() % 30,
      occurrence,
    }));
    const original = list.slice();
    const rank = new Map<number, number>();
    snapshot.forEach((id, index) => {
      if (!rank.has(id)) rank.set(id, index);
    });
    const expected = list
      .slice()
      .sort((a, b) => (rank.get(a.id) ?? snapshot.length) - (rank.get(b.id) ?? snapshot.length));
    const actual = playlistOrder.naturalQueueOrder(list, snapshot);
    assert.deepEqual(
      Array.from(actual, (index: number) => list[index]),
      expected,
    );
    assert.deepEqual(list, original, "restoring the order must not mutate the live queue");
  }
});

test("natural order is cached across cursor changes and invalidated by list or origin edits", () => {
  const env = queueEnvironment();
  env.restore(randomQueue());
  const first = env.music.getNaturalPlaylistOrder;
  const ids = (order: number[]) =>
    Array.from(order, (index) => env.music.persistData.playlists[index].id);
  assert.deepEqual(ids(first), [1, 2, 3, 4]);
  env.music.persistData.playSongIndex = 2;
  assert.equal(env.music.getNaturalPlaylistOrder, first);
  env.music.persistData.shuffleState = { id: "another-pass", applied: true };
  assert.equal(env.music.getNaturalPlaylistOrder, first);
  env.music.persistData.playlists.push({ id: 5, name: "5" });
  const added = env.music.getNaturalPlaylistOrder;
  assert.notEqual(added, first);
  assert.deepEqual(ids(added), [1, 2, 3, 4, 5]);
  env.music.persistData.preShuffleOrder = [4, 3, 2, 1];
  assert.notEqual(env.music.getNaturalPlaylistOrder, added);
  assert.deepEqual(ids(env.music.getNaturalPlaylistOrder), [4, 3, 2, 1, 5]);
  const beforeMirror = env.music.getNaturalPlaylistOrder;
  env.music.persistData.playlists.reverse();
  assert.notEqual(env.music.getNaturalPlaylistOrder, beforeMirror);
  assert.deepEqual(ids(env.music.getNaturalPlaylistOrder), [4, 3, 2, 1, 5]);
});

test("an applied shuffle survives repeated hydrate and startup without reshuffling", async () => {
  const env = queueEnvironment();
  let saved = randomQueue();
  for (let boot = 0; boot < 3; boot++) {
    env.restore(JSON.parse(JSON.stringify(saved)));
    const sound = env.attach();
    env.music.ensureShuffledInRandomMode();
    env.publisher.publishNativeManifest();
    await Promise.resolve();
    assert.equal(sound.manifests.length, 1);
    assert.equal(sound.manifests[0].reshuffle, false);
    assert.equal(sound.manifests[0].shuffle.id, "saved-pass");
    assert.deepEqual(
      Array.from(env.music.persistData.playlists, (s: any) => s.id),
      [3, 1, 4, 2],
    );
    saved = JSON.parse(JSON.stringify(env.music.persistData));
  }
});

test("a pending shuffle keeps its id across retries and reload; only its answer completes it", async () => {
  const env = queueEnvironment();
  env.restore(randomQueue());
  env.publisher.requestNativeReshuffle();
  const id = env.music.persistData.shuffleState.id;
  const sound = env.attach();
  await Promise.resolve();
  env.publisher.publishNativeManifest({ force: true });
  await Promise.resolve();
  assert.equal(sound.manifests.length, 2);
  assert.equal(sound.manifests[0].shuffle.id, id);
  assert.equal(sound.manifests[1].shuffle.id, id);
  env.restore(JSON.parse(JSON.stringify(env.music.persistData)));
  env.attach();
  env.music.ensureShuffledInRandomMode();
  assert.equal(env.music.persistData.shuffleState.id, id);
  env.music.adoptBackendQueueOrder(identities([1, 2, 3, 4]), 100, { shuffleId: "old-request" });
  assert.equal(env.music.persistData.shuffleState.applied, false);
  assert.equal(env.music.persistData.playlists[0].id, 3);
  const selected: number[] = [];
  const stop = watch(
    () => env.music.getPlaySongData.id,
    (id) => selected.push(id),
    { flush: "sync" },
  );
  env.music.adoptBackendQueueOrder(identities([1, 2, 3, 4]), 101, { shuffleId: id });
  assert.deepEqual(selected, [], "mirroring must not trigger a track load");
  assert.equal(env.music.getPlaySongData.id, 3);
  assert.equal(env.music.persistData.shuffleState.applied, true);
  env.music.ensureShuffledInRandomMode();
  assert.equal(env.music.persistData.shuffleState.id, id);
  stop();
  await Promise.resolve();
});

test("an unchanged permutation still completes its transaction", () => {
  const env = queueEnvironment();
  env.restore(randomQueue());
  env.music.persistData.shuffleState = { id: "pending", applied: false };
  assert.equal(
    env.music.adoptBackendQueueOrder(identities([3, 1, 4, 2]), 1, { shuffleId: "pending" }),
    false,
  );
  assert.equal(env.music.persistData.shuffleState.applied, true);
});

test("play next on a queued song publishes the edit on the mirrored order's generation", async () => {
  const env = queueEnvironment();
  env.restore(randomQueue());
  const sound = env.attach();
  env.music.checkpointPlaySongTime = () => {};
  env.music.adoptBackendQueueOrder(identities([3, 1, 4, 2]), 1, {
    shuffleId: "saved-pass",
    orderGeneration: 3,
  });
  env.music.addSongToNext({ id: 2, name: "2" });
  await Promise.resolve();
  const published = sound.manifests.at(-1);
  assert.equal(published.orderBase, 3);
  // Replayed by the backend if a reshuffle overtook this list.
  assert.deepEqual(JSON.parse(JSON.stringify(published.orderEdits)), [
    { identity: { provider: "netease", id: "2" }, after: { provider: "netease", id: "3" } },
  ]);
  assert.deepEqual(
    Array.from(published.entries, (entry: any) => Number(entry.identity.id)),
    [3, 2, 1, 4],
  );
});

test("clear keeps the song a crossfade is playing into, and the playing row never changes", () => {
  const env = queueEnvironment();
  const queue = (playSongIndex: number) => ({
    ...musicTypes.createDefaultPersistData(),
    playlists: [1, 2, 3, 4].map((id) => ({ id, name: String(id) })),
    playSongIndex,
  });
  const ids = () => env.music.persistData.playlists.map((song: any) => song.id);

  env.restore(queue(0));
  env.music.autoMixState = { phase: "idle", incomingSongId: null };
  assert.equal(env.music.clearUpcoming(), true);
  assert.deepEqual(ids(), [1]);

  env.restore(queue(0));
  env.music.autoMixState = { phase: "crossfading", incomingSongId: 2 };
  assert.equal(env.music.clearUpcoming(), true);
  assert.deepEqual(ids(), [1, 2]);
  assert.equal(env.music.persistData.playSongIndex, 0);
  assert.equal(env.music.clearUpcoming(), false, "nothing left to clear");

  // Past the end the mix wraps to the first row.
  env.restore(queue(3));
  env.music.autoMixState = { phase: "crossfading", incomingSongId: 1 };
  const seen: number[] = [];
  const stop = watch(
    () => env.music.persistData.playlists[env.music.persistData.playSongIndex]?.id,
    (id) => seen.push(id),
    { flush: "sync" },
  );
  env.music.clearUpcoming();
  stop();
  assert.deepEqual(ids(), [4, 1]);
  assert.deepEqual(seen, [], "Player's watcher would take a change of row for a song switch");
});

test("a cursor-only publish names the held entries, and resends them once the backend refuses", async () => {
  const env = queueEnvironment();
  env.restore(randomQueue());
  const sound = env.attach();
  sound.tickets = true;
  env.publisher.publishNativeManifest();
  await Promise.resolve();
  const full = sound.manifests.at(-1);
  assert.equal(full.entries.length, 4);
  assert.equal(full.naturalOrder.length, 4);
  assert.equal(full.entriesFrom, null);

  env.music.playingSongId = 4;
  env.publisher.publishNativeManifest();
  await Promise.resolve();
  const reused = sound.manifests.at(-1);
  assert.equal(reused.entriesFrom, full.revision);
  assert.equal(reused.entries.length, 0);
  assert.equal(reused.naturalOrder.length, 0);
  assert.equal(Number(reused.cursorIdentity.id), 4);
  assert.equal(reused.cursorIndex, 2);

  // A status from before that publish was taken up says nothing about it.
  env.plannerStatus(full.revision, 1);
  await Promise.resolve();
  assert.equal(sound.manifests.length, 2);
  // One that acknowledges it without installing it: the backend lost the entries.
  env.plannerStatus(0, 2);
  await Promise.resolve();
  const resent = sound.manifests.at(-1);
  assert.equal(sound.manifests.length, 3);
  assert.equal(resent.entriesFrom, null);
  assert.equal(resent.entries.length, 4);

  // A replaced row (a title that arrived late) is new metadata: it goes as an addition.
  env.music.persistData.playlists[1] = { id: 1, name: "one" };
  env.music.playingSongId = 3;
  env.publisher.publishNativeManifest();
  await Promise.resolve();
  const replaced = sound.manifests.at(-1);
  assert.equal(replaced.entriesFrom, resent.revision);
  assert.deepEqual(Array.from(replaced.entryRows), [0, 0, -1, 1, 2, 2, 3, 3]);
  assert.deepEqual(
    Array.from(replaced.entries, (entry: any) => entry.title),
    ["one"],
  );
});

/** What the backend's `ManifestStore::fill_entries` builds from a manifest. */
function composeEntries(held: any[] | null, manifest: any): any[] | null {
  if (manifest.entriesFrom === null || manifest.entriesFrom === undefined) return manifest.entries;
  if (!held) return null;
  if (!manifest.entryRows?.length) return held;
  const entries = [];
  for (let i = 0; i < manifest.entryRows.length; i += 2) {
    const source = manifest.entryRows[i];
    const entry = source >= 0 ? held[source] : manifest.entries[-1 - source];
    if (!entry) return null;
    entries.push({ ...entry, playlistIndex: manifest.entryRows[i + 1] });
  }
  return entries;
}

test("a manifest told relative to the last one always rebuilds the full list", async () => {
  let random = 7;
  const next = (n: number) => (random = (Math.imul(random, 1664525) + 1013904223) >>> 0) % n;
  const env = queueEnvironment();
  env.restore(randomQueue());
  const sound = env.attach();
  sound.tickets = true;
  env.music.checkpointPlaySongTime = () => {};
  let fresh = 100;
  let held: any[] | null = null;
  let heldNatural: any[] = [];
  let revision = 0;
  for (let step = 0; step < 400; step++) {
    const list = env.music.persistData.playlists;
    const op = next(7);
    if (op === 0 && list.length > 2) env.music.moveSong(next(list.length), next(list.length));
    else if (op === 1) env.music.addSongToNext({ id: ++fresh, name: String(fresh) });
    else if (op === 2 && list.length > 3) {
      const index = next(list.length);
      if (index !== env.music.persistData.playSongIndex) env.music.removeSong(index);
    } else if (op === 3 && list.length) {
      const index = next(list.length);
      list[index] = { ...list[index], name: `renamed ${step}` };
    } else if (op === 4 && list.length) env.music.playingSongId = list[next(list.length)].id;
    else if (op === 5 && list.length > 1) {
      // A mirrored backend permutation.
      const order = list.slice().sort(() => next(3) - 1);
      env.music.adoptBackendQueueOrder(
        order.map((song: any) => ({ provider: "netease", id: String(song.id) })),
        999,
        { orderGeneration: step },
      );
    } else if (op === 6) list.push({ id: -step - 1, name: "unplannable" });
    env.publisher.publishNativeManifest(next(4) === 0 ? { force: true } : {});
    await Promise.resolve();
    const manifest = sound.manifests.at(-1);
    if (!manifest || manifest.revision === revision) continue;
    revision = manifest.revision;
    held = composeEntries(held, manifest);
    const relative = manifest.entriesFrom !== null && manifest.entriesFrom !== undefined;
    if (manifest.naturalOrder.length || !relative || manifest.mode !== "random") {
      heldNatural = manifest.naturalOrder;
    }
    const playlists = env.music.persistData.playlists;
    const naturalIds = env.music.persistData.preShuffleOrder.length
      ? env.music.getNaturalPlaylistOrder
          .map((i: number) => playlists[i].id)
          .filter((id: number) => id > 0)
      : [];
    assert.deepEqual(
      JSON.parse(JSON.stringify(heldNatural.map((identity: any) => Number(identity.id)))),
      JSON.parse(JSON.stringify(naturalIds)),
      `natural at step ${step}`,
    );
    const expected = env.music.persistData.playlists
      .map((song: any, index: number) => ({ song, index }))
      .filter(({ song }: any) => song.id > 0)
      .map(({ song, index }: any) => [song.id, index, song.name]);
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          held?.map((entry: any) => [Number(entry.identity.id), entry.playlistIndex, entry.title]),
        ),
      ),
      JSON.parse(JSON.stringify(expected)),
      `step ${step}`,
    );
  }
  const relative = sound.manifests.filter((m: any) => m.entriesFrom !== null).length;
  assert.ok(relative > sound.manifests.length / 2, `${relative} of ${sound.manifests.length}`);
});

test("manifest carries original identity order including local tracks, removals and additions", async () => {
  const env = queueEnvironment();
  const saved = randomQueue();
  saved.playlists = [3, -1, 1, 5].map((id) => ({
    id,
    name: String(id),
    ...(id < 0 ? { local: { uri: "/music/a.flac" } } : {}),
  }));
  saved.preShuffleOrder = [1, 2, -1, 3];
  env.restore(saved);
  const sound = env.attach();
  env.publisher.publishNativeManifest();
  await Promise.resolve();
  assert.deepEqual(JSON.parse(JSON.stringify(sound.manifests[0].naturalOrder)), [
    { provider: "netease", id: "1" },
    { provider: "local", path: "/music/a.flac" },
    { provider: "netease", id: "3" },
    { provider: "netease", id: "5" },
  ]);
  env.restoreOrder();
  assert.equal(env.music.persistData.shuffleState, null);
  assert.deepEqual(
    Array.from(env.music.persistData.playlists, (s: any) => s.id),
    [1, -1, 3, 5],
  );
});

test("removing an upcoming song asks AutoMix to drop a transition to it; the playing one does not", () => {
  const env = queueEnvironment();
  env.restore({
    ...musicTypes.createDefaultPersistData(),
    playlists: [1, 2, 3].map((id) => ({ id, name: String(id) })),
    playSongIndex: 0,
  });
  env.music.checkpointPlaySongTime = () => {};
  env.music.removeSong(1);
  assert.deepEqual(env.autoMixCancels, [2]);
  assert.deepEqual(
    Array.from(env.music.persistData.playlists, (s: any) => s.id),
    [1, 3],
  );
  env.music.removeSong(0);
  assert.deepEqual(env.autoMixCancels, [2], "deleting the playing song has its own path");
});

test("legacy persisted queues migrate to an explicit completion or pending token", async () => {
  for (const pending of [null, 42]) {
    const saved: any = randomQueue();
    delete saved.shuffleState;
    saved.pendingReshuffleRevision = pending;
    const persistData = await hydrateQueue(saved);
    assert.equal(persistData.shuffleState.applied, pending === null);
    assert.equal("pendingReshuffleRevision" in persistData, false);
  }
});

test("persistence writes the applied token and its permutation in the same snapshot", async () => {
  const saved = randomQueue();
  saved.shuffleState = { id: "landing", applied: false };
  let raw = JSON.stringify({ persistData: saved });
  const writes: string[] = [];
  const localStorage = {
    getItem: () => raw,
    setItem(_key: string, value: string) {
      raw = value;
      writes.push(value);
    },
  };
  const scope = effectScope();
  const mod = persistModule({ localStorage });
  await mod.loadMusicPersist();
  const persisted = scope.run(() => mod.default());
  const env = queueEnvironment();
  env.restore(persisted.persistData);
  env.music.adoptBackendQueueOrder(identities([1, 2, 3, 4]), 10, { shuffleId: "landing" });
  await nextTick();
  assert.equal(writes.length, 1);
  const snapshot = JSON.parse(writes[0]).persistData;
  assert.deepEqual(
    snapshot.playlists.map((song: any) => song.id),
    [1, 2, 3, 4],
  );
  assert.deepEqual(snapshot.shuffleState, { id: "landing", applied: true });
  const marker = env.music.persistData.shuffleState;
  let mutations = 0;
  const stop = watch(env.music.persistData, () => mutations++);
  for (let revision = 11; revision < 14; revision++) {
    env.music.adoptBackendQueueOrder(identities([1, 2, 3, 4]), revision, { shuffleId: "landing" });
    await nextTick();
    assert.equal(env.music.persistData.shuffleState, marker);
    assert.equal(mutations, 0, "a duplicate confirmation must not dirty persistence");
    assert.equal(writes.length, 1);
  }
  stop();
  scope.stop();
});

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

async function bootPersist(indexedDB: any, localStorage: any) {
  const scope = effectScope();
  const mod = persistModule({ localStorage, indexedDB });
  await mod.loadMusicPersist();
  const store = scope.run(() => mod.default());
  return { mod, persistData: store.persistData, stop: () => scope.stop() };
}

async function idbRecords(indexedDB: any) {
  const db: any = await new Promise((resolve, reject) => {
    const req = indexedDB.open("gmplayer-music", 1);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const out: Record<string, any> = {};
  await new Promise<void>((resolve) => {
    const tx = db.transaction("persist");
    for (const key of ["state", "queue", "history"]) {
      const req = tx.objectStore("persist").get(key);
      req.onsuccess = () =>
        (out[key] = req.result === undefined ? undefined : JSON.parse(req.result));
    }
    tx.oncomplete = () => resolve();
  });
  db.close();
  return out;
}

// IndexedDB commits after the microtask that issues the write; give it a macrotask.
// `ms` past the 400 ms persist throttle lets a second write leave its trailing edge.
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

test("the localStorage queue migrates into IndexedDB once and the legacy copy is removed", async () => {
  const idb = new IDBFactory();
  const saved: any = randomQueue();
  saved.playSongIndex = 2;
  saved.playVolume = 0.3;
  saved.playHistory = [{ id: 9, name: "9" }];
  const localStorage = memoryStorage({ musicData: JSON.stringify({ persistData: saved }) });

  const first = await bootPersist(idb, localStorage);
  first.stop();
  assert.equal(localStorage.map.has("musicData"), false);
  const records = await idbRecords(idb);
  assert.deepEqual(records.queue, saved.playlists);
  assert.deepEqual(records.history, saved.playHistory);
  assert.equal(records.state.playSongIndex, 2);
  assert.equal("playlists" in records.state, false);

  // Next launch: nothing left in localStorage, everything comes back from IndexedDB.
  const second = await bootPersist(idb, memoryStorage());
  assert.deepEqual(
    Array.from(second.persistData.playlists, (song: any) => song.id),
    [3, 1, 4, 2],
  );
  assert.equal(second.persistData.playSongIndex, 2);
  assert.equal(second.persistData.playVolume, 0.3);
  assert.deepEqual({ ...second.persistData.shuffleState }, { id: "saved-pass", applied: true });
  assert.equal(second.persistData.playHistory[0].id, 9);
  second.stop();
});

test("a localStorage queue left by a fallback session wins over an older IndexedDB copy", async () => {
  const idb = new IDBFactory();
  const older = await bootPersist(
    idb,
    memoryStorage({
      musicData: JSON.stringify({ persistData: { ...randomQueue(), playSongIndex: 0 } }),
    }),
  );
  older.stop();
  const newer = { ...randomQueue(), playlists: [{ id: 7, name: "7" }], playSongIndex: 0 };
  const localStorage = memoryStorage({ musicData: JSON.stringify({ persistData: newer }) });
  const boot = await bootPersist(idb, localStorage);
  assert.deepEqual(
    Array.from(boot.persistData.playlists, (song: any) => song.id),
    [7],
  );
  assert.deepEqual((await idbRecords(idb)).queue, newer.playlists);
  assert.equal(localStorage.map.has("musicData"), false);
  boot.stop();
});

test("without IndexedDB the queue stays in localStorage and keeps being written there", async () => {
  const saved = randomQueue();
  const localStorage = memoryStorage({ musicData: JSON.stringify({ persistData: saved }) });
  const boot = await bootPersist(undefined, localStorage);
  assert.equal(boot.persistData.playlists.length, 4);
  boot.persistData.playVolume = 0.1;
  await nextTick();
  await settle();
  assert.equal(JSON.parse(localStorage.map.get("musicData")!).persistData.playVolume, 0.1);
  boot.stop();
});

test("a volume change rewrites only the small record; a reorder lands with its token", async () => {
  const idb = new IDBFactory();
  const seeded = await bootPersist(
    idb,
    memoryStorage({
      musicData: JSON.stringify({
        persistData: { ...randomQueue(), shuffleState: { id: "landing", applied: false } },
      }),
    }),
  );
  seeded.stop();
  const boot = await bootPersist(idb, memoryStorage());
  const realPut = IDBObjectStore.prototype.put;
  const puts: string[] = [];
  IDBObjectStore.prototype.put = function (value: any, key: any) {
    puts.push(key);
    return realPut.call(this, value, key);
  };
  try {
    boot.persistData.playVolume = 0.2;
    await nextTick();
    await settle();
    assert.deepEqual(puts, ["state"]);

    puts.length = 0;
    const env = queueEnvironment();
    env.restore(boot.persistData);
    env.music.adoptBackendQueueOrder(identities([1, 2, 3, 4]), 10, { shuffleId: "landing" });
    await nextTick();
    await settle(450);
    assert.deepEqual(puts.sort(), ["queue", "state"], "queue and its token share one transaction");
    const records = await idbRecords(idb);
    assert.deepEqual(
      records.queue.map((song: any) => song.id),
      [1, 2, 3, 4],
    );
    assert.deepEqual(records.state.shuffleState, { id: "landing", applied: true });
    assert.equal(records.state.playVolume, 0.2);

    // A scalar touched before the list in the same tick must not leave on its own.
    await settle(450);
    puts.length = 0;
    boot.persistData.playSongIndex = 1;
    boot.persistData.playlists = [
      { id: 5, name: "5" },
      { id: 6, name: "6" },
    ];
    await nextTick();
    await settle();
    assert.deepEqual(puts.sort(), ["queue", "state"]);
    const after = await idbRecords(idb);
    assert.equal(after.state.playSongIndex, 1);
    assert.deepEqual(
      after.queue.map((song: any) => song.id),
      [5, 6],
    );
  } finally {
    IDBObjectStore.prototype.put = realPut;
    boot.stop();
  }
});

// The watchers read a list as one thing, not entry by entry: each way of changing one must count.
test("every kind of change to the persisted data is written", async () => {
  const edits: Record<string, (data: any) => void> = {
    "queue push": (data) => data.playlists.push({ id: 5, name: "5" }),
    "queue splice": (data) => data.playlists.splice(1, 2),
    "queue entry replaced": (data) => (data.playlists[2] = { id: 6, name: "6" }),
    "queue reversed": (data) => data.playlists.reverse(),
    "queue emptied": (data) => (data.playlists.length = 0),
    "queue replaced": (data) => (data.playlists = [{ id: 7, name: "7" }]),
    "history unshift": (data) => data.playHistory.unshift({ id: 8, name: "8" }),
    "first like": (data) => data.likeList.push(9),
    "natural order entry": (data) => (data.preShuffleOrder[0] = 4),
    scalar: (data) => (data.playVolume = 0.1),
    "nested scalar": (data) => (data.playSongTime.currentTime = 12),
    "nested scalar of a restored object": (data) => (data.shuffleState.applied = false),
    "new key in an object": (data) => (data.personalFmData.id = 3),
  };
  await Promise.all(
    Object.entries(edits).map(async ([name, edit]) => {
      const idb = new IDBFactory();
      const boot = await bootPersist(
        idb,
        memoryStorage({ musicData: JSON.stringify({ persistData: randomQueue() }) }),
      );
      edit(boot.persistData);
      await nextTick();
      await settle();
      const { playlists, playHistory, ...state } = JSON.parse(JSON.stringify(boot.persistData));
      const saved = await idbRecords(idb);
      assert.deepEqual(saved, { state, queue: playlists, history: playHistory }, name);
      boot.stop();
    }),
  );
});

test("a flush commits a same-tick change inside the throttle window before it resolves", async () => {
  const idb = new IDBFactory();
  const seeded = await bootPersist(
    idb,
    memoryStorage({
      musicData: JSON.stringify({ persistData: randomQueue() }),
    }),
  );
  seeded.stop();
  const boot = await bootPersist(idb, memoryStorage());
  // Take the throttle's leading edge so the next ordinary write would wait 400 ms.
  boot.persistData.playVolume = 0.4;
  await nextTick();
  await settle();
  // As at exit: a checkpoint and a queue edit, then the flush in the same tick.
  boot.persistData.playSongIndex = 3;
  boot.persistData.playlists = [{ id: 8, name: "8" }];
  await boot.mod.flushMusicPersist();
  const records = await idbRecords(idb);
  assert.equal(records.state.playSongIndex, 3);
  assert.deepEqual(
    records.queue.map((song: any) => song.id),
    [8],
  );
  boot.stop();
});

test("a store instance without a preloaded snapshot never overwrites the saved queue", async () => {
  const idb = new IDBFactory();
  const seeded = await bootPersist(
    idb,
    memoryStorage({
      musicData: JSON.stringify({ persistData: randomQueue() }),
    }),
  );
  seeded.stop();
  const scope = effectScope();
  const mod = persistModule({ localStorage: memoryStorage(), indexedDB: idb });
  const store = scope.run(() => mod.default());
  store.persistData.playlists = [];
  await nextTick();
  await settle();
  assert.equal((await idbRecords(idb)).queue.length, 4);
  scope.stop();
});

test("web shuffle also records completion and clears it when restoring order", () => {
  const env = queueEnvironment(false);
  env.music.persistData.playSongMode = "random";
  env.music.setPlaylists([1, 2, 3, 4].map((id) => ({ id, name: String(id) })));
  assert.equal(env.music.persistData.shuffleState.applied, true);
  const id = env.music.persistData.shuffleState.id;
  env.music.ensureShuffledInRandomMode();
  assert.equal(env.music.persistData.shuffleState.id, id);
  env.restoreOrder();
  assert.equal(env.music.persistData.shuffleState, null);
  assert.deepEqual(
    Array.from(env.music.persistData.playlists, (s: any) => s.id),
    [1, 2, 3, 4],
  );
});

test("web mode changes pin the playing track and restore natural order without native IPC", async () => {
  const env = queueEnvironment(false);
  const saved = randomQueue();
  saved.playSongMode = "normal";
  saved.playlists = [1, 2, 3, 4].map((id) => ({ id, name: String(id) }));
  saved.playSongIndex = 2;
  saved.preShuffleOrder = [];
  saved.shuffleState = null;
  env.restore(saved);
  const sound = env.attach();
  const changedTracks: number[] = [];
  const stop = watch(
    () => env.music.getPlaySongData.id,
    (id) => changedTracks.push(id),
    { flush: "sync" },
  );
  env.music.setPlaySongMode("random");
  assert.equal(env.music.getPlaySongData.id, 3);
  assert.equal(env.music.persistData.playSongIndex, 0);
  assert.equal(env.music.persistData.shuffleState.applied, true);
  assert.equal(env.shuffleDraws, 3);
  const marker = env.music.persistData.shuffleState;
  env.music.setPlaySongMode("random");
  assert.equal(env.shuffleDraws, 3);
  assert.equal(env.music.persistData.shuffleState, marker);
  env.music.setPlaySongMode("single");
  assert.equal(env.music.persistData.shuffleState, null);
  assert.deepEqual(
    Array.from(env.music.persistData.playlists, (song: any) => song.id),
    [1, 2, 3, 4],
  );
  assert.equal(env.music.getPlaySongData.id, 3);
  env.music.setPlaySongMode("normal");
  assert.equal(env.shuffleDraws, 3);
  assert.deepEqual(changedTracks, []);
  await Promise.resolve();
  assert.equal(sound.manifests.length, 0);
  stop();
});

test("web refresh keeps a completed permutation, cursor and token across repeated hydrates", async () => {
  const env = queueEnvironment(false);
  const saved = randomQueue();
  saved.playSongIndex = 2;
  for (let boot = 0; boot < 3; boot++) {
    env.restore(await hydrateQueue(JSON.parse(JSON.stringify(saved))));
    env.music.ensureShuffledInRandomMode();
    assert.equal(env.shuffleDraws, 0);
    assert.equal(env.music.getPlaySongData.id, 4);
    assert.equal(env.music.persistData.playSongIndex, 2);
    assert.equal(env.music.persistData.shuffleState.id, "saved-pass");
    assert.deepEqual(
      Array.from(env.music.persistData.playlists, (song: any) => song.id),
      [3, 1, 4, 2],
    );
  }
});

test("web migration preserves an already shuffled legacy queue without drawing again", async () => {
  const env = queueEnvironment(false);
  const saved: any = randomQueue();
  delete saved.shuffleState;
  env.restore(await hydrateQueue(saved));
  env.music.ensureShuffledInRandomMode();
  assert.equal(env.shuffleDraws, 0);
  assert.equal(env.music.persistData.shuffleState.applied, true);
  assert.deepEqual(
    Array.from(env.music.persistData.playlists, (song: any) => song.id),
    [3, 1, 4, 2],
  );
  env.music.setPlaySongMode("normal");
  assert.deepEqual(
    Array.from(env.music.persistData.playlists, (song: any) => song.id),
    [1, 2, 3, 4],
  );
});

test("web startup upgrades an unshuffled legacy queue once and pins the playing track", async () => {
  const env = queueEnvironment(false);
  const saved: any = randomQueue();
  delete saved.shuffleState;
  saved.playlists = [1, 2, 3, 4].map((id) => ({ id, name: String(id) }));
  saved.playSongIndex = 2;
  saved.preShuffleOrder = [];
  env.restore(await hydrateQueue(saved));
  env.music.ensureShuffledInRandomMode();
  assert.equal(env.shuffleDraws, 3);
  assert.equal(env.music.getPlaySongData.id, 3);
  assert.equal(env.music.persistData.shuffleState.applied, true);
  const completed = JSON.parse(JSON.stringify(env.music.persistData));
  env.restore(await hydrateQueue(completed));
  env.music.ensureShuffledInRandomMode();
  assert.equal(env.shuffleDraws, 3);
  assert.equal(env.music.persistData.shuffleState.id, completed.shuffleState.id);
  assert.deepEqual(
    Array.from(env.music.persistData.playlists, (song: any) => song.id),
    completed.playlists.map((song: any) => song.id),
  );
});

test("web completes a persisted pending shuffle locally and retains its original order", async () => {
  for (const legacy of [false, true]) {
    const env = queueEnvironment(false);
    const saved: any = randomQueue();
    if (legacy) {
      delete saved.shuffleState;
      saved.pendingReshuffleRevision = 42;
    } else saved.shuffleState = { id: "native-pending", applied: false };
    env.restore(await hydrateQueue(saved));
    const playing = env.music.getPlaySongData.id;
    env.music.ensureShuffledInRandomMode();
    assert.equal(env.shuffleDraws, 3);
    assert.equal(env.music.getPlaySongData.id, playing);
    assert.equal(env.music.persistData.shuffleState.applied, true);
    env.music.ensureShuffledInRandomMode();
    assert.equal(env.shuffleDraws, 3);
    env.music.setPlaySongMode("normal");
    assert.deepEqual(
      Array.from(env.music.persistData.playlists, (song: any) => song.id),
      [1, 2, 3, 4],
    );
  }
});

test("web replacing a random playlist starts a new completed shuffle", () => {
  const env = queueEnvironment(false);
  env.restore(randomQueue());
  env.music.setPlaylists([5, 6, 7, 8].map((id) => ({ id, name: String(id) })));
  assert.equal(env.shuffleDraws, 3);
  assert.equal(env.music.persistData.shuffleState.applied, true);
  assert.notEqual(env.music.persistData.shuffleState.id, "saved-pass");
  assert.deepEqual(Array.from(env.music.persistData.preShuffleOrder), [5, 6, 7, 8]);
  env.music.setPlaySongMode("normal");
  assert.deepEqual(
    Array.from(env.music.persistData.playlists, (song: any) => song.id),
    [5, 6, 7, 8],
  );
});

test("adopting an empty room list fully tears down the sound and queue on both platforms", () => {
  for (const native of [true, false]) {
    const env = queueEnvironment(native);
    const music = env.restore(randomQueue());
    const sound = env.attach();
    const cleared: string[] = [];
    sound.clearNativeManifest = () => cleared.push("manifest");
    sound.clearPlaybackQueue = () => cleared.push("queue");
    music.resetPlaySongTime = () => cleared.push("time");
    music.resetSongLyricState = () => cleared.push("lyrics");
    music.playState = true;
    music.isLoadingSong = true;
    music.loadingStage = "resolving";
    assert.equal(music.adoptSharedPlaylist([]), true);
    assert.deepEqual(cleared, [...(native ? ["manifest"] : []), "queue", "time", "lyrics"]);
    assert.equal(music.persistData.playlists.length, 0);
    assert.equal(music.persistData.preShuffleOrder.length, 0);
    assert.equal(music.persistData.playSongIndex, 0);
    assert.equal(music.playingSongId, null);
    assert.equal(music.playState, false);
    assert.equal(music.isLoadingSong, false);
    assert.equal(music.loadingStage, "idle");
    env.restore();
  }
});

test("web empty and single-track queues do not start unnecessary shuffles", () => {
  for (const ids of [[], [1]]) {
    const env = queueEnvironment(false);
    env.music.persistData.playlists = ids.map((id) => ({ id, name: String(id) }));
    env.music.setPlaySongMode("random");
    env.music.ensureShuffledInRandomMode();
    assert.equal(env.shuffleDraws, 0);
    assert.equal(env.music.persistData.shuffleState, null);
    env.music.setPlaySongMode("normal");
    assert.deepEqual(
      Array.from(env.music.persistData.playlists, (song: any) => song.id),
      ids,
    );
  }
});

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function transportEnvironment() {
  const handshake = deferred();
  const channels: any[] = [];
  const sent: any[] = [];
  const failures = new Map<number, Error>();
  const transportModule = sourceModule(
    "src/utils/tauri/audio/transport/tauri.ts",
    {
      "@tauri-apps/api/core": {
        Channel: class {
          constructor() {
            channels.push(this);
          }
        },
        invoke: () => handshake.promise,
      },
      "../bridge": {
        sendAudioCommand: (envelope: any) => {
          sent.push(envelope);
          const failure = failures.get(envelope.cmd);
          return failure ? Promise.reject(failure) : Promise.resolve();
        },
      },
      "../../core/nativeLog": { logNative() {} },
      "@gmplayer/audio-protocol/ticket": sourceModule("packages/audio-protocol/src/ticket.ts", {}),
      "@gmplayer/audio-protocol/playIntent": sourceModule(
        "packages/audio-protocol/src/playIntent.ts",
        {},
      ),
    },
    {
      requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
      cancelAnimationFrame: clearTimeout,
      atob,
    },
  );
  /** What the backend's bus would put on the channel. */
  const envelope = (seq: number, data: any, ack = 0, epoch = 0) => ({ seq, epoch, ack, data });
  const hello = (seq: number, ack = 0, bootId = 0) =>
    envelope(seq, { type: "hello", data: { bootId, snapshot: { hasTrack: false } } }, ack);
  return {
    transport: transportModule.createTauriAudioBackendTransport(),
    handshake,
    channels,
    sent,
    failures,
    envelope,
    hello,
  };
}

const pause = { type: "playStatus", data: { isPlaying: false } };

test("only the latest spectrum is decoded, from bytes of its own peak", async () => {
  const env = transportEnvironment();
  const frames: any[] = [];
  env.transport.subscribe((event: any) => {
    if (event.type === "analysisFrame") frames.push(event.data);
  });
  const connected = env.transport.connect();
  env.handshake.resolve();
  const { onmessage } = env.channels[0];
  onmessage(env.hello(1));
  await connected;
  const wire = (fft: any, bins: any) => onmessage(env.envelope(0, { data: { fft, bins } }));
  wire({ peak: 9, bytes: "////" }, null);
  // Bytes 0, 128 and 255, as `a_spectrum_crosses_as_bytes_of_its_own_peak` in bus.rs has them.
  wire({ peak: 510, bytes: "AID/" }, [3, 4]);
  await settle();
  assert.equal(frames.length, 1);
  assert.deepEqual(Array.from(frames[0].fft), [0, 256, 510]);
  assert.deepEqual(frames[0].bins, [3, 4]);
  wire(null, [5, 6]);
  await settle();
  assert.equal(frames[1].fft, null);
});

test("session-control subscribers install before the transport is connected", async () => {
  const env = transportEnvironment();
  const backendEvents = sourceModule("src/utils/tauri/audio/backendEvents.ts", {
    "../core/runtime": { isTauri: () => true },
    "../core/nativeLog": { logNative() {} },
    "./transport": { getAudioBackendTransport: () => env.transport },
  });
  const controls = sourceModule("src/utils/AudioContext/native/NativeSessionControlsSync.ts", {
    "@/utils/tauri/core/runtime": { isTauri: () => true },
    "@/utils/tauri/audio/backendEvents": backendEvents,
  });
  const drop = controls.installSessionControlsSubscriber();
  assert.equal(typeof drop, "function");
  const connected = env.transport.connect();
  env.handshake.resolve();
  env.channels[0].onmessage(env.hello(1));
  await connected;
  drop();
});

test("a backend mode nobody has stated yet is not adopted", () => {
  const handlers = new Map<string, Function>();
  const adopted: string[] = [];
  const music = {
    playingSongId: null,
    getPlaySongData: null,
    adoptPlaySongMode: (mode: string) => adopted.push(mode),
  };
  const controls = sourceModule("src/utils/AudioContext/native/NativeSessionControlsSync.ts", {
    "@/utils/tauri/core/runtime": { isTauri: () => true },
    "@/utils/tauri/audio/backendEvents": {
      onBackendEvent: (type: string, handler: Function) => {
        handlers.set(type, handler);
        return () => {};
      },
    },
    "@/store/musicData": { __esModule: true, default: () => music },
    "./NativeManifestPublisher": { publishNativeManifest() {} },
  });
  controls.installSessionControlsSubscriber();
  const emit = (playModeKnown: boolean) =>
    handlers.get("sessionControlsChanged")!({
      data: {
        controls: { playMode: "normal", favourite: false, canFavourite: false, playModeKnown },
      },
    });

  // A fresh backend's default leaking out with a like-state change.
  emit(false);
  assert.deepEqual(adopted, []);
  emit(true);
  assert.deepEqual(adopted, ["normal"]);
});

test("subscribers bound before connecting hear the hello and everything after it, once", async () => {
  const env = transportEnvironment();
  const seen: any[] = [];
  const drop = env.transport.subscribe((event: any) => seen.push(event.type));
  const first = env.transport.connect();
  const second = env.transport.connect();
  assert.equal(first, second);
  assert.equal(env.channels.length, 1);
  env.handshake.resolve();
  env.channels[0].onmessage(env.hello(5));
  env.channels[0].onmessage(env.envelope(6, pause));
  await first;
  assert.deepEqual(seen, ["hello", "playStatus"]);
  drop();
  env.channels[0].onmessage(env.envelope(7, pause));
  assert.equal(seen.length, 2);
});

test("commands wait for the hello and are numbered above what the backend has taken up", async () => {
  const env = transportEnvironment();
  env.transport.send({ type: "pauseAudio" });
  env.transport.send({ type: "resumeAudio" });
  assert.equal(env.sent.length, 0);
  env.handshake.resolve();
  // A previous page left the backend at command 41.
  env.channels[0].onmessage(env.hello(1, 41));
  assert.deepEqual(
    env.sent.map((e: any) => [e.cmd, e.data.type]),
    [
      [42, "pauseAudio"],
      [43, "resumeAudio"],
    ],
  );
  env.transport.send({ type: "pauseAudio" });
  assert.equal(env.sent[2].cmd, 44);
});

test("a ticket is acknowledged only by events emitted after its command was taken up", async () => {
  const env = transportEnvironment();
  env.handshake.resolve();
  const connected = env.transport.connect();
  env.channels[0].onmessage(env.hello(1, 0));
  await connected;
  const ticket = env.transport.send({ type: "resumeAudio" });
  assert.equal(ticket.acknowledgedBy({ seq: 2, epoch: 0, ack: 0 }), false);
  assert.equal(ticket.acknowledgedBy({ seq: 3, epoch: 0, ack: 1 }), true);

  // A command the backend never received must not be waited on forever.
  env.failures.set(2, new Error("player channel closed"));
  const lost = env.transport.send({ type: "pauseAudio" });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(lost.acknowledgedBy({ seq: 4, epoch: 0, ack: 1 }), true);
});

test("a resync drops whatever its hello already covers, from either channel", async () => {
  const env = transportEnvironment();
  const seen: any[] = [];
  env.transport.subscribe((event: any, meta: any) => seen.push([event.type, meta.seq]));
  env.handshake.resolve();
  const connected = env.transport.connect();
  env.channels[0].onmessage(env.hello(1));
  await connected;
  env.channels[0].onmessage(env.envelope(2, pause));

  const resynced = env.transport.resync();
  // The fresh hello is numbered after event 3, which the old channel then delivers late.
  env.channels[1].onmessage(env.hello(4));
  env.channels[0].onmessage(env.envelope(3, pause));
  env.channels[1].onmessage(env.envelope(5, pause));
  await resynced;
  assert.deepEqual(seen, [
    ["hello", 1],
    ["playStatus", 2],
    ["hello", 4],
    ["playStatus", 5],
  ]);
});

test("a sequence gap triggers a coalesced resync so missed events self-heal", async () => {
  const env = transportEnvironment();
  const seen: any[] = [];
  env.transport.subscribe((event: any, meta: any) => seen.push([event.type, meta.seq]));
  env.handshake.resolve();
  const connected = env.transport.connect();
  env.channels[0].onmessage(env.hello(1));
  await connected;
  assert.equal(env.channels.length, 1);

  // Event 2 was lost; event 3 arrives -> transport automatically opens one resync channel.
  env.channels[0].onmessage(env.envelope(3, pause));
  env.channels[0].onmessage(env.envelope(5, pause));
  await Promise.resolve();
  assert.equal(env.channels.length, 2, "concurrent gaps coalesce into one resync");

  env.channels[1].onmessage(env.hello(6));
  await Promise.resolve();
  assert.deepEqual(seen, [
    ["hello", 1],
    ["playStatus", 3],
    ["playStatus", 5],
    ["hello", 6],
  ]);
});

test("shutdown drops queued commands instead of sending them later", async () => {
  const env = transportEnvironment();
  const ticket = env.transport.send({ type: "pauseAudio" });
  const connecting = env.transport.connect();
  env.transport.shutdown();
  env.handshake.resolve();
  env.channels[0].onmessage(env.hello(1));
  assert.equal(env.sent.length, 0);
  assert.equal(ticket.acknowledgedBy({ seq: 0, epoch: 0, ack: 0 }), true);
  void connecting;
});

for (const permissionDenied of [false, true])
  test(`media initialization waits for session adoption (permission denied: ${permissionDenied})`, async () => {
    const mounted: Function[] = [];
    const unmounted: Function[] = [];
    const published: string[] = [];
    const ready = ref(false);
    const initialization = deferred();
    const env = transportEnvironment();
    const music = { persistData: reactive({ playSongMode: "normal" }) };
    const module = sourceModule("src/composables/useNativeMediaControls.ts", {
      vue: {
        ref,
        watch,
        onMounted: (fn: Function) => mounted.push(fn),
        onUnmounted: (fn: Function) => unmounted.push(fn),
      },
      pinia: { storeToRefs: () => ({ persistData: ref(music.persistData) }) },
      "@/store": { musicStore: () => music },
      "@/utils/tauri": { isTauri: () => true, isMobile: async () => true },
      "@/utils/AudioContext": {
        installSessionControlsSubscriber: () => env.transport.subscribe(() => {}),
        publishSessionControls: () => published.push(music.persistData.playSongMode),
      },
      "@/utils/tauri/media/notification": {
        initializeMediaNotification: () => initialization.promise,
      },
      "@/utils/tauri/media/nowPlaying": {},
    });
    const scope = effectScope();
    scope.run(() => module.useNativeMediaControls(ready));
    const start = mounted[0]();
    await Promise.resolve();
    if (permissionDenied) initialization.reject(new Error("notification permission unavailable"));
    else initialization.resolve();
    await start;
    await nextTick();
    assert.deepEqual(published, []);
    music.persistData.playSongMode = "random";
    ready.value = true;
    await nextTick();
    assert.deepEqual(published, ["random"]);
    unmounted[0]();
    scope.stop();
  });

test("the page cannot end loading while the backend still reports it", () => {
  const env = queueEnvironment();
  const music = env.music;

  music.adoptBackendPlaybackPhase({ phase: "loading" });
  music.settleLoading();
  assert.equal(music.isLoadingSong, true, "the decoder being up is not audio");
  assert.equal(music.loadingStage, "buffering");

  music.adoptBackendPlaybackPhase({ phase: "buffering" });
  music.settleLoading();
  assert.equal(music.loadingStage, "rebuffering");

  music.adoptBackendPlaybackPhase({ phase: "playing" });
  assert.equal(music.isLoadingSong, false);
  assert.equal(music.loadingStage, "idle");

  // A page-owned stage survives a phase that says nothing about it, and the
  // page itself may end it.
  music.loadingStage = "resolving";
  music.isLoadingSong = true;
  music.adoptBackendPlaybackPhase({ phase: "paused" });
  assert.equal(music.loadingStage, "resolving");
  music.settleLoading();
  assert.equal(music.isLoadingSong, false);
  assert.equal(music.loadingStage, "idle");
  env.restore();
});

test("the backend's resolving, error and end phases drive the loading display", () => {
  const env = queueEnvironment();
  const music = env.music;

  // A planner advance resolving its source shows as resolving, and the page
  // believing it settled does not end it.
  music.adoptBackendPlaybackPhase({ phase: "resolving" });
  assert.equal(music.isLoadingSong, true);
  assert.equal(music.loadingStage, "resolving");
  music.settleLoading();
  assert.equal(music.loadingStage, "resolving");
  // It gave up while the old track plays on: the backend's resolving is its own to end.
  music.adoptBackendPlaybackPhase({ phase: "playing" });
  assert.equal(music.isLoadingSong, false);
  assert.equal(music.loadingStage, "idle");

  // A failed load stops the spinner and keeps its reason until audio plays.
  music.adoptBackendPlaybackPhase({ phase: "loading" });
  music.adoptBackendPlaybackPhase({ phase: "error", error: "dead link" });
  assert.equal(music.isLoadingSong, false);
  assert.equal(music.loadingStage, "error");
  assert.equal(music.backendPhaseError, "dead link");
  assert.equal(music.getTransportBlocked, false);
  music.adoptBackendPlaybackPhase({ phase: "paused" });
  assert.equal(music.loadingStage, "error");
  assert.equal(music.backendPhaseError, null);
  music.adoptBackendPlaybackPhase({ phase: "playing" });
  assert.equal(music.loadingStage, "idle");

  // The page's own failure outranks the backend still resolving the track it announced.
  music.loadingStage = "error";
  music.isLoadingSong = false;
  music.adoptBackendPlaybackPhase({ phase: "resolving" });
  assert.equal(music.loadingStage, "error");
  assert.equal(music.isLoadingSong, false);
  music.adoptBackendPlaybackPhase({ phase: "loading" });
  assert.equal(music.loadingStage, "buffering");

  // A seek leaves the display as it was, even mid-stall; the end of the queue is not loading.
  music.adoptBackendPlaybackPhase({ phase: "buffering" });
  music.adoptBackendPlaybackPhase({ phase: "seeking" });
  assert.equal(music.loadingStage, "rebuffering");
  music.adoptBackendPlaybackPhase({ phase: "playing" });
  music.adoptBackendPlaybackPhase({ phase: "seeking" });
  assert.equal(music.isLoadingSong, false);
  music.adoptBackendPlaybackPhase({ phase: "ended" });
  assert.equal(music.isLoadingSong, false);
  assert.equal(music.loadingStage, "idle");

  // Only a rebuffer leaves play/pause usable.
  music.adoptBackendPlaybackPhase({ phase: "loading" });
  assert.equal(music.getTransportBlocked, true);
  music.adoptBackendPlaybackPhase({ phase: "buffering" });
  assert.equal(music.getTransportBlocked, false);

  // Intent is written only when the caller passes it.
  music.setPlayState(true);
  music.adoptBackendPlaybackPhase({ phase: "paused" });
  assert.equal(music.playState, true, "an unacknowledged edge carries no intent");
  music.adoptBackendPlaybackPhase({ phase: "paused", wantsPlaying: false });
  assert.equal(music.playState, false);
  music.adoptBackendPlaybackPhase({ phase: "buffering", wantsPlaying: true });
  assert.equal(music.playState, true);
  env.restore();
});

test("a switch keeps the spinner through the old track's paused phase, until the load reaches the backend", () => {
  const env = queueEnvironment();
  const music = env.music;
  music.persistData.playlists = [1, 2, 1].map((id) => ({ id, name: String(id) }));
  music.persistData.playSongIndex = 0;
  music.commitPlaySongIndex = (index: number) => {
    music.persistData.playSongIndex = index;
    return true;
  };
  music.adoptBackendPlaybackPhase({ phase: "playing" });

  music.selectPlaySongByIndex(1);
  assert.equal(music.loadingStage, "resolving");
  // The backend answering the switch's own stop of the old track.
  music.adoptBackendPlaybackPhase({ phase: "paused" });
  assert.equal(music.isLoadingSong, true);
  // The new song's load reaches the backend and owns the spinner from here.
  music.adoptBackendPlaybackPhase({ phase: "loading" });
  music.adoptBackendPlaybackPhase({ phase: "playing" });
  assert.equal(music.isLoadingSong, false);
  assert.equal(music.loadingStage, "idle");

  // A duplicate row of the same song starts no load, so nothing would end `resolving`.
  music.selectPlaySongByIndex(2);
  music.adoptBackendPlaybackPhase({ phase: "loading" });
  music.adoptBackendPlaybackPhase({ phase: "playing" });
  music.selectPlaySongByIndex(0);
  assert.equal(music.loadingStage, "idle");
  env.restore();
});

test("resync hello reconciles backend playback phase so a missed loading exit clears the spinner", () => {
  const env = queueEnvironment();
  const music = env.music;
  const listeners = new Map<string, Set<(event: any) => void>>();
  const syncMod = sourceModule("src/utils/AudioContext/native/NativeQueueOrderSync.ts", {
    "@/utils/tauri/core/runtime": { isTauri: () => true },
    "@/utils/tauri/audio/backendEvents": {
      onBackendEvent: (type: string, handler: (event: any) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(handler);
        return () => set!.delete(handler);
      },
    },
    "@gmplayer/audio-protocol/playIntent": sourceModule(
      "packages/audio-protocol/src/playIntent.ts",
      {},
    ),
    "@/store/musicData": { __esModule: true, default: () => music },
    "@/utils/tauri/core/nativeLog": { logNative: () => {} },
    "@/store/listenTogether": {
      __esModule: true,
      default: () => ({ isInRoom: false, isProcessingRemoteCommand: false }),
    },
    "./NativeManifestRevision": { getManifestRevision: () => 0 },
  });

  syncMod.installPlaybackPhaseSubscriber();
  const emit = (type: string, data: any) => {
    for (const handler of listeners.get(type) ?? []) handler({ type, data });
  };

  emit("playbackPhaseChanged", { phase: "loading" });
  assert.equal(music.isLoadingSong, true);
  assert.equal(music.loadingStage, "buffering");

  // Channel drops while loading; backend pauses or finishes; foreground resync sends `hello`.
  emit("hello", {
    bootId: 0,
    snapshot: { hasTrack: true, phase: "paused", bufferedPosition: 42 },
  });
  assert.equal(music.isLoadingSong, false);
  assert.equal(music.loadingStage, "idle");
  assert.equal(music.bufferedTime, 42);
  env.restore();
});

test("the phase subscriber takes intent only from acknowledged edges and resync hellos", async () => {
  const env = queueEnvironment();
  const music = env.music;
  const { room } = listenTogetherHarness({ isTauri: true });
  const phaseEchoGuards: boolean[] = [];
  const adoptBackendPlaybackPhase = music.adoptBackendPlaybackPhase.bind(music);
  music.adoptBackendPlaybackPhase = (state: any) => {
    if (state.wantsPlaying !== undefined && state.wantsPlaying !== music.playState) {
      phaseEchoGuards.push(room.isProcessingRemoteCommand);
    }
    adoptBackendPlaybackPhase(state);
  };
  const listeners = new Map<string, Set<(event: any, meta: any) => void>>();
  let acked = false;
  const syncMod = sourceModule("src/utils/AudioContext/native/NativeQueueOrderSync.ts", {
    "@/utils/tauri/core/runtime": { isTauri: () => true },
    "@/utils/tauri/audio/backendEvents": {
      onBackendEvent: (type: string, handler: (event: any, meta: any) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(handler);
        return () => set!.delete(handler);
      },
    },
    "@gmplayer/audio-protocol/playIntent": { playIntentAcknowledgedBy: () => acked },
    "@/store/musicData": { __esModule: true, default: () => music },
    "@/store/listenTogether": { __esModule: true, default: () => room },
    "@/utils/tauri/core/nativeLog": { logNative: () => {} },
    "./NativeManifestRevision": { getManifestRevision: () => 0 },
  });
  syncMod.installPlaybackPhaseSubscriber();
  const emit = (type: string, data: any) => {
    for (const handler of listeners.get(type) ?? []) handler({ type, data }, { ack: 0 });
  };

  // Queue and phase updates can arrive in the same flush.
  room.adoptNativeRoomPlaylist({ roomId: "room", tracks: [{ id: 1 }] });
  const watched: boolean[] = [];
  const stop = watch(
    () => music.playState,
    () => watched.push(room.isProcessingRemoteCommand),
  );
  // The user pressed play; the pause edge in flight predates it.
  music.setPlayState(true);
  emit("playbackPhaseChanged", { phase: "paused", wantsPlaying: false, timelineEpoch: 1 });
  assert.equal(music.playState, true, "an edge older than the press must not bounce it");
  assert.equal(music.backendPhase, "paused", "the phase itself is still adopted");
  acked = true;
  emit("playbackPhaseChanged", { phase: "paused", wantsPlaying: false, timelineEpoch: 1 });
  assert.equal(music.playState, false);
  assert.deepEqual(phaseEchoGuards, [true]);

  // Boot: adoption decides the intent. A resync after it folds in a missed play.
  emit("hello", { bootId: 1, snapshot: { hasTrack: true, phase: "playing", wantsPlaying: true } });
  assert.equal(music.playState, false);
  emit("hello", { bootId: 1, snapshot: { hasTrack: true, phase: "playing", wantsPlaying: true } });
  assert.equal(music.playState, true);
  assert.deepEqual(phaseEchoGuards, [true, true]);
  assert.equal(room.isProcessingRemoteCommand, true, "the echo guard spans Vue's queued watcher");
  await nextTick();
  await nextTick();
  assert.equal(room.isProcessingRemoteCommand, false, "the room guard is restored after adoption");
  emit("playbackPhaseChanged", { phase: "paused", wantsPlaying: false });
  await nextTick();
  assert.equal(watched.at(-1), true, "the watcher sees a backend phase as a remote change");
  await nextTick();
  music.setPlayState(true);
  emit("playbackPhaseChanged", { phase: "playing", wantsPlaying: true });
  await nextTick();
  assert.equal(watched.at(-1), false, "confirming a local action must not suppress its report");
  stop();
  env.restore();
});

test("adopting a native room track does not echo its GOTO back to the room", async () => {
  const room: any = { isInRoom: true, isProcessingRemoteCommand: false };
  const music: any = {
    persistData: {
      playlists: [{ id: 7 }, { id: 42 }],
      playSongIndex: 0,
      personalFmMode: false,
      playSongMode: "normal",
    },
    get playSongIndex() {
      return this.persistData.playSongIndex;
    },
    get getPlaySongData() {
      return this.persistData.playlists[this.persistData.playSongIndex];
    },
    commitPlaySongIndex(index: number) {
      assert.equal(room.isProcessingRemoteCommand, true);
      this.persistData.playSongIndex = index;
      return true;
    },
    resetSongLyricState() {},
    setPlaySongTime() {},
    settleLoading() {},
  };
  const sound = {
    requestStatusSync: async () => {},
    isDestroyed: () => false,
    playing: () => true,
    duration: () => 200,
    position: 12,
  };
  const { adoptBackendTrack } = sourceModule("src/utils/AudioContext/player/adoptTrack.ts", {
    "@/store/musicData": { __esModule: true, default: () => music },
    "@/store/listenTogether": { __esModule: true, default: () => room },
    "../../tauri/audio/backendRuntime": { isNativeAudioBackendAvailable: () => true },
    "../../tauri/core/nativeLog": { logNative() {} },
    "../../tauri/core/runtime": { isTauri: () => true },
    "../AutoMix/AutoMixEngine": {
      getAutoMixEngine: () => ({
        resolveHandoffTargetIndex: () => -1,
        isHandoffActive: () => false,
        onTrackStarted() {},
      }),
    },
    "../AutoMix/trackAdoption": { trackAdoption: {} },
    "../native/LastBackendSession": {
      findQueueIndex: () => 1,
      rowMatches: (song: any, identity: any) => song?.id === Number(identity.id),
    },
    "../native/NativeQueuePrefill": { getNativeQueueRegistryEntry: () => null },
    "../sound/NativeRustSound": { NativeRustSound: class {} },
    "../sound/SoundManager": {
      activeSound: { value: sound },
      SoundManager: {
        getCurrentSound: () => sound,
        setCurrentSongId() {},
      },
    },
    "../sound/types": { isBackendSound: () => true },
    "./advanceHold": { beginNativeAdvanceHold() {} },
    "./current": {
      applyCover() {},
      displayForSongId: () => ({}),
      followSound() {},
      handOverQueue() {},
      recordPlay() {},
      unfollowSound() {},
    },
    "./listenReport": { scheduleListenReport() {} },
    "./mediaSession": { updateMediaSession() {} },
    "./position": { checkpointPosition() {} },
  });

  adoptBackendTrack(sound, {
    identity: { provider: "netease", id: "42" },
    musicId: "local:/tmp/42.mp3",
    playlistIndex: 1,
    position: 12,
    duration: 200,
    isPlaying: true,
    timelineEpoch: 2,
  });
  assert.equal(room.isProcessingRemoteCommand, false);
});

test("a native room GOTO waits for the shared playlist before falling back to a local successor", async () => {
  const playlist = [{ id: 7 }];
  let finishLookup!: () => void;
  let pendingSongId = 0;
  let currentTrackId = "42";
  let committed = 0;
  const room: any = {
    isInRoom: true,
    isProcessingRemoteCommand: false,
    locateRemoteSong: (songId: number) => {
      pendingSongId = songId;
      return new Promise<void>((resolve) => {
        finishLookup = () => {
          playlist.push({ id: pendingSongId });
          resolve();
        };
      });
    },
  };
  const music: any = {
    persistData: {
      playlists: playlist,
      playSongIndex: 0,
      personalFmMode: false,
      playSongMode: "normal",
    },
    get getPlaySongData() {
      return this.persistData.playlists[this.persistData.playSongIndex];
    },
    commitPlaySongIndex(index: number) {
      committed++;
      this.persistData.playSongIndex = index;
    },
    resetSongLyricState() {},
    setPlaySongTime() {},
    settleLoading() {},
  };
  const sound = {
    requestStatusSync: async () => true,
    isDestroyed: () => false,
    isCurrentTrack: (identity: any) =>
      identity?.provider === "netease" && identity.id === currentTrackId,
    playing: () => true,
    duration: () => 200,
    position: 12,
  };
  const { adoptBackendTrack } = sourceModule("src/utils/AudioContext/player/adoptTrack.ts", {
    "@/store/musicData": { __esModule: true, default: () => music },
    "@/store/listenTogether": { __esModule: true, default: () => room },
    "../../tauri/audio/backendRuntime": { isNativeAudioBackendAvailable: () => true },
    "../../tauri/core/nativeLog": { logNative() {} },
    "../../tauri/core/runtime": { isTauri: () => true },
    "../AutoMix/AutoMixEngine": {
      getAutoMixEngine: () => ({
        resolveHandoffTargetIndex: () => -1,
        isHandoffActive: () => false,
        onTrackStarted() {},
      }),
    },
    "../AutoMix/trackAdoption": { trackAdoption: {} },
    "../native/LastBackendSession": {
      findQueueIndex: (songs: any[], identity: any) =>
        songs.findIndex((song) => song.id === Number(identity.id)),
      rowMatches: (song: any, identity: any) => song?.id === Number(identity.id),
    },
    "../native/NativeQueuePrefill": { getNativeQueueRegistryEntry: () => null },
    "../sound/NativeRustSound": { NativeRustSound: class {} },
    "../sound/SoundManager": {
      activeSound: { value: sound },
      SoundManager: { getCurrentSound: () => sound, setCurrentSongId() {} },
    },
    "../sound/types": { isBackendSound: () => true },
    "./advanceHold": { beginNativeAdvanceHold() {} },
    "./current": {
      applyCover() {},
      displayForSongId: () => ({}),
      followSound() {},
      handOverQueue() {},
      recordPlay() {},
      unfollowSound() {},
    },
    "./listenReport": { scheduleListenReport() {} },
    "./mediaSession": { updateMediaSession() {} },
    "./position": { checkpointPosition() {} },
  });

  adoptBackendTrack(sound as any, {
    identity: { provider: "netease", id: "42" },
    musicId: "netease:42",
    playlistIndex: 1,
    position: 12,
    duration: 200,
    isPlaying: true,
    timelineEpoch: 2,
  });
  assert.equal(
    committed,
    0,
    "do not load the stale successor while the room queue is being fetched",
  );
  finishLookup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(committed, 1);
  assert.equal(music.persistData.playSongIndex, 1);

  playlist.splice(1, 1);
  music.persistData.playSongIndex = 0;
  currentTrackId = "43";
  adoptBackendTrack(sound as any, {
    identity: { provider: "netease", id: "43" },
    musicId: "netease:43",
    playlistIndex: 1,
    position: 4,
    duration: 200,
    isPlaying: true,
    timelineEpoch: 3,
  });
  currentTrackId = "44";
  finishLookup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(committed, 1, "a newer backend track wins over a delayed room-list lookup");
});

test("only play-intent commands move the intent acknowledgement", () => {
  const { notePlayIntentCommand, playIntentAcknowledgedBy } = sourceModule(
    "packages/audio-protocol/src/playIntent.ts",
    {},
  );
  const ticket = (cmd: number) => ({ acknowledgedBy: (meta: { ack: number }) => meta.ack >= cmd });
  assert.equal(playIntentAcknowledgedBy({ ack: 0 }), true, "nothing pressed yet");
  notePlayIntentCommand({ type: "pauseAudio" }, ticket(5));
  notePlayIntentCommand({ type: "setVolume", volume: 1 }, ticket(6));
  notePlayIntentCommand({ type: "setPlaylist", songs: [], windowed: true }, ticket(7));
  assert.equal(playIntentAcknowledgedBy({ ack: 4 }), false);
  assert.equal(
    playIntentAcknowledgedBy({ ack: 5 }),
    true,
    "volume and queue refreshes are not intent",
  );
  notePlayIntentCommand(
    { type: "setPlaylist", songs: [], playIndex: 0, autoplay: true },
    ticket(8),
  );
  assert.equal(playIntentAcknowledgedBy({ ack: 7 }), false, "an autoplay load is");
  notePlayIntentCommand({ type: "resumeAudio" }, ticket(9));
  assert.equal(playIntentAcknowledgedBy({ ack: 9 }), true);
});

test("sound listeners fire persistent-first, once-listeners once, and survive re-registration", () => {
  const { SoundEvents } = sourceModule("src/utils/AudioContext/sound/SoundEvents.ts", {});
  class Probe extends SoundEvents {
    emit(event: string, ...args: unknown[]) {
      this._emit(event, ...args);
    }
  }
  const sound = new Probe();
  const calls: string[] = [];
  const again = () => {
    calls.push("once");
    sound.once("play", again);
  };
  const removed = () => calls.push("removed");
  sound.once("play", again);
  sound.on("play", () => calls.push("on"));
  sound.on("play", removed).off("play", removed);
  sound.on("loaderror", () => {
    throw new Error("listener failure must not stop the rest");
  });
  sound.on("loaderror", (error: unknown) => calls.push(String(error)));

  sound.emit("play");
  sound.emit("play");
  assert.deepEqual(calls, ["on", "once", "on", "once"]);

  const error = console.error;
  console.error = () => {};
  try {
    sound.emit("loaderror", "boom");
  } finally {
    console.error = error;
  }
  assert.equal(calls.at(-1), "boom");

  sound.off("play");
  sound.emit("play");
  assert.equal(calls.length, 5);
});

test("the lyric segmenter worker is held while lyrics are visible and released when idle", async () => {
  let now = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  let timerId = 0;
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at > now || !timers.delete(id)) continue;
      timer.run();
    }
  };
  const workers: any[] = [];
  class Worker {
    terminated = false;
    onmessage?: (event: { data: any }) => void;
    posted: any[] = [];
    constructor() {
      workers.push(this);
    }
    postMessage(message: any) {
      this.posted.push(message);
    }
    terminate() {
      this.terminated = true;
    }
  }
  const clock = {
    setTimeout: (run: () => void, ms: number) => {
      timers.set(++timerId, { at: now + ms, run });
      return timerId;
    },
    clearTimeout: (id: number) => timers.delete(id),
  };
  const segmenter = sourceModule(
    "src/utils/lyrics/segmenter.ts",
    { "@/utils/ui/whenIdle": sourceModule("src/utils/ui/whenIdle.ts", {}, clock) },
    { Worker, URL: class {}, ...clock },
  );
  const live = () => workers.filter((worker) => !worker.terminated).length;
  const idle = 10_000;

  // Started once the app is up, then let go: nothing asked it for anything.
  advance(1000);
  assert.equal(live(), 1);
  advance(idle);
  assert.equal(live(), 0);

  // Off screen a song's lines start it, and an answer still owed keeps it past the countdown.
  const { late } = segmenter.prepareLyricSegments(["辞职信里"], 300);
  assert.equal(live(), 1);
  advance(idle);
  assert.equal(live(), 1, "a pending request must not be terminated under");
  const worker = workers.at(-1);
  worker.onmessage({ data: { id: worker.posted[0].id, results: [new Uint32Array([5, 9])] } });
  advance(300);
  await late;

  // The answer outlives the worker: the cache is on this thread.
  advance(idle);
  assert.equal(live(), 0);
  segmenter.prepareLyricSegments(["辞职信里"], 300);
  assert.equal(live(), 0, "a cached line needs no worker");

  // On screen it is held for as long as the view is, then released again.
  const first = segmenter.holdLyricSegmenter();
  const second = segmenter.holdLyricSegmenter();
  first();
  first();
  assert.equal(live(), 1);
  advance(idle * 20);
  assert.equal(live(), 1, "visible lyrics keep the worker however long nothing is asked");
  second();
  advance(idle * 2);
  assert.equal(live(), 0);
  assert.equal(workers.length, 3);
});

test("a refused or mismatched invitation never replaces the current pair session", async () => {
  for (const data of [
    { success: false },
    { result: false },
    { roomId: "different" },
    { roomInfo: { roomId: "different" } },
  ]) {
    const { room, nativeRooms } = listenTogetherHarness({
      isTauri: true,
      joinRoom: async () => ({ code: 200, data }),
    });
    assert.equal(await room.joinRoom("invited"), false);
    assert.equal(room.roomId, "room");
    assert.deepEqual(nativeRooms, []);
  }
});

test("a refused pair creation carrying stale room info does not publish the queue", async () => {
  const { room, commands } = listenTogetherHarness({
    createRoom: async () => ({
      code: 200,
      data: { success: false, roomInfo: { roomId: "stale" } },
    }),
  });
  assert.equal(await room.createRoom(), false);
  assert.equal(room.roomId, "room");
  assert.deepEqual(commands, []);
});

test("camel-case playList and zero serverSeq round-trip without reverting to an obsolete command", async () => {
  let seq = 0;
  let ids = [9, 10];
  const { room, music, seeks } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: {
        playList: { displayList: { result: ids } },
        playCommand: {
          targetSongId: 9,
          commandType: "PROGRESS",
          progress: 200 * (seq + 1),
          serverSeq: seq,
        },
      },
    }),
    getMusicDetail: async (ids) => ({ songs: ids.map((id) => ({ id })) }),
  });
  await room.fetchRoomPlaylist();
  assert.equal(room.lastPlaylistSignature, "9,10");
  assert.equal(room.lastServerSeq, 0);
  seq = 1;
  await room.fetchRoomPlaylist();
  seq = 0;
  await room.fetchRoomPlaylist();
  assert.deepEqual(seeks, [0.2, 0.4]);
  ids = [];
  await room.fetchRoomPlaylist();
  assert.equal(music.getPlaylists.length, 0);
  assert.equal(music.playState, false);
});

test("a web pair follows the new target even with a missing future row, then fills the complete order", async () => {
  let available = false;
  const writes: string[] = [];
  const { room, music, seeks } = listenTogetherHarness({
    getPlaylist: async () => ({
      code: 200,
      data: {
        playlist: { displayList: { result: [4, 2, 3] } },
        playCommand: { targetSongId: 2, commandType: "PAUSE", progress: 6800, serverSeq: 9 },
      },
    }),
    getMusicDetail: async (ids) => ({
      songs: ids.filter((id) => available || id !== 3).map((id) => ({ id })),
    }),
    syncPlaylist: async (params) => (writes.push(params.displayList), { code: 200 }),
  });
  room.lastPlaylistSignature = "1";
  assert.equal(await room.fetchRoomPlaylist(), false);
  assert.equal(music.getPlaySongData.id, 2);
  assert.equal(music.playState, false);
  assert.deepEqual(seeks, [6.8]);
  assert.equal(room.lastPlaylistSignature, "1,2");
  await room.syncCurrentPlaylist();
  assert.deepEqual(writes, []);
  available = true;
  await room.fetchRoomPlaylist();
  assert.equal(room.lastPlaylistSignature, "4,2,3");
  assert.equal(music.getPlaySongData.id, 2);
  assert.deepEqual(seeks, [6.8]);
});
