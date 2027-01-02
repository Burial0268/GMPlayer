import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";
import { createSpectrumEaser } from "../src/utils/AudioContext/analysis/spectrumEasing";
import { AudioTimelineSync } from "@gmplayer/audio-protocol/timeline";

const bundled = buildSync({
  entryPoints: ["src/utils/tauri/audio/uiDelay.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  packages: "external",
  write: false,
}).outputFiles[0].text;

type UiDelay = typeof import("../src/utils/tauri/audio/uiDelay");

// Each platform gets a fresh module cache, just as separate app instances do.
function environment(native: boolean, mobile: boolean): UiDelay {
  const module = { exports: {} };
  runInNewContext(bundled, {
    module,
    exports: module.exports,
    console,
    window: {
      ...(native ? { __TAURI__: {} } : {}),
      navigator: {
        userAgent: mobile ? "Android" : "Windows",
        platform: mobile ? "Linux armv8l" : "Win32",
        maxTouchPoints: mobile ? 5 : 0,
      },
    },
    require(id: string) {
      assert.equal(id, "@tauri-apps/api/core");
      return { invoke: async () => !mobile };
    },
  });
  return module.exports as UiDelay;
}

function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
}

test("native Android lyrics share the progress display delay", () => {
  const time = environment(true, true);
  close(time.getLyricPresentationTimeSeconds(12), 11.55);
  assert.equal(time.getLyricPresentationTimeSeconds(12), time.applyAudioUiDelay(12));
});

test("browser and desktop playback do not gain a mobile output delay", async () => {
  for (const [native, mobile] of [
    [false, false],
    [false, true],
    [true, false],
  ]) {
    const time = environment(native, mobile);
    close(time.getLyricPresentationTimeSeconds(12), 12);
    // Also cover the cached result after native platform detection resolves.
    await new Promise<void>((resolve) => setImmediate(resolve));
    close(time.getLyricPresentationTimeSeconds(12), 12);
  }
});

test("user lyric offsets apply after output compensation in either direction", () => {
  const time = environment(true, true);
  close(time.getLyricPresentationTimeSeconds(12, 500), 12.05);
  close(time.getLyricPresentationTimeSeconds(12, -500), 11.05);
  close(environment(false, false).getLyricPresentationTimeSeconds(12, -500), 11.5);
});

test("the output delay clamps at track start without swallowing the user offset", () => {
  const time = environment(true, true);
  for (const raw of [0, 0.1, 0.45, -1, NaN]) {
    assert.equal(time.getLyricPresentationTimeSeconds(raw), 0);
    close(time.getLyricPresentationTimeSeconds(raw, 500), 0.5);
    close(time.getLyricPresentationTimeSeconds(raw, -500), -0.5);
  }
});

test("repeated presentation reads cannot accumulate delay or move the seek target", () => {
  const time = environment(true, true);
  const playbackPosition = 60;
  for (let frame = 0; frame < 120; frame++) {
    close(time.getLyricPresentationTimeSeconds(playbackPosition), 59.55);
  }
  assert.equal(playbackPosition, 60);
  close(time.getLyricPresentationTimeSeconds(0), 0);
  close(time.getLyricPresentationTimeSeconds(120), 119.55);
});

test("a lyric line changes when its compensated presentation time reaches it", () => {
  const time = environment(true, true);
  const lineStarts = [0, 10, 20];
  const indexAt = (raw: number, offsetMs = 0) => {
    const lyricTime = time.getLyricPresentationTimeSeconds(raw, offsetMs);
    return lineStarts.findLastIndex((start) => start <= lyricTime);
  };
  assert.equal(indexAt(10.2), 0);
  assert.equal(indexAt(10.45), 1);
  assert.equal(indexAt(10.2, 500), 1);
  assert.equal(indexAt(10.45, -500), 0);
});

test("AMLL initialization, resync and animation use the same presentation conversion", () => {
  const source = readFileSync("src/libs/apple-music-like/useLyricClock.ts", "utf8");
  assert.match(source, /lyricPresentationTimeMs\(music\.getPlaySongPlaybackCurrentTime\(\)\)/);
  assert.match(source, /jump\(heldTime\.value \?\? lyricPresentationTimeMs\(currentTime\)\)/);
  assert.match(source, /const lyricTime = lyricPresentationTimeMs\(readPlaybackPosition\(\)\)/);
  // Resync must write the raw clock back to the store, not the delayed lyric time.
  assert.match(source, /music\.setPlaySongTime\(\{ currentTime, duration \}\)/);
  assert.doesNotMatch(source, /setPlaySongTime\([^;]*lyricTime/);
});

test("the lyric index consumes the same raw-to-presentation conversion", () => {
  const source = readFileSync("src/store/musicLyric.ts", "utf8");
  assert.match(source, /getLyricPresentationTimeSeconds\(\s*playbackCurrentTime,/);
});

test("a seek pins the lyric clock at its target until the delayed clock arrives", () => {
  const time = environment(true, true);
  // The reported flash: the view jumps to the tapped line, then the next frame
  // reads the clock 450 ms behind it and springs back to the previous line.
  time.armLyricSeekPresentationHold(60);
  close(time.getLyricPresentationTimeSeconds(60), 60);
  close(time.getLyricPresentationTimeSeconds(60.2), 60);
  close(time.getLyricPresentationTimeSeconds(60.449), 60);
  // Continuous hand-over: the delayed clock reaches the target and takes over.
  close(time.getLyricPresentationTimeSeconds(60.45), 60);
  close(time.getLyricPresentationTimeSeconds(60.5), 60.05);
  // The hold is spent — a later pass over the same position is not pinned.
  close(time.getLyricPresentationTimeSeconds(60.1), 59.65);
});

test("a hold ends when playback is not where the seek put it", () => {
  const time = environment(true, true);
  time.armLyricSeekPresentationHold(30);
  close(time.getLyricPresentationTimeSeconds(30.016), 30);
  // A track change restarts the clock at 0; the stale target must not pin the
  // next track when it later plays through 30 s.
  close(time.getLyricPresentationTimeSeconds(0), 0);
  close(time.getLyricPresentationTimeSeconds(30.1), 29.65);
  // Likewise a seek that landed somewhere else.
  time.armLyricSeekPresentationHold(60);
  close(time.getLyricPresentationTimeSeconds(10), 9.55);
  close(time.getLyricPresentationTimeSeconds(60.1), 59.65);
});

test("a clock paused at the seek target keeps showing the tapped line", () => {
  const time = environment(true, true);
  time.armLyricSeekPresentationHold(60);
  for (let frame = 0; frame < 60; frame++) {
    close(time.getLyricPresentationTimeSeconds(60), 60);
  }
  // Resuming hands over as usual.
  close(time.getLyricPresentationTimeSeconds(60.45), 60);
  close(time.getLyricPresentationTimeSeconds(61), 60.55);
});

test("the user lyric offset still applies around a held seek", () => {
  const time = environment(true, true);
  // Lyrics 500 ms early: the offset clock is already past the target.
  time.armLyricSeekPresentationHold(60);
  close(time.getLyricPresentationTimeSeconds(60, 500), 60.05);
  // Lyrics 300 ms late: pinned until the offset clock reaches the target.
  time.armLyricSeekPresentationHold(60);
  close(time.getLyricPresentationTimeSeconds(60, -300), 60);
  close(time.getLyricPresentationTimeSeconds(60.7, -300), 60);
  close(time.getLyricPresentationTimeSeconds(60.76, -300), 60.01);
});

test("desktop and web playback only hold a seek when a late offset needs it", () => {
  const time = environment(false, false);
  time.armLyricSeekPresentationHold(60);
  close(time.getLyricPresentationTimeSeconds(60.1), 60.1);
  time.armLyricSeekPresentationHold(60);
  close(time.getLyricPresentationTimeSeconds(60, -200), 60);
  close(time.getLyricPresentationTimeSeconds(60.1, -200), 60);
  close(time.getLyricPresentationTimeSeconds(60.25, -200), 60.05);
});

test("a non-finite read neither pins nor ends a hold, and an invalid target is ignored", () => {
  const time = environment(true, true);
  time.armLyricSeekPresentationHold(60);
  assert.equal(time.getLyricPresentationTimeSeconds(NaN), 0);
  close(time.getLyricPresentationTimeSeconds(60.1), 60);

  const fresh = environment(true, true);
  fresh.armLyricSeekPresentationHold(NaN);
  fresh.armLyricSeekPresentationHold(-1);
  close(fresh.getLyricPresentationTimeSeconds(60), 59.55);
});

test("the hold is armed by the seek funnel with the position actually seeked to", () => {
  const transport = readFileSync("src/utils/AudioContext/player/transport.ts", "utf8");
  // Armed after the seek is issued and before the store update that recomputes
  // the lyric index from the new position.
  assert.match(
    transport,
    /target\.seekTo\(currentTime\);\s*(?:\/\/[^\n]*\n\s*)*armLyricSeekPresentationHold\(currentTime\);\s*(?:\/\/[^\n]*\n\s*)*music\.setPlaySongTime\(/,
  );
  // The tap itself still hands the raw line time to the seek and to the view;
  // only the presentation conversion knows about the hold.
  const lyricPlayer = readFileSync("src/libs/apple-music-like/LyricPlayer.vue", "utf8");
  assert.match(lyricPlayer, /clock\.jump\(time\)/);
  assert.match(lyricPlayer, /emit\("lrcTextClick", time \/ 1000\)/);
  assert.doesNotMatch(lyricPlayer, /armLyricSeekPresentationHold/);
});

test("the lyric view reads the sound's own clock, not the store's", () => {
  // The store still holds the previous track's elapsed time for a moment after a
  // track change; reading it scrolled the fresh lines away and back (a flash).
  const clock = readFileSync("src/libs/apple-music-like/useLyricClock.ts", "utf8");
  assert.match(clock, /activeSound\.value\?\.position/);
  assert.doesNotMatch(clock, /\.seek\?\.\(/);
});

test("lyrics already revealed for the playing song are not hidden by later loading", () => {
  const rolling = readFileSync("src/components/Player/RollingLyrics.vue", "utf8");
  assert.match(
    rolling,
    /loading:\s*preview \? !placed\.value : music\.isLoadingSong && revealedSongId\.value !== songId\.value/,
  );
  assert.match(rolling, /if \(!music\.isLoadingSong\) revealedSongId\.value = songId\.value/);
});

test("spectrum easing moves from the shown bars to each new frame over the measured gap", () => {
  const easer = createSpectrumEaser();
  // The first frame is shown as-is.
  assert.deepEqual(Array.from(easer.frame([0, 10], 0)), [0, 10]);
  // A new frame 32 ms later starts from what is on screen, not from the new values.
  const next = [20, 10];
  assert.deepEqual(Array.from(easer.frame(next, 32)), [0, 10]);
  assert.equal(easer.easing(40), true);
  // Half-way through the measured gap (~33 ms), half-way there; at its end, exactly there.
  const mid = Array.from(easer.frame(next, 32 + 16.5));
  assert.ok(mid[0] > 8 && mid[0] < 12, `expected about 10, got ${mid[0]}`);
  assert.deepEqual(Array.from(easer.frame(next, 32 + 40)), [20, 10]);
  assert.equal(easer.easing(32 + 40), false);
  // An array filled in place keeps its identity and is drawn live, not eased.
  next[0] = 5;
  assert.deepEqual(Array.from(easer.frame(next, 80)), [5, 10]);
  // An empty frame (pause, track change) clears; the next real frame is shown as-is.
  assert.equal(easer.frame([], 90).length, 0);
  assert.deepEqual(Array.from(easer.frame([7, 7], 100)), [7, 7]);
});

test("a backend sound with no frames to show is ticked coarsely, not every display frame", () => {
  // Spectrum frames reach a backend sound only while its analysis stream is on; otherwise the
  // frame loop ran at the display's rate (240 Hz) for nothing, AutoMix included.
  const loop = readFileSync("src/utils/AudioContext/player/analysisLoop.ts", "utf8");
  assert.match(loop, /return enabled;\n\};/);
  assert.match(
    loop,
    /const hasFrames = syncBackendAnalysis\(sound\);[\s\S]*?if \(!hasFrames\) \{[\s\S]*?setTimeout\(update, IDLE_TICK_MS\);\s*return;\s*\}[\s\S]*?requestAnimationFrame\(update\)/,
  );
});

test("a clock started ahead of the audio follows the backend back instead of keeping its lead", () => {
  // An optimistic play starts the local clock at once; the backend counts rendered samples and
  // starts only once the new track has loaded and prebuffered. Its packets are then behind the
  // guess, and refusing them as stale kept the lyrics ahead of the audio until the next seek.
  let now = 0;
  const timeline = new AudioTimelineSync({ nowMs: () => now });
  timeline.reset(0, 200);
  timeline.setPlaybackState(true);
  now = 800;
  close(timeline.readPosition(), 0.8);
  timeline.acceptIncomingPosition(0.1);
  close(timeline.readPosition(), 0.1);
  now = 1050;
  timeline.acceptIncomingPosition(0.35);
  close(timeline.readPosition(), 0.35);

  // Once the backend is seen running, a lone stale packet is refused as before.
  now = 1300;
  close(timeline.readPosition(), 0.6);
  timeline.acceptIncomingPosition(0.1);
  close(timeline.readPosition(), 0.6);

  // A new track and a resume after a pause both start guessing again.
  timeline.beginTrack(0, 180);
  now = 2000;
  timeline.acceptIncomingPosition(0.05);
  close(timeline.readPosition(), 0.05);
  timeline.setPlaybackState(false);
  timeline.setPlaybackState(true);
  now = 2600;
  timeline.acceptIncomingPosition(0.06);
  close(timeline.readPosition(), 0.06);
});

test("seeking right after resume re-enables backstep protection once the target lands", () => {
  let now = 0;
  const timeline = new AudioTimelineSync({ nowMs: () => now });
  timeline.reset(10, 200);
  timeline.setPlaybackState(false);
  timeline.setPlaybackState(true);

  timeline.setLocalPosition(60, { guardSeek: true });
  now = 100;
  timeline.acceptIncomingPosition(60.05);
  close(timeline.readPosition(), 60.05);

  // A delayed pre-seek packet arriving right after the seek anchor clears must not rewind.
  now = 200;
  close(timeline.readPosition(), 60.15);
  timeline.acceptIncomingPosition(10.2);
  close(timeline.readPosition(), 60.15);
});

test("a clock last read a second ago, as in a hidden page, is not set back to that reading", () => {
  let now = 0;
  const timeline = new AudioTimelineSync({ nowMs: () => now });
  timeline.reset(10, 200);
  timeline.setPlaybackState(true);
  now = 1000;
  timeline.acceptIncomingPosition(11);
  now = 2000;
  timeline.acceptIncomingPosition(12);

  // A stale packet is refused, and the clock goes on as if it had not come.
  now = 2900;
  timeline.acceptIncomingPosition(11.5);
  close(timeline.readPosition(), 12.9);

  // A pause holds the position of that moment.
  now = 3800;
  timeline.setPlaybackState(false);
  close(timeline.readPosition(), 13.8);
});
