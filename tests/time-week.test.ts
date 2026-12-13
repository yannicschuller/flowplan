// "Zeit erfasst" of the start page's "Diese Woche" (#1044): 20 h tracked,
// 3 h added by hand on a task, and the widget showed 22,6 h – it counted
// every entry only up to now, and time added by hand ends later today.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Temporal } from "@js-temporal/polyfill";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-time-week-"));
const { id, run } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { homeData } = await import("../modules/home/home-widgets");
const { weekSeconds } = await import("../modules/mobile/mobile-widgets");
const { manualEntryStart } = await import("../modules/timetracking/time-tracking");
const { trackedTime } = await import("../modules/ui/ui/format");

const zone = "Europe/Berlin";
const at = (local: string, tz = zone) => Temporal.PlainDateTime.from(local).toZonedDateTime(tz).epochMilliseconds;
const H = 3600_000;

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("tw-owner");
const wid = await createWorkspace(owner.id, "Week");
const space = (await bootstrap(owner, wid)).spaces[0].id;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);
const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Tasks" })).id;
await act({
  action: "database.update",
  pageId,
  version: (await database(pageId)).version,
  fields: [
    { id: "title", name: "Title", type: "text" },
    { id: "spent", name: "Time", type: "time" },
  ],
  views: (await database(pageId)).views,
});
const task = createdResult(await act({ action: "row.create", pageId, cells: { title: "Task" } })).id;
// As the record's "Nachtragen" sends it (modules/timetracking/ui/record-time.tsx).
const add = async (minutes: number, date: string) => await act({ action: "time.add", pageId, rowId: task, fieldId: "spent", minutes, date, zone });
const stats = async (today: string, now: number) => {
  const result = await homeData(owner, { workspaceId: wid, today, zone, widgets: [{ id: "s", kind: "stats", config: {} }] }, now);
  return z.object({ hours: z.number(), seconds: z.number() }).parse(result.widgets[0].data);
};

test("#1044: 20 h this week plus 3 h added by hand shows 23h, not 22,6 h", async () => {
  // Wednesday 9 December 2026, 11:36 in Berlin.
  const now = at("2026-12-09T11:36");
  await add(10 * 60, "2026-12-07");
  await add(10 * 60, "2026-12-08");
  const before = await stats("2026-12-09", now);
  assert.equal(before.hours, 20);
  assert.equal(before.seconds, 20 * 3600);
  assert.equal(trackedTime(before.seconds, before.hours), "20h");
  // 3 h added today: 9:00–12:00, ending after "now" (it was 22.6).
  await add(180, "2026-12-09");
  const after = await stats("2026-12-09", now);
  assert.equal(after.hours, 23);
  assert.equal(after.seconds, 23 * 3600);
  assert.equal(trackedTime(after.seconds, after.hours), "23h");
  // The focus widget's "Diese Woche" shows the same sum.
  const result = await homeData(owner, { workspaceId: wid, today: "2026-12-09", zone, widgets: [{ id: "f", kind: "focus", config: {} }] }, now);
  const focus = z.object({ data: z.object({ weekSeconds: z.number(), todaySeconds: z.number() }) }).parse(result.widgets[0]);
  assert.equal(focus.data.weekSeconds, 23 * 3600);
  assert.equal(focus.data.todaySeconds, 3 * 3600);
  // Just after midnight the next day, still the same week and the same sum.
  assert.equal((await stats("2026-12-10", at("2026-12-10T00:05"))).seconds, 23 * 3600);
  // Next Monday it is a new week.
  assert.equal((await stats("2026-12-14", at("2026-12-14T00:05"))).seconds, 0);
});

test("#1044: time added by hand lands on its day in the person's time zone", () => {
  assert.equal(manualEntryStart("2026-12-07", 180, zone), at("2026-12-07T09:00"));
  // Far west of UTC: Monday stays Monday (9:00 UTC would be Sunday there).
  const honolulu = manualEntryStart("2026-12-07", 60, "Pacific/Honolulu")!;
  assert.equal(honolulu, at("2026-12-07T09:00", "Pacific/Honolulu"));
  // A long entry ends at midnight at the latest: it stays on its day.
  assert.equal(manualEntryStart("2026-12-07", 20 * 60, zone), at("2026-12-07T04:00"));
  assert.equal(manualEntryStart("2026-12-07", 24 * 60, zone), at("2026-12-07T00:00"));
  // An unknown zone falls back to the server's; a broken date is refused.
  assert.ok(Number.isFinite(manualEntryStart("2026-12-07", 60, "Nowhere/Else")));
  assert.equal(manualEntryStart("2026-13-40", 60, zone), null);
});

test("#1044: the week's sum at midnight and at the week's edges", () => {
  const today = "2026-12-09";
  const now = at("2026-12-09T11:36");
  const sum = (entries: { start: number; end: number | null }[]) => [...weekSeconds(entries, today, zone, now).seconds.values()].reduce((a, b) => a + b, 0) / 3600;
  // Over midnight from Sunday into Monday: only the Monday part counts.
  assert.equal(sum([{ start: at("2026-12-06T23:00"), end: at("2026-12-07T01:00") }]), 1);
  // Monday 0:30 in Berlin is still Sunday in UTC – it counts.
  assert.equal(sum([{ start: at("2026-12-07T00:30"), end: at("2026-12-07T01:30") }]), 1);
  // Over midnight from Sunday into next Monday: only the Sunday part.
  assert.equal(sum([{ start: at("2026-12-13T23:00"), end: at("2026-12-14T02:00") }]), 1);
  // A late session counts for both days.
  const days = weekSeconds([{ start: at("2026-12-08T23:00"), end: at("2026-12-09T01:00") }], today, zone, now).seconds;
  assert.equal(days.get("2026-12-08"), 3600);
  assert.equal(days.get("2026-12-09"), 3600);
  // A finished entry ending later today counts in full, a running timer up
  // to now.
  assert.equal(sum([{ start: at("2026-12-09T09:00"), end: at("2026-12-09T12:00") }]), 3);
  assert.equal(sum([{ start: at("2026-12-09T09:36"), end: null }]), 2);
  assert.equal(sum([{ start: now - 30 * 60_000, end: null }, { start: at("2026-12-07T09:00"), end: at("2026-12-07T09:00") + 2 * H }]), 2.5);
});

test("#1044: shown like time everywhere else", () => {
  assert.equal(trackedTime(23 * 3600, 23), "23h");
  assert.equal(trackedTime(undefined, 22.6), "22h 36m");
  assert.equal(trackedTime(undefined, undefined), "0m");
});
