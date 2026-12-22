// Calls in the iPhone/Android app (#955): the app's native call layer does
// not use the web view's session cookie. It works with a call token –
// short-lived, scoped to one call and bound to one app installation and
// one call client – that it gets in one of two ways:
//
//   from the page   POST /api/calls/app-token { kind, id } with the page's
//                   session (cookie and origin check). The page hands the
//                   token to the app with FlowplanApp.calls.join
//                   (modules/calls/ui/call-store.ts). The token is bound to
//                   the installation at its first use (the app's device
//                   token, header Flowplan-Device) and to the call and the
//                   app's client id at its join.
//   from a ring     the ring's push carries a one-time answer ticket
//                   (end-to-end encrypted through the push relay, only to
//                   that installation, modules/notifications/push.ts). POST /api/calls/answer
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
// every request checks the rights again (modules/calls/store.ts participant).
// Only hashes are stored (schema 177, call_app_tokens / call_answer_tickets).
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { sessionUnlockKey } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { and, desc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { one, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { callsTable } from "@/modules/platform/db-schema/calls";
import { mobileDevicesTable } from "@/modules/platform/db-schema/mobile-devices";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { usersTable } from "@/modules/platform/db-schema/users";
import { callAnswerTicketsTable } from "./db-schema/call-answer-tickets";
import { callAppTokensTable } from "./db-schema/call-app-tokens";
import type { Identity } from "@/modules/shared/types";
import { contextAccess, type CallContext } from "./rights";

export const CALL_TOKEN_TTL_MS = 10 * 60_000;
// A ring is shown for 45 s (the app's RING_SHOW_MS) and worth nothing after
// a minute; the ticket allows for a slow start of the app on top.
export const ANSWER_TICKET_TTL_MS = 2 * 60_000;
// Live call tokens per person (the oldest goes).
export const MAX_CALL_TOKENS = 10;

const TOKEN = /^Bearer\s+(fpc_[A-Za-z0-9_-]{40})$/;
const ticketSchema = z.string().regex(/^fpa_[A-Za-z0-9_-]{40}$/);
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
  await orm.delete(callAppTokensTable).where(lte(callAppTokensTable.expires_at, now));
  await orm.delete(callAnswerTicketsTable).where(lte(callAnswerTicketsTable.expires_at, now));
}

async function insertToken(input: { userId: string; session: string; deviceId: string | null; context: CallContext; callId: string | null; now: number }) {
  await cleanup(input.now);
  // The newest MAX_CALL_TOKENS - 1 stay (no "LIMIT -1": Postgres refuses it).
  const kept = await orm
    .select({ token_hash: callAppTokensTable.token_hash })
    .from(callAppTokensTable)
    .where(eq(callAppTokensTable.user_id, input.userId))
    .orderBy(desc(callAppTokensTable.created_at));
  for (const row of kept.slice(MAX_CALL_TOKENS - 1)) await orm.delete(callAppTokensTable).where(eq(callAppTokensTable.token_hash, row.token_hash));
  const token = secret("fpc_");
  const expiresAt = input.now + CALL_TOKEN_TTL_MS;
  await orm.insert(callAppTokensTable).values({
    token_hash: digest(token),
    user_id: input.userId,
    session_token: input.session,
    device_id: input.deviceId,
    context_kind: input.context.kind,
    context_id: input.context.id,
    call_id: input.callId,
    client_id: null,
    created_at: input.now,
    expires_at: expiresAt,
  });
  return { token, expiresAt };
}

// POST /api/calls/app-token: the page's session asks for a token to hand
// to the app. `sessionHash` is the stored hash of the page's session.
export async function issueCallToken(user: Identity, sessionHash: string, context: CallContext, now = Date.now()) {
  if (user.apiScope) throw new HttpError(403, "Nur im Browser verfügbar.");
  await contextAccess(user, context);
  return await transaction(async () => await insertToken({ userId: user.id, session: sessionHash, deviceId: null, context, callId: null, now }));
}

// A ring's ticket for one installation (modules/notifications/push.ts, the ring's relay push).
export async function createAnswerTicket(userId: string, deviceId: string, callId: string, now = Date.now()) {
  const ticket = secret("fpa_");
  await orm.delete(callAnswerTicketsTable).where(lte(callAnswerTicketsTable.expires_at, now));
  await orm.insert(callAnswerTicketsTable).values({ ticket_hash: digest(ticket), user_id: userId, device_id: deviceId, call_id: callId, expires_at: now + ANSWER_TICKET_TTL_MS });
  return ticket;
}

export type AppDevice = { user: Identity; deviceId: string; sessionToken: string };

// Takes a ticket (once): the call it is for, or a 410.
async function takeTicket(device: AppDevice, ticket: string, now: number) {
  if (!ticketSchema.safeParse(ticket).success) throw new HttpError(400, "Ungültige Eingabe.");
  const [row] = await orm
    .select({
      user_id: callAnswerTicketsTable.user_id,
      device_id: callAnswerTicketsTable.device_id,
      call_id: callAnswerTicketsTable.call_id,
      expires_at: callAnswerTicketsTable.expires_at,
    })
    .from(callAnswerTicketsTable)
    .where(eq(callAnswerTicketsTable.ticket_hash, digest(ticket)))
    .limit(1);
  // Single use: gone with the first try, whatever its outcome – and only
  // one of two tries at the same time gets it.
  const taken = row ? (await changes(orm.delete(callAnswerTicketsTable).where(eq(callAnswerTicketsTable.ticket_hash, digest(ticket))))) > 0 : false;
  if (!row || !taken || row.expires_at <= now || row.user_id !== device.user.id || row.device_id !== device.deviceId) throw new HttpError(410, CALL_TOKEN_TEXTS.ticket);
  const [call] = await orm
    .select({ id: callsTable.id, context_kind: sql<CallContext["kind"]>`${callsTable.context_kind}`, context_id: callsTable.context_id })
    .from(callsTable)
    .where(eq(callsTable.id, row.call_id))
    .limit(1);
  if (!call) throw new HttpError(410, CALL_TOKEN_TEXTS.ticket);
  return { callId: call.id, context: { kind: call.context_kind, id: call.context_id } };
}

// POST /api/calls/answer: the ring's ticket for a call token of this
// installation (answering from the lock screen, without the web view).
export async function redeemAnswerTicket(device: AppDevice, ticket: string, now = Date.now()) {
  const { callId, context } = await takeTicket(device, ticket, now);
  const user = await sessionIdentity(device.user.id, device.sessionToken, now);
  if (!user) throw new HttpError(401, "Bitte melde dich an.");
  await contextAccess(user, context);
  const issued = await transaction(async () => await insertToken({ userId: user.id, session: device.sessionToken, deviceId: device.deviceId, context, callId, now }));
  return { ...issued, call: callId, context };
}

// POST /api/calls/decline: the ticket used up for a "no" (modules/calls/ring-end.ts).
export async function declineTicket(device: AppDevice, ticket: string, now = Date.now()) {
  return await takeTicket(device, ticket, now);
}

// The person of a session, with its groups – as the session's own requests
// would have them (protected pages: the session's unlocks); never
// administration.
export async function sessionIdentity(userId: string, sessionToken: string, now: number): Promise<Identity | null> {
  const [row] = await orm
    .select({
      id: usersTable.id,
      name: usersTable.name,
      email: usersTable.email,
      disabled: usersTable.disabled,
      created_at: usersTable.created_at,
      avatar: usersTable.avatar,
      demo_until: usersTable.demo_until,
      groups_json: sessionsTable.groups_json,
    })
    .from(sessionsTable)
    .innerJoin(usersTable, eq(usersTable.id, sessionsTable.user_id))
    .where(and(eq(sessionsTable.token, sessionToken), eq(sessionsTable.user_id, userId), gt(sessionsTable.expires, now), eq(usersTable.disabled, 0)))
    .limit(1);
  if (!row) return null;
  let groups: string[] = [];
  try {
    groups = z.array(z.string()).parse(JSON.parse(row.groups_json));
  } catch {}
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    disabled: row.disabled ?? 0,
    created_at: row.created_at ?? "",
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
  const [row] = await orm
    .select({ id: mobileDevicesTable.id, user_id: mobileDevicesTable.user_id, session_token: mobileDevicesTable.session_token })
    .from(mobileDevicesTable)
    .innerJoin(sessionsTable, eq(sessionsTable.token, mobileDevicesTable.session_token))
    .innerJoin(usersTable, eq(usersTable.id, mobileDevicesTable.user_id))
    .where(and(eq(mobileDevicesTable.token_hash, digest(match[1])), gt(sessionsTable.expires, now), eq(usersTable.disabled, 0)))
    .limit(1);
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
  // Raw: the whole row (SELECT *) goes to the route handlers as the caller's token.
  const token = await one<CallTokenRow>("SELECT * FROM call_app_tokens WHERE token_hash=? AND expires_at>?", hash, now);
  if (!token) throw new HttpError(401, CALL_TOKEN_TEXTS.invalid);
  const user = await sessionIdentity(token.user_id, token.session_token, now);
  if (!user) {
    await orm.delete(callAppTokensTable).where(eq(callAppTokensTable.token_hash, hash));
    throw new HttpError(401, CALL_TOKEN_TEXTS.invalid);
  }
  const device = await appDevice(deviceHeader, now);
  if (!device || device.user.id !== token.user_id) throw new HttpError(401, CALL_TOKEN_TEXTS.device);
  if (token.device_id && token.device_id !== device.deviceId) throw new HttpError(403, CALL_TOKEN_TEXTS.device);
  if (!token.device_id) {
    await orm
      .update(callAppTokensTable)
      .set({ device_id: device.deviceId })
      .where(and(eq(callAppTokensTable.token_hash, hash), isNull(callAppTokensTable.device_id)));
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
  // In-call features (calls package, modules/calls/call-features.ts).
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
    await orm.delete(callAppTokensTable).where(eq(callAppTokensTable.token_hash, token.token_hash));
    throw new HttpError(409, CALL_TOKEN_TEXTS.invalid);
  }
  await orm.update(callAppTokensTable).set({ call_id: callId, client_id: clientId }).where(eq(callAppTokensTable.token_hash, token.token_hash));
  token.call_id = callId;
  token.client_id = clientId;
}

// POST /api/calls/refresh: another CALL_TOKEN_TTL_MS (the caller checked
// that its holder is still in the call).
export async function refreshCallToken(token: CallTokenRow, now = Date.now()) {
  const expiresAt = now + CALL_TOKEN_TTL_MS;
  await orm.update(callAppTokensTable).set({ expires_at: expiresAt }).where(eq(callAppTokensTable.token_hash, token.token_hash));
  return { expiresAt };
}

// Whether the token still opens anything (the event stream's keepalive).
export async function callTokenAlive(token: CallTokenRow, now = Date.now()) {
  return !!(
    await orm
      .select({ ok: sql`1` })
      .from(callAppTokensTable)
      .innerJoin(sessionsTable, eq(sessionsTable.token, callAppTokensTable.session_token))
      .innerJoin(usersTable, eq(usersTable.id, callAppTokensTable.user_id))
      .where(and(eq(callAppTokensTable.token_hash, token.token_hash), gt(callAppTokensTable.expires_at, now), gt(sessionsTable.expires, now), eq(usersTable.disabled, 0)))
      .limit(1)
  )[0];
}

export { revokeCallTokens } from "./app-token-revoke";
