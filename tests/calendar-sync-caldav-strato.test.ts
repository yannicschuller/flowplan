// Calendar sync with a CalDAV server that rewrites what it stores (#881,
// Strato's web calendar): it adds ORGANIZER, ATTENDEE and its own DTSTAMP,
// folds lines its own way and – depending on the server – answers a GET with
// another spelling of the etag than its WebDAV properties. A date changed
// later in Flowplan (timeline, record panel) must still reach the calendar.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { Identity } from "../lib/types";
import { CalDavMock } from "./caldav-server-mock";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calendar-strato-"));
process.env.APP_URL = "https://flowplan.test";
process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
const { id, run, one } = await import("../lib/db");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const sync = await import("../lib/calendar-sync");

sync.calendarSyncTesting({ sleep: async () => {} });

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner");
const wid = await createWorkspace(owner.id, "Strato"),
  boot = await bootstrap(owner, wid);
const act = async (body: Record<string, unknown>): Promise<any> => await command(owner, body);
// The reporter's database: Start and Deadline as a range, a calendar view
// (synced) and a timeline over the same properties.
async function projectDatabase(title: string) {
  const pageId = (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id as string;
  await act({
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "start", name: "Start", type: "date" },
      { id: "deadline", name: "Deadline", type: "date" },
    ],
    views: [
      { id: "cal", name: "Kalender", type: "calendar", dateField: "start", endDateField: "deadline", calendar: { mode: "month", timeZone: "Europe/Berlin" }, filters: [], sorts: [] },
      { id: "plan", name: "Timeline", type: "timeline", dateField: "start", endDateField: "deadline", filters: [], sorts: [] },
    ],
  });
  return pageId;
}
const version = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;
const cells = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const compact = (date: string) => date.replace(/-/g, "");
const fileOf = (eventId: string) => eventId.split("/").pop()!;
const unfold = (ics: string) => ics.replace(/\r?\n[ \t]/g, "");

// What Strato makes of a PUT: the connecting account as organiser and
// attendee, its own DTSTAMP, an X- property, the properties reordered and
// the lines folded at 60 characters.
function strato(ics: string) {
  const lines = unfold(ics).split(/\r?\n/).filter(Boolean);
  const begin = lines.indexOf("BEGIN:VEVENT"),
    end = lines.indexOf("END:VEVENT");
  const own = lines.slice(begin + 1, end).filter((l) => !/^(DTSTAMP|ORGANIZER|ATTENDEE|X-STRATO-)/.test(l));
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const body = [
    ...own.filter((l) => /^(UID|DTSTART|DTEND|DURATION)/.test(l)),
    `DTSTAMP:${stamp}`,
    `ORGANIZER;CN=Anna Beispiel:mailto:anna@strato.test.invalid`,
    `ATTENDEE;CN=Anna Beispiel;PARTSTAT=ACCEPTED;ROLE=CHAIR:mailto:anna@strato.test.invalid`,
    "X-STRATO-CLASS:PUBLIC",
    ...own.filter((l) => !/^(UID|DTSTART|DTEND|DURATION)/.test(l)),
  ];
  const fold = (l: string) => (l.length <= 60 ? l : l.match(/.{1,59}/g)!.map((part, i) => (i ? ` ${part}` : part)).join("\r\n"));
  return [...lines.slice(0, begin), "BEGIN:VEVENT", ...body, "END:VEVENT", ...lines.slice(end + 1)].map(fold).join("\r\n") + "\r\n";
}

const username = `anna${randomBytes(3).toString("hex")}`;
const password = randomBytes(18).toString("base64url");
const mock = new CalDavMock(username, password);
await mock.start();
after(async () => await mock.stop());
const connectionId = (await sync.connectCalDav(owner, { url: mock.origin, username, password })).id;

// Created, synced, moved earlier on the timeline, synced; moved again in the
// record panel, synced: the calendar shows each new date.
async function moveTwice(title: string) {
  const pageId = await projectDatabase(title);
  const cal = `cal${randomBytes(3).toString("hex")}`;
  mock.addCalendar(cal, { name: title });
  const first = soon(14);
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Kunde", start: first, deadline: first } })).id as string;
  const mapping = (await act({ action: "calendarSync.map", connectionId, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: title })).id as string;
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  const item = (await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rid))!;
  const stored = () => unfold(mock.event(cal, fileOf(item.event_id))!.ics);
  assert.match(stored(), new RegExp(`DTSTART;VALUE=DATE:${compact(first)}\r\nDTEND;VALUE=DATE:${compact(soon(15))}`));
  assert.match(stored(), /ORGANIZER/);
  // A poll in between: nothing changed on either side.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed, result.conflicts], [0, 0, 0]);
  assert.deepEqual([(await cells(rid)).start, (await cells(rid)).deadline], [first, first]);

  // The timeline: the bar set to four days earlier.
  const earlier = soon(10);
  await act({
    action: "row.schedule",
    pageId,
    viewId: "plan",
    version: (await database(pageId)).version,
    rowId: rid,
    rowVersion: await version(rid),
    change: { operation: "set", start: earlier, end: earlier },
  });
  assert.deepEqual([(await cells(rid)).start, (await cells(rid)).deadline], [earlier, earlier]);
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [1, 0]);
  assert.match(stored(), new RegExp(`DTSTART;VALUE=DATE:${compact(earlier)}\r\nDTEND;VALUE=DATE:${compact(soon(11))}`));
  assert.match(stored(), /ORGANIZER/);
  assert.deepEqual([(await cells(rid)).start, (await cells(rid)).deadline], [earlier, earlier]);
  // The next poll reads Strato's version of our write: no change, no conflict.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed, result.conflicts], [0, 0, 0]);

  // The record panel: Start and Deadline set to a two-day range.
  await act({ action: "row.update", pageId, rowId: rid, version: await version(rid), cells: { start: soon(8), deadline: soon(9) } });
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [1, 0]);
  assert.match(stored(), new RegExp(`DTSTART;VALUE=DATE:${compact(soon(8))}\r\nDTEND;VALUE=DATE:${compact(soon(10))}`));
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed, result.conflicts], [0, 0, 0]);
  assert.deepEqual([(await cells(rid)).start, (await cells(rid)).deadline], [soon(8), soon(9)]);
  const status = await sync.calendarSyncStatus(owner, pageId);
  assert.equal(status.mappings[0].lastError, null);
  return rid;
}

test("Strato rewrites the event on PUT and answers with its etag", async () => {
  mock.options = { syncCollection: true, omitEtagOnPut: false, expiredBefore: 0, rewriteOnPut: strato };
  await moveTwice("Strato 1");
});

test("Strato rewrites the event on PUT and sends no etag (RFC 4791)", async () => {
  mock.options = { syncCollection: true, omitEtagOnPut: true, expiredBefore: 0, rewriteOnPut: strato };
  await moveTwice("Strato 2");
});

test("a GET answers with a weak etag, the WebDAV properties with the strong one", async () => {
  mock.options = { syncCollection: true, omitEtagOnPut: true, expiredBefore: 0, rewriteOnPut: strato, getEtag: (etag) => `W/${etag}` };
  await moveTwice("Strato 3");
});

test("a GET answers with an etag of its own (generated on export)", async () => {
  let n = 0;
  mock.options = { syncCollection: true, omitEtagOnPut: true, expiredBefore: 0, rewriteOnPut: strato, getEtag: (etag) => `"${etag.replace(/"/g, "")}-${++n}"` };
  await moveTwice("Strato 4");
});

test("without sync-collection (ctag and etags)", async () => {
  mock.options = { syncCollection: false, omitEtagOnPut: true, expiredBefore: 0, rewriteOnPut: strato, getEtag: (etag) => `W/${etag}` };
  await moveTwice("Strato 5");
});

test("a change made in the calendar is not overwritten, whatever etag a GET names", async () => {
  let n = 0;
  mock.options = { syncCollection: true, omitEtagOnPut: true, expiredBefore: 0, rewriteOnPut: strato, getEtag: (etag) => `"${etag.replace(/"/g, "")}-${++n}"` };
  const pageId = await projectDatabase("Strato both");
  const cal = `cal${randomBytes(3).toString("hex")}`;
  mock.addCalendar(cal, { name: "both" });
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Kunde", start: soon(14), deadline: soon(14) } })).id as string;
  const mapping = (await act({ action: "calendarSync.map", connectionId, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: "both" })).id as string;
  await sync.syncCalendarMapping(mapping);
  const file = fileOf((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rid))!.event_id);
  await act({ action: "row.update", pageId, rowId: rid, version: await version(rid), cells: { title: "Hier" } });
  // Renamed in the calendar between Flowplan's read of the changes and its write.
  mock.options.afterGet = (c, f) => {
    mock.options.afterGet = undefined;
    mock.putEvent(c, f, mock.event(c, f)!.ics.replace(/SUMMARY:[^\r]*/, "SUMMARY:Dort"));
  };
  const result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [0, 1]);
  assert.match(mock.event(cal, file)!.ics, /SUMMARY:Dort/);
});

test("a calendar that refuses every write: shown in the sync status, gone once writes go through", async () => {
  mock.options = { syncCollection: true, omitEtagOnPut: false, expiredBefore: 0, rewriteOnPut: strato };
  const pageId = await projectDatabase("Strato 412");
  const cal = `cal${randomBytes(3).toString("hex")}`;
  mock.addCalendar(cal, { name: "412" });
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Kunde", start: soon(14), deadline: soon(14) } })).id as string;
  const mapping = (await act({ action: "calendarSync.map", connectionId, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: "412" })).id as string;
  await sync.syncCalendarMapping(mapping);
  await act({ action: "row.update", pageId, rowId: rid, version: await version(rid), cells: { start: soon(10), deadline: soon(10) } });
  mock.options.refuseIfMatch = true;
  const lastError = async () => (await sync.calendarSyncStatus(owner, pageId)).mappings[0].lastError;
  // Once: may be a change in the calendar that the next run reads – counted only.
  let result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [0, 1]);
  assert.equal(await lastError(), null);
  // Twice in a row: the calendar keeps refusing it – shown.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [0, 1]);
  assert.match((await lastError())!, /lehnt Änderungen an Terminen wiederholt ab/);
  mock.options.refuseIfMatch = false;
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [1, 0]);
  assert.equal(await lastError(), null);
  assert.match(mock.event(cal, fileOf((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rid))!.event_id))!.ics, new RegExp(`DTSTART;VALUE=DATE:${compact(soon(10))}`));
});
