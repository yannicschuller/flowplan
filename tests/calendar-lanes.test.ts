import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarLanes } from "@/modules/database-model/calendar-lanes";

test("an entry over several days keeps one lane in its week row", () => {
  // Two rows of three days: "a" covers days 0–3, "b" days 1–2, "c" only day 1.
  const days = [["a"], ["b", "a", "c"], ["a", "b"], ["a"], [], []];
  const lanes = calendarLanes(days, 3);
  assert.deepEqual(lanes.lanes.slice(0, 3), [["a"], ["a", "b"], ["a", "b"]]);
  assert.deepEqual(lanes.single[1], ["c"]);
  assert.deepEqual(lanes.lanes[3], ["a"]);
  // The bar starts on day 0 and spans three days of the first row …
  assert.deepEqual(lanes.joins(0, "a"), { before: false, after: true, rowBefore: false, rowAfter: true, span: 3 });
  // … ends the row on day 2 and goes on in the next row on day 3.
  assert.deepEqual(lanes.joins(2, "a"), { before: true, after: true, rowBefore: true, rowAfter: false, span: 1 });
  assert.deepEqual(lanes.joins(3, "a"), { before: true, after: false, rowBefore: false, rowAfter: false, span: 1 });
});

test("an empty slot keeps a later bar level", () => {
  // "a" days 0–1, "b" days 1–2: on day 2 "b" stays in lane 1 above an empty lane 0.
  const lanes = calendarLanes([["a"], ["a", "b"], ["b"]], 7);
  assert.deepEqual(lanes.lanes[2], [null, "b"]);
  // A one-day entry is not a bar.
  assert.deepEqual(calendarLanes([["x"], ["y"]], 7).single, [["x"], ["y"]]);
});
