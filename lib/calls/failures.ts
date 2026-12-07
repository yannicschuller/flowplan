// Connections of calls that did not come about (#952): without a TURN
// server, browsers behind strict firewalls cannot reach each other. The
// person sees why in the call (components/calls/call-panel.tsx); the
// administrators get a recommendation (lib/recommendations.ts, "calls-turn")
// to set up TURN. Media is never relayed through Flowplan itself.
//
// Counted per day only – no call, person, address or time of day – in
// instance_settings ("calls-failures": { "YYYY-MM-DD": n }), kept for
// KEEP_DAYS. Each pair of participants of a call counts at most once.
import { z } from "zod";
import { HttpError } from "../auth";
import { one, run } from "../db";
import type { Identity } from "../types";

const KEY = "calls-failures";
export const KEEP_DAYS = 14;
const DAY = 86_400_000;
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

type Counts = Record<string, number>;
async function stored(): Promise<Counts> {
  try {
    const raw = JSON.parse((await one<{ value: string }>("SELECT value FROM instance_settings WHERE key=?", KEY))?.value || "{}") as unknown;
    if (!raw || typeof raw !== "object") return {};
    return Object.fromEntries(Object.entries(raw).filter(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && typeof v === "number" && v >= 0)) as Counts;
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

const runtime = globalThis as { flowplanCallFailures?: Set<string> };
const seen = (runtime.flowplanCallFailures ??= new Set());
// A participant's browser reports that its connection to `peer` failed.
// False when it was counted already (the same pair in the same call).
export async function noteCallFailure(user: Identity, callId: string, clientId: string, peer: unknown, now = Date.now()) {
  const peerId = z.uuid().parse(peer);
  // From a person's main device or one they added (lib/calls/store.ts "Devices").
  const member = await one<{ client_id: string }>("SELECT client_id FROM call_members WHERE call_id=? AND user_id=?", callId, user.id);
  const added = member && member.client_id !== clientId ? await one("SELECT 1 x FROM call_devices WHERE call_id=? AND client_id=? AND user_id=?", callId, clientId, user.id) : null;
  if (!member || (member.client_id !== clientId && !added)) throw new HttpError(409, "Du bist nicht (mehr) in diesem Anruf.");
  // The peer: a person's main device (their account id) or an added one.
  if (!(await one("SELECT 1 x FROM call_members WHERE call_id=? AND user_id=?", callId, peerId)) && !(await one("SELECT 1 x FROM call_devices WHERE call_id=? AND peer_id=?", callId, peerId))) return false;
  const key = `${callId}:${[user.id, peerId].sort().join(":")}`;
  if (seen.has(key)) return false;
  if (seen.size > 10_000) seen.clear();
  seen.add(key);
  const counts = await stored();
  const today = dayOf(now);
  counts[today] = (counts[today] ?? 0) + 1;
  const keep = new Set(Array.from({ length: KEEP_DAYS }, (_, i) => dayOf(now - i * DAY)));
  const kept = Object.fromEntries(Object.entries(counts).filter(([d]) => keep.has(d)));
  await run("INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", KEY, JSON.stringify(kept));
  return true;
}
