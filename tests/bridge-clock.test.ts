import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import * as vue from "vue";
import { createBridgeClock } from "@/utils/tauri/player/bridgeClock";
import { sourceGraph } from "./sourceModule";

const START = 1_000_000;
const state = { duration: 200, songId: 1 as number | null };
let clock: ReturnType<typeof createBridgeClock>;
const anchor = (currentTime: number, more = {}) => ({ currentTime, lyricIndex: 0, songId: 1, ...more });

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: START });
  Object.assign(state, { duration: 200, songId: 1 });
  clock = createBridgeClock(() => state);
});

test("between anchors the time runs with the wall clock, and stops with the song", () => {
  assert.equal(clock.now(), null);
  // 40 ms on its way here; a delivery that took seconds is not believed.
  assert.equal(clock.accept(anchor(10, { isPlaying: true, sentAt: START - 40 })), 10.04);
  assert.equal(clock.accept(anchor(10, { isPlaying: true, sentAt: START - 5_000 })), 10);
  mock.timers.tick(3_000);
  assert.equal(clock.now(), 13);
  assert.equal(clock.accept(anchor(13, { isPlaying: false, sentAt: START })), 13);
  mock.timers.tick(3_000);
  assert.equal(clock.now(), 13);
  assert.equal(clock.accept(anchor(500, { duration: 200 })), 200);
});

test("an anchor older than the last one is dropped", () => {
  assert.equal(clock.accept(anchor(10, { seq: 5 })), 10);
  assert.equal(clock.accept(anchor(4, { seq: 4 })), null);
  assert.equal(clock.outranks(1), true);
  assert.equal(clock.outranks(2), false);
});

test("a seek of this window holds until the main window has made it", () => {
  clock.accept(anchor(10, { seq: 1 }));
  assert.equal(clock.seek(900), 200);
  assert.equal(clock.seek(100), 100);
  assert.equal(clock.accept(anchor(10.1, { seq: 2, sentAt: START - 5 })), null);
  assert.equal(clock.accept(anchor(100.1, { seq: 3, sentAt: START })), 100.1);
  assert.equal(clock.accept(anchor(101, { seq: 4 })), 101);

  // Another song, or no answer in time, ends the hold too.
  clock.seek(50);
  assert.equal(clock.accept(anchor(0, { seq: 5, songId: 2 })), 0);
  clock.seek(50);
  mock.timers.tick(1_201);
  assert.equal(clock.accept(anchor(5, { seq: 6, songId: 2 })), 5);
});

test("a stall holds the time of a song that is still to play", () => {
  clock.accept(anchor(10, { seq: 1, isPlaying: true, isRunning: true }));
  mock.timers.tick(1_000);
  clock.accept(anchor(11, { seq: 2, isPlaying: true, isRunning: false, sentAt: START + 900 }));
  mock.timers.tick(8_000);
  assert.equal(clock.now(), 11);
  clock.accept(anchor(11, { seq: 3, isPlaying: true, isRunning: true }));
  mock.timers.tick(500);
  assert.equal(clock.now(), 11.5);
});

test("a pause stops the time while a seek holds it", () => {
  clock.accept(anchor(10, { seq: 1, isRunning: true }));
  clock.seek(100);
  mock.timers.tick(500);
  assert.equal(clock.accept(anchor(10.4, { seq: 2, isRunning: false, sentAt: START - 5 })), null);
  assert.equal(clock.isRunning(), false);
  mock.timers.tick(5_000);
  assert.equal(clock.now(), 100.5);
});

test("a hidden main window never sets the windows back", () => {
  // A hidden page's timers fire once a second, whatever delay they asked for: one set as they fire
  // waits for the next second, a delay of 0 too (measured in Chromium 131).
  const timers = new Map<number, { at: number; every?: number; run: () => void }>();
  let nextId = 1;
  const addTimer = (run: () => void, ms = 0, every?: number) => {
    const second = Math.max(Math.ceil((Date.now() + ms) / 1_000), Math.floor(Date.now() / 1_000) + 1);
    const at = second * 1_000;
    timers.set(nextId, { at, every, run });
    return nextId++;
  };
  const advance = (ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; mock.timers.tick(1)) {
      for (const [id, { at, every, run }] of [...timers]) {
        if (at > Date.now() || !timers.delete(id)) continue;
        if (every) addTimer(run, every, every);
        run();
      }
    }
  };

  let stalledAt: number | null = null;
  const sound = {
    playing: () => true,
    isBuffering: () => stalledAt !== null,
    duration: () => 200,
    get position() {
      return ((stalledAt ?? Date.now()) - START) / 1_000;
    },
  };
  const music = {
    persistData: {},
    getPlaySongData: { id: 1, artist: [], album: {} },
    getPlaySongTime: { currentTime: 0, duration: 200 },
    getPlayState: true,
    getSongIsLike: () => false,
    autoMixState: { phase: "idle" },
    setPlaySongTime(time: { currentTime: number; duration: number }) {
      music.getPlaySongTime = time;
      // As the watcher in `useWindowBroadcasts` does, before the next timer.
      windows.broadcastPlayerTime();
    },
  };

  const clocks: Record<string, ReturnType<typeof createBridgeClock>> = {
    "mini-player": clock,
    "desktop-lyrics": createBridgeClock(() => state),
  };
  const errors: number[] = [];
  const commands: Record<string, (event: { payload: unknown }) => void> = {};
  const event = {
    listen: async (name: string, run: (typeof commands)[string]) => (commands[name] = run),
    emitTo: async (label: string, name: string, payload: any) => {
      const time = name === "player-full-state" ? payload.time : payload;
      if (!/time|full/.test(name)) return;
      clocks[label].accept(time);
      errors.push(clocks[label].now()! - sound.position);
    },
  };
  const load = sourceGraph(
    /AudioContext\/(player\/(clock|pageVisibility|position)|sound\/SoundManager)$|tauri\/player\//,
    {
      vue,
      "@/store": {
        musicStore: () => music,
        settingStore: () => ({}),
        siteStore: () => ({}),
      },
      "@/store/musicData": { __esModule: true, default: () => music },
      "@/store/musicPersistedData": { isMusicPersistCheap: () => false },
      "@/utils/AudioContext/AutoMix/AutoMixEngine": {
        getAutoMixEngine: () => ({ monitorPlayback() {} }),
      },
      "@/utils/AudioContext/player/backendSync": { auditBackend() {} },
      "@/utils/AudioContext/sound/types": { isBackendSound: () => true },
      "@/utils/app/platform": { isWindows: false },
      "@/utils/tauri/audio/uiDelay": { applyAudioUiDelay: (time: number) => time },
      "@/utils/tauri/core/runtime": { isTauri: () => true, getTauri: () => ({ event }) },
      "@/utils/tauri/window/manager": { windowManager: { getWindowState: async () => null } },
      "@gmplayer/lyrics": { resolveLyricStatus: () => "loading" },
    },
    {
      Date,
      setTimeout: addTimer,
      clearTimeout: (id: number) => timers.delete(id),
      setInterval: (run: () => void, ms: number) => addTimer(run, ms, ms),
      clearInterval: (id: number) => timers.delete(id),
    },
  );
  const windows = load("@/utils/tauri/player/communication");
  const { SoundManager } = load("@/utils/AudioContext/sound/SoundManager");
  const { startClock } = load("@/utils/AudioContext/player/clock");
  load("@/utils/AudioContext/player/pageVisibility").markPageVisible(false);

  void windows.setupMainPlayerCommunication({ seek() {} });
  SoundManager.setCurrentSound(sound, 1);
  startClock(sound, music);
  commands["slave-window-opened"]({ payload: { label: "mini-player" } });
  advance(4_600);
  // The second window opens between two ticks, and says so more than once.
  commands["slave-window-opened"]({ payload: { label: "desktop-lyrics" } });
  advance(5_000);
  commands["slave-window-opened"]({ payload: { label: "desktop-lyrics" } });
  advance(400);

  // A download that falls behind: the phase tells it (`isLoadingSong`), and the time stands.
  stalledAt = Date.now();
  windows.broadcastPlayerTime(true);
  advance(3_000);
  for (const each of Object.values(clocks)) assert.equal(each.now(), sound.position);

  assert.ok(errors.length > 8, `${errors.length} anchors`);
  const off = errors.map((error) => Math.round(error * 1_000)).filter(Boolean);
  assert.deepEqual(off, [], "each anchor is where the song is, in ms");
});
