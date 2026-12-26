import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import * as automix from "@gmplayer/automix";
import { identityForSong } from "@gmplayer/audio-protocol/identity";
import { sourceGraph } from "./sourceModule";

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The engine over a backend that only records what it is sent; nothing has played yet. */
function environment(deferResolution = false) {
  let now = 1_000;
  let timerId = 0;
  let playing = true;
  let position = 90;
  let handle: (event: unknown) => void = () => {};
  const timers = new Map<number, { at: number; callback: () => void }>();
  const sent: any[] = [];
  const commits: number[] = [];
  const resolutions: Array<(value: unknown) => void> = [];
  const sound = {
    kind: "backend",
    playing: () => playing,
    duration: () => 100,
    get position() {
      return position;
    },
    pause() {
      playing = false;
    },
    play() {
      playing = true;
    },
  };
  const prefetched: number[] = [];
  const cachedLyrics = new Map<number, unknown>();
  const shownLyrics: unknown[] = [];
  const music = {
    persistData: {
      playlists: [
        { id: 1, name: "A" },
        { id: 2, name: "B" },
      ],
      playSongIndex: 0,
      playSongMode: "normal",
      personalFmMode: false,
    },
    commitPlaySongIndex(index: number) {
      commits.push(index);
      this.persistData.playSongIndex = index;
    },
    songLyric: { lrc: [{ time: 0, content: "A" }] } as unknown,
    resetSongLyricState() {
      shownLyrics.push(null);
      this.songLyric = { lrc: [] };
    },
    setPlaySongLyric(lyric: unknown) {
      shownLyrics.push(lyric);
      this.songLyric = lyric;
    },
  } as any;
  const store = (value: unknown) => ({ __esModule: true, default: () => value });
  const load = sourceGraph(
    /AutoMix\/(AutoMixEngine|MixStage|NativeMix)$/,
    {
      "@gmplayer/automix": automix,
      "@gmplayer/audio-protocol/identity": { identityForSong },
      "@/store/musicData": store(music),
      "@/store/settingData": store({ autoMixEnabled: true, autoMixCrossfadeDuration: 8 }),
      "@/utils/lyrics/fetcher": {
        lyricFetcher: {
          prefetch: (id: number) => prefetched.push(id),
          peek: (id: number) => cachedLyrics.get(id) ?? null,
        },
      },
      "@/utils/AudioContext/sound/SoundManager": {
        SoundManager: { getCurrentSound: () => sound },
      },
      "@/utils/AudioContext/sound/types": { isBackendSound: (s: any) => s?.kind === "backend" },
      "@/utils/AudioContext/AutoMix/trackAdoption": {
        trackAdoption: { syncBackendTrack: async () => {} },
      },
      "@/utils/AudioContext/AutoMix/TrackAnalyses": { TrackAnalyses: class {} },
      "@/utils/AudioContext/AutoMix/WebPlanner": {
        WebPlanner: class {
          cancel() {}
        },
      },
      "@/utils/AudioContext/AutoMix/WebMix": {
        WebMix: class {
          preBuffer = { drop() {} };
          cancel() {}
        },
      },
      "@/utils/AudioContext/native/DeclaredMd5": { declaredMd5For: () => undefined },
      "@/utils/AudioContext/resolveSongUrl": {
        resolveSongUrl: () =>
          deferResolution
            ? new Promise((resolve) => resolutions.push(resolve))
            : Promise.resolve({ url: "https://example.test/next.mp3", source: "test" }),
      },
      "@/utils/tauri/audio/backendRuntime": { isNativeAudioBackendAvailable: () => true },
      "@/utils/tauri/audio/transport": {
        getAudioBackendTransport: () => ({
          send: (msg: unknown) => {
            sent.push(msg);
            return { acknowledgedBy: () => true };
          },
          connect: async () => {},
          subscribe: (listener: typeof handle) => {
            handle = listener;
            return () => {};
          },
        }),
      },
    },
    {
      Date: { now: () => now },
      setTimeout(callback: () => void, delay: number) {
        const id = ++timerId;
        timers.set(id, { at: now + delay, callback });
        return id;
      },
      clearTimeout(id: number) {
        timers.delete(id);
      },
    },
  );
  const { AutoMixEngine } = load("@/utils/AudioContext/AutoMix/AutoMixEngine");
  return {
    engine: new AutoMixEngine(),
    sound,
    music,
    sent,
    commits,
    prefetched,
    cachedLyrics,
    shownLyrics,
    sentTypes: () => sent.map((msg) => msg.type),
    /** The transition the backend was last asked to prepare. */
    transitionId: () => sent.findLast((msg) => msg.type === "automixPrepareNext")?.transitionId,
    /** Mirrors the store's `autoMixHidesLyrics`. */
    hidesLyrics() {
      const hidden = music.autoMixState?.hiddenLyric ?? null;
      return hidden !== null && hidden === music.songLyric;
    },
    async resolveNext() {
      resolutions.shift()?.({ url: "https://example.test/next.mp3", source: "test" });
      await settled();
    },
    event(type: string, data: unknown) {
      handle({ type, data });
    },
    advance(milliseconds: number) {
      now += milliseconds;
      if (playing) position += milliseconds / 1000;
      for (const [id, timer] of timers) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
  };
}

/** Song A plays, and the backend was asked for the mix into B; what was sent for it is forgotten. */
async function analyzing() {
  const env = environment();
  env.engine.onTrackStarted(env.sound, 1);
  await settled();
  const id = env.transitionId();
  assert.equal(env.engine.getState(), "analyzing");
  env.sent.length = 0;
  return Object.assign(env, {
    id,
    planned: (status = {}) =>
      env.event("automixStatus", {
        status: {
          state: "waiting",
          enabled: true,
          transitionId: id,
          currentIndex: 0,
          nextIndex: 1,
          crossfadeStart: 92,
          crossfadeDuration: 8,
          ...status,
        },
      }),
  });
}

/** As `analyzing`, and the backend has its plan. */
async function waiting() {
  const env = await analyzing();
  env.planned();
  assert.equal(env.engine.getState(), "waiting");
  return env;
}

test("a backend track change defers to the AutoMix target only during the handoff", async () => {
  const env = await waiting();
  // Prepared, not yet crossfading: a backend change now is a manual skip or a planner advance.
  assert.equal(env.engine.resolveActiveTransitionTargetIndex(5), 1, "the prepared target exists");
  assert.equal(env.engine.resolveHandoffTargetIndex(5), -1, "but does not explain a skip");
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.id });
  assert.equal(env.engine.resolveHandoffTargetIndex(5), 1, "during the crossfade it does");
});

test("deleting the song a transition heads for calls it off, before the commit only", async () => {
  const env = await waiting();
  assert.equal(env.engine.cancelIfHeadingFor(3), false, "another song: the transition stays");
  assert.deepEqual(env.sent, []);
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.id });
  assert.equal(env.engine.cancelIfHeadingFor(2), true);
  assert.deepEqual(
    env.sent.map((msg: any) => msg.type),
    ["automixCancel"],
  );
  assert.equal(env.engine.isHandoffActive(), false);

  // After the commit the store shows the incoming song; deleting it is deleting the playing song.
  const committed = await waiting();
  committed.event("automixCrossfadeStarted", { duration: 8, transitionId: committed.id });
  committed.event("automixCrossfadeComplete", {
    currentIndex: 1,
    transitionId: committed.id,
  });
  assert.equal(committed.engine.cancelIfHeadingFor(2), false);
  assert.deepEqual(committed.sent, []);
});

test("a native crossfade survives a long pause and accepts the backend's eventual handoff", async () => {
  const env = await waiting();
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.id });
  assert.equal(env.engine.pauseCrossfade(), true);
  env.advance(60_000);
  assert.equal(
    env.engine.getState(),
    "crossfading",
    "wall time must not fail a paused native transition",
  );
  assert.deepEqual(env.commits, []);
  env.engine.resumeCrossfade();
  env.event("automixCrossfadeComplete", { currentIndex: 1, transitionId: env.id });
  assert.deepEqual(env.commits, [1]);
  assert.equal(env.engine.getState(), "finishing");
});

test("the native lead-in waits for the backend to report the incoming deck buffered", async () => {
  const env = await waiting();
  assert.equal(env.music.autoMixState.incomingReady, false);
  env.event("automixIncomingReady", { transitionId: env.id + 1 });
  assert.equal(env.music.autoMixState.incomingReady, false, "another transition's deck");
  env.event("automixIncomingReady", { transitionId: env.id });
  assert.equal(env.music.autoMixState.incomingReady, true);
  env.event("automixError", { error: "AutoMix incoming audio missed its scheduled beat" });
  assert.equal(env.engine.getState(), "idle");
  assert.equal(env.music.autoMixState.incomingReady, true, "idle: no transition left to wait on");
});

test("the incoming lyrics are prefetched with the plan and shown at the commit", async () => {
  const env = await waiting();
  assert.deepEqual(env.prefetched, [2]);
  const lyric = { lrc: [{ time: 0, content: "B" }] };
  env.cachedLyrics.set(2, lyric);
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.id });
  assert.equal(env.hidesLyrics(), true, "the outgoing lyrics leave once B is audible");
  assert.deepEqual(env.shownLyrics, [], "hidden, not emptied: the layout keeps its lyrics");
  env.event("automixCrossfadeComplete", { currentIndex: 1, transitionId: env.id });
  assert.deepEqual(env.commits, [1]);
  assert.deepEqual(env.shownLyrics, [lyric]);
  assert.equal(env.hidesLyrics(), false);
});

test("a commit the backend's track change already made is not repeated", async () => {
  // Rust emits TrackChanged ahead of AutomixCrossfadeComplete, and its adoption commits B with
  // B's position; a second commit carries no time and reset the clock to 0 under the lyric windows.
  const env = await waiting();
  const lyric = { lrc: [{ time: 0, content: "B" }] };
  env.cachedLyrics.set(2, lyric);
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.id });
  env.music.persistData.playSongIndex = 1;
  env.event("automixCrossfadeComplete", { currentIndex: 1, transitionId: env.id });
  assert.deepEqual(env.commits, []);
  assert.deepEqual(env.shownLyrics, [lyric], "B's lyrics still replace the hidden ones");
  assert.equal(env.engine.getState(), "finishing");
});

test("lyrics not cached at the commit keep the outgoing ones hidden until the player sets B's", async () => {
  const env = await waiting();
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.id });
  env.event("automixCrossfadeComplete", { currentIndex: 1, transitionId: env.id });
  assert.deepEqual(env.commits, [1]);
  assert.deepEqual(env.shownLyrics, [], "not emptied: the lyric layout holds");
  assert.equal(env.hidesLyrics(), true);
  env.engine.cancelCrossfade();
  assert.equal(env.hidesLyrics(), true, "a cleared transition must not bring A's back under B");
  const lyric = { lrc: [{ time: 0, content: "B" }] };
  env.music.setPlaySongLyric(lyric);
  assert.equal(env.hidesLyrics(), false, "B's lyrics show as soon as they are set");
});

test("a transition called off after B entered shows the outgoing lyrics again", async () => {
  const env = await waiting();
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.id });
  assert.equal(env.hidesLyrics(), true);
  env.event("automixError", { error: "AutoMix incoming audio missed its scheduled beat" });
  assert.equal(env.engine.getState(), "idle");
  assert.equal(env.hidesLyrics(), false);
  assert.deepEqual(env.shownLyrics, [], "they never left the store");
});

test("a seek interrupts an uncommitted transition but not a committed one", async () => {
  const env = await waiting();
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.id });
  env.engine.interruptForSeek();
  assert.equal(env.engine.getState(), "idle");
  assert.ok(env.sent.some((msg: any) => msg.type === "automixCancel"));

  const committed = await waiting();
  committed.event("automixCrossfadeStarted", { duration: 8, transitionId: committed.id });
  committed.event("automixCrossfadeComplete", {
    currentIndex: 1,
    transitionId: committed.id,
  });
  committed.engine.interruptForSeek();
  assert.equal(committed.engine.getState(), "finishing", "the seek belongs to the new song");
  assert.ok(!committed.sent.some((msg: any) => msg.type === "automixCancel"));
});

test("the transition state starts at the outgoing song's outro, bounded by the crossfade", async () => {
  const leadIn = async (outroStart: number | null) => {
    const env = await analyzing();
    env.planned({ crossfadeStart: 250, outroStart });
    return env.music.autoMixState.leadInStart;
  };
  assert.equal(await leadIn(230), 230);
  assert.equal(await leadIn(100), 205, "no more than 45 s ahead of the mix");
  assert.equal(await leadIn(260), 250, "never after the mix starts");
  assert.equal(await leadIn(null), 242, "without an analysis, one crossfade length ahead");
});

test("pausing just before a native cue preserves it until playback reaches it after resume", async () => {
  const env = await waiting();
  env.sound.pause();
  env.advance(60_000);
  env.engine.monitorPlayback(env.sound);
  assert.equal(env.engine.getState(), "waiting");
  assert.deepEqual(env.sent, []);
  assert.deepEqual(env.commits, []);

  env.sound.play();
  env.engine.monitorPlayback(env.sound);
  assert.deepEqual(env.sent, [], "elapsed pause time must not reach the cue");
  env.advance(2_000);
  env.engine.monitorPlayback(env.sound);
  env.engine.monitorPlayback(env.sound);
  assert.deepEqual(env.sentTypes(), ["automixForceStart"], "given once");
});

test("pausing while native analysis or preparation is pending preserves the backend plan", async () => {
  for (const env of [await analyzing(), await waiting()]) {
    const phase = env.engine.getState();
    env.sound.pause();
    env.engine.monitorPlayback(env.sound);
    assert.equal(env.engine.getState(), phase);
    assert.deepEqual(env.sent, [], "pause must not send automixCancel");
    assert.equal(env.engine.isHandoffActive(), true, "the transition stands");
  }
});

test("a backend track advance re-arms native preparation without cancelling", async () => {
  const env = await waiting();
  env.music.persistData.playSongIndex = 1;
  env.engine.onTrackStarted(env.sound, 2);
  assert.equal(env.engine.getState(), "analyzing");
  assert.equal(env.engine.resolveActiveTransitionTargetIndex(5), 0, "on to the next song");
  await settled();
  assert.deepEqual(env.sentTypes(), ["automixConfigure", "automixPrepareNext"]);
  assert.notEqual(env.transitionId(), env.id);
  assert.deepEqual(env.sent[1].currentIdentity, { provider: "netease", id: "2" });
});

test("a late URL resolution cannot prepare the retired track or clear a newer prepare", async () => {
  const env = environment(true);
  env.engine.onTrackStarted(env.sound, 1);
  env.engine.onTrackStarted({ ...env.sound }, 1);
  await env.resolveNext();
  assert.deepEqual(env.sent, [], "a retired resolution must not publish configure or prepare");
  assert.equal(env.engine.getState(), "analyzing", "nor clear the new one");
  await env.resolveNext();
  assert.deepEqual(env.sentTypes(), ["automixConfigure", "automixPrepareNext"]);
  assert.deepEqual(env.sent[1].currentIdentity, { provider: "netease", id: "1" });
  assert.deepEqual(env.sent[1].nextIdentity, { provider: "netease", id: "2" });
});

test("a failed native mix is not prepared again until another song starts", async () => {
  const env = await analyzing();
  env.event("automixError", { error: "decode failed" });
  assert.equal(env.engine.getState(), "idle");
  env.engine.monitorPlayback(env.sound);
  assert.equal(env.engine.getState(), "idle", "not on the next frame");
  env.engine.onTrackStarted(env.sound, 1);
  assert.equal(env.engine.getState(), "idle", "nor on a resume");
  env.music.persistData.playSongIndex = 1;
  env.engine.onTrackStarted(env.sound, 2);
  assert.equal(env.engine.getState(), "analyzing");
});

test("a web mix over before its song was heard still asks that song to play again", async () => {
  const timers: Array<{ at: number; run: () => void }> = [];
  const sound = () => ({
    plays: 0,
    heard: false,
    play() {
      this.plays++;
    },
    playing() {
      return this.heard;
    },
    once() {},
    fade() {},
    setVolume() {},
    stop() {},
    unload() {},
    getGainNode: () => null,
    position: 99,
    duration: () => 100,
  });
  const [outgoing, incoming] = [sound(), sound()];
  let current = outgoing;
  const transition = {};
  const stage = {
    songs: { nextIndex: 1, next: { id: 2 } },
    transition: null as unknown,
    phase: "crossfading",
    paused: false,
    settings: {},
    music: { persistData: { playVolume: 1 } },
    begin: () => (stage.transition = transition),
    enter: (phase: string) => (stage.phase = phase),
    hideOutgoingLyric() {},
    commit() {},
    showCommittedLyric() {},
    settle: () => (stage.transition = null),
  };
  const load = sourceGraph(
    /AutoMix\/WebMix$/,
    {
      "@gmplayer/automix": {
        planCrossfade: () => ({ params: { duration: 0.5, incomingGain: 1, outroType: null } }),
      },
      "@/utils/AudioContext/AudioContextManager": { AudioContextManager: { getContext() {} } },
      "@/utils/AudioContext/sound/SoundManager": {
        SoundManager: {
          getCurrentSound: () => current,
          getOutgoingSound: () => outgoing,
          beginTransition: (next: typeof current) => (current = next),
          unloadOutgoing() {},
        },
      },
      "@/utils/AudioContext/AutoMix/CrossfadeScheduler": {
        CrossfadeScheduler: class {
          getIncomingGainAdjustment = () => 1;
        },
      },
      "@/utils/AudioContext/AutoMix/PreBuffer": {
        PreBuffer: class {
          take = () => ({ sound: incoming, analysis: null, sourceUrl: "" });
        },
      },
      "@/utils/AudioContext/AutoMix/trackAdoption": {
        trackAdoption: { adoptIncomingSound() {}, handOffToBackend: async () => {} },
      },
    },
    {
      setTimeout: (run: () => void, at: number) => timers.push({ at, run }),
      clearTimeout() {},
    },
  );
  const { WebMix } = load("@/utils/AudioContext/AutoMix/WebMix");
  await new WebMix(stage, {}).start(null);
  for (const { run } of timers.sort((a, b) => a.at - b.at)) run();
  assert.equal(stage.phase, "finishing");
  assert.equal(incoming.plays, 2);
});

test("a backend seek cancellation allows the same track to prepare again", async () => {
  for (const env of [await analyzing(), await waiting()]) {
    env.planned({ state: "idle" });
    assert.equal(env.engine.getState(), "idle", "Rust discarded the plan on seek");
    assert.deepEqual(env.sent, [], "adopting cancellation must not send another cancel");
    env.engine.monitorPlayback(env.sound);
    assert.equal(env.engine.getState(), "analyzing");
    await settled();
    assert.notEqual(env.transitionId(), env.id);
  }
});

test("a backend seek cancelling a running crossfade returns to the outgoing song", async () => {
  const env = await waiting();
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.id });
  assert.equal(env.hidesLyrics(), true);
  env.event("automixStatus", {
    status: { state: "idle", enabled: true, currentIndex: 0, transitionId: env.id },
  });
  assert.equal(env.engine.getState(), "idle", "the OS seek cancelled the mix before its handoff");
  assert.equal(env.hidesLyrics(), false);
  assert.deepEqual(env.commits, []);
  assert.ok(!env.sent.some((msg: any) => msg.type === "automixCancel"));
});

test("configuration idle snapshots and retired cancellations preserve a new prepare", async () => {
  const env = await analyzing();
  for (const transitionId of [null, env.id + 1]) {
    env.planned({ state: "idle", transitionId });
    assert.equal(env.engine.getState(), "analyzing");
  }
  env.planned();
  assert.equal(env.engine.getState(), "waiting", "its own plan is still accepted");
});

function loadAutoMixTransitionModule() {
  const mod = { exports: {} as any };
  const code = transformSync(readFileSync("src/composables/useAutoMixTransition.ts", "utf8"), {
    loader: "ts",
    format: "cjs",
  }).code;
  runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require: () => ({}),
  });
  return mod.exports;
}

test("resuming the same track after a pause keeps an active native lead-in intact", async () => {
  const env = await analyzing();
  env.planned({ outroStart: 80 });
  env.event("automixIncomingReady", { transitionId: env.id });

  env.sound.pause();
  env.sound.play();
  // Every `play` event comes here, a resume too.
  env.engine.onTrackStarted(env.sound, 1);
  await settled();

  assert.equal(env.engine.getState(), "waiting");
  assert.equal(env.music.autoMixState.phase, "waiting");
  assert.equal(env.music.autoMixState.incomingReady, true);
  assert.equal(env.music.autoMixState.leadInStart, 80);
  assert.deepEqual(env.sent, [], "resume must not prepare again");
});

test("re-starting with a new sound or changed next song re-arms native preparation", async () => {
  const env = await waiting();
  // The queue's next song changed while paused.
  env.music.persistData.playlists[1] = { id: 3, name: "C" };
  env.engine.onTrackStarted(env.sound, 1);
  assert.equal(env.engine.getState(), "analyzing");
  await settled();
  const second = env.transitionId();
  assert.notEqual(second, env.id);
  assert.deepEqual(env.sent.at(-1).nextIdentity, { provider: "netease", id: "3" });

  // Another sound of the same song.
  env.engine.onTrackStarted({ ...env.sound }, 1);
  assert.equal(env.engine.getState(), "analyzing");
  await settled();
  assert.notEqual(env.transitionId(), second);
});

test("player bar transition phase leaves active while paused and returns cleanly on resume", () => {
  const { resolveAutoMixBarPhase } = loadAutoMixTransitionModule();
  const leadInBase = {
    phase: "waiting" as const,
    incomingSongId: 2,
    incomingReady: true,
    crossfadeStartTime: 92,
    leadInStart: 80,
    currentTime: 85,
  };

  assert.equal(resolveAutoMixBarPhase({ ...leadInBase, isPlaying: true }), "active");
  assert.equal(resolveAutoMixBarPhase({ ...leadInBase, isPlaying: false }), "none");
  assert.equal(resolveAutoMixBarPhase({ ...leadInBase, isPlaying: true }), "active");

  const crossfadeBase = { ...leadInBase, phase: "crossfading" as const, currentTime: 94 };
  assert.equal(resolveAutoMixBarPhase({ ...crossfadeBase, isPlaying: true }), "active");
  assert.equal(resolveAutoMixBarPhase({ ...crossfadeBase, isPlaying: false }), "none");
  assert.equal(resolveAutoMixBarPhase({ ...crossfadeBase, isPlaying: true }), "active");

  assert.equal(
    resolveAutoMixBarPhase({ ...crossfadeBase, phase: "finishing", isPlaying: true }),
    "committed",
  );
  assert.equal(
    resolveAutoMixBarPhase({ ...crossfadeBase, phase: "idle", isPlaying: true }),
    "none",
  );
});

// Types say so too, but CI does not check them. A method that was missing threw before the queue
// was touched, while the lifecycle test, which mocks getAutoMixEngine, kept passing.
test("every getAutoMixEngine().method( call names a method the engine has", () => {
  const engine = readFileSync("src/utils/AudioContext/AutoMix/AutoMixEngine.ts", "utf8");
  const defined = new Set([...engine.matchAll(/^  (\w+)\(/gm)].map((m) => m[1]));
  const files = (readdirSync("src", { recursive: true }) as string[]).filter((f) =>
    /\.(ts|vue)$/.test(f),
  );
  const missing: string[] = [];
  for (const file of files) {
    const source = readFileSync(`src/${file}`, "utf8");
    for (const [, method] of source.matchAll(/getAutoMixEngine\(\)\.(\w+)\(/g)) {
      if (!defined.has(method)) missing.push(`${file}: ${method}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("B's clock is taken when the mix is heard: its entry against A's position", async () => {
  const env = await waiting();
  env.event("automixCrossfadeStarted", {
    duration: 8,
    incomingStart: 2,
    incomingDuration: 200,
    transitionId: env.id,
  });
  assert.equal(env.music.autoMixState.incomingTimeOffset, 2 - 90);
  assert.equal(env.music.autoMixState.incomingDuration, 200);
});

function communication(music: any) {
  const emitted: Array<{ label: string; event: string; payload: any }> = [];
  const load = (path: string, imports: Record<string, unknown>) => {
    const module = { exports: {} as any };
    runInNewContext(
      transformSync(readFileSync(path, "utf8"), { loader: "ts", format: "cjs" }).code,
      {
        module,
        exports: module.exports,
        console,
        require: (id: string) => imports[id] ?? {},
      },
    );
    return module.exports;
  };
  const types = load("src/utils/tauri/player/types.ts", {});
  const imports: Record<string, unknown> = {
    vue: { toRaw: (value: unknown) => value, watch() {} },
    "@/store": {
      musicStore: () => music,
      settingStore: () => ({}),
      siteStore: () => ({ songPicColor: "" }),
    },
    "@/utils/ncm/coverUrl": { coverUrl: (url: string) => url },
    "@/utils/AudioContext/sound/SoundManager": { SoundManager: { getCurrentSound: () => null } },
    "../core/runtime": {
      isTauri: () => true,
      getTauri: () => ({
        event: {
          emitTo: async (label: string, event: string, payload: unknown) =>
            emitted.push({ label, event, payload }),
        },
      }),
    },
    "../window/manager": { windowManager: { setWindowEffectColor: async () => {} } },
    "./types": types,
  };
  imports["./payloads"] = load("src/utils/tauri/player/payloads.ts", imports);
  imports["./openWindows"] = load("src/utils/tauri/player/openWindows.ts", imports);
  const exports = load("src/utils/tauri/player/communication.ts", imports);
  return {
    /** The state payload the mini player gets. */
    state() {
      emitted.length = 0;
      exports.broadcastPlayerState();
      return emitted.find((entry) => entry.label === "mini-player")!.payload;
    },
  };
}

test("the other windows show the incoming song as soon as the mix is heard, on its own clock", () => {
  const playlists = [
    { id: 1, name: "A", artist: [{ id: 1, name: "a" }], album: {} },
    { id: 2, name: "B", artist: [{ id: 2, name: "b" }], album: {} },
  ];
  const music = {
    persistData: { playlists, playSongIndex: 0, playVolume: 1, playSongMode: "normal" },
    get getPlaySongData() {
      return playlists[this.persistData.playSongIndex];
    },
    getPlaylists: playlists,
    getCrossfadeTargetIndex: 1,
    getPlaySongTime: { currentTime: 95, duration: 100 },
    getPlayState: true,
    isLoadingSong: false,
    getSongIsLike: () => false,
    autoMixState: { phase: "waiting", incomingTimeOffset: -88, incomingDuration: 200 },
  };
  const windows = communication(music);
  assert.equal(windows.state().songId, 1, "a scheduled mix is not heard yet");

  music.autoMixState.phase = "crossfading";
  const mixing = windows.state();
  assert.equal(mixing.songId, 2);
  assert.equal(mixing.title, "B");
  assert.equal(mixing.currentTime, 7, "A's 95 s, shifted to B's entry");
  assert.equal(mixing.duration, 200);
  assert.equal(mixing.mixing, true);

  // The commit: the store names B on the backend's clock, and the mix is no longer shown.
  music.autoMixState.phase = "finishing";
  music.persistData.playSongIndex = 1;
  music.getPlaySongTime = { currentTime: 7.2, duration: 201 };
  const committed = windows.state();
  assert.equal(committed.songId, 2);
  assert.equal(committed.currentTime, 7.2);
  assert.equal(committed.duration, 201);
  assert.equal(committed.mixing, false);
});
