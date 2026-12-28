// Scheduled meetings (#953), the pure parts: times of a series across clock
// changes, the iCalendar invitations (REQUEST with a stable UID and a
// SEQUENCE, CANCEL of the whole meeting and of one occurrence, time zones
// with their VTIMEZONE or UTC, escaping and folding), the signed links and
// the free/busy arithmetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ics-"));
const { buildIcs, foldLine, icsText, vtimezone } = await import("../lib/scheduling/ics");
const { localToMs, msToLocal, nextOccurrence, occurrenceEnd, occurrenceStarts, seriesEndMs, isOccurrence, validLocal } = await import("../lib/scheduling/time");
const { readToken, signToken, guestKey, validGuestKey } = await import("../lib/scheduling/tokens");
const { freeSlots, mergeBlocks } = await import("../lib/scheduling/freebusy");

const H = 3_600_000;
const D = 24 * H;
const weekly = { start_local: "2026-10-15T10:00", time_zone: "Europe/Berlin", duration_min: 60, rrule: { freq: "weekly" as const, interval: 1, count: 4 } };
const unfold = (ics: string) => ics.replace(/\r\n /g, "");
const lines = (ics: string) => unfold(ics).split("\r\n");

test("a weekly series keeps 10:00 in Berlin across the clock change", () => {
  const starts = occurrenceStarts(weekly, localToMs("2026-10-01T00:00", "UTC"), localToMs("2026-12-01T00:00", "UTC"));
  assert.equal(starts.length, 4);
  assert.deepEqual(starts.map((s) => msToLocal(s, "Europe/Berlin")), ["2026-10-15T10:00", "2026-10-22T10:00", "2026-10-29T10:00", "2026-11-05T10:00"]);
  // Summer time (UTC+2) until 25 October, then UTC+1: the UTC hour moves.
  assert.deepEqual(starts.map((s) => new Date(s).getUTCHours()), [8, 8, 9, 9]);
  assert.equal(seriesEndMs(weekly), starts[3] + H);
  assert.ok(isOccurrence(weekly, starts[2]) && !isOccurrence(weekly, starts[2] + H));
  assert.equal(nextOccurrence(weekly, starts[1] + 30 * 60_000), starts[1], "running counts as next");
  assert.equal(nextOccurrence(weekly, starts[3] + 2 * H), null);
  // Until a day, skipped days left out; without an end there is no end.
  const until = { ...weekly, rrule: { freq: "weekly" as const, interval: 1, until: "2026-11-05", exclude: ["2026-10-22"] } };
  assert.deepEqual(occurrenceStarts(until, starts[0] - D, starts[3] + D).map((s) => msToLocal(s, "Europe/Berlin").slice(0, 10)), ["2026-10-15", "2026-10-29", "2026-11-05"]);
  assert.equal(seriesEndMs({ ...weekly, rrule: { freq: "daily", interval: 1 } }), null);
  assert.ok(validLocal("2026-12-10T10:00") && !validLocal("2026-02-30T10:00") && !validLocal("2026-12-10 10:00"));
});

test("REQUEST: stable UID, SEQUENCE, local times with TZID and the zone's real transitions", () => {
  const base = {
    ...weekly,
    method: "REQUEST" as const,
    uid: "m1@flowplan.example",
    sequence: 2,
    title: "Planung; Q4, Team",
    description: "Agenda:\n1. Zahlen",
    url: "https://flowplan.example/#meeting/m1",
    organizer: { name: "Anna \"A\" Admin", email: "flowplan@example.org" },
    attendees: [{ name: "Ben", email: "ben@example.org", partstat: "ACCEPTED" as const }],
    stamp: Date.UTC(2026, 9, 1, 12),
  };
  const ics = buildIcs(base);
  assert.ok(ics.endsWith("\r\n") && !/[^\r]\n/.test(ics), "CRLF line ends only");
  const l = lines(ics);
  assert.ok(l.includes("METHOD:REQUEST"));
  assert.ok(l.includes("UID:m1@flowplan.example"));
  assert.ok(l.includes("SEQUENCE:2"));
  assert.ok(l.includes("DTSTART;TZID=Europe/Berlin:20261015T100000"));
  assert.ok(l.includes("DTEND;TZID=Europe/Berlin:20261015T110000"));
  assert.ok(l.includes("RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=4"));
  assert.ok(l.includes("SUMMARY:Planung\\; Q4\\, Team"));
  assert.ok(l.includes("DESCRIPTION:Agenda:\\n1. Zahlen\\n\\nhttps://flowplan.example/#meeting/m1"));
  assert.ok(l.some((x) => x.startsWith('ORGANIZER;CN="Anna A Admin":mailto:flowplan@example.org')));
  assert.ok(l.some((x) => x.startsWith('ATTENDEE;CN="Ben";ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=TRUE:mailto:ben@example.org')));
  assert.ok(l.includes("STATUS:CONFIRMED"));
  // The VTIMEZONE knows the switch to winter time on 25 October 2026.
  const tz = l.slice(l.indexOf("BEGIN:VTIMEZONE"), l.indexOf("END:VTIMEZONE") + 1);
  assert.ok(tz.includes("TZID:Europe/Berlin"));
  const standard = tz.indexOf("DTSTART:20261025T030000");
  assert.ok(standard > 0, tz.join("\n"));
  assert.equal(tz[standard - 1], "BEGIN:STANDARD");
  assert.equal(tz[standard + 1], "TZOFFSETFROM:+0200");
  assert.equal(tz[standard + 2], "TZOFFSETTO:+0100");
  assert.ok(tz.includes("BEGIN:DAYLIGHT"));
  // Same meeting, later change: same UID, higher SEQUENCE.
  const changed = lines(buildIcs({ ...base, sequence: 3, start_local: "2026-10-15T11:00" }));
  assert.ok(changed.includes("UID:m1@flowplan.example") && changed.includes("SEQUENCE:3") && changed.includes("DTSTART;TZID=Europe/Berlin:20261015T110000"));
});

test("UNTIL in UTC, skipped days as EXDATE, month ends clamped", () => {
  const l = lines(buildIcs({ ...weekly, rrule: { freq: "weekly", interval: 2, until: "2026-12-31", exclude: ["2026-10-29"] }, method: "REQUEST", uid: "u", sequence: 0, title: "x", organizer: { name: "o", email: "o@x.org" }, attendees: [], stamp: 0 }));
  // The end of 31 December in Berlin is 22:59:59 UTC.
  assert.ok(l.includes("RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261231T225959Z"), l.join("\n"));
  assert.ok(l.includes("EXDATE;TZID=Europe/Berlin:20261029T100000"));
  const monthly = lines(buildIcs({ start_local: "2026-01-31T09:00", time_zone: "UTC", duration_min: 30, rrule: { freq: "monthly", interval: 1 }, method: "REQUEST", uid: "u", sequence: 0, title: "x", organizer: { name: "o", email: "o@x.org" }, attendees: [], stamp: 0 }));
  assert.ok(monthly.includes("RRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=28,29,30,31;BYSETPOS=-1"));
  // UTC: no VTIMEZONE, times with Z.
  assert.ok(monthly.includes("DTSTART:20260131T090000Z") && !monthly.includes("BEGIN:VTIMEZONE"));
});

test("CANCEL: the whole meeting, or one occurrence by its RECURRENCE-ID", () => {
  const common = { ...weekly, uid: "m1@x", title: "Weekly", organizer: { name: "o", email: "o@x.org" }, attendees: [{ name: "Ext", email: "ext@example.org" }], stamp: 0 };
  const all = lines(buildIcs({ ...common, method: "CANCEL", sequence: 4 }));
  assert.ok(all.includes("METHOD:CANCEL") && all.includes("STATUS:CANCELLED") && all.includes("SEQUENCE:4") && all.includes("UID:m1@x"));
  assert.ok(all.some((x) => x.startsWith("ATTENDEE;") && x.includes("RSVP=FALSE")));
  const occurrence = localToMs("2026-10-29T10:00", "Europe/Berlin");
  const one = lines(buildIcs({ ...common, method: "CANCEL", sequence: 5, occurrence }));
  assert.ok(one.includes("RECURRENCE-ID;TZID=Europe/Berlin:20261029T100000"));
  assert.ok(one.includes("DTSTART;TZID=Europe/Berlin:20261029T100000"));
  assert.ok(!one.some((x) => x.startsWith("RRULE")), "one occurrence carries no rule");
});

test("text escaping and folding at 75 octets without splitting a character", () => {
  assert.equal(icsText("a\\b;c,d\r\ne\u0007"), "a\\\\b\\;c\\,d\\ne");
  const long = `SUMMARY:${"ä".repeat(60)}`;
  const folded = foldLine(long);
  for (const part of folded.split("\r\n")) assert.ok(Buffer.byteLength(part, "utf8") <= 75, part);
  assert.equal(folded.replace(/\r\n /g, ""), long);
  // A header injection attempt stays inside the value.
  const ics = buildIcs({ ...weekly, rrule: null, method: "REQUEST", uid: "u", sequence: 0, title: "x\r\nATTENDEE:mailto:evil@example.org", organizer: { name: "o\r\nX", email: "o@x.org\r\nY" }, attendees: [], stamp: 0 });
  assert.ok(!lines(ics).some((x) => x.startsWith("ATTENDEE")));
  assert.ok(!lines(ics).some((x) => x === "Y" || x.startsWith("X")));
  assert.ok(vtimezone("Asia/Kolkata", 0, D).some((x) => x === "TZOFFSETTO:+0530"), "a zone without transitions has one STANDARD part");
});

test("signed links: scope, meeting, nonce and end are bound; changes and other scopes fail", () => {
  const meeting = "0b9f3b4e-6f1d-4c6a-8a59-3e2c9b1f2a10";
  const attendee = "1c9f3b4e-6f1d-4c6a-8a59-3e2c9b1f2a11";
  const now = Date.UTC(2026, 11, 1);
  const token = signToken({ scope: "respond", meeting, attendee, nonce: "n".repeat(22), expires: now + D });
  assert.deepEqual(readToken(token, "respond", now), { scope: "respond", meeting, attendee, nonce: "n".repeat(22), expires: now + D });
  assert.equal(readToken(token, "guest", now), null, "another scope");
  assert.equal(readToken(token, "respond", now + 2 * D), null, "ended");
  const [payload, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify(["respond", meeting, attendee, "n".repeat(22), now + 365 * D])).toString("base64url");
  assert.equal(readToken(`${forged}.${sig}`, "respond", now), null, "a longer end with the old signature");
  assert.equal(readToken(`${payload}.${sig.slice(0, -2)}xx`, "respond", now), null);
  assert.equal(readToken(`${payload}.${sig}.x`, "respond", now), null);
  assert.equal(readToken(42, "respond", now), null);
  const key = guestKey(attendee);
  assert.ok(validGuestKey(attendee, key) && !validGuestKey(meeting, key) && !validGuestKey(attendee, "x"));
});

test("free/busy: blocks merged and clipped; free slots on weekdays within working hours", () => {
  assert.deepEqual(mergeBlocks([[5, 10], [0, 3], [3, 4], [9, 12], [20, 30]], 1, 25), [[1, 4], [5, 12], [20, 25]]);
  const monday = localToMs("2026-12-07T00:00", "Europe/Berlin");
  const busy = [[[localToMs("2026-12-07T08:00", "Europe/Berlin"), localToMs("2026-12-07T12:00", "Europe/Berlin")]]] as [number, number][][];
  const slots = freeSlots(busy, monday, monday + 7 * D, 60, "Europe/Berlin", { max: 3 });
  assert.deepEqual(slots.map((s) => msToLocal(s, "Europe/Berlin")), ["2026-12-07T12:00", "2026-12-07T12:30", "2026-12-07T13:00"]);
  const saturday = localToMs("2026-12-12T00:00", "Europe/Berlin");
  assert.deepEqual(freeSlots([], saturday, saturday + 2 * D, 30, "Europe/Berlin"), [], "no weekends");
});

test("a whole-day meeting (#1901): dates only, and midnight to midnight also on 23 and 25 hour days", () => {
  const day = { start_local: "2026-10-24T00:00", time_zone: "Europe/Berlin", duration_min: 1440, all_day: 1, rrule: { freq: "daily" as const, interval: 1, until: "2026-10-27", exclude: ["2026-10-26"] } };
  const starts = occurrenceStarts(day, localToMs("2026-10-01T00:00", "UTC"), localToMs("2026-12-01T00:00", "UTC"));
  assert.deepEqual(starts.map((s) => msToLocal(s, "Europe/Berlin")), ["2026-10-24T00:00", "2026-10-25T00:00", "2026-10-27T00:00"]);
  assert.equal(occurrenceEnd(day, starts[1]) - starts[1], 25 * H, "the day winter time begins");
  assert.equal(seriesEndMs(day), localToMs("2026-10-28T00:00", "Europe/Berlin"));
  assert.equal(nextOccurrence(day, starts[1] + 24.5 * H), starts[1], "still that day");
  const base = { ...day, uid: "d@x", sequence: 0, title: "Team day", url: "https://flowplan.example/#meeting/d", organizer: { name: "o", email: "o@x.org" }, attendees: [], stamp: 0 };
  const l = lines(buildIcs({ ...base, method: "REQUEST" }));
  for (const line of ["DTSTART;VALUE=DATE:20261024", "DTEND;VALUE=DATE:20261025", "EXDATE;VALUE=DATE:20261026", "RRULE:FREQ=DAILY;INTERVAL=1;UNTIL=20261027", "TRANSP:TRANSPARENT"]) assert.ok(l.includes(line), `${line}\n${l.join("\n")}`);
  assert.ok(!l.includes("BEGIN:VTIMEZONE") && !l.some((x) => x.startsWith("LOCATION")), "no zone and no call to join");
  const one = lines(buildIcs({ ...base, method: "CANCEL", occurrence: starts[1] }));
  assert.ok(one.includes("RECURRENCE-ID;VALUE=DATE:20261025") && one.includes("DTEND;VALUE=DATE:20261026"));
  // Spring: 29 March 2026 has 23 hours.
  const spring = { ...day, start_local: "2026-03-29T00:00", rrule: null };
  assert.equal(seriesEndMs(spring)! - localToMs(spring.start_local, day.time_zone), 23 * H);
});
