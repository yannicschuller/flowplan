// Connections of calls that did not come about (#952): without a TURN
// server, browsers behind strict firewalls cannot reach each other. The
// person sees why in the call (modules/calls/ui/call-panel.tsx); the
// administrators get a recommendation (modules/admin/recommendations.ts, "calls-turn")
// to set up TURN. Media is never relayed through Flowplan itself.
//
// Counted per day only – no call, person, address or time of day – in
// instance_settings ("calls-failures": { "YYYY-MM-DD": n }), kept for
// KEEP_DAYS. Each pair of participants of a call counts at most once.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { DAY, dayOf, KEEP_DAYS, KEY, stored } from "@/modules/instance/call-failures";
export { callFailures } from "@/modules/instance/call-failures";
import { callDevicesTable } from "./db-schema/call-devices";
import type { Identity } from "@/modules/shared/types";

const runtime: typeof globalThis & { flowplanCallFailures?: Set<string> } = globalThis;
const seen = (runtime.flowplanCallFailures ??= new Set());
// A participant's browser reports that its connection to `peer` failed.
// False when it was counted already (the same pair in the same call).
export async function noteCallFailure(user: Identity, callId: string, clientId: string, peer: string, now = Date.now()) {
  const peerId = z.uuid().parse(peer);
  // From a person's main device or one they added (modules/calls/store.ts "Devices").
  const [member] = await orm
    .select({ client_id: callMembersTable.client_id })
    .from(callMembersTable)
    .where(and(eq(callMembersTable.call_id, callId), eq(callMembersTable.user_id, user.id)))
    .limit(1);
  const added = member && member.client_id !== clientId ? (await orm.select({ x: sql`1` }).from(callDevicesTable).where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.client_id, clientId), eq(callDevicesTable.user_id, user.id))).limit(1))[0] : null;
  if (!member || (member.client_id !== clientId && !added)) throw new HttpError(409, "Du bist nicht (mehr) in diesem Anruf.");
  // The peer: a person's main device (their account id) or an added one.
  const [peerMember] = await orm.select({ x: sql`1` }).from(callMembersTable).where(and(eq(callMembersTable.call_id, callId), eq(callMembersTable.user_id, peerId))).limit(1);
  if (!peerMember && !(await orm.select({ x: sql`1` }).from(callDevicesTable).where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.peer_id, peerId))).limit(1))[0]) return false;
  const key = `${callId}:${[user.id, peerId].sort().join(":")}`;
  if (seen.has(key)) return false;
  if (seen.size > 10_000) seen.clear();
  seen.add(key);
  const counts = await stored();
  const today = dayOf(now);
  counts[today] = (counts[today] ?? 0) + 1;
  const keep = new Set(Array.from({ length: KEEP_DAYS }, (_, i) => dayOf(now - i * DAY)));
  const kept = Object.fromEntries(Object.entries(counts).filter(([d]) => keep.has(d)));
  await orm
    .insert(instanceSettingsTable)
    .values({ key: KEY, value: JSON.stringify(kept) })
    .onConflictDoUpdate({ target: instanceSettingsTable.key, set: { value: sql`excluded.value` } });
  return true;
}
