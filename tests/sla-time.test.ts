// SLA tracking (#1264): working time – business hours, holidays, weekends,
// daylight saving time – and the state of a record (modules/shared/sla-time.ts,
// modules/sla/sla.ts). Pure, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addWorkingMs, formatWorkTime, hasWorkingTime, HOUR, isWorkingTime, MINUTE, workingMs, type WorkCalendar } from "../modules/shared/sla-time";
import { slaElapsed, slaLeftNow, slaStatus, slaTargets, warnMs, type SlaClock, type SlaSettings } from "../modules/sla/sla";
import { slaSchema } from "../modules/shared/sla-schema";

const berlin: WorkCalendar = { days: [1, 2, 3, 4, 5], from: "09:00", to: "17:00", timeZone: "Europe/Berlin", holidays: ["2026-12-25"] };
const at = (iso: string) => Date.parse(iso);
const en = (_de: string, english: string) => english;

test("working time: only the hours of working days", () => {
  // Monday 21 Dec 2026, 09:00 Berlin (08:00Z) to the next Monday: Friday is a holiday.
  assert.equal(workingMs(berlin, at("2026-12-21T08:00:00Z"), at("2026-12-28T08:00:00Z")), 32 * HOUR);
  // Within one day, partly outside the hours.
  assert.equal(workingMs(berlin, at("2026-12-21T07:00:00Z"), at("2026-12-21T10:30:00Z")), 2.5 * HOUR);
  // A weekend has none.
  assert.equal(workingMs(berlin, at("2026-12-19T00:00:00Z"), at("2026-12-21T00:00:00Z")), 0);
  // Backwards or equal: none.
  assert.equal(workingMs(berlin, at("2026-12-21T12:00:00Z"), at("2026-12-21T10:00:00Z")), 0);
});

test("deadlines skip nights, weekends and holidays", () => {
  // Thursday 24 Dec, 16:00 Berlin + 2 h: 1 h on Thursday, Friday a holiday,
  // the weekend, Monday 10:00 Berlin.
  assert.equal(addWorkingMs(berlin, at("2026-12-24T15:00:00Z"), 2 * HOUR), at("2026-12-28T09:00:00Z"));
  // Started at night: counts from the morning.
  assert.equal(addWorkingMs(berlin, at("2026-12-22T02:00:00Z"), 30 * MINUTE), at("2026-12-22T08:30:00Z"));
  // Exactly at the end of a day: that moment, not the next morning.
  assert.equal(addWorkingMs(berlin, at("2026-12-22T08:00:00Z"), 8 * HOUR), at("2026-12-22T16:00:00Z"));
  // Nothing to add: the moment itself.
  assert.equal(addWorkingMs(berlin, at("2026-12-22T02:00:00Z"), 0), at("2026-12-22T02:00:00Z"));
  // Round trip: the working time up to a deadline is the duration added.
  const from = at("2026-12-18T14:17:00Z");
  const due = addWorkingMs(berlin, from, 13 * HOUR + 5 * MINUTE)!;
  assert.equal(workingMs(berlin, from, due), 13 * HOUR + 5 * MINUTE);
});

test("daylight saving time: local hours stay local", () => {
  // 29 March 2026: clocks go forward in Berlin. 09:00–17:00 is 07:00–15:00Z
  // from then on (08:00–16:00Z the Friday before): still eight hours.
  assert.equal(workingMs(berlin, at("2026-03-27T00:00:00Z"), at("2026-03-28T00:00:00Z")), 8 * HOUR);
  assert.equal(workingMs(berlin, at("2026-03-30T00:00:00Z"), at("2026-03-31T00:00:00Z")), 8 * HOUR);
  assert.equal(addWorkingMs(berlin, at("2026-03-27T15:00:00Z"), 2 * HOUR), at("2026-03-30T08:00:00Z"));
  assert.ok(isWorkingTime(berlin, at("2026-03-30T07:30:00Z")));
  assert.ok(!isWorkingTime(berlin, at("2026-03-27T07:30:00Z")));
  // Around the clock on a Sunday of change: 23 hours that day, 25 in October.
  const always: WorkCalendar = { days: [1, 2, 3, 4, 5, 6, 7], from: "00:00", to: "24:00", timeZone: "Europe/Berlin", holidays: [] };
  assert.equal(workingMs(always, at("2026-03-28T23:00:00Z"), at("2026-03-29T22:00:00Z")), 23 * HOUR);
  assert.equal(workingMs(always, at("2026-10-24T22:00:00Z"), at("2026-10-25T23:00:00Z")), 25 * HOUR);
});

test("a calendar without working time counts plain time", () => {
  const none: WorkCalendar = { days: [], from: "09:00", to: "17:00", timeZone: "UTC", holidays: [] };
  assert.ok(!hasWorkingTime(none));
  assert.ok(!hasWorkingTime({ ...berlin, timeZone: "Mars/Olympus" }));
  assert.ok(!hasWorkingTime({ ...berlin, from: "18:00" }));
  assert.equal(workingMs(none, 0, HOUR), HOUR);
  assert.equal(addWorkingMs(none, 0, HOUR), HOUR);
});

test("working time for people: working days of the calendar's length", () => {
  assert.equal(formatWorkTime(45 * MINUTE, berlin, en), "45 min");
  assert.equal(formatWorkTime(3 * HOUR + 20 * MINUTE, berlin, en), "3 h 20 min");
  assert.equal(formatWorkTime(-(19 * HOUR), berlin, en), "2 d 3 h");
  assert.equal(formatWorkTime(0, berlin, en), "0 min");
});

const sla: SlaSettings = slaSchema.parse({
  hours: { days: [1, 2, 3, 4, 5], from: "09:00", to: "17:00", timeZone: "Europe/Berlin" },
  holidays: [],
  pause: ["Waiting"],
  field: "prio",
  rules: [{ value: "High", response: 60, resolution: 8 * 60 }],
  response: 4 * 60,
  resolution: 24 * 60,
  warn: { unit: "percent", value: 25 },
});
const start = at("2026-12-21T08:00:00Z"); // Monday 09:00 Berlin
const clock = (patch: Partial<SlaClock> = {}): SlaClock => ({ startedAt: start, respondedAt: null, respondedElapsed: null, resolvedAt: null, resolvedElapsed: null, pausedSince: null, pausedMs: 0, ...patch });

test("targets by the value of a select, else the default", () => {
  assert.deepEqual(slaTargets(sla, { prio: "High" }), { response: HOUR, resolution: 8 * HOUR });
  assert.deepEqual(slaTargets(sla, { prio: "Low" }), { response: 4 * HOUR, resolution: 24 * HOUR });
  assert.deepEqual(slaTargets({ ...sla, resolution: null }, {}), { response: 4 * HOUR, resolution: null });
  assert.equal(warnMs(sla, 4 * HOUR), HOUR);
  assert.equal(warnMs({ ...sla, warn: { unit: "minutes", value: 30 } }, 4 * HOUR), 30 * MINUTE);
});

test("state: on track, at risk, missed, then met once answered and resolved", () => {
  const cells = { prio: "Low" };
  const ok = slaStatus(sla, clock(), cells, start + 2 * HOUR);
  assert.equal(ok.state, "ok");
  assert.equal(ok.active, "response");
  assert.equal(ok.left, 2 * HOUR);
  assert.ok(ok.running);
  assert.equal(ok.due, start + 4 * HOUR);
  assert.equal(slaStatus(sla, clock(), cells, start + 3.5 * HOUR).state, "risk");
  const missed = slaStatus(sla, clock(), cells, start + 5 * HOUR);
  assert.equal(missed.state, "missed");
  assert.equal(missed.left, -HOUR);
  // Answered in time: the resolution counts now.
  const answered = clock({ respondedAt: start + HOUR, respondedElapsed: HOUR });
  const next = slaStatus(sla, answered, cells, start + 2 * HOUR);
  assert.equal(next.state, "ok");
  assert.equal(next.active, "resolution");
  assert.equal(next.left, 22 * HOUR);
  assert.ok(next.targets.response?.met);
  // Resolved in time: met, nothing runs.
  const met = slaStatus(sla, { ...answered, resolvedAt: start + 3 * HOUR, resolvedElapsed: 3 * HOUR }, cells, start + 40 * HOUR);
  assert.equal(met.state, "met");
  assert.equal(met.active, null);
  assert.ok(!met.running);
  // Answered late: missed stays, even after the resolution.
  const late = clock({ respondedAt: start + 5 * HOUR, respondedElapsed: 5 * HOUR, resolvedAt: start + 6 * HOUR, resolvedElapsed: 6 * HOUR });
  assert.equal(slaStatus(sla, late, cells, start + 7 * HOUR).state, "missed");
});

test("pauses stop the clock and move the deadline", () => {
  const cells = { prio: "Low" };
  // Paused after one hour, still paused three hours later: three hours left.
  const paused = clock({ pausedSince: start + HOUR });
  const s = slaStatus(sla, paused, cells, start + 4 * HOUR);
  assert.equal(s.state, "paused");
  assert.equal(s.left, 3 * HOUR);
  assert.ok(!s.running);
  assert.equal(s.due, null);
  assert.equal(slaLeftNow(sla, s, start + 10 * HOUR), 3 * HOUR);
  // Paused two hours before: the elapsed time leaves them out.
  const resumed = clock({ pausedMs: 2 * HOUR });
  assert.equal(slaElapsed({ ...sla.hours, holidays: [] }, resumed, start + 3 * HOUR), HOUR);
  assert.equal(slaStatus(sla, resumed, cells, start + 3 * HOUR).left, 3 * HOUR);
});

test("the client counts down from what the server sent, in working time", () => {
  // Sent at 16:00 Berlin on Monday with 2 h left: the next morning at 10:00 none.
  const sent = { left: 2 * HOUR, running: true, asOf: at("2026-12-21T15:00:00Z") };
  assert.equal(slaLeftNow(sla, sent, at("2026-12-21T16:30:00Z")), HOUR);
  assert.equal(slaLeftNow(sla, sent, at("2026-12-22T09:00:00Z")), 0);
  assert.equal(slaLeftNow(sla, sent, at("2026-12-22T10:00:00Z")), -HOUR);
});

test("the settings refuse working hours that end before they begin", () => {
  assert.throws(() => slaSchema.parse({ hours: { days: [1], from: "17:00", to: "09:00", timeZone: "UTC" } }));
  assert.throws(() => slaSchema.parse({ hours: { days: [], from: "09:00", to: "17:00", timeZone: "UTC" } }));
  const parsed = slaSchema.parse({ hours: { days: [1], from: "00:00", to: "24:00", timeZone: "UTC" } });
  assert.equal(parsed.enabled, true);
  assert.deepEqual(parsed.warn, { unit: "percent", value: 25 });
});
