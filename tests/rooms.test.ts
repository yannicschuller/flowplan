// Meeting rooms (#1472, modules/rooms/, docs/specs/displays.md §4 and §5):
// bookings that follow a meeting or a calendar's record (moved, shortened,
// skipped, deleted, in the trash), one holder at a time – also for
// overlapping, adjacent and repeating times, across a clock change and for
// requests at the same moment –, the check-in, what people do at a display
// with its exact refusals, and what a display may know of an event.
// Runs on SQLite and, with DATABASE_URL, on PostgreSQL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Temporal } from "@js-temporal/polyfill";
import type { Field, Identity, View } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-rooms-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
for (const name of Object.keys(process.env)) if (name.startsWith("LIVEKIT_")) delete process.env[name];
const { id, run, one, all } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setMailSender, flushMailQueue } = await import("../modules/notifications/mail");
const { roomState, roomPlan, roomAction, onRoomChange } = await import("../modules/rooms/index");
const { availability, listRooms, recordRoom, roomDay, setRecordRoom } = await import("../modules/rooms/book");
const { checkIn } = await import("../modules/calls/check-in");
const { adminRooms, changeRooms } = await import("../modules/rooms/admin");
const { roomsRound } = await import("../modules/rooms/round");
const { recordTimes } = await import("../modules/rooms/sync");
const { setJournalLock } = (await import("../modules/journal/journal-extras")) as unknown as Record<string, any>;
void setJournalLock;

type Mail = { to: string; text: string; icalEvent?: { method: string; content: string } };
const sent: Mail[] = [];
setMailSender(async (m) => void sent.push(m as Mail));

const MIN = 60_000,
  HOUR = 60 * MIN,
  DAY = 24 * HOUR,
  ZONE = "Europe/Berlin";
// Next week's Wednesday, 10:00 in Berlin: always ahead, whatever the day.
const base = Temporal.Now.zonedDateTimeISO(ZONE).add({ days: 14 }).with({ hour: 10, minute: 0, second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 });
const T = base.epochMilliseconds;
const local = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(ZONE).toPlainDateTime().toString({ smallestUnit: "minute" });
const iso = (ms: number) => new Date(ms).toISOString();

async function user(name: string, admin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.com`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.com`, groups: [], isAdmin: admin, disabled: 0, created_at: "" } as unknown as Identity;
}
const act = async (who: Identity, body: Record<string, unknown>): Promise<any> => await command(who, body);
const refused = (status: number, code?: string) => (e: { status?: number; code?: string }) => {
  assert.equal(e.status, status, String((e as Error).message));
  if (code) assert.equal(e.code, code);
  return true;
};
const anna = await user("Anna", true),
  ben = await user("Ben"),
  gus = await user("Gus"),
  olaf = await user("Olaf");
const wid = await createWorkspace(anna.id, "Team");
const otherWid = await createWorkspace(olaf.id, "Elsewhere");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
const spaceId = (await bootstrap(anna, wid)).spaces[0].id;
for (const [who, w] of [[anna, wid], [olaf, otherWid]] as const) await act(who, { action: "workspace.modules", workspaceId: w, turnOn: ["scheduling", "calls"] });

const roomFields = { name: "Alster", capacity: 8, equipment: ["screen", "camera"], timeZone: ZONE };
async function room(over: Record<string, unknown> = {}) {
  const name = `Room ${id().slice(0, 6)}`;
  const answer = await changeRooms(anna, { action: "create", room: { ...roomFields, name, ...over } });
  return answer.rooms.find((r) => r.name === (over.name ?? name))!.id;
}
const plan = async (who: Identity, start: number, minutes: number, extra: Record<string, unknown> = {}) =>
  await act(who, { action: "scheduling.create", workspaceId: wid, title: "Sprint planning", start: local(start), timeZone: ZONE, duration: minutes, ...extra });
const slotsOf = async (roomId: string) =>
  (await all<{ start_ms: number; end_ms: number; state: string }>("SELECT start_ms,end_ms,state FROM room_slots WHERE room_id=? ORDER BY start_ms", roomId)).map((s) => [Number(s.start_ms), Number(s.end_ms), s.state]);
const display = { displayId: "d1", displayName: "Door" };
const notices = async (who: Identity) => (await all<{ params: string }>("SELECT params FROM notifications WHERE user_id=? AND subtype='room_released' ORDER BY created_at,seq", who.id)).map((n) => JSON.parse(n.params) as Record<string, string>);

// A calendar: a database with a start and an end property and its view.
async function calendar(space = spaceId) {
  const pageId = (await act(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Events", kind: "database" })).id as string;
  const fields = [
    { id: "title", name: "Name", type: "title" },
    { id: "from", name: "Start", type: "date" },
    { id: "to", name: "End", type: "date" },
    { id: "link", name: "Link", type: "url" },
  ];
  const views = [{ id: "cal", name: "Calendar", type: "calendar", dateField: "from", endDateField: "to", calendar: { mode: "week", timeZone: ZONE } }];
  await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views), pageId);
  return pageId;
}
async function record(pageId: string, start: number, end: number, cells: Record<string, unknown> = {}) {
  const rowId = id();
  await act(anna, { action: "row.create", pageId, rowId, cells: { title: "Workshop", from: iso(start), to: iso(end), ...cells } });
  return rowId;
}
const book = async (who: Identity, pageId: string, rowId: string, roomId: string | null, extra: Record<string, unknown> = {}) =>
  await setRecordRoom(who, { pageId, rowId, viewId: "cal", timeZone: ZONE, room: roomId && { id: roomId, ...extra } });

test("administrators keep the rooms; a workspace books only those opened to it", async () => {
  await assert.rejects(() => adminRooms(ben), refused(403));
  await assert.rejects(() => changeRooms({ ...anna, apiScope: "write" } as Identity, { action: "create", room: roomFields }), refused(403));
  const open = await room({ name: "Open", building: "Main", floor: "3" });
  const closed = await room({ name: "Closed", allWorkspaces: false, workspaces: [otherWid] });
  const names = async (who: Identity, w: string) => (await listRooms(who, w)).rooms.map((r) => r.name);
  assert.deepEqual(await names(ben, wid), ["Open"]);
  assert.deepEqual(await names(olaf, otherWid), ["Open", "Closed"]);
  // Neither guests nor people from elsewhere.
  await assert.rejects(() => listRooms(gus, wid), refused(403));
  await assert.rejects(() => listRooms(olaf, wid), refused(403));
  await assert.rejects(() => plan(anna, T, 60, { room: { id: closed } }), refused(403));
  await assert.rejects(() => plan(anna, T, 60, { room: { id: id() } }), refused(404));
  const changed = await changeRooms(anna, { action: "update", id: open, room: { ...roomFields, name: "Open 2", checkin: true } });
  assert.deepEqual(changed.rooms.find((r) => r.id === open), { id: open, name: "Open 2", capacity: 8, equipment: ["screen", "camera"], building: "", floor: "", allWorkspaces: true, workspaces: [], timeZone: ZONE, checkin: true, checkinMin: 10, spontaneousMax: 60, guestQr: [], source: "flowplan", calendar: null, upcoming: 0 });
  await changeRooms(anna, { action: "order", ids: [closed, open] });
  assert.deepEqual(await names(olaf, otherWid), ["Closed", "Open 2"]);
  const m = await plan(ben, T, 60, { room: { id: open } });
  await changeRooms(anna, { action: "delete", id: open });
  assert.equal((await act(ben, { action: "scheduling.update", meetingId: m.id, title: "Still there" })).room, null);
  assert.equal((await notices(ben)).at(-1)!.reason, "removed");
  assert.equal(await roomState(open, T, "en"), null);
  await changeRooms(anna, { action: "delete", id: closed });
});

test("one holder at a time: overlapping is refused, adjacent is not", async () => {
  const r = await room();
  const m = await plan(anna, T, 60, { room: { id: r } });
  assert.equal(m.room.id, r);
  for (const [from, minutes] of [[T, 60], [T - 30 * MIN, 31], [T + 59 * MIN, 30], [T + 10 * MIN, 5], [T - HOUR, 240]])
    await assert.rejects(() => plan(ben, from, minutes, { room: { id: r } }), refused(409, "conflict"));
  // Nothing of a refused meeting stays.
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM sched_meetings WHERE organizer_id=?", ben.id))!.n, 0 + Number((await one<{ n: number }>("SELECT COUNT(*) n FROM sched_meetings WHERE organizer_id=? AND title='Still there'", ben.id))!.n));
  await plan(ben, T - 30 * MIN, 30, { room: { id: r } });
  await plan(ben, T + HOUR, 30, { room: { id: r } });
  assert.deepEqual(await slotsOf(r), [[T - 30 * MIN, T, "booked"], [T, T + HOUR, "booked"], [T + HOUR, T + 90 * MIN, "booked"]]);
  // The picker: taken, with the times in the way and nothing else.
  const free = await room();
  const answer = (await availability(ben, { workspaceId: wid, start: local(T + 30 * MIN), timeZone: ZONE, duration: 60 })).rooms;
  const seen = answer.find((x) => x.id === r)!;
  assert.deepEqual([seen.times, seen.taken, seen.conflicts], [1, 1, [{ start: T, end: T + HOUR }, { start: T + HOUR, end: T + 90 * MIN }]]);
  assert.equal(answer.find((x) => x.id === free)!.taken, 0);
  assert.doesNotMatch(JSON.stringify([answer, await roomDay(ben, { workspaceId: wid, from: T - DAY, to: T + DAY })]), /Sprint|Anna/);
  // Its own times are not in a meeting's way.
  const own = await availability(anna, { workspaceId: wid, start: local(T), timeZone: ZONE, duration: 60, meetingId: m.id });
  assert.equal(own.rooms.find((x) => x.id === r)!.taken, 0);
});

test("a meeting's booking follows it: moved, shortened, another room, cancelled", async () => {
  const [r, other] = [await room(), await room()];
  const m = await plan(anna, T, 60, { room: { id: r } });
  await plan(ben, T + 2 * HOUR, 60, { room: { id: r } });
  const heard: string[] = [];
  const stop = onRoomChange((x) => heard.push(x));
  await act(anna, { action: "scheduling.update", meetingId: m.id, duration: 30 });
  assert.deepEqual((await slotsOf(r))[0], [T, T + 30 * MIN, "booked"]);
  assert.ok(heard.includes(r));
  await act(anna, { action: "scheduling.update", meetingId: m.id, start: local(T + HOUR) });
  assert.deepEqual((await slotsOf(r))[0], [T + HOUR, T + 90 * MIN, "booked"]);
  // Onto Ben's hour: refused as a whole.
  await assert.rejects(() => act(anna, { action: "scheduling.update", meetingId: m.id, start: local(T + 2 * HOUR), title: "Moved" }), refused(409, "conflict"));
  assert.equal((await one<{ title: string }>("SELECT title FROM sched_meetings WHERE id=?", m.id))!.title, "Sprint planning");
  const moved = await act(anna, { action: "scheduling.update", meetingId: m.id, start: local(T + 2 * HOUR), room: { id: other } });
  assert.equal(moved.room.id, other);
  assert.equal((await slotsOf(r)).length, 1);
  assert.deepEqual(await slotsOf(other), [[T + 2 * HOUR, T + 150 * MIN, "booked"]]);
  await act(anna, { action: "scheduling.cancel", meetingId: m.id });
  assert.deepEqual(await slotsOf(other), []);
  stop();
});

test("a series holds the room for every occurrence, keeps its local time and gives skipped ones back", async () => {
  const r = await room();
  const m = await plan(anna, T, 60, { room: { id: r }, rule: { freq: "weekly", interval: 1, count: 30 } });
  const slots = await slotsOf(r);
  assert.equal(slots.length, 30);
  // 30 weeks always cross a clock change: 10:00 stays 10:00.
  assert.ok(slots.every(([start, end]) => local(start as number).endsWith("T10:00") && (end as number) - (start as number) === HOUR));
  assert.ok(new Set(slots.map(([s]) => ((s as number) - T) % (7 * DAY))).size > 1);
  // Another series that meets it only sometimes.
  const daily = { freq: "daily", interval: 5, count: 20 } as const;
  await assert.rejects(() => plan(ben, T + DAY + 30 * MIN, 60, { room: { id: r }, rule: daily }), refused(409, "conflict"));
  const view = await availability(ben, { workspaceId: wid, start: local(T + DAY + 30 * MIN), timeZone: ZONE, duration: 60, rule: daily });
  const seen = view.rooms.find((x) => x.id === r)!;
  assert.equal(seen.times, 20);
  assert.ok(seen.taken > 0 && seen.taken < 20 && seen.conflicts.length > 0 && seen.conflicts.length <= 3);
  const partly = await plan(ben, T + DAY + 30 * MIN, 60, { room: { id: r, skipTaken: true }, rule: daily });
  assert.equal(partly.room.without.length, Math.min(5, seen.taken));
  assert.equal((await slotsOf(r)).filter((s) => s[2] === "taken").length, seen.taken);
  // One occurrence cancelled: free for others.
  const second = slots[1][0] as number;
  await act(anna, { action: "scheduling.cancel", meetingId: m.id, occurrence: second });
  await plan(ben, second, 60, { room: { id: r } });
  // Nothing free at all is no booking, also with skipTaken.
  await assert.rejects(() => plan(ben, T, 60, { room: { id: r, skipTaken: true } }), refused(409, "conflict"));
});

test("a series without an end is held a year ahead and goes on with the round", async () => {
  const r = await room();
  const m = await plan(anna, T, 30, { room: { id: r }, rule: { freq: "monthly", interval: 1 } });
  const before = (await slotsOf(r)).length;
  assert.ok(before >= 11 && before <= 13, String(before));
  const later = Date.now() + 100 * DAY;
  await roomsRound(later);
  const last = (await slotsOf(r)).at(-1)!;
  assert.ok((last[0] as number) > Date.now() + 366 * DAY);
  await act(anna, { action: "scheduling.cancel", meetingId: m.id });
});

test("a calendar's record books a room and the room follows every way it changes", async () => {
  const r = await room();
  const pageId = await calendar();
  const rowId = await record(pageId, T, T + HOUR);
  assert.deepEqual(await recordRoom(ben, { pageId, rowId }), { room: null, meetingId: null, canBook: true });
  await assert.rejects(() => book(gus, pageId, rowId, r), (e: { status: number }) => e.status === 403 || e.status === 404);
  const booked = await book(anna, pageId, rowId, r);
  assert.equal(booked.room!.id, r);
  assert.equal((await one<{ organizer_id: string }>("SELECT organizer_id FROM room_bookings WHERE row_id=?", rowId))!.organizer_id, anna.id);
  // Written past every command (a sync, an import): the trigger marks it.
  const cells = { title: "Workshop", from: iso(T + HOUR), to: iso(T + 90 * MIN) };
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify(cells), rowId);
  assert.equal((await roomState(r, T - 5 * MIN, "en"))!.next[0].end, T + 90 * MIN);
  assert.deepEqual(await slotsOf(r), [[T + HOUR, T + 90 * MIN, "booked"]]);
  // The old hour is free at once, also before any round.
  const m = await plan(ben, T, 60, { room: { id: r } });
  // Dragged onto Ben's meeting: the record moves, the room does not follow.
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...cells, from: iso(T), to: iso(T + 30 * MIN) }), rowId);
  await roomsRound();
  assert.deepEqual((await slotsOf(r)).map((s) => s[2]).sort(), ["booked", "taken"]);
  assert.equal((await notices(anna)).at(-1)!.reason, "taken");
  assert.equal((await recordRoom(anna, { pageId, rowId })).room!.without.length, 1);
  await act(ben, { action: "scheduling.cancel", meetingId: m.id });
  // Longer than there is room: it keeps the time it had.
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...cells, from: iso(T), to: iso(T + HOUR) }), rowId);
  await roomsRound();
  await plan(ben, T + HOUR, 60, { room: { id: r } });
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...cells, from: iso(T), to: iso(T + 2 * HOUR) }), rowId);
  await roomsRound();
  assert.deepEqual((await slotsOf(r))[0], [T, T + HOUR, "booked"]);
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...cells, from: iso(T), to: iso(T + HOUR) }), rowId);
  // The trash gives the room back; restored, it gets it again.
  const held = async () => (await availability(ben, { workspaceId: wid, start: local(T), timeZone: ZONE, duration: 30 })).rooms.find((x) => x.id === r)!.taken;
  assert.equal(await held(), 1);
  await act(anna, { action: "row.delete", pageId, rowId });
  assert.equal(await held(), 0);
  await act(anna, { action: "row.trash.restore", trashId: rowId });
  assert.equal(await held(), 1);
  await act(anna, { action: "page.delete", pageId });
  assert.equal(await held(), 0);
  await run("UPDATE pages SET deleted_at=NULL WHERE id=?", pageId);
  assert.equal(await held(), 1);
  // Without a time there is nothing to hold.
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "Workshop", from: iso(T).slice(0, 10) }), rowId);
  assert.equal(await held(), 0);
  await assert.rejects(() => book(anna, pageId, rowId, r), refused(400));
  await book(anna, pageId, rowId, null);
  assert.equal(await one("SELECT 1 FROM room_bookings WHERE row_id=?", rowId), undefined);
});

test("a record that is a meeting has the meeting's room", async () => {
  const r = await room();
  const pageId = await calendar();
  const m = await plan(anna, T, 60, { room: { id: r }, calendar: { pageId, viewId: "cal" } });
  const rowId = m.calendar.rowId as string;
  const seen = await recordRoom(anna, { pageId, rowId });
  assert.deepEqual([seen.meetingId, seen.room!.id, seen.canBook], [m.id, r, false]);
  await assert.rejects(() => book(anna, pageId, rowId, r), refused(409));
});

test("repeating records keep their local time across a clock change", () => {
  const fields = [{ id: "title", type: "title" }, { id: "from", type: "date" }, { id: "to", type: "date" }] as unknown as Field[];
  const view = { id: "cal", type: "calendar", dateField: "from", endDateField: "to" } as unknown as View;
  const row = { cells: { from: "2026-10-20T08:00:00Z", to: "2026-10-20T09:30:00Z" }, recurrence: JSON.stringify({ freq: "weekly", interval: 1, count: 3, exclude: [] }) };
  const at = (s: string) => Date.parse(s);
  // Berlin leaves summer time on 25 October 2026: 10:00 is 08:00Z before, 09:00Z after.
  assert.deepEqual(recordTimes(row, fields, view, ZONE, at("2026-10-01"), at("2026-12-01")).times, [
    { start: at("2026-10-20T08:00:00Z"), end: at("2026-10-20T09:30:00Z") },
    { start: at("2026-10-27T09:00:00Z"), end: at("2026-10-27T10:30:00Z") },
    { start: at("2026-11-03T09:00:00Z"), end: at("2026-11-03T10:30:00Z") },
  ]);
  assert.equal(recordTimes(row, fields, view, ZONE, at("2026-10-27T10:00:00Z"), at("2026-12-01")).times.length, 2);
  // Skipped days and all-day entries.
  const skipping = { ...row, recurrence: JSON.stringify({ freq: "weekly", interval: 1, count: 3, exclude: ["2026-10-27"] }) };
  assert.equal(recordTimes(skipping, fields, view, ZONE, at("2026-10-01"), at("2026-12-01")).times.length, 2);
  assert.deepEqual(recordTimes({ cells: { from: "2026-10-20" }, recurrence: null }, fields, view, ZONE, 0, at("2027-01-01")).times, []);
});

test("bookings at the same moment: exactly one gets the room", async () => {
  const r = await room();
  const others = await Promise.all(Array.from({ length: 6 }, (_, i) => user(`Racer${i}`)));
  for (const u of others) await run("INSERT INTO members VALUES(?,?,?)", wid, u.id, "editor");
  const results = await Promise.allSettled([
    ...others.map((u, i) => plan(u, T + i * 5 * MIN, 60, { room: { id: r } })),
    roomAction(r, "book", { minutes: 60 }, display, T + 7 * MIN),
    roomAction(r, "book", { minutes: 30 }, display, T + 20 * MIN),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  for (const x of results) if (x.status === "rejected") assert.equal((x.reason as { code?: string }).code, "conflict", String(x.reason));
  assert.equal((await slotsOf(r)).length, 1);
});

test("a room as its display reads it: free, busy, the rest of the day", async () => {
  const r = await room();
  await plan(anna, T, 60, { room: { id: r } });
  await plan(ben, T + 2 * HOUR, 30, { room: { id: r } });
  await plan(ben, T + DAY, 30, { room: { id: r } });
  const before = (await roomState(r, T - 20 * MIN, "en"))!;
  assert.deepEqual(before.book, { minutes: [15], maxMinutes: 20 });
  assert.deepEqual([before.status, before.statusUntil, before.current, before.next.length], ["free", T, null, 2]);
  assert.deepEqual([before.capacity, before.equipment, before.guestQr, before.source], [8, ["screen", "camera"], [], "flowplan"]);
  const during = (await roomState(r, T + 5 * MIN, "en"))!;
  assert.deepEqual([during.status, during.statusUntil, during.book], ["busy", T + HOUR, { minutes: [], maxMinutes: 0 }]);
  const { id: bookingId, ...current } = during.current!;
  assert.ok(bookingId);
  // Private: neither field is there, not even empty.
  assert.deepEqual(current, { start: T, end: T + HOUR, private: true, checkin: null, join: { kind: "flowplan", available: false, reason: "no_media_server" }, canEnd: true, canExtend: [15, 30] });
  assert.deepEqual([during.next[0].canEnd, during.next[0].canExtend], [false, []]);
  // Free for the rest of the day: null, though something comes tomorrow.
  const evening = (await roomState(r, T + 3 * HOUR, "en"))!;
  assert.deepEqual([evening.status, evening.statusUntil, evening.next], ["free", null, []]);
  // Tomorrow's booking still limits what fits.
  assert.equal((await roomState(r, T + DAY - 10 * MIN, "en"))!.book.maxMinutes, 10);
  assert.deepEqual(await roomPlan([r, id()], T + 5 * MIN), [{ id: r, name: before.name, capacity: 8, status: "busy", statusUntil: T + HOUR }]);
});

test("title and organizer only when the organizer shows them, never of protected content", async () => {
  const r = await room();
  const hidden = await calendar();
  const rowId = await record(hidden, T, T + HOUR, { title: "Salary talks", link: "https://teams.microsoft.com/l/meetup-join/abc" });
  await book(anna, hidden, rowId, r);
  const current = async () => (await roomState(r, T + MIN, "en"))!.current!;
  const leaks = async () => /Salary|Anna/.test(JSON.stringify([await roomState(r, T + MIN, "en"), await roomPlan([r], T + MIN)]));
  assert.equal(await leaks(), false);
  assert.deepEqual((await current()).join, { kind: "external", available: false });
  // Somebody else may change the room, not open the title.
  await assert.rejects(() => book(ben, hidden, rowId, r, { show: true }), refused(403));
  await book(anna, hidden, rowId, r, { show: true });
  assert.deepEqual([(await current()).private, (await current()).title, (await current()).organizer], [false, "Salary talks", "Anna"]);
  assert.equal((await roomPlan([r], T + MIN))[0].label, "Salary talks");
  // … nor lose it by booking again without saying.
  await book(ben, hidden, rowId, r);
  assert.equal((await current()).private, false);
  // A record only some may see.
  await run("UPDATE rows SET access='private' WHERE id=?", rowId);
  assert.equal(await leaks(), false);
  await run("UPDATE rows SET access='inherit' WHERE id=?", rowId);
  // Below a protected page.
  await run("UPDATE pages SET protected_at=? WHERE id=?", "2026-01-01 00:00:00", hidden);
  assert.equal(await leaks(), false);
  await run("UPDATE pages SET protected_at=NULL WHERE id=?", hidden);
  // In a journal with a PIN.
  const journal = (await act(anna, { action: "page.create", workspaceId: wid, spaceId, title: "Journal", kind: "journal" })).id as string;
  await run("UPDATE pages SET parent_id=? WHERE id=?", journal, hidden);
  await run("INSERT INTO journal_settings(page_id,lock_hash) VALUES(?,'x') ON CONFLICT(page_id) DO UPDATE SET lock_hash='x'", journal);
  assert.equal(await leaks(), false);
  await run("UPDATE pages SET parent_id=NULL WHERE id=?", hidden);
  assert.equal(await leaks(), true);
  // An encrypted space.
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", spaceId);
  try {
    assert.equal(await leaks(), false);
    await assert.rejects(() => book(anna, hidden, rowId, r), refused(409));
  } finally {
    await run("UPDATE spaces SET encrypted=0 WHERE id=?", spaceId);
  }
  // A meeting's, switched on and off by its organizer.
  const m = await plan(anna, T + 3 * HOUR, 60, { title: "Board", room: { id: r, show: true } });
  const at = async () => (await roomState(r, T + 3 * HOUR, "en"))!.current!;
  assert.equal((await at()).title, "Board");
  await act(ben, { action: "scheduling.update", meetingId: m.id, room: { id: r, show: false } });
  assert.equal("title" in (await at()), false);
  await assert.rejects(() => act(ben, { action: "scheduling.update", meetingId: m.id, room: { id: r, show: true } }), refused(403));
});

test("check-in: in time it holds, otherwise the room is free and the organizer hears it", async () => {
  const r = await room({ checkin: true, checkinMin: 10 });
  const m = await plan(anna, T, 60, { room: { id: r }, members: [ben.id] });
  await plan(anna, T + 2 * HOUR, 60, { room: { id: r } });
  const early = (await roomState(r, T - 5 * MIN, "en"))!;
  const booking = early.next[0].id;
  assert.deepEqual(early.next[0].checkin, { required: true, done: false, by: T + 10 * MIN });
  await assert.rejects(() => roomAction(r, "checkin", { booking: early.next[1].id }, display, T - 5 * MIN), refused(409, "not_now"));
  const started = (await roomState(r, T + MIN, "en"))!;
  assert.deepEqual([started.status, started.statusUntil], ["checkin", T + 10 * MIN]);
  // Free from the minute on, before any round has run.
  const over = (await roomState(r, T + 10 * MIN, "en"))!;
  assert.deepEqual([over.status, over.current], ["free", null]);
  await assert.rejects(() => roomAction(r, "checkin", { booking }, display, T + 10 * MIN), refused(409, "not_now"));
  const count = (await notices(anna)).length;
  await roomsRound(T + 10 * MIN + 5000);
  await roomsRound(T + 11 * MIN);
  const told = await notices(anna);
  assert.equal(told.length, count + 1);
  assert.deepEqual([told.at(-1)!.reason, told.at(-1)!.meeting, told.at(-1)!.start], ["checkin", "Sprint planning", String(T)]);
  // The meeting stays, and changing its title does not take the room again.
  await act(anna, { action: "scheduling.update", meetingId: m.id, title: "Renamed" });
  assert.equal((await roomState(r, T + 11 * MIN, "en"))!.status, "free");
  await roomAction(r, "book", { minutes: 30 }, display, T + 12 * MIN);
  const spontaneous = (await roomState(r, T + 13 * MIN, "en"))!;
  assert.deepEqual([spontaneous.status, spontaneous.current!.checkin!.done, spontaneous.current!.private], ["busy", true, true]);
  // The second: checked in at the display, then it stays.
  const second = (await roomState(r, T + 2 * HOUR, "en"))!.current!.id;
  await roomAction(r, "checkin", { booking: second }, display, T + 2 * HOUR + MIN);
  await roomAction(r, "checkin", { booking: second }, display, T + 2 * HOUR + 2 * MIN);
  await roomsRound(T + 2 * HOUR + 20 * MIN);
  assert.equal((await roomState(r, T + 2 * HOUR + 20 * MIN, "en"))!.status, "busy");
});

test("checking in from the app: those invited may, others do not even learn of it", async () => {
  const r = await room({ checkin: true });
  await plan(anna, T, 60, { room: { id: r }, members: [ben.id] });
  const slot = (await one<{ id: string }>("SELECT id FROM room_slots WHERE room_id=?", r))!.id;
  await assert.rejects(() => checkIn(olaf, { id: slot }, T), refused(404));
  await checkIn(ben, { id: slot }, T);
  assert.equal((await roomState(r, T + 30 * MIN, "en"))!.status, "busy");
});
test("checking in at a record: its organizer and whoever may change it, not everybody who reads it", async () => {
  const r = await room({ checkin: true });
  const pageId = await calendar();
  const rowId = await record(pageId, T, T + HOUR);
  await book(anna, pageId, rowId, r);
  const slot = (await one<{ id: string }>("SELECT id FROM room_slots WHERE room_id=?", r))!.id;
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, ben.id);
  await assert.rejects(() => checkIn(ben, { id: slot }, T), refused(403));
  assert.equal((await recordRoom(ben, { pageId, rowId }, T)).room!.checkin, null);
  assert.equal((await recordRoom(anna, { pageId, rowId }, T)).room!.checkin!.id, slot);
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, ben.id);
  await checkIn(ben, { id: slot }, T);
});

test("at the display: book, extend and end, with the exact refusals", async () => {
  const r = await room({ spontaneousMax: 60 });
  await plan(anna, T + 90 * MIN, 30, { room: { id: r } });
  await assert.rejects(() => roomAction(r, "book", { minutes: 45 }, display, T), refused(400));
  await assert.rejects(() => roomAction(id(), "book", { minutes: 15 }, display, T), refused(404));
  await roomAction(r, "book", { minutes: 30 }, display, T + 20_000);
  const first = (await roomState(r, T + MIN, "en"))!.current!;
  assert.deepEqual([first.end, first.canExtend, first.private], [T + 30 * MIN, [15, 30], true]);
  await assert.rejects(() => roomAction(r, "book", { minutes: 15 }, display, T + 2 * MIN), refused(409, "conflict"));
  await roomAction(r, "extend", { booking: first.id, minutes: 15 }, display, T + 5 * MIN);
  // The longest spontaneous booking.
  await assert.rejects(() => roomAction(r, "extend", { booking: first.id, minutes: 30 }, display, T + 5 * MIN), refused(403, "not_allowed"));
  await roomAction(r, "end", { booking: first.id }, display, T + 10 * MIN);
  for (const action of ["end", "extend", "checkin"] as const) await assert.rejects(() => roomAction(r, action, { booking: first.id, minutes: 15 }, display, T + 11 * MIN), refused(409, "not_now"));
  assert.equal((await roomState(r, T + 10 * MIN, "en"))!.status, "free");
  // Anna's meeting: not before it runs; extended into the next one is a conflict.
  await plan(ben, T + 130 * MIN, 30, { room: { id: r } });
  const next = (await roomState(r, T + 80 * MIN, "en"))!.next[0];
  await assert.rejects(() => roomAction(r, "end", { booking: next.id }, display, T + 80 * MIN), refused(409, "not_now"));
  const running = (await roomState(r, T + 100 * MIN, "en"))!.current!;
  assert.deepEqual(running.canExtend, []);
  await assert.rejects(() => roomAction(r, "extend", { booking: running.id, minutes: 15 }, display, T + 100 * MIN), refused(409, "conflict"));
  await roomAction(r, "end", { booking: running.id }, display, T + 100 * MIN);
  // Ended early stays ended when the meeting is edited afterwards.
  const m = (await one<{ id: string }>("SELECT meeting_id AS id FROM room_bookings b JOIN room_slots s ON s.booking_id=b.id WHERE s.id=?", running.id))!.id;
  await act(anna, { action: "scheduling.update", meetingId: m, title: "Afterwards" });
  assert.equal((await roomState(r, T + 101 * MIN, "en"))!.status, "free");
  const none = await room({ spontaneousMax: 0 });
  await assert.rejects(() => roomAction(none, "book", { minutes: 15 }, display, T), refused(403, "not_allowed"));
  assert.deepEqual((await roomState(none, T, "en"))!.book, { minutes: [], maxMinutes: 0 });
});

test("joining: a Flowplan call that waits for its start, with a media server", async () => {
  const r = await room();
  const m = await plan(anna, T, 60, { room: { id: r } });
  Object.assign(process.env, { LIVEKIT_URL: "wss://livekit.example.test", LIVEKIT_API_KEY: "key", LIVEKIT_API_SECRET: "secret-secret-secret-secret-secret" });
  try {
    const join = async () => (await roomState(r, T, "en"))!.current!.join;
    assert.deepEqual(await join(), { kind: "flowplan", available: false, reason: "not_started" });
    const { joinCall } = await import("../modules/calls/store");
    await joinCall(anna, { kind: "meeting", id: m.id }, id());
    assert.deepEqual(await join(), { kind: "flowplan", available: true });
    await run("UPDATE calls SET media_route='plan' WHERE context_id=?", m.id);
    assert.deepEqual(await join(), { kind: "flowplan", available: false, reason: "no_media_server" });
  } finally {
    for (const name of Object.keys(process.env)) if (name.startsWith("LIVEKIT_")) delete process.env[name];
  }
});

test("invitations name the room", async () => {
  await flushMailQueue(Date.now() + 1000);
  sent.length = 0;
  const r = await room({ name: "Elbe, 3rd floor" });
  await plan(anna, T, 60, { room: { id: r }, members: [ben.id] });
  await flushMailQueue(Date.now() + 1000);
  const mail = sent.find((m) => m.to === ben.email)!;
  assert.match(mail.text, /Elbe, 3rd floor/);
  assert.match(mail.icalEvent!.content.replace(/\r\n /g, ""), /LOCATION:Elbe\\, 3rd floor/);
});

test("a poll holds nothing until its time is settled", async () => {
  const r = await room();
  const m = await plan(anna, T, 60, { room: { id: r }, poll: [local(T), local(T + DAY)] });
  assert.deepEqual(await slotsOf(r), []);
  await act(anna, { action: "scheduling.decide", meetingId: m.id, slotId: m.poll[1].id });
  assert.deepEqual(await slotsOf(r), [[T + DAY, T + DAY + HOUR, "booked"]]);
});

test("the round forgets what is long past and gone", async () => {
  const r = await room();
  await roomAction(r, "book", { minutes: 15 }, display, Date.now());
  const pageId = await calendar();
  const rowId = await record(pageId, T, T + HOUR);
  await book(anna, pageId, rowId, r);
  await run("DELETE FROM rows WHERE id=?", rowId);
  await roomsRound(Date.now() + 200 * DAY);
  assert.equal(await one("SELECT 1 FROM room_bookings WHERE room_id=?", r), undefined);
});
