// The calendars of a booking page (#1666) on a CalDAV server – a small one
// on 127.0.0.1 (tests/caldav-server.test-utils.ts), never the network: what of an
// iCalendar file counts as busy (whole days, time zones, clock changes,
// series, free, declined and cancelled events), and an event made, looked
// up, changed and deleted.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { CalDavMock } from "./caldav-server.test-utils";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-appointment-caldav-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_CALDAV_ALLOW_PRIVATE = "true";
const { id, run } = await import("../modules/platform/db");
const sync = await import("../modules/calendar/calendar-sync");
const { connectionById } = await import("../modules/appointments/calendars");
const calendars = await import("../modules/appointments/calendar-api");
sync.calendarSyncTesting({ sleep: async () => {} });

const HOUR = 3_600_000,
  DAY = 24 * HOUR,
  ZONE = "Europe/Berlin";
const username = `anna${randomBytes(3).toString("hex")}`;
const mock = new CalDavMock(username, randomBytes(18).toString("base64url"));
mock.options.addresses = ["mailto:anna@example.org"];
await mock.start();
after(async () => await mock.stop());
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Anna", "anna@example.com");
const anna = { id: uid, name: "Anna", email: "anna@example.com", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const { id: cid } = await sync.connectCalDav(anna, { url: mock.origin, username, password: mock.password });
const conn = async (quick = false) => ({ ...(await connectionById(cid))!, quick: quick ? 5000 : undefined });
const list = await calendars.calendarsOf(await conn());
const main = list.find((c) => c.writable)!;
const [file] = [...mock.calendars.keys()].filter((k) => main.id.includes(k));
const put = (name: string, lines: string[]) => {
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//EN", "BEGIN:VEVENT", `UID:${name}`, ...lines, "SUMMARY:Secret", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  mock.calendars.get(file)!.events.set(`${name}.ics`, { ics, etag: `"${name}"` });
};
const clear = () => mock.calendars.get(file)!.events.clear();
const busy = async (from: number, to: number, quick = true) => {
  const found = (await calendars.busyIn(await conn(quick), [main.id], from, to, ZONE)).get(main.id);
  if (found instanceof Error) throw found;
  return found!.map(([s, e]) => [new Date(s).toISOString().slice(0, 16), new Date(e).toISOString().slice(0, 16)]);
};

test("times, whole days, free, declined and cancelled events", async () => {
  clear();
  put("a", ["DTSTART;TZID=America/New_York:20310114T030000", "DTEND;TZID=America/New_York:20310114T040000"]);
  put("floating", ["DTSTART:20310114T120000", "DURATION:PT30M"]);
  put("free", ["DTSTART:20310114T130000Z", "DTEND:20310114T140000Z", "TRANSP:TRANSPARENT"]);
  put("off", ["DTSTART:20310114T140000Z", "DTEND:20310114T150000Z", "STATUS:CANCELLED"]);
  put("no", ["DTSTART:20310114T150000Z", "DTEND:20310114T160000Z", "ORGANIZER:mailto:boss@example.org", "ATTENDEE;PARTSTAT=DECLINED:mailto:anna@example.org"]);
  put("other", ["DTSTART:20310114T170000Z", "DTEND:20310114T180000Z", "ATTENDEE;PARTSTAT=DECLINED:mailto:ben@example.org"]);
  put("day", ["DTSTART;VALUE=DATE:20310115", "DTEND;VALUE=DATE:20310116"]);
  const from = Date.UTC(2031, 0, 14),
    to = from + 2 * DAY;
  assert.deepEqual(await busy(from, to), [
    ["2031-01-14T08:00", "2031-01-14T09:00"],
    ["2031-01-14T11:00", "2031-01-14T11:30"],
    ["2031-01-14T17:00", "2031-01-14T18:00"],
    ["2031-01-14T23:00", "2031-01-15T23:00"],
  ]);
});

test("a series keeps its local time across a clock change, without its exceptions; one with a rule Flowplan does not expand counts as busy", async () => {
  clear();
  put("weekly", ["DTSTART;TZID=Europe/Berlin:20310325T100000", "DTEND;TZID=Europe/Berlin:20310325T110000", "RRULE:FREQ=DAILY;COUNT=8", "EXDATE;TZID=Europe/Berlin:20310331T100000"]);
  const from = Date.UTC(2031, 2, 26);
  // Berlin's clocks change on 30 March 2031.
  assert.deepEqual((await busy(from, from + 7 * DAY)).map(([s]) => s), ["2031-03-26T09:00", "2031-03-27T09:00", "2031-03-28T09:00", "2031-03-29T09:00", "2031-03-30T08:00", "2031-04-01T08:00"]);
  clear();
  put("odd", ["DTSTART:20310326T100000Z", "DTEND:20310326T110000Z", "RRULE:FREQ=DAILY", "EXRULE:FREQ=WEEKLY"]);
  const start = Date.UTC(2031, 2, 26, 10);
  assert.equal((await busy(start, start + HOUR)).length, 1);
});

test("a server that does not answer is an error, not free", async () => {
  const password = mock.password;
  mock.password = "changed";
  const found = (await calendars.busyIn(await conn(true), [main.id], Date.UTC(2031, 0, 1), Date.UTC(2031, 0, 2), ZONE)).get(main.id);
  assert.ok(found instanceof Error);
  mock.password = password;
});

test("a booking's event: made once, looked up, changed, deleted", async () => {
  clear();
  const start = Date.UTC(2031, 0, 20, 9);
  const event = { title: "Visit: Eve, really", place: "Main Street 1", link: "https://flowplan.example.test/#meeting/x", start, end: start + HOUR };
  const first = await calendars.enterEvent(await conn(), main.id, "Key-1", event);
  assert.equal(first, calendars.plannedId(await conn(), main.id, "Key-1"));
  assert.equal(await calendars.enterEvent(await conn(), main.id, "Key-1", event), first);
  const events = mock.calendars.get(file)!.events;
  assert.equal(events.size, 1);
  assert.ok(![...events.values()][0].ics.includes("ATTENDEE"));
  assert.deepEqual(await calendars.eventTime(await conn(), main.id, first), { start, end: start + HOUR, allDay: false });
  assert.equal(await calendars.changeEvent(await conn(), main.id, first, { ...event, start: start + DAY, end: start + DAY + HOUR }), true);
  assert.equal((await calendars.eventTime(await conn(), main.id, first))!.start, start + DAY);
  await calendars.removeEvent(await conn(), main.id, first);
  await calendars.removeEvent(await conn(), main.id, first);
  assert.equal(await calendars.eventTime(await conn(), main.id, first), null);
  assert.equal(await calendars.changeEvent(await conn(), main.id, first, event), false);
});
