import { test } from "node:test";
import assert from "node:assert/strict";
import { mergePlayHistory, parseRecentSongs } from "@/utils/library/playHistory";

const song = (id: number | string, playedAt?: number) =>
  ({ id, name: `s${id}`, artist: [], album: {}, time: "", fee: 0, playedAt }) as any;

test("parses SONG records and skips anything without a song", () => {
  const res = {
    code: 200,
    data: {
      total: 3,
      list: [
        {
          resourceType: "SONG",
          playTime: 2000,
          data: { id: 1, name: "a", ar: [], al: {}, dt: 1000 },
        },
        { resourceType: "SONG", playTime: 1000, data: null },
        { resourceType: "VOICE", playTime: 500, data: { id: 3 } },
      ],
    },
  };
  const rows = parseRecentSongs(res);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 1);
  assert.equal(rows[0].playedAt, 2000);
  assert.deepEqual(parseRecentSongs({ code: 301 }), []);
});

test("merges newest first with one row per song", () => {
  const local = [song(1, 300), song(2, 100)];
  const cloud = [song(2, 400), song(3, 200), song(1, 50)];
  const merged = mergePlayHistory(local, cloud);
  assert.deepEqual(
    merged.map((s) => [s.id, s.playedAt]),
    [
      [2, 400],
      [1, 300],
      [3, 200],
    ],
  );
});

test("untimed local rows keep their order after every timed row", () => {
  const merged = mergePlayHistory([song(-1), song("local:b"), song(5, 10)], [song(6, 20)]);
  assert.deepEqual(
    merged.map((s) => s.id),
    [6, 5, -1, "local:b"],
  );
});

test("stops at the limit", () => {
  const cloud = Array.from({ length: 150 }, (_, i) => song(i, 1000 - i));
  assert.equal(mergePlayHistory([], cloud).length, 100);
  assert.equal(mergePlayHistory([], cloud, 3).length, 3);
});
