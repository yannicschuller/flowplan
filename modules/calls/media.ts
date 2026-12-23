// What larger calls need (#954): moderation, breakout rooms, webinars and
// their Q&A. The rules are pure in modules/calls/media-rules.ts; this module
// applies them to a running call (modules/calls/store.ts) and tells LiveKit
// what follows (modules/calls/livekit.ts) where a media server is configured.
//
//   Moderators   who started the call, and who the context names (a page's
//                owners and editors). They mute everyone (each person can
//                unmute again), lower all hands, remove someone (who then
//                cannot join this call again), open breakout rooms, switch a
//                call to a webinar and bring people on stage.
//   Breakouts    N rooms (at most 20), filled evenly or by hand, with an
//                optional timer and a message to all; "bring everyone back"
//                closes them (the timer too). With LiveKit each room is a
//                room of its own ("<call>.<n>"); peer to peer each room is a
//                small mesh of its own – the relay connects only people of
//                one room (modules/calls/store.ts relaySignal).
//   Webinar      only with the media server: a few present, the rest
//                watches (modules/calls/media-rules.ts speakerLevel). Everyone
//                asks in the Q&A list and votes; moderators mark answered
//                or delete; the call's chat stays for who may comment.
//                Registration: a meeting's guest link (#953) makes the
//                meeting a call context of its own (registerCallContext in
//                modules/calls/rights.ts) whose ContextAccess says who moderates –
//                nothing here needs to change for it.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { id as newId, one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { callsTable } from "@/modules/platform/db-schema/calls";
import { usersTable } from "@/modules/platform/db-schema/users";
import { callDevicesTable } from "./db-schema/call-devices";
import { callQuestionVotesTable } from "./db-schema/call-question-votes";
import { callQuestionsTable } from "./db-schema/call-questions";
import type { JsonValue } from "@/modules/shared/json-value";
import type { Identity } from "@/modules/shared/types";
import { deliver } from "./hub";
import { revokeCallTokens } from "./app-tokens";
import { bestEffort, roomName } from "./livekit";
import { routeFeatures, routeOfRow } from "./route";
import { BREAKOUT_MAX_ROOMS, BREAKOUT_MESSAGE_MAX, QUESTION_MAX, QUESTIONS_MAX, assignBreakouts, breakoutEndsAt, mayRemoveQuestion, type SpeakerLevel } from "./media-rules";
import { canModerate, requireModerator, announce, breakoutOf, contextOf, participant, personIdentities, registerCallTick, removedFrom, type Breakout, type CallRow } from "./store";
import { prepareBreakoutBoard } from "./breakout-board";

export const MEDIA_TEXTS = {
  moderators: "Das kann, wer diesen Anruf moderiert.",
  noMediaServer: "Dafür braucht die Instanz einen Medienserver (LiveKit).",
  // A call peer to peer because who started it has no plan with the media server (modules/calls/route.ts).
  needsPlan: "Das gibt es im Abo mit Medienserver – für Anrufe, die jemand damit startet.",
  self: "Dich selbst kannst du so nicht entfernen.",
  notInCall: "Diese Person ist nicht mehr im Anruf.",
  noBreakouts: "Gerade sind keine Breakout-Räume offen.",
  questionGone: "Diese Frage gibt es nicht mehr.",
  tooManyQuestions: "Es sind schon sehr viele Fragen offen.",
  notWebinar: "Das gibt es nur in einem Webinar.",
} as const;

// A person's row in call_members.
const memberOf = (callId: string, userId: string) => and(eq(callMembersTable.call_id, callId), eq(callMembersTable.user_id, userId));

// ---- Moderation ----

// Everyone's microphone off: the browsers mute themselves; LiveKit also
// mutes what it still receives. Each person can unmute again.
export async function muteAll(user: Identity, callId: string, clientId: string) {
  const { row, member } = await requireModerator(user, callId, clientId, MEDIA_TEXTS.moderators);
  deliver({ callId, except: user.id, payload: { type: "mute", by: user.name.slice(0, 200) } });
  await bestEffort("mute", (api) => api.muteAll(roomName(callId, Number(member.room) || 0), user.id));
  // The others' media states follow with their own updates.
  await announce(row);
  return { ok: true };
}
// The microphone of a meeting room (#1475) off: nobody there may be near the
// remote. People mute themselves (or everyone is muted).
export async function muteRoom(user: Identity, callId: string, clientId: string, targetId: JsonValue | undefined) {
  await requireModerator(user, callId, clientId, MEDIA_TEXTS.moderators);
  const { muteExtra } = await import("./extras");
  if (!(await muteExtra(callId, z.uuid().parse(targetId)))) throw new HttpError(409, MEDIA_TEXTS.notInCall);
  return { ok: true };
}
export async function lowerHands(user: Identity, callId: string, clientId: string) {
  const { row } = await requireModerator(user, callId, clientId, MEDIA_TEXTS.moderators);
  await orm.update(callMembersTable).set({ hand_at: null }).where(and(eq(callMembersTable.call_id, callId), isNotNull(callMembersTable.hand_at)));
  await orm.update(callDevicesTable).set({ hand_at: null }).where(and(eq(callDevicesTable.call_id, callId), isNotNull(callDevicesTable.hand_at)));
  await announce(row);
  return { ok: true };
}
// Out of the call, and kept out while it runs – on all their devices.
export async function removeParticipant(user: Identity, callId: string, clientId: string, targetId: string) {
  const { row } = await requireModerator(user, callId, clientId, MEDIA_TEXTS.moderators);
  const target = z.uuid().parse(targetId);
  if (target === user.id) throw new HttpError(400, MEDIA_TEXTS.self);
  const [member] = await orm.select({ room: callMembersTable.room }).from(callMembersTable).where(memberOf(callId, target)).limit(1);
  if (!member) {
    // A meeting room (#1475): out, and kept out like a person.
    const { removeExtra } = await import("./extras");
    if (!(await removeExtra(callId, target))) throw new HttpError(409, MEDIA_TEXTS.notInCall);
    return { ok: true };
  }
  const removed = removedFrom(row);
  if (!removed.includes(target)) removed.push(target);
  await orm.update(callsTable).set({ removed: JSON.stringify(removed.slice(-500)) }).where(eq(callsTable.id, callId));
  const identities = await personIdentities(callId, target);
  // Every device of theirs goes (call_devices follow the row), with its call token (#955).
  await orm.delete(callMembersTable).where(memberOf(callId, target));
  await revokeCallTokens(callId, target);
  deliver({ callId, to: target, payload: { type: "removed" } });
  for (const identity of identities) await bestEffort("remove", (api) => api.remove(roomName(callId, Number(member.room) || 0), identity));
  await announce(row);
  return { ok: true };
}

// ---- Webinar ----

// A running call becomes a webinar (or a meeting again). Who started it
// presents; people let speak stay on stage; everyone else listens.
export async function setWebinar(user: Identity, callId: string, clientId: string, on: boolean) {
  const { row } = await requireModerator(user, callId, clientId, MEDIA_TEXTS.moderators);
  const route = routeOfRow(row);
  if (on && !routeFeatures(route).webinar) throw new HttpError(409, route === "plan" ? MEDIA_TEXTS.needsPlan : MEDIA_TEXTS.noMediaServer);
  if (!!row.webinar === on) return { ok: true };
  await orm.update(callsTable).set({ webinar: on ? 1 : 0 }).where(eq(callsTable.id, callId));
  // Everyone's speaking follows at once (not only at their next keepalive).
  const { speakerLevel } = await import("./media-rules");
  const { contextAccess } = await import("./rights");
  const { contextOf } = await import("./store");
  for (const m of await orm
    .select({ user_id: callMembersTable.user_id, speaker: callMembersTable.speaker, room: callMembersTable.room })
    .from(callMembersTable)
    .where(eq(callMembersTable.call_id, callId))) {
    const [person] = await orm.select({ id: usersTable.id, name: usersTable.name, email: usersTable.email }).from(usersTable).where(eq(usersTable.id, m.user_id)).limit(1);
    if (!person) continue;
    let right: "speak" | "listen" = "listen";
    try {
      right = (await contextAccess(asPerson(user, person), contextOf(row))).right;
    } catch {}
    const level: SpeakerLevel = speakerLevel({ webinar: on, right, starter: row.started_by === m.user_id, admitted: m.speaker === 2 });
    if (level === m.speaker) continue;
    await orm
      .update(callMembersTable)
      .set({ speaker: level, ...(!level && { media: null }) })
      .where(memberOf(callId, m.user_id));
    if (!level) await orm.update(callDevicesTable).set({ media: null }).where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.user_id, m.user_id)));
    if ((level > 0) !== (m.speaker > 0))
      for (const identity of await personIdentities(callId, m.user_id))
        await bestEffort("permission", (api) => api.setPublish(roomName(callId, Number(m.room) || 0), identity, level > 0));
  }
  // Raw: the whole row (SELECT *) goes to announce() and the call view.
  await announce((await one<CallRow>("SELECT * FROM calls WHERE id=?", callId))!);
  return { ok: true };
}
// Another person's access, as if they asked (no session).
function asPerson(user: Identity, person: { id: string; name: string; email: string | null }): Identity {
  return { ...user, id: person.id, name: person.name, email: person.email ?? "", groups: [], isAdmin: false, apiScope: undefined, unlockKey: undefined, stepUp: undefined };
}

const questionText = z.string().trim().min(1).max(QUESTION_MAX);
const questionIdInput = z.uuid();
const roomTarget = z.uuid();
const roomNumber = z.number().int().min(0);
const broadcastText = z.string().trim().min(1).max(BREAKOUT_MESSAGE_MAX);

export async function askQuestion(user: Identity, callId: string, clientId: string, text: Parameters<typeof questionText.parse>[0], now = Date.now()) {
  const body = questionText.parse(text);
  const { row } = await participant(user, callId, clientId);
  if (!row.webinar) throw new HttpError(409, MEDIA_TEXTS.notWebinar);
  const [open] = await orm.select({ n: sql<number>`count(*)` }).from(callQuestionsTable).where(eq(callQuestionsTable.call_id, callId));
  if (Number(open?.n) >= QUESTIONS_MAX) throw new HttpError(429, MEDIA_TEXTS.tooManyQuestions);
  const qid = newId();
  await orm.insert(callQuestionsTable).values({ id: qid, call_id: callId, user_id: user.id, text: body, at: now, answered: 0 });
  await announce(row);
  return { id: qid };
}
async function question(callId: string, questionId: Parameters<typeof questionIdInput.parse>[0]) {
  const qid = questionIdInput.parse(questionId);
  const [q] = await orm
    .select({ id: callQuestionsTable.id, user_id: callQuestionsTable.user_id })
    .from(callQuestionsTable)
    .where(and(eq(callQuestionsTable.id, qid), eq(callQuestionsTable.call_id, callId)))
    .limit(1);
  if (!q) throw new HttpError(404, MEDIA_TEXTS.questionGone);
  return q;
}
export async function voteQuestion(user: Identity, callId: string, clientId: string, questionId: Parameters<typeof question>[1], vote: boolean) {
  const { row } = await participant(user, callId, clientId);
  const q = await question(callId, questionId);
  if (vote) await orm.insert(callQuestionVotesTable).values({ question_id: q.id, user_id: user.id }).onConflictDoNothing();
  else await orm.delete(callQuestionVotesTable).where(and(eq(callQuestionVotesTable.question_id, q.id), eq(callQuestionVotesTable.user_id, user.id)));
  await announce(row);
  return { ok: true };
}
export async function answerQuestion(user: Identity, callId: string, clientId: string, questionId: Parameters<typeof question>[1], answered: boolean) {
  const { row } = await requireModerator(user, callId, clientId, MEDIA_TEXTS.moderators);
  const q = await question(callId, questionId);
  await orm.update(callQuestionsTable).set({ answered: answered ? 1 : 0 }).where(eq(callQuestionsTable.id, q.id));
  await announce(row);
  return { ok: true };
}
export async function removeQuestion(user: Identity, callId: string, clientId: string, questionId: Parameters<typeof question>[1]) {
  const { row, member, right } = await participant(user, callId, clientId);
  const q = await question(callId, questionId);
  if (!mayRemoveQuestion({ moderator: canModerate(member.moderator, right), author: q.user_id === user.id })) throw new HttpError(403, MEDIA_TEXTS.moderators);
  await orm.delete(callQuestionsTable).where(eq(callQuestionsTable.id, q.id));
  await announce(row);
  return { ok: true };
}

// ---- Breakout rooms ----

export const breakoutSchema = z.object({
  rooms: z.number().int().min(1).max(BREAKOUT_MAX_ROOMS),
  mode: z.enum(["auto", "manual"]).default("auto"),
  // manual: account id → room (0 … rooms)
  assign: z.record(z.uuid(), z.number().int().min(0).max(BREAKOUT_MAX_ROOMS)).optional(),
  minutes: z.number().int().min(0).max(240).nullable().optional(),
  message: z.string().trim().max(BREAKOUT_MESSAGE_MAX).optional(),
  // A frame per room on a whiteboard (modules/calls/breakout-board.ts): the
  // call's own whiteboard, or a new one with the context's rights.
  board: z.enum(["context", "new"]).optional(),
});
// Opens breakout rooms (or reassigns while open).
export async function openBreakouts(user: Identity, callId: string, clientId: string, body: Parameters<typeof breakoutSchema.parse>[0], now = Date.now(), random = Math.random) {
  const b = breakoutSchema.parse(body);
  const { row } = await requireModerator(user, callId, clientId, MEDIA_TEXTS.moderators);
  const people = await orm
    .select({ user_id: callMembersTable.user_id, room: callMembersTable.room, moderator: callMembersTable.moderator })
    .from(callMembersTable)
    .where(eq(callMembersTable.call_id, callId));
  const assignment = assignBreakouts({
    people: people.map((p) => p.user_id),
    rooms: b.rooms,
    mode: b.mode,
    manual: b.assign,
    keep: people.filter((p) => p.moderator).map((p) => p.user_id),
    random,
  });
  // The rooms' board first: when the moderator may not edit it, nothing opens.
  // Rooms open on a board already keep it (their frames stay, new rooms get one).
  const current = breakoutOf(row)?.board ?? null;
  const choice = b.board ?? (current ? (current.pageId === row.context_id ? "context" : "new") : null);
  const board = choice ? await prepareBreakoutBoard(user, contextOf(row), choice, b.rooms, current) : null;
  const breakout: Breakout = { rooms: b.rooms, endsAt: breakoutEndsAt(now, b.minutes), message: b.message || null, at: now, ...(!!board && { board }) };
  await orm.update(callsTable).set({ breakout: JSON.stringify(breakout) }).where(eq(callsTable.id, callId));
  for (const p of people) {
    const room = assignment.get(p.user_id) ?? 0;
    // Moving between rooms: the media state starts over (the browser sends
    // it again once it is connected in its new room).
    if (room !== (Number(p.room) || 0)) {
      await orm.update(callMembersTable).set({ room, media: null }).where(memberOf(callId, p.user_id));
      // Their added devices go along (they follow the person's room).
      await orm.update(callDevicesTable).set({ media: null }).where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.user_id, p.user_id)));
    }
  }
  if (breakout.message) deliver({ callId, payload: { type: "broadcast", text: breakout.message, name: user.name.slice(0, 200), at: now } });
  // Raw: the whole row (SELECT *) goes to announce() and the call view.
  await announce((await one<CallRow>("SELECT * FROM calls WHERE id=?", callId))!);
  return { ok: true, rooms: b.rooms };
}
// A moderator moves one person (themselves too) into another room.
export async function moveToRoom(user: Identity, callId: string, clientId: string, targetId: Parameters<typeof roomTarget.parse>[0], room: Parameters<typeof roomNumber.parse>[0]) {
  const { row } = await requireModerator(user, callId, clientId, MEDIA_TEXTS.moderators);
  const b = breakoutOf(row);
  if (!b) throw new HttpError(409, MEDIA_TEXTS.noBreakouts);
  const target = roomTarget.parse(targetId);
  const to = roomNumber.max(b.rooms).parse(room);
  const gone = await changes(orm.update(callMembersTable).set({ room: to, media: null }).where(and(memberOf(callId, target), ne(callMembersTable.room, to))));
  if (!gone && !(await orm.select({ x: sql`1` }).from(callMembersTable).where(memberOf(callId, target)).limit(1))[0]) throw new HttpError(409, MEDIA_TEXTS.notInCall);
  if (gone) await orm.update(callDevicesTable).set({ media: null }).where(and(eq(callDevicesTable.call_id, callId), eq(callDevicesTable.user_id, target)));
  await announce(row);
  return { ok: true };
}
// A message to everyone in every room.
export async function broadcast(user: Identity, callId: string, clientId: string, text: Parameters<typeof broadcastText.parse>[0], now = Date.now()) {
  const message = broadcastText.parse(text);
  await requireModerator(user, callId, clientId, MEDIA_TEXTS.moderators);
  deliver({ callId, payload: { type: "broadcast", text: message, name: user.name.slice(0, 200), at: now } });
  return { ok: true };
}
// Everyone back into the main room.
export async function closeBreakouts(user: Identity | null, callId: string, clientId: string | null) {
  if (user && clientId) await requireModerator(user, callId, clientId, MEDIA_TEXTS.moderators);
  await orm.update(callsTable).set({ breakout: null }).where(eq(callsTable.id, callId));
  await orm
    .update(callDevicesTable)
    .set({ media: null })
    .where(
      and(
        eq(callDevicesTable.call_id, callId),
        inArray(callDevicesTable.user_id, orm.select({ user_id: callMembersTable.user_id }).from(callMembersTable).where(and(eq(callMembersTable.call_id, callId), ne(callMembersTable.room, 0)))),
      ),
    );
  await orm.update(callMembersTable).set({ room: 0, media: null }).where(and(eq(callMembersTable.call_id, callId), ne(callMembersTable.room, 0)));
  // Raw: the whole row (SELECT *) goes to announce() and the call view.
  const row = await one<CallRow>("SELECT * FROM calls WHERE id=?", callId);
  if (row) await announce(row);
  return { ok: true };
}

// The timer: when the rooms' time is up, everyone comes back by itself
// (checked with the keepalives, every 15 seconds).
registerCallTick("media", async (row, now, ended) => {
  if (ended) return;
  const b = breakoutOf(row);
  if (!b?.endsAt || b.endsAt > now) return;
  const [current] = await orm.select({ breakout: callsTable.breakout }).from(callsTable).where(eq(callsTable.id, row.id)).limit(1);
  if (current?.breakout !== row.breakout) return;
  await closeBreakouts(null, row.id, null);
});
