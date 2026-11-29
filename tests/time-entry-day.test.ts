import { test } from "node:test";
import assert from "node:assert/strict";
import { timeEntryDay } from "../lib/durations";

// #720: a time entry added by hand is logged on the local day, not the UTC
// day (toISOString) – late evening west of UTC, early morning east of it.
test("a time entry added by hand defaults to the local day", () => {
  const zone = process.env.TZ;
  try {
    process.env.TZ = "America/Los_Angeles";
    // 21:30 on 9 March in Los Angeles is already 10 March in UTC.
    assert.equal(timeEntryDay("", new Date("2026-03-10T05:30:00Z")), "2026-03-09");
    process.env.TZ = "Asia/Tokyo";
    // 05:00 on 10 March in Tokyo is still 9 March in UTC.
    assert.equal(timeEntryDay("", new Date("2026-03-09T20:00:00Z")), "2026-03-10");
    // A day chosen by hand stays.
    assert.equal(timeEntryDay("2026-01-02", new Date("2026-03-09T20:00:00Z")), "2026-01-02");
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});
