// Calendar sync with CalDAV servers (#460, lib/calendar-sync.ts and
// lib/caldav-client.ts) against the local mock in tests/caldav-server-mock.ts:
// connecting with discovery, sync-collection and ctag/etag, If-Match /
// If-None-Match, conflicts, rejected credentials. Real requests through the
// SSRF-safe transport, to 127.0.0.1 only (FLOWPLAN_CALDAV_ALLOW_PRIVATE).
import { nowText } from "../lib/db-driver/dialect";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { Identity } from "../lib/types";
import { Temporal } from "@js-temporal/polyfill";
import { CalDavMock } from "./caldav-server-mock";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calendar-caldav-"));
process.env.APP_URL = "https://flowplan.test";
process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
const { id, run, one, all } = await import("../lib/db");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { openSecret } = await import("../lib/secret-box");
const sync = await import("../lib/calendar-sync");
const { syncEnd } = await import("../lib/calendar-sync-view");
const client = await import("../lib/caldav-client");

// No waiting between retries.
sync.calendarSyncTesting({ sleep: async () => {} });

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner");
const wid = await createWorkspace(owner.id, "CalDAV"),
  boot = await bootstrap(owner, wid);
const act = async (body: Record<string, unknown>, who = owner): Promise<any> => await command(who, body);
async function calendarDatabase(title: string) {
  const pageId = (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id as string;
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
const cells = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const compact = (date: string) => date.replace(/-/g, "");
const stamp = (ms = Date.now()) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const ics = (lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//EN", ...lines, "END:VCALENDAR", ""].join("\r\n");

// Throwaway credentials, made up for this run.
const username = `anna${randomBytes(3).toString("hex")}`;
const password = randomBytes(18).toString("base64url");
const mock = new CalDavMock(username, password);
await mock.start();
after(async () => await mock.stop());
// Everything the server logs (console.error mocked per test): the password must never be in it.
const logged: string[] = [];
const capture = (t: import("node:test").TestContext) => t.mock.method(console, "error", (...args: unknown[]) => void logged.push(args.map(String).join(" ")));

test("iCalendar: time zones, durations, all-day ends, series and attendees", () => {
  const berlin = client.parseIcsEvent(
    ics([
      "BEGIN:VTIMEZONE",
      "TZID:W. Europe Standard Time",
      "X-LIC-LOCATION:Europe/Berlin",
      "END:VTIMEZONE",
      "BEGIN:VEVENT",
      "UID:a",
      "DTSTART;TZID=W. Europe Standard Time:20261006T100000",
      "DURATION:PT1H30M",
      "SUMMARY:Planung\\, Runde 2",
      "DESCRIPTION:Erste Zeile\\nZweite",
      "ATTENDEE;CN=Bo;CUTYPE=INDIVIDUAL:mailto:Bo@Example.org",
      "ATTENDEE;CUTYPE=ROOM:mailto:room@example.org",
      "BEGIN:VALARM",
      "DESCRIPTION:Alarm",
      "END:VALARM",
      "END:VEVENT",
    ]),
    "UTC",
  )!;
  assert.deepEqual([berlin.start, berlin.end, berlin.allDay, berlin.title, berlin.description], ["2026-10-06T08:00Z", "2026-10-06T09:30Z", false, "Planung, Runde 2", "Erste Zeile\nZweite"]);
  assert.deepEqual(berlin.attendees, [{ email: "bo@example.org", name: "Bo" }]);
  // A floating time is in the view's zone; a quoted TZID with a path.
  assert.equal(client.parseIcsEvent(ics(["BEGIN:VEVENT", "DTSTART:20260106T100000", "END:VEVENT"]), "Europe/Berlin")!.start, "2026-01-06T09:00Z");
  assert.equal(
    client.parseIcsEvent(ics(["BEGIN:VEVENT", 'DTSTART;TZID="/mozilla.org/20050126_1/America/New_York":20260106T100000', "END:VEVENT"]), "UTC")!.start,
    "2026-01-06T15:00Z",
  );
  const allDay = client.parseIcsEvent(ics(["BEGIN:VEVENT", "DTSTART;VALUE=DATE:20261010", "DTEND;VALUE=DATE:20261013", "END:VEVENT"]), "UTC")!;
  assert.deepEqual([allDay.allDay, allDay.start, allDay.end], [true, "2026-10-10", "2026-10-12"]);
  assert.equal(client.parseIcsEvent(ics(["BEGIN:VEVENT", "DTSTART;VALUE=DATE:20261010", "END:VEVENT"]), "UTC")!.end, "2026-10-10");
  assert.equal(client.parseIcsEvent(ics(["BEGIN:VEVENT", "DTSTART:20261010T080000Z", "RRULE:FREQ=WEEKLY", "END:VEVENT"]), "UTC")!.recurring, true);
  assert.equal(client.parseIcsEvent(ics(["BEGIN:VTODO", "DTSTART:20261010T080000Z", "END:VTODO"]), "UTC"), null);
  assert.equal(client.parseIcsEvent(ics(["BEGIN:VEVENT", "DTSTART:20261010T080000Z", "STATUS:CANCELLED", "END:VEVENT"]), "UTC")!.cancelled, true);

  // A change keeps what Flowplan does not know: alarm, location, repeat rule, occurrences.
  const original = ics([
    "BEGIN:VEVENT",
    "UID:s",
    "DTSTART;TZID=Europe/Berlin:20261006T100000",
    "DTEND;TZID=Europe/Berlin:20261006T110000",
    "RRULE:FREQ=WEEKLY",
    "SUMMARY:Alt",
    "LOCATION:Raum 4",
    "SEQUENCE:3",
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "DESCRIPTION:Erinnerung",
    "END:VALARM",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:s",
    "RECURRENCE-ID;TZID=Europe/Berlin:20261013T100000",
    "DTSTART;TZID=Europe/Berlin:20261013T120000",
    "SUMMARY:Verschoben",
    "END:VEVENT",
  ]);
  const patched = client.patchIcsEvent(original, { title: "Neu; mit Komma, ja", description: "Text", allDay: false, start: "2026-10-06T09:00Z", end: "2026-10-06T10:00Z" });
  assert.match(patched, /SUMMARY:Neu\\; mit Komma\\, ja\r\n/);
  assert.match(patched, /DTSTART:20261006T090000Z\r\n/);
  assert.match(patched, /LOCATION:Raum 4/);
  assert.match(patched, /RRULE:FREQ=WEEKLY/);
  assert.match(patched, /SEQUENCE:4/);
  assert.match(patched, /BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Erinnerung\r\nEND:VALARM/);
  assert.match(patched, /RECURRENCE-ID;TZID=Europe\/Berlin:20261013T100000\r\nDTSTART;TZID=Europe\/Berlin:20261013T120000\r\nSUMMARY:Verschoben/);
  assert.equal(patched.match(/^SUMMARY:/gm)!.length, 2);
  const fresh = client.newIcsEvent({ title: "Ganztag", description: "x", allDay: true, start: "2026-10-10", end: "2026-10-12" }, { uid: "u1", link: "https://flowplan.test/#page=p", rowId: "r1" });
  assert.match(fresh, /DTSTART;VALUE=DATE:20261010\r\nDTEND;VALUE=DATE:20261013/);
  assert.ok(fresh.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
});

test("WebDAV answers: any prefix or default namespace, 404 responses, hrefs in one spelling", () => {
  const body = `<?xml version="1.0"?><multistatus xmlns="DAV:"><response><href>/cal/a%40b.ics</href><propstat><prop><getetag>"1"</getetag></prop><status>HTTP/1.1 200 OK</status></propstat><propstat><prop><x:calendar-data xmlns:x="urn:ietf:params:xml:ns:caldav"/></prop><status>HTTP/1.1 404 Not Found</status></propstat></response><response><href>/cal/gone.ics</href><status>HTTP/1.1 404 Not Found</status></response><sync-token>t-2</sync-token></multistatus>`;
  const parsed = client.parseMultistatus(body);
  assert.equal(parsed.syncToken, "t-2");
  assert.deepEqual(parsed.entries.map((e) => [e.href, e.status, [...e.props.keys()]]), [["/cal/a%40b.ics", 200, ["getetag"]], ["/cal/gone.ics", 404, []]]);
  assert.equal(client.canonicalUrl("/cal/a@b.ics", "https://dav.example.org/cal/"), client.canonicalUrl("https://dav.example.org/cal/a%40b.ics", "https://dav.example.org/"));
  assert.equal(client.canonicalUrl("https://elsewhere.example/cal/x.ics", "https://dav.example.org/cal/"), null);
  // CDATA and entities.
  const cdata = client.parseMultistatus(`<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/x.ics</d:href><d:propstat><d:prop><c:calendar-data><![CDATA[BEGIN:VCALENDAR & more]]></c:calendar-data></d:prop></d:propstat></d:response></d:multistatus>`);
  assert.equal(cdata.entries[0].props.get("calendar-data")!.text, "BEGIN:VCALENDAR & more");
});

test("connecting: discovery from the server address, only writable event calendars, the password sealed", async (t) => {
  capture(t);
  // Wrong password: nothing stored.
  await assert.rejects(sync.connectCalDav(owner, { url: mock.origin, username, password: "falsch" }), /abgelehnt/);
  assert.equal(await one("SELECT 1 FROM calendar_connections WHERE provider='caldav'"), undefined);
  // Not over the API or for demo accounts.
  await assert.rejects(sync.connectCalDav({ ...owner, apiScope: "write" } as Identity, { url: mock.origin, username, password }), /nur im Browser/);

  const connected = await sync.connectCalDav(owner, { url: mock.origin, username, password });
  assert.equal(connected.account, `${username}@${new URL(mock.origin).host}`);
  // Tasks only, read-only calendars and the inbox are left out.
  assert.deepEqual(connected.calendars.map((c) => [c.id, c.name]), [[mock.calendarUrl("work"), "Arbeit"]]);
  assert.ok(mock.requests.some((r) => r.path === "/.well-known/caldav"));
  const stored = (await one<{ id: string; refresh_token: string; access_token: string | null }>("SELECT id,refresh_token,access_token FROM calendar_connections WHERE provider='caldav'"))!;
  assert.ok(!stored.refresh_token.includes(password));
  assert.equal(stored.access_token, null);
  const secret = JSON.parse(openSecret(stored.refresh_token, `calendar-sync-caldav:${stored.id}`));
  assert.deepEqual([secret.home, secret.username, secret.password], [`${mock.origin}${mock.home}`, username, password]);
  // Again with the same account: the same connection.
  assert.equal((await sync.connectCalDav(owner, { url: `${mock.origin}/dav/`, username, password })).id, stored.id);
  assert.equal((await all("SELECT id FROM calendar_connections WHERE provider='caldav'")).length, 1);
  const listed = await sync.listExternalCalendars(owner, stored.id);
  assert.deepEqual(listed, [{ id: mock.calendarUrl("work"), name: "Arbeit", primary: true, color: "#3366CC" }]);
  const status = await sync.calendarSyncStatus(owner);
  assert.deepEqual(status.providers.find((p) => p.id === "caldav"), { id: "caldav", configured: true });

  // Credentials in the address, other schemes, and http without the instance's permission.
  await assert.rejects(sync.connectCalDav(owner, { url: `http://u:p@127.0.0.1:1/`, username, password }), /Zugangsdaten/);
  await assert.rejects(sync.connectCalDav(owner, { url: "ftp://dav.example.org/", username, password }), /https/);
  delete process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE;
  try {
    await assert.rejects(sync.connectCalDav(owner, { url: mock.origin, username, password }), /https/);
    // https to an internal address: refused before anything is sent.
    const before = mock.requests.length;
    await assert.rejects(sync.connectCalDav(owner, { url: "https://127.0.0.1:9/", username, password }), /Interne Adressen/);
    assert.equal(mock.requests.length, before);
  } finally {
    process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
  }
  assert.ok(!logged.some((line) => line.includes(password)));
});

const connection = async () => (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE provider='caldav' AND user_id=?", owner.id))!.id;
const fileOf = (eventId: string) => eventId.split("/").pop()!;

test("sync-collection: records go out, events come in, changes and deletions both ways with etags", async () => {
  const pageId = await calendarDatabase("Termine CalDAV");
  const cid = await connection();
  const day = soon(3);
  const planning = (await act({ action: "row.create", pageId, cells: { title: "Planung", start: `${day}T08:00Z`, end: `${day}T09:30Z` } })).id;
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: mock.calendarUrl("work"), calendarName: "Arbeit" })).id;
  // Already in the calendar: all-day, and one in a time zone.
  mock.putEvent("work", "holiday.ics", ics(["BEGIN:VEVENT", "UID:holiday", `DTSTAMP:${stamp()}`, `DTSTART;VALUE=DATE:${compact(soon(10))}`, `DTEND;VALUE=DATE:${compact(soon(13))}`, "SUMMARY:Urlaub", "DESCRIPTION:Strand\\n\\nSonne", "END:VEVENT"]));
  mock.putEvent("work", "call.ics", ics(["BEGIN:VEVENT", "UID:call", `DTSTAMP:${stamp()}`, `DTSTART;TZID=Europe/Berlin:${compact(soon(5))}T140000`, `DTEND;TZID=Europe/Berlin:${compact(soon(5))}T150000`, "SUMMARY:Call", "END:VEVENT"]));
  mock.putEvent("work", "series.ics", ics(["BEGIN:VEVENT", "UID:series", `DTSTART:${compact(soon(2))}T080000Z`, "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:Daily", "END:VEVENT"]));

  let result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.pushed], [5, 1]);
  const holiday = (await one<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE event_id=?", `${mock.home}work/holiday.ics`))!.row_id;
  assert.deepEqual([(await cells(holiday)).title, (await cells(holiday)).start, (await cells(holiday)).end], ["Urlaub", soon(10), soon(12)]);
  assert.match((await one<{ content: string }>("SELECT content FROM rows WHERE id=?", holiday))!.content, /<p>Strand<\/p><p><\/p><p>Sonne<\/p>/);
  const call = (await one<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE event_id=?", `${mock.home}work/call.ics`))!.row_id;
  const berlin = Temporal.PlainDateTime.from(`${soon(5)}T14:00`).toZonedDateTime("Europe/Berlin").toInstant().toString().slice(0, 16);
  assert.equal((await cells(call)).start, `${berlin}Z`);
  // A series: one record per occurrence (tests/calendar-sync-caldav-series.test.ts).
  assert.equal((await all("SELECT row_id FROM calendar_sync_items WHERE event_id LIKE '%series.ics#%'")).length, 3);
  // The record went out as a new resource (If-None-Match: *) with its link.
  const item = (await one<{ event_id: string; etag: string }>("SELECT event_id,etag FROM calendar_sync_items WHERE row_id=?", planning))!;
  const put = mock.requests.find((r) => r.method === "PUT" && r.path === item.event_id)!;
  assert.equal(put.ifNoneMatch, "*");
  const pushed = mock.event("work", fileOf(item.event_id))!;
  assert.equal(item.etag, pushed.etag);
  assert.match(pushed.ics, /SUMMARY:Planung/);
  assert.match(pushed.ics, new RegExp(`DTSTART:${compact(day)}T080000Z`));
  assert.match(pushed.ics.replace(/\r\n /g, ""), new RegExp(`DESCRIPTION:— Flowplan: https://flowplan.test/#page=${pageId}&row=${planning}`));
  assert.match(pushed.ics, new RegExp(`X-FLOWPLAN-ROW:${planning}`));
  // The sync token is kept; a second run only asks for changes and is quiet.
  assert.match((await one<{ sync_token: string }>("SELECT sync_token FROM calendar_sync_mappings WHERE id=?", mapping))!.sync_token, /"token":"s:/);
  mock.requests.length = 0;
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.updated, result.pushed, result.conflicts], [0, 0, 0, 0]);
  assert.ok(mock.requests.every((r) => r.method === "REPORT"));

  // Moved in the calendar app (with an alarm): the record follows.
  mock.putEvent(
    "work",
    fileOf(item.event_id),
    pushed.ics.replace("SUMMARY:Planung", "SUMMARY:Planung neu\r\nLOCATION:Raum 4\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Bald\r\nEND:VALARM").replace(`DTSTART:${compact(day)}T080000Z`, `DTSTART:${compact(day)}T120000Z`).replace(/DTEND:\d+T\d+Z/, `DTEND:${compact(day)}T130000Z`),
  );
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.updated, 1);
  assert.deepEqual([(await cells(planning)).title, (await cells(planning)).start, (await cells(planning)).end], ["Planung neu", `${day}T12:00Z`, `${day}T13:00Z`]);

  // Changed here: written with If-Match; alarm and location stay.
  await act({ action: "row.update", pageId, rowId: planning, version: await version(planning), cells: { start: day, end: soon(4) } });
  const seen = mock.event("work", fileOf(item.event_id))!.etag;
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  assert.equal(mock.requests.filter((r) => r.method === "PUT").at(-1)!.ifMatch, seen);
  const allDay = mock.event("work", fileOf(item.event_id))!.ics;
  assert.match(allDay, new RegExp(`DTSTART;VALUE=DATE:${compact(day)}\r\nDTEND;VALUE=DATE:${compact(soon(5))}`));
  assert.match(allDay, /LOCATION:Raum 4/);
  assert.match(allDay, /BEGIN:VALARM/);
  assert.equal((await one<{ etag: string }>("SELECT etag FROM calendar_sync_items WHERE row_id=?", planning))!.etag, mock.event("work", fileOf(item.event_id))!.etag);

  // Both sides changed: the later change wins.
  await act({ action: "row.update", pageId, rowId: planning, version: await version(planning), cells: { title: "Hier geändert" } });
  await run("UPDATE rows SET updated_at=? WHERE id=?", nowText(Date.now() - 3_600_000), planning);
  mock.putEvent("work", fileOf(item.event_id), allDay.replace(/SUMMARY:[^\r]*/, "SUMMARY:Dort geändert").replace(/LAST-MODIFIED:[^\r]*/, `LAST-MODIFIED:${stamp()}`));
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.conflicts, 1);
  assert.equal((await cells(planning)).title, "Dort geändert");

  // Changed in the calendar between Flowplan's read and its write: 412, left for the next run.
  await act({ action: "row.update", pageId, rowId: planning, version: await version(planning), cells: { title: "Lokal" } });
  mock.options.afterGet = (cal, file) => {
    mock.options.afterGet = undefined;
    const current = mock.event(cal, file)!;
    mock.putEvent(cal, file, current.ics.replace(/SUMMARY:[^\r]*/, "SUMMARY:Gleichzeitig").replace(/LAST-MODIFIED:[^\r]*/, `LAST-MODIFIED:${stamp(Date.now() + 60_000)}`));
  };
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.conflicts], [0, 1]);
  // The refused PUT is followed by a read (#968) and its etag (#977): the
  // event's content and version changed, so nothing more is written.
  const lastPut = mock.requests.map((r) => r.method).lastIndexOf("PUT");
  assert.ok(lastPut >= 0);
  assert.deepEqual(mock.requests.slice(lastPut + 1).map((r) => r.method), ["GET", "REPORT"]);
  assert.match(mock.event("work", fileOf(item.event_id))!.ics, /SUMMARY:Gleichzeitig/);
  // The next run reads the calendar's change, which is the later one.
  result = await sync.syncCalendarMapping(mapping);
  assert.equal((await cells(planning)).title, "Gleichzeitig");

  // Cancelled in the calendar: the record goes to the trash.
  const holidayEvent = mock.event("work", "holiday.ics")!;
  mock.putEvent("work", "holiday.ics", holidayEvent.ics.replace("SUMMARY:Urlaub", "SUMMARY:Urlaub\r\nSTATUS:CANCELLED"));
  // Deleted in the calendar: also.
  mock.deleteEvent("work", "call.ics");
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.deleted, 2);
  assert.ok(await one("SELECT 1 FROM row_trash WHERE id=?", holiday));
  assert.ok(await one("SELECT 1 FROM row_trash WHERE id=?", call));

  // Deleted here: the event goes, with If-Match.
  const last = mock.event("work", fileOf(item.event_id))!.etag;
  await act({ action: "row.delete", pageId, rowId: planning });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.removed, 1);
  assert.equal(mock.event("work", fileOf(item.event_id)), undefined);
  const removal = mock.requests.filter((r) => r.method === "DELETE").at(-1)!;
  assert.equal(removal.ifMatch, last);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM calendar_sync_items WHERE mapping_id=? AND event_id NOT LIKE '%series.ics#%'", mapping))!.n, 0);
  mock.deleteEvent("work", "series.ics");
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("without sync-collection: ctag first, then etags; an expired token lists everything again", async () => {
  mock.options.syncCollection = false;
  mock.options.omitEtagOnPut = true;
  for (const file of [...mock.calendars.get("work")!.events.keys()]) mock.deleteEvent("work", file);
  const pageId = await calendarDatabase("Termine ctag");
  const cid = await connection();
  const row = (await act({ action: "row.create", pageId, cells: { title: "Review", start: soon(6) } })).id;
  mock.putEvent("work", "team.ics", ics(["BEGIN:VEVENT", "UID:team", `DTSTART:${compact(soon(8))}T090000Z`, `DTEND:${compact(soon(8))}T100000Z`, "SUMMARY:Team", "END:VEVENT"]));
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: mock.calendarUrl("work") })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.pushed], [1, 1]);
  assert.match((await one<{ sync_token: string }>("SELECT sync_token FROM calendar_sync_mappings WHERE id=?", mapping))!.sync_token, /"token":"c:ctag-/);
  // No ETag on the PUT: read with PROPFIND.
  const item = (await one<{ event_id: string; etag: string }>("SELECT event_id,etag FROM calendar_sync_items WHERE row_id=?", row))!;
  assert.equal(item.etag, mock.event("work", fileOf(item.event_id))!.etag);

  // The own write changed the ctag: listed once, our etag known – nothing fetched.
  mock.requests.length = 0;
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual(mock.requests.map((r) => r.method), ["PROPFIND", "REPORT"]);
  assert.deepEqual([result.created, result.updated, result.pushed], [0, 0, 0]);
  // Nothing changed: one PROPFIND for the ctag, no REPORT.
  mock.requests.length = 0;
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual(mock.requests.map((r) => r.method), ["PROPFIND"]);

  // Changed and deleted there: found by etag and by multiget.
  const team = (await one<{ row_id: string }>("SELECT row_id FROM calendar_sync_items WHERE event_id LIKE '%team.ics'"))!.row_id;
  mock.putEvent("work", "team.ics", mock.event("work", "team.ics")!.ics.replace("SUMMARY:Team", "SUMMARY:Team-Runde"));
  mock.deleteEvent("work", fileOf(item.event_id));
  result = await sync.syncCalendarMapping(mapping);
  assert.equal((await cells(team)).title, "Team-Runde");
  assert.equal(result.deleted, 1);
  assert.ok(await one("SELECT 1 FROM row_trash WHERE id=?", row));
  await act({ action: "calendarSync.unmap", id: mapping });

  // sync-collection with a token the server no longer knows: a full listing.
  mock.options.syncCollection = true;
  mock.options.omitEtagOnPut = false;
  const again = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: mock.calendarUrl("work") })).id;
  await sync.syncCalendarMapping(again);
  mock.options.expiredBefore = 1_000_000;
  mock.putEvent("work", "late.ics", ics(["BEGIN:VEVENT", "UID:late", `DTSTART;VALUE=DATE:${compact(soon(9))}`, "SUMMARY:Spät", "END:VEVENT"]));
  result = await sync.syncCalendarMapping(again);
  assert.equal(result.created, 1);
  assert.ok(mock.requests.some((r) => r.method === "REPORT"));
  mock.options.expiredBefore = 0;
  await act({ action: "calendarSync.unmap", id: again });
});

test("a refused password ends the run with an error on the connection; the password is never logged", async (t) => {
  capture(t);
  const pageId = await calendarDatabase("Termine 401");
  const cid = await connection();
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: mock.calendarUrl("work") })).id;
  // A calendar on another server is refused for the mapping.
  await assert.rejects(act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "https://elsewhere.example/cal/" }), /Unbekannter Kalender/);
  // The app password was revoked at the provider.
  mock.password = "anders";
  try {
    await assert.rejects(sync.syncCalendarMapping(mapping), /abgelehnt/);
    const status = await sync.calendarSyncStatus(owner, pageId);
    assert.match(status.mappings[0].lastError!, /abgelehnt/);
    assert.match(status.connections.find((c) => c.id === cid)!.lastError!, /abgelehnt/);
  } finally {
    mock.password = password;
  }
  // Connected again: the error is gone after the next run.
  await sync.connectCalDav(owner, { url: mock.origin, username, password });
  await sync.syncCalendarMapping(mapping);
  const status = await sync.calendarSyncStatus(owner, pageId);
  assert.equal(status.connections.find((c) => c.id === cid)!.lastError, null);
  assert.equal(status.mappings[0].lastError, null);
  assert.ok(!logged.some((line) => line.includes(password) || line.includes(Buffer.from(`${username}:${password}`).toString("base64"))));
});

// #964: the dialog showed the setup form and "already connected to another
// view" with no way to sync or stop – the sync belonged to another view
// (deleted, duplicated, or of a copied or trashed database).
test("a calendar synced elsewhere: status names the view, the sync moves here, a trashed database's sync stays visible", async () => {
  const cid = await connection();
  const cal = mock.calendarUrl("work");
  // Free the calendar from earlier tests.
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const pageId = await calendarDatabase("Termine 964");
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Treffen", start: `${soon(4)}T08:00Z`, end: `${soon(4)}T09:00Z` } })).id;
  const mapped = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: cal, calendarName: "Arbeit" })).id;
  await sync.syncCalendarMapping(mapped);
  const linked = await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE mapping_id=? AND row_id=?", mapped, rid);
  assert.ok(linked);
  // A second view (e.g. a duplicate of the first, with a new id).
  const d = await database(pageId);
  await act({ action: "database.update", pageId, version: d.version, fields: d.fields, views: [...d.views, { ...d.views[0], id: "copy", name: "Kalender (Kopie)" }] });
  let status = await sync.calendarSyncStatus(owner, pageId);
  assert.deepEqual(
    status.mappings.map((m) => [m.viewId, m.viewName, m.viewMissing, m.pageDeleted]),
    [["cal", "Kalender", false, false]],
  );
  // Connecting the same calendar to the other view: refused without "move" …
  await assert.rejects(act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "copy", calendarId: cal }), /schon mit einer anderen Ansicht/);
  // … moved with it, keeping the links (same records).
  const moved = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "copy", calendarId: cal, calendarName: "Arbeit", move: true })).id;
  assert.equal(moved, mapped);
  assert.equal((await one<{ view_id: string }>("SELECT view_id FROM calendar_sync_mappings WHERE id=?", mapped))!.view_id, "copy");
  assert.ok(await one("SELECT 1 FROM calendar_sync_items WHERE mapping_id=? AND row_id=?", mapped, rid));
  // The view is deleted: the sync is still listed, as paused, and can move back.
  const d2 = await database(pageId);
  await act({ action: "database.update", pageId, version: d2.version, fields: d2.fields, views: d2.views.filter((v: { id: string }) => v.id !== "copy") });
  status = await sync.calendarSyncStatus(owner, pageId);
  assert.deepEqual(status.mappings.map((m) => [m.id, m.viewId, m.viewName, m.viewMissing]), [[mapped, "copy", "", true]]);
  await assert.rejects(sync.syncCalendarMapping(mapped), /Ansicht nicht gefunden/);
  assert.equal((await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: cal, move: true })).id, mapped);
  status = await sync.calendarSyncStatus(owner, pageId);
  assert.deepEqual(status.mappings.map((m) => [m.viewId, m.viewMissing, m.lastError, m.failures]), [["cal", false, null, 0]]);
  await sync.syncCalendarMapping(mapped);

  // Another database (a copy, the same view id): the sync starts anew there.
  const other = await calendarDatabase("Termine 964 Kopie");
  await assert.rejects(act({ action: "calendarSync.map", connectionId: cid, pageId: other, viewId: "cal", calendarId: cal }), /schon mit einer anderen Ansicht/);
  const fresh = (await act({ action: "calendarSync.map", connectionId: cid, pageId: other, viewId: "cal", calendarId: cal, move: true })).id;
  assert.notEqual(fresh, mapped);
  assert.equal(await one("SELECT 1 FROM calendar_sync_mappings WHERE id=?", mapped), undefined);
  assert.equal(await one("SELECT 1 FROM calendar_sync_items WHERE mapping_id=?", mapped), undefined);

  // That database goes to the trash: its sync is still in the status (paused), so it can be ended.
  await act({ action: "page.delete", pageId: other });
  status = await sync.calendarSyncStatus(owner);
  const trashed = status.mappings.find((m) => m.id === fresh)!;
  assert.deepEqual([trashed.pageDeleted, trashed.pageTitle], [true, "Termine 964 Kopie"]);
  await act({ action: "calendarSync.unmap", id: fresh });
  assert.equal((await sync.calendarSyncStatus(owner)).mappings.some((m) => m.id === fresh), false);
});

// #965: a start with a time and an end without (or the other way round) left
// the record out of the calendar without a word.
test("dates for the calendar: mixed times all-day, an end before the start left out, the rest named", () => {
  const fields = [
    { id: "title", name: "Title", type: "text" },
    { id: "start", name: "Start", type: "date" },
    { id: "end", name: "End", type: "date" },
  ] as any;
  const view = { id: "cal", name: "Kalender", type: "calendar", dateField: "start", endDateField: "end", filters: [], sorts: [] } as any;
  const range = (start?: string, end?: string) => sync.syncRange({ cells: { start, end } }, fields, view, "Europe/Berlin");
  // Start 8 Dec 09:00 (UTC+1), end 8 Dec: all-day on the 8th.
  assert.deepEqual(range("2026-12-08T08:00Z", "2026-12-08"), { timed: false, start: "2026-12-08", end: "2026-12-08" });
  // Start 9 Dec, end 9 Dec 09:00: all-day on the 9th; over several days the span.
  assert.deepEqual(range("2026-12-09", "2026-12-09T08:00Z"), { timed: false, start: "2026-12-09", end: "2026-12-09" });
  assert.deepEqual(range("2026-12-09T08:00Z", "2026-12-11"), { timed: false, start: "2026-12-09", end: "2026-12-11" });
  // The day in the view's time zone: 23:30 UTC on the 8th is the 9th in Berlin.
  assert.deepEqual(range("2026-12-08T23:30Z", "2026-12-10"), { timed: false, start: "2026-12-09", end: "2026-12-10" });
  // An end before the start: the start only (all-day its day, timed an hour).
  assert.deepEqual(range("2026-12-10T08:00Z", "2026-12-09"), { timed: false, start: "2026-12-10", end: "2026-12-10" });
  assert.deepEqual(range("2026-12-10", "2026-12-08"), { timed: false, start: "2026-12-10", end: "2026-12-10" });
  assert.deepEqual(range("2026-12-10T08:00Z", "2026-12-10T07:00Z"), { timed: true, start: "2026-12-10T08:00Z", end: "2026-12-10T09:00Z" });
  assert.deepEqual(range("2026-12-10T08:00Z", "2026-12-10T08:00Z"), { timed: true, start: "2026-12-10T08:00Z", end: "2026-12-10T09:00Z" });
  // Unchanged: both with times, both without, start only.
  assert.deepEqual(range("2026-12-10T08:00Z", "2026-12-10T09:30Z"), { timed: true, start: "2026-12-10T08:00Z", end: "2026-12-10T09:30Z" });
  assert.deepEqual(range("2026-12-10", "2026-12-12"), { timed: false, start: "2026-12-10", end: "2026-12-12" });
  assert.deepEqual(range("2026-12-10"), { timed: false, start: "2026-12-10", end: "2026-12-10" });
  // Not an event: no date at all. Left out with a reason: an end only, a broken date.
  assert.equal(range(), null);
  assert.deepEqual(range(undefined, "2026-12-10"), { unsynced: "no-start" });
  assert.deepEqual(range("morgen", "2026-12-10"), { unsynced: "invalid-date" });
});

test("mixed times both ways: out all-day, back unchanged leaves the record, moved keeps the time; skipped records in the status", async () => {
  const cid = await connection();
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const pageId = await calendarDatabase("Termine 965");
  const day = soon(6),
    next = soon(7),
    later = soon(9);
  const mixed = (await act({ action: "row.create", pageId, cells: { title: "Workshop", start: `${day}T08:00Z`, end: day } })).id;
  const reverse = (await act({ action: "row.create", pageId, cells: { title: "Abgabe", start: next, end: `${next}T08:00Z` } })).id;
  const endOnly = (await act({ action: "row.create", pageId, cells: { title: "Nur Ende", end: next } })).id;
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: mock.calendarUrl("work"), calendarName: "Arbeit" })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 2);
  assert.deepEqual(result.unsynced, { "no-start": 1 });
  const fileOfRow = async (rid: string) => fileOf((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rid))!.event_id);
  const workshop = mock.event("work", await fileOfRow(mixed))!.ics;
  assert.match(workshop, new RegExp(`DTSTART;VALUE=DATE:${compact(day)}`));
  assert.match(workshop, new RegExp(`DTEND;VALUE=DATE:${compact(next)}`));
  assert.match(mock.event("work", await fileOfRow(reverse))!.ics, new RegExp(`DTSTART;VALUE=DATE:${compact(next)}`));
  assert.equal(await one("SELECT 1 FROM calendar_sync_items WHERE row_id=?", endOnly), undefined);
  // The status says so.
  const status = await sync.calendarSyncStatus(owner, pageId);
  assert.deepEqual(status.mappings[0].unsynced, { "no-start": 1 });

  // Back from the calendar unchanged (a full listing): the record keeps its time.
  await run("UPDATE calendar_sync_mappings SET sync_token=NULL WHERE id=?", mapping);
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed], [0, 0]);
  assert.deepEqual([(await cells(mixed)).start, (await cells(mixed)).end], [`${day}T08:00Z`, day]);
  assert.deepEqual([(await cells(reverse)).start, (await cells(reverse)).end], [next, `${next}T08:00Z`]);

  // Moved in the calendar to another day: the date follows, the time of day stays.
  const file = await fileOfRow(mixed);
  mock.putEvent(
    "work",
    file,
    workshop.replace(`DTSTART;VALUE=DATE:${compact(day)}`, `DTSTART;VALUE=DATE:${compact(later)}`).replace(`DTEND;VALUE=DATE:${compact(next)}`, `DTEND;VALUE=DATE:${compact(soon(10))}`),
  );
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.updated, 1);
  assert.deepEqual([(await cells(mixed)).start, (await cells(mixed)).end], [`${later}T08:00Z`, later]);
  // … and nothing goes back and forth afterwards.
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed], [0, 0]);

  // The end-only record gets a start: in the calendar, and the status is clear again.
  await act({ action: "row.update", pageId, rowId: endOnly, version: await version(endOnly), cells: { start: next } });
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  assert.deepEqual((await sync.calendarSyncStatus(owner, pageId)).mappings[0].unsynced, {});
});

test("a description edited in the calendar app leaves the formatted document; Flowplan's text goes back once (#979)", async () => {
  const { replaceRowDocument } = await import("../lib/row-documents");
  const cid = await connection();
  await run("DELETE FROM calendar_sync_mappings WHERE connection_id=?", cid);
  const pageId = await calendarDatabase("Termine 979");
  const day = soon(5);
  const rid = (await act({ action: "row.create", pageId, cells: { title: "Review", start: `${day}T08:00Z`, end: `${day}T09:00Z` } })).id;
  await replaceRowDocument(rid, '<h2>Agenda</h2><p>Mit <strong>fett</strong></p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Folien</p></li></ul>', owner.id);
  const html = async () => (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rid))!.html;
  const before = await html();
  const mapping = (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: mock.calendarUrl("work"), calendarName: "Arbeit" })).id;
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  const file = fileOf((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rid))!.event_id);
  const sent = mock.event("work", file)!.ics;
  const DESCRIPTION = /DESCRIPTION:[^\r]*(\r\n [^\r]*)*/;
  const description = (ics: string) => DESCRIPTION.exec(ics)![0].replace(/\r\n /g, "");
  const quiet = async () => {
    for (let i = 0; i < 2; i++) {
      const again = await sync.syncCalendarMapping(mapping);
      assert.deepEqual([again.updated, again.pushed, again.conflicts], [0, 0, 0]);
    }
  };

  // The description edited in the calendar app: the document stays; the
  // next push writes the record's text back with If-Match, without conflict.
  mock.putEvent("work", file, sent.replace(DESCRIPTION, "DESCRIPTION:Nur Text"));
  const edited = mock.event("work", file)!.etag;
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed, result.conflicts], [0, 1, 0]);
  assert.equal(await html(), before);
  assert.equal(mock.requests.filter((r) => r.method === "PUT").at(-1)!.ifMatch, edited);
  assert.equal(description(mock.event("work", file)!.ics), description(sent));
  await quiet();

  // Moved and renamed with another description: title and time follow, the document stays.
  const now = mock.event("work", file)!.ics;
  mock.putEvent(
    "work",
    file,
    now
      .replace(/SUMMARY:[^\r]*/, "SUMMARY:Review neu")
      .replace(`DTSTART:${compact(day)}T080000Z`, `DTSTART:${compact(day)}T100000Z`)
      .replace(/DTEND:\d+T\d+Z/, `DTEND:${compact(day)}T110000Z`)
      .replace(DESCRIPTION, "DESCRIPTION:Anderer Text"),
  );
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.updated, result.pushed, result.conflicts], [1, 1, 0]);
  assert.deepEqual([(await cells(rid)).title, (await cells(rid)).start, (await cells(rid)).end], ["Review neu", `${day}T10:00Z`, `${day}T11:00Z`]);
  assert.equal(await html(), before);
  assert.equal(description(mock.event("work", file)!.ics), description(sent));
  await quiet();
  await act({ action: "calendarSync.unmap", id: mapping });
});

// A calendar, a database with `records` and the sync between them.
async function pair(name: string, records: Record<string, unknown>[]) {
  mock.options = { syncCollection: true, omitEtagOnPut: false, expiredBefore: 0 };
  const cal = `c${randomBytes(4).toString("hex")}`;
  mock.addCalendar(cal, { name });
  const cid = await connection();
  const pageId = await calendarDatabase(name);
  const rows: string[] = [];
  for (const cells of records) rows.push((await act({ action: "row.create", pageId, cells })).id);
  const map = async (over: Record<string, unknown> = {}) => (await act({ action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: mock.calendarUrl(cal), calendarName: name, ...over })).id as string;
  const events = () => [...mock.calendars.get(cal)!.events.values()].map((e) => /SUMMARY:([^\r]*)/.exec(e.ics)![1]).sort();
  const titles = async () => (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", pageId)).map((r) => JSON.parse(r.cells).title).sort();
  const writes = () => mock.requests.filter((r) => ["PUT", "DELETE"].includes(r.method)).length;
  return { cal, cid, pageId, rows, map, events, titles, writes };
}
const some = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Termin ${i}`, start: `${soon(i + 2)}T08:00Z`, end: `${soon(i + 2)}T09:00Z` }));

test("two runs of a sync at once: one does the work, every record is one event", async () => {
  const s = await pair("Doppelt", some(4));
  const mapping = await s.map();
  const [first, , second] = await Promise.all([sync.syncCalendarMapping(mapping), sync.syncDueCalendars(), sync.syncCalendarMapping(mapping)]);
  const runs = [first, second];
  assert.deepEqual(runs.map((r) => [r.pushed, !!r.running]).sort(), [[0, true], [4, false]]);
  assert.equal(s.events().length, 4);
  // What came back from the calendar is known: nothing new on either side.
  const again = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([again.running, again.created, again.pushed], [undefined, 0, 0]);
  assert.equal((await s.titles()).length, 4);
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("a sync another process has is left alone; one that was cut off is taken over once its time is up", async () => {
  const s = await pair("Anderer Prozess", some(2));
  const mapping = await s.map();
  await run("UPDATE calendar_sync_mappings SET lease=?,run_id='elsewhere' WHERE id=?", Date.now() + 60_000, mapping);
  mock.requests.length = 0;
  assert.equal((await sync.syncCalendarMapping(mapping)).running, true);
  await sync.syncDueCalendars();
  assert.equal(mock.requests.length, 0);
  assert.equal((await one<{ run_id: string }>("SELECT run_id FROM calendar_sync_mappings WHERE id=?", mapping))!.run_id, "elsewhere");
  await run("UPDATE calendar_sync_mappings SET lease=? WHERE id=?", Date.now() - 1, mapping);
  await sync.syncDueCalendars();
  assert.equal(s.events().length, 2);
  assert.deepEqual({ ...(await one("SELECT lease,run_id FROM calendar_sync_mappings WHERE id=?", mapping))! }, { lease: 0, run_id: null });
  // A run that failed leaves the turn as well.
  mock.password = "anders";
  try {
    await assert.rejects(sync.syncCalendarMapping(mapping), /abgelehnt/);
  } finally {
    mock.password = password;
  }
  assert.equal((await one<{ lease: number }>("SELECT lease FROM calendar_sync_mappings WHERE id=?", mapping))!.lease, 0);
  await assert.rejects(sync.syncCalendarMapping(id()), /Kalenderzuordnung nicht gefunden/);
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("a run that loses its turn writes nothing more to the calendar", async () => {
  const s = await pair("Verloren", some(4));
  const mapping = await s.map();
  // Taken over while it writes the first event, as after a long standstill.
  const clock = Date.now;
  let taken = false;
  // (Awaited: the run's next look must find it, on PostgreSQL too.)
  mock.options.beforeWrite = async () => {
    if (taken) return;
    taken = true;
    await run("UPDATE calendar_sync_mappings SET lease=?,run_id='next' WHERE id=?", clock() + 600_000, mapping);
    Date.now = () => clock() + 5000;
  };
  mock.requests.length = 0;
  try {
    await sync.syncCalendarMapping(mapping);
  } finally {
    Date.now = clock;
  }
  assert.equal(s.writes(), 1);
  const left = (await one<{ run_id: string; last_sync_at: number | null; last_error: string | null }>("SELECT run_id,last_sync_at,last_error FROM calendar_sync_mappings WHERE id=?", mapping))!;
  assert.deepEqual({ ...left }, { run_id: "next", last_sync_at: null, last_error: null }, "the next one's state stays as it is");
  // The next run ends what was begun, without a second event.
  await run("UPDATE calendar_sync_mappings SET lease=0 WHERE id=?", mapping);
  delete mock.options.beforeWrite;
  await sync.syncCalendarMapping(mapping);
  assert.equal(s.events().length, 4);
  assert.equal((await s.titles()).length, 4);

  // The sync ended while it runs: it stops, and reports no error.
  const t = await pair("Beendet", some(4));
  const ended = await t.map();
  mock.options.beforeWrite = async () => void (await run("DELETE FROM calendar_sync_mappings WHERE id=?", ended));
  mock.requests.length = 0;
  await sync.syncCalendarMapping(ended);
  assert.equal(t.writes(), 1);
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("a view the sync moves to while it runs is due at once", async () => {
  const s = await pair("Umzug mittendrin", some(2));
  const mapping = await s.map();
  const d = await database(s.pageId);
  await act({ action: "database.update", pageId: s.pageId, version: d.version, fields: d.fields, views: [...d.views, { ...d.views[0], id: "second", name: "Zweite" }] });
  let moved: Promise<unknown> | null = null;
  mock.options.beforeWrite = () => void (moved ??= s.map({ viewId: "second", move: true }));
  await sync.syncCalendarMapping(mapping);
  assert.equal(await moved, mapping);
  const row = (await one<{ view_id: string; next_at: number; last_sync_at: number }>("SELECT view_id,next_at,last_sync_at FROM calendar_sync_mappings WHERE id=?", mapping))!;
  assert.deepEqual([row.view_id, Number(row.next_at)], ["second", 0]);
  assert.ok(row.last_sync_at);
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("an event whose record was not noted is linked again, not taken for a new one", async () => {
  const s = await pair("Abgebrochen", some(3));
  const mapping = await s.map();
  const token = async () => (await one<{ sync_token: string }>("SELECT sync_token FROM calendar_sync_mappings WHERE id=?", mapping))!.sync_token;
  for (const r of s.rows) await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "ohne Datum" }), r);
  await sync.syncCalendarMapping(mapping);
  const before = await token();
  for (const [i, r] of s.rows.entries()) await run("UPDATE rows SET cells=?,version=version+1 WHERE id=?", JSON.stringify(some(3)[i]), r);
  await sync.syncCalendarMapping(mapping);
  assert.equal(s.events().length, 3);
  // As a run leaves it that was cut off after the events were written.
  await run("DELETE FROM calendar_sync_items WHERE mapping_id=?", mapping);
  await run("UPDATE calendar_sync_mappings SET sync_token=? WHERE id=?", before, mapping);
  mock.requests.length = 0;
  const result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.pushed, result.conflicts, s.writes()], [0, 0, 0, 0]);
  assert.equal(s.events().length, 3);
  assert.equal((await s.titles()).length, 3);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM calendar_sync_items WHERE mapping_id=?", mapping))!.n, 3);
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("a calendar connected again: its events are the records they were made from, the later change wins; copies stay events of their own", async () => {
  const s = await pair("Wieder verbunden", [...some(4), { title: "Ohne Datum", start: `${soon(9)}T08:00Z`, end: `${soon(9)}T09:00Z` }]);
  const first = await s.map();
  await sync.syncCalendarMapping(first);
  const fileOfRow = async (rid: string) => fileOf((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rid))!.event_id);
  const files = await Promise.all(s.rows.map(fileOfRow));
  await act({ action: "calendarSync.unmap", id: first });
  // Not connected: one record changed here, one event there, one event copied there, one record without its date now.
  const [here, there, copied, , undated] = s.rows;
  await act({ action: "row.update", pageId: s.pageId, rowId: here, version: await version(here), cells: { title: "Hier neu" } });
  await run("UPDATE rows SET updated_at=? WHERE id=?", nowText(Date.now() + 60_000), here);
  await run("UPDATE rows SET updated_at=? WHERE id=?", nowText(Date.now() - 3_600_000), there);
  await act({ action: "row.update", pageId: s.pageId, rowId: undated, version: await version(undated), cells: { start: "", end: "" } });
  const event = (file: string) => mock.event(s.cal, file)!.ics;
  mock.putEvent(s.cal, files[1], event(files[1]).replace(/SUMMARY:[^\r]*/, "SUMMARY:Dort neu").replace(/LAST-MODIFIED:[^\r]*/, `LAST-MODIFIED:${stamp()}`));
  mock.putEvent(s.cal, "copy.ics", event(files[2]).replace(/UID:[^\r]*/, "UID:copy").replace(/SUMMARY:[^\r]*/, "SUMMARY:Kopie"));

  const mapping = await s.map();
  const result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.deleted + result.removed, 0);
  assert.deepEqual(s.events(), ["Dort neu", "Hier neu", "Kopie", "Ohne Datum", "Termin 2", "Termin 3"]);
  // The copy, and the event of the record that has no date any more, are records of their own.
  assert.deepEqual(await s.titles(), ["Dort neu", "Hier neu", "Kopie", "Ohne Datum", "Ohne Datum", "Termin 2", "Termin 3"]);
  assert.equal((await cells(there)).title, "Dort neu");
  assert.ok(await one("SELECT 1 FROM calendar_sync_items WHERE mapping_id=? AND row_id=?", mapping, copied));
  const quiet = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([quiet.created, quiet.updated, quiet.pushed], [0, 0, 0]);
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("a database two people sync: what the one's cut-off run left is linked again, although the other has events for the records too", async () => {
  const s = await pair("Gemeinsam", some(3));
  const mine = await s.map();
  await sync.syncCalendarMapping(mine);
  const second = await user("zweite");
  await run("INSERT INTO members VALUES(?,?,?)", wid, second.id, "editor");
  const cal = `c${randomBytes(4).toString("hex")}`;
  mock.addCalendar(cal, { name: "Zweite" });
  await sync.connectCalDav(second, { url: mock.origin, username, password });
  const cid = (await one<{ id: string }>("SELECT id FROM calendar_connections WHERE user_id=?", second.id))!.id;
  const map = async (calendar: string) => (await act({ action: "calendarSync.map", connectionId: cid, pageId: s.pageId, viewId: "cal", calendarId: mock.calendarUrl(calendar) }, second)).id as string;
  const theirs = await map(cal);
  await sync.syncCalendarMapping(theirs);
  assert.equal(mock.calendars.get(cal)!.events.size, 3);
  // As a run leaves it that was cut off after the events were written.
  await run("DELETE FROM calendar_sync_items WHERE mapping_id=?", theirs);
  await run("UPDATE calendar_sync_mappings SET sync_token=NULL WHERE id=?", theirs);
  const result = await sync.syncCalendarMapping(theirs);
  assert.deepEqual([result.created, result.pushed], [0, 0]);
  assert.deepEqual([(await s.titles()).length, mock.calendars.get(cal)!.events.size], [3, 3]);
  await act({ action: "calendarSync.unmap", id: theirs }, second);

  // Both with the same calendar: its events are those of the records for both.
  const shared = await map(s.cal);
  await sync.syncCalendarMapping(shared);
  await act({ action: "row.update", pageId: s.pageId, rowId: s.rows[0], version: await version(s.rows[0]), cells: { title: "Neu" } });
  await act({ action: "row.delete", pageId: s.pageId, rowId: s.rows[1] });
  for (const mapping of [mine, shared, mine, shared]) await sync.syncCalendarMapping(mapping);
  assert.deepEqual([await s.titles(), s.events()], [["Neu", "Termin 2"], ["Neu", "Termin 2"]]);
  await act({ action: "calendarSync.unmap", id: shared }, second);

  // Not in the view, so never sent from it: an event moved here from another calendar is one of its own.
  const moved = [...mock.calendars.get(s.cal)!.events.values()].find((e) => /SUMMARY:Termin 2/.test(e.ics))!.ics;
  const d = await database(s.pageId);
  await act({
    action: "database.update",
    pageId: s.pageId,
    version: d.version,
    fields: d.fields,
    views: [...d.views, { ...d.views[0], id: "other", name: "Andere", filters: [{ field: "title", op: "contains", value: "Zweite" }] }],
  });
  const other = `c${randomBytes(4).toString("hex")}`;
  mock.addCalendar(other, { name: "Andere" });
  mock.putEvent(other, "moved.ics", moved);
  const apart = (await act({ action: "calendarSync.map", connectionId: cid, pageId: s.pageId, viewId: "other", calendarId: mock.calendarUrl(other) }, second)).id;
  assert.equal((await sync.syncCalendarMapping(apart)).created, 1);
  assert.deepEqual((await all("SELECT 1 FROM calendar_sync_items WHERE row_id=?", s.rows[2])).length, 1);
  await act({ action: "calendarSync.unmap", id: apart }, second);
  await act({ action: "calendarSync.unmap", id: mine });
});

test("several events name the same record: the one that is its event is linked, the others keep their dates", async () => {
  const s = await pair("Kopien", some(2));
  const first = await s.map();
  await sync.syncCalendarMapping(first);
  await act({ action: "calendarSync.unmap", id: first });
  const events = mock.calendars.get(s.cal)!.events;
  const [a, b] = [...events.keys()];
  // Copies to another day, listed before the originals; one original was renamed there.
  const copies: string[] = [];
  for (const file of [a, b]) {
    const { ics: own } = events.get(file)!;
    copies.push(own.replace(/UID:[^\r]*/, `UID:copy-${file}`).replace(/DTSTART:\d{8}/, `DTSTART:${compact(soon(30))}`).replace(/DTEND:\d{8}/, `DTEND:${compact(soon(30))}`));
    events.delete(file);
    mock.putEvent(s.cal, `copy-${file}`, copies.at(-1)!);
    mock.putEvent(s.cal, file, file === b ? own.replace(/SUMMARY:[^\r]*/, "SUMMARY:Anders").replace(/LAST-MODIFIED:[^\r]*/, `LAST-MODIFIED:${stamp()}`) : own);
  }
  // Changed here last, so the record's side would win over whatever it is linked to.
  await run("UPDATE rows SET updated_at=? WHERE page_id=?", nowText(Date.now() + 60_000), s.pageId);
  const mapping = await s.map();
  await sync.syncCalendarMapping(mapping);
  assert.equal(events.size, 4);
  for (const [i, file] of [a, b].entries()) assert.equal(events.get(`copy-${file}`)!.ics, copies[i], "a copy stays as it is");
  const linked = async (rid: string) => fileOf((await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE mapping_id=? AND row_id=?", mapping, rid))!.event_id);
  assert.deepEqual((await Promise.all(s.rows.map(linked))).sort(), [a, b].sort());
  assert.equal((await s.titles()).length, 4);
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("an event sent again after an error of the server is still one event", async () => {
  const s = await pair("Antwort verloren", some(1));
  const mapping = await s.map();
  // Stored, but answered with an error: the request is repeated.
  const put = mock.putEvent.bind(mock);
  let failing = true;
  mock.putEvent = (...args) => {
    const etag = put(...args);
    if (!failing) return etag;
    failing = false;
    throw new Error("answer lost");
  };
  try {
    const result = await sync.syncCalendarMapping(mapping);
    assert.deepEqual([result.pushed, result.conflicts], [1, 0]);
  } finally {
    mock.putEvent = put;
  }
  assert.equal(s.events().length, 1);
  assert.deepEqual([(await sync.syncCalendarMapping(mapping)).created, s.events().length], [0, 1]);
  await act({ action: "calendarSync.unmap", id: mapping });
});

const refusedRows = async (mapping: string) => (JSON.parse((await one<{ sync_token: string }>("SELECT sync_token FROM calendar_sync_mappings WHERE id=?", mapping))!.sync_token).refused || []) as string[];
const stateOf = async (pageId: string) => {
  const m = (await sync.calendarSyncStatus(owner, pageId)).mappings[0];
  return [m.lastError, m.failures];
};

test("an event the calendar does not take is left out; everything else goes on, in both directions", async () => {
  const s = await pair("Einer abgelehnt", some(6));
  const mapping = await s.map();
  // One the server finds invalid, one it answers with a conflict although it is new.
  mock.options.refuse = (_, __, ics) => (/SUMMARY:Termin 1\r/.test(ics) ? 400 : /SUMMARY:Termin 3\r/.test(ics) ? 412 : undefined);
  let result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 4);
  assert.deepEqual(s.events(), ["Termin 0", "Termin 2", "Termin 4", "Termin 5"]);
  assert.deepEqual((await refusedRows(mapping)).sort(), [s.rows[1], s.rows[3]].sort());
  assert.deepEqual(await stateOf(s.pageId), [null, 0]);

  // Next time the others come first: a new record, a changed one, a deleted one, an event from there.
  mock.putEvent(s.cal, "there.ics", ics(["BEGIN:VEVENT", "UID:there", `DTSTART;VALUE=DATE:${compact(soon(20))}`, "SUMMARY:Von dort", "END:VEVENT"]));
  await act({ action: "row.create", pageId: s.pageId, cells: { title: "Neu", start: soon(21) } });
  await act({ action: "row.update", pageId: s.pageId, rowId: s.rows[0], version: await version(s.rows[0]), cells: { title: "Umbenannt" } });
  await act({ action: "row.delete", pageId: s.pageId, rowId: s.rows[2] });
  mock.requests.length = 0;
  result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.created, result.pushed, result.removed], [1, 2, 1]);
  assert.deepEqual(s.events(), ["Neu", "Termin 4", "Termin 5", "Umbenannt", "Von dort"]);
  // Refused twice: said in the status, without holding the calendar up.
  assert.match(String((await stateOf(s.pageId))[0]), /lehnt Änderungen an Terminen wiederholt ab/);
  assert.equal((await stateOf(s.pageId))[1], 0);

  // Taken after all.
  delete mock.options.refuse;
  result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 2);
  assert.deepEqual([await stateOf(s.pageId), await refusedRows(mapping)], [[null, 0], []]);
  assert.equal((await sync.syncCalendarMapping(mapping)).created, 0);
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("a first sync goes on past several refused events in a row", async () => {
  const s = await pair("Mittendrin", some(20));
  const mapping = await s.map();
  const tries = new Map<string, number>();
  mock.options.refuse = (_, __, ics) => {
    const n = Number(/SUMMARY:Termin (\d+)/.exec(ics)![1]);
    if (n < 3 || n > 9) return;
    tries.set(String(n), (tries.get(String(n)) ?? 0) + 1);
    return 400;
  };
  const tasks: (() => Promise<void>)[] = [];
  await sync.startOwnSync(owner, { id: mapping }, (task) => void tasks.push(task));
  await tasks[0]();
  assert.equal(s.events().length, 13);
  assert.equal((await refusedRows(mapping)).length, 7);
  // At most once more, after all others.
  assert.ok([...tries.values()].every((n) => n <= 2));
  assert.ok((await sync.calendarSyncStatus(owner, s.pageId)).mappings[0].nextAt > Date.now() + 60_000);
  await act({ action: "calendarSync.unmap", id: mapping });
  await run("DELETE FROM background_jobs WHERE label='Mittendrin'");
});

test("a calendar one may only read: few tries, its own words in the status, and its events still come in", async () => {
  const s = await pair("Nur lesen", some(12));
  const mapping = await s.map();
  mock.options.refuse = () => 403;
  for (const round of [1, 2]) {
    mock.putEvent(s.cal, `r${round}.ics`, ics(["BEGIN:VEVENT", `UID:r${round}`, `DTSTART;VALUE=DATE:${compact(soon(20))}`, `SUMMARY:Von dort ${round}`, "END:VEVENT"]));
    mock.requests.length = 0;
    const result = await sync.syncCalendarMapping(mapping);
    assert.deepEqual([result.created, result.pushed, s.writes()], [1, 0, 5]);
    assert.deepEqual(await stateOf(s.pageId), ["Der Kalenderserver erlaubt diese Änderung nicht.", 0]);
  }
  // Those not tried yet come first: one that is taken is not held up by the others.
  const last = s.rows[11];
  mock.options.refuse = (_, __, ics) => (/SUMMARY:Termin 11\r/.test(ics) ? undefined : 403);
  await sync.syncCalendarMapping(mapping);
  await sync.syncCalendarMapping(mapping);
  assert.ok(await one("SELECT 1 FROM calendar_sync_items WHERE mapping_id=? AND row_id=?", mapping, last));
  await act({ action: "calendarSync.unmap", id: mapping });
});

test("too many requests, a failing server and a refused sign-in end the run", async () => {
  const s = await pair("Server", some(3));
  const mapping = await s.map();
  for (const [status, text] of [[429, /begrenzt gerade die Anfragen/], [503, /meldet einen Fehler/]] as const) {
    let writes = 0;
    mock.options.refuse = () => (writes++, status);
    await assert.rejects(sync.syncCalendarMapping(mapping), text);
    // The first one with its repeats, no other.
    assert.equal(writes, 5);
    assert.ok(Number((await stateOf(s.pageId))[1]) > 0);
  }
  await act({ action: "calendarSync.unmap", id: mapping });
});

const syncingOf = async (pageId: string) => (await sync.calendarSyncStatus(owner, pageId)).mappings[0];
const jobsOf = async () => (await all<{ label: string; status: string; progress: number }>("SELECT label,status,progress FROM background_jobs WHERE user_id=? AND kind='calendar' ORDER BY started_at", owner.id)).map((j) => ({ ...j }));

test("the first sync is started and followed: all of it, counted from the start, and nobody starts it twice", async () => {
  const s = await pair("Erster Abgleich", some(8));
  mock.putEvent(s.cal, "one.ics", ics(["BEGIN:VEVENT", "UID:one", `DTSTART;VALUE=DATE:${compact(soon(20))}`, "SUMMARY:Von dort 1", "END:VEVENT"]));
  mock.putEvent(s.cal, "two.ics", ics(["BEGIN:VEVENT", "UID:two", `DTSTART;VALUE=DATE:${compact(soon(21))}`, "SUMMARY:Von dort 2", "END:VEVENT"]));
  const mapping = await s.map();
  const tasks: (() => Promise<void>)[] = [];
  const schedule = (task: () => Promise<void>) => void tasks.push(task);
  mock.requests.length = 0;
  const before = await sync.startOwnSync(owner, { id: mapping }, schedule);
  // Answered before the calendar was asked for anything; pressed again, it stays one run.
  assert.deepEqual([before, mock.requests.length, tasks.length], [{ lastSyncAt: null, failures: 0 }, 0, 1]);
  assert.deepEqual((await syncingOf(s.pageId)).syncing, { done: null, total: null });
  assert.equal(syncEnd(before, await syncingOf(s.pageId)), null);
  assert.deepEqual(await sync.startOwnSync(owner, { id: mapping }, schedule), before);
  await sync.syncDueCalendars();
  assert.deepEqual([tasks.length, mock.requests.length], [1, 0]);

  // Three records a round: the run goes on until all are there.
  const clock = Date.now;
  let ahead = 0;
  const seen: [number | null, number | null][] = [];
  mock.options.beforeWrite = async () => {
    const m = await syncingOf(s.pageId);
    seen.push([m.syncing!.done, m.syncing!.total]);
    assert.equal(syncEnd(before, m), null);
    ahead += 3000;
  };
  Date.now = () => clock() + ahead;
  sync.calendarSyncTesting({ pushes: 3 });
  try {
    await tasks[0]();
  } finally {
    Date.now = clock;
    sync.calendarSyncTesting({ pushes: null });
    delete mock.options.beforeWrite;
  }
  assert.equal(s.events().length, 10);
  assert.equal((await s.titles()).length, 10);
  // The two events that came in, then the records one by one, of ten all along.
  assert.deepEqual(seen.slice(1), [3, 4, 5, 6, 7, 8, 9].map((done) => [done, 10]));
  const end = await syncingOf(s.pageId);
  assert.deepEqual([end.syncing, end.events, syncEnd(before, end)], [null, 10, "done"]);
  assert.deepEqual(await jobsOf(), [{ label: "Erster Abgleich", status: "done", progress: 1 }]);
  assert.ok(end.nextAt > Date.now() + 60_000);

  // "Jetzt synchronisieren" later is no job; an error is known by the status.
  const later = await sync.startOwnSync(owner, { id: mapping }, schedule);
  assert.equal(later.lastSyncAt, end.lastSyncAt);
  mock.password = "anders";
  try {
    await tasks[1]();
  } finally {
    mock.password = password;
  }
  const failed = await syncingOf(s.pageId);
  assert.deepEqual([syncEnd(later, failed), failed.lastSyncAt, (await jobsOf()).length], ["failed", end.lastSyncAt, 1]);
  assert.match(failed.lastError!, /abgelehnt/);

  // Somebody else's, and one that is gone.
  await assert.rejects(sync.startOwnSync(await user("Fremd"), { id: mapping }, schedule), /nicht gefunden/);
  await act({ action: "calendarSync.unmap", id: mapping });
  assert.equal(syncEnd(later, await syncingOf(s.pageId)), "ended");
});

test("a round that does not reach all records leaves the rest due at once; a start that fails keeps nothing", async () => {
  const s = await pair("Rest", some(5));
  const mapping = await s.map();
  await assert.rejects(
    sync.startOwnSync(owner, { id: mapping }, () => {
      throw new Error("no request");
    }),
    /no request/,
  );
  assert.equal((await syncingOf(s.pageId)).syncing, null);
  await run("DELETE FROM background_jobs WHERE label='Rest'");
  sync.calendarSyncTesting({ pushes: 3 });
  try {
    const first = await sync.syncCalendarMapping(mapping);
    assert.deepEqual([first.pushed, first.more], [3, true]);
    assert.ok((await syncingOf(s.pageId)).nextAt <= Date.now());
    await sync.syncDueCalendars();
    assert.equal(s.events().length, 5);
    assert.ok((await syncingOf(s.pageId)).nextAt > Date.now());
    // Nothing gets through: no hurry.
    for (const r of s.rows) await act({ action: "row.update", pageId: s.pageId, rowId: r, version: await version(r), cells: { title: "Neu" } });
    mock.options.refuse = () => 412;
    const none = await sync.syncCalendarMapping(mapping);
    assert.deepEqual([none.pushed, none.more], [0, undefined]);
    assert.ok((await syncingOf(s.pageId)).nextAt > Date.now());
  } finally {
    sync.calendarSyncTesting({ pushes: null });
    delete mock.options.refuse;
  }
  await act({ action: "calendarSync.unmap", id: mapping });
});
