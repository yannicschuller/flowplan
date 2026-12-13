// Administration → Benutzer (#1056): Live (open and in use now) versus
// "Heute aktiv" (since midnight in the viewer's time zone) versus the 30
// days, and DAU / WAU / MAU from the last activity Flowplan already keeps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nowText } from "../modules/platform/db-driver/dialect";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-users-live-"));
const { id, run } = await import("../modules/platform/db");
const { adminGroup } = await import("../modules/auth/auth");
const { recordActivity, userActivity } = await import("../modules/admin/user-activity");
const { ONLINE_MS } = await import("../modules/admin/user-activity-state");
const { activityCounts, activeSince, isLive, midnightIn, DAU_MS, WAU_MS, MAU_MS } = await import("../modules/admin/user-activity-counts");

const MIN = 60_000,
  HOUR = 60 * MIN,
  DAY = 24 * HOUR;

test("midnight in the viewer's time zone, also across a daylight-saving change", () => {
  // 11 Dec 2026, 10:30 UTC.
  const now = Date.UTC(2026, 11, 11, 10, 30);
  assert.equal(midnightIn(now, "UTC"), Date.UTC(2026, 11, 11));
  // Berlin (UTC+1 in winter): midnight was 23:00 UTC the day before.
  assert.equal(midnightIn(now, "Europe/Berlin"), Date.UTC(2026, 11, 10, 23));
  // New York (UTC-5): still 05:30 on the 11th, midnight was 05:00 UTC.
  assert.equal(midnightIn(now, "America/New_York"), Date.UTC(2026, 11, 11, 5));
  // Tokyo (UTC+9): already 19:30 on the 11th.
  assert.equal(midnightIn(now, "Asia/Tokyo"), Date.UTC(2026, 11, 10, 15));
  // Kolkata (UTC+5:30), half-hour offset.
  assert.equal(midnightIn(now, "Asia/Kolkata"), Date.UTC(2026, 11, 10, 18, 30));
  // Just before and just after local midnight in Berlin.
  assert.equal(midnightIn(Date.UTC(2026, 11, 10, 22, 59), "Europe/Berlin"), Date.UTC(2026, 11, 9, 23));
  assert.equal(midnightIn(Date.UTC(2026, 11, 10, 23, 0), "Europe/Berlin"), Date.UTC(2026, 11, 10, 23));
  // 29 Mar 2026: Berlin moves from +1 to +2 at 02:00 – midnight is still
  // at +1 (23:00 UTC the day before), noon is at +2.
  assert.equal(midnightIn(Date.UTC(2026, 2, 29, 10), "Europe/Berlin"), Date.UTC(2026, 2, 28, 23));
  // 25 Oct 2026: back from +2 to +1 – midnight was at +2.
  assert.equal(midnightIn(Date.UTC(2026, 9, 25, 12), "Europe/Berlin"), Date.UTC(2026, 9, 24, 22));
  // Without a zone: the device's (the browser of the viewing admin).
  const local = new Date(now);
  local.setHours(0, 0, 0, 0);
  assert.equal(midnightIn(now), local.getTime());
});

test("live is the green dot; today, 30 days and DAU / WAU / MAU follow the last activity", () => {
  const now = Date.UTC(2026, 11, 11, 10, 30);
  const midnight = midnightIn(now, "Europe/Berlin"); // 23:00 UTC yesterday
  const people = {
    // Open and in use: live (and active today, DAU …).
    live: { openAt: now - 30_000, activeAt: now - 10_000 },
    // Open in a tab, last used 9 minutes ago: not live, but today.
    idle: { openAt: now - 30_000, activeAt: now - 9 * MIN },
    // Used 11 hours ago (23:30 UTC, after Berlin's midnight): today.
    early: { openAt: now - 11 * HOUR, activeAt: now - 11 * HOUR },
    // Used 12 hours ago (22:30 UTC, before Berlin's midnight): DAU, not today.
    yesterday: { openAt: now - 12 * HOUR, activeAt: now - 12 * HOUR },
    // 3 days: WAU and MAU.
    week: { openAt: null, activeAt: now - 3 * DAY },
    // 20 days: MAU only.
    month: { openAt: null, activeAt: now - 20 * DAY },
    // 40 days: none of them.
    old: { openAt: null, activeAt: now - 40 * DAY },
    // Never here.
    never: { openAt: null, activeAt: null },
  };
  assert.equal(isLive(people.live, now), true);
  assert.equal(isLive(people.idle, now), false);
  assert.equal(isLive(people.never, now), false);
  assert.equal(isLive(undefined, now), false);
  // Live ends with the missed pings.
  assert.equal(isLive({ openAt: now - ONLINE_MS - 1, activeAt: now - ONLINE_MS - 1 }, now), false);
  assert.equal(activeSince(people.early, midnight), true);
  assert.equal(activeSince(people.yesterday, midnight), false);
  assert.equal(activeSince(people.never, midnight), false);

  assert.deepEqual(activityCounts(Object.values(people), now, midnight), { live: 1, today: 3, dau: 4, wau: 5, mau: 6 });
  // The same moment in New York: midnight was 05:00 UTC, so only the last
  // hours count as today.
  assert.equal(activityCounts(Object.values(people), now, midnightIn(now, "America/New_York")).today, 2);
  // The edges: exactly 24 h / 7 / 30 days ago still counts.
  assert.deepEqual(
    activityCounts([{ openAt: null, activeAt: now - DAU_MS }, { openAt: null, activeAt: now - WAU_MS }, { openAt: null, activeAt: now - MAU_MS }, { openAt: null, activeAt: now - MAU_MS - 1 }], now, now),
    { live: 0, today: 0, dau: 1, wau: 2, mau: 3 },
  );
  assert.deepEqual(activityCounts([], now, midnight), { live: 0, today: 0, dau: 0, wau: 0, mau: 0 });
});

test("the counts come from the stored times: pings, else the sessions' last request", async () => {
  const person = async (isAdmin = false): Promise<Identity> => {
    const userId = id();
    const created_at = nowText();
    await run("INSERT INTO users(id,subject,email,name,created_at) VALUES(?,?,?,?,?)", userId, `s-${userId}`, `${userId}@example.test`, "Mia", created_at);
    return { id: userId, name: "Mia", email: "", groups: isAdmin ? [adminGroup()] : [], isAdmin, disabled: 0, created_at };
  };
  const admin = await person(true);
  const now = Date.now();
  const live = await person(),
    idle = await person(),
    viaSession = await person(),
    never = await person();
  await recordActivity(live, { idleMs: 5_000 }, now - 20_000);
  await recordActivity(idle, { idleMs: 20 * MIN }, now - 20_000);
  // No pings (an older app): the session's last request counts as activity.
  await run("INSERT INTO sessions(token,user_id,groups_json,expires,last_seen) VALUES(?,?,?,?,?)", `t-${id()}`, viaSession.id, "[]", now + DAY, now - 3 * DAY);
  const times = new Map((await userActivity(admin)).map((a) => [a.id, a]));
  const counts = activityCounts([live, idle, viaSession, never].map((p) => times.get(p.id)), now, now - HOUR);
  assert.deepEqual(counts, { live: 1, today: 2, dau: 2, wau: 3, mau: 3 });
});
