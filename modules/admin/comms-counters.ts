// The day counters of modules/admin/comms-stats.ts (one row per local day
// in metrics_comms_day): the counter names and the one-statement addition
// they share. Cut out so the transcription quota can note its settled
// seconds here without loading the whole comms statistics (its live and
// health reads, the call extras and the media status).
import { sql as q } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { metricsCommsDayTable } from "@/modules/platform/db-schema/metrics-comms-day";
import { localDay, metricsEnabled } from "@/modules/platform/metrics";

export const COUNTERS = [
  "calls",
  "call_seconds",
  "call_people",
  "call_guests",
  "calls_media_server",
  "calls_captions",
  "calls_ice",
  "calls_relay",
  "recordings",
  "recording_bytes",
  "transcribed_seconds",
  "chat_messages",
  "active_channels",
] as const;
export type Counter = (typeof COUNTERS)[number];
export type Counts = Partial<Record<Counter, number>>;
export const cd = metricsCommsDayTable;
// Adds to the day's counters (one statement, created when missing).
export async function add(day: string, counts: Counts) {
  const keys = COUNTERS.filter((k) => Number(counts[k]) > 0);
  if (!keys.length) return;
  await orm
    .insert(cd)
    .values({ day, ...Object.fromEntries(keys.map((k) => [k, Math.round(Number(counts[k]))])) })
    .onConflictDoUpdate({ target: cd.day, set: Object.fromEntries(keys.map((k) => [k, q`${cd[k]} + excluded.${q.identifier(k)}`])) });
}

// Seconds of audio a transcription service took (modules/transcription/transcription-quota.ts).
export async function noteTranscriptionSeconds(seconds: number, now = Date.now()) {
  if (!metricsEnabled() || !(seconds > 0)) return;
  await add(localDay(now), { transcribed_seconds: seconds });
}
