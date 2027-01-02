import assert from "node:assert/strict";
import { test } from "node:test";
import {
  anchorTop,
  dropIndex,
  groupQueue,
  HEADER,
  ROW,
  scaledTop,
  windowQueue,
} from "../src/components/Player/BigPlayer/queue/queueGroups";
import { useScrollAhead } from "../src/components/Player/BigPlayer/useScrollAhead";
import { refreshLocalRows } from "../src/store/music/localRows";
import type { SongData } from "../src/store/musicTypes";

const songs = (...ids: number[]) => ids.map((id) => ({ id, name: `song ${id}` }));
const shape = (groups: ReturnType<typeof groupQueue>) =>
  groups.map(({ key, rows }) => [key, rows.map((row) => row.key)]);

test("splits the queue round the playing song, history oldest first and without it", () => {
  const groups = groupQueue(songs(1, 2, 3, 4), 1, songs(2, 9, 8));
  assert.deepEqual(shape(groups), [
    ["history", ["history-8", "history-9"]],
    ["next", ["3#1", "4#1"]],
    ["from-top", ["1#1"]],
  ]);
  assert.deepEqual(
    groups.map((group) => [!!group.clear, !!group.anchor]),
    [
      [false, false],
      [true, true],
      [false, false],
    ],
  );
  assert.deepEqual(
    groups[1].rows.map((row) => row.index),
    [2, 3],
  );
  assert.equal(anchorTop(groups, ROW), HEADER + 2 * ROW);
});

test("counts a repeated song, so no two rows share a key", () => {
  const keys = groupQueue(songs(5, 1, 5, 5), 1, []).flatMap((g) => g.rows.map((row) => row.key));
  assert.deepEqual(keys, ["5#1", "5#2", "5#3"]);
});

test("opens on 'from the top' at the last song, and nowhere without one", () => {
  const last = groupQueue(songs(1, 2), 1, []);
  assert.deepEqual(shape(last), [["from-top", ["1#1"]]]);
  assert.ok(last[0].clear && last[0].anchor);
  assert.equal(anchorTop(last, ROW), 0);
  assert.equal(anchorTop(groupQueue([], 0, songs(1)), ROW), undefined);
});

test("renders a window whose spacers keep the list's full height at every scroll", () => {
  const groups = groupQueue(songs(...Array.from({ length: 300 }, (_, i) => i)), 100, songs(1, 2));
  const total = groups.map((group) => group.rows.length);
  for (let first = 0; first < 310; first += 7) {
    const windowed = windowQueue(groups, first, 12, ROW);
    windowed.forEach((group, i) => {
      assert.equal(group.before + group.rows.length + group.after, total[i]);
      assert.ok(group.before >= 0 && group.after >= 0);
    });
    assert.ok(windowed.reduce((sum, group) => sum + group.rows.length, 0) <= 12 + 2 * 8 + 2);
    // Every row inside the viewport is rendered, and marked as shown.
    let top = 0;
    windowed.forEach((group, i) => {
      top += HEADER;
      for (let row = 0; row < total[i]; row++, top += ROW) {
        if (top + ROW <= first * ROW || top >= (first + 12) * ROW) continue;
        const at = row - group.before;
        assert.ok(at >= 0 && at < group.rows.length);
        assert.ok(at >= group.shownFrom && at < group.shownTo);
      }
    });
  }
});

test("keeps the row at the top of the list as the rows change height", () => {
  const groups = groupQueue(songs(...Array.from({ length: 30 }, (_, i) => i)), 10, songs(1, 2));
  // Where each row starts, and the list's end after them.
  const starts = (row: number) => {
    let top = 0;
    const tops = groups.flatMap(({ rows }) => {
      top += HEADER;
      return rows.map(() => (top += row) - row);
    });
    return [...tops, top];
  };
  const [small, large] = [starts(56), starts(84)];
  small.forEach((top, i) => {
    assert.equal(scaledTop(groups, top, 56, 84), large[i]);
    assert.equal(scaledTop(groups, large[i], 84, 56), top);
  });
  assert.equal(scaledTop(groups, small[5] + 14, 56, 84), large[5] + 21, "part of a row");
  // On a title, as the queue opens.
  assert.equal(scaledTop(groups, anchorTop(groups, 56)!, 56, 84), anchorTop(groups, 84));
});

test("the dragged row stays rendered in its place, wherever the list scrolls", () => {
  const groups = groupQueue(songs(...Array.from({ length: 300 }, (_, i) => i)), 100, songs(1, 2));
  // In "Playing Next", then in "from the top".
  for (const dragged of [101, 180, 299, 0, 50]) {
    for (let first = 0; first < 310; first += 7) {
      const plain = windowQueue(groups, first, 12, ROW);
      windowQueue(groups, first, 12, ROW, dragged).forEach((group, i) => {
        // Where each rendered row sits: only the dragged one brings gaps.
        const places = new Map<string, number>();
        let place = group.before;
        for (const row of group.rows) {
          if (row.index === dragged) place += group.gapAbove;
          places.set(row.key, place++);
          if (row.index === dragged) place += group.gapBelow;
        }
        assert.equal(place + group.after, groups[i].rows.length);
        for (const [key, at] of places) assert.equal(groups[i].rows[at].key, key);
        const has = groups[i].rows.some((row) => row.index === dragged);
        assert.equal(group.rows.filter((row) => row.index === dragged).length, has ? 1 : 0);
        // The rows in view are the same as without a drag.
        const shown = ({ rows, shownFrom, shownTo }: (typeof plain)[number]) =>
          rows.filter((_, at) => at >= shownFrom && at < shownTo).map((row) => row.key);
        assert.deepEqual(shown(group), shown(plain[i]));
      });
    }
  }
});

test("a dragged row stays on its side of the playing song", () => {
  assert.equal(dropIndex(5, -10, 3, 9), 4);
  assert.equal(dropIndex(5, 10, 3, 9), 8);
  assert.equal(dropIndex(1, 10, 3, 9), 2);
  assert.equal(dropIndex(1, -10, 3, 9), 0);
  assert.equal(dropIndex(5, 1.4, 3, 9), 6);
});

test("re-read local rows go into the queue as it is by then", async () => {
  const row = (id: number, name: string, uri?: string) =>
    ({ id, name, ...(uri && { local: { uri } }) }) as unknown as SongData;
  let answer!: (rows: unknown[]) => void;
  Object.assign(globalThis, {
    __localTracks: (ids: number[]) => {
      assert.deepEqual(ids, [-1, -2, -3]);
      return new Promise((resolve) => (answer = resolve));
    },
  });
  const [a, b, c, online] = [
    row(-1, "a", "/a"),
    row(-2, "b", "/b"),
    row(-3, "c", "/c"),
    row(4, "d"),
  ];
  const queue = { playlists: [a, b, c, online] };
  const done = refreshLocalRows(queue);
  const added = row(5, "e");
  queue.playlists = [added, online, c, a];
  // The library no longer knows the third.
  answer([
    { songId: -1, title: "a, edited", key: "/a" },
    { songId: -2, title: "b, edited", key: "/b" },
  ]);
  await done;
  assert.deepEqual(
    queue.playlists.map((song) => song.name),
    ["e", "d", "c", "a, edited"],
  );
  assert.equal(queue.playlists[2], c);
  assert.equal(a.name, "a");
});

test("draws a scrolling list's edges ahead of it, and at rest where they are", () => {
  let frame: (() => void) | undefined;
  globalThis.requestAnimationFrame = ((run: () => void) => ((frame = run), 1)) as never;
  const list = { scrollTop: 1000, clientHeight: 600 };
  const drawn: number[] = [];
  const { follow, settle } = useScrollAhead({ value: list } as never, (ahead) => drawn.push(ahead));
  const go = (by: number) => {
    list.scrollTop += by;
    follow();
    const run = frame;
    frame = undefined;
    run?.();
    return drawn.at(-1)!;
  };

  settle();
  assert.equal(drawn.at(-1), 0, "put in its place");
  assert.equal(go(-30), -60);
  assert.ok(go(0) < -45, "a frame in which it stands still keeps most of the pace");
  assert.equal(go(20), 40, "turned round");
  assert.equal(go(250), 300, "at most half the list");
  assert.equal(go(400), 0, "a jump goes no further");

  go(-30);
  for (let i = 0; frame && i < 100; i++) go(0);
  assert.equal(frame, undefined, "stops at rest");
  assert.equal(drawn.at(-1), 0);
});
