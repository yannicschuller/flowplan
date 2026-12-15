// A day without a time captured into a database whose calendar uses a
// separate end property (#1038): Quick Capture (modules/capture/desktop-capture.ts),
// "Aufgabe hinzufügen" of My tasks into a task database
// (modules/tasks/personal-tasks.ts) and the apps' capture (modules/mobile/mobile-widget-actions.ts)
// fill the other end of the range with the same day (capture-parse.ts
// allDayRange()), and the calendar sync (modules/calendar/calendar-sync.ts) sends the
// record as an all-day event: DTSTART;VALUE=DATE, DTEND the next day.
// Against the local CalDAV mock (tests/caldav-server.test-utils.ts), 127.0.0.1 only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { Field, Identity, View } from "../modules/shared/types";
import { CalDavMock } from "./caldav-server.test-utils";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-capture-all-day-"));
process.env.APP_URL = "https://flowplan.test";
process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
process.env.FLOWPLAN_OCR = "0";
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { withContentLocale, enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");
const D = await import("../modules/capture/desktop-capture");
const P = await import("../modules/database-model/capture-parse");
const sync = await import("../modules/calendar/calendar-sync");

sync.calendarSyncTesting({ sleep: async () => {} });

const uid = id();
await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,'de')", uid, uid, "owner", "owner@test.invalid");
const owner: Identity = { id: uid, name: "owner", email: "owner@test.invalid", groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
const wid = await createWorkspace(owner.id, "Capture");
const sid = (await bootstrap(owner, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);
const TODAY = new Date().toISOString().slice(0, 10);
const shift = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const compact = (day: string) => day.replace(/-/g, "");
const cells = async (rowId: string) => z.record(z.string(), z.json()).parse(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells));
const save = <Input extends { text: string }>(body: Input) => withContentLocale("en", () => D.desktopCaptureSave(owner, { today: TODAY, timeZone: "Europe/Berlin", locale: "en", ...body }));

// Throwaway credentials, made up for this run.
const username = `anna${randomBytes(3).toString("hex")}`;
const password = randomBytes(18).toString("base64url");
const mock = new CalDavMock(username, password);
await mock.start();
after(async () => await mock.stop());
mock.addCalendar("deadlines", { name: "Fristen" });
mock.addCalendar("single", { name: "Einzeln" });
mock.addCalendar("tasks2", { name: "Aufgaben-Kalender" });
const connectionId = (await sync.connectCalDav(owner, { url: mock.origin, username, password })).id;

async function makeDatabase(title: string, fields: Field[], view?: Partial<View>) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title })).id;
  const current = await database(pageId);
  const views = view ? [...current.views, { id: "cal", name: "Kalender", type: "calendar", filters: [], sorts: [], calendar: { mode: "month", timeZone: "Europe/Berlin" }, ...view }] : current.views;
  await act({ action: "database.update", pageId, version: current.version, fields, views });
  return pageId;
}
// The event the sync put into the calendar for a record, unfolded.
async function pushedIcs(rowId: string, calendar: string) {
  const item = (await one<{ event_id: string }>("SELECT event_id FROM calendar_sync_items WHERE row_id=?", rowId))!;
  assert.ok(item, "the record went out");
  return mock.event(calendar, item.event_id.split("/").pop()!)!.ics.replace(/\r\n /g, "");
}
const map = async (pageId: string, calendar: string, viewId = "cal") =>
  createdResult(await act({ action: "calendarSync.map", connectionId, pageId, viewId, calendarId: mock.calendarUrl(calendar), calendarName: calendar })).id;

test("Quick Capture \"task tomorrow\" into Start/End with calendar sync: the end is the same day, the event all-day", async () => {
  const pageId = await makeDatabase(
    "Termine",
    [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Start", type: "date" },
      { id: "end", name: "End", type: "date" },
    ],
    { dateField: "start", endDateField: "end" },
  );
  const mapping = await map(pageId, "work");
  const saved = await save({ targetId: pageId, text: "Task tomorrow" });
  const c = await cells(saved.rowId!);
  assert.equal(c.title, "Task");
  assert.equal(c.start, shift(1));
  assert.equal(c.end, shift(1), "the end of the range, the same day (#1038)");

  const result = await sync.syncCalendarMapping(mapping);
  assert.equal(result.pushed, 1);
  const ics = await pushedIcs(saved.rowId!, "work");
  assert.match(ics, new RegExp(`DTSTART;VALUE=DATE:${compact(shift(1))}\\r\\n`));
  assert.match(ics, new RegExp(`DTEND;VALUE=DATE:${compact(shift(2))}\\r\\n`), "all-day: DTEND is the next day");
  assert.match(ics, /SUMMARY:Task/);
  // The next run is quiet: nothing comes back changed.
  const again = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([again.pushed, again.updated, again.conflicts], [0, 0, 0]);
  assert.deepEqual([(await cells(saved.rowId!)).start, (await cells(saved.rowId!)).end], [shift(1), shift(1)]);

  // With a time and no end the end stays empty (a one-hour event); a range fills it.
  const timed = await cells((await save({ targetId: pageId, text: "Call tomorrow 15:00" })).rowId!);
  assert.equal(String(timed.start).slice(0, 10), shift(1));
  assert.equal(timed.end, undefined);
  const block = await cells((await save({ targetId: pageId, text: "Block tomorrow 15:00 for 1h" })).rowId!);
  assert.ok(String(block.end).includes("T"));
  // An end set with "+ Eigenschaft" stays.
  const longer = await cells((await save({ targetId: pageId, text: "Trip tomorrow", fields: { end: shift(4) } })).rowId!);
  assert.deepEqual([longer.start, longer.end], [shift(1), shift(4)]);
  // The apps' capture with a day (capture.note's `due`): the same.
  const { widgetAction } = await import("../modules/mobile/mobile-widget-actions");
  const note = await withContentLocale("en", () => widgetAction(owner, { action: "capture.note", targetId: pageId, title: "From the phone", due: shift(2) }));
  const fromPhone = await cells(z.string().parse(note.rowId));
  assert.deepEqual([fromPhone.start, fromPhone.end], [shift(2), shift(2)]);
});

test("the due date is the end of a range (#866): a day fills its start too, so the sync has a start", async () => {
  const pageId = await makeDatabase(
    "Fristen",
    [
      { id: "title", name: "Name", type: "text" },
      { id: "beginn", name: "Start", type: "date" },
      { id: "deadline", name: "Deadline", type: "date" },
    ],
    { dateField: "beginn", endDateField: "deadline" },
  );
  const properties = await D.captureProperties(owner, (await one("SELECT * FROM pages WHERE id=?", pageId))!);
  assert.equal(properties.find((p) => p.due)?.id, "deadline");
  const mapping = await map(pageId, "deadlines");
  const saved = await save({ targetId: pageId, text: "Report tomorrow" });
  const c = await cells(saved.rowId!);
  assert.deepEqual([c.beginn, c.deadline], [shift(1), shift(1)]);
  const result = await sync.syncCalendarMapping(mapping);
  assert.deepEqual([result.pushed, result.unsynced["no-start"] || 0], [1, 0], "without the start it was left out as no-start");
  const ics = await pushedIcs(saved.rowId!, "deadlines");
  assert.match(ics, new RegExp(`DTSTART;VALUE=DATE:${compact(shift(1))}\\r\\n`));
  assert.match(ics, new RegExp(`DTEND;VALUE=DATE:${compact(shift(2))}\\r\\n`));
});

test("a database with a single date property: only that date, still an all-day event", async () => {
  const pageId = await makeDatabase(
    "Einzeln",
    [
      { id: "title", name: "Name", type: "text" },
      { id: "when", name: "Date", type: "date" },
      { id: "created", name: "Notes", type: "text" },
    ],
    { dateField: "when" },
  );
  const mapping = await map(pageId, "single");
  const saved = await save({ targetId: pageId, text: "Dentist tomorrow" });
  assert.deepEqual(Object.keys(await cells(saved.rowId!)).sort(), ["title", "when"]);
  await sync.syncCalendarMapping(mapping);
  const ics = await pushedIcs(saved.rowId!, "single");
  assert.match(ics, new RegExp(`DTSTART;VALUE=DATE:${compact(shift(1))}\\r\\n`));
  assert.match(ics, new RegExp(`DTEND;VALUE=DATE:${compact(shift(2))}\\r\\n`));
});

test("My tasks into a task database whose calendar has an end property: the same day as both ends", async () => {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title: "Projekt", databaseKind: "tasks" })).id;
  const current = await database(pageId);
  const due = current.fields.find((f) => f.type === "date")!;
  await act({
    action: "database.update",
    pageId,
    version: current.version,
    fields: [...current.fields, { id: "ende", name: "Ende", type: "date" }],
    views: [...current.views, { id: "cal", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: due.id, endDateField: "ende" }],
  });
  await act({ action: "task.target", workspaceId: wid, databaseId: pageId });
  const added = await act({ action: "task.add", workspaceId: wid, text: "Angebot schreiben morgen", today: TODAY, locale: "de" });
  const c = await cells(added.rowId);
  assert.deepEqual([c[due.id], c.ende], [shift(1), shift(1)]);
  // The day picked below the field (input.due) instead of the text.
  const picked = await cells((await act({ action: "task.add", workspaceId: wid, text: "Rechnung", today: TODAY, locale: "de", due: shift(3) })).rowId);
  assert.deepEqual([picked[due.id], picked.ende], [shift(3), shift(3)]);
  await act({ action: "task.target", workspaceId: wid, databaseId: null });
});

test("allDayRange: only a day, only into an empty other end", () => {
  const props: import("../modules/database-model/capture-parse").CaptureProperty[] = [
    { id: "s", name: "Start", type: "date", due: true, end: "e" },
    { id: "e", name: "End", type: "date", due: false },
  ];
  assert.deepEqual(P.allDayRange(props, { s: "2026-12-11" }), { s: "2026-12-11", e: "2026-12-11" });
  assert.deepEqual(P.allDayRange(props, { s: "2026-12-11T09:00Z" }), { s: "2026-12-11T09:00Z" });
  assert.deepEqual(P.allDayRange(props, { s: "2026-12-11", e: "2026-12-14" }), { s: "2026-12-11", e: "2026-12-14" });
  // Without a view: the due date's end named so ("Ende", "End date").
  const named: typeof props = [
    { id: "s", name: "Datum", type: "date", due: true },
    { id: "e", name: "Ende", type: "date", due: false },
  ];
  assert.deepEqual(P.allDayRange(named, { s: "2026-12-11" }), { s: "2026-12-11", e: "2026-12-11" });
  // Two date properties that are no range: left alone.
  const other: typeof props = [
    { id: "s", name: "Due", type: "date", due: true },
    { id: "r", name: "Reminder", type: "date", due: false },
  ];
  assert.deepEqual(P.allDayRange(other, { s: "2026-12-11" }), { s: "2026-12-11" });
});
