import { test } from "node:test";
import assert from "node:assert/strict";
import type { AMLLLine } from "@/utils/LyricsProcessor";
import { createLyricTimeline, lyricTimelineAt, optimizeLyricLines } from "@/utils/lyrics/timeline";
import { interludeDotsAt } from "@/utils/lyrics/interludeDots";

const line = (startTime: number, endTime: number): AMLLLine => ({
  words: [{ word: "x", startTime, endTime }],
  translatedLyric: "",
  romanLyric: "",
  startTime,
  endTime,
  isBG: false,
  isDuet: false,
});
const at = (lines: AMLLLine[], ms: number) => lyricTimelineAt(createLyricTimeline(lines), ms);

test("a sung line stays lit until the next one starts, and goes dark past the last", () => {
  const lines = [line(1000, 3000), line(5000, 7000)];
  assert.deepEqual(at(lines, 2000).highlighted, [0]);
  assert.deepEqual(at(lines, 4000).highlighted, [0]);
  assert.deepEqual(at(lines, 5500).highlighted, [1]);
  const end = at(lines, 8000);
  assert.deepEqual(end.highlighted, []);
  assert.equal(end.scrollToIndex, 1);
});

test("overlapping lines light together; a new start drops only the finished ones", () => {
  const lines = [line(1000, 6000), line(2000, 3000), line(4000, 5000)];
  assert.deepEqual(at(lines, 3500).highlighted, [0, 1]);
  const third = at(lines, 4500);
  assert.deepEqual(third.highlighted, [0, 2]);
  assert.equal(third.scrollToIndex, 0);
});

test("a gap of 7 s is an interlude that takes the focus; a shorter one is not", () => {
  const lines = [line(1000, 2000), line(10000, 11000)];
  const gap = at(lines, 5000);
  assert.deepEqual(gap.highlighted, []);
  assert.equal(gap.focusOnInterlude, true);
  assert.equal(gap.interlude?.anchorLineIndex, 0);
  assert.equal(gap.scrollToIndex, 0);
  assert.equal(at([line(1000, 2000), line(8000, 9000)], 5000).focusOnInterlude, false);
  assert.equal(at([line(8000, 9000)], 1000).interlude?.anchorLineIndex, -1);
});

test("optimisation trims a timing slip and lights a line early only into a real gap", () => {
  const lines = optimizeLyricLines([line(1000, 3100), line(3050, 5000), line(6000, 7000)]);
  assert.deepEqual(
    lines.map((l) => [l.startTime, l.endTime]),
    [
      [400, 3050],
      [3050, 5000],
      [5400, 7000],
    ],
  );
  assert.deepEqual(at(lines, 3060).highlighted, [1]);
});

test("interlude dots light in turn, then fade out before the next line", () => {
  const interlude = { startTime: 0, endTime: 10000, anchorLineIndex: 0 };
  assert.equal(interludeDotsAt(interlude, 200).opacity, 0);
  const mid = interludeDotsAt(interlude, 3000);
  assert.equal(mid.opacity, 1);
  assert.ok(mid.dots[0] > 0.8 && mid.dots[1] < 0.25 && mid.dots[2] < 0.25);
  assert.ok(interludeDotsAt(interlude, 9990).opacity < 0.2);
  assert.equal(interludeDotsAt(interlude, 10000).opacity, 0);
  assert.equal(interludeDotsAt({ ...interlude, endTime: 2400 }, 1200).opacity, 0);
});

test("a background line is timed with its main line, as AMLL times a group", () => {
  const echo = { ...line(1500, 4000), isBG: true };
  const timeline = createLyricTimeline(
    optimizeLyricLines([line(1000, 2000), echo, line(12000, 13000)]),
  );
  assert.deepEqual(lyricTimelineAt(timeline, 3000).highlighted, [0, 1]);
  assert.deepEqual(timeline.interludes.at(-1), {
    startTime: 4000,
    endTime: 11400, // the next line lights 600 ms early into a real gap
    anchorLineIndex: 1,
  });
  assert.ok(lyricTimelineAt(timeline, 5000).focusOnInterlude);
});
