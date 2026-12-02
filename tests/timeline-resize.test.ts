import { test } from "node:test";
import assert from "node:assert/strict";
import { clampScheduleDays, rowRange, schedulePatch } from "../lib/database-timeline";
import { clipRange, milestoneDay } from "../lib/timeline-scale";
import type { Field, View } from "../lib/types";

const fields = [
  { id: "start", name: "Beginn", type: "date" },
  { id: "end", name: "Ende", type: "date" },
] as Field[];
const view = { id: "t", name: "Timeline", type: "timeline", filters: [], sorts: [], dateField: "start", endDateField: "end" } as unknown as View;
const [start, end] = fields;

// A drag's days applied to a record, as the timeline does it.
function resize(cells: Record<string, unknown>, operation: "resize-start" | "resize-end", dragged: number) {
  const days = clampScheduleDays(rowRange({ cells }, start, end), operation, dragged);
  return schedulePatch({ cells }, fields, view, { operation, days });
}

test("dragging an edge of a three-day bar onto the other edge leaves one day", () => {
  const cells = { start: "2026-09-22", end: "2026-09-24" };
  assert.deepEqual(resize(cells, "resize-end", -2), { start: "2026-09-22", end: "2026-09-22" });
  assert.deepEqual(resize(cells, "resize-start", 2), { start: "2026-09-24", end: "2026-09-24" });
});

test("an edge dragged past the other one stops on its day instead of failing", () => {
  const cells = { start: "2026-09-22", end: "2026-09-24" };
  // Overshooting by a few days (a fast pointer) used to throw "Das Ende
  // darf nicht vor dem Beginn liegen." and drop nothing.
  assert.deepEqual(resize(cells, "resize-end", -5), { start: "2026-09-22", end: "2026-09-22" });
  assert.deepEqual(resize(cells, "resize-start", 7), { start: "2026-09-24", end: "2026-09-24" });
  assert.equal(clampScheduleDays({ start: 10, end: 12 }, "resize-end", -9), -2);
  assert.equal(clampScheduleDays({ start: 10, end: 12 }, "resize-start", 9), 2);
  // A one-day bar cannot shrink further: the keyboard does nothing.
  assert.equal(clampScheduleDays({ start: 10, end: 10 }, "resize-end", -1), 0);
  assert.equal(clampScheduleDays({ start: 10, end: 10 }, "resize-start", 1), 0);
});

test("growing and moving are not limited", () => {
  assert.equal(clampScheduleDays({ start: 10, end: 12 }, "resize-end", 4), 4);
  assert.equal(clampScheduleDays({ start: 10, end: 12 }, "resize-start", -4), -4);
  assert.equal(clampScheduleDays({ start: 10, end: 12 }, "move", -40), -40);
  assert.equal(clampScheduleDays({ start: 10, end: 12 }, "move", 40), 40);
  assert.equal(clampScheduleDays(null, "resize-end", -4), -4);
});

test("a one-day range keeps the same start and end day, also with times", () => {
  const cells = { start: "2026-03-28T09:30:00+01:00", end: "2026-03-30T17:15:00+02:00" };
  const end1 = resize(cells, "resize-end", -3);
  assert.deepEqual(end1, { start: "2026-03-28T09:30:00+01:00", end: "2026-03-28T17:15:00+02:00" });
  assert.deepEqual(rowRange({ cells: end1 }, start, end), { start: rowRange({ cells }, start, end)!.start, end: rowRange({ cells }, start, end)!.start });
  const start1 = resize(cells, "resize-start", 3);
  assert.deepEqual(start1, { start: "2026-03-30T09:30:00+01:00", end: "2026-03-30T17:15:00+02:00" });
  // The same as the date dialog stores for a one-day range.
  assert.deepEqual(
    resize({ start: "2026-09-22", end: "2026-09-24" }, "resize-end", -2),
    schedulePatch({ cells: { start: "2026-09-22", end: "2026-09-24" } }, fields, view, { operation: "set", start: "2026-09-22", end: "2026-09-22" }),
  );
});

test("a one-day bar being resized is a bar one day wide, not a milestone", () => {
  const period = { start: 0, end: 30, dayWidth: 32 };
  // Resting, one day is a milestone; while an edge is dragged the timeline
  // asks for flagged milestones only, so it stays a bar.
  assert.equal(milestoneDay({ start: 5, end: 5 }, false), 5);
  assert.equal(milestoneDay({ start: 5, end: 5 }, false, true), null);
  assert.deepEqual(clipRange(5, 5, period), { left: 160, width: 32, clippedStart: false, clippedEnd: false });
});
