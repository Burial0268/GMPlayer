import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { effectScope, nextTick, ref, shallowRef } from "vue";
import type { DomLyricPlayer } from "@applemusic-like-lyrics/core";
import { useLyricFrames } from "../src/libs/apple-music-like/useLyricFrames";

const FRAME = 10;
let frames: ((now: number) => void)[] = [];
let now = 0;
const page = { visibilityState: "visible" };

beforeEach(() => {
  frames = [];
  now = 0;
  page.visibilityState = "visible";
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout"] });
  Object.assign(globalThis, {
    document: page,
    window: globalThis,
    requestAnimationFrame: (run: (now: number) => void) => frames.push(run),
    cancelAnimationFrame: () => (frames = []),
  });
});

/** The screen refreshes `count` times; how many frames were asked for. */
const refresh = (count: number) => {
  let asked = 0;
  for (let i = 0; i < count; i++) {
    now += FRAME;
    mock.timers.tick(FRAME);
    const due = frames;
    frames = [];
    if (due.length) asked++;
    due.forEach((run) => run(now));
  }
  return asked;
};

/** A view whose lines change at `next`, and stay in motion for as long as `moving` says. */
const view = () => {
  const state = { moving: false, next: Infinity, plays: true, shown: true, seen: true };
  const deltas: number[] = [];
  const given: number[] = [];
  const told = ref(0);
  const player = {
    stillFor: () => (state.moving ? 0 : state.next - now),
  } as unknown as DomLyricPlayer;
  const loop = effectScope().run(() =>
    useLyricFrames(shallowRef(player), {
      shown: () => state.shown,
      sync: () => (state.plays && given.push(now), state.plays),
      told: () => told.value,
      draw: (delta) => (state.seen && deltas.push(delta), state.seen),
    }),
  )!;
  loop.start();
  return { state, deltas, given, told, player };
};

test("frames stop once nothing moves, and go on while something does", () => {
  const { state } = view();
  state.moving = true;
  assert.equal(refresh(100), 100);
  state.moving = false;
  assert.ok(refresh(100) < 30);
  assert.equal(refresh(100), 0);
});

test("a layout starts them in the next frame, with one frame's time", () => {
  const { deltas, player } = view();
  refresh(100);
  const before = deltas.length;
  player.onUnsettled!();
  assert.equal(refresh(1), 1);
  assert.deepEqual(deltas.slice(before), [FRAME]);
});

test("they are back before the lines change", () => {
  const { state, deltas } = view();
  state.next = 3000;
  refresh(200);
  const drawn = deltas.length;
  refresh(70);
  assert.equal(deltas.length, drawn, "still at rest");
  refresh(20);
  assert.ok(deltas.length > drawn, "drawing again well ahead of 3000");
});

test("the time goes on being given at rest while it runs, and only then", () => {
  const { state, given } = view();
  refresh(100);
  given.length = 0;
  refresh(100);
  assert.ok(given.length > 40);
  state.plays = false;
  refresh(5);
  given.length = 0;
  refresh(100);
  assert.equal(given.length, 0);
});

test("a jump in the told time starts them at once, the time running on does not", async () => {
  const { told } = view();
  refresh(100);
  for (const [time, asked] of [
    [100, 0],
    [2000, 1],
  ]) {
    told.value = time;
    await nextTick();
    assert.equal(refresh(1), asked);
  }
  refresh(100);
  told.value = 1990;
  await nextTick();
  assert.equal(refresh(1), 1);
});

test("out of sight they never rest, and end when the view says so", () => {
  const { state } = view();
  state.shown = false;
  assert.equal(refresh(100), 100);
  state.seen = false;
  assert.equal(refresh(100), 1);
});

test("a hidden page is given no time", () => {
  const { given } = view();
  refresh(100);
  page.visibilityState = "hidden";
  refresh(5);
  given.length = 0;
  refresh(100);
  assert.equal(given.length, 0);
});
