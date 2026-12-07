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
// leave); one that vanished (a crash, no network) drops out after STALE_MS.
//
// With the media server (#954, lib/calls/media-config.ts) the same state
// runs the call: who is in it, who speaks, raised hands. The media goes
// through LiveKit with a token per person (lib/calls/livekit.ts) whose
// grants follow the right here; the larger features – recordings, breakout
// rooms, webinars and their Q&A, moderation – live in lib/calls/media.ts
// and lib/calls/recording.ts and show in the call's view below.
import { z } from "zod";
import { HttpError } from "../auth";
import { all, id as newId, one, run, transaction } from "../db";
import { withReadMemo } from "../read-memo";
import { callsChanged, ringPeople, type CallRing } from "../workspace-live";
import type { Identity } from "../types";
import { callHasRoom, callMode, videoAllowed, type CallMode } from "./limits";
import { callFeatures, callMaxPeople, mediaServerConfig, type CallFeatures } from "./media-config";
import { bestEffort, livekitToken, roomName } from "./livekit";
import { ADMITTED, LISTENS, isModerator, joinNeedsConsent, orderQuestions, speakerLevel, type RecordingStatus } from "./media-rules";
import { contextAccess, contextRight, CALL_CONTEXT_KINDS, type CallContext, type CallRight } from "./rights";
import { delivered, isDirect, overBudget, refusal, signalSchema } from "./signal";
import { deliver } from "./hub";
import { iceConfig, type IceConfig } from "./turn";
import { extraParticipants } from "./extras";
import { silencedPeople } from "../chat-presence";
import { endRings, noteRings, ringsOpen } from "./ring-end";
import { revokeCallTokens } from "./app-tokens";

export const KEEPALIVE_MS = 15_000;
export const SEEN_EVERY_MS = 30_000;
export const STALE_MS = 70_000;

export type CallMedia = { mic: boolean; cam: boolean; screen: boolean; blur?: boolean; camStream?: string; screenStream?: string };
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
};
export type Breakout = { rooms: number; endsAt: number | null; message: string | null; at: number };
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
  webinar: boolean;
  breakout: Breakout | null;
  // A recording asked for, running or being stopped (null: none).
  recording: RecordingView | null;
  // A webinar's Q&A list (empty otherwise).
  questions: QuestionView[];
};
export type CallState = { right: CallRight; call: CallView | null };

const NO_MEDIA: CallMedia = { mic: false, cam: false, screen: false };
const streamId = z.string().regex(/^[A-Za-z0-9{}_-]{1,100}$/);
export const mediaSchema = z.object({
  mic: z.boolean(),
  cam: z.boolean(),
  screen: z.boolean(),
  blur: z.boolean().optional(),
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
};
type MemberRow = { user_id: string; client_id: string; joined_at: number; seen_at: number; speaker: number; hand_at: number | null; media: string | null; name: string; room: number; moderator: number };
// speaker: 0 listens, 1 speaks by right, 2 let speak in this call
// (lib/calls/media-rules.ts speakerLevel).

export function breakoutOf(row: Pick<CallRow, "breakout">): Breakout | null {
  if (!row.breakout) return null;
  try {
    const b = JSON.parse(row.breakout) as Breakout;
    return Number.isInteger(b.rooms) && b.rooms > 0 ? { rooms: b.rooms, endsAt: typeof b.endsAt === "number" ? b.endsAt : null, message: typeof b.message === "string" ? b.message : null, at: Number(b.at) || 0 } : null;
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
  }));
  // Guests of a meeting's guest link (#953): they speak, never moderate.
  for (const g of await extraParticipants(row.id))
    people.push({ id: g.id, name: g.name.slice(0, 200), speaker: true, admitted: false, hand: null, media: g.media, joinedAt: g.joinedAt, room: 0, moderator: false, guest: true });
  const starter = row.started_by ? await one<{ name: string }>("SELECT name FROM users WHERE id=?", row.started_by) : undefined;
  const features = callFeatures();
  return {
    id: row.id,
    context: contextKey(contextOf(row)),
    startedAt: row.started_at,
    startedBy: starter?.name ?? null,
    mode: callMode(people.length, features.mediaServer),
    people,
    media: features.mediaServer ? "livekit" : "mesh",
    features,
    webinar: !!row.webinar,
    breakout: breakoutOf(row),
    recording: await recordingView(row.id),
    questions: row.webinar ? await questionsView(row.id) : [],
  };
}

// Drops participants whose tab went quiet; a call nobody is in ends.
// True when something changed.
// Reads first: nothing is written while everyone is there.
async function sweep(row: CallRow, now = Date.now()) {
  const stale = await one("SELECT 1 x FROM call_members WHERE call_id=? AND seen_at<? LIMIT 1", row.id, now - STALE_MS);
  const gone = stale ? await run("DELETE FROM call_members WHERE call_id=? AND seen_at<?", row.id, now - STALE_MS) : { changes: 0 };
  const left = await one<{ n: number }>("SELECT COUNT(*) n FROM call_members WHERE call_id=?", row.id);
  if (!Number(left?.n)) {
    await run("DELETE FROM calls WHERE id=?", row.id);
    return { changed: true, ended: true };
  }
  return { changed: gone.changes > 0, ended: false };
}

// Tells everyone in the call (and the readers of its context) what changed.
export async function announce(row: CallRow, ended = false) {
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
  return { id: row.id, context: contextOf(row), members: Number(n?.n), mediaOf: (value: string | null) => mediaOf(value) };
}
export async function callViewOf(callId: string) {
  const row = await callRow(callId);
  return row ? await view(row) : null;
}
export async function runningCall(context: CallContext) {
  const row = await one<CallRow>("SELECT * FROM calls WHERE context_kind=? AND context_id=?", context.kind, context.id);
  if (!row) return null;
  const n = await one<{ n: number }>("SELECT COUNT(*) n FROM call_members WHERE call_id=? AND seen_at>=?", row.id, Date.now() - STALE_MS);
  return Number(n?.n) ? { id: row.id } : null;
}

// Whether a call runs in a context, as this person may see it.
export async function callState(user: Identity, context: CallContext): Promise<CallState> {
  const access = await contextAccess(user, context);
  let row = await one<CallRow>("SELECT * FROM calls WHERE context_kind=? AND context_id=?", context.kind, context.id);
  if (row) {
    const swept = await sweep(row);
    if (swept.changed) await announce(row, swept.ended);
    if (swept.ended) row = undefined;
  }
  return { right: access.right, call: row ? await view(row) : null };
}

// How this browser reaches the call's media: peer to peer (the mesh), or
// LiveKit with a token for its room (#954).
export type MediaAccess = { kind: "mesh" } | { kind: "livekit"; url: string; token: string; room: string };
// `me.id` / `me.name` (#955): who joined – the app's native call layer
// has no page that knows the signed-in person.
export type Joined = CallState & { call: CallView; me: { speaker: boolean; moderator: boolean; id: string; name: string }; ice: IceConfig; media: MediaAccess };
export type JoinOptions = {
  // Agrees to the recording that is asked for or running (#954).
  consent?: boolean;
  // Starts the call as a webinar (only with the media server).
  webinar?: boolean;
  // The app installation that joins (a call token's, #955): the others of
  // the person stop ringing, this one knows already.
  deviceId?: string | null;
};
// Joins (or starts) the call of a context from the tab `clientId`. One
// place per person: joining from another tab moves them there (the old
// tab hears "replaced").
export async function joinCall(user: Identity, context: CallContext, clientId: string, now = Date.now(), options: JoinOptions = {}): Promise<Joined> {
  if (user.apiScope) throw new HttpError(403, "Nur im Browser verfügbar.");
  const access = await contextAccess(user, context);
  const features = callFeatures();
  const result = await transaction(async () => {
    let row = await one<CallRow>("SELECT * FROM calls WHERE context_kind=? AND context_id=?", context.kind, context.id);
    if (row && (await sweep(row, now)).ended) row = undefined;
    if (!row) {
      if (access.right !== "speak") throw new HttpError(403, "Einen Anruf starten kann, wer hier kommentieren darf.");
      await run(
        "INSERT INTO calls(id,workspace_id,context_kind,context_id,started_by,started_at,webinar) VALUES(?,?,?,?,?,?,?) ON CONFLICT(context_kind,context_id) DO NOTHING",
        newId(),
        access.workspaceId,
        context.kind,
        context.id,
        user.id,
        now,
        options.webinar && features.webinar ? 1 : 0,
      );
      row = (await one<CallRow>("SELECT * FROM calls WHERE context_kind=? AND context_id=?", context.kind, context.id))!;
    }
    if (removedFrom(row).includes(user.id)) throw new HttpError(403, REMOVED);
    const existing = await one<{ client_id: string; speaker: number; room: number }>("SELECT client_id,speaker,room FROM call_members WHERE call_id=? AND user_id=?", row.id, user.id);
    if (!existing) {
      const others = await one<{ n: number }>("SELECT COUNT(*) n FROM call_members WHERE call_id=?", row.id);
      if (!callHasRoom(Number(others?.n) + (await extraParticipants(row.id)).length, callMaxPeople())) throw new HttpError(409, "Der Anruf ist voll.");
    }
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
    const moderator = isModerator({ starter, moderate: !!access.moderate, right: access.right }) ? 1 : 0;
    await run(
      "INSERT INTO call_members(call_id,user_id,client_id,joined_at,seen_at,speaker,hand_at,media,room,moderator) VALUES(?,?,?,?,?,?,NULL,NULL,0,?) ON CONFLICT(call_id,user_id) DO UPDATE SET client_id=excluded.client_id,seen_at=excluded.seen_at,speaker=excluded.speaker,media=NULL,moderator=excluded.moderator",
      row.id,
      user.id,
      clientId,
      now,
      now,
      speaker,
      moderator,
    );
    return { row, replaced: existing && existing.client_id !== clientId ? existing.client_id : null, speaker: speaker > 0, moderator: !!moderator, room: existing?.room ?? 0 };
  });
  if (result.replaced) deliver({ callId: result.row.id, to: user.id, client: result.replaced, payload: { type: "replaced" } });
  // Answered (here or on another device): the person's phones stop ringing (#955).
  await endRings({ id: result.row.id, context: contextKey(context) }, { users: [user.id], exceptDevice: options.deviceId ?? null }, "answered", now);
  await announce(result.row);
  return {
    right: access.right,
    call: await view(result.row),
    me: { speaker: result.speaker, moderator: result.moderator, id: user.id, name: user.name },
    ice: iceConfig(),
    media: await mediaAccess(user, result.row.id, result.room, result.speaker),
  };
}

// A token for the person's room (LiveKit), or the mesh.
async function mediaAccess(user: Identity, callId: string, room: number, speaker: boolean): Promise<MediaAccess> {
  const config = mediaServerConfig();
  if (!config) return { kind: "mesh" };
  const name = roomName(callId, room);
  return { kind: "livekit", url: config.url, room: name, token: await livekitToken({ room: name, speaker, identity: user.id, name: user.name }, config) };
}
// A guest of a meeting's guest link (#953): speaks in the main room.
export async function guestMediaAccess(callId: string, guestId: string, name: string): Promise<MediaAccess> {
  const config = mediaServerConfig();
  if (!config) return { kind: "mesh" };
  const room = roomName(callId);
  return { kind: "livekit", url: config.url, room, token: await livekitToken({ room, speaker: true, identity: guestId, name }, config) };
}
// POST /api/calls/token: a fresh token – after a breakout room opened or
// closed, or when the connection to LiveKit has to be made again. The
// rights are checked as on every request.
export async function mediaToken(user: Identity, callId: string, clientId: string): Promise<MediaAccess> {
  const { member } = await participant(user, callId, clientId);
  const row = await one<{ room: number }>("SELECT room FROM call_members WHERE call_id=? AND user_id=?", callId, user.id);
  return await mediaAccess(user, callId, Number(row?.room) || 0, member.speaker > 0);
}

// The participant `clientId` of `callId`, with the call and their right
// now. Throws when they are not (or no longer) in it.
export async function participant(user: Identity, callId: string, clientId: string) {
  const row = await callRow(callId);
  if (!row) throw new HttpError(404, "Dieser Anruf ist beendet.");
  const member = await one<{ client_id: string; speaker: number; media: string | null; room: number; moderator: number }>(
    "SELECT client_id,speaker,media,room,moderator FROM call_members WHERE call_id=? AND user_id=?",
    callId,
    user.id,
  );
  if (!member || member.client_id !== clientId) throw new HttpError(409, "Du bist nicht (mehr) in diesem Anruf.");
  const right = await contextRight(user, contextOf(row));
  if (!right) throw new HttpError(403, "Keine Berechtigung für diesen Anruf.");
  return { row, member, right };
}

// Hooks of the media features (lib/calls/media.ts): what follows when
// someone leaves or a keepalive passes – a consent completed by a leaver,
// a lapsed request, a breakout timer run out, a recording of a call that
// ended. Registered there, so this module stays free of them.
type CallTick = (row: CallRow, now: number, ended: boolean) => Promise<void>;
const tickHooks = ((globalThis as { flowplanCallTicks?: Set<CallTick> }).flowplanCallTicks ??= new Set());
export function registerCallTick(hook: CallTick) {
  tickHooks.add(hook);
}
async function ticks(row: CallRow, now: number, ended: boolean) {
  for (const hook of tickHooks)
    try {
      await hook(row, now, ended);
    } catch (error) {
      console.error("Call tick failed", error);
    }
}

export async function leaveCall(user: Identity, callId: string, clientId: string) {
  const row = await callRow(callId);
  if (!row) return { ok: true };
  const gone = await run("DELETE FROM call_members WHERE call_id=? AND user_id=? AND client_id=?", callId, user.id, clientId);
  // That client's call token ends with it (#955).
  await revokeCallTokens(callId, user.id, clientId);
  if (!gone.changes) return { ok: true };
  // Hung up: the people this person rang stop ringing (#955).
  await endRings({ id: row.id, context: contextKey(contextOf(row)) }, { by: user.id }, "cancelled");
  const swept = await sweep(row);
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
    if (!member || member.client_id !== clientId) return false;
    let access: Awaited<ReturnType<typeof contextAccess>> | null = null;
    try {
      access = await contextAccess(user, contextOf(row));
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
    }
    if (!access) {
      await run("DELETE FROM call_members WHERE call_id=? AND user_id=?", callId, user.id);
      await revokeCallTokens(callId, user.id);
      await bestEffort("remove", (api) => api.remove(roomName(callId, Number(member.room) || 0), user.id));
      const swept = await sweep(row, now);
      await ticks(row, now, swept.ended);
      await announce(row, swept.ended);
      return false;
    }
    const right = access.right;
    // A right gained or lost since: speaking follows it (being let speak stays).
    const starter = row.started_by === user.id;
    const speaker = speakerLevel({ webinar: !!row.webinar, right, starter, admitted: member.speaker === ADMITTED });
    const moderator = isModerator({ starter, moderate: !!access.moderate, right }) ? 1 : 0;
    const changed = speaker !== member.speaker || moderator !== Number(member.moderator);
    if (changed || now - member.seen_at >= SEEN_EVERY_MS)
      await run(
        `UPDATE call_members SET seen_at=?,speaker=?,moderator=?${speaker ? "" : ",media=NULL"} WHERE call_id=? AND user_id=?`,
        now,
        speaker,
        moderator,
        callId,
        user.id,
      );
    if (speaker !== member.speaker && (speaker > 0) !== (member.speaker > 0))
      await bestEffort("permission", (api) => api.setPublish(roomName(callId, Number(member.room) || 0), user.id, speaker > 0));
    const swept = await sweep(row, now);
    await ticks(row, now, swept.ended);
    if (swept.changed || changed) await announce(row, swept.ended);
    return true;
  });
}

// Signalling and the call's extras, passed on as lib/calls/signal.ts allows.
const budgets = new Map<string, number[]>();
export async function relaySignal(user: Identity, callId: string, clientId: string, body: unknown, now = Date.now()) {
  const signal = signalSchema.parse(body);
  const { row, member, right } = await participant(user, callId, clientId);
  const why = refusal(signal, right, member.speaker > 0);
  if (why) throw new HttpError(403, why);
  if (signal.kind === "pointer") {
    // Only on a screen that is shared right now.
    const sharer = await one<{ media: string | null }>("SELECT media FROM call_members WHERE call_id=? AND user_id=?", callId, signal.screen);
    if (!sharer || !mediaOf(sharer.media).screen) throw new HttpError(409, "Dieser Bildschirm wird nicht mehr geteilt.");
  }
  const key = `${callId}:${user.id}`;
  const times = budgets.get(key) ?? [];
  budgets.set(key, times);
  if (budgets.size > 10_000) for (const k of budgets.keys()) if (k !== key) budgets.delete(k);
  if (overBudget(times, now)) throw new HttpError(429, "Zu viele Nachrichten in kurzer Zeit.");
  const message = delivered(signal, { id: user.id, name: user.name }, now);
  const room = Number(member.room) || 0;
  if (isDirect(signal)) {
    if (signal.to === user.id) throw new HttpError(400, "Ungültige Eingabe.");
    const target =
      (await one<{ room: number }>("SELECT room FROM call_members WHERE call_id=? AND user_id=?", callId, signal.to)) ||
      ((await extraParticipants(callId)).some((g) => g.id === signal.to) ? { room: 0 } : undefined);
    if (!target) throw new HttpError(409, "Diese Person ist nicht mehr im Anruf.");
    // Breakout rooms (#954): each room is a mesh of its own.
    if ((Number(target.room) || 0) !== room) throw new HttpError(409, "Diese Person ist gerade in einem anderen Raum.");
    deliver({ callId: row.id, to: signal.to, payload: message });
  } else if (row.breakout) {
    // The chat, reactions and pointers of a breakout room stay in it.
    for (const other of await all<{ user_id: string }>("SELECT user_id FROM call_members WHERE call_id=? AND room=? AND user_id<>?", callId, room, user.id))
      deliver({ callId: row.id, to: other.user_id, payload: message });
  } else deliver({ callId: row.id, except: user.id, payload: message });
  return { ok: true };
}

// Microphone, camera, screen: what the others show for this participant.
export async function setMedia(user: Identity, callId: string, clientId: string, body: unknown) {
  const media = mediaSchema.parse(body);
  const { row, member } = await participant(user, callId, clientId);
  if ((media.mic || media.cam || media.screen) && !member.speaker) throw new HttpError(403, "Du hörst in diesem Anruf zu. Hebe die Hand, um mitzumachen.");
  const count = await one<{ n: number }>("SELECT COUNT(*) n FROM call_members WHERE call_id=?", callId);
  const guests = await extraParticipants(callId);
  if ((media.cam || media.screen) && !videoAllowed(callMode(Number(count?.n) + guests.length, callFeatures().mediaServer))) throw new HttpError(409, "Ab 7 Personen ist der Anruf nur Audio.");
  if (media.screen) {
    // One shared screen at a time (per room).
    for (const other of await all<{ user_id: string; media: string | null }>("SELECT user_id,media FROM call_members WHERE call_id=? AND user_id<>? AND room=?", callId, user.id, Number(member.room) || 0))
      if (mediaOf(other.media).screen) throw new HttpError(409, "Es teilt gerade schon jemand den Bildschirm.");
    if (guests.some((g) => g.media.screen)) throw new HttpError(409, "Es teilt gerade schon jemand den Bildschirm.");
  }
  await run("UPDATE call_members SET media=? WHERE call_id=? AND user_id=?", JSON.stringify(media), callId, user.id);
  await announce(row);
  return { ok: true };
}

export async function raiseHand(user: Identity, callId: string, clientId: string, up: boolean, now = Date.now()) {
  const { row } = await participant(user, callId, clientId);
  await run("UPDATE call_members SET hand_at=? WHERE call_id=? AND user_id=?", up ? now : null, callId, user.id);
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
  if (allow && target.speaker === LISTENS) await run("UPDATE call_members SET speaker=?,hand_at=NULL WHERE call_id=? AND user_id=?", ADMITTED, callId, targetId);
  else if (!allow && target.speaker === ADMITTED) await run("UPDATE call_members SET speaker=0,media=NULL WHERE call_id=? AND user_id=?", callId, targetId);
  else return { ok: true };
  await bestEffort("permission", (api) => api.setPublish(roomName(callId, Number(target.room) || 0), targetId, allow));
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
const runtime = globalThis as { flowplanCallRingHooks?: Set<RingHook>; flowplanCallRings?: Map<string, number> };
const ringHooks = (runtime.flowplanCallRingHooks ??= new Set());
const rung = (runtime.flowplanCallRings ??= new Map());
export function registerCallRingHook(hook: RingHook) {
  ringHooks.add(hook);
  return () => void ringHooks.delete(hook);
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
    for (const hook of ringHooks)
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
  deliver({ callId: row.id, payload: { type: "declined", user: user.id, name: user.name.slice(0, 200), everyone: !(await ringsOpen(callId)) } });
  return { ok: true, declined: true };
}
