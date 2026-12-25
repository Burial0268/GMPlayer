import assert from "node:assert/strict";
import test from "node:test";
import { createPendingDelta, renumber, trackIdsOf } from "@/views/PlayList/playlistRows";

const rows = (...ids: number[]) => ids.map((id) => ({ id, num: 0 }));
const ids = (list: { id: number }[]) => list.map(({ id }) => id);

test("trackIds come as numbers from the projection and as objects from the API", () => {
  assert.deepEqual(trackIdsOf({ trackIds: [3, 1] }), [3, 1]);
  assert.deepEqual(trackIdsOf({ trackIds: [{ id: 3, v: 1 }, { id: "1" }, null] }), [3, 1]);
  assert.deepEqual(trackIdsOf(undefined), []);
});

test("rows are numbered in new objects", () => {
  const [row] = rows(7);
  const [numbered] = renumber([row]);
  assert.equal(numbered.num, 1);
  assert.equal(row.num, 0);
});

test("a write stays over the server's list until the server has it", () => {
  const pending = createPendingDelta();
  pending.note([9], [2]);
  assert.deepEqual(ids(pending.apply(rows(1, 2, 3), rows(9))), [9, 1, 3]);
  assert.equal(pending.settle([1, 2, 3]), false);
  assert.equal(pending.settle([9, 1, 2, 3]), false);
  assert.equal(pending.settle([9, 1, 3]), true);
});

test("the last of two opposite writes counts", () => {
  const pending = createPendingDelta();
  pending.note([2], []);
  pending.note([], [2]);
  assert.deepEqual(ids(pending.apply(rows(1, 2), [])), [1]);
  pending.note([2], []);
  assert.deepEqual(ids(pending.apply(rows(1, 2), rows(2))), [1, 2]);
  pending.clear();
  assert.equal(pending.settle([]), true);
});
