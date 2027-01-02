// Calls without a media server (#952): who is in which call, and the
// actions of the call screen. The tables (schema 170, lib/db.ts) hold only
// what a running call needs – the context, who is in it, their media state
// and raised hands – and lose it when the call ends; nothing said, shown or
// written in a call is stored (the chat of a call goes through the relay
// only, lib/calls/signal.ts).
//
// Rights come from the context on every join, signal and keepalive
// (lib/calls/rights.ts). A participant's tab keeps a stream open
// (/api/calls/stream); its keepalive every KEEPALIVE_MS checks the rights
// again – whoever loses access is out of the call at the next one – and
// renews the participant in the database every SEEN_EVERY_MS only (a write
// moves the read memo and the live signal's comparison, lib/db.ts). A tab
// that closes leaves at once (components/calls/call-session.ts sends the
// leave); one that vanished (a crash, no network) drops out after STALE_MS,
// one that never opened its stream after CONFIRM_MS.
// A tab whose stream ended opens it again and first hears the call as it is
// now (followCall).
//
// With the media server (#954, lib/calls/media-config.ts) the same state
// runs the call: who is in it, who speaks, raised hands. The media goes
// through LiveKit with a token per person (lib/calls/livekit.ts) whose
// grants follow the right here; the larger features – recordings, breakout
// rooms, webinars and their Q&A, moderation – live in lib/calls/media.ts
// and lib/calls/recording.ts and show in the call's view below.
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
//               count towards the call's size: lib/calls/limits.ts.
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
import { z } from "zod";
import { HttpError } from "../auth";
import { all, id as newId, one, run, transaction } from "../db";
import { withReadMemo } from "../read-memo";
import { callsChanged, ringPeople, ringStopped, type CallRing } from "../workspace-live";
import type { Identity } from "../types";
import { CALL_MAX_DEVICES, callHasRoom, callLoad, callMode, deviceSends, SCREENS_FULL, screensFull, videoAllowed, type CallMode } from "./limits";
import { mediaServerConfig, mediaServerConfigured, type CallFeatures } from "./media-config";
import { callFeaturesOf, mayUseMediaServer, routeFeatures, routeMaxPeople, routeOfRow, startRoute, usesMediaServer } from "./route";
import { bestEffort, deviceIdentity, identityMetadata, livekitToken, roomName } from "./livekit";
import { ADMITTED, LISTENS, isModerator, joinNeedsConsent, orderQuestions, speakerLevel, type RecordingStatus } from "./media-rules";
import { contextAccess, contextRight, CALL_CONTEXT_KINDS, type CallContext, type CallRight } from "./rights";
import { delivered, isDirect, overBudget, refusal, signalSchema } from "./signal";
import { deliver, watchCall } from "./hub";
import { iceConfig, type IceConfig } from "./turn";
import { boardOf, boardOptions, type BoardOptions, type BreakoutBoard } from "./breakout-board";
import { extraDevices, extraParticipants, extraScreens, loadExtras, type SentBy } from "./extras";
import { silencedPeople } from "../chat-presence";
import { endRings, noteRings, ringsOpen } from "./ring-end";
import { revokeCallTokens } from "./app-tokens";
import type { CallExtrasView } from "./call-features";

export const KEEPALIVE_MS = 15_000;
export const SEEN_EVERY_MS = 30_000;
export const STALE_MS = 70_000;
// A place whose tab never opened its stream (a page reloaded or closed while
// it joined) is gone after this long already: a join counts as last seen
// that much earlier, and the stream's first keepalive renews it.
export const CONFIRM_MS = 30_000;
const joinedSeen = (now: number) => now - (STALE_MS - CONFIRM_MS);
// Who was last seen before this time counts as gone. A server that was away
// (an update) saw nobody: whoever was in a call until shortly before gets
// STALE_MS from the start on to come back (their tabs open the stream again,
// components/calls/call-session.ts); otherwise the first one back would put
// everybody else out. Unseen for AWAY_MS before that: their tab gave up.
const AWAY_MS = 150_000;
// One time for the process: the build loads this module more than once, a
// copy perhaps hours later (./extras.ts), and that is no start of the server.
const STARTED_AT = ((globalThis as { flowplanCallsSince?: number }).flowplanCallsSince ??= Date.now());
export const staleBefore = (now = Date.now(), startedAt = STARTED_AT) => (now < startedAt + STALE_MS ? Math.min(now - STALE_MS, startedAt - AWAY_MS) : now - STALE_MS);

// `screenAudio`: the shared screen sends its sound too.
// `pointers`: the sharer lets the others point and draw on the shared
// screen ("Andere dürfen zeigen", off unless switched on).
export type CallMedia = { mic: boolean; cam: boolean; screen: boolean; screenAudio?: boolean; blur?: boolean; pointers?: boolean; speech?: boolean; camStream?: string; screenStream?: string };
// A device a person added beside their main one: `peer` is the id the
// others' browsers address it by (signalling, LiveKit "<account>:<peer>").
export type DeviceView = { peer: string; media: CallMedia; hand: number | null; joinedAt: number };
export type Participant = {
  id: string;
  name: string;
  // May send audio and video: by their right, or let speak in this call.
  speaker: boolean;
  // Let speak by someone (they listen otherwise).
  admitted: boolean;
  hand: number | null;
  media: CallMedia;
  joinedAt: number;
  // The breakout room they are in (0: the main room) and whether they moderate.
  room: number;
  moderator: boolean;
  // A guest without an account (#953, lib/calls/extras.ts).
  guest?: boolean;
  // A meeting room (#1475) or a person's own display (#1518): `guest` as
  // well – no account, never moderates.
  kind?: "room" | "display";
  // Sent there by somebody in the call (#1518): they and the moderators end it.
  sent?: SentBy;
  // The devices they added beside the main one (absent: just the one).
  devices?: DeviceView[];
};
// `board`: the whiteboard whose frames the rooms work in (lib/calls/
// breakout-board.ts), when the moderator opened them on one.
export type Breakout = { rooms: number; endsAt: number | null; message: string | null; at: number; board?: BreakoutBoard | null };
export type RecordingView = { id: string; kind: "av" | "audio"; status: RecordingStatus; by: string | null; transcript: boolean; agreed: string[]; requestedAt: number };
export type QuestionView = { id: string; by: string; byId: string; text: string; at: number; votes: number; answered: boolean };
export type CallView = {
  id: string;
  context: string;
  startedAt: number;
  startedBy: string | null;
  mode: CallMode;
  people: Participant[];
  // How the media travels and what this instance offers (#954).
  media: "mesh" | "livekit";
  features: CallFeatures;
  // Which whiteboard breakout rooms can get frames on (lib/calls/breakout-board.ts).
  boards: BoardOptions;
  webinar: boolean;
  breakout: Breakout | null;
  // A recording asked for, running or being stopped (null: none).
  recording: RecordingView | null;
  // A webinar's Q&A list (empty otherwise).
  questions: QuestionView[];
  // A tile a moderator put large for everyone (lib/calls/spotlight.ts):
  // a person's id or "screen:<peer>"; null: none.
  spotlight?: string | null;
} & CallExtrasView;
export type CallState = { right: CallRight; call: CallView | null };

const NO_MEDIA: CallMedia = { mic: false, cam: false, screen: false };
const streamId = z.string().regex(/^[A-Za-z0-9{}_-]{1,100}$/);
export const mediaSchema = z.object({
  mic: z.boolean(),
  cam: z.boolean(),
  screen: z.boolean(),
  screenAudio: z.boolean().optional(),
  blur: z.boolean().optional(),
  pointers: z.boolean().optional(),
  // This device recognises its person's speech for captions (#1481).
  speech: z.boolean().optional(),
  camStream: streamId.optional(),
  screenStream: streamId.optional(),
});
const contextSchema = z.object({ kind: z.enum(CALL_CONTEXT_KINDS as [CallContext["kind"], ...CallContext["kind"][]]), id: z.uuid() });
export const parseContext = (value: unknown): CallContext => contextSchema.parse(value);
export const contextKey = (c: CallContext) => `${c.kind}:${c.id}`;

export type CallRow = {
  id: string;
  workspace_id: string;
  context_kind: CallContext["kind"];
  context_id: string;
  started_by: string | null;
  started_at: number;
  webinar: number;
  breakout: string | null;
  removed: string | null;
  // What a moderator spotlit for everyone (lib/calls/spotlight.ts; absent
  // on an older database until its migration ran).
  spotlight?: string | null;
  // Schema 190 (lib/calls/roles.ts, lib/calls/captions.ts).
  co_moderators?: string | null;
  captions?: string | null;
  // Schema 191 (lib/calls/route.ts): "livekit", "mesh" or "plan", decided
  // when the call starts (NULL: started before – the instance's setup).
  media_route?: string | null;
};
type MemberRow = { user_id: string; client_id: string; joined_at: number; seen_at: number; speaker: number; hand_at: number | null; media: string | null; name: string; room: number; moderator: number };
// speaker: 0 listens, 1 speaks by right, 2 let speak in this call
// (lib/calls/media-rules.ts speakerLevel).

export function breakoutOf(row: Pick<CallRow, "breakout">): Breakout | null {
  if (!row.breakout) return null;
  try {
    const b = JSON.parse(row.breakout) as Breakout;
    if (!Number.isInteger(b.rooms) || b.rooms <= 0) return null;
    const board = boardOf(b.board);
    return { rooms: b.rooms, endsAt: typeof b.endsAt === "number" ? b.endsAt : null, message: typeof b.message === "string" ? b.message : null, at: Number(b.at) || 0, ...(board ? { board } : {}) };
  } catch {
    return null;
  }
}
export function removedFrom(row: Pick<CallRow, "removed">): string[] {
  try {
    const list = JSON.parse(row.removed || "[]") as unknown;
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}
// Who a moderator made co-moderators of this call (lib/calls/roles.ts).
export function coModeratorsOf(row: Pick<CallRow, "co_moderators">): string[] {
  try {
    const list = JSON.parse(row.co_moderators || "[]") as unknown;
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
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
export const callRow = async (callId: string) => await one<CallRow>("SELECT * FROM calls WHERE id=?", callId);
export const contextOf = (row: CallRow): CallContext => ({ kind: row.context_kind, id: row.context_id });
type DeviceRow = { user_id: string; client_id: string; peer_id: string; joined_at: number; seen_at: number; hand_at: number | null; media: string | null };
const devicesOf = async (callId: string) =>
  await all<DeviceRow>("SELECT user_id,client_id,peer_id,joined_at,seen_at,hand_at,media FROM call_devices WHERE call_id=? ORDER BY joined_at,peer_id", callId);
// The LiveKit identities of a person in a call: the main device and the added ones.
export async function personIdentities(callId: string, userId: string) {
  const added = await all<{ peer_id: string }>("SELECT peer_id FROM call_devices WHERE call_id=? AND user_id=?", callId, userId);
  return [deviceIdentity(userId), ...added.map((d) => deviceIdentity(userId, d.peer_id))];
}
// Who a signal addressed to `peer` goes to: a person's main device (their
// account id), an added device (its peer id) or a guest (#953). `client`:
// the one tab (null for a guest).
export async function peerTarget(callId: string, peer: string): Promise<{ user: string; client: string | null; room: number; media: CallMedia } | null> {
  const main = await one<{ client_id: string; room: number; media: string | null }>("SELECT client_id,room,media FROM call_members WHERE call_id=? AND user_id=?", callId, peer);
  if (main) return { user: peer, client: main.client_id, room: Number(main.room) || 0, media: mediaOf(main.media) };
  const added = await one<{ user_id: string; client_id: string; media: string | null; room: number }>(
    "SELECT d.user_id,d.client_id,d.media,m.room FROM call_devices d JOIN call_members m ON m.call_id=d.call_id AND m.user_id=d.user_id WHERE d.call_id=? AND d.peer_id=?",
    callId,
    peer,
  );
  if (added) return { user: added.user_id, client: added.client_id, room: Number(added.room) || 0, media: mediaOf(added.media) };
  const guest = (await extraParticipants(callId)).find((g) => g.id === peer);
  return guest ? { user: guest.id, client: null, room: 0, media: guest.media } : null;
}
// Every device in the call: people, their added devices, guests.
async function deviceCount(callId: string) {
  const n = await one<{ n: number }>("SELECT (SELECT COUNT(*) FROM call_members WHERE call_id=?)+(SELECT COUNT(*) FROM call_devices WHERE call_id=?) n", callId, callId);
  return Number(n?.n) + extraDevices(await extraParticipants(callId));
}
const members = async (callId: string) =>
  await all<MemberRow>(
    "SELECT m.user_id,m.client_id,m.joined_at,m.seen_at,m.speaker,m.hand_at,m.media,m.room,m.moderator,u.name FROM call_members m JOIN users u ON u.id=m.user_id WHERE m.call_id=? ORDER BY m.joined_at,m.user_id",
    callId,
  );

// A recording asked for, running or being stopped, as the call shows it.
async function recordingView(callId: string): Promise<RecordingView | null> {
  const r = await one<{ id: string; kind: "av" | "audio"; status: RecordingStatus; requested_by: string | null; transcript: number; requested_at: number }>(
    "SELECT id,kind,status,requested_by,transcript,requested_at FROM call_recordings WHERE call_id=? AND status IN ('consent','recording','stopping') ORDER BY requested_at DESC LIMIT 1",
    callId,
  );
  if (!r) return null;
  const by = r.requested_by ? await one<{ name: string }>("SELECT name FROM users WHERE id=?", r.requested_by) : undefined;
  // Members' and a meeting's guests' (#953) agreements.
  const agreed = [
    ...(await all<{ room_id: string }>("SELECT room_id FROM call_room_consents WHERE recording_id=? AND agreed=1", r.id)).map((c) => c.room_id),
    ...(await all<{ user_id: string }>("SELECT user_id FROM call_consents WHERE recording_id=? AND agreed=1", r.id)).map((c) => c.user_id),
    ...(await all<{ guest_id: string }>("SELECT guest_id FROM call_guest_consents WHERE recording_id=? AND agreed=1", r.id)).map((c) => c.guest_id),
  ];
  return { id: r.id, kind: r.kind, status: r.status, by: by?.name.slice(0, 200) ?? null, transcript: !!r.transcript, agreed, requestedAt: r.requested_at };
}
async function questionsView(callId: string): Promise<QuestionView[]> {
  const rows = await all<{ id: string; user_id: string; name: string; text: string; at: number; answered: number; votes: number }>(
    "SELECT q.id,q.user_id,u.name,q.text,q.at,q.answered,(SELECT COUNT(*) FROM call_question_votes v WHERE v.question_id=q.id) votes FROM call_questions q JOIN users u ON u.id=q.user_id WHERE q.call_id=?",
    callId,
  );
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
    ...(added.has(m.user_id) ? { devices: added.get(m.user_id) } : {}),
  }));
  // Guests of a meeting's guest link (#953): they speak, never moderate.
  for (const g of await extraParticipants(row.id))
    people.push({ id: g.id, name: g.name.slice(0, 200), speaker: g.speaker !== false, admitted: false, hand: null, media: g.media, joinedAt: g.joinedAt, room: 0, moderator: false, guest: true, ...(g.kind ? { kind: g.kind } : {}), ...(g.sent ? { sent: g.sent } : {}), ...(g.devices?.length ? { devices: g.devices } : {}) });
  const starter = row.started_by ? await one<{ name: string }>("SELECT name FROM users WHERE id=?", row.started_by) : undefined;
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
    // Co-moderators, captions, polls, a shared page (lib/calls/call-features.ts).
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
// as its LiveKit identity (lib/calls/identity.ts), which the apps, the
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
    const next = await one<DeviceRow>(
      "SELECT user_id,client_id,peer_id,joined_at,seen_at,hand_at,media FROM call_devices WHERE call_id=? AND user_id=? ORDER BY seen_at DESC,joined_at DESC,peer_id LIMIT 1",
      callId,
      userId,
    );
    if (!next) return null;
    const moved = await run(
      "UPDATE call_members SET client_id=?,seen_at=?,media=?,hand_at=? WHERE call_id=? AND user_id=? AND client_id=?",
      next.client_id,
      next.seen_at,
      next.media,
      next.hand_at,
      callId,
      userId,
      leaving,
    );
    if (!moved.changes) return null;
    await run("DELETE FROM call_devices WHERE call_id=? AND client_id=?", callId, next.client_id);
    return { user: userId, client: next.client_id, peer: next.peer_id, from: leaving };
  });
}
// Tells the promoted device and everyone else (see above); the added
// device's own LiveKit identity goes (it comes back as the main one).
async function announcePromotions(callId: string, promoted: Promotion[]) {
  for (const p of promoted) {
    deliver({ callId, to: p.user, client: p.client, payload: { type: "promoted", peer: p.peer } });
    deliver({ callId, exceptClient: p.client, payload: { type: "device-promoted", user: p.user, peer: p.peer } });
    const room = Number((await one<{ room: number }>("SELECT room FROM call_members WHERE call_id=? AND user_id=?", callId, p.user))?.room) || 0;
    await bestEffort("remove", (api) => api.remove(roomName(callId, room), deviceIdentity(p.user, p.peer)));
  }
}

// Drops participants whose tab went quiet – a person whose main device went
// quiet stays on an added device that is still there (promoted) – and a call
// nobody is in ends. `changed`: something changed; `promoted`: to announce
// (announcePromotions) once the caller's transaction went through.
// Reads first: nothing is written while everyone is there.
async function sweep(row: CallRow, now = Date.now()) {
  const since = staleBefore(now);
  const stale = await all<{ user_id: string; client_id: string }>("SELECT user_id,client_id FROM call_members WHERE call_id=? AND seen_at<?", row.id, since);
  const staleDevice = await one("SELECT 1 x FROM call_devices WHERE call_id=? AND seen_at<? LIMIT 1", row.id, since);
  const goneDevices = staleDevice ? await run("DELETE FROM call_devices WHERE call_id=? AND seen_at<?", row.id, since) : { changes: 0 };
  const promoted: Promotion[] = [];
  let gone = 0;
  for (const m of stale) {
    const p = await promote(row.id, m.user_id, m.client_id);
    if (p) {
      promoted.push(p);
      // The vanished device's call token ends with it (#955) – only that one.
      await revokeCallTokens(row.id, m.user_id, m.client_id);
    } else gone += (await run("DELETE FROM call_members WHERE call_id=? AND user_id=? AND client_id=? AND seen_at<?", row.id, m.user_id, m.client_id, since)).changes;
  }
  const left = await one<{ n: number }>("SELECT COUNT(*) n FROM call_members WHERE call_id=?", row.id);
  if (!Number(left?.n)) {
    await run("DELETE FROM calls WHERE id=?", row.id);
    return { changed: true, ended: true, promoted: [] as Promotion[] };
  }
  return { changed: gone > 0 || goneDevices.changes > 0 || promoted.length > 0, ended: false, promoted };
}

// Tells everyone in the call (and the readers of its context) what changed.
export async function announce(row: CallRow, ended = false) {
  // Attendance and the call log, the polls' results, a shared page's end
  // (lib/calls/call-features.ts) – never failing the change itself.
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

// For participants kept elsewhere (#953 guests, lib/calls/extras.ts): tells
// the call that someone came, changed their media or left.
export async function announceCall(callId: string) {
  const row = await callRow(callId);
  if (row) await announce(row);
}
// A call's row and the size it has with its guests (#953).
export async function callOf(callId: string) {
  const row = await callRow(callId);
  if (!row) return null;
  const n = await one<{ n: number }>("SELECT COUNT(*) n FROM call_members WHERE call_id=?", callId);
  // `added`: the devices people added beside their main one (count towards the size).
  const added = await one<{ n: number }>("SELECT COUNT(*) n FROM call_devices WHERE call_id=?", callId);
  return { id: row.id, context: contextOf(row), members: Number(n?.n), added: Number(added?.n), mediaOf: (value: string | null) => mediaOf(value) };
}
export async function callViewOf(callId: string) {
  const row = await callRow(callId);
  return row ? await view(row) : null;
}
// A tab's event stream: "ready", then the call as it is now (who came or
// left while the stream was away), unless a newer state is there already.
// Returns the function that ends it.
export function followCall(callId: string, userId: string, clientId: string, send: (event: string) => void) {
  let told = false;
  const unwatch = watchCall(callId, userId, clientId, (event) => {
    if (event.startsWith('data: {"type":"state"')) told = true;
    send(event);
  });
  send(`data: ${JSON.stringify({ type: "ready" })}\n\n`);
  void callViewOf(callId)
    .then((call) => {
      if (call && !told) send(`data: ${JSON.stringify({ type: "state", call })}\n\n`);
    })
    // Closed meanwhile; otherwise the next change brings the state.
    .catch(() => {});
  return () => {
    told = true;
    unwatch();
  };
}
export async function runningCall(context: CallContext) {
  const row = await one<CallRow>("SELECT * FROM calls WHERE context_kind=? AND context_id=?", context.kind, context.id);
  if (!row) return null;
  const n = await one<{ n: number }>("SELECT COUNT(*) n FROM call_members WHERE call_id=? AND seen_at>=?", row.id, staleBefore());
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
// einem anderen Gerät" on their other devices (components/calls/
// other-device-call.tsx), which asks again when the live signal's "calls"
// part names a context. Only their own calls, and each one only while its
// context still lets them in (contextAccess, as on every join): nothing of
// a call they may no longer see. `title`: the page's, the meeting's or the
// conversation's (a channel's name, the other people of a direct one).
// Workspace guests, tokens and the app's call tokens get none.
export type MyCall = { call: string; context: CallContext; key: string; title: string; startedAt: number };
export const MY_CALLS_MAX = 5;
export async function myCalls(user: Identity, workspaceId: unknown, now = Date.now()): Promise<MyCall[]> {
  const wid = z.uuid().parse(workspaceId);
  if (user.apiScope) return [];
  const { isGuest, memberRole } = await import("../permissions");
  if (!(await memberRole(user, wid)) || (await isGuest(user, wid))) return [];
  const since = staleBefore(now);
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
  // Only this running call: a tab that dropped out while it was away comes
  // back by itself, and never starts a new one.
  call?: string;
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
    if (options.call && row?.id !== options.call) throw new HttpError(404, "Dieser Anruf ist beendet.");
    if (!row) {
      if (access.right !== "speak") throw new HttpError(403, "Einen Anruf starten kann, wer hier kommentieren darf.");
      if (access.start === false) throw new HttpError(403, "In dieser Unterhaltung darfst du keinen Anruf starten.");
      // Over the media server only when who starts the call may use it
      // (lib/calls/route.ts) – for everyone in it, as long as it runs.
      const route = startRoute(mediaServerConfigured(), await mayUseMediaServer(user));
      await run(
        "INSERT INTO calls(id,workspace_id,context_kind,context_id,started_by,started_at,webinar,media_route) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(context_kind,context_id) DO NOTHING",
        newId(),
        access.workspaceId,
        context.kind,
        context.id,
        user.id,
        now,
        options.webinar && routeFeatures(route).webinar ? 1 : 0,
        route,
      );
      row = (await one<CallRow>("SELECT * FROM calls WHERE context_kind=? AND context_id=?", context.kind, context.id))!;
    }
    if (removedFrom(row).includes(user.id)) throw new HttpError(403, REMOVED);
    const existing = await one<{ client_id: string; speaker: number; room: number; moderator: number }>(
      "SELECT client_id,speaker,room,moderator FROM call_members WHERE call_id=? AND user_id=?",
      row.id,
      user.id,
    );
    // This tab as an added device already (a reconnect).
    const known =
      existing && existing.client_id !== clientId
        ? await one<{ peer_id: string }>("SELECT peer_id FROM call_devices WHERE call_id=? AND client_id=? AND user_id=?", row.id, clientId, user.id)
        : undefined;
    let how: "main" | "added" | "add" | "transfer" = "main";
    if (existing && existing.client_id !== clientId) {
      if (known) how = options.device === "transfer" ? "transfer" : "added";
      else {
        const choice = options.device ?? "transfer";
        const added = await one<{ n: number }>("SELECT COUNT(*) n FROM call_devices WHERE call_id=? AND user_id=?", row.id, user.id);
        const devices = 1 + Number(added?.n);
        if (choice === "ask") throw new CallJoinChoice(ALREADY_IN_CALL, { code: "already_in_call", options: devices < CALL_MAX_DEVICES ? ["add", "transfer"] : ["transfer"], devices });
        if (choice === "add" && devices >= CALL_MAX_DEVICES) throw new CallJoinChoice(TOO_MANY_DEVICES, { code: "too_many_devices", options: ["transfer"], devices });
        how = choice;
      }
    }
    if ((!existing || how === "add") && !callHasRoom(await deviceCount(row.id), routeMaxPeople(row))) throw new HttpError(409, "Der Anruf ist voll.");
    // A recording asked for or running: only who agrees joins (#954).
    const recording = await one<{ id: string; status: RecordingStatus }>(
      "SELECT id,status FROM call_recordings WHERE call_id=? AND status IN ('consent','recording') ORDER BY requested_at DESC LIMIT 1",
      row.id,
    );
    if (recording && joinNeedsConsent(recording.status)) {
      const agreed = await one("SELECT 1 x FROM call_consents WHERE recording_id=? AND user_id=? AND agreed=1", recording.id, user.id);
      if (!agreed && !options.consent) throw new HttpError(428, RECORDING_CONSENT);
      if (!agreed)
        await run(
          "INSERT INTO call_consents(recording_id,user_id,agreed,at) VALUES(?,?,1,?) ON CONFLICT(recording_id,user_id) DO UPDATE SET agreed=1,at=excluded.at",
          recording.id,
          user.id,
          now,
        );
    }
    const starter = row.started_by === user.id;
    const speaker = speakerLevel({ webinar: !!row.webinar, right: access.right, starter, admitted: existing?.speaker === ADMITTED });
    const moderator = isModerator({ starter, moderate: !!access.moderate || coModeratorsOf(row).includes(user.id), right: access.right }) ? 1 : 0;
    if (existing && (how === "add" || how === "added")) {
      // Beside the main device: muted, camera off (media NULL) – the person's
      // row (speaking, room, moderating) stays as it is.
      const peer = known?.peer_id ?? newId();
      await run(
        "INSERT INTO call_devices(call_id,user_id,client_id,peer_id,joined_at,seen_at,hand_at,media) VALUES(?,?,?,?,?,?,NULL,NULL) ON CONFLICT(call_id,client_id) DO UPDATE SET seen_at=excluded.seen_at,media=NULL",
        row.id,
        user.id,
        clientId,
        peer,
        now,
        joinedSeen(now),
      );
      return { row, replaced: null, fresh: false, speaker: existing.speaker > 0, moderator: !!existing.moderator, room: Number(existing.room) || 0, device: peer as string | null };
    }
    // Taking over from an added device: it is the main one from now on.
    if (known) await run("DELETE FROM call_devices WHERE call_id=? AND client_id=?", row.id, clientId);
    await run(
      "INSERT INTO call_members(call_id,user_id,client_id,joined_at,seen_at,speaker,hand_at,media,room,moderator) VALUES(?,?,?,?,?,?,NULL,NULL,0,?) ON CONFLICT(call_id,user_id) DO UPDATE SET client_id=excluded.client_id,seen_at=excluded.seen_at,speaker=excluded.speaker,media=NULL,moderator=excluded.moderator",
      row.id,
      user.id,
      clientId,
      now,
      joinedSeen(now),
      speaker,
      moderator,
    );
    return {
      row,
      replaced: existing && existing.client_id !== clientId ? existing.client_id : null,
      fresh: !existing,
      speaker: speaker > 0,
      moderator: !!moderator,
      room: Number(existing?.room) || 0,
      device: null as string | null,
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
// grants are the person's. Peer to peer when the call runs so (lib/calls/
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
  const member = await one<{ client_id: string; speaker: number; media: string | null; room: number; moderator: number }>(
    "SELECT client_id,speaker,media,room,moderator FROM call_members WHERE call_id=? AND user_id=?",
    callId,
    user.id,
  );
  const device =
    member && member.client_id !== clientId
      ? ((await one<{ peer_id: string; media: string | null; hand_at: number | null }>(
          "SELECT peer_id,media,hand_at FROM call_devices WHERE call_id=? AND client_id=? AND user_id=?",
          callId,
          clientId,
          user.id,
        )) ?? null)
      : null;
  if (!member || (member.client_id !== clientId && !device)) throw new HttpError(409, "Du bist nicht (mehr) in diesem Anruf.");
  const right = await contextRight(user, contextOf(row));
  if (!right) throw new HttpError(403, "Keine Berechtigung für diesen Anruf.");
  return { row, member, right, device, peer: device?.peer_id ?? user.id };
}

// Hooks of the media features (lib/calls/media.ts): what follows when
// someone leaves or a keepalive passes – a consent completed by a leaver,
// a lapsed request, a breakout timer run out, a recording of a call that
// ended. Registered there, so this module stays free of them; by name, as
// a module the build loads twice registers twice (./extras.ts).
type CallTick = (row: CallRow, now: number, ended: boolean) => Promise<void>;
const tickHooks: Map<string, CallTick> = ((globalThis as { flowplanCallTicks?: Map<string, CallTick> }).flowplanCallTicks ??= new Map());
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
  const gone = promoted ? { changes: 0 } : await run("DELETE FROM call_members WHERE call_id=? AND user_id=? AND client_id=?", callId, user.id, clientId);
  // That client's call token ends with it (#955) – only that one.
  await revokeCallTokens(callId, user.id, clientId);
  if (promoted) await announcePromotions(callId, [promoted]);
  else if (!gone.changes && !(await run("DELETE FROM call_devices WHERE call_id=? AND user_id=? AND client_id=?", callId, user.id, clientId)).changes) return { ok: true };
  // Hung up on the last device: the people this person rang stop ringing (#955).
  if (gone.changes) await endRings({ id: row.id, context: contextKey(contextOf(row)) }, { by: user.id }, "cancelled");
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
    const member = await one<{ client_id: string; speaker: number; seen_at: number; room: number; moderator: number }>(
      "SELECT client_id,speaker,seen_at,room,moderator FROM call_members WHERE call_id=? AND user_id=?",
      callId,
      user.id,
    );
    if (!member) return false;
    const device =
      member.client_id !== clientId ? await one<{ seen_at: number }>("SELECT seen_at FROM call_devices WHERE call_id=? AND client_id=? AND user_id=?", callId, clientId, user.id) : null;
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
      await run("DELETE FROM call_members WHERE call_id=? AND user_id=?", callId, user.id);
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
      await run(
        `UPDATE call_members SET ${device ? "" : "seen_at=?,"}speaker=?,moderator=?${speaker ? "" : ",media=NULL"} WHERE call_id=? AND user_id=?`,
        ...(device ? [] : [now]),
        speaker,
        moderator,
        callId,
        user.id,
      );
    if (changed && !speaker) await run("UPDATE call_devices SET media=NULL WHERE call_id=? AND user_id=?", callId, user.id);
    if (device && now - device.seen_at >= SEEN_EVERY_MS) await run("UPDATE call_devices SET seen_at=? WHERE call_id=? AND client_id=?", now, callId, clientId);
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
// Signalling and the call's extras, passed on as lib/calls/signal.ts allows.
const budgets = new Map<string, number[]>();
export async function relaySignal(user: Identity, callId: string, clientId: string, body: unknown, now = Date.now()) {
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
    deliver({ callId: row.id, to: target.user, ...(target.client ? { client: target.client } : {}), payload: message });
  } else if (row.breakout) {
    // The chat, reactions and pointers of a breakout room stay in it (the
    // sender's other devices there hear it too).
    for (const other of await all<{ user_id: string }>("SELECT user_id FROM call_members WHERE call_id=? AND room=?", callId, room))
      deliver({ callId: row.id, to: other.user_id, ...(other.user_id === user.id ? { exceptClient: clientId } : {}), payload: message });
  } else deliver({ callId: row.id, exceptClient: clientId, payload: message });
  return { ok: true };
}

// Microphone, camera, screen: what the others show for this participant.
export async function setMedia(user: Identity, callId: string, clientId: string, body: unknown) {
  const media = mediaSchema.parse(body);
  const { row, member, device } = await participant(user, callId, clientId);
  if ((media.mic || media.cam || media.screen) && !member.speaker) throw new HttpError(403, "Du hörst in diesem Anruf zu. Hebe die Hand, um mitzumachen.");
  const count = await one<{ n: number }>("SELECT COUNT(*) n FROM call_members WHERE call_id=?", callId);
  const guests = await extraParticipants(callId);
  // Added devices weigh only while they send (lib/calls/limits.ts callLoad) – this one as it will.
  const others = (await devicesOf(callId)).filter((d) => d.client_id !== clientId);
  const load = Number(count?.n) + guests.length + others.filter((d) => deviceSends(mediaOf(d.media))).length + (device && deviceSends(media) ? 1 : 0);
  if ((media.cam || media.screen) && !videoAllowed(callMode(load, usesMediaServer(routeOfRow(row))))) throw new HttpError(409, "Ab 7 Personen ist der Anruf nur Audio.");
  if (media.screen) {
    // A few shared screens at a time (per room, CALL_MAX_SCREENS) – whichever
    // devices share them; this device's own share is not counted.
    const room = Number(member.room) || 0;
    const inRoom = await all<{ user_id: string; media: string | null }>("SELECT user_id,media FROM call_members WHERE call_id=? AND room=?", callId, room);
    const roomPeople = new Set(inRoom.map((m) => m.user_id));
    const sharing =
      inRoom.filter((other) => (device || other.user_id !== user.id) && mediaOf(other.media).screen).length +
      others.filter((d) => roomPeople.has(d.user_id) && mediaOf(d.media).screen).length +
      extraScreens(guests);
    if (screensFull(sharing)) throw new HttpError(409, SCREENS_FULL);
  }
  if (device) await run("UPDATE call_devices SET media=? WHERE call_id=? AND client_id=?", JSON.stringify(media), callId, clientId);
  else await run("UPDATE call_members SET media=? WHERE call_id=? AND user_id=?", JSON.stringify(media), callId, user.id);
  await announce(row);
  return { ok: true };
}

export async function raiseHand(user: Identity, callId: string, clientId: string, up: boolean, now = Date.now()) {
  const { row, device } = await participant(user, callId, clientId);
  // A hand per device.
  if (device) await run("UPDATE call_devices SET hand_at=? WHERE call_id=? AND client_id=?", up ? now : null, callId, clientId);
  else await run("UPDATE call_members SET hand_at=? WHERE call_id=? AND user_id=?", up ? now : null, callId, user.id);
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
  const target = await one<{ speaker: number; room: number }>("SELECT speaker,room FROM call_members WHERE call_id=? AND user_id=?", callId, targetId);
  if (!target) throw new HttpError(409, "Diese Person ist nicht mehr im Anruf.");
  if (allow && target.speaker === LISTENS) {
    await run("UPDATE call_members SET speaker=?,hand_at=NULL WHERE call_id=? AND user_id=?", ADMITTED, callId, targetId);
    await run("UPDATE call_devices SET hand_at=NULL WHERE call_id=? AND user_id=?", callId, targetId);
  } else if (!allow && target.speaker === ADMITTED) {
    await run("UPDATE call_members SET speaker=0,media=NULL WHERE call_id=? AND user_id=?", callId, targetId);
    await run("UPDATE call_devices SET media=NULL WHERE call_id=? AND user_id=?", callId, targetId);
  } else return { ok: true };
  // Speaking is the person's: on all their devices.
  for (const identity of await personIdentities(callId, targetId))
    await bestEffort("permission", (api) => api.setPublish(roomName(callId, Number(target.room) || 0), identity, allow));
  await announce(row);
  return { ok: true };
}

// Ringing (#952): the chat's direct messages ring, and channels ring the
// people mentioned in the call's announcement (#951, lib/chat-calls.ts).
// The people must be able to take part in the context; each is rung at
// most once per RING_GAP_MS and call. Someone who does not want to be
// disturbed now (lib/chat-presence.ts) is rung quietly: the tab shows it
// without a sound, the hooks get them in `quiet` (no push). Hooks
// (registerCallRingHook) add what else should happen – a push to the app
// (#955), a notification.
export const RING_GAP_MS = 30_000;
export type RingHook = (ring: {
  callId: string;
  context: CallContext;
  workspaceId: string;
  by: { id: string; name: string };
  to: string[];
  quiet: string[];
}) => void | Promise<void>;
const runtime = globalThis as { flowplanCallRingHooks?: Map<string, RingHook>; flowplanCallRings?: Map<string, number> };
const ringHooks: Map<string, RingHook> = (runtime.flowplanCallRingHooks ??= new Map());
const rung = (runtime.flowplanCallRings ??= new Map());
export function registerCallRingHook(name: string, hook: RingHook) {
  ringHooks.set(name, hook);
  return () => void ringHooks.delete(name);
}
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
    const person = await one<{ id: string; name: string; email: string | null; disabled: number }>("SELECT id,name,email,disabled FROM users WHERE id=?", target);
    if (!person || person.disabled) continue;
    // Their own access, as if they asked (no session: a protected page stays shut).
    const theirs = { ...user, id: person.id, name: person.name, email: person.email ?? "", groups: [], isAdmin: false, apiScope: undefined, unlockKey: undefined, stepUp: undefined } as Identity;
    if (!(await withReadMemo(async () => await contextRight(theirs, context)))) continue;
    rung.set(key, now);
    to.push(target);
  }
  if (rung.size > 10_000) for (const [k, at] of rung) if (now - at > RING_GAP_MS) rung.delete(k);
  if (to.length) {
    const quiet = await silencedPeople(to, now);
    // Who rings, for the end of the ring on their phones (#955, lib/calls/ring-end.ts).
    await noteRings(callId, user.id, to, quiet, now);
    const by = { id: user.id, name: user.name.slice(0, 200) };
    ringPeople(to.map((id): CallRing => ({ to: id, call: callId, context: contextKey(context), by: by.name, at: now, ...(quiet.has(id) ? { quiet: true } : {}) })));
    for (const hook of ringHooks.values())
      try {
        await hook({ callId, context, workspaceId: row.workspace_id, by, to, quiet: [...quiet] });
      } catch (error) {
        console.error("Call ring hook failed", error);
      }
  }
  return { rung: to.length };
}

// Declining a ring (#955): on the app (its ticket, lib/calls/app-tokens.ts)
// or in the browser. The person's other devices stop ringing; the call
// hears who declined, and whether anyone is still rung (`everyone`: all
// declined). Nothing happens for a ring that is over already.
export async function declineRing(user: Identity, callId: string, exceptDevice: string | null = null, now = Date.now()) {
  const row = await callRow(callId);
  if (!row) return { ok: true, declined: false };
  const ended = await endRings({ id: row.id, context: contextKey(contextOf(row)) }, { users: [user.id], exceptDevice }, "declined", now);
  if (!ended) return { ok: true, declined: false };
  // No missed call in the call log (lib/calls/history.ts).
  await (await import("./history")).noteDeclined(row.id, user.id);
  deliver({ callId: row.id, payload: { type: "declined", user: user.id, name: user.name.slice(0, 200), everyone: !(await ringsOpen(callId)) } });
  return { ok: true, declined: true };
}
