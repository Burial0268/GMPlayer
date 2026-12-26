import { test } from "node:test";
import assert from "node:assert/strict";
import { balancedRows, lineUnits } from "@gmplayer/lyrics/lineBreak";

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

const segmenterWithWords = (words: string[]) =>
  ({
    segment(input: string) {
      return (function* () {
        let index = 0;
        for (const segment of words) {
          yield { segment, index, input, isWordLike: true };
          index += segment.length;
        }
      })();
    },
  }) as unknown as Intl.Segmenter;

test("balancing keeps 豪取桂冠 together and breaks before the phrase", () => {
  const text = "我祝运动健儿豪取桂冠成绩十全十美";
  const units = lineUnits([{ word: text }], false, segmenter);
  const phraseSegmenter = segmenterWithWords([
    "我祝",
    "运动",
    "健儿",
    "豪取桂冠",
    "成绩",
    "十全十美",
  ]);

  assert.deepEqual(
    balancedRows(
      units,
      units.map(() => 10),
      101,
      phraseSegmenter,
    ).map((row) => row.map((unit) => unit.text).join("")),
    ["我祝运动健儿", "豪取桂冠成绩十全十美"],
  );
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

test("a spaced CJK line breaks at its spaces when every row then fits", () => {
  // 吉祥话's TTML: one span per character, phrases set apart by spaces.
  const line = "我祝运动健儿 豪取桂冠 成绩十全十美";
  const units = lineUnits(
    [...line].map((word) => ({ word })),
    false,
    segmenter,
  );
  const rowsAt = (width: number) =>
    balancedRows(
      units,
      units.map((unit) => (unit.isSpace ? 3 : 10)),
      width,
      segmenter,
    ).map((row) =>
      row
        .map((unit) => unit.text)
        .join("")
        .trim(),
    );
  // Balance alone cut 豪取 | 桂冠 for two even rows.
  assert.deepEqual(rowsAt(95), ["我祝运动健儿", "豪取桂冠", "成绩十全十美"]);
  assert.deepEqual(rowsAt(115), ["我祝运动健儿", "豪取桂冠 成绩十全十美"]);
  // A phrase wider than a row still breaks inside, as before.
  assert.deepEqual(rowsAt(50), ["我祝运动", "健儿 豪取", "桂冠 成绩", "十全十美"]);
});

test("a Latin phrase in a CJK line stays whole when a row holds it", () => {
  const rowsAt = (line: string, width: number) => {
    // As TTML times it: a span per CJK character, a span per Latin word with its space.
    const words = line.match(/\p{Script=Latin}+'?\p{Script=Latin}*\s*|\S\s*/gu)!;
    const units = lineUnits(
      words.map((word) => ({ word })),
      false,
      segmenter,
    );
    const widths = units.map((unit) =>
      unit.isSpace ? 3 : /^\p{Script=Latin}/u.test(unit.text) ? unit.text.length * 5.5 : 10,
    );
    return balancedRows(units, widths, width, segmenter).map((row) =>
      row
        .map((unit) => unit.text)
        .join("")
        .trim(),
    );
  };
  // Every space used to be as good a break as any: come | for ya, Prince | Charming.
  assert.deepEqual(rowsAt("所有美好全部come for ya", 100), ["所有美好全部", "come for ya"]);
  assert.deepEqual(rowsAt("为什么Prince Charming总是身骑白马", 100), [
    "为什么",
    "Prince Charming",
    "总是身骑白马",
  ]);
  // A Japanese particle stays with the Latin word before it.
  assert.ok(!rowsAt("巧みなTrapで果実を売るの", 100).some((row) => row.startsWith("で")));
});

test("an apostrophe glued to the word after it is no break", () => {
  // AMLL takes ’ for CJK and for closing punctuation, so a plain line broke as you ’ | til the day.
  const text = "And I’ll be lovin’ you ’til the day that I die, my love";
  const units = lineUnits([{ word: text }], true, segmenter);
  for (let width = 40; width <= 200; width += 5) {
    const rows = balancedRows(
      units,
      units.map(() => 10),
      width,
      segmenter,
    ).map((row) => row.map((unit) => unit.text).join(""));
    rows.slice(1).forEach((row, i) => {
      assert.ok(!(rows[i].endsWith("’") && /^\p{L}/u.test(row)), `${width}: ${rows.join(" | ")}`);
    });
  }
});

test("an English line breaks where a phrase starts, not after a word that leans on the next", () => {
  // Bold 50px widths of the words; balance alone gave It's good to know I | won't find you in the city.
  const width: Record<string, number> = {
    "It's": 70.2,
    good: 122.2,
    to: 47.2,
    know: 127.8,
    I: 13.9,
    "won't": 128.5,
    find: 91.6,
    you: 88.9,
    in: 44.4,
    the: 75,
    city: 86.2,
    " ": 13.9,
  };
  const words = "It's good to know I won't find you in the city".match(/\S+\s*/g)!;
  const units = lineUnits(
    words.map((word) => ({ word })),
    false,
    segmenter,
  );
  const rowsAt = (w: number) =>
    balancedRows(
      units,
      units.map((unit) => width[unit.text]),
      w,
      segmenter,
    ).map((row) =>
      row
        .map((unit) => unit.text)
        .join("")
        .trim(),
    );
  assert.deepEqual(rowsAt(690), ["It's good to know", "I won't find you in the city"]);
  assert.deepEqual(rowsAt(520), ["It's good to know", "I won't find you", "in the city"]);
});

test("an English line leaves its last word alone in a row only when nothing else fits", () => {
  const rowsAt = (text: string, width: number) => {
    const units = lineUnits([{ word: text }], true, segmenter);
    return balancedRows(
      units,
      units.map((unit) => (unit.isSpace ? 3 : unit.text.length * 6)),
      width,
      segmenter,
    ).map((row) =>
      row
        .map((unit) => unit.text)
        .join("")
        .trim(),
    );
  };
  assert.deepEqual(rowsAt("I loved your hostile takeovers", 150), [
    "I loved",
    "your hostile takeovers",
  ]);
  assert.deepEqual(rowsAt("Thanks for the good times", 110), ["Thanks", "for the good times"]);
});

test("a quoted title stays whole in an English line", () => {
  const rowsAt = (text: string, width: number) => {
    const units = lineUnits([{ word: text }], true, segmenter);
    return balancedRows(
      units,
      units.map((unit) => (unit.isSpace ? 3 : unit.text.length * 6)),
      width,
      segmenter,
    ).map((row) =>
      row
        .map((unit) => unit.text)
        .join("")
        .trim(),
    );
  };
  // It read as two names: 'Little Bitty Pretty | One' by Bobby Day.
  const line = "'cause you're stuck in my head like 'Little Bitty Pretty One' by Bobby Day";
  assert.deepEqual(rowsAt(line, 160), [
    "'cause you're stuck",
    "in my head like",
    "'Little Bitty Pretty One'",
    "by Bobby Day",
  ]);
  assert.deepEqual(rowsAt('They ask "do you have a man"', 130), [
    "They ask",
    '"do you have a man"',
  ]);
});
