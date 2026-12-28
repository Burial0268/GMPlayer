import { test } from "node:test";
import assert from "node:assert/strict";
import { pairWithLines } from "@gmplayer/lyrics/alignment";
import { buildAMLLData } from "@gmplayer/lyrics/parser/formatParser";
import { parseLyricData, createEmptyLyricResult } from "@gmplayer/lyrics/lyricParser";
import { processLyrics } from "@gmplayer/lyrics/processor";
import {
  getLyricEmptyNoticeKey,
  hasRealLyrics,
  isLyricsPending,
  resolveLyricStatus,
} from "@gmplayer/lyrics/status";
import type { LyricLine, SongLyric, StoredLyricLine } from "@gmplayer/lyrics/types";

const BASE_SETTINGS = {
  showYrc: true,
  showRoma: true,
  showTransl: false,
  showRuby: true,
};

function makeSongLyric(overrides: Partial<SongLyric>): SongLyric {
  return {
    status: "lyrics",
    hasLrcTran: false,
    hasLrcRoma: false,
    hasYrc: false,
    hasYrcTran: false,
    hasYrcRoma: false,
    hasTTML: false,
    translationLanguages: [],
    translationLanguage: "",
    lrc: [],
    yrc: [],
    ttml: [],
    lrcAMData: [],
    yrcAMData: [],
    ...overrides,
  };
}

const lrcLine = (startTime: number, text: string): LyricLine => ({
  words: [{ word: text, startTime, endTime: startTime + 2000 }],
});

const wordLine = (startTime: number, words: string[]): LyricLine => ({
  words: words.map((word, i) => ({
    word,
    startTime: startTime + i * 300,
    endTime: startTime + (i + 1) * 300,
  })),
});

test("LRC with a single-token romaji line keeps line-level romanization on every line", () => {
  const main = [
    lrcLine(1000, "僕は君が好きだ"),
    lrcLine(4000, "さよなら"),
    lrcLine(7000, "また会おうね"),
  ];
  const roma = [
    lrcLine(1000, "boku wa kimi ga suki da"),
    lrcLine(4000, "sayonara"),
    lrcLine(7000, "mata aou ne"),
  ];

  const lrcAMData = buildAMLLData(main, [], roma) as unknown as StoredLyricLine[];
  const result = processLyrics(makeSongLyric({ hasLrcRoma: true, lrcAMData }), {
    ...BASE_SETTINGS,
    showYrc: false,
  });

  assert.deepEqual(
    result.map((line) => line.romanLyric),
    ["boku wa kimi ga suki da", "sayonara", "mata aou ne"],
  );
  assert.equal(
    result.some((line) => line.words.some((w) => Boolean(w.romanWord))),
    false,
  );
});

test("LRC stays line-level even when every line has a single-token romaji", () => {
  const main = [lrcLine(1000, "さよなら"), lrcLine(4000, "ありがとう")];
  const roma = [lrcLine(1000, "sayonara"), lrcLine(4000, "arigatou")];

  const lrcAMData = buildAMLLData(main, [], roma) as unknown as StoredLyricLine[];
  const result = processLyrics(makeSongLyric({ hasLrcRoma: true, lrcAMData }), {
    ...BASE_SETTINGS,
    showYrc: false,
  });

  assert.deepEqual(
    result.map((line) => line.romanLyric),
    ["sayonara", "arigatou"],
  );
  assert.equal(
    result.some((line) => line.words.some((w) => Boolean(w.romanWord))),
    false,
  );
});

test("YRC where only some lines match romaji token count keeps line-level romanization for all lines", () => {
  const main = [
    wordLine(1000, ["君", "の", "名", "前"]),
    wordLine(4000, ["さ", "よ", "な", "ら"]),
    wordLine(7000, ["忘", "れ", "な", "い"]),
  ];
  const roma = [
    lrcLine(1000, "kimi no namae"),
    lrcLine(4000, "sa yo na ra"),
    lrcLine(7000, "wasurenai"),
  ];

  const yrcAMData = buildAMLLData(main, [], roma) as unknown as StoredLyricLine[];
  const result = processLyrics(
    makeSongLyric({ hasYrc: true, hasYrcRoma: true, yrcAMData }),
    BASE_SETTINGS,
  );

  assert.deepEqual(
    result.map((line) => line.romanLyric),
    ["kimi no namae", "sa yo na ra", "wasurenai"],
  );
  assert.equal(
    result.some((line) => line.words.some((w) => Boolean(w.romanWord))),
    false,
  );
});

test("YRC where every romanized line matches 1:1 promotes the whole song to word-level romanization", () => {
  const main = [wordLine(1000, ["你", "好"]), wordLine(4000, ["世", "界"])];
  const roma = [lrcLine(1000, "ni hao"), lrcLine(4000, "shi jie")];

  const yrcAMData = buildAMLLData(main, [], roma) as unknown as StoredLyricLine[];
  const result = processLyrics(
    makeSongLyric({ hasYrc: true, hasYrcRoma: true, yrcAMData }),
    BASE_SETTINGS,
  );

  assert.deepEqual(
    result.map((line) => line.words.map((w) => w.romanWord)),
    [
      ["ni", "hao"],
      ["shi", "jie"],
    ],
  );
  assert.deepEqual(
    result.map((line) => line.romanLyric),
    ["", ""],
  );
});

test("TTML with native word-level romanization keeps it when un-romanized lines have no romanLyric", () => {
  const ttml: StoredLyricLine[] = [
    {
      startTime: 1000,
      endTime: 2000,
      words: [
        { word: "君", startTime: 1000, endTime: 1500, romanWord: "kimi" },
        { word: "と", startTime: 1500, endTime: 2000, romanWord: "to" },
      ],
      romanLyric: "",
      translatedLyric: "",
    },
    {
      startTime: 3000,
      endTime: 4000,
      words: [
        { word: "Hello ", startTime: 3000, endTime: 3500, romanWord: "" },
        { word: "world", startTime: 3500, endTime: 4000, romanWord: "" },
      ],
      romanLyric: "",
      translatedLyric: "",
    },
  ];

  const result = processLyrics(makeSongLyric({ hasTTML: true, ttml }), BASE_SETTINGS);

  assert.deepEqual(
    result[0].words.map((w) => w.romanWord),
    ["kimi", "to"],
  );
  assert.equal(result[0].romanLyric, "");
  assert.equal(result[1].romanLyric, "");
});

test("TTML mixing native word-level and un-splittable line-level romanization flattens whole song to line-level without losing lines or mutating source", () => {
  const ttml: StoredLyricLine[] = [
    {
      startTime: 1000,
      endTime: 2000,
      words: [
        { word: "君", startTime: 1000, endTime: 1500, romanWord: "kimi" },
        { word: "と", startTime: 1500, endTime: 2000, romanWord: "to" },
      ],
      romanLyric: "",
      translatedLyric: "",
    },
    {
      startTime: 3000,
      endTime: 4500,
      words: [
        { word: "せ", startTime: 3000, endTime: 3500, romanWord: "" },
        { word: "か", startTime: 3500, endTime: 4000, romanWord: "" },
        { word: "い", startTime: 4000, endTime: 4500, romanWord: "" },
      ],
      romanLyric: "sekai",
      translatedLyric: "",
    },
  ];

  const result = processLyrics(makeSongLyric({ hasTTML: true, ttml }), BASE_SETTINGS);

  assert.deepEqual(
    result.map((line) => line.romanLyric),
    ["kimi to", "sekai"],
  );
  assert.equal(
    result.some((line) => line.words.some((w) => Boolean(w.romanWord))),
    false,
  );
  // Store source stays intact so toggling settings does not lose native data.
  assert.deepEqual(
    ttml[0].words.map((w) => w.romanWord),
    ["kimi", "to"],
  );
  assert.equal(ttml[0].romanLyric, "");
});

test("TTML mixing native word-level and splittable line-level romanization promotes the whole song to word-level", () => {
  const ttml: StoredLyricLine[] = [
    {
      startTime: 1000,
      endTime: 2000,
      words: [
        { word: "你", startTime: 1000, endTime: 1500, romanWord: "ni" },
        { word: "好", startTime: 1500, endTime: 2000, romanWord: "hao" },
      ],
      romanLyric: "",
      translatedLyric: "",
    },
    {
      startTime: 3000,
      endTime: 4000,
      words: [
        { word: "世", startTime: 3000, endTime: 3500, romanWord: "" },
        { word: "界", startTime: 3500, endTime: 4000, romanWord: "" },
      ],
      romanLyric: "shi jie",
      translatedLyric: "",
    },
  ];

  const result = processLyrics(makeSongLyric({ hasTTML: true, ttml }), BASE_SETTINGS);

  assert.deepEqual(
    result.map((line) => line.words.map((w) => w.romanWord)),
    [
      ["ni", "hao"],
      ["shi", "jie"],
    ],
  );
  assert.deepEqual(
    result.map((line) => line.romanLyric),
    ["", ""],
  );
});

test("showRoma: false clears both romanWord and romanLyric without mutating TTML source", () => {
  const ttml: StoredLyricLine[] = [
    {
      startTime: 1000,
      endTime: 2000,
      words: [{ word: "君", startTime: 1000, endTime: 2000, romanWord: "kimi" }],
      romanLyric: "",
      translatedLyric: "",
    },
    {
      startTime: 3000,
      endTime: 4000,
      words: [{ word: "世界", startTime: 3000, endTime: 4000, romanWord: "" }],
      romanLyric: "sekai",
      translatedLyric: "",
    },
  ];

  const result = processLyrics(makeSongLyric({ hasTTML: true, ttml }), {
    ...BASE_SETTINGS,
    showRoma: false,
  });

  assert.deepEqual(
    result.map((line) => line.romanLyric),
    ["", ""],
  );
  assert.equal(
    result.some((line) => line.words.some((w) => Boolean(w.romanWord))),
    false,
  );
  assert.equal(ttml[0].words[0].romanWord, "kimi");
  assert.equal(ttml[1].romanLyric, "sekai");
});

test("credits-only lyric (e.g. NCM instrumental without pureMusic flag) resolves to none without placeholder LRC", () => {
  const parsed = parseLyricData({
    code: 200,
    lrc: { lyric: "[00:00.00] 作曲 : xi\n" },
  });

  assert.equal(parsed.status, "none");
  assert.deepEqual(parsed.lrc, []);
  assert.deepEqual(parsed.lrcAMData, []);
  assert.deepEqual(parsed.credits, { authors: [], songwriters: ["xi"] });
  assert.equal(hasRealLyrics(parsed), false);
  assert.equal(isLyricsPending(parsed), false);
  assert.equal(getLyricEmptyNoticeKey(parsed), "desktopLyrics.noLyrics");
  assert.deepEqual(processLyrics(parsed as unknown as SongLyric, BASE_SETTINGS), []);
});

test("pureMusic flag resolves to pureMusic without placeholder LRC", () => {
  const parsed = parseLyricData({
    code: 200,
    pureMusic: true,
    lrc: { lyric: "[00:00.00] 作曲 : xi\n[99:00.00]纯音乐，请欣赏\n" },
  });

  assert.equal(parsed.status, "pureMusic");
  assert.deepEqual(parsed.lrc, []);
  assert.deepEqual(parsed.lrcAMData, []);
  assert.equal(hasRealLyrics(parsed), false);
  assert.equal(getLyricEmptyNoticeKey(parsed), "desktopLyrics.pureMusic");
  assert.deepEqual(processLyrics(parsed as unknown as SongLyric, BASE_SETTINGS), []);
});

test("lyric containing only Netease pure-music notice line resolves to pureMusic even without flag", () => {
  const parsed = parseLyricData({
    code: 200,
    lrc: { lyric: "[00:00.00] 作曲 : xi\n[99:00.00]纯音乐，请欣赏\n" },
  });

  assert.equal(parsed.status, "pureMusic");
  assert.deepEqual(parsed.lrc, []);
  assert.deepEqual(parsed.lrcAMData, []);
  assert.equal(getLyricEmptyNoticeKey(parsed), "desktopLyrics.pureMusic");
});

test("failed or null lyric response resolves to none without placeholder LRC", () => {
  const parsed = parseLyricData(null);

  assert.equal(parsed.status, "none");
  assert.deepEqual(parsed.lrc, []);
  assert.equal(hasRealLyrics(parsed), false);
  assert.equal(isLyricsPending(parsed), false);
  assert.equal(getLyricEmptyNoticeKey(parsed), "desktopLyrics.noLyrics");
});

test("loading status distinguishes pending fetch from confirmed empty lyrics", () => {
  const loading = createEmptyLyricResult("loading");

  assert.equal(resolveLyricStatus(loading), "loading");
  assert.equal(isLyricsPending(loading), true);
  assert.equal(hasRealLyrics(loading), false);
  assert.equal(getLyricEmptyNoticeKey(loading), null);
});

test("lyrics that could not be fetched are not a song without lyrics", () => {
  const failed = createEmptyLyricResult("failed");

  assert.equal(isLyricsPending(failed), false);
  assert.equal(hasRealLyrics(failed), false);
  assert.equal(getLyricEmptyNoticeKey(failed), "desktopLyrics.loadFailed");
});

test("a translation goes to its line by index, or to the nearest one where counts differ", () => {
  const lines = [
    { index: 0, time: 1000 },
    { index: 2, time: 5000 },
  ];
  const pair = (...texts: [number, string][]) => [
    ...pairWithLines(
      lines,
      texts.map(([time, text]) => ({ time, text })),
      2000,
    ),
  ];
  assert.deepEqual(pair([9000, "a"], [90_000, "b"]), [
    [0, "a"],
    [2, "b"],
  ]);
  assert.deepEqual(pair([4100, "b"]), [[2, "b"]]);
  assert.deepEqual(pair([7000, "too far"]), []);
});
