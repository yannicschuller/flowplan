// The scheduling grid's pure parts (modules/scheduling/grid.ts): snapping,
// moving and resizing within the day, the arrow keys, who the meeting
// overlaps and everyone's busy times together; the next free time
// (modules/scheduling/freebusy.ts nextFreeSlot); the automatic status from
// calendars (modules/scheduling/calendar-status.ts statusAt, modules/chat/chat-presence.ts
// applyAutoStatus); how the providers mark free and out-of-office events.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-scheduling-grid-"));
const grid = await import("../modules/scheduling/grid");
const { nextFreeSlot } = await import("../modules/scheduling/freebusy");
const { dayRange } = await import("../modules/shared/date-values");
const { statusAt } = await import("../modules/scheduling/calendar-status");
const { applyAutoStatus } = await import("../modules/chat/chat-presence");
const { googleShow, graphShow } = await import("../modules/calendar/calendar-sync");
const { icsShow, icsOccurrences } = await import("../modules/calendar/ical-event");

const { Temporal } = await import("@js-temporal/polyfill");
const at = (iso: string) => Date.parse(iso);

test("snapping, moving and resizing stay on 15 minutes and within the day", () => {
  assert.equal(grid.snap(7), 0);
  assert.equal(grid.snap(8), 15);
  assert.equal(grid.moveTo(601, 30), 600);
  assert.equal(grid.moveTo(-40, 30), 0, "not before midnight");
  assert.equal(grid.moveTo(1430, 60), 1380, "not past the day's end");
  assert.deepEqual(grid.resize(600, 60, "end", 700), { start: 600, length: 105 });
  assert.deepEqual(grid.resize(600, 60, "end", 590), { start: 600, length: 15 }, "at least 15 minutes");
  assert.deepEqual(grid.resize(600, 60, "start", 540), { start: 540, length: 120 });
  assert.deepEqual(grid.resize(600, 60, "start", 700), { start: 645, length: 15 });
  assert.deepEqual(grid.resize(600, 60, "end", 2000), { start: 600, length: 840 });
  assert.deepEqual(grid.nudge(600, 30, 15, false), { start: 615, length: 30 }, "arrow right");
  assert.deepEqual(grid.nudge(0, 30, -15, false), { start: 0, length: 30 });
  assert.deepEqual(grid.nudge(600, 30, 15, true), { start: 600, length: 45 }, "Shift: longer");
  assert.deepEqual(grid.nudge(600, 15, -15, true), { start: 600, length: 15 }, "never shorter than 15");
  assert.equal(grid.clockOf(615), "10:15");
  assert.equal(grid.minuteOf("2026-03-10T09:30", "2026-03-10"), 570);
  assert.equal(grid.minuteOf("2026-03-09T23:00", "2026-03-10"), 0);
  assert.equal(grid.minuteOf("2026-03-11T01:00", "2026-03-10"), 1440);
});

test("overlaps: who is busy during the meeting, never those without shared times", () => {
  const people: Parameters<typeof grid.conflicts>[0] = [
    { id: "a", name: "Mara", shared: true, busy: [[at("2026-03-10T10:00Z"), at("2026-03-10T11:00Z")]] },
    { id: "b", name: "Ben", shared: true, busy: [[at("2026-03-10T11:00Z"), at("2026-03-10T12:00Z")]] },
    { id: "c", name: "Cleo", shared: false, busy: [] },
  ];
  assert.deepEqual(grid.conflicts(people, at("2026-03-10T10:30Z"), at("2026-03-10T11:30Z")).map((p) => p.name), ["Mara", "Ben"]);
  assert.deepEqual(grid.conflicts(people, at("2026-03-10T11:00Z"), at("2026-03-10T11:15Z")).map((p) => p.name), ["Ben"], "touching is no overlap");
  assert.deepEqual(grid.conflicts(people, at("2026-03-10T12:00Z"), at("2026-03-10T13:00Z")), []);
  assert.deepEqual(grid.combined(people), [[at("2026-03-10T10:00Z"), at("2026-03-10T12:00Z")]], "the All row joins touching blocks");
});

test("next free time: after the given time, for the whole length, weekdays 8–18", () => {
  const zone = "Europe/Berlin";
  // Tuesday 10 March 2026; Mara busy 9–11 (Berlin = UTC+1), Ben 11–12.
  const busy: [number, number][][] = [[[at("2026-03-10T08:00Z"), at("2026-03-10T10:00Z")]], [[at("2026-03-10T10:00Z"), at("2026-03-10T11:00Z")]]];
  assert.equal(nextFreeSlot(busy, at("2026-03-10T07:30Z"), 60, zone), at("2026-03-10T11:00Z"), "12:00 Berlin, after both");
  assert.equal(nextFreeSlot(busy, at("2026-03-10T07:00Z"), 30, zone), at("2026-03-10T07:00Z"), "8:00 is free for 30 minutes");
  // Friday 17:30 Berlin: the next is Monday 8:00.
  assert.equal(nextFreeSlot([], at("2026-03-13T16:31Z"), 60, zone), at("2026-03-16T07:00Z"));
  // Nobody free for four weeks.
  assert.equal(nextFreeSlot([[[at("2026-03-01T00:00Z"), at("2026-05-01T00:00Z")]]], at("2026-03-10T07:00Z"), 30, zone), null);
});

test("status from calendars: out of office first, then busy until the end of the run", () => {
  const now = at("2026-03-10T14:00Z");
  const meeting: Parameters<typeof statusAt>[0] = { busy: [[at("2026-03-10T13:30Z"), at("2026-03-10T14:30Z")], [at("2026-03-10T14:30Z"), at("2026-03-10T15:00Z")]], out: [] };
  assert.deepEqual(statusAt(meeting, now), { kind: "meeting", until: at("2026-03-10T15:00Z") }, "back-to-back meetings as one");
  assert.equal(statusAt(meeting, at("2026-03-10T15:00Z")), null, "over at its end");
  assert.equal(statusAt(undefined, now), null);
  const holiday = dayRange("2026-03-09", "2026-03-13", "Europe/Berlin");
  assert.deepEqual(holiday, [at("2026-03-08T23:00Z"), at("2026-03-13T23:00Z")]);
  assert.deepEqual(statusAt({ busy: [holiday, ...meeting.busy], out: [holiday] }, now), { kind: "out", until: at("2026-03-13T23:00Z") });
});

test("a status set by hand wins over the automatic one; a meeting of the workspace still shows", () => {
  const until = at("2026-03-10T15:00Z");
  assert.deepEqual(applyAutoStatus({ state: "online" }, { auto: { kind: "meeting", until } }), { state: "online", meeting: true, until });
  assert.deepEqual(applyAutoStatus({ state: "away" }, { auto: { kind: "out", until } }), { state: "away", out: until });
  const manual = { state: "online" as const, status: { emoji: "🌴", text: "Urlaub" } };
  assert.deepEqual(applyAutoStatus({ ...manual }, { auto: { kind: "out", until } }), manual);
  assert.deepEqual(applyAutoStatus({ ...manual }, { meeting: true, auto: { kind: "meeting", until } }), { ...manual, meeting: true });
});

test("free and out of office as Google, Microsoft and CalDAV mark them", () => {
  assert.equal(googleShow({ eventType: "outOfOffice" }), "oof");
  assert.equal(googleShow({ transparency: "transparent" }), "free");
  assert.equal(googleShow({ transparency: "opaque", eventType: "default" }), "busy");
  assert.equal(graphShow("oof"), "oof");
  assert.equal(graphShow("free"), "free");
  assert.equal(graphShow("workingElsewhere"), "free");
  assert.equal(graphShow("tentative"), "busy");
  assert.equal(graphShow(undefined), "busy");
  assert.equal(icsShow("TRANSPARENT", undefined), "free");
  assert.equal(icsShow("OPAQUE", "OOF"), "oof");
  assert.equal(icsShow("TRANSPARENT", "BUSY"), "busy", "Outlook's status wins");
  assert.equal(icsShow(undefined, undefined), "busy");
  const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:x", "DTSTART;VALUE=DATE:20260310", "DTEND;VALUE=DATE:20260312", "SUMMARY:Away", "X-MICROSOFT-CDO-BUSYSTATUS:OOF", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const parsed = icsOccurrences(ics, "Europe/Berlin", { from: Temporal.Instant.from("2026-01-01T00:00:00Z"), to: Temporal.Instant.from("2026-12-31T00:00:00Z") });
  assert.equal(parsed?.occurrences[0].show, "oof");
});
