import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { createBridgeClock } from "@/utils/tauri/player/bridgeClock";

const START = 1_000_000;
const state = { isPlaying: true, duration: 200, songId: 1 as number | null };
let clock: ReturnType<typeof createBridgeClock>;
const anchor = (currentTime: number, more = {}) => ({ currentTime, lyricIndex: 0, songId: 1, ...more });

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: START });
  Object.assign(state, { isPlaying: true, duration: 200, songId: 1 });
  clock = createBridgeClock(() => state);
});

test("between anchors the time runs with the wall clock, and stops with the song", () => {
  assert.equal(clock.now(), null);
  // 40 ms on its way here; a delivery that took seconds is not believed.
  assert.equal(clock.accept(anchor(10, { isPlaying: true, sentAt: START - 40 })), 10.04);
  assert.equal(clock.accept(anchor(10, { isPlaying: true, sentAt: START - 5_000 })), 10);
  mock.timers.tick(3_000);
  assert.equal(clock.now(), 13);
  state.isPlaying = false;
  assert.equal(clock.now(), 10);
  assert.equal(clock.accept(anchor(500, { duration: 200 })), 200);
});

test("an anchor older than the last one is dropped", () => {
  assert.equal(clock.accept(anchor(10, { seq: 5 })), 10);
  assert.equal(clock.accept(anchor(4, { seq: 4 })), null);
  assert.equal(clock.outranks(1), true);
  assert.equal(clock.outranks(2), false);
});

test("a seek of this window holds until the main window has made it", () => {
  clock.accept(anchor(10, { seq: 1 }));
  assert.equal(clock.seek(900), 200);
  assert.equal(clock.seek(100), 100);
  assert.equal(clock.accept(anchor(10.1, { seq: 2, sentAt: START - 5 })), null);
  assert.equal(clock.accept(anchor(100.1, { seq: 3, sentAt: START })), 100.1);
  assert.equal(clock.accept(anchor(101, { seq: 4 })), 101);

  // Another song, or no answer in time, ends the hold too.
  clock.seek(50);
  assert.equal(clock.accept(anchor(0, { seq: 5, songId: 2 })), 0);
  clock.seek(50);
  mock.timers.tick(1_201);
  assert.equal(clock.accept(anchor(5, { seq: 6, songId: 2 })), 5);
});
