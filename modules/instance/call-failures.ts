// The failed connections of calls per day, read side (see
// modules/calls/failures.ts, which counts them and re-exports callFailures):
// the administration's check of TURN and its recommendation read it without
// importing the calls. Counted per day only, in instance_settings
// ("calls-failures": { "YYYY-MM-DD": n }), kept for KEEP_DAYS.
import { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";

export const KEY = "calls-failures";
export const KEEP_DAYS = 14;
export const DAY = 86_400_000;
export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

type Counts = Record<string, number>;
function isCount(value: z.JSONType): value is number {
  return value === Infinity || (Number.isFinite(value) && Number(value) >= 0);
}
export async function stored(): Promise<Counts> {
  try {
    const [row] = await orm.select({ value: instanceSettingsTable.value }).from(instanceSettingsTable).where(eq(instanceSettingsTable.key, KEY)).limit(1);
    const raw: z.JSONType = JSON.parse(row?.value || "{}");
    if (!z.util.isObject(raw)) return {};
    const counts: Counts = {};
    for (const [day, count] of Object.entries(raw)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      if (isCount(count)) counts[day] = count;
    }
    return counts;
  } catch {
    return {};
  }
}
// The failed connections of the last `days` days (today included).
export async function callFailures(now = Date.now(), days = 7) {
  const counts = await stored();
  let n = 0;
  for (let i = 0; i < days; i++) n += counts[dayOf(now - i * DAY)] ?? 0;
  return n;
}
