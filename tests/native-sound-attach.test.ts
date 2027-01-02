import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { computed } from "vue";

import type {
  AudioThreadEvent,
  AudioThreadMessage,
  EventEnvelope,
  NativeSessionSnapshot,
  TrackIdentity,
} from "@gmplayer/audio-protocol";

type NativeRustSoundModule = typeof import("../src/utils/AudioContext/sound/NativeRustSound") &
  typeof import("../src/utils/AudioContext/sound/SoundManager") &
  typeof import("../src/utils/tauri/audio/transport");

const bundled = buildSync({
  // One bundle, so the sound and the manager that names it active share a module.
  stdin: {
    contents: `export * from "./src/utils/AudioContext/sound/NativeRustSound";
export { SoundManager } from "./src/utils/AudioContext/sound/SoundManager";
export { getAudioBackendTransport } from "./src/utils/tauri/audio/transport";`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  packages: "external",
  alias: { "@gmplayer/audio-protocol": "./packages/audio-protocol/src" },
  define: { __GMPLAYER_TAURI_BUILD__: "true" },
  write: false,
}).outputFiles[0].text;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const identity: TrackIdentity = { provider: "netease", id: "1001" };
const otherIdentity: TrackIdentity = { provider: "netease", id: "2002" };
const sourceUrl = "https://cdn.example/track-1001.mp3?token=session-a";

const session = (overrides: Partial<NativeSessionSnapshot> = {}): NativeSessionSnapshot => ({
  personalFm: null,
  hasTrack: true,
  musicId: `local:${sourceUrl}`,
  identity,
  playlistIndex: 3,
  position: 187.4,
  duration: 241.2,
  isPlaying: true,
  volume: 0.8,
  manifestRevision: 7,
  plannerActive: true,
  ...overrides,
});

const statusFor = (
  snapshot: NativeSessionSnapshot,
  position: number,
  timelineEpoch = 12,
): AudioThreadEvent => ({
  type: "syncStatus",
  data: {
    musicId: snapshot.musicId,
    musicInfo: {
      name: "",
      artist: "",
      album: "",
      lyric: "",
      coverMediaType: "",
      cover: null,
      comment: "",
      duration: snapshot.duration,
      position,
    },
    isPlaying: snapshot.isPlaying,
    duration: snapshot.duration,
    position,
    volume: snapshot.volume,
    loadPosition: 0,
    currentPlayIndex: snapshot.playlistIndex,
    quality: { bitrate: 320, sampleRate: 44100, channels: 2 },
    identity: snapshot.identity,
    timelineEpoch,
  },
});

/**
 * A fake backend: every subscription opens with a `hello` holding `snapshot`
 * (it never enters the player loop), while the `syncStatus` reply is held for
 * `statusDelayMs` (Infinity = never) — the player loop being busy with a
 * download. A `setPlaylist` is acknowledged with the `loadAudio` the real
 * backend would emit after restarting the track. Envelopes are stamped the way
 * the bus stamps them: the epoch an event names, the last command received.
 */
function environment(
  snapshot: NativeSessionSnapshot | null,
  statusDelayMs: number,
  options: { autoAnswerLoad?: boolean; pauseDuringAutoplayLoad?: boolean } = {},
) {
  const autoAnswerLoad = options.autoAnswerLoad ?? true;
  const pauseDuringAutoplayLoad = options.pauseDuringAutoplayLoad ?? false;
  const sent: AudioThreadMessage[] = [];
  let channel: { onmessage?: (envelope: EventEnvelope) => void } | null = null;
  let seq = 0;
  let epoch = 0;
  let ack = 0;
  /** `at`: when the event's position was true. Undated unless a test says so. */
  const emit = (data: AudioThreadEvent, at = 0) => {
    const named = (data as any).data?.timelineEpoch;
    if (typeof named === "number") epoch = Math.max(epoch, named);
    channel?.onmessage?.({ seq: ++seq, epoch, ack, at, data });
  };

  class Channel {
    onmessage?: (envelope: EventEnvelope) => void;
  }

  const invoke = async (cmd: string, args?: Record<string, any>) => {
    switch (cmd) {
      case "audio_subscribe_events":
        channel = args?.channel;
        emit({
          type: "hello",
          data: { bootId: 0, snapshot: snapshot ?? ({ hasTrack: false } as NativeSessionSnapshot) },
        });
        return undefined;
      case "audio_send_msg": {
        const msg = args?.msg?.data as AudioThreadMessage;
        ack = args?.msg?.cmd ?? ack;
        sent.push(msg);
        if (msg.type === "syncStatus" && snapshot?.hasTrack && Number.isFinite(statusDelayMs)) {
          setTimeout(
            () =>
              emit(
                statusFor(
                  snapshot!,
                  snapshot!.position + statusDelayMs / 1000,
                  Math.max(epoch, 12),
                ),
              ),
            statusDelayMs,
          );
        }
        if (msg.type === "setPlaylist" && msg.playIndex !== undefined) {
          if (!autoAnswerLoad) return undefined;
          const song = msg.songs[msg.playIndex];
          setTimeout(() => {
            emit({
              type: "loadAudio",
              data: {
                musicId: `local:${song.filePath}`,
                musicInfo: {
                  name: "",
                  artist: "",
                  album: "",
                  lyric: "",
                  coverMediaType: "",
                  cover: null,
                  comment: "",
                  duration: 241.2,
                  position: msg.initialPosition ?? 0,
                },
                quality: { bitrate: 320, sampleRate: 44100, channels: 2 },
                currentPlayIndex: 0,
                loadRequestId: msg.loadRequestId,
                identity,
                timelineEpoch: 13,
              },
            });
            // An autoplay load starts playback itself, right after LoadAudio.
            if (msg.autoplay) {
              emit({ type: "playStatus", data: { isPlaying: !pauseDuringAutoplayLoad } });
            }
          }, 0);
        }
        return undefined;
      }
      default:
        throw new Error(`unexpected invoke ${cmd}`);
    }
  };

  const window: Record<string, unknown> = {
    __TAURI__: { core: { invoke }, event: { listen: async () => () => {} } },
    navigator: { userAgent: "Android", platform: "Linux armv8l", maxTouchPoints: 5 },
    dispatchEvent: () => true,
    setTimeout,
    clearTimeout,
  };

  const module = { exports: {} as NativeRustSoundModule };
  runInNewContext(bundled, {
    module,
    exports: module.exports,
    console,
    window,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    Date,
    CustomEvent: class {
      constructor(
        public type: string,
        public init?: unknown,
      ) {}
    },
    require(id: string) {
      if (id === "vue") return require("vue");
      assert.equal(id, "@tauri-apps/api/core");
      return { invoke, Channel };
    },
  });

  const restarts = () =>
    sent.filter(
      (msg) =>
        (msg.type === "setPlaylist" && msg.playIndex !== undefined) ||
        msg.type === "jumpToSong" ||
        msg.type === "jumpToSongAt",
    );

  // The backend moves on while no page is listening: a dead channel hears nothing of it.
  const moveWhileUnheard = (next: NativeSessionSnapshot, nextEpoch: number) => {
    channel = null;
    snapshot = next;
    epoch = nextEpoch;
  };

  return { ...module.exports, window, sent, restarts, emit, moveWhileUnheard };
}

async function attach(env: ReturnType<typeof environment>, storedPosition: number) {
  const sound = new env.NativeRustSound(sourceUrl);
  env.SoundManager.setCurrentSound(sound);
  let loaded = 0;
  sound.on("load", () => loaded++);
  await sound.load(storedPosition, { attachIdentity: identity });
  return { sound, loaded: () => loaded };
}

test("a late status reply attaches from the session snapshot instead of restarting", async () => {
  // The store still holds the track's load anchor from before the background
  // run, and the player loop is busy for longer than the status wait.
  const env = environment(session(), 700);
  const { sound, loaded } = await attach(env, 0);

  assert.equal(loaded(), 1);
  assert.deepEqual(env.restarts(), [], "a track the backend is playing must not be reloaded");
  assert.equal(sound.playing(), true);
  assert.ok(Math.abs(sound.position - 187.4) < 1, `position ${sound.position}`);

  // The reply lands afterwards: same track, so it only refines the clock.
  await wait(500);
  assert.deepEqual(env.restarts(), []);
  assert.equal(sound.playing(), true);
  assert.ok(sound.position >= 187.4);
});

test("a status reply that never arrives still attaches", async () => {
  const env = environment(session({ isPlaying: false, position: 42 }), Infinity);
  const { sound, loaded } = await attach(env, 0);

  assert.equal(loaded(), 1);
  assert.deepEqual(env.restarts(), []);
  assert.equal(sound.playing(), false);
  assert.ok(Math.abs(sound.position - 42) < 1e-6);
});

test("a prompt status reply attaches as before", async () => {
  const env = environment(session(), 20);
  const { sound, loaded } = await attach(env, 0);

  assert.equal(loaded(), 1);
  assert.deepEqual(env.restarts(), []);
  assert.equal(sound.playing(), true);
  assert.equal(env.sent.filter((msg) => msg.type === "syncStatus").length, 1);
});

test("a backend on another track is not adopted and the track loads normally", async () => {
  const env = environment(
    session({ identity: otherIdentity, musicId: "local:https://cdn.example/other" }),
    Infinity,
  );
  const { loaded } = await attach(env, 30);

  assert.equal(loaded(), 1);
  const [restart, ...rest] = env.restarts();
  assert.deepEqual(rest, []);
  assert.ok(restart && restart.type === "setPlaylist");
  assert.equal(restart.playIndex, 0);
  assert.equal(restart.initialPosition, 30);
});

test("an autoplay load starts playing without a play event before load or a second resume", async () => {
  const env = environment(null, Infinity);
  const sound = new env.NativeRustSound(sourceUrl);
  env.SoundManager.setCurrentSound(sound);
  const events: string[] = [];
  for (const name of ["load", "play", "pause"] as const) sound.on(name, () => events.push(name));
  await sound.load(0, { autoplay: true });

  const [load] = env.restarts();
  assert.ok(load && load.type === "setPlaylist");
  assert.equal(load.autoplay, true);
  assert.deepEqual(events, ["load"], "the load handler starts the track, once");
  assert.equal(sound.playing(), true);
  sound.play();
  assert.deepEqual(
    env.sent.filter((msg) => msg.type === "resumeAudio"),
    [],
    "the backend is already playing",
  );
});

test("one backend track change is announced once, whole, however many events describe it", async () => {
  const env = environment(session(), 20);
  const { sound } = await attach(env, 0);
  const changes: any[] = [];
  sound.on("trackchange", (change) => changes.push(change));

  const next = session({
    musicId: "local:https://cdn.example/track-2002.mp3?token=rust",
    identity: otherIdentity,
    playlistIndex: 4,
    position: 0,
    duration: 200,
  });
  const info = (statusFor(next, 0) as any).data.musicInfo;
  const quality = { bitrate: 320, sampleRate: 44100, channels: 2 };
  const changed: AudioThreadEvent = {
    type: "trackChanged",
    data: {
      timelineEpoch: 13,
      musicId: next.musicId,
      identity: next.identity,
      currentPlayIndex: next.playlistIndex,
      musicInfo: info,
      quality,
      isPlaying: true,
    },
  };
  const status = statusFor(next, 0) as any;
  status.data.timelineEpoch = 13;

  // The order the backend emits a planner advance in, plus a duplicate edge.
  env.emit(changed);
  env.emit(changed);
  env.emit({
    type: "loadAudio",
    data: {
      musicId: next.musicId,
      musicInfo: info,
      quality,
      currentPlayIndex: next.playlistIndex,
      identity: next.identity,
      timelineEpoch: 13,
    },
  });
  env.emit(status);
  env.emit({
    type: "nativePlannerAdvanced",
    data: {
      manifestRevision: 7,
      identity: otherIdentity,
      playlistIndex: next.playlistIndex,
      musicId: next.musicId,
    },
  } as AudioThreadEvent);
  env.emit(status);

  assert.equal(changes.length, 1);
  assert.deepEqual(
    { ...changes[0], position: Math.round(changes[0].position) },
    {
      timelineEpoch: 13,
      identity: otherIdentity,
      musicId: next.musicId,
      playlistIndex: 4,
      position: 0,
      duration: 200,
      isPlaying: true,
    },
  );
  // The new track's clock, not the old track's elapsed time carried over.
  assert.ok(sound.position < 5, `position ${sound.position}`);
  assert.equal(sound.duration(), 200);

  // A load the frontend asked for is not a backend-initiated change.
  env.emit({ ...changed, data: { ...(changed as any).data, timelineEpoch: 14, loadRequestId: 9 } });
  assert.equal(changes.length, 1);
});

test("a play status emitted before a pause was processed does not undo the pause", async () => {
  const env = environment(session(), 20);
  const { sound } = await attach(env, 0);
  assert.equal(sound.playing(), true);
  const events: string[] = [];
  for (const name of ["play", "pause"] as const) sound.on(name, () => events.push(name));

  sound.pause();
  // Still in flight: the backend has not taken the pause up, so this describes
  // the state the user just left.
  env.emit({ type: "playStatus", data: { isPlaying: true } });
  await wait(0);
  assert.equal(sound.playing(), false);
  // The pause's own answer, which acknowledges it.
  env.emit({ type: "playStatus", data: { isPlaying: false } });
  await wait(0);
  assert.equal(sound.playing(), false);
  assert.deepEqual(events, ["pause"], "one pause, no play bounced back in between");
});

test("audio quality updates reactively across boot attach and hello snapshot fallback", async () => {
  const flac = {
    bitrate: 912_000,
    sampleRate: 44_100,
    channels: 2,
    codec: "flac",
    bitsPerSample: 16,
  };

  // Path 1: `activeSound` is bound while `isLoadingSong` is already false (refresh / reopen),
  // before `syncStatus` arrives. A computed reading `getAudioQuality()` must recompute when
  // `syncStatus` lands instead of staying stuck at null.
  const env = environment(session(), 20);
  const sound = new env.NativeRustSound(sourceUrl);
  env.SoundManager.setCurrentSound(sound, 1001);
  const quality = computed(() => sound.getAudioQuality());
  assert.equal(quality.value, null);
  await sound.load(0, { attachIdentity: identity, autoplay: true });
  assert.deepEqual({ ...quality.value }, { bitrate: 320, sampleRate: 44100, channels: 2 });

  // Path 2: `syncStatus` times out and `_attachFromSnapshot` attaches from the `hello` snapshot.
  // Carrying `quality` on the snapshot populates the badge immediately without waiting on a
  // later sync round-trip.
  const slowEnv = environment(session({ quality: flac }), Infinity);
  const slowSound = new slowEnv.NativeRustSound(sourceUrl);
  slowEnv.SoundManager.setCurrentSound(slowSound, 1001);
  const slowQuality = computed(() => slowSound.getAudioQuality());
  assert.equal(slowQuality.value, null);
  await slowSound.load(0, { attachIdentity: identity, autoplay: false });
  assert.deepEqual({ ...slowQuality.value }, flac);
});

test("a track change missed while the event channel was down is adopted from the resync", async () => {
  const env = environment(session(), 20);
  const { sound } = await attach(env, 0);
  const changes: any[] = [];
  sound.on("trackchange", (change) => changes.push(change));

  // A notification skip while Android had closed the page's channel.
  const next = session({
    musicId: "local:https://cdn.example/track-2002.mp3?token=rust",
    identity: otherIdentity,
    playlistIndex: 4,
    position: 3,
    duration: 200,
  });
  env.moveWhileUnheard(next, 13);
  assert.equal(await sound.requestStatusSync(50), false, "nothing answers on a dead channel");

  // The foreground return: subscribe again, then ask for the status.
  await env.getAudioBackendTransport().resync?.();
  assert.equal(changes.length, 1, "the hello's snapshot carries the change");
  assert.deepEqual(
    { ...changes[0], position: Math.round(changes[0].position) },
    {
      timelineEpoch: 13,
      identity: otherIdentity,
      musicId: next.musicId,
      playlistIndex: 4,
      position: 3,
      duration: 200,
      isPlaying: true,
    },
  );
  assert.equal(await sound.requestStatusSync(200), true, "the new track's status is accepted");
  assert.equal(changes.length, 1, "and announces nothing again");
  assert.equal(sound.duration(), 200);

  // A resync on the same timeline is no change.
  await env.getAudioBackendTransport().resync?.();
  assert.equal(changes.length, 1);
});

test("a paused backend track change keeps the sound paused and still follows play/pause", async () => {
  const env = environment(session({ isPlaying: false }), 20);
  const { sound } = await attach(env, 0);
  assert.equal(sound.playing(), false);

  const changes: any[] = [];
  const events: string[] = [];
  sound.on("trackchange", (change) => changes.push(change));
  sound.on("play", () => events.push("play"));
  sound.on("pause", () => events.push("pause"));

  const next = session({
    musicId: "local:https://cdn.example/track-2002.mp3?token=rust",
    identity: otherIdentity,
    playlistIndex: 4,
    position: 0,
    duration: 200,
    isPlaying: false,
  });
  const info = (statusFor(next, 0) as any).data.musicInfo;
  env.emit({
    type: "trackChanged",
    data: {
      timelineEpoch: 13,
      musicId: next.musicId,
      identity: next.identity,
      currentPlayIndex: next.playlistIndex,
      musicInfo: info,
      quality: { bitrate: 320, sampleRate: 44100, channels: 2 },
      isPlaying: false,
    },
  });

  assert.equal(changes.length, 1);
  assert.equal(changes[0].isPlaying, false);
  assert.equal(sound.playing(), false);

  // Subsequent OS media play and pause still reach the listeners.
  env.emit({ type: "playStatus", data: { isPlaying: true } });
  env.emit({ type: "playStatus", data: { isPlaying: false } });
  assert.deepEqual(events, ["play", "pause"]);
  assert.equal(sound.playing(), false);
});

test("a resync hello reconciles a same-track pause missed while the channel was down", async () => {
  const env = environment(session({ isPlaying: true }), 20);
  const { sound } = await attach(env, 0);
  assert.equal(sound.playing(), true);

  const events: string[] = [];
  sound.on("play", () => events.push("play"));
  sound.on("pause", () => events.push("pause"));

  // Channel drops; user pauses the same track from the OS media notification.
  env.moveWhileUnheard(session({ isPlaying: false, phase: "paused", position: 190 }), 12);
  assert.equal(await sound.requestStatusSync(50), false);

  await env.getAudioBackendTransport().resync?.();
  assert.equal(sound.playing(), false, "hello snapshot reconciles the missed pause");
  assert.deepEqual(events, ["pause"]);

  // Channel drops again; user resumes from the notification.
  env.moveWhileUnheard(session({ isPlaying: true, phase: "playing", position: 192 }), 12);
  await env.getAudioBackendTransport().resync?.();
  assert.equal(sound.playing(), true);
  assert.deepEqual(events, ["pause", "play"]);
});

test("a causally newer backend track change supersedes an in-flight load cleanly", async () => {
  const env = environment(null, 20, { autoAnswerLoad: false });
  const sound = new env.NativeRustSound(sourceUrl);
  env.SoundManager.setCurrentSound(sound, 1001);

  const events: string[] = [];
  const changes: any[] = [];
  sound.on("load", () => events.push("load"));
  sound.on("loaderror", () => events.push("loaderror"));
  sound.on("pause", () => events.push("pause"));
  sound.on("trackchange", (change) => changes.push(change));

  const loading = sound.load(0, { autoplay: true });
  // Wait for setPlaylist to reach the backend (raising `ack`).
  await wait(20);
  assert.equal(env.restarts().length, 1);

  // MediaSession Next cancels the in-flight download and starts track 2002.
  const next = session({
    musicId: "local:https://cdn.example/track-2002.mp3?token=rust",
    identity: otherIdentity,
    playlistIndex: 4,
    position: 0,
    duration: 210,
    isPlaying: true,
  });
  env.emit({
    type: "trackChanged",
    data: {
      timelineEpoch: 14,
      musicId: next.musicId,
      identity: next.identity,
      currentPlayIndex: next.playlistIndex,
      musicInfo: (statusFor(next, 0) as any).data.musicInfo,
      quality: { bitrate: 320, sampleRate: 44100, channels: 2 },
      isPlaying: true,
    },
  });

  await loading;
  assert.equal(changes.length, 1);
  assert.deepEqual(events, [], "must not emit a stale load or loaderror for the superseded track");
  assert.equal(sound.playing(), true);

  // Because `_adoptBackendTrack` marked `_loaded = true`, a later OS pause is delivered.
  env.emit({ type: "playStatus", data: { isPlaying: false } });
  assert.equal(sound.playing(), false);
  assert.deepEqual(events, ["pause"]);
});

test("a backend pause before load settles is surfaced to the load handler", async () => {
  const env = environment(null, 20, { pauseDuringAutoplayLoad: true });
  const sound = new env.NativeRustSound(sourceUrl);
  env.SoundManager.setCurrentSound(sound, 1001);

  let pausedFlagAtLoad = false;
  let playingAtLoad = true;
  sound.once("load", () => {
    pausedFlagAtLoad = sound.wasPausedByBackendDuringLoad();
    playingAtLoad = sound.playing();
  });

  await sound.load(0, { autoplay: true });
  assert.equal(pausedFlagAtLoad, true);
  assert.equal(playingAtLoad, false);
});

test("a dated position is where the backend is now, however late it is heard and read", async () => {
  const env = environment(session(), 0);
  const { sound } = await attach(env, 187.4);
  await wait(10);
  const isAt = (expected: number) =>
    assert.ok(Math.abs(sound.position - expected) < 0.1, `${sound.position}, not ${expected}`);
  const report = (position: number, running: boolean, late = 0) =>
    env.emit(
      { type: "playPosition", data: { position, timelineEpoch: 12, running } },
      Date.now() - late,
    );

  report(190, true);
  isAt(190);
  // 600 ms on its way to a hidden page, which has not read the clock meanwhile.
  await wait(300);
  report(189.7, true, 600);
  isAt(190.3);

  // The clock ran ahead, as over a sleep of the machine: the backend is right, not the page.
  report(230, true);
  isAt(230);
  report(191, true);
  isAt(191);

  // A stall holds the position, whenever it is heard of, until the audio goes on.
  report(191, false, 5_000);
  env.emit({ type: "buffering", data: { musicId: `local:${sourceUrl}`, isBuffering: true } });
  assert.equal(sound.isBuffering(), true);
  await wait(200);
  isAt(191);
  report(191, true);
  env.emit({ type: "buffering", data: { musicId: `local:${sourceUrl}`, isBuffering: false } });
  await wait(200);
  isAt(191.2);
});
