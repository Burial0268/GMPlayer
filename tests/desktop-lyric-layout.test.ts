import assert from "node:assert/strict";
import test from "node:test";
import type { AMLLLine } from "@/utils/LyricsProcessor";
import { createLyricTimeline } from "@/utils/lyrics/timeline";
import { layoutLyricRows, type LyricLayoutInput } from "@/views/DesktopLyrics/lyricLayout";

const line = (text: string, startTime: number, endTime: number, isBG = false): AMLLLine => ({
  words: [{ word: text, startTime, endTime, romanWord: "" }],
  translatedLyric: `${text}'`,
  romanLyric: "",
  startTime,
  endTime,
  isBG,
  isDuet: false,
});
const layout = (lines: AMLLLine[], timeMs: number, over: Partial<LyricLayoutInput> = {}) =>
  layoutLyricRows({
    timeline: createLyricTimeline(lines),
    timeMs,
    generation: 1,
    title: "Song",
    artist: "Artist",
    showTransl: false,
    showRoma: false,
    fontSize: 20,
    available: 100,
    ...over,
  });
const song = [line("a", 1000, 2000), line("b", 2000, 3000), line("c", 3000, 4000)];
const texts = ({ rows }: ReturnType<typeof layout>) => rows.map((row) => row.text);

test("the title heads the window until the first line", () => {
  const { rows } = layout(song, 0, { showTransl: true });
  assert.equal(rows[0].kind, "title");
  assert.deepEqual(rows[0].subs, [{ kind: "translation", text: "Artist" }]);
});

test("the lit line comes first and later lines fill the height", () => {
  assert.deepEqual(texts(layout(song, 1500)), ["a", "b", "c"]);
  assert.deepEqual(texts(layout(song, 1500, { available: 60 })), ["a", "b"]);
  assert.deepEqual(
    layout(song, 1500).rows.map((row) => row.isLit),
    [true, false, false],
  );
});

test("lines sung together shrink, then give way, the one sung through first", () => {
  const together = [line("a", 1000, 5000), line("b", 1000, 9000), line("c", 1000, 9000)];
  together[0].words[0].endTime = 1500;
  const shrunk = layout(together, 2000, { available: 70 }).rows;
  assert.ok(shrunk.every((row) => row.scale < 1 && !row.hidden));
  const tight = layout(together, 2000, { available: 44 }).rows;
  assert.deepEqual(
    tight.map((row) => row.hidden),
    [true, false, false],
  );
  assert.ok(tight[0].top < 0);
});
