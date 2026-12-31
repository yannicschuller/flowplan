// Busy times per person for a day (the scheduling grid) and the chat's
// automatic status from calendars (lib/scheduling/freebusy.ts,
// lib/scheduling/calendar-status.ts) with the database: a connected
// calendar's busy, free and out-of-office events, a Flowplan calendar
// record naming someone, the opt-out and a status set by hand. All times
// are fixed relative to a chosen moment, never today's date.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-scheduling-status-"));
const { all, id, inTransaction, run, transaction } = await import("../lib/db");
const { command, bootstrap, database } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { freeBusy, busyOfPeople, registerBusySource } = await import("../lib/scheduling/freebusy");
const { calendarStatuses, forgetCalendarStatus } = await import("../lib/scheduling/calendar-status");
const presence = await import("../lib/chat-presence");
const { Temporal } = await import("@js-temporal/polyfill");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const act = async (who: Identity, body: Record<string, unknown>): Promise<any> => await command(who, body);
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
  const pageId = (await act(anna, { action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title })).id as string;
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
const row = async (pageId: string, cells: Record<string, unknown>) => (await act(anna, { action: "row.create", pageId, cells })).id as string;

// Ben's connected calendar: a database mapped to it, with the items the sync keeps.
const synced = await calendarDatabase("Ben (Google)");
const connection = id(),
  mapping = id();
await run("INSERT INTO calendar_connections(id,user_id,provider,account,refresh_token,created_at) VALUES(?,?,?,?,?,?)", connection, ben.id, "google", "ben@example.test", "sealed", Date.now());
await run("INSERT INTO calendar_sync_mappings(id,connection_id,user_id,page_id,view_id,calendar_id,created_at) VALUES(?,?,?,?,?,?,?)", mapping, connection, ben.id, synced, "cal", "primary", Date.now());
async function event(cells: Record<string, unknown>, show: string | null) {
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
  const forget = registerBusySource(async (ids) => new Map(ids.includes(anna.id) ? [[anna.id, { busy: [[berlin(`${day}T08:00`), berlin(`${day}T09:00`)] as [number, number]] }]] : []));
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

// Records written straight to the table, as an import leaves them.
async function bulk(pageId: string, records: Record<string, unknown>[], recurrence = "") {
  for (let i = 0; i < records.length; i += 200) {
    const some = records.slice(i, i + 200);
    await run(
      `INSERT INTO rows(id,page_id,cells,created_by,updated_by,recurrence) VALUES${some.map(() => "(?,?,?,?,?,?)").join(",")}`,
      ...some.flatMap((cells) => [id(), pageId, JSON.stringify(cells), anna.id, anna.id, recurrence]),
    );
  }
}

test("an appointment counts however many old records its calendar has", async () => {
  const pageId = await calendarDatabase("Viele alte");
  const long = Date.UTC(2020, 0, 1, 8);
  await bulk(
    pageId,
    Array.from({ length: 5200 }, (_, i) => ({ title: `Alt ${i}`, start: utc(long + i * 3_600_000), end: utc(long + i * 3_600_000 + 1_800_000), people: [anna.id] })),
  );
  await row(pageId, { title: "Heute", start: utc(berlin("2027-05-04T10:00")), end: utc(berlin("2027-05-04T11:00")), people: [anna.id] });
  const found = await busyOfPeople([anna.id], wid, midnight("2027-05-04"), midnight("2027-05-05"));
  assert.deepEqual(found.get(anna.id)!.busy, [[berlin("2027-05-04T10:00"), berlin("2027-05-04T11:00")]]);
  await run("DELETE FROM rows WHERE page_id=?", pageId);
});

test("the days read from the database leave out no time that touches the asked one", async () => {
  const { calendarRange } = await import("../lib/database-calendar");
  const pageId = await calendarDatabase("Ränder");
  const { fields, views } = await database(pageId);
  // Every kind of value a date property holds, around the edges of the window.
  const times = [
    "2027-06-08T23:59:59.999Z", "2027-06-09T00:00Z", "2027-06-09T13:30+14:00", "2027-06-08T12:30-12:00", "2027-06-10T12:00+12:45", "2027-06-09T23:59Z",
    "2027-06-10T00:00Z", "2027-06-10T13:59+14:00", "2027-06-09T11:59-12:00", "2027-06-09T10:00", "2027-06-09", "2027-05-01T08:00Z", "2027-08-01T08:00Z", "2027-05-01", "",
  ];
  const records = times.flatMap((start) => times.map((end) => ({ start, end, people: [anna.id] }))).concat(times.map((start) => ({ start, people: [anna.id] }) as never));
  await bulk(pageId, records);
  await bulk(pageId, [{ start: "2027-04-07T09:00Z", end: "2027-04-07T10:00Z", people: [anna.id] }], "weekly");
  for (const [from, to] of [[Date.UTC(2027, 5, 9), Date.UTC(2027, 5, 10)], [Date.UTC(2027, 5, 9, 11, 45), Date.UTC(2027, 5, 9, 12, 15)], [Date.UTC(2027, 5, 10), Date.UTC(2027, 5, 14)]]) {
    const touching = (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", pageId))
      .map((r) => calendarRange({ cells: JSON.parse(r.cells) }, fields, views[0], "UTC"))
      .filter((r) => r?.timed && r.endMs > from && r.startMs < to)
      .map((r) => [Math.max(r!.startMs, from), Math.min(r!.endMs, to)] as [number, number]);
    assert.ok(touching.length);
    const { mergeBlocks } = await import("../lib/scheduling/freebusy");
    assert.deepEqual((await busyOfPeople([anna.id], wid, from, to)).get(anna.id)!.busy, mergeBlocks(touching, from, to));
  }
  await run("DELETE FROM rows WHERE page_id=?", pageId);
});

test("an absence over whole days is found from any time zone of its view", async () => {
  for (const timeZone of ["Pacific/Kiritimati", "Etc/GMT+12"]) {
    const current = await database(synced);
    await act(anna, { action: "database.update", pageId: synced, version: current.version, fields: current.fields, views: current.views.map((v) => ({ ...v, calendar: { mode: "month", timeZone } })) });
    const at = (date: string) => Temporal.PlainDate.from(date).toZonedDateTime({ timeZone }).epochMilliseconds;
    // The first and the last minute of the days off.
    for (const from of [at("2027-03-11"), at("2027-03-13") - 60_000])
      assert.deepEqual((await busyOfPeople([ben.id], wid, from, from + 60_000)).get(ben.id)!.out, [[from, from + 60_000]]);
    assert.deepEqual((await busyOfPeople([ben.id], wid, at("2027-03-13"), at("2027-03-13") + 60_000)).get(ben.id)!.out, []);
  }
  const current = await database(synced);
  await act(anna, { action: "database.update", pageId: synced, version: current.version, fields: current.fields, views: current.views.map((v) => ({ ...v, calendar: { mode: "month", timeZone: zone } })) });
});

test("requests for the status at the same time read the calendars once; a failed reading is not kept", { timeout: 60_000 }, async () => {
  let readings = 0;
  const forget = registerBusySource(async () => (readings++, new Map()));
  const now = berlin(`${day}T10:15`);
  forgetCalendarStatus();
  const answers = await Promise.all(Array.from({ length: 5 }, () => calendarStatuses(wid, [anna.id, ben.id], now)));
  assert.equal(readings, 1);
  for (const states of answers) assert.deepEqual([...states], [[ben.id, { kind: "meeting", until: berlin(`${day}T11:00`) }]]);
  // Others are asked about: read anew, not answered with what was kept.
  assert.deepEqual([...(await calendarStatuses(wid, [cleo.id], berlin(`${day}T10:45`))).keys()], [cleo.id]);
  assert.equal(readings, 2);
  forgetCalendarStatus();
  const [{ views }] = await all<{ views: string }>("SELECT views FROM databases WHERE page_id=?", synced);
  await run("UPDATE databases SET views='[' WHERE page_id=?", synced);
  await assert.rejects(calendarStatuses(wid, [anna.id, ben.id], now));
  await run("UPDATE databases SET views=? WHERE page_id=?", views, synced);
  assert.equal((await calendarStatuses(wid, [anna.id, ben.id], now)).get(ben.id)?.kind, "meeting");
  // In a transaction: its own reading, which nobody else waits for.
  forgetCalendarStatus();
  await transaction(async () => assert.equal((await calendarStatuses(wid, [ben.id], now)).size, 1));
  // Nor does it wait for one that began outside, which could wait for the transaction.
  forget();
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const held = registerBusySource(async () => (inTransaction() || (await gate), new Map()));
  const outside = calendarStatuses(wid, [ben.id], now);
  await transaction(async () => assert.equal((await calendarStatuses(wid, [ben.id], now)).size, 1));
  release();
  assert.equal((await outside).size, 1);
  held();
  forgetCalendarStatus();
});
