import assert from "node:assert/strict";
import test from "node:test";
import type { AMLLLine } from "@/utils/LyricsProcessor";
import {
  amllDisplayLines,
  lastBegun,
  lineProgress,
  lrcDisplayLines,
} from "@/views/TaskbarLyrics/lines";

const line = (text: string, startTime: number, endTime: number, tran = ""): AMLLLine => ({
  words: [{ word: text, startTime, endTime, romanWord: "" }],
  translatedLyric: tran,
  romanLyric: "",
  startTime,
  endTime,
  isBG: false,
  isDuet: false,
});
const plain = { showTransl: false, showRoma: false };

test("the last line begun is the one shown, and none is before the first", () => {
  const at = (timeMs: number) => lastBegun([10, 20, 20, 30], (start) => start, timeMs);
  assert.deepEqual([5, 10, 19, 20, 99].map(at), [-1, 0, 0, 2, 3]);
  assert.equal(lastBegun([], Number, 5), -1);
  assert.deepEqual(amllDisplayLines([line("a", 0, 1)], -1, plain), []);
  assert.deepEqual(lrcDisplayLines([], -1), []);
});

test("under the line stands its translation when asked for, else the next line", () => {
  const lines = [line("a", 1000, 2000, "A"), line("b", 2000, 0)];
  const texts = (index: number, showTransl: boolean) =>
    amllDisplayLines(lines, index, { ...plain, showTransl }).map(({ text }) => text);
  assert.deepEqual(texts(0, true), ["a", "A"]);
  assert.deepEqual(texts(0, false), ["a", "b"]);
  assert.deepEqual(texts(1, true), ["b"]);
  // An end before its start is no end.
  assert.equal(amllDisplayLines(lines, 1, plain)[0].endTime, 7000);
});

test("a line scrolls over its own time, and one yet to come does not", () => {
  const [first, second] = lrcDisplayLines(
    [
      { time: 1, content: "a" },
      { time: 1.4, content: "b" },
    ],
    0,
  );
  // 0.4 s is too short to read it by.
  assert.equal(lineProgress(first, 1400), 0.5);
  assert.equal(lineProgress(first, 9000), 1);
  assert.equal(lineProgress(second, 9000), 0);
});
