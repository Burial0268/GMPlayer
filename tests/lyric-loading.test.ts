import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadLyrics } from "../src/components/Player/playback/useSongLyrics";
import type { SongData } from "../src/store/musicTypes";

const song = (id: number) => ({ id, name: `song ${id}`, artist: [] }) as unknown as SongData;
const answer = { code: 200, lrc: { lyric: "[00:01.00]one\n[00:02.00]two" } };

let playing: SongData;
let shown: string[];
const world = globalThis as unknown as {
  __music: object;
  __setting: object;
  __lyricRequest: () => Promise<unknown>;
};

beforeEach(() => {
  shown = [];
  world.__setting = { useTTMLRepo: false, language: "zh-CN", lyricTranslationLanguage: "" };
  world.__music = {
    get getPlaySongData() {
      return playing;
    },
    setPlaySongLyric: ({ status }: { status: string }) => void shown.push(status),
  };
});

test("a request that failed says so, and the song is asked for again next time", async () => {
  playing = song(1);
  world.__lyricRequest = () => Promise.reject(new Error("offline"));
  await loadLyrics(playing);
  world.__lyricRequest = async () => ({ code: -460 });
  await loadLyrics(playing);
  world.__lyricRequest = async () => answer;
  await loadLyrics(playing);
  assert.deepEqual(shown, ["failed", "failed", "lyrics"]);
});

test("a song that has none is not a failure", async () => {
  playing = song(2);
  world.__lyricRequest = async () => ({ code: 200 });
  await loadLyrics(playing);
  assert.deepEqual(shown, ["none"]);
});

test("what comes for a song that was left is dropped, an error included", async () => {
  for (const [id, settle] of [
    [3, async () => answer],
    [4, () => Promise.reject(new Error("offline"))],
  ] as const) {
    playing = song(id);
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    world.__lyricRequest = () => gate.then(settle);
    const done = loadLyrics(playing);
    playing = song(99);
    go();
    await done;
  }
  assert.deepEqual(shown, []);
});

test("a TTML mirror that stops half-way is given up for Netease's lyrics", async (t) => {
  playing = song(5);
  world.__setting = { ...world.__setting, useTTMLRepo: true };
  world.__lyricRequest = async () => answer;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // The headers come at once, the body never.
  t.mock.method(globalThis, "fetch", async (_url: string, { signal }: { signal: AbortSignal }) => ({
    ok: true,
    status: 200,
    text: () =>
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
  }));
  const done = loadLyrics(playing);
  for (let mirror = 0; mirror < 4; mirror++) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(8000);
  }
  await done;
  assert.deepEqual(shown, ["lyrics"]);
});
