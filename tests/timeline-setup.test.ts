// Properties the timeline sets up itself (#1021): a checkbox for the
// milestones and a date property for the end of a period, plus the date
// properties that can be chosen as the end.
import { test } from "node:test";
import assert from "node:assert/strict";
import { endFieldChoices, timelineSetup } from "../lib/timeline-plan";
import { scheduleFields, rowRange, schedulePatch, timelineSchema } from "../lib/database-timeline";
import type { Field, View } from "../lib/types";

// The reporter's database: one date ("Due"), no checkbox.
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
  { id: "due", name: "Due", type: "date" },
  { id: "tags", name: "Tags", type: "multiselect", options: [] },
];
const view: View = { id: "tl", name: "Timeline", type: "timeline", filters: [], sorts: [], timeline: { scale: "month", showWeekends: true, moveSuccessors: true } };

test("milestones: a checkbox property is added and chosen; old settings are migrated", () => {
  const { fields: next, patch, field } = timelineSetup(fields, view, "milestone", "Milestone", "m1");
  assert.deepEqual(field, { id: "m1", name: "Milestone", type: "checkbox" });
  assert.deepEqual(next, [...fields, field]);
  assert.equal(patch.timeline?.milestoneField, "m1");
  // The old checkbox becomes the shift mode, as every save of the settings does.
  assert.equal(patch.timeline?.moveSuccessors, undefined);
  assert.equal(patch.timeline?.shiftMode, "keep");
  assert.equal(timelineSchema.safeParse(patch.timeline).success, true);
});

test("the end: a date property is added as the view's end, the automatic start is pinned", () => {
  assert.equal(scheduleFields(fields, view).end, undefined);
  const { fields: next, patch } = timelineSetup(fields, view, "end", "End", "e1");
  assert.deepEqual(patch, { endDateField: "e1", dateField: "due" });
  const shown = { ...view, ...patch };
  const { start, end, invalidEnd } = scheduleFields(next, shown);
  assert.equal(start?.id, "due");
  assert.equal(end?.id, "e1");
  assert.equal(invalidEnd, false);
  // Records without an end stay on their one day; a period can now be set.
  const row = { cells: { due: "2026-11-22" } };
  assert.deepEqual(rowRange(row, start, end), rowRange(row, start, undefined));
  assert.deepEqual(schedulePatch(row, next, shown, { operation: "set", start: "2026-11-22", end: "2026-11-28" }), { due: "2026-11-22", e1: "2026-11-28" });
  // Without the end property the same period is refused.
  assert.throws(() => schedulePatch(row, fields, view, { operation: "set", start: "2026-11-22", end: "2026-11-28" }));
});

test("a chosen start stays as it is", () => {
  const two: Field[] = [...fields, { id: "begin", name: "Begin", type: "date" }];
  const { patch } = timelineSetup(two, { ...view, dateField: "begin" }, "end", "End", "e1");
  assert.deepEqual(patch, { endDateField: "e1" });
});

test("the name gets a number when another property has it", () => {
  const taken: Field[] = [...fields, { id: "x", name: "end", type: "text" }, { id: "y", name: "End 2", type: "text" }];
  assert.equal(timelineSetup(taken, view, "end", "End", "e1").field.name, "End 3");
});

test("end date choices: every date property but the start", () => {
  assert.deepEqual(endFieldChoices(fields, view), []);
  const two: Field[] = [...fields, { id: "begin", name: "Begin", type: "date" }];
  assert.deepEqual(endFieldChoices(two, view).map((f) => f.id), ["begin"]);
  assert.deepEqual(endFieldChoices(two, { ...view, dateField: "begin" }).map((f) => f.id), ["due"]);
});
