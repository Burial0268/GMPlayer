import assert from "node:assert/strict";
import { test } from "node:test";
import { PageWindowLayout } from "../src/utils/ui/pageWindowLayout";

test("tracks heterogeneous row heights with exact prefix sums and index lookup", () => {
  const layout = new PageWindowLayout(6, 54);
  assert.equal(layout.totalHeight(), 324);

  // Mix normal (54), mobile-padded (60), aliased (78), and 2-line title+artist (96) rows.
  const actual = [54, 78, 60, 96, 54, 72];
  for (let i = 0; i < actual.length; i++) {
    layout.setHeight(i, actual[i]);
  }

  let running = 0;
  for (let i = 0; i < actual.length; i++) {
    assert.equal(layout.offsetOf(i), running);
    assert.equal(layout.indexAtOffset(running), i);
    assert.equal(layout.indexAtOffset(running + actual[i] - 0.1), i);
    running += actual[i];
  }
  assert.equal(layout.totalHeight(), running);
  assert.equal(layout.indexAtOffset(running + 100), actual.length - 1);
});

test("unmounting measured tall and short rows at the top shifts visible rows by 0px", () => {
  const layout = new PageWindowLayout(100, 54);
  const actual = Array.from({ length: 100 }, (_, i) => (i % 3 === 0 ? 84 : i % 5 === 0 ? 68 : 54));

  // Simulate scrolling down: rows are measured while inside the window before they exit the top.
  for (let i = 0; i < 40; i++) {
    layout.setHeight(i, actual[i]);
  }

  // Advancing rangeStart from 0 -> 25 replaces rows 0..24 with topSpacerPx = offsetOf(25).
  const expectedRemoved = actual.slice(0, 25).reduce((a, b) => a + b, 0);
  assert.equal(layout.offsetOf(25), expectedRemoved);

  // Repeating setHeight within sub-quarter-pixel tolerance is a no-op (no DPR jitter).
  assert.equal(layout.setHeight(0, actual[0] + 0.1), 0);
});

test("scrolling up into unmeasured rows reports exact delta for scrollTop compensation", () => {
  const layout = new PageWindowLayout(500, 54);
  // User jumped straight to row 300; rows 292..299 mount in top overscan and are measured.
  const d1 = layout.setHeight(298, 80);
  const d2 = layout.setHeight(299, 66);
  assert.equal(d1, 26);
  assert.equal(d2, 12);
  // Second pass over already-measured rows yields 0 delta (0px jump).
  assert.equal(layout.setHeight(298, 80), 0);
  assert.equal(layout.setHeight(299, 66), 0);
});

test("computeRange applies overscan hysteresis until the buffer thins", () => {
  const layout = new PageWindowLayout(200, 60);
  const initial = layout.computeRange(600, 1200, 200, 8, 0, 0, true);
  // Visible rows 10..20 -> padded by 8 -> [2, 29)
  assert.deepEqual(initial, { start: 2, end: 29 });

  // Small scroll (2 rows = 120px) stays well inside the buffer -> no re-slice.
  const midDrag = layout.computeRange(720, 1320, 200, 8, initial.start, initial.end, false);
  assert.deepEqual(midDrag, initial);

  // Scrolling far enough that bottom buffer drops below keepMargin (4) triggers a fresh slice.
  const shifted = layout.computeRange(960, 1560, 200, 8, initial.start, initial.end, false);
  assert.notDeepEqual(shifted, initial);
  assert.equal(shifted.start, 8);
  assert.equal(shifted.end, 35);
});

test("resize preserves measured prefix heights while setDefaultHeight only updates unmeasured rows", () => {
  const layout = new PageWindowLayout(20, 54);
  layout.setHeight(0, 76);
  layout.setHeight(1, 60);
  layout.setDefaultHeight(58);
  assert.equal(layout.heightOf(0), 76);
  assert.equal(layout.heightOf(1), 60);
  assert.equal(layout.heightOf(2), 58);

  layout.resize(50);
  assert.equal(layout.heightOf(0), 76);
  assert.equal(layout.heightOf(1), 60);
  assert.equal(layout.heightOf(49), 58);
  assert.equal(layout.totalHeight(), 76 + 60 + 48 * 58);
});

test("the first whole row in view is what stays put when rows are measured again", () => {
  const layout = new PageWindowLayout(100, 50);
  assert.equal(layout.firstRowFrom(-20), 0);
  assert.equal(layout.firstRowFrom(500), 10);
  assert.equal(layout.firstRowFrom(501), 11);
  assert.equal(layout.firstRowFrom(9999), 100);

  // A drag of the window's edge: rows 5 to 30 are rendered and wrap differently at every step.
  let scrollTop = 520;
  for (let step = 0; step < 50; step++) {
    const anchor = layout.firstRowFrom(scrollTop);
    const before = layout.offsetOf(anchor);
    for (let i = 5; i < 30; i++) layout.setHeight(i, 50 + ((i + step) % 3) * 18);
    scrollTop += layout.offsetOf(anchor) - before;
    assert.equal(anchor, 11);
  }
});
