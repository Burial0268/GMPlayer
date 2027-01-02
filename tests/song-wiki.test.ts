import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSongWiki } from "@/utils/ncm/songWiki";

const resource = (title: string, more: object = {}) => ({
  uiElement: { mainTitle: { title }, subTitles: null, textLinks: null },
  ...more,
});
const basic = (creativeType: string, label: string, content: object) => ({
  creativeType,
  uiElement: { mainTitle: { title: label }, textLinks: null },
  resources: [],
  ...content,
});

// Cut down from the answer for Free Loop (17271094).
const answer = {
  code: 200,
  data: {
    blocks: [
      { code: "SONG_PLAY_ABOUT_MUSIC_MEMORY", creatives: null },
      {
        code: "SONG_PLAY_ABOUT_SONG_BASIC",
        creatives: [
          basic("sheet", "乐谱", { resources: [resource("Free Loop")] }),
          basic("bpm", "BPM", {
            uiElement: { mainTitle: { title: "BPM" }, textLinks: [{ text: "75" }] },
          }),
          basic("songTag", "曲风", {
            resources: [resource("流行-欧美流行"), resource("R&B"), resource("流行-J-Pop")],
          }),
          basic("language", "语种", { resources: null }),
          basic("songAward", "专辑荣誉", {
            resources: [
              {
                uiElement: {
                  mainTitle: { title: "第21届日本金唱片大奖" },
                  subTitles: [{ title: "获" }, { title: "三大最佳专辑" }],
                },
              },
            ],
          }),
        ],
      },
      {
        code: "SONG_PLAY_ABOUT_SIMILAR_SONG",
        creatives: [
          {
            resources: [
              resource("Reality", { resourceId: "1" }),
              resource("Bad Day", { resourceId: "2" }),
            ],
          },
        ],
      },
      {
        code: "SONG_PLAY_ABOUT_RELATED_PLAYLIST",
        creatives: [
          {
            resources: [
              {
                resourceId: "14068943408",
                resourceExt: { playCount: 26534 },
                uiElement: {
                  mainTitle: { title: "摇滚" },
                  images: [{ imageUrl: "http://p1/a.jpg" }],
                },
              },
            ],
          },
        ],
      },
    ],
  },
};

test("facts keep one order, their own label, and leave out what is empty or not asked for", () => {
  assert.deepEqual(parseSongWiki(answer).facts, [
    { type: "songTag", label: "曲风", values: ["欧美流行", "R&B", "J-Pop"] },
    { type: "bpm", label: "BPM", values: ["75"] },
    { type: "songAward", label: "专辑荣誉", values: ["第21届日本金唱片大奖 · 获 三大最佳专辑"] },
  ]);
});

test("songs come as ids and playlists as cards", () => {
  const { songIds, playlists } = parseSongWiki(answer);
  assert.deepEqual(songIds, [1, 2]);
  assert.deepEqual(playlists, [
    { id: 14068943408, cover: "http://p1/a.jpg", name: "摇滚", playCount: 26534 },
  ]);
});

test("a song the wiki does not know has nothing", () => {
  const nothing = { facts: [], songIds: [], playlists: [] };
  assert.deepEqual(parseSongWiki({ code: 200, data: { blocks: [] } }), nothing);
  assert.deepEqual(parseSongWiki({ code: 200, data: null }), nothing);
});
