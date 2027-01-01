// Guests in a meeting's call (#953): the call screen of the guest page
// talks to /api/meet/guest/call/* (components/calls/call-session.ts with a
// CallEndpoint) instead of /api/calls/*. A guest the moderators let in
// joins the meeting's call once it runs (a member started it) and is a
// participant of its own kind (lib/calls/extras.ts): they speak and show
// camera and screen, react, never write in the call's chat or mark on a
// screen, never moderate or ring anyone. A recording (#954) asked for or
// running: they answer the request on the guest page like members, and
// join only agreeing (lib/calls/recording.ts). Every request checks the link,
// the guest's key and that they were let in; the stream's keepalive does it
// again every 15 s – sent out or link withdrawn, they are out at once.
// The guests of a running call's own link (#974) take part the same way;
// their link ends with that call.
import { z } from "zod";
import { HttpError } from "../auth";
import { one, run } from "../db";
import { deliver } from "../calls/hub";
import { registerCallExtras } from "../calls/extras";
import { callHasRoom, callMode, SCREENS_FULL, screensFull, videoAllowed } from "../calls/limits";
import { delivered, isDirect, overBudget, signalSchema } from "../calls/signal";
import { iceConfig } from "../calls/turn";
import { announceCall, callOf, callRow, peerTarget, callViewOf, mediaSchema, RECORDING_CONSENT, SEEN_EVERY_MS, staleBefore } from "../calls/store";
import { joinNeedsConsent, type RecordingStatus } from "../calls/media-rules";
import { all } from "../db";
import { hostCall, requireGuest, type GuestRow } from "./guests";

export const GUEST_CALL_TEXTS = {
  notStarted: "Das Meeting hat noch nicht begonnen. Bitte warte, bis jemand den Anruf startet.",
  waiting: "Du wartest noch darauf, hereingelassen zu werden.",
  only: "Gäste können im Anruf sprechen, die Kamera und den Bildschirm teilen.",
};
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

registerCallExtras("guests", {
  list: async (callId) =>
    (await all<GuestRow>("SELECT * FROM sched_guests WHERE call_id=? AND state='incall' AND seen_at>=? ORDER BY created_at", callId, staleBefore())).map((g) => {
      let media = { mic: false, cam: false, screen: false };
      try {
        const parsed = mediaSchema.safeParse(JSON.parse(g.media || "null"));
        if (parsed.success) media = parsed.data;
      } catch {}
      return { id: g.id, name: g.name, media, joinedAt: Number(g.created_at) };
    }),
});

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
// agrees to the recording that is asked for or running (428 without). `call`:
// only this running call (a tab that comes back by itself).
export async function guestJoin(auth: Auth, clientId: string, now = Date.now(), options: { consent?: boolean; call?: string } = {}) {
  const { host, guest } = await requireGuest(auth.t, auth.guest, auth.key);
  if (guest.state === "waiting") fail(403, GUEST_CALL_TEXTS.waiting);
  const running = await hostCall(host);
  if (options.call && running?.id !== options.call) fail(404, "Dieser Anruf ist beendet.");
  // Not away from another tab the guest went on in meanwhile.
  if (options.call && guest.state === "incall" && guest.client_id !== clientId) fail(409, "Du bist nicht (mehr) in diesem Anruf.");
  if (!running) fail(409, GUEST_CALL_TEXTS.notStarted);
  const call = (await callOf(running!.id))!;
  const { extraDevices, extraParticipants } = await import("../calls/extras");
  const guests = (await extraParticipants(call.id)).filter((g) => g.id !== guest.id);
  if (!callHasRoom(call.members + call.added + extraDevices(guests), (await import("../calls/route")).routeMaxPeople((await callRow(call.id)) ?? {}))) fail(409, "Der Anruf ist voll.");
  // A recording asked for or running (#954): only a guest who agrees joins.
  const recording = await one<{ id: string; status: RecordingStatus }>(
    "SELECT id,status FROM call_recordings WHERE call_id=? AND status IN ('consent','recording') ORDER BY requested_at DESC LIMIT 1",
    call.id,
  );
  if (recording && joinNeedsConsent(recording.status)) {
    const agreed = await one("SELECT 1 x FROM call_guest_consents WHERE recording_id=? AND guest_id=? AND agreed=1", recording.id, guest.id);
    if (!agreed && !options.consent) fail(428, RECORDING_CONSENT);
    if (!agreed)
      await run(
        "INSERT INTO call_guest_consents(recording_id,guest_id,agreed,at) VALUES(?,?,1,?) ON CONFLICT(recording_id,guest_id) DO UPDATE SET agreed=1,at=excluded.at",
        recording.id,
        guest.id,
        now,
      );
  }
  const replaced = guest.state === "incall" && guest.call_id === call.id && guest.client_id && guest.client_id !== clientId ? guest.client_id : null;
  await run("UPDATE sched_guests SET state='incall',call_id=?,client_id=?,media=NULL,seen_at=? WHERE id=?", call.id, clientId, now, guest.id);
  if (replaced) deliver({ callId: call.id, to: guest.id, client: replaced, payload: { type: "replaced" } });
  await announceCall(call.id);
  // With the media server (#954): a LiveKit token for the main room.
  const { guestMediaAccess } = await import("../calls/store");
  return { right: "speak" as const, call: (await callViewOf(call.id))!, me: { speaker: true }, ice: iceConfig(), media: await guestMediaAccess(call.id, guest.id, guest.name) };
}

// A fresh token for the media server: its connection has to be made again.
export async function guestToken(auth: Auth, callId: string, clientId: string) {
  const { guest } = await inCall(auth, callId, clientId);
  const { guestMediaAccess } = await import("../calls/store");
  return await guestMediaAccess(callId, guest.id, guest.name);
}

// The stream's keepalive: false – the guest is out (its stream ends).
export async function guestKeepalive(auth: Auth, callId: string, clientId: string, now = Date.now()) {
  try {
    const { guest } = await inCall(auth, callId, clientId);
    if (now - Number(guest.seen_at) >= SEEN_EVERY_MS) await run("UPDATE sched_guests SET seen_at=? WHERE id=?", now, guest.id);
    return true;
  } catch (e) {
    if (e instanceof HttpError) return false;
    throw e;
  }
}

export async function guestLeaveCall(auth: Auth, callId: string, clientId: string) {
  const { guest } = await requireGuest(auth.t, auth.guest, auth.key);
  if (guest.call_id !== callId || guest.client_id !== clientId) return { ok: true };
  await run("UPDATE sched_guests SET state='admitted',call_id=NULL,client_id=NULL,media=NULL WHERE id=?", guest.id);
  await announceCall(callId);
  // A recording request everyone left agreed to starts now.
  const { settleCallConsent } = await import("../calls/recording");
  await settleCallConsent(callId);
  return { ok: true };
}

// A recording request (#954): the guest's answer – declining stays
// anonymous, as for members.
export async function guestConsent(auth: Auth, callId: string, clientId: string, recordingId: unknown, agree: boolean) {
  const { guest } = await inCall(auth, callId, clientId);
  const { answerGuestConsent } = await import("../calls/recording");
  return await answerGuestConsent(guest.id, callId, recordingId, agree);
}
// Anyone in the call stops a running recording – a guest too.
export async function guestStopRecording(auth: Auth, callId: string, clientId: string) {
  await inCall(auth, callId, clientId);
  const recording = await import("../calls/recording");
  return await recording.guestStopRecording(callId);
}

const budgets = new Map<string, number[]>();
export async function guestSignal(auth: Auth, callId: string, clientId: string, body: unknown, now = Date.now()) {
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
    const other = target ? null : await one("SELECT 1 FROM sched_guests WHERE call_id=? AND id=? AND state='incall'", callId, signal.to);
    if (!target && !other) fail(409, "Diese Person ist nicht mehr im Anruf.");
    deliver({ callId, to: target?.user ?? signal.to, ...(target?.client ? { client: target.client } : {}), payload: message });
  } else deliver({ callId, except: guest.id, payload: message });
  return { ok: true };
}

export async function guestMedia(auth: Auth, callId: string, clientId: string, body: unknown) {
  const media = mediaSchema.parse(body);
  const { guest, call } = await inCall(auth, callId, clientId);
  const { extraParticipants, extraScreens } = await import("../calls/extras");
  const guests = await extraParticipants(callId);
  // Over the media server the call stays "full" at any size (lib/calls/route.ts).
  const { routeOfRow, usesMediaServer } = await import("../calls/route");
  const overServer = usesMediaServer(routeOfRow((await callRow(callId)) ?? {}));
  if ((media.cam || media.screen) && !videoAllowed(callMode(call.members + guests.length, overServer))) fail(409, "Ab 7 Personen ist der Anruf nur Audio.");
  if (media.screen) {
    const sharing = await all<{ media: string | null }>("SELECT media FROM call_members WHERE call_id=? UNION ALL SELECT media FROM call_devices WHERE call_id=?", callId, callId);
    // A few shared screens at a time (lib/calls/limits.ts CALL_MAX_SCREENS).
    if (screensFull(sharing.filter((s) => call.mediaOf(s.media).screen).length + extraScreens(guests.filter((g) => g.id !== guest.id)))) fail(409, SCREENS_FULL);
  }
  await run("UPDATE sched_guests SET media=? WHERE id=?", JSON.stringify(media), guest.id);
  await announceCall(callId);
  return { ok: true };
}

export const guestCallBody = z.object({ call: z.uuid(), client: z.uuid() });

// ---- In-call features (calls package, lib/calls/call-features.ts) ----

// A guest votes in a poll like everyone in the call (anonymous polls keep
// no name, lib/calls/polls.ts).
export async function guestVote(auth: Auth, callId: string, clientId: string, pollId: unknown, choices: unknown) {
  const { guest } = await inCall(auth, callId, clientId);
  const { castVote } = await import("../calls/polls");
  return await castVote((await callRow(callId))!, { id: guest.id, name: guest.name }, pollId, choices);
}
// Live captions on or off (anyone in the call), and a chunk of the guest's
// microphone (lib/calls/captions.ts).
export async function guestCaptions(auth: Auth, callId: string, clientId: string, on: boolean) {
  const { guest } = await inCall(auth, callId, clientId);
  const { switchCaptions } = await import("../calls/captions");
  return await switchCaptions((await callRow(callId))!, { id: null, name: guest.name }, on);
}
export async function guestCaptionChunk(auth: Auth, callId: string, clientId: string, body: unknown) {
  const { guest } = await inCall(auth, callId, clientId);
  const { guestCaption } = await import("../calls/captions");
  return await guestCaption((await callRow(callId))!, { id: guest.id, name: guest.name }, body);
}
// The page shared in the call (lib/calls/page-share.ts): the unlock of its
// call-scoped link, as Set-Cookie headers – only while the guest is in it.
export async function guestShareOpen(auth: Auth, callId: string, clientId: string) {
  await inCall(auth, callId, clientId);
  const { guestShareUnlock } = await import("../calls/page-share");
  return await guestShareUnlock(callId);
}
