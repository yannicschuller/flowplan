// External calendars of meeting rooms (#1472, modules/rooms/external.ts) against
// local servers: an iCal link and a CalDAV account (tests/caldav-server.test-utils.ts).
// What holds the room – series with exceptions, whole days, other time zones,
// moved and deleted events –, who wins when both want it and who hears of it,
// Flowplan's bookings in the other calendar, what a calendar that fails leaves
// behind, refused addresses, and that titles, addresses and passwords stay
// where they belong. Runs on SQLite and, with DATABASE_URL, on PostgreSQL.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { tcpAddress } from "./helpers/tcp-address";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-room-calendars-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
delete process.env.FLOWPLAN_CALDAV_ALLOWED_HOSTS;
const { id, run, one, all } = await import("../modules/platform/db");
const { command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { roomState, roomPlan, roomAction } = await import("../modules/rooms/index");
const { availability, listRooms, roomDay } = await import("../modules/rooms/book");
const { meetingRoom } = await import("../modules/rooms/book");
const { adminRooms, changeRooms } = await import("../modules/rooms/admin");
const { changeRoomCalendar, roomCalendarsRound } = await import("../modules/rooms/external");
const { oneAfterAnother } = await import("../modules/rooms/external-store");
const { roomsRound } = await import("../modules/rooms/round");
const { calendarSyncTesting } = await import("../modules/calendar/calendar-sync");
const { feedOccurrences } = await import("../modules/calendar/ical-event");
const { WINDOWS_ZONES, windowsZone } = await import("../modules/calendar/windows-zones");
const { CalDavMock } = await import("./caldav-server.test-utils");
calendarSyncTesting({ sleep: async () => {} });

const MIN = 60_000,
  HOUR = 60 * MIN,
  DAY = 24 * HOUR,
  ZONE = "Europe/Berlin";
const base = Temporal.Now.zonedDateTimeISO(ZONE).add({ days: 14 }).with({ hour: 10, minute: 0, second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 });
const T = base.epochMilliseconds;
const local = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(ZONE).toPlainDateTime().toString({ smallestUnit: "minute" });
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, "") + "Z";
const stamp = (z: Temporal.ZonedDateTime) => z.toPlainDateTime().toString({ smallestUnit: "second" }).replace(/[-:]/g, "");
const day = (z: Temporal.ZonedDateTime) => z.toPlainDate().toString().replace(/-/g, "");
const ics = (...events: string[][]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");
const event = (uid: string, start: number, end: number, ...more: string[]) => [`UID:${uid}`, `DTSTART:${utc(start)}`, `DTEND:${utc(end)}`, ...more];

async function user(name: string, admin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,'de')", uid, uid, name, `${name.toLowerCase()}@example.com`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.com`, groups: [], isAdmin: admin, disabled: 0, created_at: "" };
}
const anna = await user("Anna", true),
  ben = await user("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const act = async (who: Identity, body: JsonMembers): Promise<any> => await command(who, body);
await act(anna, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "calls"] });
const madeId = z.object({ id: z.string() });
const plan = async (who: Identity, start: number, minutes: number, extra: JsonMembers = {}) =>
  ({ meeting: madeId.parse(await act(who, { action: "scheduling.create", workspaceId: wid, title: "Sprint planning", start: local(start), timeZone: ZONE, duration: minutes, ...extra })) });
async function room(over: JsonMembers = {}) {
  const name = `Room ${id().slice(0, 6)}`;
  const answer = await changeRooms(anna, { action: "create", room: { name, capacity: 8, timeZone: ZONE, ...over } });
  return answer.rooms.find((r) => r.name === name)!.id;
}
const refused = (status: number, text?: RegExp) => (e: { status?: number; message?: string }) => {
  assert.equal(e.status, status, String(e.message));
  if (text) assert.match(String(e.message), text);
  return true;
};
const status = async (roomId: string, now = Date.now()) => (await adminRooms(anna, now)).rooms.find((r) => r.id === roomId)!.calendar;
const busy = async (roomId: string, from: number, to: number) => {
  const r = (await roomDay(anna, { workspaceId: wid, from, to })).rooms.find((x) => x.id === roomId)!;
  return r.busy.map((b) => [(b.start - from) / MIN, (b.end - from) / MIN]);
};
const notices = async (who: Identity) => (await all<{ params: string }>("SELECT params FROM notifications WHERE user_id=? AND subtype='room_released' ORDER BY created_at,seq", who.id)).map((n): Record<string, string> => JSON.parse(n.params));
const display = { displayId: "d1", displayName: "Door" };
// The next poll, whatever the pause.
const again = async (roomId: string, now?: number) => {
  await run("UPDATE room_calendars SET next_at=0 WHERE room_id=?", roomId);
  await roomCalendarsRound(now);
};

// A web server for iCal links: path → answer.
const feeds = new Map<string, { status?: number; body?: string; location?: string }>();
let asked = 0;
const web = createServer((req, res) => {
  asked++;
  const f = feeds.get((req.url || "").split("?")[0]);
  if (!f) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(f.status ?? 200, { "content-type": "text/calendar", ...(!!f.location && { location: f.location }) }).end(f.body ?? "");
});
await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
const webOrigin = `http://127.0.0.1:${tcpAddress(web.address()).port}`;
const username = `room${randomBytes(3).toString("hex")}`;
const password = randomBytes(18).toString("base64url");
const mock = new CalDavMock(username, password);
await mock.start();
after(async () => {
  await mock.stop();
  await new Promise((r) => web.close(r));
});
const logged: string[] = [];
console.error = (...args) => {
  logged.push(args.map(String).join(" "));
  if (process.env.SHOW_ERRORS) console.log(...args);
};

let feedCount = 0;
async function feedRoom(body: string, options: JsonMembers = {}, over: JsonMembers = {}) {
  const path = `/feed${++feedCount}.ics`;
  feeds.set(path, { body });
  const roomId = await room(over);
  await changeRoomCalendar(anna, { action: "connect", room: roomId, kind: "ics", url: `${webOrigin}${path}?token=hush${feedCount}`, ...options });
  return { roomId, path };
}
let calendars = 0;
async function davRoom(options: JsonMembers = {}, seed: (calendar: string) => void = () => {}, over: JsonMembers = {}) {
  const calendar = `room${++calendars}`;
  mock.addCalendar(calendar, { name: `Raum ${calendars}` });
  seed(calendar);
  const roomId = await room(over);
  await changeRoomCalendar(anna, { action: "connect", room: roomId, kind: "caldav", url: mock.origin, username, password, calendar: mock.calendarUrl(calendar), ...options });
  return { roomId, calendar };
}
const there = (calendar: string) => [...mock.calendars.get(calendar)!.events.values()].map((e) => e.ics.replace(/\r\n[ \t]/g, ""));
const field = (text: string, name: string) => new RegExp(`^${name}[^:]*:(.*)$`, "m").exec(text)?.[1].trim();

test("a feed: each event on its own, series with exceptions, Windows zones", () => {
  const zoned = (uid: string, ...more: string[]) => [`UID:${uid}`, "DTSTART;TZID=W. Europe Standard Time:20270104T100000", "DTEND;TZID=W. Europe Standard Time:20270104T110000", ...more];
  const from = Temporal.Instant.from("2027-01-01T00:00:00Z"),
    to = Temporal.Instant.from("2027-02-01T00:00:00Z");
  const parts = feedOccurrences(
    ics(
      zoned("a", "RRULE:FREQ=WEEKLY;COUNT=4", "EXDATE;TZID=W. Europe Standard Time:20270111T100000"),
      ["UID:b", "DTSTART:20270105T080000Z", "DTEND:20270105T090000Z"],
      ["UID:a", "RECURRENCE-ID;TZID=W. Europe Standard Time:20270118T100000", "DTSTART;TZID=W. Europe Standard Time:20270119T150000", "DTEND;TZID=W. Europe Standard Time:20270119T160000"],
      // One UID for several dates: both count.
      ["UID:c", "DTSTART:20270106T080000Z", "DTEND:20270106T090000Z"],
      ["UID:c", "DTSTART:20270107T080000Z", "DTEND:20270107T090000Z"],
      zoned("d", "RRULE:FREQ=SECONDLY"),
    ),
    "America/New_York",
    { from, to },
  );
  assert.deepEqual(parts.map((p) => p!.occurrences.map((o) => o.start)), [["2027-01-04T09:00Z", "2027-01-19T14:00Z", "2027-01-25T09:00Z"], ["2027-01-05T08:00Z"], ["2027-01-06T08:00Z"], ["2027-01-07T08:00Z"], []]);
  assert.ok(parts[4]!.unsupported);
  for (const [name, zone] of Object.entries(WINDOWS_ZONES)) assert.doesNotThrow(() => new Intl.DateTimeFormat("en", { timeZone: zone }), `${name} → ${zone}`);
  assert.equal(windowsZone("pacific standard time"), "America/Los_Angeles");
});

test("one holder at a time: overlapping events follow each other", () => {
  const t = (start: number, end: number, title = "") => ({ start, end, title, organizer: null });
  assert.deepEqual(oneAfterAnother([t(5, 8, "c"), t(0, 6, "a"), t(1, 2, "b"), t(8, 9, "d")]), [t(0, 6, "a"), t(6, 8, "c"), t(8, 9, "d")]);
});

test("an iCal link holds the room: zones, whole days, free, cancelled, private", async () => {
  const from = base.startOfDay();
  const { roomId, path } = await feedRoom(
    ics(
      event("one", T, T + HOUR, "SUMMARY:Board", "ORGANIZER;CN=Clara Rot:mailto:clara@example.org"),
      ["UID:ny", `DTSTART;TZID=Eastern Standard Time:${stamp(base.add({ hours: 4 }).withTimeZone("America/New_York"))}`, "DURATION:PT30M", "SUMMARY:Call"],
      event("free", T + 2 * HOUR, T + 3 * HOUR, "TRANSP:TRANSPARENT"),
      event("off", T + 3 * HOUR, T + 4 * HOUR, "STATUS:CANCELLED"),
      ["UID:day", `DTSTART;VALUE=DATE:${day(base.add({ days: 1 }))}`, `DTEND;VALUE=DATE:${day(base.add({ days: 2 }))}`, "SUMMARY:Umbau"],
    ),
  );
  assert.deepEqual(await busy(roomId, from.epochMilliseconds, from.epochMilliseconds + DAY), [[600, 660], [840, 870]]);
  const next = from.add({ days: 1 });
  assert.deepEqual(await busy(roomId, next.epochMilliseconds, next.epochMilliseconds + DAY), [[0, (next.add({ days: 1 }).epochMilliseconds - next.epochMilliseconds) / MIN]]);
  const c = (await status(roomId))!;
  assert.deepEqual([c.kind, c.writes, c.showDetails, c.error, c.skipped, c.staleSince], ["ics", false, false, null, 0, null]);
  assert.equal((await adminRooms(anna)).rooms.find((r) => r.id === roomId)!.source, "external");
  // Taken in the choice, and a meeting then is refused.
  const free = await availability(anna, { workspaceId: wid, start: local(T), timeZone: ZONE, duration: 30 });
  assert.equal(free.rooms.find((r) => r.id === roomId)!.taken, 1);
  assert.deepEqual((await listRooms(anna, wid)).rooms.find((r) => r.id === roomId)!.external, { staleSince: null });
  await assert.rejects(plan(anna, T + 30 * MIN, 60, { room: { id: roomId } }), refused(409));
  assert.ok((await plan(anna, T + HOUR, 60, { room: { id: roomId } })).meeting);
  // At the display: busy without a word, nothing to end or to extend.
  const now = T + 5 * MIN;
  const shown = (await roomState(roomId, now, "en"))!;
  assert.equal(shown.source, "external");
  assert.equal(shown.status, "busy");
  assert.deepEqual({ ...shown.current, id: "" }, { id: "", start: T, end: T + HOUR, private: true, checkin: null, join: null, canEnd: false, canExtend: [] });
  await assert.rejects(roomAction(roomId, "end", { booking: shown.current!.id }, display, now), refused(403));
  await assert.rejects(roomAction(roomId, "extend", { booking: shown.current!.id, minutes: 15 }, display, now), refused(403));
  await assert.rejects(roomAction(roomId, "book", { minutes: 15 }, display, now), refused(409));
  // Nothing of the event is kept while the room may not show it.
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM room_slots WHERE room_id=? AND (title IS NOT NULL OR organizer IS NOT NULL)", roomId))!.n), 0);

  // Allowed: title and organizer, but of a private event only its time.
  feeds.set(path, { body: ics(event("one", T, T + HOUR, "SUMMARY:Board", "ORGANIZER;CN=Clara Rot:mailto:clara@example.org"), event("p", T + 90 * MIN + HOUR, T + 3 * HOUR, "SUMMARY:Arzt", "CLASS:PRIVATE"), event("m", T + 4 * HOUR, T + 5 * HOUR, "SUMMARY:Mail", "ORGANIZER;CN=x@example.org:mailto:x@example.org")) });
  await changeRoomCalendar(anna, { action: "update", room: roomId, writes: true, showDetails: true });
  await roomCalendarsRound();
  const open = (await roomState(roomId, now, "en"))!;
  assert.deepEqual([open.current!.private, open.current!.title, open.current!.organizer], [false, "Board", "Clara Rot"]);
  assert.deepEqual(open.next.map((b) => [b.private, b.title, b.organizer]).slice(1), [[true, undefined, undefined], [false, "Mail", undefined]]);
  assert.equal((await roomPlan([roomId], now, "en"))[0].label, "Board");
  assert.equal((await status(roomId))!.writes, false, "a feed is never written to");
  await changeRoomCalendar(anna, { action: "update", room: roomId, writes: false, showDetails: false });
  assert.equal((await roomState(roomId, now, "en"))!.current!.title, undefined, "gone at once");
  // The secret address appears nowhere.
  assert.doesNotMatch(JSON.stringify(await adminRooms(anna)), /hush|feed\d/);
  assert.doesNotMatch((await one<{ secret: string }>("SELECT secret FROM room_calendars WHERE room_id=?", roomId))!.secret, /hush/);
});

test("the external calendar wins, the organizer and the administrators hear of it", async () => {
  const { roomId, path } = await feedRoom(ics());
  const before = (await notices(ben)).length;
  const { meeting } = await plan(ben, T, 60, { room: { id: roomId }, rule: { freq: "weekly", interval: 1, count: 3 } });
  const week = base.add({ days: 7 }).epochMilliseconds;
  feeds.set(path, { body: ics(event("x", week + 30 * MIN, week + 2 * HOUR)) });
  await again(roomId);
  assert.deepEqual((await meetingRoom(ben, meeting.id, Date.now()))!.without, [week]);
  const told = (await notices(ben)).slice(before);
  assert.equal(told.length, 1);
  assert.equal(told[0].reason, "external");
  const c = (await status(roomId))!;
  assert.deepEqual(c.conflicts, [{ start: week, end: week + HOUR, organizer: "Ben", running: false }]);
  assert.deepEqual(await busy(roomId, week, week + 3 * HOUR), [[30, 120]]);
  // Read again without a change: told once.
  await again(roomId);
  assert.equal((await notices(ben)).length, before + 1);
  // Gone there: the meeting has the room again.
  feeds.set(path, { body: ics(event("other", week + 5 * HOUR, week + 6 * HOUR)) });
  await again(roomId);
  assert.deepEqual((await meetingRoom(ben, meeting.id, Date.now()))!.without, []);
  assert.deepEqual((await status(roomId))!.conflicts, []);
  assert.deepEqual(await busy(roomId, week, week + 3 * HOUR), [[0, 60]]);
  // Moved into it again, and moved away.
  feeds.set(path, { body: ics(event("other", week, week + HOUR)) });
  await again(roomId);
  assert.deepEqual((await meetingRoom(ben, meeting.id, Date.now()))!.without, [week]);
  feeds.set(path, { body: ics(event("other", week + HOUR, week + 2 * HOUR)) });
  await again(roomId);
  assert.deepEqual((await meetingRoom(ben, meeting.id, Date.now()))!.without, []);
});

test("a booking that is running keeps the room to its end", async () => {
  const { roomId, path } = await feedRoom(ics());
  const before = (await notices(ben)).length;
  const { meeting } = await plan(ben, T, 60, { room: { id: roomId } });
  const now = T + 10 * MIN;
  feeds.set(path, { body: ics(event("x", T + 30 * MIN, T + 2 * HOUR)) });
  await again(roomId, now);
  assert.deepEqual((await meetingRoom(ben, meeting.id, now))!.without, []);
  const s = (await roomState(roomId, now, "en"))!;
  assert.deepEqual([s.current!.end, s.current!.canExtend], [T + HOUR, []]);
  assert.deepEqual((await notices(ben)).slice(before).map((n) => n.reason), ["overlap"]);
  assert.deepEqual((await status(roomId, now))!.conflicts.map((c) => c.running), [true]);
  // An external event ends early, or goes on after it was over.
  feeds.set(path, { body: ics(event("x", T + 30 * MIN, T + 90 * MIN)) });
  await again(roomId, T + 80 * MIN);
  assert.equal((await roomState(roomId, T + 95 * MIN, "en"))!.status, "free");
  feeds.set(path, { body: ics(event("x", T + 30 * MIN, T + 3 * HOUR)) });
  await again(roomId, T + 100 * MIN);
  assert.equal((await roomState(roomId, T + 100 * MIN, "en"))!.statusUntil, T + 3 * HOUR);
});

test("a meeting the room's calendar holds as well is no conflict", async () => {
  const { roomId, path } = await feedRoom(ics());
  const { meeting } = await plan(ben, T, 60, { room: { id: roomId } });
  const uid = (await one<{ uid: string }>("SELECT uid FROM sched_meetings WHERE id=?", meeting.id))!.uid;
  feeds.set(path, { body: ics(event(uid, T, T + HOUR)) });
  await again(roomId);
  assert.deepEqual((await meetingRoom(ben, meeting.id, Date.now()))!.without, []);
  assert.deepEqual((await status(roomId))!.conflicts, []);
});

test("a calendar that fails: its last times stay, the pauses grow, it is said", async () => {
  const { roomId, path } = await feedRoom(ics(event("a", T, T + HOUR)));
  const held = async () => await busy(roomId, T, T + 2 * HOUR);
  const start = Date.now();
  const fails: [{ status?: number; body?: string }, string][] = [
    [{ status: 500 }, "unreachable"],
    [{ status: 404 }, "gone"],
    [{ status: 403 }, "forbidden"],
    [{ body: "<html>Anmelden</html>" }, "not_calendar"],
    // Cut off in the middle: not taken for a calendar without events.
    [{ body: "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a\r\n" }, "not_calendar"],
    [{ body: `BEGIN:VCALENDAR\r\nX-A:${"a".repeat(8_100_000)}\r\nEND:VCALENDAR` }, "too_large"],
  ];
  for (const [answer, error] of fails) {
    feeds.set(path, answer);
    await again(roomId, start);
    assert.equal((await status(roomId))!.error, error);
    assert.deepEqual(await held(), [[0, 60]]);
  }
  const row = (await one<{ failures: number; next_at: number }>("SELECT failures,next_at FROM room_calendars WHERE room_id=?", roomId))!;
  assert.equal(Number(row.failures), fails.length);
  assert.equal(Number(row.next_at) - start, 60 * MIN);
  await roomCalendarsRound(start + 30 * MIN);
  assert.equal(Number((await one<{ failures: number }>("SELECT failures FROM room_calendars WHERE room_id=?", roomId))!.failures), fails.length, "not before its time");
  // For a while: shown to administrators and to whoever chooses the room.
  const later = start + 2 * HOUR;
  assert.ok((await status(roomId, later))!.staleSince);
  const free = await availability(anna, { workspaceId: wid, start: local(T), timeZone: ZONE, duration: 30 }, later);
  assert.ok(free.rooms.find((r) => r.id === roomId)!.external!.staleSince);
  feeds.set(path, { body: ics() });
  await again(roomId, later);
  assert.deepEqual([(await status(roomId, later))!.error, (await status(roomId, later))!.staleSince], [null, null]);
  assert.deepEqual(await held(), []);
  assert.ok(logged.some((l) => l.includes("Room calendar")));
});

test("a series Flowplan cannot repeat is said, never taken for free in silence", async () => {
  const { roomId } = await feedRoom(ics(event("s", T, T + HOUR, "RRULE:FREQ=HOURLY;BYSECOND=5"), event("ok", T, T + HOUR)));
  assert.equal((await status(roomId))!.skipped, 1);
  assert.deepEqual(await busy(roomId, T, T + 2 * HOUR), [[0, 60]]);
});

test("refused addresses: internal ones, redirects to them, other schemes; only administrators", async () => {
  const roomId = await room();
  const connect = (url: string, who = anna) => changeRoomCalendar(who, { action: "connect", room: roomId, kind: "ics", url });
  delete process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE;
  try {
    const n = asked;
    await assert.rejects(connect(`${webOrigin}/x.ics`), refused(400));
    await assert.rejects(connect("https://127.0.0.1/x.ics"), refused(400, /nicht erlaubt/));
    await assert.rejects(connect("https://localhost/x.ics"), (e: { status: number }) => e.status >= 400);
    await assert.rejects(connect("file:///etc/passwd"), refused(400));
    await assert.rejects(connect("https://user:pass@example.org/x.ics"), refused(400));
    await assert.rejects(changeRoomCalendar(anna, { action: "test", kind: "caldav", url: mock.origin, username, password }), refused(400));
    assert.equal(asked, n, "nothing was asked");
    // One that is connected and now leads inside.
    const { roomId: moved, path } = await (async () => {
      process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
      return await feedRoom(ics(event("a", T, T + HOUR)));
    })();
    feeds.set(path, { status: 302, location: "ftp://127.0.0.1/secret" });
    await again(moved);
    assert.equal((await status(moved))!.error, "address");
    delete process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE;
    await again(moved);
    assert.equal((await status(moved))!.error, "address");
    assert.deepEqual(await busy(moved, T, T + HOUR), [[0, 60]]);
  } finally {
    process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
  }
  feeds.set("/hop.ics", { status: 302, location: `${webOrigin}/there.ics` });
  feeds.set("/there.ics", { body: ics() });
  await connect(`${webOrigin}/hop.ics`);
  await assert.rejects(connect(`${webOrigin}/there.ics`, ben), refused(403));
  await assert.rejects(connect(`${webOrigin}/there.ics`, { ...anna, apiScope: "write" }), refused(403));
  await assert.rejects(changeRoomCalendar(anna, { action: "disconnect", room: id() }), refused(404));
});

test("CalDAV: find the calendars, wrong credentials, read only", async () => {
  const found = z.object({ calendars: z.array(z.object({ name: z.string(), writable: z.boolean() })) }).parse(await changeRoomCalendar(anna, { action: "test", kind: "caldav", url: mock.origin, username, password }));
  assert.deepEqual(found.calendars.slice(0, 2).map((c) => [c.name, c.writable]), [["Arbeit", true], ["Geteilt (nur lesen)", false]]);
  await assert.rejects(changeRoomCalendar(anna, { action: "test", kind: "caldav", url: mock.origin, username, password: "wrong" }), refused(409, /abgelehnt/));
  const roomId = await room();
  const connect = (calendar: string, writes: boolean) => changeRoomCalendar(anna, { action: "connect", room: roomId, kind: "caldav", url: mock.origin, username, password, calendar, writes });
  await assert.rejects(connect(mock.calendarUrl("shared"), true), refused(400));
  await assert.rejects(connect("https://elsewhere.example/cal/", false), refused(400));
  await connect(mock.calendarUrl("shared"), false);
  assert.equal((await status(roomId))!.label, "Geteilt (nur lesen)");
  // The password changed there.
  const { roomId: other, calendar } = await davRoom({}, (c) => mock.putEvent(c, "a.ics", ics(event("a", T, T + HOUR))));
  mock.password = randomBytes(12).toString("hex");
  await again(other);
  assert.equal((await status(other))!.error, "auth");
  assert.deepEqual(await busy(other, T, T + HOUR), [[0, 60]]);
  // The new one, the same calendar: nothing starts over.
  const row = await one<{ id: string }>("SELECT id FROM room_calendars WHERE room_id=?", other);
  await changeRoomCalendar(anna, { action: "connect", room: other, kind: "caldav", url: mock.origin, username, password: mock.password, calendar: mock.calendarUrl(calendar) });
  assert.deepEqual(await one("SELECT id FROM room_calendars WHERE room_id=? AND closing=0", other), row);
  assert.equal((await status(other))!.error, null);
  mock.password = password;
  assert.ok(!logged.join("\n").includes(password));
  assert.doesNotMatch(JSON.stringify(await adminRooms(anna)), new RegExp(`${password}|${username}`));
});

test("CalDAV: Flowplan's bookings are there, follow their event and hold nothing twice", async () => {
  const { roomId, calendar } = await davRoom();
  const { meeting } = await plan(anna, T, 60, { title: "Geheimes Projekt", room: { id: roomId } });
  const shown = (await plan(anna, T + 2 * HOUR, 30, { title: "Offene Runde", room: { id: roomId, show: true } })).meeting;
  await roomCalendarsRound();
  let list = there(calendar).sort((a, b) => field(a, "DTSTART")!.localeCompare(field(b, "DTSTART")!));
  assert.deepEqual(list.map((e) => [field(e, "DTSTART"), field(e, "DTEND"), field(e, "SUMMARY")]), [
    [utc(T), utc(T + HOUR), "Belegt"],
    [utc(T + 2 * HOUR), utc(T + 2 * HOUR + 30 * MIN), "Offene Runde · Anna"],
  ]);
  assert.doesNotMatch(list.join(""), /Geheimes|example\.com/);
  // Reading them back changes nothing, neither here nor there.
  const writes = () => mock.requests.filter((r) => r.method === "PUT" || r.method === "DELETE").length;
  const n = writes();
  await again(roomId);
  await again(roomId);
  assert.equal(writes(), n);
  assert.deepEqual((await meetingRoom(anna, meeting.id, Date.now()))!.without, []);
  assert.deepEqual((await status(roomId))!.conflicts, []);
  // Moved, renamed, given back.
  await act(anna, { action: "scheduling.update", meetingId: meeting.id, start: local(T + 4 * HOUR), timeZone: ZONE, duration: 45 });
  await act(anna, { action: "scheduling.update", meetingId: shown.id, title: "Neue Runde" });
  await again(roomId);
  list = there(calendar).sort((a, b) => field(a, "DTSTART")!.localeCompare(field(b, "DTSTART")!));
  assert.deepEqual(list.map((e) => [field(e, "DTSTART"), field(e, "SUMMARY")]), [[utc(T + 2 * HOUR), "Neue Runde · Anna"], [utc(T + 4 * HOUR), "Belegt"]]);
  await act(anna, { action: "scheduling.cancel", meetingId: meeting.id });
  await roomCalendarsRound();
  assert.equal(there(calendar).length, 1);
  // Changed or deleted there: Flowplan's bookings are changed in Flowplan.
  const file = [...mock.calendars.get(calendar)!.events.keys()][0];
  mock.putEvent(calendar, file, there(calendar)[0].replace(utc(T + 2 * HOUR), utc(T + HOUR)));
  await again(roomId);
  assert.equal(field(there(calendar)[0], "DTSTART"), utc(T + 2 * HOUR));
  for (let i = 0; i < 6; i++) {
    mock.deleteEvent(calendar, file);
    await again(roomId);
  }
  assert.equal(there(calendar).length, 0, "not for ever");
  assert.equal((await status(roomId))!.unwritten, 1);
  const quiet = writes();
  await again(roomId);
  assert.equal(writes(), quiet);
  // Ended early at the display: used until then.
  const now = T + 6 * HOUR;
  await roomAction(roomId, "book", { minutes: 60 }, display, now);
  await roomCalendarsRound(now);
  assert.equal(there(calendar).length, 1);
  await roomAction(roomId, "end", { booking: (await roomState(roomId, now, "en"))!.current!.id }, display, now + 20 * MIN);
  await again(roomId, now + 20 * MIN);
  assert.deepEqual([field(there(calendar)[0], "DTSTART"), field(there(calendar)[0], "DTEND")], [utc(now), utc(now + 20 * MIN)]);
});

test("CalDAV: somebody there was faster", async () => {
  const { roomId, calendar } = await davRoom();
  const before = (await notices(ben)).length;
  const { meeting } = await plan(ben, T, 60, { room: { id: roomId } });
  // Between Flowplan's booking and its next look at the calendar.
  mock.putEvent(calendar, "clara.ics", ics(event("clara", T + 15 * MIN, T + 45 * MIN)));
  await roomCalendarsRound();
  assert.equal(there(calendar).length, 1, "the booking never got there");
  assert.deepEqual((await meetingRoom(ben, meeting.id, Date.now()))!.without, [T]);
  assert.equal((await notices(ben)).length, before + 1);
  // While Flowplan writes: seen in the round after it, and taken out again.
  const second = (await plan(ben, T + 5 * HOUR, 60, { room: { id: roomId } })).meeting;
  let once = true;
  mock.options.beforeWrite = (method, cal) => {
    if (method !== "PUT" || cal !== calendar || !once) return;
    once = false;
    mock.putEvent(calendar, "dora.ics", ics(event("dora", T + 5 * HOUR, T + 6 * HOUR)));
  };
  try {
    await roomCalendarsRound();
    assert.equal(there(calendar).length, 3);
    await roomCalendarsRound(Date.now() + 16_000);
    assert.equal(there(calendar).length, 2);
    assert.deepEqual((await meetingRoom(ben, second.id, Date.now()))!.without, [T + 5 * HOUR]);
  } finally {
    delete mock.options.beforeWrite;
  }
});

test("CalDAV: series there, ctag, servers without etags or that refuse to write", async () => {
  const { roomId, calendar } = await davRoom({}, (c) =>
    mock.putEvent(
      c,
      "s.ics",
      ics(
        ["UID:s", `DTSTART;TZID=${ZONE}:${stamp(base)}`, "DURATION:PT1H", "RRULE:FREQ=DAILY;COUNT=3", `EXDATE;TZID=${ZONE}:${stamp(base.add({ days: 1 }))}`],
        ["UID:s", `RECURRENCE-ID;TZID=${ZONE}:${stamp(base.add({ days: 2 }))}`, `DTSTART;TZID=${ZONE}:${stamp(base.add({ days: 2, hours: 3 }))}`, "DURATION:PT30M"],
      ),
    ),
  );
  const on = async (n: number) => {
    const from = base.startOfDay().add({ days: n }).epochMilliseconds;
    return (await busy(roomId, from, from + 23 * HOUR)).map(([a, b]) => [a % 1440, b - a]);
  };
  assert.equal((await on(0)).length, 1);
  assert.equal((await on(1)).length, 0);
  assert.deepEqual((await on(2)).map((x) => x[1]), [30]);
  // Unchanged: only its state is asked for.
  await again(roomId);
  mock.requests.length = 0;
  await again(roomId);
  assert.deepEqual([...new Set(mock.requests.map((r) => r.method))], ["PROPFIND"]);
  mock.options.omitEtagOnPut = true;
  mock.options.weakEtags = true;
  const { meeting } = await plan(anna, T + 5 * HOUR, 30, { room: { id: roomId } });
  await roomCalendarsRound();
  assert.equal(there(calendar).length, 2);
  mock.options.refuseWrites = true;
  await act(anna, { action: "scheduling.update", meetingId: meeting.id, start: local(T + 6 * HOUR), timeZone: ZONE, duration: 30 });
  await again(roomId);
  assert.ok((await status(roomId))!.error);
  assert.deepEqual((await meetingRoom(anna, meeting.id, Date.now()))!.without, []);
  mock.options = { syncCollection: true, omitEtagOnPut: false, expiredBefore: 0 };
  await again(roomId);
  assert.equal((await status(roomId))!.error, null);
  assert.ok(there(calendar).some((e) => field(e, "DTSTART") === utc(T + 6 * HOUR)));
});

test("disconnecting or deleting the room takes Flowplan's events out again", async () => {
  const { roomId, calendar } = await davRoom({}, (c) => mock.putEvent(c, "a.ics", ics(event("a", T, T + HOUR))));
  const { meeting } = await plan(anna, T + HOUR, 60, { room: { id: roomId } });
  await roomCalendarsRound();
  assert.equal(there(calendar).length, 2);
  await changeRoomCalendar(anna, { action: "update", room: roomId, writes: false, showDetails: false });
  await roomCalendarsRound();
  assert.equal(there(calendar).length, 1, "writing switched off");
  await changeRoomCalendar(anna, { action: "update", room: roomId, writes: true, showDetails: false });
  await roomCalendarsRound();
  assert.equal(there(calendar).length, 2);
  await changeRoomCalendar(anna, { action: "disconnect", room: roomId });
  assert.deepEqual(await busy(roomId, T, T + 2 * HOUR), [[60, 120]]);
  assert.equal(await status(roomId), null);
  assert.equal((await adminRooms(anna)).rooms.find((r) => r.id === roomId)!.source, "flowplan");
  // The server is away for a moment: later then.
  mock.password = "changed";
  await roomCalendarsRound();
  mock.password = password;
  await run("UPDATE room_calendars SET next_at=0");
  await roomCalendarsRound();
  assert.equal(there(calendar).length, 1);
  assert.equal(await one("SELECT 1 FROM room_calendars WHERE room_id=?", roomId), undefined);
  assert.ok((await meetingRoom(anna, meeting.id, Date.now())));
  // The room itself goes.
  const { roomId: gone, calendar: c2 } = await davRoom();
  await plan(anna, T, 60, { room: { id: gone } });
  await roomCalendarsRound();
  assert.equal(there(c2).length, 1);
  await changeRooms(anna, { action: "delete", id: gone });
  await roomCalendarsRound();
  assert.equal(there(c2).length, 0);
  assert.equal(await one("SELECT 1 FROM room_calendars WHERE room_id=?", gone), undefined);
});

test("the rooms' round leaves the external times alone", async () => {
  const { roomId } = await feedRoom(ics(event("a", T, T + HOUR)), {}, { checkin: true });
  await run("UPDATE room_bookings SET stale=1 WHERE room_id=?", roomId);
  await roomsRound(T + 30 * MIN);
  assert.equal((await roomState(roomId, T + 30 * MIN, "en"))!.status, "busy", "nobody has to check in to them");
  // The room moves to another zone: whole days follow with the next read.
  await run("UPDATE room_calendars SET next_at=? WHERE room_id=?", Date.now() + DAY, roomId);
  await changeRooms(anna, { action: "update", id: roomId, room: { name: "Elsewhere", capacity: 2, timeZone: "Asia/Tokyo" } });
  assert.equal(Number((await one<{ next_at: number }>("SELECT next_at FROM room_calendars WHERE room_id=?", roomId))!.next_at), 0);
});
