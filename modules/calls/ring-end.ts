// The end of a ring (#955): phones stop ringing at once – not only when the
// ring's 60 s are over – when the call was answered on another device, the
// person declined it (on any of their devices), the caller hung up before
// they answered, or the call ended.
//
// Who was rung for a running call is kept in call_rings (schema 177) with
// whether that ring is over. Ending a ring sends a `call_end` message
// through the push relay (flowplan-push PROTOCOL §6.13) to the person's app
// installations, end-to-end encrypted like every relay message: a VoIP
// push the app reports to CallKit as ended on iPhones, a data message on
// Android and UnifiedPush. Its collapse id is the ring's, so a ring still
// waiting at Apple or Google is replaced by its end. Quiet rings (do not
// disturb, modules/chat/chat-presence.ts) never got a push and get no end either.
// Sent in the background (best effort, no retry: the ring's own ttl is the
// fallback); an older relay answers `invalid`, which changes nothing here.
import { errorMessage } from "@/modules/platform/error-message";
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { mobileDevicesTable } from "@/modules/platform/db-schema/mobile-devices";
import { mobilePushRelayTable } from "@/modules/notifications/db-schema/mobile-push-relay";
import { callRingsTable } from "./db-schema/call-rings";
import { encryptForDevice, plaintextJson, relayConfig, relayTokenAad, sendToRelay, type RelayMessage, type RelaySender } from "@/modules/notifications/push-relay";
import { openSecret } from "@/modules/platform/secret-box";

export type RingEndReason = "answered" | "declined" | "cancelled" | "ended";
// Rings older than this are forgotten (a call that never ended cleanly).
const KEEP_MS = 6 * 3_600_000;
export const RING_END_TTL_S = 60;

const runtime: typeof globalThis & { flowplanRingEndSender?: RelaySender | null; flowplanRingEnds?: Set<Promise<unknown>> } = globalThis;
const pending = (runtime.flowplanRingEnds ??= new Set());
// Tests send to a fake relay.
export function setRingEndSender(send: RelaySender | null) {
  runtime.flowplanRingEndSender = send;
}
// Waits for the ends sent in the background (tests).
export async function settleRingEnds() {
  while (pending.size) await Promise.allSettled(pending);
}

// Notes who a call rang (modules/calls/store.ts ringInCall). Ringing again
// opens the ring again.
export async function noteRings(callId: string, byId: string, to: string[], quiet: ReadonlySet<string>, now = Date.now()) {
  await orm.delete(callRingsTable).where(lt(callRingsTable.at, now - KEEP_MS));
  for (const userId of to)
    await orm
      .insert(callRingsTable)
      .values({ call_id: callId, user_id: userId, by_id: byId, at: now, quiet: quiet.has(userId) ? 1 : 0, ended_at: null })
      .onConflictDoUpdate({
        target: [callRingsTable.call_id, callRingsTable.user_id],
        set: { by_id: sql`excluded.by_id`, at: sql`excluded.at`, quiet: sql`excluded.quiet`, ended_at: null },
      });
}

// Rings of a call still open (not answered, declined or ended).
export async function openRings(callId: string) {
  return await orm
    .select({ user_id: callRingsTable.user_id, by_id: callRingsTable.by_id })
    .from(callRingsTable)
    .where(and(eq(callRingsTable.call_id, callId), isNull(callRingsTable.ended_at)));
}

export type RingEndFilter = {
  // Only these people's rings (answered, declined).
  users?: string[];
  // Only the rings this person started (they hung up).
  by?: string;
  // The installation that answered or declined (it knows already).
  exceptDevice?: string | null;
};

// Ends the open rings of a call that match, and tells those people's phones.
// The number of people whose ring ended.
export async function endRings(call: { id: string; context: string }, filter: RingEndFilter, reason: RingEndReason, now = Date.now()) {
  const rows = (
    await orm
      .select({ user_id: callRingsTable.user_id, by_id: callRingsTable.by_id, quiet: callRingsTable.quiet })
      .from(callRingsTable)
      .where(and(eq(callRingsTable.call_id, call.id), isNull(callRingsTable.ended_at)))
  ).filter(
    (r) => (!filter.users || filter.users.includes(r.user_id)) && (!filter.by || r.by_id === filter.by),
  );
  for (const row of rows)
    await orm
      .update(callRingsTable)
      .set({ ended_at: now })
      .where(and(eq(callRingsTable.call_id, call.id), eq(callRingsTable.user_id, row.user_id)));
  // A call that ended forgets its rings altogether.
  if (reason === "ended") await orm.delete(callRingsTable).where(eq(callRingsTable.call_id, call.id));
  const pushed = rows.filter((r) => !Number(r.quiet)).map((r) => r.user_id);
  if (pushed.length) {
    const job = sendRingEnds(call, pushed, reason, filter.exceptDevice ?? null, now)
      .catch((error) => console.error("Ring end push failed", errorMessage(error) || "Unknown error"))
      .finally(() => {
        pending.delete(job);
      });
    pending.add(job);
  }
  return rows.length;
}

// The relay messages for these people's installations (built here, sent by
// the caller): one per installation that registered with the relay and
// gets notifications.
export async function ringEndMessages(call: { id: string; context: string }, userIds: string[], reason: RingEndReason, exceptDevice: string | null, now = Date.now()): Promise<RelayMessage[]> {
  const relay = relayConfig();
  if (!relay.enabled || !userIds.length) return [];
  const devices = await orm
    .select({ id: mobileDevicesTable.id, relay_token: mobilePushRelayTable.relay_token, public_key: mobilePushRelayTable.public_key })
    .from(mobileDevicesTable)
    .innerJoin(mobilePushRelayTable, eq(mobilePushRelayTable.device_id, mobileDevicesTable.id))
    .where(and(inArray(mobileDevicesTable.user_id, userIds), eq(mobileDevicesTable.push_enabled, 1)));
  const messages: RelayMessage[] = [];
  for (const device of devices) {
    if (device.id === exceptDevice) continue;
    let to: string;
    try {
      to = openSecret(device.relay_token, relayTokenAad(device.id));
    } catch {
      continue;
    }
    const plaintext = plaintextJson({
      title: "K-Note",
      body: "",
      url: null,
      id: `call-end-${call.id}`,
      category: null,
      data: { type: "call_end", call: call.id, context: call.context, reason },
      sentAt: Math.floor(now / 1000),
    });
    messages.push({
      to,
      type: "call_end",
      payload: encryptForDevice(device.public_key, relay.instance, plaintext),
      category: null,
      // The ring's own collapse id (modules/notifications/push.ts relayAlert): its end replaces it.
      collapseId: `call-${call.id}`.slice(0, 64),
      badge: null,
      priority: "high",
      ttl: RING_END_TTL_S,
      liveActivity: null,
    });
  }
  return messages;
}

async function sendRingEnds(call: { id: string; context: string }, userIds: string[], reason: RingEndReason, exceptDevice: string | null, now: number) {
  const messages = await ringEndMessages(call, userIds, reason, exceptDevice, now);
  const send = runtime.flowplanRingEndSender ?? sendToRelay;
  for (let i = 0; i < messages.length; i += 100) await send(messages.slice(i, i + 100));
}

// Whether anyone of a call's rings is still open (everyone declined: no).
export async function ringsOpen(callId: string) {
  return !!(await orm.select({ x: sql`1` }).from(callRingsTable).where(and(eq(callRingsTable.call_id, callId), isNull(callRingsTable.ended_at))).limit(1))[0];
}
