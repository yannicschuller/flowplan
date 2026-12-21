// Busy times per person for a day (the scheduling grid) and the chat's
// automatic status from calendars (modules/scheduling/freebusy.ts,
// modules/scheduling/calendar-status.ts) with the database: a connected
// calendar's busy, free and out-of-office events, a Flowplan calendar
// record naming someone, the opt-out and a status set by hand. All times
// are fixed relative to a chosen moment, never today's date.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-scheduling-status-"));
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { freeBusy, busyOfPeople, registerBusySource } = await import("../modules/scheduling/freebusy");
const { calendarStatuses, forgetCalendarStatus } = await import("../modules/scheduling/calendar-status");
const presence = await import("../modules/chat/chat-presence");
const { Temporal } = await import("@js-temporal/polyfill");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(who: Identity, body: Input) => await command(who, body);
type Cells = { [field: string]: string | string[] };
const anna = await user("Anna"),
  ben = await user("Ben"),
  cleo = await user("Cleo");
const wid = await createWorkspace(anna.id, "Team");
const space = (await bootstrap(anna, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "editor");

const zone = "Europe/Berlin";
const berlin = (local: string) => Temporal.PlainDateTime.from(local).toZonedDateTime(zone).epochMilliseconds;
// A Tuesday a year ahead, so nothing of today's meetings interferes.
const day = "2027-03-09";
const midnight = (date: string) => Temporal.PlainDate.from(date).toZonedDateTime({ timeZone: zone }).epochMilliseconds;

async function calendarDatabase(title: string) {
  const pageId = createdResult(await act(anna, { action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title })).id;
  await act(anna, {
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "start", name: "Start", type: "date" },
      { id: "end", name: "End", type: "date" },
      { id: "people", name: "People", type: "person" },
    ],
    views: [{ id: "cal", name: "Kalender", type: "calendar", dateField: "start", endDateField: "end", calendar: { mode: "month", timeZone: zone }, filters: [], sorts: [] }],
  });
  return pageId;
}
const utc = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const row = async (pageId: string, cells: Cells) => createdResult(await act(anna, { action: "row.create", pageId, cells })).id;

// Ben's connected calendar: a database mapped to it, with the items the sync keeps.
const synced = await calendarDatabase("Ben (Google)");
const connection = id(),
  mapping = id();
await run("INSERT INTO calendar_connections(id,user_id,provider,account,refresh_token,created_at) VALUES(?,?,?,?,?,?)", connection, ben.id, "google", "ben@example.test", "sealed", Date.now());
await run("INSERT INTO calendar_sync_mappings(id,connection_id,user_id,page_id,view_id,calendar_id,created_at) VALUES(?,?,?,?,?,?,?)", mapping, connection, ben.id, synced, "cal", "primary", Date.now());
async function event(cells: Cells, show: string | null) {
  const rid = await row(synced, cells);
  await run("INSERT INTO calendar_sync_items(mapping_id,row_id,event_id,hash,synced_at,free_busy) VALUES(?,?,?,?,?,?)", mapping, rid, `e-${rid}`, "h", Date.now(), show);
}
await event({ title: "Review", start: utc(berlin(`${day}T10:00`)), end: utc(berlin(`${day}T11:00`)) }, null);
await event({ title: "Focus (free)", start: utc(berlin(`${day}T13:00`)), end: utc(berlin(`${day}T14:00`)) }, "free");
await event({ title: "Ski", start: "2027-03-11", end: "2027-03-12" }, "oof");
// Cleo: a record of a Flowplan calendar naming her.
const team = await calendarDatabase("Team");
await row(team, { title: "Workshop", start: utc(berlin(`${day}T10:30`)), end: utc(berlin(`${day}T12:00`)), people: [cleo.id] });

test("free/busy for one day: blocks per person, clipped to the day; free events are not busy", async () => {
  const answer = await freeBusy(anna, { workspaceId: wid, users: [anna.id, ben.id, cleo.id], from: midnight(day), to: midnight("2027-03-10"), timeZone: zone });
  const of = (u: Identity) => answer.people.find((p) => p.id === u.id)!;
  assert.deepEqual(of(anna).busy, []);
  assert.deepEqual(of(ben).busy, [[berlin(`${day}T10:00`), berlin(`${day}T11:00`)]]);
  assert.deepEqual(of(cleo).busy, [[berlin(`${day}T10:30`), berlin(`${day}T12:00`)]]);
  assert.ok(!JSON.stringify(answer).match(/Review|Workshop|Ski/), "no titles");
  // The out-of-office days are busy, whole days in the view's zone.
  const later = await freeBusy(anna, { workspaceId: wid, users: [ben.id], from: midnight("2027-03-11"), to: midnight("2027-03-14"), timeZone: zone });
  assert.deepEqual(later.people[0].busy, [[midnight("2027-03-11"), midnight("2027-03-13")]]);
  // Opted out: nothing, not even free.
  await act(ben, { action: "scheduling.freebusy", off: true });
  const off = await freeBusy(anna, { workspaceId: wid, users: [ben.id], from: midnight(day), to: midnight("2027-03-10") });
  assert.deepEqual(off.people, [{ id: ben.id, name: "Ben", shared: false, busy: [] }]);
  await act(ben, { action: "scheduling.freebusy", off: false });
});

test("a further busy source (e.g. a device calendar) counts too", async () => {
  const block: [number, number] = [berlin(`${day}T08:00`), berlin(`${day}T09:00`)];
  const forget = registerBusySource(async (ids) => new Map(ids.includes(anna.id) ? [[anna.id, { busy: [block] }]] : []));
  const found = await busyOfPeople([anna.id], wid, midnight(day), midnight("2027-03-10"));
  assert.deepEqual(found.get(anna.id)!.busy, [[berlin(`${day}T08:00`), berlin(`${day}T09:00`)]]);
  forget();
});

test("status: in a meeting until the end, away until the end of an absence, nothing when opted out", async () => {
  forgetCalendarStatus();
  const tenFifteen = berlin(`${day}T10:15`);
  const states = await calendarStatuses(wid, [anna.id, ben.id, cleo.id], tenFifteen);
  assert.deepEqual(states.get(ben.id), { kind: "meeting", until: berlin(`${day}T11:00`) });
  assert.equal(states.get(cleo.id), undefined, "Cleo's workshop starts at 10:30");
  assert.equal(states.get(anna.id), undefined);
  forgetCalendarStatus();
  assert.deepEqual((await calendarStatuses(wid, [ben.id, cleo.id], berlin(`${day}T10:45`))).get(cleo.id), { kind: "meeting", until: berlin(`${day}T12:00`) });
  forgetCalendarStatus();
  assert.equal((await calendarStatuses(wid, [ben.id], berlin(`${day}T13:30`))).get(ben.id), undefined, "a free event is no meeting");
  forgetCalendarStatus();
  assert.deepEqual((await calendarStatuses(wid, [ben.id], berlin("2027-03-11T09:00"))).get(ben.id), { kind: "out", until: midnight("2027-03-13") });
  await act(ben, { action: "scheduling.freebusy", off: true });
  forgetCalendarStatus();
  assert.equal((await calendarStatuses(wid, [ben.id], berlin("2027-03-11T09:00"))).size, 0);
  await act(ben, { action: "scheduling.freebusy", off: false });
});

test("the chat's presence carries the end; a status set by hand wins", async () => {
  forgetCalendarStatus();
  const now = berlin(`${day}T10:15`);
  const seen = (await presence.workspacePresence(anna, wid, {}, now)).people[ben.id];
  assert.equal(seen?.meeting, true);
  assert.equal(seen?.until, berlin(`${day}T11:00`));
  await act(ben, { action: "chat.status", emoji: "🎧", text: "Fokus" });
  const manual = (await presence.workspacePresence(anna, wid, {}, now)).people[ben.id];
  assert.equal(manual?.until, undefined);
  assert.equal(manual?.meeting, undefined);
  assert.equal(manual?.status?.text, "Fokus");
});
