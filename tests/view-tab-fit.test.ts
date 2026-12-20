import { test } from "node:test";
import assert from "node:assert/strict";
import { tabsThatFit } from "@/modules/databases/ui/view-tab-fit";

test("all view tabs show when they fit, else room is kept for the overflow", () => {
  assert.equal(tabsThatFit([100, 100, 100], 400), 3);
  // 306 px do not fit 300: of 300 − 132 px room, one tab of 100 fits.
  assert.equal(tabsThatFit([100, 100, 100], 300), 1);
  // At least the first tab always shows.
  assert.equal(tabsThatFit([500], 100), 1);
});
