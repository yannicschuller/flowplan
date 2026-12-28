// Records whose due date has a time of day, in the reader's zone: moved to
// another due group they keep it, their bell counts from it, they stand
// under the reader's day in list and count, and the sidebar's calendar
// shows until when an event over midnight goes on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { Identity } from "../modules/shared/types";
process.env.TZ = "Europe/Berlin";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-record-times-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { crossRecords, saveRecordView } = await import("../modules/tasks/cross-records");
const { taskBadges } = await import("../modules/tasks/task-badges");
const { recordsFilter, BADGE_FILTERS } = await import("../modules/tasks/my-tasks-filter");
const { myRecordTasks } = await import("../modules/mobile/mobile-widgets");
const { dueCells } = await import("../modules/tasks/due-move");
const postpone = await import("../modules/shared/postpone-options");
const { reminderLocalDate } = await import("../modules/tasks/task-reminder-parse");
const month = await import("../modules/shared/sidebar-month");
const BERLIN = "Europe/Berlin";

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Anna", "anna@example.test");
const anna: Identity = { id: uid, name: "Anna", email: "anna@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(anna.id, "Team");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const db = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Termine", kind: "database" })).id;
{
  const at = (await one<{ version: number; views: string }>("SELECT version,views FROM databases WHERE page_id=?", db))!;
  await command(anna, {
    action: "database.update",
    pageId: db,
    version: at.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "start", name: "Fällig", type: "date" },
      { id: "end", name: "Ende", type: "date" },
    ],
    views: [...JSON.parse(at.views), { id: "cal", name: "Kalender", type: "calendar", dateField: "start", endDateField: "end", filters: [], sorts: [] }],
  });
}
const add = async (title: string, cells: Record<string, string>) =>
  createdResult(await command(anna, { action: "row.create", pageId: db, cells: { title, status: "Offen", who: anna.id, ...cells } })).id;
const cellsOf = async (rowId: string): Promise<Record<string, string>> => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells);

test("another day keeps the time of day, also when the clocks change in between", () => {
  const item = { due: "2027-03-26", dueAt: "2027-03-26T08:00:00Z", canTime: true };
  // 9:00 in Berlin is 08:00 UTC before 28 March 2027 and 07:00 UTC after.
  assert.equal(postpone.valueOnDay("2027-03-30", item, BERLIN), "2027-03-30T07:00:00Z");
  assert.equal(postpone.valueOnDay("2027-03-30", { ...item, dueAt: "2027-03-26T09:00" }, BERLIN), "2027-03-30T09:00");
  assert.equal(postpone.valueOnDay("2027-03-30", { ...item, dueAt: null }, BERLIN), "2027-03-30");
  // "Verschieben nach …": "Heute" and "In einer Woche" as well.
  const now = { at: Date.parse("2027-03-24T10:00:00Z"), zone: BERLIN };
  const choices = postpone.postponeChoices(postpone.DEFAULT_POSTPONE_OPTIONS, item, now);
  assert.equal(choices.find((c) => c.key === "today")!.value, "2027-03-24T08:00:00Z");
  assert.equal(choices.find((c) => c.key === "inAWeek")!.value, "2027-03-31T07:00:00Z");
});

test("the other end of the range keeps its time too", () => {
  const cells = (before: string, due: string, end: string) => dueCells("start", before, due, { field: "end", value: end }, BERLIN);
  // The start before the change, the end after it: both keep their time.
  assert.deepEqual(cells("2027-03-22T08:00:00Z", "2027-03-27T08:00:00Z", "2027-03-23T09:00:00Z"), { start: "2027-03-27T08:00:00Z", end: "2027-03-28T08:00:00Z" });
  // Another time of day: the same length.
  assert.deepEqual(cells("2027-03-22T08:00:00Z", "2027-03-23T10:00:00Z", "2027-03-22T09:00:00Z"), { start: "2027-03-23T10:00:00Z", end: "2027-03-23T11:00:00Z" });
  // To a bare day: counted in days of the reader (23:30 UTC is the next day in Berlin).
  assert.deepEqual(cells("2027-01-04T23:30:00Z", "2027-01-06", "2027-01-05T10:00:00Z"), { start: "2027-01-06", end: "2027-01-06T10:00:00Z" });
});

test("a selection moved on the server keeps both times", async () => {
  const rowId = await add("Umzug", { start: "2027-03-22T08:00:00Z", end: "2027-03-23T09:00:00Z" });
  // My tasks shows the range by its end (#1295).
  const end = postpone.valueOnDay("2027-03-30", { due: "2027-03-23", dueAt: "2027-03-23T09:00:00Z", canTime: true }, BERLIN);
  await command(anna, { action: "tasks.batch", items: [{ kind: "record", pageId: db, rowId, due: end }], op: { kind: "due", zone: BERLIN } });
  const cells = await cellsOf(rowId);
  assert.deepEqual([cells.start, cells.end], ["2027-03-29T07:00:00Z", "2027-03-30T08:00:00Z"]);
});

test("My tasks: dragging, the day buttons and the bell use the time", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const list = read("modules/tasks/ui/my-tasks.tsx");
  assert.match(list, /m\.onMove\(due && onDay\(entry, due\)\)/);
  assert.doesNotMatch(list, /batchAll\(\{ kind: "due", due: (?!null)/);
  assert.match(list, /due: record\.dueAt \?\? record\.due,/);
  assert.match(read("modules/tasks/ui/my-tasks-board.tsx"), /valueOnDay\(due, item, zone\)/);
});

test("the bell counts from the entered time", () => {
  const at = (due: string, offset: number) => reminderLocalDate(due, offset)!.toISOString();
  assert.equal(at("2027-06-10T12:30:00Z", 0), "2027-06-10T12:30:00.000Z");
  assert.equal(at("2027-06-10T12:30:00Z", 10), "2027-06-10T12:20:00.000Z");
  assert.equal(at("2027-06-10T14:30:00+02:00", 60), "2027-06-10T11:30:00.000Z");
  // A day before, across the clock change: the same time of day.
  assert.equal(at("2027-03-28T10:00:00Z", 1440), "2027-03-27T11:00:00.000Z");
  assert.equal(at("2027-06-10T14:30", 10), "2027-06-10T12:20:00.000Z");
  assert.equal(at("2027-06-10", 0), "2027-06-10T07:00:00.000Z");
});

test("near midnight a record is due on the reader's day, in list and count alike", async () => {
  // 00:30 on 11 May in Berlin, still 10 May in UTC and in New York.
  const rowId = await add("Nachts", { start: "2027-05-10T22:30:00Z" });
  const due = async (today: string, zone?: string) => {
    const list = (await crossRecords(anna, wid, recordsFilter(BADGE_FILTERS, today, { zone }))).records.filter((r) => r.rowId === rowId).map((r) => r.due);
    const others = (await crossRecords(anna, wid, recordsFilter(BADGE_FILTERS, today, { zone }))).records.length;
    assert.equal((await taskBadges(anna, wid, today, zone)).due, others, "the count is the list's");
    return list[0] ?? null;
  };
  assert.equal(await due("2027-05-10", BERLIN), null);
  assert.equal(await due("2027-05-11", BERLIN), "2027-05-11");
  assert.equal(await due("2027-05-10", "America/New_York"), "2027-05-10");
  assert.equal(await due("2027-05-10"), "2027-05-10", "UTC without a zone, as before");
  assert.equal(await due("2027-05-10", "Nowhere/Land"), "2027-05-10");
  const phone = await myRecordTasks(anna, () => true, { zone: BERLIN });
  assert.equal(phone.find((t) => t.rowId === rowId)!.due, "2027-05-11");
  // A saved view keeps no zone of the device it was saved on.
  await saveRecordView(anna, { workspaceId: wid, name: "Heute", filter: { due: "today", zone: BERLIN } });
  assert.doesNotMatch((await one<{ config: string }>("SELECT config FROM record_views WHERE name='Heute'"))!.config, /zone/);
});

test("the sidebar's calendar: an event over midnight shows its end on the later day", () => {
  const entry = (start: string, end: string) => ({ start: Date.parse(start), end: Date.parse(end) });
  const night = entry("2027-05-10T20:00:00Z", "2027-05-11T04:00:00Z");
  assert.deepEqual(month.entryTime(night, "2027-05-10"), { at: "start", ms: night.start });
  assert.deepEqual(month.entryTime(night, "2027-05-11"), { at: "end", ms: night.end });
  const long = entry("2027-05-10T20:00:00Z", "2027-05-13T04:00:00Z");
  assert.equal(month.entryTime(long, "2027-05-12"), null);
  // Until midnight: over on that day.
  const late = entry("2027-05-09T20:00:00Z", "2027-05-10T22:00:00Z");
  assert.deepEqual(month.entryTime(late, "2027-05-10"), { at: "end", ms: late.end });
});
