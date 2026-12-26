// Moving a due date keeps the length of its range (#1776, modules/tasks/due-move.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { dueCells, rangeOther } from "../modules/tasks/due-move";
import type { Field, View } from "../modules/shared/types";

const end = (value: string) => ({ field: "end", value });

test("the other end moves by the same days, across months and years", () => {
  assert.deepEqual(dueCells("start", "2026-12-30", "2027-01-04", end("2027-01-01")), { start: "2027-01-04", end: "2027-01-06" });
  assert.deepEqual(dueCells("end", "2027-03-01", "2027-02-27", { field: "start", value: "2027-02-28" }), { end: "2027-02-27", start: "2027-02-26" });
});
test("times of day: the same length, whatever hour is chosen", () => {
  assert.deepEqual(dueCells("start", "2026-12-25T10:15", "2026-12-26T09:00", end("2026-12-25T11:45")), { start: "2026-12-26T09:00", end: "2026-12-26T10:30" });
  assert.deepEqual(dueCells("start", "2026-12-25T10:15:00Z", "2026-12-28T08:00:00.000Z", end("2026-12-25T11:15:00Z")), { start: "2026-12-28T08:00:00.000Z", end: "2026-12-28T09:00:00Z" });
  // A date without a time moves by days; the other end keeps its time.
  assert.deepEqual(dueCells("start", "2026-12-25", "2026-12-27", end("2026-12-26T18:00")), { start: "2026-12-27", end: "2026-12-28T18:00" });
});
test("no date empties both; a missing or broken other end is left alone", () => {
  assert.deepEqual(dueCells("start", "2026-12-25", null, end("2026-12-26")), { start: "", end: "" });
  assert.deepEqual(dueCells("start", "2026-12-25", "2026-12-26", end("")), { start: "2026-12-26" });
  assert.deepEqual(dueCells("start", "2026-12-25", "2026-12-26", end("soon")), { start: "2026-12-26" });
  assert.deepEqual(dueCells("start", "2026-12-25", "2026-12-26"), { start: "2026-12-26" });
  assert.deepEqual(dueCells("start", "", "2026-12-26", end("2026-12-20")), { start: "2026-12-26" });
});
test("the range comes from the calendar and timeline views, from either end", () => {
  const fields = ["start", "end", "deadline"].map((id): Field => ({ id, name: id, type: "date" }));
  const views: View[] = [{ id: "c", name: "c", type: "calendar", dateField: "start", endDateField: "end", filters: [], sorts: [] }];
  assert.equal(rangeOther(views, fields[0], fields)?.id, "end");
  assert.equal(rangeOther(views, fields[1], fields)?.id, "start");
  assert.equal(rangeOther(views, fields[2], fields), undefined);
  assert.equal(rangeOther([], fields[0], fields), undefined);
});
