import assert from "node:assert/strict";
import { test } from "node:test";
import {
  anchorTop,
  dropIndex,
  groupQueue,
  HEADER,
  ROW,
  windowQueue,
} from "../src/components/Player/BigPlayer/queue/queueGroups";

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
  assert.equal(anchorTop(groups), HEADER + 2 * ROW);
});

test("counts a repeated song, so no two rows share a key", () => {
  const keys = groupQueue(songs(5, 1, 5, 5), 1, []).flatMap((g) => g.rows.map((row) => row.key));
  assert.deepEqual(keys, ["5#1", "5#2", "5#3"]);
});

test("opens on 'from the top' at the last song, and nowhere without one", () => {
  const last = groupQueue(songs(1, 2), 1, []);
  assert.deepEqual(shape(last), [["from-top", ["1#1"]]]);
  assert.ok(last[0].clear && last[0].anchor);
  assert.equal(anchorTop(last), 0);
  assert.equal(anchorTop(groupQueue([], 0, songs(1))), undefined);
});

test("renders a window whose spacers keep the list's full height at every scroll", () => {
  const groups = groupQueue(songs(...Array.from({ length: 300 }, (_, i) => i)), 100, songs(1, 2));
  const total = groups.map((group) => group.rows.length);
  for (let first = 0; first < 310; first += 7) {
    const windowed = windowQueue(groups, first, 12);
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

test("a dragged row stays on its side of the playing song", () => {
  assert.equal(dropIndex(5, -10, 3, 9), 4);
  assert.equal(dropIndex(5, 10, 3, 9), 8);
  assert.equal(dropIndex(1, 10, 3, 9), 2);
  assert.equal(dropIndex(1, -10, 3, 9), 0);
  assert.equal(dropIndex(5, 1.4, 3, 9), 6);
});
