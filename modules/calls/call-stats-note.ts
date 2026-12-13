// The call's side of the chat and call statistics (modules/admin/comms-stats.ts):
// what a change of a call adds to the open row. Cut verbatim out of
// comms-stats.ts: it reads the guests' extra participants (./extras), which
// admin must not import; the counting that follows (finishCall) stays there.
import { count, eq } from "drizzle-orm";
import { run, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { finishCall, firstNumber } from "@/modules/admin/comms-stats";
import { metricsEnabled } from "@/modules/platform/metrics";

// After every change of a call (modules/calls/call-features.ts): its largest
// size so far and captions; at its end it is counted.
export async function noteCallChanged(row: { id: string; started_at: number; captions?: string | null }, ended: boolean, now = Date.now()) {
  if (!metricsEnabled()) return;
  if (ended) {
    await finishCall(row.id, now);
    return;
  }
  const members = await firstNumber(orm.select({ n: count() }).from(callMembersTable).where(eq(callMembersTable.call_id, row.id)));
  const { extraParticipants } = await import("./extras");
  const guests = (await extraParticipants(row.id).catch(() => [])).length;
  // Raw: sql.greatest is dialect SQL (MAX on SQLite, greatest on PostgreSQL).
  await run(
    `INSERT INTO metrics_calls_open(call_id,started_at,seen_at,peak_people,peak_guests,captions) VALUES(?,?,?,?,?,?) ON CONFLICT(call_id) DO UPDATE SET seen_at=excluded.seen_at,peak_people=${sql.greatest("metrics_calls_open.peak_people", "excluded.peak_people")},peak_guests=${sql.greatest("metrics_calls_open.peak_guests", "excluded.peak_guests")},captions=${sql.greatest("metrics_calls_open.captions", "excluded.captions")}`,
    row.id,
    Number(row.started_at) || now,
    now,
    members + guests,
    guests,
    row.captions ? 1 : 0,
  );
}
