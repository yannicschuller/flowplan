// The end of a ring (#955): phones stop ringing at once – not only when the
// ring's 60 s are over – when the call was answered on another device, the
// person declined it (on any of their devices), the caller hung up before
// they answered, or the call ended.
//
// Who was rung for a running call is kept in call_rings (schema 175) with
// whether that ring is over. Ending a ring sends a `call_end` message
// through the push relay (flowplan-push PROTOCOL §6.13) to the person's app
// installations, end-to-end encrypted like every relay message: a VoIP
// push the app reports to CallKit as ended on iPhones, a data message on
// Android and UnifiedPush. Its collapse id is the ring's, so a ring still
// waiting at Apple or Google is replaced by its end. Quiet rings (do not
// disturb, lib/chat-presence.ts) never got a push and get no end either.
// Sent in the background (best effort, no retry: the ring's own ttl is the
// fallback); an older relay answers `invalid`, which changes nothing here.
import { all, one, run } from "../db";
import { encryptForDevice, plaintextJson, relayConfig, relayTokenAad, sendToRelay, type RelayMessage, type RelaySender } from "../push-relay";
import { openSecret } from "../secret-box";

export type RingEndReason = "answered" | "declined" | "cancelled" | "ended";
// Rings older than this are forgotten (a call that never ended cleanly).
const KEEP_MS = 6 * 3_600_000;
export const RING_END_TTL_S = 60;

const runtime = globalThis as { flowplanRingEndSender?: RelaySender | null; flowplanRingEnds?: Set<Promise<unknown>> };
const pending = (runtime.flowplanRingEnds ??= new Set());
// Tests send to a fake relay.
export function setRingEndSender(send: RelaySender | null) {
  runtime.flowplanRingEndSender = send;
}
// Waits for the ends sent in the background (tests).
export async function settleRingEnds() {
  while (pending.size) await Promise.allSettled([...pending]);
}

// Notes who a call rang (lib/calls/store.ts ringInCall). Ringing again
// opens the ring again.
export async function noteRings(callId: string, byId: string, to: string[], quiet: ReadonlySet<string>, now = Date.now()) {
  await run("DELETE FROM call_rings WHERE at<?", now - KEEP_MS);
  for (const userId of to)
    await run(
      "INSERT INTO call_rings(call_id,user_id,by_id,at,quiet,ended_at) VALUES(?,?,?,?,?,NULL) ON CONFLICT(call_id,user_id) DO UPDATE SET by_id=excluded.by_id,at=excluded.at,quiet=excluded.quiet,ended_at=NULL",
      callId,
      userId,
      byId,
      now,
      quiet.has(userId) ? 1 : 0,
    );
}

// Rings of a call still open (not answered, declined or ended).
export async function openRings(callId: string) {
  return await all<{ user_id: string; by_id: string | null }>("SELECT user_id,by_id FROM call_rings WHERE call_id=? AND ended_at IS NULL", callId);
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
  const rows = (await all<{ user_id: string; by_id: string | null; quiet: number }>("SELECT user_id,by_id,quiet FROM call_rings WHERE call_id=? AND ended_at IS NULL", call.id)).filter(
    (r) => (!filter.users || filter.users.includes(r.user_id)) && (!filter.by || r.by_id === filter.by),
  );
  for (const row of rows) await run("UPDATE call_rings SET ended_at=? WHERE call_id=? AND user_id=?", now, call.id, row.user_id);
  // A call that ended forgets its rings altogether.
  if (reason === "ended") await run("DELETE FROM call_rings WHERE call_id=?", call.id);
  const pushed = rows.filter((r) => !Number(r.quiet)).map((r) => r.user_id);
  if (pushed.length) {
    const job = sendRingEnds(call, pushed, reason, filter.exceptDevice ?? null, now).catch((error) => console.error("Ring end push failed", (error as Error)?.message));
    pending.add(job);
    void job.finally(() => pending.delete(job));
  }
  return rows.length;
}

// The relay messages for these people's installations (built here, sent by
// the caller): one per installation that registered with the relay and
// gets notifications.
export async function ringEndMessages(call: { id: string; context: string }, userIds: string[], reason: RingEndReason, exceptDevice: string | null, now = Date.now()): Promise<RelayMessage[]> {
  const relay = relayConfig();
  if (!relay.enabled || !userIds.length) return [];
  const devices = await all<{ id: string; relay_token: string; public_key: string }>(
    `SELECT md.id,r.relay_token,r.public_key FROM mobile_devices md JOIN mobile_push_relay r ON r.device_id=md.id WHERE md.user_id IN (${userIds.map(() => "?").join(",")}) AND md.push_enabled=1`,
    ...userIds,
  );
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
      title: "Flowplan",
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
      // The ring's own collapse id (lib/push.ts relayAlert): its end replaces it.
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
  return !!(await one("SELECT 1 x FROM call_rings WHERE call_id=? AND ended_at IS NULL LIMIT 1", callId));
}
