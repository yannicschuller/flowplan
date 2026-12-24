// The times an appointment type offers (#1655, modules/appointments/slots.ts,
// config.ts): weekdays, exceptions, notice, horizon, and the days the clock
// changes. Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { configInput, defaultConfig, readAnswers, readConfig, slugOf, validPageSlug, validPhone, type TypeConfig } from "../modules/appointments/config";
import { clear, offeredStarts, stepOf } from "../modules/appointments/slots";

const HOUR = 3_600_000;
const utc = (s: string) => Date.parse(`${s}Z`);
const type = (over: Partial<TypeConfig>): TypeConfig => ({ ...defaultConfig("Europe/Berlin"), notice: 0, weekly: {}, ...over });
const day = (c: TypeConfig, date: string, now = utc(`${date}T00:00:00`) - 5 * 24 * HOUR) =>
  offeredStarts(c, utc(`${date}T00:00:00`) - 12 * HOUR, utc(`${date}T00:00:00`) + 36 * HOUR, now).map((ms) => new Date(ms).toISOString().slice(0, 16));

test("weekday ranges in the type's zone, an appointment fits whole", () => {
  const c = type({ duration: 45, weekly: { "3": [["09:00", "10:30"], ["13:00", "13:45"]] } });
  // Wednesday 2031-01-15, Berlin is UTC+1.
  assert.deepEqual(day(c, "2031-01-15"), ["2031-01-15T08:00", "2031-01-15T08:30", "2031-01-15T12:00"]);
  assert.deepEqual(day(c, "2031-01-13").filter((s) => s.startsWith("2031-01-13")), []);
  assert.equal(stepOf(15), 15);
  assert.equal(stepOf(60), 30);
});

test("an exception replaces the weekday: other times, or none", () => {
  const c = type({ duration: 60, weekly: { "3": [["09:00", "11:00"]] }, exceptions: [{ date: "2031-01-15", ranges: [] }, { date: "2031-01-18", ranges: [["10:00", "11:00"]] }] });
  assert.deepEqual(day(c, "2031-01-15"), []);
  assert.deepEqual(day(c, "2031-01-18"), ["2031-01-18T09:00"]);
});

test("spring: the skipped hour is not offered and the day keeps its wall-clock times", () => {
  // Berlin 2031-03-30: 02:00 becomes 03:00.
  const c = type({ duration: 60, weekly: { "7": [["01:00", "05:00"], ["09:00", "10:00"]] } });
  assert.deepEqual(day(c, "2031-03-30"), ["2031-03-30T00:00", "2031-03-30T00:30", "2031-03-30T01:00", "2031-03-30T01:30", "2031-03-30T02:00", "2031-03-30T07:00"]);
});

test("autumn: the repeated hour is offered twice, as two different times", () => {
  // Berlin 2031-10-26: 03:00 becomes 02:00.
  const c = type({ duration: 60, weekly: { "7": [["02:00", "04:00"], ["09:00", "10:00"]] } });
  const starts = day(c, "2031-10-26");
  assert.deepEqual(starts, ["2031-10-26T00:00", "2031-10-26T00:30", "2031-10-26T01:00", "2031-10-26T01:30", "2031-10-26T02:00", "2031-10-26T08:00"]);
  assert.equal(new Set(starts).size, starts.length);
});

test("until midnight (24:00) and a 23-hour day", () => {
  const c = type({ duration: 60, weekly: { "7": [["00:00", "24:00"]] } });
  const starts = offeredStarts(c, utc("2031-03-29T23:00"), utc("2031-03-30T22:00"), utc("2031-03-20T00:00"));
  // 23 hours, every half hour, the last one starting an hour before midnight.
  assert.equal(starts.length, 45);
  assert.equal(starts.at(-1), utc("2031-03-30T21:00"));
});

test("notice and horizon", () => {
  const c = type({ duration: 60, notice: 120, horizon: 2, weekly: { "1": [["09:00", "12:00"]], "2": [["09:00", "10:00"]], "3": [["09:00", "10:00"]], "4": [["09:00", "10:00"]] } });
  const now = utc("2031-01-13T07:30"); // Monday 08:30
  assert.deepEqual(offeredStarts(c, now, now + 10 * 24 * HOUR, now).map((ms) => new Date(ms).toISOString().slice(5, 16)), ["01-13T09:30", "01-13T10:00", "01-14T08:00", "01-15T08:00"]);
  // Held a while ago: the notice counts from then, but never a past time.
  assert.equal(offeredStarts(c, utc("2031-01-13T09:00"), utc("2031-01-13T09:01"), now, now - HOUR).length, 1);
  assert.equal(offeredStarts(c, utc("2031-01-13T09:00"), utc("2031-01-13T09:01"), utc("2031-01-13T09:00"), now - 9 * HOUR).length, 0);
});

test("touching is not overlapping", () => {
  assert.ok(clear([[10, 20]], 20, 30));
  assert.ok(clear([[10, 20]], 0, 10));
  assert.ok(!clear([[10, 20]], 19, 30));
});

test("settings: refused when wrong, read leniently when stored", () => {
  assert.ok(!configInput.safeParse({ weekly: { "1": [["10:00", "09:00"]] } }).success);
  assert.ok(!configInput.safeParse({ weekly: { "1": [["09:00", "12:00"], ["11:00", "13:00"]] } }).success);
  assert.ok(!configInput.safeParse({ place: { kind: "link", value: "javascript:alert(1)" } }).success);
  assert.ok(!configInput.safeParse({ place: { kind: "address", value: "" } }).success);
  assert.ok(!configInput.safeParse({ exceptions: [{ date: "2031-02-30", ranges: [] }] }).success);
  assert.ok(!configInput.safeParse({ questions: [{ id: "a", label: "Which?", kind: "choice", options: [] }] }).success);
  const c = readConfig('{"duration":45,"color":"nope","later":1}');
  assert.equal(c.duration, 45);
  assert.equal(c.color, "blue");
  assert.equal(c.confirm, true);
  assert.equal(readConfig("broken").duration, 30);
});

test("answers: required, one of the choices, a phone number", () => {
  const c = { ...defaultConfig(), questions: configInput.parse({ questions: [{ id: "q1", label: "Topic", kind: "short", required: true }, { id: "q2", label: "Size", kind: "choice", options: ["S", "L"] }] }).questions! };
  const phone = { "visitor-phone": "+49 30 1234567" };
  assert.ok("error" in readAnswers(c, { q1: "x" }), "the member calls: a number is needed");
  assert.ok("error" in readAnswers(c, phone));
  assert.ok("error" in readAnswers(c, { ...phone, q1: "x", q2: "XL" }));
  assert.deepEqual(readAnswers(c, { ...phone, q1: " a  b ", q2: "L", other: "ignored" }), {
    answers: [
      { id: "visitor-phone", label: "", value: "+49 30 1234567" },
      { id: "q1", label: "Topic", value: "a b" },
      { id: "q2", label: "Size", value: "L" },
    ],
  });
  assert.ok(!validPhone("call me"));
});

test("page addresses", () => {
  assert.equal(slugOf("Jörg Müßig-Łuk"), "joerg-muessig-uk");
  assert.ok(validPageSlug("anna-berg"));
  for (const bad of ["m", "ab", "Anna", "a--b", "-ab", "team", "a/b", "../x"]) assert.ok(!validPageSlug(bad), bad);
});
