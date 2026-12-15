// #977: a record unscheduled in Flowplan (its dates removed) must take its
// event out of the calendar – not leave it there as an all-day event.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import { CalDavMock } from "./caldav-server.test-utils";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calendar-unschedule-"));
process.env.APP_URL = "https://flowplan.test";
process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const sync = await import("../modules/calendar/calendar-sync");

sync.calendarSyncTesting({ sleep: async () => {} });

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner");
const wid = await createWorkspace(owner.id, "Unschedule"),
  boot = await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);
async function tasksDatabase(title: string) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "start", name: "Start", type: "date" },
      { id: "end", name: "End", type: "date" },
    ],
    views: [{ id: "cal", name: "Kalender", type: "calendar", dateField: "start", endDateField: "end", calendar: { mode: "month", timeZone: "Europe/Berlin" }, filters: [], sorts: [] }],
  });
  return pageId;
}
const version = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const fileOf = (eventId: string) => eventId.split("/").pop()!;
const unfold = (ics: string) => ics.replace(/\r?\n[ \t]/g, "");

const username = `limes${randomBytes(3).toString("hex")}`;
const password = randomBytes(18).toString("base64url");
const mock = new CalDavMock(username, password);
await mock.start();
after(async () => await mock.stop());
const connectionId = (await sync.connectCalDav(owner, { url: mock.origin, username, password })).id;

async function setup(title: string) {
  const pageId = await tasksDatabase(title);
  const cal = `cal${randomBytes(3).toString("hex")}`;
  mock.addCalendar(cal, { name: title });
  const day = soon(5);
  const rid = createdResult(await act({ action: "row.create", pageId, cells: { title: "Carnation", start: `${day}T08:00Z`, end: `${day}T09:00Z` } })).id;
  const mapping = createdResult(await act({ action: "calendarSync.map", connectionId, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: title })).id;
  const result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  const file = fileOf((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rid))!.event_id);
  const update = async (cells: { start: string; end: string }) => await act({ action: "row.update", pageId, rowId: rid, version: await version(rid), cells });
  const lastError = async () => (await sync.calendarSyncStatus(owner, pageId)).mappings[0].lastError;
  return { pageId, cal, day, rid, mapping, file, update, lastError, event: () => mock.event(cal, file) };
}

const cells = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const dates = async (rid: string) => {
  const c = await cells(rid);
  return [c.start || "", c.end || ""];
};
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
// A change made in the calendar app at `ms` (the title).
function changeThere(s: Awaited<ReturnType<typeof setup>>, ms: number) {
  mock.putEvent(s.cal, s.file, unfold(s.event()!.ics).replace(/SUMMARY:[^\r]*/, "SUMMARY:Carnation (dort)").replace(/LAST-MODIFIED:[^\r]*/, `LAST-MODIFIED:${stamp(ms)}`));
}
// A server that stores an all-day event as midnight to midnight in its own
// zone: what the event shows is not what Flowplan wrote, although nobody
// changed it.
const midnight = (ics: string) =>
  unfold(ics)
    .replace(/DTSTART;VALUE=DATE:(\d{8})/, "DTSTART;TZID=Europe/Berlin:$1T000000")
    .replace(/DTEND;VALUE=DATE:(\d{8})/, "DTEND;TZID=Europe/Berlin:$1T000000");
const base = { syncCollection: true, omitEtagOnPut: false, expiredBefore: 0 };

// The time removed first ("Uhrzeit entfernen" in the date picker, or only one
// of start and end with a time, #965) and synced – an all-day event – then
// the dates removed.
async function timeThenDates(title: string) {
  const s = await setup(title);
  await s.update({ start: s.day, end: s.day });
  let result = await sync.syncCalendarMapping(s.mapping);
  assert.deepEqual([result.pushed, result.conflicts], [1, 0]);
  await s.update({ start: "", end: "" });
  result = await sync.syncCalendarMapping(s.mapping);
  return { s, result };
}

test("well-behaved server: time removed, synced all-day, dates removed → the event goes", async () => {
  mock.options = { ...base };
  const { s, result } = await timeThenDates("plain");
  assert.deepEqual([result.removed, result.conflicts], [1, 0]);
  assert.equal(s.event(), undefined);
  assert.equal(await one("SELECT 1 FROM calendar_sync_items WHERE row_id=?", s.rid), undefined);
});

// Reproduced (failed before the fix): the DELETE is refused (If-Match never
// matches, #968) and the event no longer shows what was written, so the
// removal was refused in every run – the event stayed in the calendar as
// last written, all-day, and the status said "keeps refusing changes".
test("If-Match never matches, all-day stored its own way: the event of a record without dates still goes", async () => {
  mock.options = { ...base, refuseIfMatch: true, rewriteOnPut: midnight };
  const { s, result } = await timeThenDates("midnight");
  assert.deepEqual([result.removed, result.conflicts], [1, 0]);
  assert.equal(s.event(), undefined);
  assert.equal(await s.lastError(), null);
  assert.deepEqual(await dates(s.rid), ["", ""]);
});

test("the same with etags new on every GET: the WebDAV properties decide", async () => {
  let n = 0;
  mock.options = { ...base, refuseIfMatch: true, rewriteOnPut: midnight, getEtag: (etag) => `"${etag.replace(/^W\/|"/g, "")}-${++n}"` };
  const { s, result } = await timeThenDates("churn");
  assert.deepEqual([result.removed, result.conflicts], [1, 0]);
  assert.equal(s.event(), undefined);
});

// Reproduced (failed before the fix): changed in the calendar, then the dates
// removed here. The pull's conflict rule kept the record (the later change),
// but the removal compared the event with the version before the calendar's
// change and was refused in every run.
test("If-Match never matches, changed in the calendar before the dates were removed here: the record wins, the event goes", async () => {
  mock.options = { ...base, refuseIfMatch: true };
  const s = await setup("edit-then-clear");
  changeThere(s, Date.now() - 60_000);
  await s.update({ start: "", end: "" });
  let result = await sync.syncCalendarMapping(s.mapping);
  assert.deepEqual([result.removed, result.conflicts], [1, 1]);
  assert.equal(s.event(), undefined);
  assert.deepEqual(await dates(s.rid), ["", ""]);
  result = await sync.syncCalendarMapping(s.mapping);
  assert.deepEqual([result.removed, result.conflicts, result.created, result.pushed], [0, 0, 0, 0]);
  assert.equal(await s.lastError(), null);
});

test("well-behaved server, changed in the calendar before the dates were removed here: the event goes", async () => {
  mock.options = { ...base };
  const s = await setup("edit-then-clear-plain");
  changeThere(s, Date.now() - 60_000);
  await s.update({ start: "", end: "" });
  const result = await sync.syncCalendarMapping(s.mapping);
  assert.deepEqual([result.removed, result.conflicts], [1, 1]);
  assert.equal(s.event(), undefined);
});

// The conflict rule stays for real changes in the calendar.
test("changed in the calendar after the dates were removed here: the calendar wins, the event stays", async () => {
  mock.options = { ...base, refuseIfMatch: true };
  const s = await setup("clear-then-edit");
  await s.update({ start: "", end: "" });
  changeThere(s, Date.now() + 60_000);
  const result = await sync.syncCalendarMapping(s.mapping);
  assert.deepEqual([result.removed, result.conflicts, result.updated], [0, 1, 1]);
  assert.match(s.event()!.ics, /SUMMARY:Carnation \(dort\)/);
  assert.equal((await cells(s.rid)).title, "Carnation (dort)");
  assert.deepEqual(await dates(s.rid), [`${s.day}T08:00Z`, `${s.day}T09:00Z`]);
});

test("changed in the calendar between Flowplan's read and its removal: left for the next run, which applies the conflict rule", async () => {
  mock.options = { ...base, refuseIfMatch: true };
  const s = await setup("meanwhile");
  await s.update({ start: "", end: "" });
  mock.options.beforeWrite = (method) => {
    if (method !== "DELETE") return;
    mock.options.beforeWrite = undefined;
    changeThere(s, Date.now() + 60_000);
  };
  let result = await sync.syncCalendarMapping(s.mapping);
  assert.deepEqual([result.removed, result.conflicts], [0, 1]);
  assert.match(s.event()!.ics, /SUMMARY:Carnation \(dort\)/);
  // The next run reads the change, which is the later one.
  result = await sync.syncCalendarMapping(s.mapping);
  assert.deepEqual([result.removed, result.updated], [0, 1]);
  assert.ok(s.event());
  assert.deepEqual(await dates(s.rid), [`${s.day}T08:00Z`, `${s.day}T09:00Z`]);
});

// A removal that really does not reach the calendar is tried again in every
// run and shown in the sync status – never dropped.
test("a calendar that refuses the removal: tried again, shown in the status, gone once it goes through", async () => {
  mock.options = { ...base };
  const s = await setup("refused");
  await s.update({ start: "", end: "" });
  mock.options.refuseWrites = true;
  let result = await sync.syncCalendarMapping(s.mapping);
  assert.deepEqual([result.removed, result.conflicts], [0, 1]);
  assert.equal(await s.lastError(), null);
  result = await sync.syncCalendarMapping(s.mapping);
  assert.deepEqual([result.removed, result.conflicts], [0, 1]);
  assert.match((await s.lastError())!, /lehnt Änderungen an Terminen wiederholt ab/);
  assert.ok(await one("SELECT 1 FROM calendar_sync_items WHERE row_id=?", s.rid));
  mock.options.refuseWrites = false;
  result = await sync.syncCalendarMapping(s.mapping);
  assert.deepEqual([result.removed, result.conflicts], [1, 0]);
  assert.equal(s.event(), undefined);
  assert.equal(await s.lastError(), null);
});
