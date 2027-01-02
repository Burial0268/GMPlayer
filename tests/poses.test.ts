import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createPoses } from "../src/utils/ui/poses";

/** A box whose compositor stands where the test puts it. */
const box = () => {
  const played: { keyframes: { opacity: number[] }; clock: { currentTime: number } }[] = [];
  let finish = () => {};
  const element = {
    style: {} as Record<string, string>,
    isConnected: true,
    animate(keyframes: { opacity: number[] }) {
      const clock = {
        currentTime: 0,
        finished: new Promise<void>((resolve) => (finish = resolve)),
        cancel() {},
      };
      played.push({ keyframes, clock });
      return clock;
    },
  };
  return {
    element: element as unknown as HTMLElement,
    style: element.style,
    played,
    finish: () => finish(),
  };
};

let frames: ((now: number) => void)[] = [];
beforeEach(() => {
  frames = [];
  Object.assign(globalThis, {
    document: { hidden: false },
    requestAnimationFrame: (run: (now: number) => void) => frames.push(run),
    cancelAnimationFrame: () => (frames = []),
  });
});

test("a finger writes each pose; let go, the compositor gets the whole way", async () => {
  const motion = createPoses({ open: 0 });
  const { element, style, played, finish } = box();
  motion.track(
    () => [element],
    ({ open }) => (open < 1 ? { opacity: open } : {}),
  );
  motion.hold("open");
  motion.set("open", 0.4);
  assert.equal(style.opacity, "0.4");
  assert.equal(played.length, 0);

  let arrived = 0;
  motion.settle({ open: 1 }, () => arrived++);
  const { opacity } = played[0].keyframes;
  assert.equal(opacity[0], 0.4);
  assert.ok(opacity.length > 10);
  assert.ok(opacity.every((value, i) => i === 0 || value >= opacity[i - 1]));
  assert.equal(opacity.at(-1), 1, "a pose without it ends on what the stylesheet says");
  finish();
  await new Promise(setImmediate);
  assert.equal(arrived, 1);
  assert.equal(style.opacity, "", "at rest the stylesheet has it again");
});

test("a finger takes a moving box where it is, and nobody is told it arrived", async () => {
  const motion = createPoses({ open: 0 });
  const { element, style, played, finish } = box();
  motion.track(
    () => [element],
    ({ open }) => ({ opacity: open }),
  );
  motion.settle({ open: 1 }, () => assert.fail("it never arrived"));
  played[0].clock.currentTime = 100;
  motion.hold("open");
  const at = motion.get("open");
  assert.ok(at > 0.3 && at < 0.95);
  assert.equal(style.opacity, String(at));
  finish();
  await new Promise(setImmediate);
  assert.equal(motion.get("open"), at);
});

test("one axis goes on by itself while a finger has another", () => {
  const motion = createPoses({ open: 1, page: 0 });
  const { element, played } = box();
  motion.track(
    () => [element],
    ({ open, page }) => ({ opacity: open * page }),
  );
  let arrived = 0;
  motion.settle({ page: 1 }, () => arrived++);
  motion.hold("open");
  motion.set("open", 0.5);
  assert.equal(motion.get("page"), 0);
  const start = performance.now();
  for (let at = 16; at < 900; at += 16) frames.splice(0).forEach((run) => run(start + at));
  assert.equal(motion.get("page"), 1);
  assert.equal(arrived, 1);
  assert.equal(motion.get("open"), 0.5, "still the finger's");
  assert.equal(played.length, 1, "the compositor is not used beside a finger");
});

test("what repaints is animated apart, so the rest stays on the compositor", () => {
  const motion = createPoses({ open: 0 });
  const { element, played } = box();
  motion.track(
    () => [element],
    ({ open }) => ({ opacity: open, borderRadius: `${open * 60}px` }),
  );
  motion.settle({ open: 1 });
  assert.deepEqual(
    played.map(({ keyframes }) => Object.keys(keyframes)),
    [["opacity"], ["borderRadius"]],
  );
});
