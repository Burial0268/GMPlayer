import { test } from "node:test";
import assert from "node:assert/strict";
import { balancedRows, lineUnits } from "@/utils/lyrics/lineBreak";

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const rowsAt = (text: string, width: number) => {
  const units = lineUnits([{ word: text }], false, segmenter);
  return balancedRows(
    units,
    units.map(() => 10),
    width,
    segmenter,
  ).map((row) => row.map((unit) => unit.text).join(""));
};

test("a row that only just fits breaks, as AMLL's patched balancer leaves a pixel of slack", () => {
  assert.deepEqual(rowsAt("你好世界", 41), ["你好世界"]);
  assert.deepEqual(rowsAt("你好世界", 40), ["你好", "世界"]);
});

test("balancing prefers a word boundary to a fuller row", () => {
  // 你好世 | 界 fits as well, but cuts 世界.
  assert.deepEqual(rowsAt("你好世界", 31), ["你好", "世界"]);
});

test("a word with ruby is one unit, apart from its neighbours and its spaces", () => {
  const ruby = [{ word: "かんじ", startTime: 0, endTime: 0 }];
  const texts = (words: Parameters<typeof lineUnits>[0]) =>
    lineUnits(words, false, segmenter).map((unit) => unit.text);
  assert.deepEqual(texts([{ word: "漢字" }]), ["漢", "字"]);
  assert.deepEqual(texts([{ word: "漢字 ", ruby }, { word: "世界" }]), ["漢字", " ", "世", "界"]);
  assert.deepEqual(texts([{ word: "ab" }, { word: "cd" }]), ["abcd"]);
  assert.deepEqual(texts([{ word: "ab" }, { word: "cd", ruby }]), ["ab", "cd"]);
});
