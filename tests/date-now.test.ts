import { test } from "node:test";
import assert from "node:assert/strict";
import { draftDateValue, nowInZone, Temporal } from "../lib/date-values";

// "Jetzt" in a date field with a time (#904, components/date-input.tsx).
const at = (iso: string) => Temporal.Instant.from(iso);

test("now is today and the current minute in the viewer's zone", () => {
  const instant = at("2026-12-05T13:37:52.400Z");
  assert.deepEqual(nowInZone("Europe/Berlin", 1, instant), { local: "2026-12-05T14:37", occurrence: "reject" });
  assert.deepEqual(nowInZone("UTC", 1, instant), { local: "2026-12-05T13:37", occurrence: "reject" });
  // The day is the zone's: already tomorrow in Tokyo, still yesterday in Los Angeles.
  assert.equal(nowInZone("Asia/Tokyo", 1, at("2026-12-05T23:10:00Z")).local, "2026-12-06T08:10");
  assert.equal(nowInZone("America/Los_Angeles", 1, at("2026-12-05T03:10:00Z")).local, "2026-12-04T19:10");
  // The minute as a clock shows it: seconds are dropped, never rounded up.
  assert.equal(nowInZone("UTC", 1, at("2026-12-05T13:37:59.999Z")).local, "2026-12-05T13:37");
  // Saved, the draft is the same minute as an instant.
  const { local, occurrence } = nowInZone("Europe/Berlin", 1, instant);
  assert.equal(draftDateValue(local, true, occurrence, "", "Europe/Berlin"), "2026-12-05T13:37:00Z");
});

test("with minute steps now is rounded to the nearest step", () => {
  assert.equal(nowInZone("UTC", 15, at("2026-12-05T13:37:00Z")).local, "2026-12-05T13:30");
  assert.equal(nowInZone("UTC", 15, at("2026-12-05T13:38:00Z")).local, "2026-12-05T13:45");
  assert.equal(nowInZone("UTC", 5, at("2026-12-05T13:37:29Z")).local, "2026-12-05T13:35");
  assert.equal(nowInZone("UTC", 5, at("2026-12-05T13:37:30Z")).local, "2026-12-05T13:40");
  // Rounding up can reach the next day.
  assert.equal(nowInZone("Europe/Berlin", 15, at("2026-12-05T22:53:00Z")).local, "2026-12-06T00:00");
  // A step that does not divide the hour (or none) is the exact minute.
  assert.equal(nowInZone("UTC", 7, at("2026-12-05T13:37:40Z")).local, "2026-12-05T13:37");
  assert.equal(nowInZone("UTC", 0, at("2026-12-05T13:37:40Z")).local, "2026-12-05T13:37");
});

test("in the hour the clocks go back, now says which occurrence it is", () => {
  // 2026-10-25 in Berlin: 02:00–03:00 comes twice (CEST, then CET).
  const first = nowInZone("Europe/Berlin", 1, at("2026-10-25T00:30:00Z")),
    second = nowInZone("Europe/Berlin", 1, at("2026-10-25T01:30:00Z"));
  assert.deepEqual(first, { local: "2026-10-25T02:30", occurrence: "earlier" });
  assert.deepEqual(second, { local: "2026-10-25T02:30", occurrence: "later" });
  // The field saves either without asking, as the right instant.
  assert.equal(draftDateValue(first.local, true, first.occurrence, "", "Europe/Berlin"), "2026-10-25T00:30:00Z");
  assert.equal(draftDateValue(second.local, true, second.occurrence, "", "Europe/Berlin"), "2026-10-25T01:30:00Z");
});
