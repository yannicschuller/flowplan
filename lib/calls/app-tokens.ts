// Calls in the iPhone/Android app (#955): the app's native call layer does
// not use the web view's session cookie. It works with a call token –
// short-lived, scoped to one call and bound to one app installation and
// one call client – that it gets in one of two ways:
//
//   from the page   POST /api/calls/app-token { kind, id } with the page's
//                   session (cookie and origin check). The page hands the
//                   token to the app with FlowplanApp.calls.join
//                   (components/calls/call-store.ts). The token is bound to
//                   the installation at its first use (the app's device
//                   token, header Flowplan-Device) and to the call and the
//                   app's client id at its join.
//   from a ring     the ring's push carries a one-time answer ticket
//                   (end-to-end encrypted through the push relay, only to
//                   that installation, lib/push.ts). POST /api/calls/answer
//                   { ticket } with the installation's device token
//                   (Authorization: Bearer fpd_…) redeems it – once – for a
//                   call token bound to that installation and the call;
//                   POST /api/calls/decline { ticket } declines with it.
//
// A call token (Authorization: Bearer fpc_…, plus Flowplan-Device: fpd_…)
// is good for CALL_TOKEN_TTL_MS, refreshed by POST /api/calls/refresh while
// its holder is in the call, and only for that call's own requests
// (/api/calls/*: state of its context, join, stream, signal, media, hand,
// speak, ring, failed, leave, refresh, the media server's token and its
// features). It ends with the session it came from, the installation, a
// leave, the end of the call, being replaced or removed, and lost rights –
// every request checks the rights again (lib/calls/store.ts participant).
// Only hashes are stored (schema 177, call_app_tokens / call_answer_tickets).
import { createHash, randomBytes } from "node:crypto";
import { HttpError, sessionUnlockKey } from "../auth";
import { all, one, run, transaction } from "../db";
import type { Identity, User } from "../types";
import { contextAccess, type CallContext } from "./rights";

export const CALL_TOKEN_TTL_MS = 10 * 60_000;
// A ring is shown for 45 s (the app's RING_SHOW_MS) and worth nothing after
// a minute; the ticket allows for a slow start of the app on top.
export const ANSWER_TICKET_TTL_MS = 2 * 60_000;
// Live call tokens per person (the oldest goes).
export const MAX_CALL_TOKENS = 10;

const TOKEN = /^Bearer\s+(fpc_[A-Za-z0-9_-]{40})$/;
const TICKET = /^fpa_[A-Za-z0-9_-]{40}$/;
const DEVICE = /^(?:Bearer\s+)?(fpd_[A-Za-z0-9_-]{20,80})$/;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const secret = (prefix: string) => `${prefix}${randomBytes(30).toString("base64url")}`;

export const CALL_TOKEN_TEXTS = {
  invalid: "Dieser Anruf-Zugang gilt nicht mehr.",
  device: "Dieser Anruf-Zugang gehört zu einem anderen Gerät.",
  scope: "Dieser Anruf-Zugang gilt nur für seinen Anruf.",
  ticket: "Dieser Anruf klingelt nicht mehr.",
} as const;

export const isCallTokenRequest = (authorization: string | null) => !!authorization && /^Bearer\s+fpc_/.test(authorization);
export const isDeviceTokenRequest = (authorization: string | null) => !!authorization && /^Bearer\s+fpd_/.test(authorization);

export type CallTokenRow = {
  token_hash: string;
  user_id: string;
  session_token: string;
  device_id: string | null;
  context_kind: CallContext["kind"];
  context_id: string;
  call_id: string | null;
  client_id: string | null;
  created_at: number;
  expires_at: number;
};
export type CallTokenCaller = { user: Identity; token: CallTokenRow };

async function cleanup(now: number) {
  await run("DELETE FROM call_app_tokens WHERE expires_at<=?", now);
  await run("DELETE FROM call_answer_tickets WHERE expires_at<=?", now);
}

async function insertToken(input: { userId: string; session: string; deviceId: string | null; context: CallContext; callId: string | null; now: number }) {
  await cleanup(input.now);
  // The newest MAX_CALL_TOKENS - 1 stay (no "LIMIT -1": Postgres refuses it).
  const kept = await all<{ token_hash: string }>("SELECT token_hash FROM call_app_tokens WHERE user_id=? ORDER BY created_at DESC", input.userId);
  for (const row of kept.slice(MAX_CALL_TOKENS - 1)) await run("DELETE FROM call_app_tokens WHERE token_hash=?", row.token_hash);
  const token = secret("fpc_");
  const expiresAt = input.now + CALL_TOKEN_TTL_MS;
  await run(
    "INSERT INTO call_app_tokens(token_hash,user_id,session_token,device_id,context_kind,context_id,call_id,client_id,created_at,expires_at) VALUES(?,?,?,?,?,?,?,NULL,?,?)",
    digest(token),
    input.userId,
    input.session,
    input.deviceId,
    input.context.kind,
    input.context.id,
    input.callId,
    input.now,
    expiresAt,
  );
  return { token, expiresAt };
}

// POST /api/calls/app-token: the page's session asks for a token to hand
// to the app. `sessionHash` is the stored hash of the page's session.
export async function issueCallToken(user: Identity, sessionHash: string, context: CallContext, now = Date.now()) {
  if (user.apiScope) throw new HttpError(403, "Nur im Browser verfügbar.");
  await contextAccess(user, context);
  return await transaction(async () => await insertToken({ userId: user.id, session: sessionHash, deviceId: null, context, callId: null, now }));
}

// A ring's ticket for one installation (lib/push.ts, the ring's relay push).
export async function createAnswerTicket(userId: string, deviceId: string, callId: string, now = Date.now()) {
  const ticket = secret("fpa_");
  await run("DELETE FROM call_answer_tickets WHERE expires_at<=?", now);
  await run(
    "INSERT INTO call_answer_tickets(ticket_hash,user_id,device_id,call_id,expires_at) VALUES(?,?,?,?,?)",
    digest(ticket),
    userId,
    deviceId,
    callId,
    now + ANSWER_TICKET_TTL_MS,
  );
  return ticket;
}

export type AppDevice = { user: Identity; deviceId: string; sessionToken: string };

// Takes a ticket (once): the call it is for, or a 410.
async function takeTicket(device: AppDevice, ticket: unknown, now: number) {
  if (typeof ticket !== "string" || !TICKET.test(ticket)) throw new HttpError(400, "Ungültige Eingabe.");
  const row = await one<{ user_id: string; device_id: string; call_id: string; expires_at: number }>(
    "SELECT user_id,device_id,call_id,expires_at FROM call_answer_tickets WHERE ticket_hash=?",
    digest(ticket),
  );
  // Single use: gone with the first try, whatever its outcome – and only
  // one of two tries at the same time gets it.
  const taken = row ? (await run("DELETE FROM call_answer_tickets WHERE ticket_hash=?", digest(ticket))).changes > 0 : false;
  if (!row || !taken || row.expires_at <= now || row.user_id !== device.user.id || row.device_id !== device.deviceId) throw new HttpError(410, CALL_TOKEN_TEXTS.ticket);
  const call = await one<{ id: string; context_kind: CallContext["kind"]; context_id: string }>("SELECT id,context_kind,context_id FROM calls WHERE id=?", row.call_id);
  if (!call) throw new HttpError(410, CALL_TOKEN_TEXTS.ticket);
  return { callId: call.id, context: { kind: call.context_kind, id: call.context_id } as CallContext };
}

// POST /api/calls/answer: the ring's ticket for a call token of this
// installation (answering from the lock screen, without the web view).
export async function redeemAnswerTicket(device: AppDevice, ticket: unknown, now = Date.now()) {
  const { callId, context } = await takeTicket(device, ticket, now);
  const user = await sessionIdentity(device.user.id, device.sessionToken, now);
  if (!user) throw new HttpError(401, "Bitte melde dich an.");
  await contextAccess(user, context);
  const issued = await transaction(async () => await insertToken({ userId: user.id, session: device.sessionToken, deviceId: device.deviceId, context, callId, now }));
  return { ...issued, call: callId, context };
}

// POST /api/calls/decline: the ticket used up for a "no" (lib/calls/ring-end.ts).
export async function declineTicket(device: AppDevice, ticket: unknown, now = Date.now()) {
  return await takeTicket(device, ticket, now);
}

// The person of a session, with its groups – as the session's own requests
// would have them (protected pages: the session's unlocks); never
// administration.
export async function sessionIdentity(userId: string, sessionToken: string, now: number): Promise<Identity | null> {
  const row = await one<User & { groups_json: string }>(
    "SELECT u.*,s.groups_json FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.user_id=? AND s.expires>? AND u.disabled=0",
    sessionToken,
    userId,
    now,
  );
  if (!row) return null;
  let groups: string[] = [];
  try {
    groups = JSON.parse(row.groups_json) as string[];
  } catch {}
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    disabled: row.disabled,
    created_at: row.created_at,
    avatar: row.avatar,
    demo_until: row.demo_until ?? null,
    demo: !!row.demo_until,
    groups,
    isAdmin: false,
    unlockKey: sessionUnlockKey(sessionToken),
  };
}

// The installation behind a device token, while its session lives.
export async function appDevice(header: string | null, now = Date.now()): Promise<AppDevice | null> {
  const match = header?.trim().match(DEVICE);
  if (!match) return null;
  const row = await one<{ id: string; user_id: string; session_token: string }>(
    "SELECT d.id,d.user_id,d.session_token FROM mobile_devices d JOIN sessions s ON s.token=d.session_token JOIN users u ON u.id=d.user_id WHERE d.token_hash=? AND s.expires>? AND u.disabled=0",
    digest(match[1]),
    now,
  );
  if (!row) return null;
  const user = await sessionIdentity(row.user_id, row.session_token, now);
  return user ? { user, deviceId: row.id, sessionToken: row.session_token } : null;
}

// The caller of a request with a call token: the token alive, its session
// alive, and the installation's device token (Flowplan-Device) the one it
// is bound to – a token not yet bound is bound to it now.
export async function callTokenCaller(authorization: string | null, deviceHeader: string | null, now = Date.now()): Promise<CallTokenCaller> {
  const match = authorization?.trim().match(TOKEN);
  if (!match) throw new HttpError(401, CALL_TOKEN_TEXTS.invalid);
  const hash = digest(match[1]);
  const token = await one<CallTokenRow>("SELECT * FROM call_app_tokens WHERE token_hash=? AND expires_at>?", hash, now);
  if (!token) throw new HttpError(401, CALL_TOKEN_TEXTS.invalid);
  const user = await sessionIdentity(token.user_id, token.session_token, now);
  if (!user) {
    await run("DELETE FROM call_app_tokens WHERE token_hash=?", hash);
    throw new HttpError(401, CALL_TOKEN_TEXTS.invalid);
  }
  const device = await appDevice(deviceHeader, now);
  if (!device || device.user.id !== token.user_id) throw new HttpError(401, CALL_TOKEN_TEXTS.device);
  if (token.device_id && token.device_id !== device.deviceId) throw new HttpError(403, CALL_TOKEN_TEXTS.device);
  if (!token.device_id) {
    await run("UPDATE call_app_tokens SET device_id=? WHERE token_hash=? AND device_id IS NULL", device.deviceId, hash);
    token.device_id = device.deviceId;
  }
  return { user, token };
}

// What a call token may do. `call`/`client`: the request's (a body's, or
// the stream's query); `context`: a join's or a state request's.
export const CALL_TOKEN_ACTIONS = new Set([
  "state",
  "stream",
  "join",
  "leave",
  "refresh",
  "signal",
  "media",
  "hand",
  "speak",
  "ring",
  "failed",
  "token",
  "server-info",
  "ice",
  "record",
  "consent",
  "record-stop",
  "mute-all",
  "lower-hands",
  "remove",
  "webinar",
  "breakout",
  "breakout-move",
  "breakout-close",
  "broadcast",
  "question",
  "question-vote",
  "question-answer",
  "question-remove",
  "spotlight",
  // In-call features (calls package, lib/calls/call-features.ts).
  "captions",
  // Text the app recognised on the device (docs/specs/device-captions.md).
  "caption",
  "poll",
  "poll-vote",
  "poll-close",
  "co-moderator",
  "ask",
]);
export function checkCallTokenScope(token: CallTokenRow, action: string, request: { call?: unknown; client?: unknown; context?: CallContext | null }) {
  if (!CALL_TOKEN_ACTIONS.has(action)) throw new HttpError(403, CALL_TOKEN_TEXTS.scope);
  if (action === "state" || action === "join") {
    const context = request.context;
    if (!context || context.kind !== token.context_kind || context.id !== token.context_id) throw new HttpError(403, CALL_TOKEN_TEXTS.scope);
    if (action === "join" && token.client_id && request.client !== token.client_id) throw new HttpError(403, CALL_TOKEN_TEXTS.scope);
    return;
  }
  if (!token.call_id || request.call !== token.call_id) throw new HttpError(403, CALL_TOKEN_TEXTS.scope);
  if (token.client_id && request.client !== token.client_id) throw new HttpError(403, CALL_TOKEN_TEXTS.scope);
}

// After a join with the token: from now on only this call and client.
// A token answered for another call of the context (the call ended and a
// new one began) is refused.
export async function bindCallToken(token: CallTokenRow, callId: string, clientId: string) {
  if (token.call_id && token.call_id !== callId) {
    await run("DELETE FROM call_app_tokens WHERE token_hash=?", token.token_hash);
    throw new HttpError(409, CALL_TOKEN_TEXTS.invalid);
  }
  await run("UPDATE call_app_tokens SET call_id=?,client_id=? WHERE token_hash=?", callId, clientId, token.token_hash);
  token.call_id = callId;
  token.client_id = clientId;
}

// POST /api/calls/refresh: another CALL_TOKEN_TTL_MS (the caller checked
// that its holder is still in the call).
export async function refreshCallToken(token: CallTokenRow, now = Date.now()) {
  const expiresAt = now + CALL_TOKEN_TTL_MS;
  await run("UPDATE call_app_tokens SET expires_at=? WHERE token_hash=?", expiresAt, token.token_hash);
  return { expiresAt };
}

// Whether the token still opens anything (the event stream's keepalive).
export async function callTokenAlive(token: CallTokenRow, now = Date.now()) {
  return !!(await one(
    "SELECT 1 ok FROM call_app_tokens t JOIN sessions s ON s.token=t.session_token JOIN users u ON u.id=t.user_id WHERE t.token_hash=? AND t.expires_at>? AND s.expires>? AND u.disabled=0",
    token.token_hash,
    now,
    now,
  ));
}

// The tokens of a call end: all of them (the call ended), a person's
// (removed, lost the rights), or those of one client of theirs (it left).
// Joining from another device leaves the others' tokens alone: whether they
// are still in the call is the call's business (participant), and that
// device may still be in it as well.
export async function revokeCallTokens(callId: string, userId?: string, clientId?: string) {
  if (!userId) await run("DELETE FROM call_app_tokens WHERE call_id=?", callId);
  else if (clientId) await run("DELETE FROM call_app_tokens WHERE call_id=? AND user_id=? AND client_id=?", callId, userId, clientId);
  else await run("DELETE FROM call_app_tokens WHERE call_id=? AND user_id=?", callId, userId);
}
