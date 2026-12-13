// What the "Kalender-Sync" dialog of a database shows (#964,
// modules/calendar/calendar-sync-view.ts): every sync of the database with its controls,
// whichever view is picked, and where a chosen calendar is synced already.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Field, View } from "../modules/shared/types";
import { initialSyncView, mappingState, sameCalendar, syncDialogState, type CalendarSyncMapping, type CalendarSyncStatus } from "../modules/calendar/calendar-sync-view";

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "when", name: "Wann", type: "date" },
];
const view = (id: string, name: string, type: View["type"] = "calendar"): View => ({ id, name, type, filters: [], sorts: [] });
const views = [view("table", "Tabelle", "table"), view("cal", "Kalender"), view("plan", "Planung")];
const cal = "https://dav.example.org/cal/anna/projects/";
const mapping = (over: Partial<CalendarSyncMapping> = {}): CalendarSyncMapping => ({
  id: "m1",
  connectionId: "c1",
  pageId: "p1",
  pageTitle: "Projekte",
  pageDeleted: false,
  viewId: "plan",
  viewName: "Planung",
  viewMissing: false,
  calendarId: cal,
  calendarName: "Projects",
  lastSyncAt: 1,
  lastError: null,
  failures: 0,
  nextAt: 0,
  events: 25,
  unsynced: {},
  ...over,
});
const status = (...mappings: CalendarSyncMapping[]): CalendarSyncStatus => ({
  providers: [{ id: "caldav", configured: true }],
  connections: [{ id: "c1", provider: "caldav", account: "anna (dav.example.org)", lastError: null, createdAt: 1 }],
  mappings,
});
// The calendar as the account lists it: without the trailing slash.
const listed = cal.slice(0, -1);

test("synced on view A, dialog opened with view B: the sync and its controls are there, and the dialog starts on A", () => {
  const s = status(mapping());
  // Before #964 the dialog started on the first calendar view ("cal") and showed only the setup form.
  assert.equal(initialSyncView(s, "p1", fields, views), "plan");
  const onB = syncDialogState({ status: s, pageId: "p1", fields, views, viewId: "cal", connectionId: "c1", calendarId: listed });
  assert.deepEqual(onB.here.map((m) => m.id), ["m1"]);
  assert.equal(onB.mapping, null);
  // The chosen calendar is the synced one: named, not a dead end.
  assert.equal(onB.taken?.id, "m1");
  const onA = syncDialogState({ status: s, pageId: "p1", fields, views, viewId: "plan", connectionId: "c1", calendarId: listed });
  assert.equal(onA.mapping?.id, "m1");
  assert.equal(onA.taken, null);
  assert.equal(mappingState(onA.mapping!), "ok");
});

test("the synced view was deleted: listed as paused, never picked, the calendar shows as taken", () => {
  const gone = mapping({ viewId: "old", viewName: "", viewMissing: true, lastError: "Ansicht nicht gefunden.", failures: 3, nextAt: 9 });
  const s = status(gone);
  assert.equal(initialSyncView(s, "p1", fields, views), "cal");
  const state = syncDialogState({ status: s, pageId: "p1", fields, views, viewId: "cal", connectionId: "c1", calendarId: listed });
  assert.deepEqual(state.here.map((m) => m.id), ["m1"]);
  assert.equal(state.mapping, null);
  assert.equal(state.taken?.id, "m1");
  assert.equal(mappingState(gone), "paused");
  assert.equal(state.dated.some((v) => v.id === "old"), false);
});

test("a duplicated view (new id, same name) and a copied database (same view id): the original sync is named as taken", () => {
  const s = status(mapping({ viewId: "cal", viewName: "Kalender" }));
  const copyView = [...views, view("cal2", "Kalender")];
  const onCopy = syncDialogState({ status: s, pageId: "p1", fields, views: copyView, viewId: "cal2", connectionId: "c1", calendarId: listed });
  assert.equal(onCopy.mapping, null);
  assert.equal(onCopy.taken?.viewId, "cal");
  // The copied database has the same view id but is another page.
  const copied = syncDialogState({ status: s, pageId: "p2", fields, views, viewId: "cal", connectionId: "c1", calendarId: listed });
  assert.deepEqual(copied.here, []);
  assert.equal(copied.taken?.pageId, "p1");
  assert.equal(initialSyncView(s, "p2", fields, views), "cal");
  // Another calendar of the account is free.
  assert.equal(syncDialogState({ status: s, pageId: "p2", fields, views, viewId: "cal", connectionId: "c1", calendarId: "https://dav.example.org/cal/anna/home" }).taken, null);
});

test("states: error with the last message, paused for a trashed database; calendar ids with or without the slash", () => {
  assert.equal(mappingState(mapping({ lastError: "Der Kalenderserver lehnt …" })), "error");
  assert.equal(mappingState(mapping({ pageDeleted: true })), "paused");
  assert.ok(sameCalendar(cal, listed));
  assert.ok(!sameCalendar(cal, `${listed}2`));
  // A view without a date is not offered.
  const undated = [{ ...view("x", "X", "table"), dateField: "title" }];
  assert.deepEqual(syncDialogState({ status: status(), pageId: "p1", fields, views: undated, viewId: "", connectionId: "c1", calendarId: "" }).dated, []);
});
