import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { identityForSong } from "@gmplayer/audio-protocol/identity";

function environment(deferResolution = false) {
  let now = 0;
  let timerId = 0;
  let playing = true;
  let position = 90;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const sent: unknown[] = [];
  const commits: number[] = [];
  const resolutions: Array<(value: unknown) => void> = [];
  const sound = {
    kind: "backend",
    getSourceUrl: () => "https://example.test/current.mp3",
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
  const prefetched: number[] = [];
  const cachedLyrics = new Map<number, unknown>();
  const shownLyrics: unknown[] = [];
  const imports: Record<string, unknown> = {
    "../../lyrics/fetcher": {
      lyricFetcher: {
        prefetch: (id: number) => prefetched.push(id),
        peek: (id: number) => cachedLyrics.get(id) ?? null,
      },
    },
    "../sound/SoundManager": { SoundManager: { getCurrentSound: () => sound } },
    "../sound/types": { isBackendSound: (s: any) => s?.kind === "backend" },
    "./trackAdoption": { trackAdoption: { syncBackendTrack: async () => {} } },
    "../../tauri/audio/backendRuntime": { isNativeAudioBackendAvailable: () => true },
    "@gmplayer/audio-protocol/identity": { identityForSong },
    "../../tauri/audio/transport": {
      getAudioBackendTransport: () => ({
        send: (msg: unknown) => {
          sent.push(msg);
          return { acknowledgedBy: () => true };
        },
        connect: async () => {},
        subscribe: () => () => {},
      }),
    },
    "../native/DeclaredMd5": { declaredMd5For: () => undefined },
    "../resolveSongUrl": {
      resolveSongUrl: () =>
        deferResolution
          ? new Promise((resolve) => resolutions.push(resolve))
          : Promise.resolve({ url: "https://example.test/next.mp3", source: "test" }),
    },
  };
  const module = { exports: {} as any };
  const code = transformSync(
    readFileSync("src/utils/AudioContext/AutoMix/TransitionStateMachine.ts", "utf8"),
    {
      loader: "ts",
      format: "cjs",
      define: { "import.meta.env.DEV": "false" },
    },
  ).code;
  runInNewContext(code, {
    module,
    exports: module.exports,
    console,
    Date: { now: () => now },
    setTimeout(callback: () => void, delay: number) {
      const id = ++timerId;
      timers.set(id, { at: now + delay, callback });
      return id;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
    require(id: string) {
      return imports[id] ?? {};
    },
  });
  const state = new module.exports.TransitionStateMachine(
    { getProgress: () => 0, cancel() {} },
    { cleanup() {} },
    {},
    {},
    { cleanup() {} },
  );
  state._storesReady = true;
  state._musicStoreRef = music;
  state._settingStoreRef = { autoMixEnabled: true };
  state._state = "waiting";
  state._nativeAutoMixReady = true;
  state._nativeNextIndex = 1;
  const transitionId = state._beginTransition(
    "native",
    0,
    1,
    "waiting",
    music.persistData.playlists[0],
    music.persistData.playlists[1],
  );
  return {
    state,
    sound,
    music,
    sent,
    commits,
    transitionId,
    prefetched,
    cachedLyrics,
    shownLyrics,
    /** Mirrors the store's `autoMixHidesLyrics`. */
    hidesLyrics() {
      const hidden = music.autoMixState?.hiddenLyric ?? null;
      return hidden !== null && hidden === music.songLyric;
    },
    resolveNext() {
      resolutions.shift()?.({ url: "https://example.test/next.mp3", source: "test" });
    },
    event(type: string, data: unknown) {
      state._handleNativeAutoMixEvent({ type, data });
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

test("a backend track change defers to the AutoMix target only during the handoff", () => {
  const env = environment();
  // Prepared, not yet crossfading: a backend change now is a manual skip or a planner advance.
  assert.equal(env.state.resolveActiveTransitionTargetIndex(5), 1, "the prepared target exists");
  assert.equal(env.state.resolveHandoffTargetIndex(5), -1, "but does not explain a skip");
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.transitionId });
  assert.equal(env.state.resolveHandoffTargetIndex(5), 1, "during the crossfade it does");
});

test("deleting the song a transition heads for calls it off, before the commit only", () => {
  const env = environment();
  assert.equal(env.state.cancelIfHeadingFor(3), false, "another song: the transition stays");
  assert.deepEqual(env.sent, []);
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.transitionId });
  assert.equal(env.state.cancelIfHeadingFor(2), true);
  assert.deepEqual(
    env.sent.map((msg: any) => msg.type),
    ["automixCancel"],
  );
  assert.equal(env.state.isHandoffActive(), false);

  // After the commit the store shows the incoming song; deleting it is deleting the playing song.
  const committed = environment();
  committed.event("automixCrossfadeStarted", { duration: 8, transitionId: committed.transitionId });
  committed.event("automixCrossfadeComplete", {
    currentIndex: 1,
    transitionId: committed.transitionId,
  });
  assert.equal(committed.state.cancelIfHeadingFor(2), false);
  assert.deepEqual(committed.sent, []);
});

test("a native crossfade survives a long pause and accepts the backend's eventual handoff", () => {
  const env = environment();
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.transitionId });
  assert.equal(env.state.pauseCrossfade(), true);
  env.advance(60_000);
  assert.equal(
    env.state.getState(),
    "crossfading",
    "wall time must not fail a paused native transition",
  );
  assert.deepEqual(env.commits, []);
  env.state.resumeCrossfade();
  env.event("automixCrossfadeComplete", { currentIndex: 1, transitionId: env.transitionId });
  assert.deepEqual(env.commits, [1]);
  assert.equal(env.state.getState(), "finishing");
});

test("the native lead-in waits for the backend to report the incoming deck buffered", () => {
  const env = environment();
  env.state._updateStoreState();
  assert.equal(env.music.autoMixState.incomingReady, false);
  env.event("automixIncomingReady", { transitionId: env.transitionId + 1 });
  assert.equal(env.music.autoMixState.incomingReady, false, "another transition's deck");
  env.event("automixIncomingReady", { transitionId: env.transitionId });
  assert.equal(env.music.autoMixState.incomingReady, true);
  env.event("automixError", { error: "AutoMix incoming audio missed its scheduled beat" });
  assert.equal(env.state.getState(), "idle");
  assert.equal(env.music.autoMixState.incomingReady, true, "idle: no transition left to wait on");
  assert.equal(env.state._nativeIncomingReady, false);
});

test("the incoming lyrics are prefetched with the plan and shown at the commit", () => {
  const env = environment();
  assert.deepEqual(env.prefetched, [2]);
  const lyric = { lrc: [{ time: 0, content: "B" }] };
  env.cachedLyrics.set(2, lyric);
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.transitionId });
  assert.equal(env.hidesLyrics(), true, "the outgoing lyrics leave once B is audible");
  assert.deepEqual(env.shownLyrics, [], "hidden, not emptied: the layout keeps its lyrics");
  env.event("automixCrossfadeComplete", { currentIndex: 1, transitionId: env.transitionId });
  assert.deepEqual(env.commits, [1]);
  assert.deepEqual(env.shownLyrics, [lyric]);
  assert.equal(env.hidesLyrics(), false);
});

test("a commit the backend's track change already made is not repeated", () => {
  // Rust emits TrackChanged ahead of AutomixCrossfadeComplete, and its adoption commits B with
  // B's position; a second commit carries no time and reset the clock to 0 under the lyric windows.
  const env = environment();
  const lyric = { lrc: [{ time: 0, content: "B" }] };
  env.cachedLyrics.set(2, lyric);
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.transitionId });
  env.music.persistData.playSongIndex = 1;
  env.event("automixCrossfadeComplete", { currentIndex: 1, transitionId: env.transitionId });
  assert.deepEqual(env.commits, []);
  assert.deepEqual(env.shownLyrics, [lyric], "B's lyrics still replace the hidden ones");
  assert.equal(env.state.getState(), "finishing");
});

test("lyrics not cached at the commit keep the outgoing ones hidden until the player sets B's", () => {
  const env = environment();
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.transitionId });
  env.event("automixCrossfadeComplete", { currentIndex: 1, transitionId: env.transitionId });
  assert.deepEqual(env.commits, [1]);
  assert.deepEqual(env.shownLyrics, [], "not emptied: the lyric layout holds");
  assert.equal(env.hidesLyrics(), true);
  env.state.cancelCrossfade();
  assert.equal(env.hidesLyrics(), true, "a cleared transition must not bring A's back under B");
  const lyric = { lrc: [{ time: 0, content: "B" }] };
  env.music.setPlaySongLyric(lyric);
  assert.equal(env.hidesLyrics(), false, "B's lyrics show as soon as they are set");
});

test("a transition called off after B entered shows the outgoing lyrics again", () => {
  const env = environment();
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.transitionId });
  assert.equal(env.hidesLyrics(), true);
  env.event("automixError", { error: "AutoMix incoming audio missed its scheduled beat" });
  assert.equal(env.state.getState(), "idle");
  assert.equal(env.hidesLyrics(), false);
  assert.deepEqual(env.shownLyrics, [], "they never left the store");
});

test("a seek interrupts an uncommitted transition but not a committed one", () => {
  const env = environment();
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.transitionId });
  env.state.interruptForSeek();
  assert.equal(env.state.getState(), "idle");
  assert.ok(env.sent.some((msg: any) => msg.type === "automixCancel"));

  const committed = environment();
  committed.event("automixCrossfadeStarted", { duration: 8, transitionId: committed.transitionId });
  committed.event("automixCrossfadeComplete", {
    currentIndex: 1,
    transitionId: committed.transitionId,
  });
  committed.state.interruptForSeek();
  assert.equal(committed.state.getState(), "finishing", "the seek belongs to the new song");
  assert.ok(!committed.sent.some((msg: any) => msg.type === "automixCancel"));
});

test("the transition state starts at the outgoing song's outro, bounded by the crossfade", () => {
  const leadIn = (outroStart: number | null | undefined) => {
    const env = environment();
    env.state._state = "analyzing";
    env.event("automixStatus", {
      status: {
        state: "waiting",
        enabled: true,
        transitionId: env.transitionId,
        currentIndex: 0,
        nextIndex: 1,
        crossfadeStart: 250,
        crossfadeDuration: 8,
        outroStart,
      },
    });
    return env.music.autoMixState.leadInStart;
  };
  assert.equal(leadIn(230), 230);
  assert.equal(leadIn(100), 205, "no more than 45 s ahead of the mix");
  assert.equal(leadIn(260), 250, "never after the mix starts");
  assert.equal(leadIn(null), 242, "without an analysis, one crossfade length ahead");
});

test("pausing just before a native cue preserves it until playback reaches it after resume", () => {
  const env = environment();
  env.state._crossfadeStartTime = 92;
  env.sound.pause();
  env.advance(60_000);
  env.state.monitorPlayback(env.sound);
  assert.equal(env.state.getState(), "waiting");
  assert.equal(env.state._nativeAutoMixReady, true);
  assert.deepEqual(env.sent, []);
  assert.deepEqual(env.commits, []);

  env.sound.play();
  env.state.monitorPlayback(env.sound);
  assert.deepEqual(env.sent, [], "elapsed pause time must not reach the cue");
  env.advance(2_000);
  env.state.monitorPlayback(env.sound);
  assert.equal(env.sent.length, 1);
  assert.equal((env.sent[0] as any).type, "automixForceStart");
});

test("pausing while native analysis or preparation is pending preserves the backend plan", () => {
  for (const phase of ["analyzing", "waiting"]) {
    const env = environment();
    env.state._state = phase;
    env.sound.pause();
    env.state.monitorPlayback(env.sound);
    assert.equal(env.state.getState(), phase);
    assert.deepEqual(env.sent, [], "pause must not send automixCancel");
    assert.equal(env.state._activeTransition.id, env.transitionId);
  }
});

test("a backend track advance re-arms native preparation instead of retaining the previous ready flag", () => {
  const env = environment(true);
  env.music.persistData.playSongIndex = 1;
  env.state.onTrackStarted(env.sound, 2);
  assert.equal(env.state.getState(), "analyzing");
  assert.equal(env.state._nativeAutoMixPreparing, true);
  assert.equal(env.state._nativeAutoMixReady, false);
  assert.equal(env.state._nativeNextIndex, 0);
  assert.equal(env.state._activeTransition.fromSongId, 2);
  assert.notEqual(env.state._activeTransition.id, env.transitionId);
  assert.deepEqual(env.sent, [], "re-arming must not cancel the backend's playing sound");
});

test("a late URL resolution cannot prepare the retired track or clear a newer prepare", async () => {
  const env = environment(true);
  env.state._nativeAutoMixReady = false;
  env.state._startNativeAutoMixPrepare(100);
  const retired = env.state._activeTransition.id;
  env.state._clearTransition(retired);
  env.state._nativeAutoMixPreparing = false;
  env.state._nativeAutoMixReady = false;
  env.state._startNativeAutoMixPrepare(100);
  const current = env.state._activeTransition.id;
  assert.notEqual(current, retired);
  env.resolveNext();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(env.sent, [], "retired resolution must not publish configure/prepare");
  assert.equal(
    env.state._nativeAutoMixPreparing,
    true,
    "old finally must not clear the new in-flight state",
  );
  env.resolveNext();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const prepares = env.sent.filter((msg: any) => msg.type === "automixPrepareNext") as any[];
  assert.equal(prepares.length, 1);
  assert.equal(prepares[0].transitionId, current);
  assert.deepEqual(prepares[0].currentIdentity, { provider: "netease", id: "1" });
  assert.deepEqual(prepares[0].nextIdentity, { provider: "netease", id: "2" });
});

test("a backend seek cancellation allows the same track to prepare again", () => {
  for (const phase of ["analyzing", "waiting"]) {
    const env = environment(true);
    env.state._state = phase;
    env.state._nativeAutoMixPreparing = phase === "analyzing";
    env.event("automixStatus", {
      status: { state: "idle", enabled: true, currentIndex: 0, transitionId: env.transitionId },
    });
    assert.equal(env.state.getState(), "idle", "Rust discarded the plan on seek");
    assert.equal(env.state._nativeAutoMixReady, false);
    assert.equal(env.state._nativeAutoMixPreparing, false);
    assert.deepEqual(env.sent, [], "adopting cancellation must not send another cancel");
    env.state._handleIdle(90, 100);
    assert.equal(env.state.getState(), "analyzing");
    assert.notEqual(env.state._activeTransition.id, env.transitionId);
  }
});

test("a backend seek cancelling a running crossfade returns to the outgoing song", () => {
  const env = environment();
  env.event("automixCrossfadeStarted", { duration: 8, transitionId: env.transitionId });
  assert.equal(env.hidesLyrics(), true);
  env.event("automixStatus", {
    status: { state: "idle", enabled: true, currentIndex: 0, transitionId: env.transitionId },
  });
  assert.equal(env.state.getState(), "idle", "the OS seek cancelled the mix before its handoff");
  assert.equal(env.hidesLyrics(), false);
  assert.deepEqual(env.commits, []);
  assert.ok(!env.sent.some((msg: any) => msg.type === "automixCancel"));
});

test("configuration idle snapshots and retired cancellations preserve a new prepare", () => {
  const env = environment();
  env.state._state = "analyzing";
  env.state._nativeAutoMixPreparing = true;
  for (const transitionId of [null, env.transitionId + 1]) {
    env.event("automixStatus", {
      status: { state: "idle", enabled: true, currentIndex: 0, transitionId },
    });
    assert.equal(env.state.getState(), "analyzing");
    assert.equal(env.state._activeTransition.id, env.transitionId);
  }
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
  const env = environment();
  env.state._state = "idle";
  env.state._nativeAutoMixReady = false;
  env.state._activeTransition = null;
  env.state.onTrackStarted(env.sound, 1);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const preparedId = env.state._activeTransition.id;
  env.event("automixStatus", {
    status: {
      state: "waiting",
      enabled: true,
      transitionId: preparedId,
      currentIndex: 0,
      nextIndex: 1,
      crossfadeStart: 92,
      crossfadeDuration: 8,
      outroStart: 80,
    },
  });
  env.event("automixIncomingReady", { transitionId: preparedId });
  const sentBeforeResume = env.sent.length;

  env.sound.pause();
  env.sound.play();
  // `handleNativePlay` runs `onTrackStarted` on every `play` event, including resume.
  env.state.onTrackStarted(env.sound, 1);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(env.state.getState(), "waiting");
  assert.equal(env.music.autoMixState.phase, "waiting");
  assert.equal(env.music.autoMixState.incomingReady, true);
  assert.equal(env.music.autoMixState.leadInStart, 80);
  assert.equal(env.state._activeTransition.id, preparedId);
  assert.equal(env.sent.length, sentBeforeResume, "resume must not re-send automixPrepareNext");
});

test("re-starting with a new sound or changed next song re-arms native preparation", () => {
  const env = environment(true);
  env.state._state = "idle";
  env.state._nativeAutoMixReady = false;
  env.state._activeTransition = null;
  env.state.onTrackStarted(env.sound, 1);
  const firstId = env.state._activeTransition.id;
  env.event("automixStatus", {
    status: {
      state: "waiting",
      enabled: true,
      transitionId: firstId,
      currentIndex: 0,
      nextIndex: 1,
      crossfadeStart: 92,
      crossfadeDuration: 8,
      outroStart: 80,
    },
  });

  // Queue's next song changed while paused -> must re-prepare for the new target.
  env.music.persistData.playlists[1] = { id: 3, name: "C" };
  env.state.onTrackStarted(env.sound, 1);
  assert.equal(env.state.getState(), "analyzing");
  assert.notEqual(env.state._activeTransition.id, firstId);
  assert.equal(env.state._activeTransition.toSongId, 3);

  // Brand-new sound instance for the same song -> must re-arm.
  const secondId = env.state._activeTransition.id;
  const freshSound = { ...env.sound };
  env.state.onTrackStarted(freshSound, 1);
  assert.equal(env.state.getState(), "analyzing");
  assert.notEqual(env.state._activeTransition.id, secondId);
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

// The store reaches AutoMix only through the AutoMixService facade, which forwards each
// method by hand. cancelIfHeadingFor once existed on the state machine alone, so every
// removal of a song that was not playing threw before the queue was touched — while the
// lifecycle test, which mocks getAutoMixEngine, kept passing.
test("the AutoMixService facade forwards cancelIfHeadingFor to the state machine", () => {
  const calls: unknown[] = [];
  class StubStateMachine {
    cancelIfHeadingFor(songId: unknown) {
      calls.push(songId);
      return songId === 2;
    }
  }
  const module = { exports: {} as any };
  const code = transformSync(
    readFileSync("src/utils/AudioContext/AutoMix/AutoMixService.ts", "utf8"),
    { loader: "ts", format: "cjs", define: { "import.meta.env.DEV": "false" } },
  ).code;
  runInNewContext(code, {
    module,
    exports: module.exports,
    console,
    require: (id: string) =>
      id === "./TransitionStateMachine"
        ? { TransitionStateMachine: StubStateMachine }
        : new Proxy({}, { get: () => class {} }),
  });
  const service = new module.exports.AutoMixService();
  assert.equal(service.cancelIfHeadingFor(2), true);
  assert.equal(service.cancelIfHeadingFor(3), false);
  assert.deepEqual(calls, [2, 3]);
});

test("every getAutoMixEngine().method( call names a method the facade has", () => {
  const facade = readFileSync("src/utils/AudioContext/AutoMix/AutoMixService.ts", "utf8");
  const defined = new Set([...facade.matchAll(/^  (\w+)\(/gm)].map((m) => m[1]));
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

test("B's clock is taken when the mix is heard: its entry against A's position", () => {
  const env = environment();
  env.event("automixCrossfadeStarted", {
    duration: 8,
    incomingStart: 2,
    incomingDuration: 200,
    transitionId: env.transitionId,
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
  const exports = load("src/utils/tauri/player/communication.ts", {
    vue: { toRaw: (value: unknown) => value, watch() {} },
    "@/store": {
      musicStore: () => music,
      settingStore: () => ({}),
      siteStore: () => ({ songPicColor: "" }),
    },
    "@/utils/ncm/coverUrl": { coverUrl: (url: string) => url },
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
  });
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
