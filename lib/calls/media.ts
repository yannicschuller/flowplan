// What larger calls need (#954): moderation, breakout rooms, webinars and
// their Q&A. The rules are pure in lib/calls/media-rules.ts; this module
// applies them to a running call (lib/calls/store.ts) and tells LiveKit
// what follows (lib/calls/livekit.ts) where a media server is configured.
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
//                one room (lib/calls/store.ts relaySignal).
//   Webinar      only with the media server: a few present, the rest
//                watches (lib/calls/media-rules.ts speakerLevel). Everyone
//                asks in the Q&A list and votes; moderators mark answered
//                or delete; the call's chat stays for who may comment.
//                Registration: a meeting's guest link (#953) makes the
//                meeting a call context of its own (registerCallContext in
//                lib/calls/rights.ts) whose ContextAccess says who moderates –
//                nothing here needs to change for it.
import { z } from "zod";
import { HttpError } from "../auth";
import { all, id as newId, one, run } from "../db";
import type { Identity } from "../types";
import { deliver } from "./hub";
import { revokeCallTokens } from "./app-tokens";
import { bestEffort, roomName } from "./livekit";
import { routeFeatures, routeOfRow } from "./route";
import { BREAKOUT_MAX_ROOMS, BREAKOUT_MESSAGE_MAX, QUESTION_MAX, QUESTIONS_MAX, assignBreakouts, breakoutEndsAt, mayRemoveQuestion, type SpeakerLevel } from "./media-rules";
import { announce, breakoutOf, contextOf, participant, personIdentities, registerCallTick, removedFrom, type Breakout, type CallRow } from "./store";
import { prepareBreakoutBoard } from "./breakout-board";

export const MEDIA_TEXTS = {
  moderators: "Das kann, wer diesen Anruf moderiert.",
  noMediaServer: "Dafür braucht die Instanz einen Medienserver (LiveKit).",
  // A call peer to peer because who started it has no plan with the media server (lib/calls/route.ts).
  needsPlan: "Das gibt es im Abo mit Medienserver – für Anrufe, die jemand damit startet.",
  self: "Dich selbst kannst du so nicht entfernen.",
  notInCall: "Diese Person ist nicht mehr im Anruf.",
  noBreakouts: "Gerade sind keine Breakout-Räume offen.",
  questionGone: "Diese Frage gibt es nicht mehr.",
  tooManyQuestions: "Es sind schon sehr viele Fragen offen.",
  notWebinar: "Das gibt es nur in einem Webinar.",
} as const;

async function moderator(user: Identity, callId: string, clientId: string) {
  const p = await participant(user, callId, clientId);
  if (!p.member.moderator || p.right !== "speak") throw new HttpError(403, MEDIA_TEXTS.moderators);
  return p;
}

// ---- Moderation ----

// Everyone's microphone off: the browsers mute themselves; LiveKit also
// mutes what it still receives. Each person can unmute again.
export async function muteAll(user: Identity, callId: string, clientId: string) {
  const { row, member } = await moderator(user, callId, clientId);
  deliver({ callId, except: user.id, payload: { type: "mute", by: user.name.slice(0, 200) } });
  await bestEffort("mute", (api) => api.muteAll(roomName(callId, Number(member.room) || 0), user.id));
  // The others' media states follow with their own updates.
  await announce(row);
  return { ok: true };
}
// The microphone of a meeting room (#1475) off: nobody there may be near the
// remote. People mute themselves (or everyone is muted).
export async function muteRoom(user: Identity, callId: string, clientId: string, targetId: unknown) {
  await moderator(user, callId, clientId);
  const { muteExtra } = await import("./extras");
  if (!(await muteExtra(callId, z.uuid().parse(targetId)))) throw new HttpError(409, MEDIA_TEXTS.notInCall);
  return { ok: true };
}
export async function lowerHands(user: Identity, callId: string, clientId: string) {
  const { row } = await moderator(user, callId, clientId);
  await run("UPDATE call_members SET hand_at=NULL WHERE call_id=? AND hand_at IS NOT NULL", callId);
  await run("UPDATE call_devices SET hand_at=NULL WHERE call_id=? AND hand_at IS NOT NULL", callId);
  await announce(row);
  return { ok: true };
}
// Out of the call, and kept out while it runs – on all their devices.
export async function removeParticipant(user: Identity, callId: string, clientId: string, targetId: string) {
  const { row } = await moderator(user, callId, clientId);
  const target = z.uuid().parse(targetId);
  if (target === user.id) throw new HttpError(400, MEDIA_TEXTS.self);
  const member = await one<{ room: number }>("SELECT room FROM call_members WHERE call_id=? AND user_id=?", callId, target);
  if (!member) {
    // A meeting room (#1475): out, and kept out like a person.
    const { removeExtra } = await import("./extras");
    if (!(await removeExtra(callId, target))) throw new HttpError(409, MEDIA_TEXTS.notInCall);
    return { ok: true };
  }
  const removed = removedFrom(row);
  if (!removed.includes(target)) removed.push(target);
  await run("UPDATE calls SET removed=? WHERE id=?", JSON.stringify(removed.slice(-500)), callId);
  const identities = await personIdentities(callId, target);
  // Every device of theirs goes (call_devices follow the row), with its call token (#955).
  await run("DELETE FROM call_members WHERE call_id=? AND user_id=?", callId, target);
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
  const { row } = await moderator(user, callId, clientId);
  const route = routeOfRow(row);
  if (on && !routeFeatures(route).webinar) throw new HttpError(409, route === "plan" ? MEDIA_TEXTS.needsPlan : MEDIA_TEXTS.noMediaServer);
  if (!!row.webinar === on) return { ok: true };
  await run("UPDATE calls SET webinar=? WHERE id=?", on ? 1 : 0, callId);
  // Everyone's speaking follows at once (not only at their next keepalive).
  const { speakerLevel } = await import("./media-rules");
  const { contextAccess } = await import("./rights");
  const { contextOf } = await import("./store");
  for (const m of await all<{ user_id: string; speaker: number; room: number }>("SELECT user_id,speaker,room FROM call_members WHERE call_id=?", callId)) {
    const person = await one<{ id: string; name: string; email: string | null }>("SELECT id,name,email FROM users WHERE id=?", m.user_id);
    if (!person) continue;
    let right: "speak" | "listen" = "listen";
    try {
      right = (await contextAccess(asPerson(user, person), contextOf(row))).right;
    } catch {}
    const level: SpeakerLevel = speakerLevel({ webinar: on, right, starter: row.started_by === m.user_id, admitted: m.speaker === 2 });
    if (level === m.speaker) continue;
    await run(`UPDATE call_members SET speaker=?${level ? "" : ",media=NULL"} WHERE call_id=? AND user_id=?`, level, callId, m.user_id);
    if (!level) await run("UPDATE call_devices SET media=NULL WHERE call_id=? AND user_id=?", callId, m.user_id);
    if ((level > 0) !== (m.speaker > 0))
      for (const identity of await personIdentities(callId, m.user_id))
        await bestEffort("permission", (api) => api.setPublish(roomName(callId, Number(m.room) || 0), identity, level > 0));
  }
  await announce((await one<CallRow>("SELECT * FROM calls WHERE id=?", callId))!);
  return { ok: true };
}
// Another person's access, as if they asked (no session).
function asPerson(user: Identity, person: { id: string; name: string; email: string | null }): Identity {
  return { ...user, id: person.id, name: person.name, email: person.email ?? "", groups: [], isAdmin: false, apiScope: undefined, unlockKey: undefined, stepUp: undefined } as Identity;
}

export async function askQuestion(user: Identity, callId: string, clientId: string, text: unknown, now = Date.now()) {
  const body = z.string().trim().min(1).max(QUESTION_MAX).parse(text);
  const { row } = await participant(user, callId, clientId);
  if (!row.webinar) throw new HttpError(409, MEDIA_TEXTS.notWebinar);
  const open = await one<{ n: number }>("SELECT COUNT(*) n FROM call_questions WHERE call_id=?", callId);
  if (Number(open?.n) >= QUESTIONS_MAX) throw new HttpError(429, MEDIA_TEXTS.tooManyQuestions);
  const qid = newId();
  await run("INSERT INTO call_questions(id,call_id,user_id,text,at,answered) VALUES(?,?,?,?,?,0)", qid, callId, user.id, body, now);
  await announce(row);
  return { id: qid };
}
async function question(callId: string, questionId: unknown) {
  const qid = z.uuid().parse(questionId);
  const q = await one<{ id: string; user_id: string }>("SELECT id,user_id FROM call_questions WHERE id=? AND call_id=?", qid, callId);
  if (!q) throw new HttpError(404, MEDIA_TEXTS.questionGone);
  return q;
}
export async function voteQuestion(user: Identity, callId: string, clientId: string, questionId: unknown, vote: boolean) {
  const { row } = await participant(user, callId, clientId);
  const q = await question(callId, questionId);
  if (vote) await run("INSERT INTO call_question_votes(question_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING", q.id, user.id);
  else await run("DELETE FROM call_question_votes WHERE question_id=? AND user_id=?", q.id, user.id);
  await announce(row);
  return { ok: true };
}
export async function answerQuestion(user: Identity, callId: string, clientId: string, questionId: unknown, answered: boolean) {
  const { row } = await moderator(user, callId, clientId);
  const q = await question(callId, questionId);
  await run("UPDATE call_questions SET answered=? WHERE id=?", answered ? 1 : 0, q.id);
  await announce(row);
  return { ok: true };
}
export async function removeQuestion(user: Identity, callId: string, clientId: string, questionId: unknown) {
  const { row, member, right } = await participant(user, callId, clientId);
  const q = await question(callId, questionId);
  if (!mayRemoveQuestion({ moderator: !!member.moderator && right === "speak", author: q.user_id === user.id })) throw new HttpError(403, MEDIA_TEXTS.moderators);
  await run("DELETE FROM call_questions WHERE id=?", q.id);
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
  // A frame per room on a whiteboard (lib/calls/breakout-board.ts): the
  // call's own whiteboard, or a new one with the context's rights.
  board: z.enum(["context", "new"]).optional(),
});
// Opens breakout rooms (or reassigns while open).
export async function openBreakouts(user: Identity, callId: string, clientId: string, body: unknown, now = Date.now(), random = Math.random) {
  const b = breakoutSchema.parse(body);
  const { row } = await moderator(user, callId, clientId);
  const people = await all<{ user_id: string; room: number; moderator: number }>("SELECT user_id,room,moderator FROM call_members WHERE call_id=?", callId);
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
  const breakout: Breakout = { rooms: b.rooms, endsAt: breakoutEndsAt(now, b.minutes), message: b.message || null, at: now, ...(board ? { board } : {}) };
  await run("UPDATE calls SET breakout=? WHERE id=?", JSON.stringify(breakout), callId);
  for (const p of people) {
    const room = assignment.get(p.user_id) ?? 0;
    // Moving between rooms: the media state starts over (the browser sends
    // it again once it is connected in its new room).
    if (room !== (Number(p.room) || 0)) {
      await run("UPDATE call_members SET room=?,media=NULL WHERE call_id=? AND user_id=?", room, callId, p.user_id);
      // Their added devices go along (they follow the person's room).
      await run("UPDATE call_devices SET media=NULL WHERE call_id=? AND user_id=?", callId, p.user_id);
    }
  }
  if (breakout.message) deliver({ callId, payload: { type: "broadcast", text: breakout.message, name: user.name.slice(0, 200), at: now } });
  await announce((await one<CallRow>("SELECT * FROM calls WHERE id=?", callId))!);
  return { ok: true, rooms: b.rooms };
}
// A moderator moves one person (themselves too) into another room.
export async function moveToRoom(user: Identity, callId: string, clientId: string, targetId: unknown, room: unknown) {
  const { row } = await moderator(user, callId, clientId);
  const b = breakoutOf(row);
  if (!b) throw new HttpError(409, MEDIA_TEXTS.noBreakouts);
  const target = z.uuid().parse(targetId);
  const to = z.number().int().min(0).max(b.rooms).parse(room);
  const gone = await run("UPDATE call_members SET room=?,media=NULL WHERE call_id=? AND user_id=? AND room<>?", to, callId, target, to);
  if (!gone.changes && !(await one("SELECT 1 x FROM call_members WHERE call_id=? AND user_id=?", callId, target))) throw new HttpError(409, MEDIA_TEXTS.notInCall);
  if (gone.changes) await run("UPDATE call_devices SET media=NULL WHERE call_id=? AND user_id=?", callId, target);
  await announce(row);
  return { ok: true };
}
// A message to everyone in every room.
export async function broadcast(user: Identity, callId: string, clientId: string, text: unknown, now = Date.now()) {
  const message = z.string().trim().min(1).max(BREAKOUT_MESSAGE_MAX).parse(text);
  await moderator(user, callId, clientId);
  deliver({ callId, payload: { type: "broadcast", text: message, name: user.name.slice(0, 200), at: now } });
  return { ok: true };
}
// Everyone back into the main room.
export async function closeBreakouts(user: Identity | null, callId: string, clientId: string | null) {
  if (user && clientId) await moderator(user, callId, clientId);
  await run("UPDATE calls SET breakout=NULL WHERE id=?", callId);
  await run("UPDATE call_devices SET media=NULL WHERE call_id=? AND user_id IN (SELECT user_id FROM call_members WHERE call_id=? AND room<>0)", callId, callId);
  await run("UPDATE call_members SET room=0,media=NULL WHERE call_id=? AND room<>0", callId);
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
  const current = await one<{ breakout: string | null }>("SELECT breakout FROM calls WHERE id=?", row.id);
  if (current?.breakout !== row.breakout) return;
  await closeBreakouts(null, row.id, null);
});
