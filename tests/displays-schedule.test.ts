// When a display is on and which playlist is due (#1473,
// modules/displays/schedule.ts): windows by weekday, across midnight and over
// the days the clocks change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { displaySchedule, powerAt, slotAt } from "../modules/displays/schedule";

const ZONE = "Europe/Berlin";
const at = (iso: string) => Date.parse(iso);
const plan = (power: object[], slots: object[] = []) => displaySchedule.parse({ power, slots });
const ALL = [1, 2, 3, 4, 5, 6, 7];

test("without windows a display is always on", () => {
  assert.deepEqual(powerAt(plan([]), ZONE, at("2026-06-10T03:00:00Z")), { on: true, until: null });
});

test("office hours: off at night and over the weekend, until the next window", () => {
  const office = plan([{ days: [1, 2, 3, 4, 5], from: "07:00", to: "19:00" }]);
  // Wednesday 10:00 in Berlin (summer, UTC+2).
  assert.deepEqual(powerAt(office, ZONE, at("2026-06-10T08:00:00Z")), { on: true, until: at("2026-06-10T17:00:00Z") });
  // The end is not part of it, the start is.
  assert.equal(powerAt(office, ZONE, at("2026-06-10T17:00:00Z")).on, false);
  assert.equal(powerAt(office, ZONE, at("2026-06-11T05:00:00Z")).on, true);
  // Friday evening: until Monday 07:00.
  assert.deepEqual(powerAt(office, ZONE, at("2026-06-12T18:00:00Z")), { on: false, until: at("2026-06-15T05:00:00Z") });
});

test("a window across midnight belongs to the day it starts on", () => {
  const night = plan([{ days: [5], from: "22:00", to: "06:00" }]);
  assert.deepEqual(powerAt(night, ZONE, at("2026-06-13T01:00:00Z")), { on: true, until: at("2026-06-13T04:00:00Z") }, "Saturday 03:00");
  assert.equal(powerAt(night, ZONE, at("2026-06-14T01:00:00Z")).on, false, "Sunday 03:00");
  assert.equal(powerAt(night, ZONE, at("2026-06-12T01:00:00Z")).on, false, "Friday 03:00: Thursday has none");
  // Sunday runs into Monday, the week's edge.
  assert.equal(powerAt(plan([{ days: [7], from: "22:00", to: "06:00" }]), ZONE, at("2026-06-15T01:00:00Z")).on, true);
});

test("the same time twice is a whole day, and windows that touch are one", () => {
  const day = plan([{ days: [3], from: "00:00", to: "00:00" }]);
  assert.deepEqual(powerAt(day, ZONE, at("2026-06-10T12:00:00Z")), { on: true, until: at("2026-06-10T22:00:00Z") });
  const touching = plan([
    { days: [3], from: "08:00", to: "12:00" },
    { days: [3], from: "12:00", to: "18:00" },
  ]);
  assert.equal(powerAt(touching, ZONE, at("2026-06-10T08:00:00Z")).until, at("2026-06-10T16:00:00Z"), "nothing changes at noon");
  assert.deepEqual(powerAt(plan([{ days: ALL, from: "00:00", to: "00:00" }]), ZONE, at("2026-06-10T12:00:00Z")).on, true);
});

test("the clocks go forward: the wall clock counts, a time that does not exist comes after the jump", () => {
  // 29 March 2026: 02:00 becomes 03:00 in Berlin (01:00 UTC).
  const morning = plan([{ days: ALL, from: "07:00", to: "19:00" }]);
  assert.equal(powerAt(morning, ZONE, at("2026-03-28T20:00:00Z")).until, at("2026-03-29T05:00:00Z"), "07:00 is UTC+2 now");
  const missing = plan([{ days: [7], from: "02:30", to: "04:00" }]);
  assert.deepEqual(powerAt(missing, ZONE, at("2026-03-29T00:30:00Z")), { on: false, until: at("2026-03-29T01:30:00Z") });
  assert.equal(powerAt(missing, ZONE, at("2026-03-29T01:45:00Z")).on, true, "03:45 summer time");
});

test("the clocks go back: a night is an hour longer, a time that exists twice is the first", () => {
  // 25 October 2026: 03:00 becomes 02:00 in Berlin (01:00 UTC).
  const night = plan([{ days: [6], from: "22:00", to: "06:00" }]);
  assert.deepEqual(powerAt(night, ZONE, at("2026-10-24T21:00:00Z")), { on: true, until: at("2026-10-25T05:00:00Z") });
  const twice = plan([{ days: [7], from: "02:30", to: "04:00" }]);
  assert.equal(powerAt(twice, ZONE, at("2026-10-25T00:00:00Z")).until, at("2026-10-25T00:30:00Z"));
});

test("playlists by time of day: the first due one with items, else the default", () => {
  const day = plan(
    [],
    [
      { id: "am", name: "Morning", days: [1, 2, 3, 4, 5], from: "07:00", to: "10:00" },
      { id: "late", name: "Late", days: [3], from: "09:00", to: "12:00" },
    ],
  );
  const both = new Set(["", "am", "late"]);
  assert.deepEqual(slotAt(day, ZONE, at("2026-06-10T06:00:00Z"), both), { slot: "am", until: at("2026-06-10T08:00:00Z") });
  assert.deepEqual(slotAt(day, ZONE, at("2026-06-10T08:30:00Z"), both), { slot: "late", until: at("2026-06-10T10:00:00Z") });
  assert.equal(slotAt(day, ZONE, at("2026-06-10T14:00:00Z"), both).slot, "");
  assert.deepEqual(slotAt(day, ZONE, at("2026-06-10T06:00:00Z"), new Set([""])), { slot: "", until: null }, "empty playlists never show");
});

test("a plan is checked before it is stored", () => {
  for (const bad of [
    { power: [{ days: [], from: "07:00", to: "19:00" }] },
    { power: [{ days: [8], from: "07:00", to: "19:00" }] },
    { power: [{ days: [1], from: "7:00", to: "19:00" }] },
    { power: [{ days: [1], from: "07:00", to: "24:00" }] },
    { slots: [{ id: "a", name: "A", days: [1], from: "07:00", to: "08:00" }, { id: "a", name: "B", days: [1], from: "07:00", to: "08:00" }] },
  ])
    assert.equal(displaySchedule.safeParse(bad).success, false, JSON.stringify(bad));
  assert.deepEqual(plan([{ days: [3, 1, 3], from: "07:00", to: "19:00" }]).power[0].days, [1, 3]);
});
