import { test } from "node:test";
import assert from "node:assert/strict";
import { compareTasks, dueGroup, priorityField, priorityRank, sortTasks, type OrderedTask } from "../lib/task-order";
import type { Field } from "../lib/types";

const TODAY = "2026-10-24";
type Named = OrderedTask & { name: string };
const names = (tasks: Named[]) => tasks.map((t) => t.name);

test("overdue (oldest first), today, upcoming by date, then undated", () => {
  const tasks: Named[] = [
    { name: "undated", due: null },
    { name: "next week", due: "2026-10-31" },
    { name: "today", due: TODAY },
    { name: "tomorrow", due: "2026-10-25" },
    { name: "yesterday", due: "2026-10-23" },
    { name: "last month", due: "2026-09-30" },
  ];
  assert.deepEqual(names(sortTasks(tasks, TODAY)), ["last month", "yesterday", "today", "tomorrow", "next week", "undated"]);
  assert.deepEqual([null, "2026-10-01", TODAY, "2026-12-01"].map((due) => dueGroup(due, TODAY)), [3, 0, 1, 2]);
});

test("equal dates go by priority, then page, record and position", () => {
  const tasks: Named[] = [
    { name: "B 2", due: null, page: "Beta", pageId: "b", index: 2 },
    { name: "A 1", due: null, page: "alpha", pageId: "a", index: 1 },
    { name: "B 0", due: null, page: "Beta", pageId: "b", index: 0 },
    { name: "A 0", due: null, page: "Alpha", pageId: "a", index: 0 },
    { name: "low", due: TODAY, priority: 3, index: 0 },
    { name: "none", due: TODAY, index: 1 },
    { name: "high", due: TODAY, priority: 1, index: 2 },
    { name: "record 2", due: null, page: "Beta", pageId: "b", rowId: "r2", index: 0 },
    { name: "record 1", due: null, page: "Beta", pageId: "b", rowId: "r1", index: 5 },
  ];
  assert.deepEqual(names(sortTasks(tasks, TODAY)), ["high", "low", "none", "A 0", "A 1", "B 0", "B 2", "record 1", "record 2"]);
  // The same answer whatever order the tasks come in.
  const reversed = sortTasks([...tasks].reverse(), TODAY);
  assert.deepEqual(names(reversed), names(sortTasks(tasks, TODAY)));
  assert.equal(compareTasks(TODAY)(tasks[1], tasks[1]), 0);
});

test("priority: a select called Priority, by its words or its order", () => {
  const fields: Field[] = [
    { id: "title", name: "Title", type: "text" },
    { id: "prio", name: "Priorität", type: "select", options: ["Niedrig", "Hoch", "Mittel"] },
  ];
  const field = priorityField(fields)!;
  assert.equal(field.id, "prio");
  assert.deepEqual(["Hoch", "Mittel", "Niedrig", "", undefined, "Andere"].map((v) => priorityRank(field, v)), [1, 2, 3, null, null, null]);
  const french: Field = { id: "p", name: "Priorité", type: "select", options: ["Élevée", "Moyenne", "Basse"] };
  assert.deepEqual(french.options!.map((v) => priorityRank(french, v)), [1, 2, 3]);
  // Options without such words: the first is the most urgent.
  const custom: Field = { id: "p", name: "Priority", type: "select", options: ["Now", "Soon", "Someday"] };
  assert.deepEqual(["Someday", "Now", ["Soon"]].map((v) => priorityRank(custom, v)), [2, 0, 1]);
  assert.equal(priorityField([{ id: "p", name: "Priority", type: "text" }]), undefined);
  assert.equal(priorityRank(undefined, "High"), null);
});

// #1028: records with a time on their day ("time-blocked") come in the
// order of their time, after those without one – as all-day events above
// the timed ones in the calendars –, in the person's time zone.
test("a time of day: wall times as written, instants in the person's zone", async () => {
  const { dueMinutes } = await import("../lib/task-order");
  assert.equal(dueMinutes("2026-10-24T09:30", "Europe/Berlin"), 570);
  assert.equal(dueMinutes("2026-10-24T09:30:00", "America/New_York"), 570);
  // 08:30 UTC is 10:30 in Berlin (summer time) and 04:30 in New York.
  assert.equal(dueMinutes("2026-10-24T08:30:00Z", "Europe/Berlin"), 630);
  assert.equal(dueMinutes("2026-10-24T08:30:00.000Z", "America/New_York"), 270);
  assert.equal(dueMinutes("2026-10-24T08:30+02:00", "UTC"), 390);
  // Late in the evening in UTC is already the next day in Tokyo: after the day's end.
  assert.equal(dueMinutes("2026-10-24T22:00:00Z", "Asia/Tokyo", "2026-10-24"), 1440 + 7 * 60);
  // No time, no date value, an unknown zone (read as UTC).
  assert.equal(dueMinutes("2026-10-24", "Europe/Berlin"), null);
  assert.equal(dueMinutes(null, "Europe/Berlin"), null);
  assert.equal(dueMinutes("morgen 9 Uhr", "Europe/Berlin"), null);
  assert.equal(dueMinutes("2026-10-24T08:30:00Z", "Nowhere/Else"), 510);
});

test("within a day: without a time first, then by the time, then the order before", async () => {
  const { dueMinutes } = await import("../lib/task-order");
  const zone = "Europe/Berlin";
  const at = (name: string, due: string | null, value?: string, extra: Partial<Named> = {}): Named => ({
    name,
    due,
    time: due && value ? dueMinutes(value, zone, due) : null,
    page: "Aufgaben",
    ...extra,
  });
  const tasks: Named[] = [
    at("Zahnarzt 14:00", TODAY, `${TODAY}T14:00`),
    at("Alphabet zuerst", TODAY),
    at("Standup 09:00 (UTC instant)", TODAY, `${TODAY}T07:00:00Z`),
    at("tomorrow 08:00", "2026-10-25", "2026-10-25T08:00"),
    at("Mittag 12:30", TODAY, `${TODAY}T12:30`),
    at("yesterday 23:00", "2026-10-23", "2026-10-23T23:00"),
    at("Beta ohne Zeit", TODAY, undefined, { page: "Beta" }),
    at("undated", null),
  ];
  assert.deepEqual(names(sortTasks(tasks, TODAY)), [
    "yesterday 23:00",
    "Alphabet zuerst",
    "Beta ohne Zeit",
    "Standup 09:00 (UTC instant)",
    "Mittag 12:30",
    "Zahnarzt 14:00",
    "tomorrow 08:00",
    "undated",
  ]);
  // The time goes before the priority; equal times keep the order after it.
  const urgent = at("urgent 15:00", TODAY, `${TODAY}T15:00`, { priority: 0 });
  const early = at("low 10:00", TODAY, `${TODAY}T10:00`, { priority: 3 });
  const same = at("same 10:00 high", TODAY, `${TODAY}T10:00`, { priority: 1 });
  assert.deepEqual(names(sortTasks([urgent, early, same], TODAY)), ["same 10:00 high", "low 10:00", "urgent 15:00"]);
});
