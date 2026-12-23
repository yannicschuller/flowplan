// Guests in a meeting's call (#953): the call screen of the guest page
// talks to /api/meet/guest/call/* (modules/calls/ui/call-session.ts with a
// CallEndpoint) instead of /api/calls/*. A guest the moderators let in
// joins the meeting's call once it runs (a member started it) and is a
// participant of its own kind (modules/calls/extras.ts): they speak and show
// camera and screen, react, never write in the call's chat or mark on a
// screen, never moderate or ring anyone. A recording (#954) asked for or
// running: they answer the request on the guest page like members, and
// join only agreeing (modules/calls/recording.ts). Every request checks the link,
// the guest's key and that they were let in; the stream's keepalive does it
// again every 15 s – sent out or link withdrawn, they are out at once.
// The guests of a running call's own link (#974) take part the same way;
// their link ends with that call.
import type { answerGuestConsent } from "./recording";
import type { castVote } from "./polls";
import type { guestCaption } from "./captions";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { callRecordingsTable } from "@/modules/platform/db-schema/call-recordings";
import { schedGuestsTable } from "@/modules/platform/db-schema/sched-guests";
import { callGuestConsentsTable } from "./db-schema/call-guest-consents";
import { deliver } from "./hub";
import "./guest-extras";
import { callHasRoom, callMode, SCREENS_FULL, screensFull, videoAllowed } from "@/modules/shared/limits";
import { delivered, isDirect, overBudget, signalSchema } from "./signal";
import { iceConfig } from "@/modules/instance/turn";
import { announceCall, callOf, callRow, peerTarget, callViewOf, mediaSchema, RECORDING_CONSENT, SEEN_EVERY_MS } from "./store";
import { joinNeedsConsent, type RecordingStatus } from "./media-rules";
import { all } from "@/modules/platform/db";
import { hostCall, requireGuest } from "./guests";

export const GUEST_CALL_TEXTS = {
  notStarted: "Das Meeting hat noch nicht begonnen. Bitte warte, bis jemand den Anruf startet.",
  waiting: "Du wartest noch darauf, hereingelassen zu werden.",
  only: "Gäste können im Anruf sprechen, die Kamera und den Bildschirm teilen.",
};
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

type Auth = { t: unknown; guest: unknown; key: unknown };
async function inCall(auth: Auth, callId: string, clientId: string) {
  const { host, guest } = await requireGuest(auth.t, auth.guest, auth.key);
  if (guest.state !== "incall" || guest.call_id !== callId || guest.client_id !== clientId) fail(409, "Du bist nicht (mehr) in diesem Anruf.");
  const call = await callOf(callId);
  // The meeting's call, or the very call of the link (#974) – no other.
  const belongs = host.kind === "meeting" ? call?.context.kind === "meeting" && call.context.id === host.id : call?.id === host.link?.call_id;
  if (!call || !belongs) fail(404, "Dieser Anruf ist beendet.");
  return { host, guest, call: call! };
}

// Joins the meeting's running call from the tab `clientId`. `consent`:
// agrees to the recording that is asked for or running (428 without).
export async function guestJoin(auth: Auth, clientId: string, now = Date.now(), options: { consent?: boolean } = {}) {
  const { host, guest } = await requireGuest(auth.t, auth.guest, auth.key);
  if (guest.state === "waiting") fail(403, GUEST_CALL_TEXTS.waiting);
  const running = await hostCall(host);
  if (!running) fail(409, GUEST_CALL_TEXTS.notStarted);
  const call = (await callOf(running!.id))!;
  const { extraDevices, extraParticipants } = await import("./extras");
  const guests = (await extraParticipants(call.id)).filter((g) => g.id !== guest.id);
  if (!callHasRoom(call.members + call.added + extraDevices(guests), (await import("./route")).routeMaxPeople((await callRow(call.id)) ?? {}))) fail(409, "Der Anruf ist voll.");
  // A recording asked for or running (#954): only a guest who agrees joins.
  const [recording] = await orm
    .select({ id: callRecordingsTable.id, status: sql<RecordingStatus>`${callRecordingsTable.status}` })
    .from(callRecordingsTable)
    .where(and(eq(callRecordingsTable.call_id, call.id), inArray(callRecordingsTable.status, ["consent", "recording"])))
    .orderBy(desc(callRecordingsTable.requested_at))
    .limit(1);
  if (recording && joinNeedsConsent(recording.status)) {
    const [agreed] = await orm
      .select({ x: sql`1` })
      .from(callGuestConsentsTable)
      .where(and(eq(callGuestConsentsTable.recording_id, recording.id), eq(callGuestConsentsTable.guest_id, guest.id), eq(callGuestConsentsTable.agreed, 1)))
      .limit(1);
    if (!agreed && !options.consent) fail(428, RECORDING_CONSENT);
    if (!agreed)
      await orm
        .insert(callGuestConsentsTable)
        .values({ recording_id: recording.id, guest_id: guest.id, agreed: 1, at: now })
        .onConflictDoUpdate({ target: [callGuestConsentsTable.recording_id, callGuestConsentsTable.guest_id], set: { agreed: 1, at: sql`excluded.at` } });
  }
  const replaced = guest.state === "incall" && guest.call_id === call.id && guest.client_id && guest.client_id !== clientId ? guest.client_id : null;
  await orm.update(schedGuestsTable).set({ state: "incall", call_id: call.id, client_id: clientId, media: null, seen_at: now }).where(eq(schedGuestsTable.id, guest.id));
  if (replaced) deliver({ callId: call.id, to: guest.id, client: replaced, payload: { type: "replaced" } });
  await announceCall(call.id);
  // With the media server (#954): a LiveKit token for the main room.
  const { guestMediaAccess } = await import("./store");
  return { right: "speak" as const, call: (await callViewOf(call.id))!, me: { speaker: true }, ice: iceConfig(), media: await guestMediaAccess(call.id, guest.id, guest.name) };
}

// The stream's keepalive: false – the guest is out (its stream ends).
export async function guestKeepalive(auth: Auth, callId: string, clientId: string, now = Date.now()) {
  try {
    const { guest } = await inCall(auth, callId, clientId);
    if (now - Number(guest.seen_at) >= SEEN_EVERY_MS) await orm.update(schedGuestsTable).set({ seen_at: now }).where(eq(schedGuestsTable.id, guest.id));
    return true;
  } catch (e) {
    if (e instanceof HttpError) return false;
    throw e;
  }
}

export async function guestLeaveCall(auth: Auth, callId: string, clientId: string) {
  const { guest } = await requireGuest(auth.t, auth.guest, auth.key);
  if (guest.call_id !== callId || guest.client_id !== clientId) return { ok: true };
  await orm.update(schedGuestsTable).set({ state: "admitted", call_id: null, client_id: null, media: null }).where(eq(schedGuestsTable.id, guest.id));
  await announceCall(callId);
  // A recording request everyone left agreed to starts now.
  const { settleCallConsent } = await import("./recording");
  await settleCallConsent(callId);
  return { ok: true };
}

// A recording request (#954): the guest's answer – declining stays
// anonymous, as for members.
export async function guestConsent(auth: Auth, callId: string, clientId: string, recordingId: Parameters<typeof answerGuestConsent>[2], agree: boolean) {
  const { guest } = await inCall(auth, callId, clientId);
  const { answerGuestConsent } = await import("./recording");
  return await answerGuestConsent(guest.id, callId, recordingId, agree);
}
// Anyone in the call stops a running recording – a guest too.
export async function guestStopRecording(auth: Auth, callId: string, clientId: string) {
  await inCall(auth, callId, clientId);
  const recording = await import("./recording");
  return await recording.guestStopRecording(callId);
}

const budgets = new Map<string, number[]>();
export async function guestSignal(auth: Auth, callId: string, clientId: string, body: Parameters<typeof signalSchema.parse>[0], now = Date.now()) {
  const signal = signalSchema.parse(body);
  const { guest } = await inCall(auth, callId, clientId);
  if (signal.kind === "chat" || signal.kind === "pointer") fail(403, GUEST_CALL_TEXTS.only);
  const key = `${callId}:${guest.id}`;
  const times = budgets.get(key) ?? [];
  budgets.set(key, times);
  if (budgets.size > 10_000) for (const k of budgets.keys()) if (k !== key) budgets.delete(k);
  if (overBudget(times, now)) fail(429, "Zu viele Nachrichten in kurzer Zeit.");
  const message = delivered(signal, { id: guest.id, name: guest.name }, now);
  if (isDirect(signal)) {
    if (signal.to === guest.id) fail(400, "Ungültige Eingabe.");
    // A member's main device, a device they added (only that tab), or another guest.
    const target = await peerTarget(callId, signal.to);
    const other = target
      ? null
      : (await orm.select({ x: sql`1` }).from(schedGuestsTable).where(and(eq(schedGuestsTable.call_id, callId), eq(schedGuestsTable.id, signal.to), eq(schedGuestsTable.state, "incall"))).limit(1))[0];
    if (!target && !other) fail(409, "Diese Person ist nicht mehr im Anruf.");
    deliver({ callId, to: target?.user ?? signal.to, ...(!!target?.client && { client: target.client }), payload: message });
  } else deliver({ callId, except: guest.id, payload: message });
  return { ok: true };
}

export async function guestMedia(auth: Auth, callId: string, clientId: string, body: Parameters<typeof mediaSchema.parse>[0]) {
  const media = mediaSchema.parse(body);
  const { guest, call } = await inCall(auth, callId, clientId);
  const { extraParticipants, extraScreens } = await import("./extras");
  const guests = await extraParticipants(callId);
  // Over the media server the call stays "full" at any size (modules/calls/route.ts).
  const { routeOfRow, usesMediaServer } = await import("./route");
  const overServer = usesMediaServer(routeOfRow((await callRow(callId)) ?? {}));
  if ((media.cam || media.screen) && !videoAllowed(callMode(call.members + guests.length, overServer))) fail(409, "Ab 7 Personen ist der Anruf nur Audio.");
  if (media.screen) {
    // Raw: Drizzle's UNION ALL puts each SELECT in parentheses, which SQLite refuses.
    const sharing = await all<{ media: string | null }>("SELECT media FROM call_members WHERE call_id=? UNION ALL SELECT media FROM call_devices WHERE call_id=?", callId, callId);
    // A few shared screens at a time (modules/shared/limits.ts CALL_MAX_SCREENS).
    if (screensFull(sharing.filter((s) => call.mediaOf(s.media).screen).length + extraScreens(guests.filter((g) => g.id !== guest.id)))) fail(409, SCREENS_FULL);
  }
  await orm.update(schedGuestsTable).set({ media: JSON.stringify(media) }).where(eq(schedGuestsTable.id, guest.id));
  await announceCall(callId);
  return { ok: true };
}

export const guestCallBody = z.object({ call: z.uuid(), client: z.uuid() });

// ---- In-call features (calls package, modules/calls/call-features.ts) ----

// A guest votes in a poll like everyone in the call (anonymous polls keep
// no name, modules/calls/polls.ts).
export async function guestVote(auth: Auth, callId: string, clientId: string, pollId: Parameters<typeof castVote>[2], choices: Parameters<typeof castVote>[3]) {
  const { guest } = await inCall(auth, callId, clientId);
  const { castVote } = await import("./polls");
  return await castVote((await callRow(callId))!, { id: guest.id, name: guest.name }, pollId, choices);
}
// Live captions on or off (anyone in the call), and a chunk of the guest's
// microphone (modules/calls/captions.ts).
export async function guestCaptions(auth: Auth, callId: string, clientId: string, on: boolean) {
  const { guest } = await inCall(auth, callId, clientId);
  const { switchCaptions } = await import("./captions");
  return await switchCaptions((await callRow(callId))!, { id: null, name: guest.name }, on);
}
export async function guestCaptionChunk(auth: Auth, callId: string, clientId: string, body: Parameters<typeof guestCaption>[2]) {
  const { guest } = await inCall(auth, callId, clientId);
  const { guestCaption } = await import("./captions");
  return await guestCaption((await callRow(callId))!, { id: guest.id, name: guest.name }, body);
}
// The page shared in the call (modules/calls/page-share.ts): the unlock of its
// call-scoped link, as Set-Cookie headers – only while the guest is in it.
export async function guestShareOpen(auth: Auth, callId: string, clientId: string) {
  await inCall(auth, callId, clientId);
  const { guestShareUnlock } = await import("./page-share");
  return await guestShareUnlock(callId);
}
