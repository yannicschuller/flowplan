// Roles in a call (calls package): co-moderation and asking someone to
// switch on their microphone or camera.
//
//   Co-moderators  a moderator of the call (who started it, or whom the
//                  context names – lib/calls/media-rules.ts isModerator)
//                  makes someone in it a co-moderator for this call only:
//                  they moderate like the others (mute everyone, polls,
//                  remove, breakout rooms …) until the moderator takes it
//                  back or the call ends (calls.co_moderators, gone with
//                  the row). Only accounts who speak in the call – never a
//                  guest, never a listener of a webinar.
//   Asking         "Bitte Mikrofon einschalten" / "Bitte Kamera
//                  einschalten": a moderator asks one person; their call
//                  screen shows the request, and only they switch it on
//                  (never forced, nothing is switched remotely). A person
//                  is asked at most once every ASK_GAP_MS.
//   "Alle stummschalten" stays as it was (lib/calls/media.ts muteAll).
import { z } from "zod";
import { HttpError } from "../auth";
import { one, run } from "../db";
import type { Identity } from "../types";
import { allow } from "../action-limits";
import { deliver } from "./hub";
import { callLoad, callMode, videoAllowed } from "./limits";
import { announce, callRow, coModeratorsOf, participant, view, type CallRow } from "./store";

export const ROLE_TEXTS = {
  moderators: "Das kann, wer diesen Anruf moderiert.",
  self: "Das geht nicht für dich selbst.",
  notInCall: "Diese Person ist nicht mehr im Anruf.",
  guest: "Gäste können nicht mitmoderieren.",
  listener: "Diese Person hört nur zu – lass sie zuerst sprechen.",
  audioOnly: "In diesem Anruf ist gerade nur Ton möglich.",
  tooOften: "Du hast diese Person gerade erst gefragt.",
} as const;
export const ASK_GAP_MS = 10_000;

async function moderator(user: Identity, callId: string, clientId: string) {
  const p = await participant(user, callId, clientId);
  if (!p.member.moderator || p.right !== "speak") throw new HttpError(403, ROLE_TEXTS.moderators);
  return p;
}

// Makes `target` a co-moderator of this call, or takes it back.
export async function setCoModerator(user: Identity, callId: string, clientId: string, targetId: unknown, on: boolean) {
  const { row } = await moderator(user, callId, clientId);
  const target = z.uuid().parse(targetId);
  if (target === user.id) throw new HttpError(400, ROLE_TEXTS.self);
  const member = await one<{ speaker: number }>("SELECT speaker FROM call_members WHERE call_id=? AND user_id=?", callId, target);
  if (!member) {
    const guest = (await view(row)).people.some((p) => p.id === target && p.guest);
    throw new HttpError(guest ? 400 : 409, guest ? ROLE_TEXTS.guest : ROLE_TEXTS.notInCall);
  }
  if (on && !member.speaker) throw new HttpError(409, ROLE_TEXTS.listener);
  const list = coModeratorsOf(row).filter((id) => id !== target);
  if (on) list.push(target);
  await run("UPDATE calls SET co_moderators=? WHERE id=?", list.length ? JSON.stringify(list.slice(-100)) : null, callId);
  // At once (the keepalive would follow within 15 s); taken back, who
  // moderates by the context gets it again with their next keepalive.
  await run("UPDATE call_members SET moderator=? WHERE call_id=? AND user_id=?", on || row.started_by === target ? 1 : 0, callId, target);
  await announce((await callRow(callId)) as CallRow);
  return { ok: true };
}

// "Bitte Mikrofon / Kamera einschalten": the request goes to that person
// only (all their devices hear it; the main one answers).
export async function askToSwitchOn(user: Identity, callId: string, clientId: string, targetId: unknown, what: unknown, now = Date.now()) {
  const { row } = await moderator(user, callId, clientId);
  const target = z.uuid().parse(targetId);
  const kind = z.enum(["mic", "cam"]).parse(what);
  if (target === user.id) throw new HttpError(400, ROLE_TEXTS.self);
  const call = await view(row);
  const person = call.people.find((p) => p.id === target);
  if (!person) throw new HttpError(409, ROLE_TEXTS.notInCall);
  if (!person.speaker) throw new HttpError(409, ROLE_TEXTS.listener);
  if (kind === "cam" && !videoAllowed(callMode(callLoad(call.people), call.media === "livekit"))) throw new HttpError(409, ROLE_TEXTS.audioOnly);
  if (!allow(`call-ask:${callId}:${target}:${kind}`, 1, ASK_GAP_MS, now)) throw new HttpError(429, ROLE_TEXTS.tooOften);
  deliver({ callId, to: target, payload: { type: "ask", what: kind, by: user.name.slice(0, 200), at: now } });
  return { ok: true };
}
