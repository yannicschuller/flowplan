// Administration → Benutzer (#1056): who is live, who was here today, and
// DAU / WAU / MAU – all from the two times per account Flowplan already
// keeps (modules/admin/user-activity.ts: the app's last ping and last use, else the
// sessions' last request). No new tracking: an account counts for a period
// when its last activity falls into it. Runs in the browser (the list has
// every account's times already), so counting costs no query.
import { activityState, type UserActivity } from "./user-activity-state";

const DAY = 86_400_000;
export const DAU_MS = DAY;
export const WAU_MS = 7 * DAY;
export const MAU_MS = 30 * DAY;

type Times = Pick<UserActivity, "openAt" | "activeAt">;
export type ActivityCounts = { live: number; today: number; dau: number; wau: number; mau: number };

// The local wall clock of `at` in `timeZone`, as if it were UTC.
function wallClock(at: number, timeZone: string) {
  const parts: Record<string, number> = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(at)
      .map((p) => [p.type, Number(p.value)]),
  );
  return { y: parts.year, m: parts.month, d: parts.day, ms: Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second) };
}

// The start of the day that contains `now` in `timeZone` (the viewing
// administrator's zone; the browser's when none is given). Across a
// daylight-saving change the zone's offset at midnight counts, not now's.
export function midnightIn(now: number, timeZone?: string): number {
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  try {
    const w = wallClock(now, zone);
    const day = Date.UTC(w.y, w.m - 1, w.d);
    const guess = day - (w.ms - Math.floor(now / 1000) * 1000);
    const offset = wallClock(guess, zone).ms - Math.floor(guess / 1000) * 1000;
    // (A day that starts at 01:00 because the clock jumps at midnight
    // starts at the jump, which this lands on as well.)
    return Math.min(day - offset, now);
  } catch {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
}

// Live: the app is open right now and in use (the green "Jetzt aktiv" dot).
export const isLive = (a: Times | undefined, now: number) => activityState(a, now) === "active";
// When the account was last in use (null: never).
export const lastActiveAt = (a: Times | undefined) => a?.activeAt ?? null;
// Used since `since`.
export const activeSince = (a: Times | undefined, since: number) => {
  const at = lastActiveAt(a);
  return at !== null && at >= since;
};

// The counts over the given accounts (the caller leaves out disabled ones).
export function activityCounts(list: Iterable<Times | undefined>, now: number, midnight: number): ActivityCounts {
  const counts: ActivityCounts = { live: 0, today: 0, dau: 0, wau: 0, mau: 0 };
  for (const a of list) {
    if (isLive(a, now)) counts.live++;
    const at = lastActiveAt(a);
    if (at === null) continue;
    if (at >= midnight) counts.today++;
    if (at >= now - DAU_MS) counts.dau++;
    if (at >= now - WAU_MS) counts.wau++;
    if (at >= now - MAU_MS) counts.mau++;
  }
  return counts;
}
