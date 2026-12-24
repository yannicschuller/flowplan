// Public holidays worked out from their rules (#1667,
// modules/appointments/holidays.ts) and what they do to an appointment type's
// times. The dates of these years are fixed facts, not computed here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Temporal } from "@js-temporal/polyfill";
import { COUNTRIES, COUNTRY_CODES, HOLIDAY_KEYS, easter, holidayOn, holidaysBetween, regionsOf } from "../modules/appointments/holidays";
import { configInput, defaultConfig, readConfig } from "../modules/appointments/config";
import { rangesOf } from "../modules/appointments/slots";
import { holidayName } from "../modules/appointments/ui/labels";

const days = (country: string, region: string | null, year: number) => holidaysBetween({ country, region }, `${year}-01-01`, `${year}-12-31`).map((h) => h.date.slice(5)).join(" ");

test("Easter", () => {
  for (const day of ["2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28", "2030-04-21", "2038-04-25"]) assert.equal(new Date(easter(Number(day.slice(0, 4)))).toISOString().slice(0, 10), day);
});
test("countries and regions", () => {
  assert.equal(days("DE", null, 2027), "01-01 03-26 03-29 05-01 05-06 05-17 10-03 12-25 12-26");
  assert.equal(days("DE", "BY", 2027), "01-01 01-06 03-26 03-29 05-01 05-06 05-17 05-27 10-03 11-01 12-25 12-26");
  assert.equal(holidayOn({ country: "DE", region: "SN" }, "2027-11-17"), "Buß- und Bettag");
  assert.equal(days("AT", null, 2027), "01-01 01-06 03-29 05-01 05-06 05-17 05-27 08-15 10-26 11-01 12-08 12-25 12-26");
  assert.equal(days("FR", "AM", 2027), "01-01 03-26 03-29 05-01 05-06 05-08 05-17 07-14 08-15 11-01 11-11 12-25 12-26");
  assert.equal(holidayOn({ country: "CH", region: "GE" }, "2029-09-06"), "Jeûne genevois");
  assert.equal(holidayOn({ country: "CH", region: "GL" }, "2026-04-02"), null, "Maundy Thursday");
  assert.equal(holidayOn({ country: "CH", region: "GL" }, "2026-04-09"), "Näfelser Fahrt");
  assert.equal(holidayOn({ country: "NL", region: null }, "2031-04-26"), "Koningsdag");
  assert.equal(holidayOn({ country: "SE", region: null }, "2027-06-26"), "Midsommardagen");
  assert.equal(holidayOn({ country: "IE", region: null }, "2027-02-01"), "St Brigid’s Day");
});
test("days off instead of a weekend", () => {
  assert.equal(days("GB", "EAW", 2027), "01-01 03-26 03-29 05-03 05-31 08-30 12-25 12-26 12-27 12-28");
  assert.equal(days("GB", "SCT", 2028), "01-01 01-02 01-03 01-04 04-14 05-01 05-29 08-07 11-30 12-25 12-26");
  // New Year's Day of 2028 is a Saturday: off on the Friday before.
  assert.equal(days("US", null, 2027), "01-01 01-18 02-15 05-31 06-18 06-19 07-04 07-05 09-06 10-11 11-11 11-25 12-24 12-25 12-31");
});
test("every rule gives a day, every shared name is translated", () => {
  const t = (de: string) => `*${de}`;
  for (const country of COUNTRY_CODES) {
    for (const [, name, regions] of COUNTRIES[country].rules) {
      if ((HOLIDAY_KEYS as readonly string[]).includes(name)) assert.notEqual(holidayName(name, t), name);
      else assert.ok(!/^[a-z-]+$/.test(name), `${country}: ${name} is no known key`);
      for (const r of regions?.split(" ") ?? []) assert.ok(Object.hasOwn(regionsOf(country), r), `${country} ${r}`);
    }
    for (const region of [null, ...Object.keys(regionsOf(country))]) for (let y = 2026; y < 2040; y++) assert.match(days(country, region, y), /^(\d\d-\d\d ?)+$/);
  }
});
test("a holiday blocks the day, a day of one's own or an opened one does not", () => {
  const holidays = { country: "DE", region: null, open: ["2027-05-06"] };
  const c = { ...defaultConfig("Europe/Berlin"), holidays };
  const on = (day: string, config: Pick<typeof c, "weekly" | "exceptions"> & { holidays: typeof holidays | null } = c) => rangesOf(config, Temporal.PlainDate.from(day));
  assert.deepEqual(on("2027-05-17"), []);
  assert.deepEqual(on("2027-05-06"), [["09:00", "17:00"]]);
  assert.deepEqual(on("2027-05-17", { ...c, exceptions: [{ date: "2027-05-17", ranges: [["10:00", "11:00"]] }] }), [["10:00", "11:00"]]);
  assert.deepEqual(on("2027-05-17", { ...c, holidays: null }), [["09:00", "17:00"]]);
  assert.ok(!configInput.safeParse({ holidays: { country: "XX" } }).success);
  assert.ok(!configInput.safeParse({ holidays: { country: "DE", region: "ZH" } }).success);
  assert.ok(!configInput.safeParse({ holidays: { country: "DE", region: "toString" } }).success);
  assert.equal(readConfig({ holidays: { country: "XX" } }).holidays, null);
});
