import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDateValueFor } from "../modules/shared/date-values-for";
import { formatDateValueIntl } from "../modules/ui/clock-date";

// The browser's formatter (no Temporal: modules/ui/clock.ts' neighbours are on every
// page) writes a date reminder's date exactly as the server does.
test("the browser formats date values like the server (#1157)", () => {
  const values: [string, string][] = [
    ["2030-01-15T08:00", "Europe/Berlin"],
    ["2030-01-15", "Europe/Berlin"],
    ["2026-07-01T23:30", "America/New_York"],
    ["2030-01-15T08:00Z", "Asia/Tokyo"],
    ["2026-03-29T02:30", "Europe/Berlin"], // in the spring gap
    ["2026-10-25T02:30", "Europe/Berlin"], // twice in autumn
    ["2026-12-16T08:00:00.000+01:00", "Europe/Berlin"],
    ["2026-06-01T12:00", "Asia/Kolkata"],
  ];
  for (const [value, zone] of values)
    for (const [tag, hours] of [["en", 12], ["de", 24], ["en-US", 12], ["fr", 24], ["en", null]] as const)
      assert.equal(formatDateValueIntl(value, zone, tag, hours), formatDateValueFor(value, zone, tag, hours), `${value} ${zone} ${tag} ${hours}`);
  assert.equal(formatDateValueIntl("not a date", "Europe/Berlin", "en", 24), "not a date");
});
