import { test } from "node:test";
import assert from "node:assert/strict";
import { clampSplit, parseSplitDirection, parseSplitRatio, splitAtPointer, splitKeyValue, splitLimits, splitRatioKey, SPLIT_MAX, SPLIT_MIN } from "../lib/split-layout";

// The split view side by side or stacked (#910): the stored preferences,
// the divider's keys and its pointer, per direction.

test("the stored direction: stacked only when stored so, else side by side", () => {
  assert.equal(parseSplitDirection("stacked"), "stacked");
  assert.equal(parseSplitDirection("side"), "side");
  for (const stored of [null, undefined, "", "vertical", "STACKED", "{}"]) assert.equal(parseSplitDirection(stored), "side");
});

test("the stored share: clamped, 50 when missing or unreadable, one key per direction", () => {
  assert.equal(parseSplitRatio("40"), 40);
  assert.equal(parseSplitRatio("33.4"), 33);
  assert.equal(parseSplitRatio("10"), SPLIT_MIN);
  assert.equal(parseSplitRatio("99"), SPLIT_MAX);
  for (const stored of [null, undefined, "", "0", "-20", "abc", "NaN", "Infinity"]) assert.equal(parseSplitRatio(stored), 50);
  // Side by side keeps the key from before #910.
  assert.equal(splitRatioKey("side"), "flowplan-split-ratio");
  assert.notEqual(splitRatioKey("stacked"), splitRatioKey("side"));
  assert.equal(clampSplit(24.6), SPLIT_MIN);
  assert.equal(clampSplit(75.4), SPLIT_MAX);
});

test("the divider's keys: ←/→ side by side, ↑/↓ stacked, clamped", () => {
  assert.equal(splitKeyValue("ArrowLeft", false, 50, "side"), 48);
  assert.equal(splitKeyValue("ArrowRight", true, 50, "side"), 60);
  assert.equal(splitKeyValue("ArrowUp", false, 50, "side"), null);
  assert.equal(splitKeyValue("ArrowUp", false, 50, "stacked"), 48);
  assert.equal(splitKeyValue("ArrowDown", true, 50, "stacked"), 60);
  assert.equal(splitKeyValue("ArrowLeft", false, 50, "stacked"), null);
  assert.equal(splitKeyValue("ArrowDown", true, 70, "stacked"), SPLIT_MAX);
  assert.equal(splitKeyValue("ArrowUp", true, 30, "stacked"), SPLIT_MIN);
  for (const direction of ["side", "stacked"] as const) {
    assert.equal(splitKeyValue("Home", false, 50, direction), SPLIT_MIN);
    assert.equal(splitKeyValue("End", false, 50, direction), SPLIT_MAX);
    assert.equal(splitKeyValue("Enter", false, 30, direction), 50);
    assert.equal(splitKeyValue("a", false, 30, direction), null);
  }
});

test("a divider's limits from the frames' minimum size (#993)", () => {
  assert.deepEqual(splitLimits(1600, 240), { min: SPLIT_MIN, max: SPLIT_MAX });
  assert.deepEqual(splitLimits(800, 240), { min: 30, max: 70 });
  assert.deepEqual(splitLimits(300, 240), { min: 50, max: 50 });
  assert.deepEqual(splitLimits(0, 240), { min: 50, max: 50 });
  assert.equal(splitKeyValue("Home", false, 50, "side", { min: 30, max: 70 }), 30);
  assert.equal(splitKeyValue("ArrowRight", true, 65, "side", { min: 30, max: 70 }), 70);
  assert.equal(splitAtPointer({ left: 0, top: 0, width: 100, height: 100 }, 5, 0, "side", { min: 30, max: 70 }), 30);
});

test("the divider's pointer: the share along the width or the height", () => {
  const box = { left: 100, top: 50, width: 1000, height: 400 };
  assert.equal(splitAtPointer(box, 500, 0, "side"), 40);
  assert.equal(splitAtPointer(box, 500, 250, "stacked"), 50);
  assert.equal(splitAtPointer(box, 0, 60, "stacked"), SPLIT_MIN);
  assert.equal(splitAtPointer(box, 0, 1000, "stacked"), SPLIT_MAX);
  assert.equal(splitAtPointer({ ...box, height: 0 }, 0, 100, "stacked"), null);
  assert.equal(splitAtPointer({ ...box, width: 0 }, 100, 0, "side"), null);
});
