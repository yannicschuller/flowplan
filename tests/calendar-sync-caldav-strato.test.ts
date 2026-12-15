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
import type { Identity } from "../modules/shared/types";
import { CalDavMock } from "./caldav-server.test-utils";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calendar-strato-"));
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
const wid = await createWorkspace(owner.id, "Strato"),
  boot = await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);
// The reporter's database: Start and Deadline as a range, a calendar view
// (synced) and a timeline over the same properties.
async function projectDatabase(title: string) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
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
  const rid = createdResult(await act({ action: "row.create", pageId, cells: { title: "Kunde", start: first, deadline: first } })).id;
  const mapping = createdResult(await act({ action: "calendarSync.map", connectionId, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: title })).id;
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
  const rid = createdResult(await act({ action: "row.create", pageId, cells: { title: "Kunde", start: soon(14), deadline: soon(14) } })).id;
  const mapping = createdResult(await act({ action: "calendarSync.map", connectionId, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: "both" })).id;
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

// #968: "keeps refusing changes" although the sync worked – servers whose
// If-Match never matches. Writes go through when the event is as last
// synced; the error only for writes that really do not reach the calendar.
async function writesThrough(title: string, options: Partial<typeof mock.options>) {
  mock.options = { syncCollection: true, omitEtagOnPut: false, expiredBefore: 0, rewriteOnPut: strato, ...options };
  const pageId = await projectDatabase(title);
  const cal = `cal${randomBytes(3).toString("hex")}`;
  mock.addCalendar(cal, { name: title });
  const rid = createdResult(await act({ action: "row.create", pageId, cells: { title: "Kunde", start: soon(14), deadline: soon(14) } })).id;
  const gone = createdResult(await act({ action: "row.create", pageId, cells: { title: "Weg", start: soon(15), deadline: soon(15) } })).id;
  const mapping = createdResult(await act({ action: "calendarSync.map", connectionId, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: title })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 2);
  const fileOfRow = async (r: string) => fileOf((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", r))!.event_id);
  const file = await fileOfRow(rid),
    goneFile = await fileOfRow(gone);
  const lastError = async () => (await sync.calendarSyncStatus(owner, pageId)).mappings[0].lastError;
  // Three changes in a row, each its own run: every one reaches the calendar, no conflict, no error.
  for (const [i, day] of [10, 11, 12].entries()) {
    await act({ action: "row.update", pageId, rowId: rid, version: await version(rid), cells: { title: `Kunde ${i}`, start: soon(day), deadline: soon(day) } });
    result = await sync.syncCalendarMapping(mapping);
    assert.deepEqual([result.pushed, result.conflicts], [1, 0]);
    assert.match(unfold(mock.event(cal, file)!.ics), new RegExp(`DTSTART;VALUE=DATE:${compact(soon(day))}`));
    assert.match(unfold(mock.event(cal, file)!.ics), new RegExp(`SUMMARY:Kunde ${i}`));
    assert.equal(await lastError(), null);
  }
  // A deleted record's event goes too.
  await act({ action: "row.delete", pageId, rowId: gone });
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.removed, result.conflicts], [1, 0]);
  assert.equal(mock.event(cal, goneFile), undefined);
  // A poll afterwards: quiet.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed, result.conflicts], [0, 0, 0]);
  assert.equal(await lastError(), null);
  // A real change in the calendar is still not overwritten.
  await act({ action: "row.update", pageId, rowId: rid, version: await version(rid), cells: { title: "Hier" } });
  mock.options.afterGet = (c, f) => {
    mock.options.afterGet = undefined;
    mock.putEvent(c, f, mock.event(c, f)!.ics.replace(/SUMMARY:[^\r]*/, "SUMMARY:Dort"));
  };
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [0, 1]);
  assert.match(mock.event(cal, file)!.ics, /SUMMARY:Dort/);
}
test("weak etags only (W/\"…\"), compared as the server spells them: writes go through", async () => {
  await writesThrough("Strato weak", { weakEtags: true });
});
test("weak etags only and no etag on PUT: writes go through", async () => {
  await writesThrough("Strato weak no etag", { weakEtags: true, omitEtagOnPut: true, getEtag: (etag) => etag.replace(/^W\//, "") });
});
test("If-Match never matches (etags new on every read): writes go through without a false error", async () => {
  let n = 0;
  await writesThrough("Strato churn", { refuseIfMatch: true, getEtag: (etag) => `"${etag.replace(/^W\/|"/g, "")}-${++n}"` });
});

test("a calendar that refuses every write: shown in the sync status, gone once writes go through", async () => {
  mock.options = { syncCollection: true, omitEtagOnPut: false, expiredBefore: 0, rewriteOnPut: strato };
  const pageId = await projectDatabase("Strato 412");
  const cal = `cal${randomBytes(3).toString("hex")}`;
  mock.addCalendar(cal, { name: "412" });
  const rid = createdResult(await act({ action: "row.create", pageId, cells: { title: "Kunde", start: soon(14), deadline: soon(14) } })).id;
  const mapping = createdResult(await act({ action: "calendarSync.map", connectionId, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: "412" })).id;
  await sync.syncCalendarMapping(mapping);
  await act({ action: "row.update", pageId, rowId: rid, version: await version(rid), cells: { start: soon(10), deadline: soon(10) } });
  mock.options.refuseWrites = true;
  const lastError = async () => (await sync.calendarSyncStatus(owner, pageId)).mappings[0].lastError;
  // Once: may be a change in the calendar that the next run reads – counted only.
  let result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [0, 1]);
  assert.equal(await lastError(), null);
  // Twice in a row: the calendar keeps refusing it – shown.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [0, 1]);
  assert.match((await lastError())!, /lehnt Änderungen an Terminen wiederholt ab/);
  mock.options.refuseWrites = false;
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [1, 0]);
  assert.equal(await lastError(), null);
  assert.match(mock.event(cal, fileOf((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rid))!.event_id))!.ics, new RegExp(`DTSTART;VALUE=DATE:${compact(soon(10))}`));
});

// Events made in Strato's calendar, as it stores them (organiser, attendee, DTSTAMP).
const stratoEvent = (uid: string, lines: string[]) =>
  strato(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Strato//EN", "BEGIN:VEVENT", `UID:${uid}`, "SUMMARY:Aus Strato", ...lines, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n"));

test("events pulled from the calendar keep an end: one day, several days, no DTEND, DURATION, timed", async () => {
  mock.options = { syncCollection: true, omitEtagOnPut: true, expiredBefore: 0, rewriteOnPut: strato };
  const pageId = await projectDatabase("Strato pull");
  const cal = `cal${randomBytes(3).toString("hex")}`;
  mock.addCalendar(cal, { name: "pull" });
  const day = (n: number) => compact(soon(n));
  const events = {
    "one.ics": [`DTSTART;VALUE=DATE:${day(5)}`, `DTEND;VALUE=DATE:${day(6)}`],
    "three.ics": [`DTSTART;VALUE=DATE:${day(7)}`, `DTEND;VALUE=DATE:${day(10)}`],
    "bare.ics": [`DTSTART;VALUE=DATE:${day(11)}`],
    "p1d.ics": [`DTSTART;VALUE=DATE:${day(12)}`, "DURATION:P1D"],
    "p2d.ics": [`DTSTART;VALUE=DATE:${day(13)}`, "DURATION:P2D"],
    "timed.ics": [`DTSTART:${day(14)}T080000Z`, `DTEND:${day(14)}T093000Z`],
    "timed-bare.ics": [`DTSTART:${day(15)}T080000Z`],
    "timed-duration.ics": [`DTSTART:${day(16)}T080000Z`, "DURATION:PT45M"],
  };
  for (const [file, lines] of Object.entries(events)) mock.putEvent(cal, file, stratoEvent(file, lines));
  const mapping = createdResult(await act({ action: "calendarSync.map", connectionId, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: "pull" })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.created, Object.keys(events).length);
  const rowOf = async (file: string) => (await one<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE event_id=?", `${mock.home}${cal}/${file}`))!.row_id;
  const range = async (file: string) => {
    const c = await cells(await rowOf(file));
    return [c.start, c.deadline];
  };
  assert.deepEqual(await range("one.ics"), [soon(5), soon(5)]);
  assert.deepEqual(await range("three.ics"), [soon(7), soon(9)]);
  assert.deepEqual(await range("bare.ics"), [soon(11), soon(11)]);
  assert.deepEqual(await range("p1d.ics"), [soon(12), soon(12)]);
  assert.deepEqual(await range("p2d.ics"), [soon(13), soon(14)]);
  assert.deepEqual(await range("timed.ics"), [`${soon(14)}T08:00Z`, `${soon(14)}T09:30Z`]);
  // No end and no duration: an hour, as Google and Microsoft are read (a timed range cannot be empty).
  assert.deepEqual(await range("timed-bare.ics"), [`${soon(15)}T08:00Z`, `${soon(15)}T09:00Z`]);
  assert.deepEqual(await range("timed-duration.ics"), [`${soon(16)}T08:00Z`, `${soon(16)}T08:45Z`]);
  // Nothing goes back out: the round trip changes nothing.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed, result.conflicts], [0, 0, 0]);
  assert.deepEqual(await range("one.ics"), [soon(5), soon(5)]);

  // Moved in the calendar (one day, still one day): the end moves along.
  mock.putEvent(cal, "one.ics", stratoEvent("one.ics", [`DTSTART;VALUE=DATE:${day(3)}`, `DTEND;VALUE=DATE:${day(4)}`]));
  mock.putEvent(cal, "bare.ics", stratoEvent("bare.ics", [`DTSTART;VALUE=DATE:${day(2)}`]));
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.updated, 2);
  assert.deepEqual(await range("one.ics"), [soon(3), soon(3)]);
  assert.deepEqual(await range("bare.ics"), [soon(2), soon(2)]);
});

test("a one-day record (Start = Deadline) made in Flowplan and moved in the calendar keeps its Deadline", async () => {
  mock.options = { syncCollection: true, omitEtagOnPut: true, expiredBefore: 0, rewriteOnPut: strato };
  const pageId = await projectDatabase("Strato roundtrip");
  const cal = `cal${randomBytes(3).toString("hex")}`;
  mock.addCalendar(cal, { name: "roundtrip" });
  const both = createdResult(await act({ action: "row.create", pageId, cells: { title: "Beide", start: soon(14), deadline: soon(14) } })).id;
  // Without a Deadline: a one-day event as well; it stays without one.
  const startOnly = createdResult(await act({ action: "row.create", pageId, cells: { title: "Nur Start", start: soon(15) } })).id;
  const mapping = createdResult(await act({ action: "calendarSync.map", connectionId, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: "roundtrip" })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 2);
  const fileFor = async (rid: string) => fileOf((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rid))!.event_id);
  // Pushed as one day: DTEND the day after (exclusive).
  assert.match(unfold(mock.event(cal, await fileFor(both))!.ics), new RegExp(`DTSTART;VALUE=DATE:${compact(soon(14))}\r\nDTEND;VALUE=DATE:${compact(soon(15))}`));
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed], [0, 0]);
  assert.deepEqual([(await cells(both)).start, (await cells(both)).deadline], [soon(14), soon(14)]);

  // Moved a day earlier in the calendar, also renamed.
  for (const [rid, from, to] of [[both, 14, 13], [startOnly, 15, 12]] as const) {
    const file = await fileFor(rid);
    mock.putEvent(
      cal,
      file,
      mock.event(cal, file)!.ics.replace(new RegExp(`DTSTART;VALUE=DATE:${compact(soon(from))}`), `DTSTART;VALUE=DATE:${compact(soon(to))}`).replace(new RegExp(`DTEND;VALUE=DATE:${compact(soon(from + 1))}`), `DTEND;VALUE=DATE:${compact(soon(to + 1))}`),
    );
  }
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.updated, 2);
  assert.deepEqual([(await cells(both)).start, (await cells(both)).deadline], [soon(13), soon(13)]);
  assert.deepEqual([(await cells(startOnly)).start, (await cells(startOnly)).deadline ?? ""], [soon(12), ""]);
  // Quiet afterwards: nothing goes back and forth.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed, result.conflicts], [0, 0, 0]);
});
