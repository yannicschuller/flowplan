// "Alle Kalender" (modules/home/all-calendars.ts, #1738): the entries of every
// calendar of a workspace for the days shown – the range (at most six
// weeks, nothing outside it), the permissions of the sidebar's agenda
// (private spaces, other workspaces, strangers), hidden calendars left out,
// one calendar per database, the caps, and what the screen remembers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import type { Field, Identity, Row, View } from "../modules/shared/types";
import { calendarSwatch, parseAllCalendarsPrefs } from "../modules/shared/calendar-color";
import { calendarDays, calendarRange } from "../modules/database-model/database-calendar";
import { sourceTone } from "../modules/shared/sidebar-month";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-all-calendars-"));
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { syncDeviceCalendar, syncInput } = await import("../modules/calendar/device-calendars");
const { ALL_CALENDARS_PER_SOURCE, allCalendars, daysBetween } = await import("../modules/home/all-calendars");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
}
const anna = await account("anna"),
  ben = await account("ben"),
  stranger = await account("fremd");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const second = await createWorkspace(anna.id, "Second");
const sid = (await bootstrap(anna, wid)).spaces[0].id;

const made = z.object({ id: z.string() });
const FIELDS: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "when", name: "When", type: "date" },
  { id: "until", name: "Until", type: "date" },
];
async function calendar(workspaceId: string, spaceId: string, title: string, viewType = "calendar", twice = false) {
  const pageId = made.parse(await command(anna, { action: "page.create", workspaceId, spaceId, kind: "database", title })).id;
  const view = (viewId: string) => ({ id: viewId, name: viewId, type: viewType, filters: [], sorts: [], dateField: "when", endDateField: "until" });
  await command(anna, { action: "database.update", pageId, version: (await database(pageId)).version, fields: FIELDS, views: twice ? [view("cal"), view("more")] : [view("cal")] });
  return pageId;
}
const add = async (pageId: string, title: string, when: string, until = "") => made.parse(await command(anna, { action: "row.create", pageId, cells: { title, when, until } }));

const team = await calendar(wid, sid, "Team", "calendar", true);
const kickoff = await add(team, "Kick-off", "2031-03-12T09:00:00Z", "2031-03-12T10:30:00Z");
await add(team, "Workshop", "2031-02-20", "2031-02-24");
await add(team, "February", "2031-02-10");
await add(team, "April", "2031-04-07");
const plan = await calendar(wid, sid, "Roadmap", "timeline");
await add(plan, "Release", "2031-03-20", "2031-03-22");
const list = await calendar(wid, sid, "No calendar", "table");
await add(list, "Only in a table", "2031-03-12");
const secret = made.parse(await command(anna, { action: "space.create", workspaceId: wid, name: "Private", private: true })).id;
const mine = await calendar(wid, secret, "Mine");
await add(mine, "Doctor", "2031-03-13");
const elsewhere = await calendar(second, (await bootstrap(anna, second)).spaces[0].id, "Elsewhere");
await add(elsewhere, "Other workspace", "2031-03-12");

const row = (cells: Row["cells"]): Row => ({ id: "", page_id: "", cells, position: 0, created_at: "", updated_at: "", created_by: "", updated_by: "", version: 0 });

// March 2031 as the month's grid shows it: 24 February … 6 April.
const MARCH = { workspaceId: wid, from: "2031-02-24", to: "2031-04-06", zone: "Europe/Berlin" };
const titles = (answer: { events: { title: string }[] }) => answer.events.map((e) => e.title).sort();

test("a month: every calendar's entries in its range, each once, nothing outside", async () => {
  const march = await allCalendars(anna, MARCH);
  assert.deepEqual(march.calendars.map((c) => c.name).sort(), ["Mine", "Roadmap", "Team"]);
  assert.deepEqual(titles(march), ["Doctor", "Kick-off", "Release", "Workshop"]);
  assert.equal(march.capped, false);
  const timed = march.events.find((e) => e.title === "Kick-off")!;
  assert.deepEqual([timed.timed, timed.pageId, timed.rowId, timed.start], [true, team, kickoff.id, "2031-03-12T09:00:00.000Z"]);
  // A week asks for less.
  assert.deepEqual(titles(await allCalendars(anna, { ...MARCH, from: "2031-03-10", to: "2031-03-16" })), ["Doctor", "Kick-off"]);
  // The calendar component places them (modules/screens/ui/all-calendars.tsx).
  const fields: Field[] = [{ id: "title", name: "", type: "text" }, { id: "start", name: "", type: "date" }, { id: "end", name: "", type: "date" }];
  const view = { id: "all", name: "", type: "calendar", filters: [], sorts: [], dateField: "start", endDateField: "end" } satisfies View;
  for (const e of march.events) assert.ok(calendarRange(row({ title: e.title, start: e.start, end: e.end }), fields, view, "Europe/Berlin"), e.title);
});

test("two views, only one of them with the end: one entry, with its end", async () => {
  const space = (await bootstrap(anna, second)).spaces[0].id;
  for (const [name, order] of [["Open first", ["open", "ends"]], ["End first", ["ends", "open"]]] as const) {
    const pageId = await calendar(second, space, name);
    const view = (viewId: string) => ({ id: viewId, name: viewId, type: "calendar", filters: [], sorts: [], dateField: "when", ...(viewId === "ends" && { endDateField: "until" }) });
    await command(anna, { action: "database.update", pageId, version: (await database(pageId)).version, fields: FIELDS, views: order.map(view) });
    // Shorter than the hour an entry without an end gets.
    await add(pageId, name, "2031-05-07T09:00:00Z", "2031-05-07T09:30:00Z");
    const found = (await allCalendars(anna, { ...MARCH, workspaceId: second, from: "2031-05-05", to: "2031-05-11" })).events.filter((e) => e.pageId === pageId);
    assert.deepEqual(found.map((e) => e.end), ["2031-05-07T09:30:00.000Z"], name);
  }
});

test("a date is a text: an object is refused, not kept as [object Object]", async () => {
  await assert.rejects(async () => await command(anna, { action: "row.create", pageId: team, cells: { title: "Span", when: { start: "2031-05-07", end: "2031-05-08" } } }), (e: { status?: number }) => e.status === 400);
});

test("a new record's date is one: other text and numbers are refused as in a change", async () => {
  const create = async (when: string | number | boolean | null, more = {}) => createdResult(await command(anna, { action: "row.create", pageId: team, cells: { title: "Kein Datum", when }, ...more }));
  for (const when of ["kaputt", 5, "2031-02-30", true]) await assert.rejects(create(when), (e: { status?: number; message: string }) => e.status === 400 && e.message.endsWith(": Ungültiges Datum."), String(when));
  const ids = [];
  for (const when of ["", null, "2031-06-07", "2031-06-07T09:30:00Z"]) ids.push((await create(when)).id);
  // Made offline: the device's queue is not held up.
  ids.push((await create("kaputt", { createdAt: Date.now() - 60_000 })).id);
  for (const rowId of ids) await command(anna, { action: "row.delete", pageId: team, rowId });
});

test("the range: the days of the calendar's grid, at most six weeks", async () => {
  const grid = calendarDays("2031-03-12", "month", "Europe/Berlin", "monday");
  assert.deepEqual([grid[0].date, grid[grid.length - 1].date], [MARCH.from, MARCH.to]);
  assert.equal(daysBetween(MARCH.from, MARCH.to).length, 42);
  assert.deepEqual(daysBetween("2031-03-31", "2031-04-01"), ["2031-03-31", "2031-04-01"]);
  for (const [from, to] of [["2031-02-24", "2031-04-07"], ["2031-03-02", "2031-03-01"], ["2031-02-30", "2031-03-01"]])
    await assert.rejects(async () => await allCalendars(anna, { ...MARCH, from, to }), (e: { status?: number }) => e.status === 400);
  await assert.rejects(async () => await allCalendars(anna, { ...MARCH, from: "gestern" }));
});

test("permissions: private spaces stay private, strangers get nothing", async () => {
  const bens = await allCalendars(ben, MARCH);
  assert.deepEqual(bens.calendars.map((c) => c.name).sort(), ["Roadmap", "Team"]);
  assert.deepEqual(titles(bens), ["Kick-off", "Release", "Workshop"]);
  await assert.rejects(async () => await allCalendars(stranger, MARCH), (e: { status?: number }) => e.status === 403 || e.status === 404);
  await assert.rejects(async () => await allCalendars(ben, { ...MARCH, workspaceId: second }), (e: { status?: number }) => e.status === 403 || e.status === 404);
});

test("a hidden calendar is listed, but its entries are not loaded", async () => {
  const answer = await allCalendars(anna, { ...MARCH, hidden: [team] });
  assert.deepEqual(answer.calendars.map((c) => c.name).sort(), ["Mine", "Roadmap", "Team"]);
  assert.deepEqual(titles(answer), ["Doctor", "Release"]);
});

test("a device calendar brings its colour, the others one by their name", async () => {
  const source = { deviceId: "device-anna-iphone", deviceName: "iPhone", platform: "ios" as const, calendarId: "home", title: "Home", color: "#FF9500" };
  await syncDeviceCalendar(anna, syncInput.parse({ workspaceId: wid, source, range: { start: "2031-03-01T00:00:00Z", end: "2031-04-01T00:00:00Z" }, events: [{ uid: "e1", title: "Dentist", start: "2031-03-14T08:00:00Z", end: "2031-03-14T09:00:00Z" }] }));
  const answer = await allCalendars(anna, MARCH);
  const home = answer.calendars.find((c) => c.color)!;
  assert.equal(calendarSwatch(home), "#ff9500");
  assert.ok(titles(answer).includes("Dentist"));
  assert.equal(calendarSwatch({ name: "Team" }), `var(--chart-${sourceTone("Team")})`);
  assert.equal(calendarSwatch({ name: "Team", color: "red" }), `var(--chart-${sourceTone("Team")})`);
});

test("a very full calendar is cut, and the answer says so", async () => {
  const full = await calendar(wid, sid, "Full");
  for (let i = 0; i <= ALL_CALENDARS_PER_SOURCE; i++)
    await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)", id(), full, JSON.stringify({ title: `Entry ${i}`, when: "2031-03-05" }), i, anna.id, anna.id);
  const answer = await allCalendars(anna, MARCH);
  assert.equal(answer.capped, true);
  assert.equal(answer.events.filter((e) => e.pageId === full).length, ALL_CALENDARS_PER_SOURCE);
  // The other calendars are still there; hidden, nothing is cut.
  assert.ok(titles(answer).includes("Kick-off"));
  assert.equal((await allCalendars(anna, { ...MARCH, hidden: [full] })).capped, false);
});

test("what the screen remembers: month or week and the hidden calendars, nothing broken", () => {
  assert.deepEqual(parseAllCalendarsPrefs(null), { mode: "month", hidden: [] });
  assert.deepEqual(parseAllCalendarsPrefs("{"), { mode: "month", hidden: [] });
  assert.deepEqual(parseAllCalendarsPrefs('{"mode":"day","hidden":"x"}'), { mode: "month", hidden: [] });
  assert.deepEqual(parseAllCalendarsPrefs(JSON.stringify({ mode: "week", hidden: [team, team, "meetings", 3, "<b>"] })), { mode: "week", hidden: [team, "meetings"] });
});
