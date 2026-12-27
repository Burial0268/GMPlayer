import assert from "node:assert/strict";
import { test } from "node:test";
import { createVerticalDrag } from "../src/utils/ui/verticalDrag";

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

test("a drag follows its own finger while a second one comes and goes", () => {
  const seen: (number | string)[] = [];
  const { onTouchstartPassive, onTouchmovePassive, onTouchendPassive } = createVerticalDrag(() => ({
    move: (distance) => seen.push(distance),
    end: () => seen.push("end"),
    cancel: () => seen.push("cancel"),
  })).listen("sheet");

  onTouchstartPassive(touchEvent([finger(1, 100)], [finger(1, 100)]));
  onTouchmovePassive(touchEvent([finger(1, 200)], [finger(1, 200)]));
  onTouchstartPassive(touchEvent([finger(2, 500)], [finger(1, 200), finger(2, 500)]));
  onTouchmovePassive(touchEvent([finger(2, 600)], [finger(1, 200), finger(2, 600)]));
  assert.deepEqual(seen, [100], "the second finger moves nothing");
  onTouchmovePassive(touchEvent([finger(1, 300)], [finger(1, 300), finger(2, 600)]));
  onTouchendPassive(touchEvent([finger(2, 600)], [finger(1, 300)]));
  assert.deepEqual(seen, [100, 200], "the first still does, and the second does not let go for it");
  onTouchendPassive(touchEvent([finger(1, 300)], []));
  assert.deepEqual(seen, [100, 200, "end"]);
});
