// Calls without a media server (#952): who is in which call, and the
// actions of the call screen. The tables (schema 170, modules/platform/db.ts) hold only
// what a running call needs – the context, who is in it, their media state
// and raised hands – and lose it when the call ends; nothing said, shown or
// written in a call is stored (the chat of a call goes through the relay
// only, modules/calls/signal.ts).
//
// Rights come from the context on every join, signal and keepalive
// (modules/calls/rights.ts). A participant's tab keeps a stream open
// (/api/calls/stream); its keepalive every KEEPALIVE_MS checks the rights
// again – whoever loses access is out of the call at the next one – and
// renews the participant in the database every SEEN_EVERY_MS only (a write
// moves the read memo and the live signal's comparison, modules/platform/db.ts). A tab
// that closes leaves at once (modules/calls/ui/call-session.ts sends the
// leave); one that vanished (a crash, no network) drops out after STALE_MS.
//
// With the media server (#954, modules/instance/media-config.ts) the same state
// runs the call: who is in it, who speaks, raised hands. The media goes
// through LiveKit with a token per person (modules/calls/livekit.ts) whose
// grants follow the right here; the larger features – recordings, breakout
// rooms, webinars and their Q&A, moderation – live in modules/calls/media.ts
// and modules/calls/recording.ts and show in the call's view below.
//
// Devices: a person is in a call once, on their main device (call_members,
// client_id). Joining from another tab or device while they are in it,
// they choose (JoinOptions.device):
//   "add"       "Dieses Gerät hinzufügen": the device joins beside the main
//               one (call_devices) – muted, camera off, its sound off in the
//               browser (no echo in the same room) – to share a screen or
//               show the whiteboard. It has a random id of its own (peer)
//               the others address it by, its own media state and hand;
//               rights, speaking, the breakout room and moderation stay the
//               person's. At most CALL_MAX_DEVICES (3) per person; how they
//               count towards the call's size: modules/shared/limits.ts.
//               Removed by a moderator or out of rights, the person goes on
//               all devices. When the main device leaves or drops out
//               (stale), the most recently active added device becomes the
//               main one ("Promotion" below): the person stays in the call,
//               the others see no leave or join. Only when the last device
//               leaves does the person leave.
//   "transfer"  "Hierher übertragen": this device becomes the main one; the
//               old one hears "replaced" ("Auf ein anderes Gerät übertragen",
//               with "Hierher zurückholen").
//   "ask"       the browser asks first: 409 { code: "already_in_call",
//               options: ["add", "transfer"], devices } while the person is
//               in the call on another device.
// A client that sends no choice (an app that predates devices) gets
// "transfer" – what joining from another tab always did.
import type { CallRow } from "@/modules/calls/call-row-types";
export type { CallRow } from "@/modules/calls/call-row-types";
import type { CallMedia, DeviceView, Participant, Breakout, RecordingView, QuestionView, CallView, CallState } from "@/modules/document-model/call-view";
export type { CallMedia, DeviceView, Participant, Breakout, RecordingView, QuestionView, CallView, CallState } from "@/modules/document-model/call-view";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, asc, desc, eq, inArray, lt, gte, sql } from "drizzle-orm";
import { all, id as newId, one, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { callRecordingsTable } from "@/modules/platform/db-schema/call-recordings";
import { callsTable } from "@/modules/platform/db-schema/calls";
import { usersTable } from "@/modules/platform/db-schema/users";
import { callConsentsTable } from "./db-schema/call-consents";
import { callDevicesTable } from "./db-schema/call-devices";
import { callGuestConsentsTable } from "./db-schema/call-guest-consents";
import { callRoomConsentsTable } from "@/modules/platform/db-schema/call-room-consents";
import { callQuestionVotesTable } from "./db-schema/call-question-votes";
import { callQuestionsTable } from "./db-schema/call-questions";
import { withReadMemo } from "@/modules/platform/read-memo";
import { callsChanged, ringPeople, ringStopped, type CallRing } from "@/modules/workspaces/workspace-live";
import type { Identity } from "@/modules/shared/types";
import { CALL_MAX_DEVICES, callHasRoom, callLoad, callMode, deviceSends, SCREENS_FULL, screensFull, videoAllowed } from "@/modules/shared/limits";
import { mediaServerConfig, mediaServerConfigured } from "@/modules/instance/media-config";
import { callFeaturesOf, mayUseMediaServer, routeFeatures, routeMaxPeople, routeOfRow, startRoute, usesMediaServer } from "./route";
import { bestEffort, deviceIdentity, identityMetadata, livekitToken, roomName } from "./livekit";
import { ADMITTED, LISTENS, isModerator, joinNeedsConsent, orderQuestions, speakerLevel, type RecordingStatus } from "./media-rules";
import { contextAccess, contextRight, CALL_CONTEXT_KINDS, type CallContext, type CallRight } from "./rights";
import { delivered, isDirect, overBudget, refusal, signalSchema } from "./signal";
import { deliver } from "./hub";
import { iceConfig, type IceConfig } from "@/modules/instance/turn";
import { boardOf, boardOptions } from "./breakout-board-options";
import { extraDevices, extraParticipants, extraScreens, loadExtras } from "./extras";
import { silencedPeople } from "@/modules/notifications/do-not-disturb";
import { endRings, noteRings, ringsOpen } from "./ring-end";
import { revokeCallTokens } from "./app-token-revoke";
import { mediaSchema, STALE_MS } from "./media-schema";
import { contextOf } from "./row-context";
import { callRow, coModeratorsOf, participantIds } from "./call-row";
import { ringHooks, rung } from "./ring-hooks";
export { mediaSchema, STALE_MS } from "./media-schema";
export { contextOf } from "./row-context";
export { callRow, coModeratorsOf } from "./call-row";
export { registerCallRingHook, type RingHook } from "./ring-hooks";

export const KEEPALIVE_MS = 15_000;
export const SEEN_EVERY_MS = 30_000;

const NO_MEDIA: CallMedia = { mic: false, cam: false, screen: false };
const contextSchema = z.object({ kind: z.enum(CALL_CONTEXT_KINDS), id: z.uuid() });
export const parseContext = (value: Parameters<typeof contextSchema.parse>[0]): CallContext => contextSchema.parse(value);
export const contextKey = (c: CallContext) => `${c.kind}:${c.id}`;

type MemberRow = { user_id: string; client_id: string; joined_at: number; seen_at: number; speaker: number; hand_at: number | null; media: string | null; name: string; room: number; moderator: number };
// speaker: 0 listens, 1 speaks by right, 2 let speak in this call
// (modules/calls/media-rules.ts speakerLevel).

export function breakoutOf(row: Pick<CallRow, "breakout">): Breakout | null {
  if (!row.breakout) return null;
  try {
    const b: unknown = JSON.parse(row.breakout);
    if (!z.util.isObject(b)) return null;
    const rooms = z.number().positive().refine(Number.isInteger).safeParse(b.rooms);
    if (!rooms.success) return null;
    const board = boardOf(b.board);
    return { rooms: rooms.data, endsAt: z.number().safeParse(b.endsAt).data ?? null, message: z.string().safeParse(b.message).data ?? null, at: Number(b.at) || 0, ...(!!board && { board }) };
  } catch {
    return null;
  }
}
export function removedFrom(row: Pick<CallRow, "removed">): string[] {
  return participantIds(row.removed);
}
export const RECORDING_CONSENT = "Dieser Anruf wird aufgezeichnet. Beitreten kannst du, wenn du der Aufzeichnung zustimmst.";
export const REMOVED = "Du wurdest aus diesem Anruf entfernt.";

function mediaOf(value: string | null): CallMedia {
  if (!value) return { ...NO_MEDIA };
  try {
    const parsed = mediaSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : { ...NO_MEDIA };
  } catch {
    return { ...NO_MEDIA };
  }
}
// A person's row in call_members, a tab's in call_devices.
const memberOf = (callId: string, userId: string) => and(eq(callMembersTable.call_id, callId), eq(callMembersTable.user_id, userId));
const deviceOf = (callId: string, clientId: string) => and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.client_id, clientId));
const DEVICE_COLUMNS = {
  user_id: callDevicesTable.user_id,
  client_id: callDevicesTable.client_id,
  peer_id: callDevicesTable.peer_id,
  joined_at: callDevicesTable.joined_at,
  seen_at: callDevicesTable.seen_at,
  hand_at: callDevicesTable.hand_at,
  media: callDevicesTable.media,
};
type DeviceRow = { user_id: string; client_id: string; peer_id: string; joined_at: number; seen_at: number; hand_at: number | null; media: string | null };
const devicesOf = async (callId: string): Promise<DeviceRow[]> =>
  await orm.select(DEVICE_COLUMNS).from(callDevicesTable).where(eq(callDevicesTable.call_id, callId)).orderBy(asc(callDevicesTable.joined_at), asc(callDevicesTable.peer_id));
// The LiveKit identities of a person in a call: the main device and the added ones.
export async function personIdentities(callId: string, userId: string) {
  const added = await orm.select({ peer_id: callDevicesTable.peer_id }).from(callDevicesTable).where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.user_id, userId)));
  return [deviceIdentity(userId), ...added.map((d) => deviceIdentity(userId, d.peer_id))];
}
// Who a signal addressed to `peer` goes to: a person's main device (their
// account id), an added device (its peer id) or a guest (#953). `client`:
// the one tab (null for a guest).
export async function peerTarget(callId: string, peer: string): Promise<{ user: string; client: string | null; room: number; media: CallMedia } | null> {
  const [main] = await orm.select({ client_id: callMembersTable.client_id, room: callMembersTable.room, media: callMembersTable.media }).from(callMembersTable).where(memberOf(callId, peer)).limit(1);
  if (main) return { user: peer, client: main.client_id, room: Number(main.room) || 0, media: mediaOf(main.media) };
  const [added] = await orm
    .select({ user_id: callDevicesTable.user_id, client_id: callDevicesTable.client_id, media: callDevicesTable.media, room: callMembersTable.room })
    .from(callDevicesTable)
    .innerJoin(callMembersTable, and(eq(callMembersTable.call_id, callDevicesTable.call_id), eq(callMembersTable.user_id, callDevicesTable.user_id)))
    .where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.peer_id, peer)))
    .limit(1);
  if (added) return { user: added.user_id, client: added.client_id, room: Number(added.room) || 0, media: mediaOf(added.media) };
  const guest = (await extraParticipants(callId)).find((g) => g.id === peer);
  return guest ? { user: guest.id, client: null, room: 0, media: guest.media } : null;
}
// Every device in the call: people, their added devices, guests.
async function deviceCount(callId: string) {
  // Raw: a SELECT without FROM (two counts in one statement), which the builder cannot write.
  const n = await one<{ n: number }>("SELECT (SELECT COUNT(*) FROM call_members WHERE call_id=?)+(SELECT COUNT(*) FROM call_devices WHERE call_id=?) n", callId, callId);
  return Number(n?.n) + extraDevices(await extraParticipants(callId));
}
const members = async (callId: string) =>
  (await orm
    .select({
      user_id: callMembersTable.user_id,
      client_id: callMembersTable.client_id,
      joined_at: callMembersTable.joined_at,
      seen_at: callMembersTable.seen_at,
      speaker: callMembersTable.speaker,
      hand_at: callMembersTable.hand_at,
      media: callMembersTable.media,
      room: callMembersTable.room,
      moderator: callMembersTable.moderator,
      name: usersTable.name,
    })
    .from(callMembersTable)
    .innerJoin(usersTable, eq(usersTable.id, callMembersTable.user_id))
    .where(eq(callMembersTable.call_id, callId))
    .orderBy(asc(callMembersTable.joined_at), asc(callMembersTable.user_id))) satisfies MemberRow[];

// A recording asked for, running or being stopped, as the call shows it.
async function recordingView(callId: string): Promise<RecordingView | null> {
  const R = callRecordingsTable;
  const [r] = await orm
    .select({
      id: R.id,
      kind: sql<"av" | "audio">`${R.kind}`,
      status: sql<RecordingStatus>`${R.status}`,
      requested_by: R.requested_by,
      transcript: R.transcript,
      requested_at: R.requested_at,
    })
    .from(R)
    .where(and(eq(R.call_id, callId), inArray(R.status, ["consent", "recording", "stopping"])))
    .orderBy(desc(R.requested_at))
    .limit(1);
  if (!r) return null;
  const by = r.requested_by ? (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, r.requested_by)).limit(1))[0] : undefined;
  // Members' and a meeting's guests' (#953) agreements.
  const agreed = [
    ...(await orm.select({ room_id: callRoomConsentsTable.room_id }).from(callRoomConsentsTable).where(and(eq(callRoomConsentsTable.recording_id, r.id), eq(callRoomConsentsTable.agreed, 1)))).map((c) => c.room_id),
    ...(await orm.select({ user_id: callConsentsTable.user_id }).from(callConsentsTable).where(and(eq(callConsentsTable.recording_id, r.id), eq(callConsentsTable.agreed, 1)))).map((c) => c.user_id),
    ...(
      await orm
        .select({ guest_id: callGuestConsentsTable.guest_id })
        .from(callGuestConsentsTable)
        .where(and(eq(callGuestConsentsTable.recording_id, r.id), eq(callGuestConsentsTable.agreed, 1)))
    ).map((c) => c.guest_id),
  ];
  return { id: r.id, kind: r.kind, status: r.status, by: by?.name.slice(0, 200) ?? null, transcript: !!r.transcript, agreed, requestedAt: r.requested_at };
}
async function questionsView(callId: string): Promise<QuestionView[]> {
  const q = callQuestionsTable;
  const v = callQuestionVotesTable;
  const rows = await orm
    .select({
      id: q.id,
      user_id: q.user_id,
      name: usersTable.name,
      text: q.text,
      at: q.at,
      answered: q.answered,
      votes: sql<number>`(select count(*) from ${v} where ${v.question_id} = ${q.id})`,
    })
    .from(q)
    .innerJoin(usersTable, eq(usersTable.id, q.user_id))
    .where(eq(q.call_id, callId));
  return orderQuestions(rows.map((q) => ({ id: q.id, by: q.name.slice(0, 200), byId: q.user_id, text: q.text, at: q.at, votes: Number(q.votes), answered: !!q.answered })));
}

export async function view(row: CallRow): Promise<CallView> {
  const added = new Map<string, DeviceView[]>();
  for (const d of await devicesOf(row.id)) {
    const list = added.get(d.user_id) ?? [];
    list.push({ peer: d.peer_id, media: mediaOf(d.media), hand: d.hand_at, joinedAt: d.joined_at });
    added.set(d.user_id, list);
  }
  const people: Participant[] = (await members(row.id)).map((m) => ({
    id: m.user_id,
    name: m.name.slice(0, 200),
    speaker: m.speaker > 0,
    admitted: m.speaker === ADMITTED,
    hand: m.hand_at,
    media: mediaOf(m.media),
    joinedAt: m.joined_at,
    room: Number(m.room) || 0,
    moderator: !!m.moderator,
    ...(added.has(m.user_id) && { devices: added.get(m.user_id) }),
  }));
  // Guests of a meeting's guest link (#953): they speak, never moderate.
  for (const g of await extraParticipants(row.id))
    people.push({ id: g.id, name: g.name.slice(0, 200), speaker: g.speaker !== false, admitted: false, hand: null, media: g.media, joinedAt: g.joinedAt, room: 0, moderator: false, guest: true, ...(!!g.kind && { kind: g.kind }), ...(!!g.sent && { sent: g.sent }), ...(!!g.devices?.length && { devices: g.devices }) });
  const starter = row.started_by ? (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, row.started_by)).limit(1))[0] : undefined;
  const features = await callFeaturesOf(row);
  return {
    id: row.id,
    context: contextKey(contextOf(row)),
    startedAt: row.started_at,
    startedBy: starter?.name ?? null,
    mode: callMode(callLoad(people), features.mediaServer),
    people,
    media: features.mediaServer ? "livekit" : "mesh",
    features,
    boards: await boardOptions(contextOf(row)),
    webinar: !!row.webinar,
    breakout: breakoutOf(row),
    recording: await recordingView(row.id),
    questions: row.webinar ? await questionsView(row.id) : [],
    spotlight: row.spotlight ?? null,
    // Co-moderators, captions, polls, a shared page (modules/calls/call-features.ts).
    ...(await (await import("./call-features")).callExtrasView(row)),
  };
}

// ---- Promotion ----
//
// The main device of a person leaves or drops out while they still have an
// added device in the call: that device becomes the main one and the person
// stays in the call. The most recently active one (last seen, then last
// joined) takes over with its media state and hand; its microphone and
// sound stay as they were (an added device starts with both off – its call
// screen then asks "Du bist jetzt hier im Anruf – Ton an?").
//
// The main device is known by the account's id – as a peer of the mesh and
// as its LiveKit identity (modules/calls/identity.ts), which the apps, the
// webhook and the moderation rely on. So the promoted device takes that id
// rather than the call mapping a per-device identity: it hears "promoted"
// and connects again under it (the mesh with its new id; LiveKit with a
// fresh token for the bare account id – a short reconnect of that one
// device, while LiveKit drops a leftover connection of the old main device
// under the same identity by itself). Everyone else hears "device-promoted":
// their connection to the person's main device starts over (it reached the
// old device); the added device's peer id is gone from the state. The
// person's row – speaking, room, moderating, joined at – stays: no leave, no
// join for the others.
export type Promotion = { user: string; client: string; peer: string; from: string };
async function promote(callId: string, userId: string, leaving: string): Promise<Promotion | null> {
  return await transaction(async () => {
    const [next] = await orm
      .select(DEVICE_COLUMNS)
      .from(callDevicesTable)
      .where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.user_id, userId)))
      .orderBy(desc(callDevicesTable.seen_at), desc(callDevicesTable.joined_at), asc(callDevicesTable.peer_id))
      .limit(1);
    if (!next) return null;
    const moved = await changes(
      orm
        .update(callMembersTable)
        .set({ client_id: next.client_id, seen_at: next.seen_at, media: next.media, hand_at: next.hand_at })
        .where(and(memberOf(callId, userId), eq(callMembersTable.client_id, leaving))),
    );
    if (!moved) return null;
    await orm.delete(callDevicesTable).where(deviceOf(callId, next.client_id));
    return { user: userId, client: next.client_id, peer: next.peer_id, from: leaving };
  });
}
// Tells the promoted device and everyone else (see above); the added
// device's own LiveKit identity goes (it comes back as the main one).
async function announcePromotions(callId: string, promoted: Promotion[]) {
  for (const p of promoted) {
    deliver({ callId, to: p.user, client: p.client, payload: { type: "promoted", peer: p.peer } });
    deliver({ callId, exceptClient: p.client, payload: { type: "device-promoted", user: p.user, peer: p.peer } });
    const room = Number((await orm.select({ room: callMembersTable.room }).from(callMembersTable).where(memberOf(callId, p.user)).limit(1))[0]?.room) || 0;
    await bestEffort("remove", (api) => api.remove(roomName(callId, room), deviceIdentity(p.user, p.peer)));
  }
}

// Drops participants whose tab went quiet – a person whose main device went
// quiet stays on an added device that is still there (promoted) – and a call
// nobody is in ends. `changed`: something changed; `promoted`: to announce
// (announcePromotions) once the caller's transaction went through.
// Reads first: nothing is written while everyone is there.
async function sweep(row: CallRow, now = Date.now()) {
  const stale = await orm
    .select({ user_id: callMembersTable.user_id, client_id: callMembersTable.client_id })
    .from(callMembersTable)
    .where(and(eq(callMembersTable.call_id, row.id), lt(callMembersTable.seen_at, now - STALE_MS)));
  const staleDevices = and(eq(callDevicesTable.call_id, row.id), lt(callDevicesTable.seen_at, now - STALE_MS));
  const [staleDevice] = await orm.select({ x: sql`1` }).from(callDevicesTable).where(staleDevices).limit(1);
  const goneDevices = staleDevice ? await changes(orm.delete(callDevicesTable).where(staleDevices)) : 0;
  const promoted: Promotion[] = [];
  let gone = 0;
  for (const m of stale) {
    const p = await promote(row.id, m.user_id, m.client_id);
    if (p) {
      promoted.push(p);
      // The vanished device's call token ends with it (#955) – only that one.
      await revokeCallTokens(row.id, m.user_id, m.client_id);
    } else gone += await changes(orm.delete(callMembersTable).where(and(memberOf(row.id, m.user_id), eq(callMembersTable.client_id, m.client_id), lt(callMembersTable.seen_at, now - STALE_MS))));
  }
  const [left] = await orm.select({ n: sql<number>`count(*)` }).from(callMembersTable).where(eq(callMembersTable.call_id, row.id));
  if (!Number(left?.n)) {
    await orm.delete(callsTable).where(eq(callsTable.id, row.id));
    return { changed: true, ended: true, promoted: [] };
  }
  return { changed: gone > 0 || goneDevices > 0 || promoted.length > 0, ended: false, promoted };
}

// Tells everyone in the call (and the readers of its context) what changed.
export async function announce(row: CallRow, ended = false) {
  // Attendance and the call log, the polls' results, a shared page's end
  // (modules/calls/call-features.ts) – never failing the change itself.
  await (await import("./call-features")).afterCallChange(row, ended).catch((error) => console.error("Call features", error));
  if (ended) {
    // Phones still ringing for it stop (#955); the apps' call tokens end.
    await endRings({ id: row.id, context: contextKey(contextOf(row)) }, {}, "ended");
    await revokeCallTokens(row.id);
  }
  if (ended) deliver({ callId: row.id, payload: { type: "ended" } });
  else deliver({ callId: row.id, payload: { type: "state", call: await view(row) } });
  callsChanged([contextKey(contextOf(row))]);
}

// For participants kept elsewhere (#953 guests, modules/calls/extras.ts): tells
// the call that someone came, changed their media or left.
export async function announceCall(callId: string) {
  const row = await callRow(callId);
  if (row) await announce(row);
}
// A call's row and the size it has with its guests (#953).
export async function callOf(callId: string) {
  const row = await callRow(callId);
  if (!row) return null;
  const n = (await orm.select({ n: sql<number>`count(*)` }).from(callMembersTable).where(eq(callMembersTable.call_id, callId)))[0];
  // `added`: the devices people added beside their main one (count towards the size).
  const [added] = await orm.select({ n: sql<number>`count(*)` }).from(callDevicesTable).where(eq(callDevicesTable.call_id, callId));
  return { id: row.id, context: contextOf(row), members: Number(n?.n), added: Number(added?.n), mediaOf: (value: string | null) => mediaOf(value) };
}
export async function callViewOf(callId: string) {
  const row = await callRow(callId);
  return row ? await view(row) : null;
}
export async function runningCall(context: CallContext) {
  const row = await one<CallRow>("SELECT * FROM calls WHERE context_kind=? AND context_id=?", context.kind, context.id);
  if (!row) return null;
  const [n] = await orm
    .select({ n: sql<number>`count(*)` })
    .from(callMembersTable)
    .where(and(eq(callMembersTable.call_id, row.id), gte(callMembersTable.seen_at, Date.now() - STALE_MS)));
  return Number(n?.n) ? { id: row.id } : null;
}

// Whether a call runs in a context, as this person may see it.
export async function callState(user: Identity, context: CallContext): Promise<CallState> {
  const access = await contextAccess(user, context);
  let row = await one<CallRow>("SELECT * FROM calls WHERE context_kind=? AND context_id=?", context.kind, context.id);
  if (row) {
    const swept = await sweep(row);
    await announcePromotions(row.id, swept.promoted);
    if (swept.changed) await announce(row, swept.ended);
    if (swept.ended) row = undefined;
  }
  return { right: access.right, call: row ? await view(row) : null };
}

// ---- The person's calls on their other devices (#1126) ----
//
// The calls of a workspace this person is in now – on any device, main or
// added (seen within STALE_MS) – for the bar "Du bist in einem Anruf auf
// einem anderen Gerät" on their other devices (modules/calls/ui/
// other-device-call.tsx), which asks again when the live signal's "calls"
// part names a context. Only their own calls, and each one only while its
// context still lets them in (contextAccess, as on every join): nothing of
// a call they may no longer see. `title`: the page's, the meeting's or the
// conversation's (a channel's name, the other people of a direct one).
// Workspace guests, tokens and the app's call tokens get none.
export type MyCall = { call: string; context: CallContext; key: string; title: string; startedAt: number };
export const MY_CALLS_MAX = 5;
export async function myCalls(user: Identity, workspaceId: string | null, now = Date.now()): Promise<MyCall[]> {
  const wid = z.uuid().parse(workspaceId);
  if (user.apiScope) return [];
  const { isGuest, memberRole } = await import("@/modules/workspaces/permissions");
  if (!(await memberRole(user, wid)) || (await isGuest(user, wid))) return [];
  const since = now - STALE_MS;
  // Raw: the whole row (SELECT * FROM calls), like callRow.
  const rows = await all<CallRow>(
    `SELECT c.* FROM calls c WHERE c.workspace_id=?
       AND (EXISTS (SELECT 1 FROM call_members m WHERE m.call_id=c.id AND m.user_id=? AND m.seen_at>=?)
         OR EXISTS (SELECT 1 FROM call_devices d WHERE d.call_id=c.id AND d.user_id=? AND d.seen_at>=?))
     ORDER BY c.started_at DESC LIMIT ?`,
    wid,
    user.id,
    since,
    user.id,
    since,
    MY_CALLS_MAX,
  );
  const out: MyCall[] = [];
  for (const row of rows) {
    const context = contextOf(row);
    let title: string;
    try {
      title = (await contextAccess(user, context)).title;
    } catch (e) {
      if (e instanceof HttpError) continue;
      throw e;
    }
    if (!title && (context.kind === "channel" || context.kind === "direct")) title = await (await import("./history")).conversationTitle(context.id, user.id);
    out.push({ call: row.id, context, key: contextKey(context), title: title.slice(0, 200), startedAt: Number(row.started_at) });
  }
  return out;
}

// How this browser reaches the call's media: peer to peer (the mesh), or
// LiveKit with a token for its room (#954).
export type MediaAccess = { kind: "mesh" } | { kind: "livekit"; url: string; token: string; room: string };
// `me.id` / `me.name` (#955): who joined – the app's native call layer
// has no page that knows the signed-in person.
// `me.device`: the id the others address this tab by – the account's id on
// the main device, the added device's peer id otherwise (`added`: true).
export type Joined = CallState & {
  call: CallView;
  me: { speaker: boolean; moderator: boolean; id: string; name: string; device: string; added: boolean };
  ice: IceConfig;
  media: MediaAccess;
};
export type JoinDevice = "ask" | "add" | "transfer";
export type JoinOptions = {
  // Agrees to the recording that is asked for or running (#954).
  consent?: boolean;
  // Starts the call as a webinar (only with the media server).
  webinar?: boolean;
  // Already in the call on another device: see "Devices" above. Omitted:
  // "transfer" (clients from before devices could be added).
  device?: JoinDevice;
  // The app installation that joins (a call token's, #955): the others of
  // the person stop ringing, this one knows already.
  deviceId?: string | null;
};
export const ALREADY_IN_CALL = "Du bist schon auf einem anderen Gerät in diesem Anruf.";
export const TOO_MANY_DEVICES = "Du bist schon mit 3 Geräten in diesem Anruf.";
// A refusal the browser answers with a choice: `extra` (code, options,
// devices) goes into the error's JSON (app/api/calls handler).
export class CallJoinChoice extends HttpError {
  constructor(
    message: string,
    public extra: { code: "already_in_call" | "too_many_devices"; options: ("add" | "transfer")[]; devices: number },
  ) {
    super(409, message);
  }
}
// Joins (or starts) the call of a context from the tab `clientId`. A person
// already in it on another device chooses (JoinOptions.device, "Devices"
// above); a tab joining again (a reconnect) keeps its place.
export async function joinCall(user: Identity, context: CallContext, clientId: string, now = Date.now(), options: JoinOptions = {}): Promise<Joined> {
  if (user.apiScope) throw new HttpError(403, "Nur im Browser verfügbar.");
  const access = await contextAccess(user, context);
  // Promotions of the sweep below: announced once the join went through.
  let promoted: Promotion[] = [];
  const result = await transaction(async () => {
    promoted = [];
    let row = await one<CallRow>("SELECT * FROM calls WHERE context_kind=? AND context_id=?", context.kind, context.id);
    if (row) {
      const swept = await sweep(row, now);
      promoted = swept.promoted;
      if (swept.ended) row = undefined;
    }
    if (!row) {
      if (access.right !== "speak") throw new HttpError(403, "Einen Anruf starten kann, wer hier kommentieren darf.");
      if (access.start === false) throw new HttpError(403, "In dieser Unterhaltung darfst du keinen Anruf starten.");
      // Over the media server only when who starts the call may use it
      // (modules/calls/route.ts) – for everyone in it, as long as it runs.
      const route = startRoute(mediaServerConfigured(), await mayUseMediaServer(user));
      await orm
        .insert(callsTable)
        .values({
          id: newId(),
          workspace_id: access.workspaceId,
          context_kind: context.kind,
          context_id: context.id,
          started_by: user.id,
          started_at: now,
          webinar: options.webinar && routeFeatures(route).webinar ? 1 : 0,
          media_route: route,
        })
        .onConflictDoNothing({ target: [callsTable.context_kind, callsTable.context_id] });
      row = (await one<CallRow>("SELECT * FROM calls WHERE context_kind=? AND context_id=?", context.kind, context.id))!;
    }
    if (removedFrom(row).includes(user.id)) throw new HttpError(403, REMOVED);
    const [existing] = await orm
      .select({ client_id: callMembersTable.client_id, speaker: callMembersTable.speaker, room: callMembersTable.room, moderator: callMembersTable.moderator })
      .from(callMembersTable)
      .where(memberOf(row.id, user.id))
      .limit(1);
    // This tab as an added device already (a reconnect).
    const known =
      existing && existing.client_id !== clientId
        ? (await orm.select({ peer_id: callDevicesTable.peer_id }).from(callDevicesTable).where(and(deviceOf(row.id, clientId), eq(callDevicesTable.user_id, user.id))).limit(1))[0]
        : undefined;
    let how: "main" | "added" | "add" | "transfer" = "main";
    if (existing && existing.client_id !== clientId) {
      if (known) how = options.device === "transfer" ? "transfer" : "added";
      else {
        const choice = options.device ?? "transfer";
        const [added] = await orm.select({ n: sql<number>`count(*)` }).from(callDevicesTable).where(and(eq(callDevicesTable.call_id, row.id), eq(callDevicesTable.user_id, user.id)));
        const devices = 1 + Number(added?.n);
        if (choice === "ask") throw new CallJoinChoice(ALREADY_IN_CALL, { code: "already_in_call", options: devices < CALL_MAX_DEVICES ? ["add", "transfer"] : ["transfer"], devices });
        if (choice === "add" && devices >= CALL_MAX_DEVICES) throw new CallJoinChoice(TOO_MANY_DEVICES, { code: "too_many_devices", options: ["transfer"], devices });
        how = choice;
      }
    }
    if ((!existing || how === "add") && !callHasRoom(await deviceCount(row.id), routeMaxPeople(row))) throw new HttpError(409, "Der Anruf ist voll.");
    // A recording asked for or running: only who agrees joins (#954).
    const [recording] = await orm
      .select({ id: callRecordingsTable.id, status: sql<RecordingStatus>`${callRecordingsTable.status}` })
      .from(callRecordingsTable)
      .where(and(eq(callRecordingsTable.call_id, row.id), inArray(callRecordingsTable.status, ["consent", "recording"])))
      .orderBy(desc(callRecordingsTable.requested_at))
      .limit(1);
    if (recording && joinNeedsConsent(recording.status)) {
      const [agreed] = await orm
        .select({ x: sql`1` })
        .from(callConsentsTable)
        .where(and(eq(callConsentsTable.recording_id, recording.id), eq(callConsentsTable.user_id, user.id), eq(callConsentsTable.agreed, 1)))
        .limit(1);
      if (!agreed && !options.consent) throw new HttpError(428, RECORDING_CONSENT);
      if (!agreed)
        await orm
          .insert(callConsentsTable)
          .values({ recording_id: recording.id, user_id: user.id, agreed: 1, at: now })
          .onConflictDoUpdate({ target: [callConsentsTable.recording_id, callConsentsTable.user_id], set: { agreed: 1, at: sql`excluded.at` } });
    }
    const starter = row.started_by === user.id;
    const speaker = speakerLevel({ webinar: !!row.webinar, right: access.right, starter, admitted: existing?.speaker === ADMITTED });
    const moderator = isModerator({ starter, moderate: !!access.moderate || coModeratorsOf(row).includes(user.id), right: access.right }) ? 1 : 0;
    if (existing && (how === "add" || how === "added")) {
      // Beside the main device: muted, camera off (media NULL) – the person's
      // row (speaking, room, moderating) stays as it is.
      const peer = known?.peer_id ?? newId();
      await orm
        .insert(callDevicesTable)
        .values({ call_id: row.id, user_id: user.id, client_id: clientId, peer_id: peer, joined_at: now, seen_at: now, hand_at: null, media: null })
        .onConflictDoUpdate({ target: [callDevicesTable.call_id, callDevicesTable.client_id], set: { seen_at: sql`excluded.seen_at`, media: null } });
      return { row, replaced: null, fresh: false, speaker: existing.speaker > 0, moderator: !!existing.moderator, room: Number(existing.room) || 0, device: peer };
    }
    // Taking over from an added device: it is the main one from now on.
    if (known) await orm.delete(callDevicesTable).where(deviceOf(row.id, clientId));
    await orm
      .insert(callMembersTable)
      .values({ call_id: row.id, user_id: user.id, client_id: clientId, joined_at: now, seen_at: now, speaker, hand_at: null, media: null, room: 0, moderator })
      .onConflictDoUpdate({
        target: [callMembersTable.call_id, callMembersTable.user_id],
        set: { client_id: sql`excluded.client_id`, seen_at: sql`excluded.seen_at`, speaker: sql`excluded.speaker`, media: null, moderator: sql`excluded.moderator` },
      });
    return {
      row,
      replaced: existing && existing.client_id !== clientId ? existing.client_id : null,
      fresh: !existing,
      speaker: speaker > 0,
      moderator: !!moderator,
      room: Number(existing?.room) || 0,
      device: null,
    };
  });
  await announcePromotions(result.row.id, promoted);
  // "Hierher übertragen": the old main device hears it (its screen offers
  // to take the call back).
  if (result.replaced) deliver({ callId: result.row.id, to: user.id, client: result.replaced, payload: { type: "replaced", transferred: true } });
  // Answered on one device: the ring stops on the others.
  if (result.fresh) ringStopped(user.id, result.row.id);
  // Answered (here, on another device, in a browser): the relay's
  // "ring ended" push stops the person's phones too (#955) – all but the
  // installation that answered.
  await endRings({ id: result.row.id, context: contextKey(context) }, { users: [user.id], exceptDevice: options.deviceId ?? null }, "answered", now);
  await announce(result.row);
  return {
    right: access.right,
    call: await view(result.row),
    me: { speaker: result.speaker, moderator: result.moderator, id: user.id, name: user.name, device: result.device ?? user.id, added: !!result.device },
    ice: iceConfig(),
    media: await mediaAccess(user, result.row, result.room, result.speaker, result.device),
  };
}

// A token for the person's room (LiveKit), or the mesh. `device`: an added
// device's peer id (null: the main one) – the identity is per device, the
// grants are the person's. Peer to peer when the call runs so (modules/calls/
// route.ts).
async function mediaAccess(user: Identity, row: CallRow, room: number, speaker: boolean, device: string | null = null): Promise<MediaAccess> {
  const config = mediaServerConfig();
  if (!config || !usesMediaServer(routeOfRow(row))) return { kind: "mesh" };
  const name = roomName(row.id, room);
  return {
    kind: "livekit",
    url: config.url,
    room: name,
    token: await livekitToken({ room: name, speaker, identity: deviceIdentity(user.id, device), name: user.name, metadata: identityMetadata(user.id, device) }, config),
  };
}
// A guest of a meeting's guest link (#953): speaks in the main room.
export async function guestMediaAccess(callId: string, guestId: string, name: string): Promise<MediaAccess> {
  const config = mediaServerConfig();
  const row = await callRow(callId);
  if (!config || !row || !usesMediaServer(routeOfRow(row))) return { kind: "mesh" };
  const room = roomName(callId);
  return { kind: "livekit", url: config.url, room, token: await livekitToken({ room, speaker: true, identity: guestId, name }, config) };
}
// POST /api/calls/token: a fresh token – after a breakout room opened or
// closed, or when the connection to LiveKit has to be made again. The
// rights are checked as on every request.
export async function mediaToken(user: Identity, callId: string, clientId: string): Promise<MediaAccess> {
  const { row, member, device } = await participant(user, callId, clientId);
  return await mediaAccess(user, row, Number(member.room) || 0, member.speaker > 0, device?.peer_id ?? null);
}

// The participant `clientId` of `callId` – their main device or one they
// added (`device`) – with the call and their right now; `peer`: the id the
// others address this tab by. Throws when it is not (or no longer) in it.
export async function participant(user: Identity, callId: string, clientId: string) {
  const row = await callRow(callId);
  if (!row) throw new HttpError(404, "Dieser Anruf ist beendet.");
  const [member] = await orm
    .select({ client_id: callMembersTable.client_id, speaker: callMembersTable.speaker, media: callMembersTable.media, room: callMembersTable.room, moderator: callMembersTable.moderator })
    .from(callMembersTable)
    .where(memberOf(callId, user.id))
    .limit(1);
  const device =
    member && member.client_id !== clientId
      ? ((
          await orm
            .select({ peer_id: callDevicesTable.peer_id, media: callDevicesTable.media, hand_at: callDevicesTable.hand_at })
            .from(callDevicesTable)
            .where(and(deviceOf(callId, clientId), eq(callDevicesTable.user_id, user.id)))
            .limit(1)
        )[0] ?? null)
      : null;
  if (!member || (member.client_id !== clientId && !device)) throw new HttpError(409, "Du bist nicht (mehr) in diesem Anruf.");
  const right = await contextRight(user, contextOf(row));
  if (!right) throw new HttpError(403, "Keine Berechtigung für diesen Anruf.");
  return { row, member, right, device, peer: device?.peer_id ?? user.id };
}

// The stored role follows the context on keepalive. Check the current right too.
export function canModerate(moderator: number, right: CallRight) {
  return !!moderator && right === "speak";
}

export async function requireModerator(user: Identity, callId: string, clientId: string, denied: string) {
  const p = await participant(user, callId, clientId);
  if (!canModerate(p.member.moderator, p.right)) throw new HttpError(403, denied);
  return p;
}

// Hooks of the media features (modules/calls/media.ts): what follows when
// someone leaves or a keepalive passes – a consent completed by a leaver,
// a lapsed request, a breakout timer run out, a recording of a call that
// ended. Registered there, so this module stays free of them; by name, as
// a module the build loads twice registers twice (./extras.ts).
type CallTick = (row: CallRow, now: number, ended: boolean) => Promise<void>;
// By name: a module the build loads twice registers once.
const runtime: typeof globalThis & { flowplanCallTicks?: Map<string, CallTick> } = globalThis;
const tickHooks = (runtime.flowplanCallTicks ??= new Map());
export function registerCallTick(name: string, hook: CallTick) {
  tickHooks.set(name, hook);
}
async function ticks(row: CallRow, now: number, ended: boolean) {
  await loadExtras();
  for (const hook of tickHooks.values())
    try {
      await hook(row, now, ended);
    } catch (error) {
      console.error("Call tick failed", error);
    }
}

// Leaving on the main device with an added device still in the call
// promotes that one ("Promotion" above); an added device leaves alone; the
// last device leaving takes the person out.
export async function leaveCall(user: Identity, callId: string, clientId: string) {
  const row = await callRow(callId);
  if (!row) return { ok: true };
  const promoted = await promote(callId, user.id, clientId);
  const gone = promoted ? 0 : await changes(orm.delete(callMembersTable).where(and(memberOf(callId, user.id), eq(callMembersTable.client_id, clientId))));
  // That client's call token ends with it (#955) – only that one.
  await revokeCallTokens(callId, user.id, clientId);
  if (promoted) await announcePromotions(callId, [promoted]);
  else if (!gone && !(await changes(orm.delete(callDevicesTable).where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.user_id, user.id), eq(callDevicesTable.client_id, clientId)))))) return { ok: true };
  // Hung up on the last device: the people this person rang stop ringing (#955).
  if (gone) await endRings({ id: row.id, context: contextKey(contextOf(row)) }, { by: user.id }, "cancelled");
  const swept = await sweep(row);
  await announcePromotions(callId, swept.promoted);
  await ticks(row, Date.now(), swept.ended);
  await announce(row, swept.ended);
  return { ok: true };
}

// The stream's keepalive: renews the participant and checks the rights
// again. False: the tab is no longer in the call (left, replaced, removed,
// no access any more) – its stream ends.
export async function keepalive(user: Identity, callId: string, clientId: string, now = Date.now()): Promise<boolean> {
  return await withReadMemo(async () => {
    const row = await callRow(callId);
    if (!row) return false;
    const [member] = await orm
      .select({ client_id: callMembersTable.client_id, speaker: callMembersTable.speaker, seen_at: callMembersTable.seen_at, room: callMembersTable.room, moderator: callMembersTable.moderator })
      .from(callMembersTable)
      .where(memberOf(callId, user.id))
      .limit(1);
    if (!member) return false;
    const device =
      member.client_id !== clientId
        ? (await orm.select({ seen_at: callDevicesTable.seen_at }).from(callDevicesTable).where(and(deviceOf(callId, clientId), eq(callDevicesTable.user_id, user.id))).limit(1))[0]
        : null;
    if (member.client_id !== clientId && !device) return false;
    let access: Awaited<ReturnType<typeof contextAccess>> | null = null;
    try {
      access = await contextAccess(user, contextOf(row));
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
    }
    if (!access) {
      // Out on every device.
      const identities = await personIdentities(callId, user.id);
      await orm.delete(callMembersTable).where(memberOf(callId, user.id));
      await revokeCallTokens(callId, user.id);
      deliver({ callId, to: user.id, payload: { type: "revoked" } });
      for (const identity of identities) await bestEffort("remove", (api) => api.remove(roomName(callId, Number(member.room) || 0), identity));
      const swept = await sweep(row, now);
      await announcePromotions(callId, swept.promoted);
      await ticks(row, now, swept.ended);
      await announce(row, swept.ended);
      return false;
    }
    const right = access.right;
    // A right gained or lost since: speaking follows it (being let speak stays).
    const starter = row.started_by === user.id;
    const speaker = speakerLevel({ webinar: !!row.webinar, right, starter, admitted: member.speaker === ADMITTED });
    const moderator = isModerator({ starter, moderate: !!access.moderate || coModeratorsOf(row).includes(user.id), right }) ? 1 : 0;
    const changed = speaker !== member.speaker || moderator !== Number(member.moderator);
    // The person's row is renewed by the main device's keepalive only: when
    // that device vanished, an added one takes over (sweep, "Promotion").
    if (changed || (!device && now - member.seen_at >= SEEN_EVERY_MS))
      await orm
        .update(callMembersTable)
        .set({ ...(!device && { seen_at: now }), speaker, moderator, ...(!speaker && { media: null }) })
        .where(memberOf(callId, user.id));
    if (changed && !speaker) await orm.update(callDevicesTable).set({ media: null }).where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.user_id, user.id)));
    if (device && now - device.seen_at >= SEEN_EVERY_MS) await orm.update(callDevicesTable).set({ seen_at: now }).where(deviceOf(callId, clientId));
    if (speaker !== member.speaker && (speaker > 0) !== (member.speaker > 0))
      for (const identity of await personIdentities(callId, user.id))
        await bestEffort("permission", (api) => api.setPublish(roomName(callId, Number(member.room) || 0), identity, speaker > 0));
    const swept = await sweep(row, now);
    await announcePromotions(callId, swept.promoted);
    await ticks(row, now, swept.ended);
    if (swept.changed || changed) await announce(row, swept.ended);
    return true;
  });
}

export const POINTERS_OFF = "Auf diesen Bildschirm darf gerade niemand zeigen.";
// Signalling and the call's extras, passed on as modules/calls/signal.ts allows.
const budgets = new Map<string, number[]>();
export async function relaySignal(user: Identity, callId: string, clientId: string, body: Parameters<typeof signalSchema.parse>[0], now = Date.now()) {
  const signal = signalSchema.parse(body);
  const { row, member, right, peer } = await participant(user, callId, clientId);
  const why = refusal(signal, right, member.speaker > 0);
  if (why) throw new HttpError(403, why);
  if (signal.kind === "pointer") {
    // Only on a screen that is shared right now (by a main or an added device).
    const sharer = await peerTarget(callId, signal.screen);
    if (!sharer || !sharer.media.screen) throw new HttpError(409, "Dieser Bildschirm wird nicht mehr geteilt.");
    // The others only once the sharer lets them ("Andere dürfen zeigen").
    if (signal.screen !== peer && !sharer.media.pointers) throw new HttpError(403, POINTERS_OFF);
  }
  const key = `${callId}:${user.id}`;
  const times = budgets.get(key) ?? [];
  budgets.set(key, times);
  if (budgets.size > 10_000) for (const k of budgets.keys()) if (k !== key) budgets.delete(k);
  if (overBudget(times, now)) throw new HttpError(429, "Zu viele Nachrichten in kurzer Zeit.");
  // From this device: the others' browsers know each device by its peer id.
  const message = delivered(signal, { id: peer, name: user.name }, now);
  const room = Number(member.room) || 0;
  if (isDirect(signal)) {
    if (signal.to === peer) throw new HttpError(400, "Ungültige Eingabe.");
    const target = await peerTarget(callId, signal.to);
    if (!target) throw new HttpError(409, "Diese Person ist nicht mehr im Anruf.");
    // Breakout rooms (#954): each room is a mesh of its own.
    if (target.room !== room) throw new HttpError(409, "Diese Person ist gerade in einem anderen Raum.");
    deliver({ callId: row.id, to: target.user, ...(!!target.client && { client: target.client }), payload: message });
  } else if (row.breakout) {
    // The chat, reactions and pointers of a breakout room stay in it (the
    // sender's other devices there hear it too).
    for (const other of await orm.select({ user_id: callMembersTable.user_id }).from(callMembersTable).where(and(eq(callMembersTable.call_id, callId), eq(callMembersTable.room, room))))
      deliver({ callId: row.id, to: other.user_id, ...(other.user_id === user.id && { exceptClient: clientId }), payload: message });
  } else deliver({ callId: row.id, exceptClient: clientId, payload: message });
  return { ok: true };
}

// Microphone, camera, screen: what the others show for this participant.
export async function setMedia(user: Identity, callId: string, clientId: string, body: Parameters<typeof mediaSchema.parse>[0]) {
  const media = mediaSchema.parse(body);
  const { row, member, device } = await participant(user, callId, clientId);
  if ((media.mic || media.cam || media.screen) && !member.speaker) throw new HttpError(403, "Du hörst in diesem Anruf zu. Hebe die Hand, um mitzumachen.");
  const count = (await orm.select({ n: sql<number>`count(*)` }).from(callMembersTable).where(eq(callMembersTable.call_id, callId)))[0];
  const guests = await extraParticipants(callId);
  // Added devices weigh only while they send (modules/shared/limits.ts callLoad) – this one as it will.
  const others = (await devicesOf(callId)).filter((d) => d.client_id !== clientId);
  const load = Number(count?.n) + guests.length + others.filter((d) => deviceSends(mediaOf(d.media))).length + (device && deviceSends(media) ? 1 : 0);
  if ((media.cam || media.screen) && !videoAllowed(callMode(load, usesMediaServer(routeOfRow(row))))) throw new HttpError(409, "Ab 7 Personen ist der Anruf nur Audio.");
  if (media.screen) {
    // A few shared screens at a time (per room, CALL_MAX_SCREENS) – whichever
    // devices share them; this device's own share is not counted.
    const room = Number(member.room) || 0;
    const inRoom = await orm.select({ user_id: callMembersTable.user_id, media: callMembersTable.media }).from(callMembersTable).where(and(eq(callMembersTable.call_id, callId), eq(callMembersTable.room, room)));
    const roomPeople = new Set(inRoom.map((m) => m.user_id));
    const sharing =
      inRoom.filter((other) => (device || other.user_id !== user.id) && mediaOf(other.media).screen).length +
      others.filter((d) => roomPeople.has(d.user_id) && mediaOf(d.media).screen).length +
      extraScreens(guests);
    if (screensFull(sharing)) throw new HttpError(409, SCREENS_FULL);
  }
  if (device) await orm.update(callDevicesTable).set({ media: JSON.stringify(media) }).where(deviceOf(callId, clientId));
  else await orm.update(callMembersTable).set({ media: JSON.stringify(media) }).where(memberOf(callId, user.id));
  await announce(row);
  return { ok: true };
}

export async function raiseHand(user: Identity, callId: string, clientId: string, up: boolean, now = Date.now()) {
  const { row, device } = await participant(user, callId, clientId);
  // A hand per device.
  if (device) await orm.update(callDevicesTable).set({ hand_at: up ? now : null }).where(deviceOf(callId, clientId));
  else await orm.update(callMembersTable).set({ hand_at: up ? now : null }).where(memberOf(callId, user.id));
  await announce(row);
  return { ok: true };
}

// Someone with "speak" lets a listener speak, or takes it back. In a
// webinar only moderators bring people on stage (and themselves).
export const STAGE_MODERATORS = "Auf die Bühne holt in einem Webinar, wer es moderiert.";
export async function allowSpeaking(user: Identity, callId: string, clientId: string, targetId: string, allow: boolean) {
  const { row, right, member } = await participant(user, callId, clientId);
  if (right !== "speak") throw new HttpError(403, "Sprechen lassen kann, wer hier kommentieren darf.");
  if (row.webinar && !member.moderator) throw new HttpError(403, STAGE_MODERATORS);
  const [target] = await orm.select({ speaker: callMembersTable.speaker, room: callMembersTable.room }).from(callMembersTable).where(memberOf(callId, targetId)).limit(1);
  if (!target) throw new HttpError(409, "Diese Person ist nicht mehr im Anruf.");
  if (allow && target.speaker === LISTENS) {
    await orm.update(callMembersTable).set({ speaker: ADMITTED, hand_at: null }).where(memberOf(callId, targetId));
    await orm.update(callDevicesTable).set({ hand_at: null }).where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.user_id, targetId)));
  } else if (!allow && target.speaker === ADMITTED) {
    await orm.update(callMembersTable).set({ speaker: 0, media: null }).where(memberOf(callId, targetId));
    await orm.update(callDevicesTable).set({ media: null }).where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.user_id, targetId)));
  } else return { ok: true };
  // Speaking is the person's: on all their devices.
  for (const identity of await personIdentities(callId, targetId))
    await bestEffort("permission", (api) => api.setPublish(roomName(callId, Number(target.room) || 0), identity, allow));
  await announce(row);
  return { ok: true };
}

// Ringing (#952): the chat's direct messages ring, and channels ring the
// people mentioned in the call's announcement (#951, modules/chat/chat-calls.ts).
// The people must be able to take part in the context; each is rung at
// most once per RING_GAP_MS and call. Someone who does not want to be
// disturbed now (modules/chat/chat-presence.ts) is rung quietly: the tab shows it
// without a sound, the hooks get them in `quiet` (no push). Hooks
// (registerCallRingHook) add what else should happen – a push to the app
// (#955), a notification.
export const RING_GAP_MS = 30_000;
// POST /api/calls/ring: someone in the call rings people. In a channel
// nobody is rung this way – only the announcement's mentions ring there.
export const RING_CHANNEL = "In Kanälen klingelt es nur bei den Personen, die die Ankündigung des Anrufs erwähnt.";
export async function ringCall(user: Identity, callId: string, clientId: string, userIds: string[], now = Date.now()) {
  const ids = z.array(z.uuid()).min(1).max(20).parse(userIds);
  const { row, right } = await participant(user, callId, clientId);
  if (right !== "speak") throw new HttpError(403, "Anklingeln kann, wer hier kommentieren darf.");
  if (row.context_kind === "channel") throw new HttpError(403, RING_CHANNEL);
  return await ringInCall(user, callId, ids, now);
}
// Rings these people for the call `callId` started or joined by `user`
// (checked by the caller): only who may take part, never the caller or
// who is in it already.
export async function ringInCall(user: Identity, callId: string, userIds: string[], now = Date.now()) {
  const row = await callRow(callId);
  if (!row) return { rung: 0 };
  const context = contextOf(row);
  const inCall = new Set((await members(callId)).map((m) => m.user_id));
  const to: string[] = [];
  for (const target of new Set(userIds)) {
    if (target === user.id || inCall.has(target)) continue;
    const key = `${callId}:${target}`;
    if (now - (rung.get(key) ?? 0) < RING_GAP_MS) continue;
    const [person] = await orm
      .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, disabled: usersTable.disabled })
      .from(usersTable)
      .where(eq(usersTable.id, target))
      .limit(1);
    if (!person || person.disabled) continue;
    // Their own access, as if they asked (no session: a protected page stays shut).
    const theirs: Identity = { ...user, id: person.id, name: person.name, email: person.email ?? "", groups: [], isAdmin: false, apiScope: undefined, unlockKey: undefined, stepUp: undefined };
    if (!(await withReadMemo(async () => await contextRight(theirs, context)))) continue;
    rung.set(key, now);
    to.push(target);
  }
  if (rung.size > 10_000) for (const [k, at] of rung) if (now - at > RING_GAP_MS) rung.delete(k);
  if (to.length) {
    const quiet = await silencedPeople(to, now);
    // Who rings, for the end of the ring on their phones (#955, modules/calls/ring-end.ts).
    await noteRings(callId, user.id, to, quiet, now);
    const by = { id: user.id, name: user.name.slice(0, 200) };
    ringPeople(to.map((id): CallRing => ({ to: id, call: callId, context: contextKey(context), by: by.name, at: now, ...(quiet.has(id) && { quiet: true }) })));
    for (const hook of ringHooks.values())
      try {
        await hook({ callId, context, workspaceId: row.workspace_id, by, to, quiet: [...quiet] });
      } catch (error) {
        console.error("Call ring hook failed", error);
      }
  }
  return { rung: to.length };
}

// Declining a ring (#955): on the app (its ticket, modules/calls/app-tokens.ts)
// or in the browser. The person's other devices stop ringing; the call
// hears who declined, and whether anyone is still rung (`everyone`: all
// declined). Nothing happens for a ring that is over already.
export async function declineRing(user: Identity, callId: string, exceptDevice: string | null = null, now = Date.now()) {
  const row = await callRow(callId);
  if (!row) return { ok: true, declined: false };
  const ended = await endRings({ id: row.id, context: contextKey(contextOf(row)) }, { users: [user.id], exceptDevice }, "declined", now);
  if (!ended) return { ok: true, declined: false };
  // No missed call in the call log (modules/calls/history.ts).
  await (await import("./history")).noteDeclined(row.id, user.id);
  deliver({ callId: row.id, payload: { type: "declined", user: user.id, name: user.name.slice(0, 200), everyone: !(await ringsOpen(callId)) } });
  return { ok: true, declined: true };
}
