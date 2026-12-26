import assert from "node:assert/strict";
import { test } from "node:test";
import type { MotionValue } from "motion-v";
import { useSheetDrag } from "../src/composables/useSheetDrag";

// No DOM in node; the gesture only asks whether a target is an Element.
(globalThis as { Element?: unknown }).Element ??= class {};

const finger = (identifier: number, clientY: number) =>
  ({ identifier, clientX: 0, clientY }) as Touch;
const touchEvent = (changed: Touch[], touches: Touch[]) =>
  ({
    changedTouches: changed,
    touches,
    target: null,
    cancelable: true,
    preventDefault() {},
  }) as unknown as TouchEvent;

test("a sheet drag follows its own finger while a second one comes and goes", () => {
  let value = 1;
  const progress = {
    get: () => value,
    set: (next: number) => (value = next),
    jump: (next: number) => (value = next),
    getVelocity: () => 0,
  } as unknown as MotionValue<number>;
  const settled: string[] = [];
  const drag = useSheetDrag({
    progress,
    travel: () => 400,
    stop: () => {},
    settleOpen: () => settled.push("open"),
    dismiss: () => settled.push("dismiss"),
    scrollers: ".list",
    grip: ".grip",
  });

  drag.handleTouchStart(touchEvent([finger(1, 100)], [finger(1, 100)]));
  drag.handleTouchMove(touchEvent([finger(1, 200)], [finger(1, 200)]));
  assert.equal(value, 0.75);

  drag.handleTouchStart(touchEvent([finger(2, 500)], [finger(1, 200), finger(2, 500)]));
  drag.handleTouchMove(touchEvent([finger(2, 600)], [finger(1, 200), finger(2, 600)]));
  assert.equal(value, 0.75, "the second finger does not move the sheet");
  drag.handleTouchMove(touchEvent([finger(1, 300)], [finger(1, 300), finger(2, 600)]));
  assert.equal(value, 0.5, "the first finger still does");

  drag.handleTouchEnd(touchEvent([finger(2, 600)], [finger(1, 300)]));
  assert.deepEqual(settled, [], "the second finger lifting does not end the drag");
  drag.handleTouchEnd(touchEvent([finger(1, 300)], []));
  assert.deepEqual(settled, ["dismiss"]);
});
