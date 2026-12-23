// A meeting room in a call (#1475, docs/specs/displays.md §8), through the
// display that stands in it: a participant of its own kind
// (modules/calls/extras.ts), known by the room's id and shown by its name.
//
// - It joins only the call of the booking that is running in the room, only
//   over the media server and never one of an end-to-end encrypted space.
//   Whether the person who paired the display may see the meeting plays no
//   part: the organizer put the meeting into this room, and nothing the
//   room does is anybody's.
// - Or somebody in the call sent it here (#1518, send-store.ts): then the
//   call may be any, the room is booked for it while it lasts, and it comes
//   in by itself. Nobody may listen into a room from afar: its token lets it
//   send nothing until somebody in the room presses for the microphone or
//   the camera (call/speak). A display of the sender's own takes the same
//   way in, known by the display's id, and never sends.
// - It speaks, shows its camera and hears everybody (a webinar: it only
//   listens). It never moderates, rings, writes, records or shares by itself.
// - It is out when a moderator removes it, the display stops saying `alive`
//   (STALE_MS), is removed, moved to another room or switched off, the
//   booking is over, given back or cancelled, or the call ends. A meeting
//   that runs over keeps its room for ten minutes, unless the next booking
//   has begun.
// - A recording needs the room's consent like everybody's: 428 when it
//   joins, and while it is in the call the display asks and answers with the
//   same join ({ consent: true | false }).
import { z } from "zod";
import { all, one, run } from "@/modules/platform/db";
import { extraDevices, extraParticipants, registerCallExtras } from "@/modules/calls/extras";
import { watchCall } from "@/modules/calls/hub";
import { captionsOf, encryptedContext } from "@/modules/calls/captions";
import { bestEffort, livekitToken, roomName, TOKEN_TTL_SECONDS } from "@/modules/calls/livekit";
import { callHasRoom } from "@/modules/shared/limits";
import { mediaServerConfig, mediaServerConfigured } from "@/modules/instance/media-config";
import { joinNeedsConsent, type RecordingStatus } from "@/modules/calls/media-rules";
import { answerRoomConsent, settleCallConsent } from "@/modules/calls/recording";
import { routeMaxPeople, routeOfRow, usesMediaServer } from "@/modules/calls/route";
import { announce, callOf, callRow, RECORDING_CONSENT, registerCallTick, removedFrom, runningCall, STALE_MS, type CallMedia, type CallRow } from "@/modules/calls/store";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import type { Locale } from "@/modules/i18n/i18n";
import { shownDetails } from "@/modules/rooms/privacy";
import { HOLDS, type BookingRow, type SlotRow } from "@/modules/rooms/store";
import { roomAction } from "@/modules/rooms";
import { moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { signalDisplay } from "./events";
import { allSends, finishSend, JOIN_MS, keepRoom, senderAccess, senderName, sendHolds, sendOn, sendsOf, type SendRow } from "./send-store";
import { DisplayError, displayRow, displaysOn, type DisplayRow } from "./store";

// How long a meeting that runs over keeps its room.
const OVERRUN_MS = 10 * 60_000;

export type CallRoomRow = { call_id: string; room_id: string; display_id: string; slot_id: string; name: string; speaker: number; media: string | null; joined_at: number; seen_at: number };
type ShareDevice = { id: string; started_at: number };

const notAllowed = () => new DisplayError(403, "not_allowed", ct("Der Raum kann diesem Anruf nicht beitreten.", "The room can't join this call."));
const notStarted = () => new DisplayError(409, "not_started", ct("Der Anruf hat noch nicht begonnen.", "The call hasn't started yet."));
const over = () => new DisplayError(410, "ended", ct("Der Raum ist nicht (mehr) in diesem Anruf.", "The room is not in this call (any more)."));

function mediaOf(row: CallRoomRow): CallMedia {
  try {
    const m: { mic?: unknown; cam?: unknown } | null = JSON.parse(row.media || "null");
    return { mic: m?.mic === true, cam: m?.cam === true, screen: false };
  } catch {
    return { mic: false, cam: false, screen: false };
  }
}
// Who the display is in a call: its room, or itself (#1518).
const seatOf = (display: Pick<DisplayRow, "id" | "room_id">) => display.room_id ?? display.id;
const isRoom = (row: Pick<CallRoomRow, "room_id" | "display_id">) => row.room_id !== row.display_id;
// The meeting sent to this display, when this is its call.
const sentTo = async (row: Pick<CallRoomRow, "call_id" | "display_id">) => {
  const send = await sendOn(row.display_id);
  return send?.call_id === row.call_id ? send : null;
};
const rowIn = async (callId: string, roomId: string) => await one<CallRoomRow>("SELECT * FROM call_rooms WHERE call_id=? AND room_id=?", callId, roomId);
// The call a room is in now.
export const roomCall = async (roomId: string, now: number) => await one<CallRoomRow>("SELECT * FROM call_rooms WHERE room_id=? AND seen_at>=? ORDER BY joined_at DESC LIMIT 1", roomId, now - STALE_MS);
// The laptop shared to the display that is in the call.
const sharesIn = async (row: CallRoomRow) =>
  await all<ShareDevice>("SELECT id,started_at FROM display_shares WHERE display_id=? AND call_id=? AND started_at IS NOT NULL AND seen_at>=? ORDER BY started_at", row.display_id, row.call_id, Date.now() - STALE_MS);

registerCallExtras("rooms", {
  async changed(call, ended) {
    // The call is gone, and with it every room it was sent to.
    if (ended) for (const send of await sendsOf(call.id)) await finishSend(send);
    await meetingCallChanged(call, ended);
  },
  round: sendsRound,
  async list(callId) {
    const out = [];
    for (const row of await all<CallRoomRow>("SELECT * FROM call_rooms WHERE call_id=? AND seen_at>=? ORDER BY joined_at,room_id", callId, Date.now() - STALE_MS)) {
      const devices = (await sharesIn(row)).map((s) => ({ peer: s.id, media: { mic: false, cam: false, screen: true }, hand: null, joinedAt: Number(s.started_at) }));
      const send = await sentTo(row);
      out.push({ id: row.room_id, name: row.name, media: mediaOf(row), joinedAt: Number(row.joined_at), kind: isRoom(row) ? ("room" as const) : ("display" as const), speaker: !!Number(row.speaker), devices, ...(send && { sent: { id: send.id, by: send.sent_by } }) });
    }
    return out;
  },
  async remove(callId, id) {
    const [call, row] = [await callRow(callId), await rowIn(callId, id)];
    if (!call || !row) return false;
    // One that was sent here comes back only when it is sent again.
    if (!(await sentTo(row))) await run("UPDATE calls SET removed=? WHERE id=?", JSON.stringify([...removedFrom(call).filter((x) => x !== id), id].slice(-500)), callId);
    await takeOut(row);
    return true;
  },
  async mute(callId, id) {
    const row = await rowIn(callId, id);
    if (!row) return false;
    await bestEffort("mute", async (api) => await api.mute?.(roomName(callId), id));
    await run("UPDATE call_rooms SET media=? WHERE call_id=? AND room_id=?", JSON.stringify({ mic: false, cam: mediaOf(row).cam }), callId, id);
    const call = await callRow(callId);
    if (call) await announce(call);
    return true;
  },
});

/* ---------- Whether a room may be there ---------- */

type Held = { slot: SlotRow; booking: BookingRow };
async function held(slotId: string, roomId: string): Promise<Held | null> {
  const slot = await one<SlotRow>("SELECT * FROM room_slots WHERE id=? AND room_id=?", slotId, roomId);
  const booking = slot && (await one<BookingRow>("SELECT * FROM room_bookings WHERE id=?", slot.booking_id));
  return slot && booking ? { slot, booking } : null;
}
const runningSlot = async (roomId: string, now: number) =>
  await one<SlotRow>(`SELECT * FROM room_slots WHERE room_id=? AND start_ms<=? AND end_ms>? AND ${HOLDS} ORDER BY start_ms LIMIT 1`, roomId, now, now, now);

async function stillAllowed(row: CallRoomRow, call: CallRow, now: number): Promise<boolean> {
  if (Number(row.seen_at) < now - STALE_MS || !(await displaysOn())) return false;
  const display = await displayRow(row.display_id);
  if (!display?.token_hash || seatOf(display) !== row.room_id) return false;
  if (!usesMediaServer(routeOfRow(call)) || (await moduleOffIn("calls", call.workspace_id)) || (await encryptedContext(call))) return false;
  const send = await sentTo(row);
  if (send) return await sendHolds(send, call, display, now);
  const h = await held(row.slot_id, row.room_id);
  if (!h || h.slot.state !== "booked" || call.context_kind !== "meeting" || h.booking.meeting_id !== call.context_id) return false;
  if (now < Number(h.slot.end_ms)) return true;
  if (now >= Number(h.slot.end_ms) + OVERRUN_MS) return false;
  const next = await runningSlot(row.room_id, now);
  // The next occurrence or meeting has the room now.
  return !next || next.id === row.slot_id;
}

const displaysOf = async (roomId: string) => await all<{ id: string }>("SELECT id FROM displays WHERE room_id=? AND token_hash IS NOT NULL", roomId);
export async function tellRoom(roomId: string) {
  for (const { id } of await displaysOf(roomId)) signalDisplay(id, "state");
}
// Out: LiveKit drops it, everybody's list follows, the display hears it.
async function takeOut(row: CallRoomRow) {
  const gone = await run("DELETE FROM call_rooms WHERE call_id=? AND room_id=? AND display_id=?", row.call_id, row.room_id, row.display_id);
  if (!gone.changes) return;
  await bestEffort("remove", (api) => api.remove(roomName(row.call_id), row.room_id));
  // The laptop's screen leaves the call with it; its page moves on by itself
  // (modules/displays/share.ts aliveShare).
  for (const s of await all<{ id: string }>("SELECT id FROM display_shares WHERE display_id=? AND call_id=?", row.display_id, row.call_id)) {
    await run("UPDATE display_shares SET call_id=NULL WHERE id=?", s.id);
    await bestEffort("remove", (api) => api.remove(roomName(row.call_id), `${row.room_id}:${s.id}`));
  }
  // Sent here: over, and the room is free again.
  const send = await sentTo(row);
  if (send) await finishSend(send);
  // Its stream notices that it is out (callFollower).
  signalDisplay(row.display_id, "state");
  await tellRoom(row.room_id);
  const call = await callRow(row.call_id);
  if (!call) return;
  await announce(call);
  // A recording request everyone left agreed to starts now.
  await settleCallConsent(row.call_id);
}
// The display goes (removed, signed out, taken over, another room): its room
// leaves the call it is in through it.
export async function leaveAllCalls(displayId: string) {
  for (const row of await all<CallRoomRow>("SELECT * FROM call_rooms WHERE display_id=?", displayId)) await takeOut(row);
  const send = await sendOn(displayId);
  if (send) await finishSend(send);
}
// A meeting sent to a display ends: the display is out, the room free.
export async function endSend(send: SendRow) {
  for (const row of await all<CallRoomRow>("SELECT * FROM call_rooms WHERE call_id=? AND display_id=?", send.call_id, send.display_id)) await takeOut(row);
  await finishSend(send);
}
export async function endSentCall(displayId: string) {
  const send = await sendOn(displayId);
  if (send) await endSend(send);
}
export const sentInCall = async (send: SendRow, now: number) => !!(await one("SELECT 1 FROM call_rooms WHERE call_id=? AND display_id=? AND seen_at>=?", send.call_id, send.display_id, now - STALE_MS));
async function lookAfter(send: SendRow, call: CallRow | undefined, now: number) {
  const here = await sentInCall(send, now);
  if (!call || (!here && now - send.created_at > JOIN_MS) || !(await sendHolds(send, call, await displayRow(send.display_id), now))) return await endSend(send);
  await keepRoom(send, now);
}
// Also when nobody's keepalive comes any more (everybody's tab closed): the
// rooms' round, every 20 seconds (modules/notifications/page-reminders.ts).
export async function sendsRound(now: number) {
  for (const send of await allSends()) await lookAfter(send, await callRow(send.call_id), now);
}
// With the members' keepalives, every 15 seconds: who is no longer there or
// allowed is out; a webinar switched on or off changes who may speak.
registerCallTick("rooms", async (call, now, ended) => {
  if (ended) return;
  for (const row of await all<CallRoomRow>("SELECT * FROM call_rooms WHERE call_id=?", call.id)) {
    if (!(await stillAllowed(row, call, now))) {
      await takeOut(row);
      continue;
    }
    await followSpeaking(row, call);
  }
  // Those still on their way here; and the rooms are kept.
  for (const send of await sendsOf(call.id)) await ((await sentInCall(send, now)) ? keepRoom(send, now) : lookAfter(send, call, now));
});
// In a webinar nobody, and in a call sent here not before somebody in the
// room asked for it.
const maySpeak = (call: CallRow, send: SendRow | null) => (call.webinar || (send && (!send.room_id || !send.voice)) ? 0 : 1);
async function followSpeaking(row: CallRoomRow, call: CallRow) {
  const speaker = maySpeak(call, await sentTo(row));
  if (speaker === Number(row.speaker)) return;
  await run(`UPDATE call_rooms SET speaker=?${speaker ? "" : ",media=NULL"} WHERE call_id=? AND room_id=?`, speaker, row.call_id, row.room_id);
  await bestEffort("permission", (api) => api.setPublish(roomName(row.call_id), row.room_id, !!speaker, "room"));
  await announce(call);
}

/* ---------- The display's requests ---------- */

export type RoomMedia = { url: string; token: string; expiresAt: number };
async function mediaFor(row: CallRoomRow, now: number): Promise<RoomMedia> {
  const config = mediaServerConfig();
  if (!config) throw new DisplayError(409, "no_media_server", ct("Dafür braucht die Instanz einen Medienserver (LiveKit).", "The instance needs a media server (LiveKit) for this."));
  const token = await livekitToken(
    { room: roomName(row.call_id), speaker: !!Number(row.speaker), role: "room", identity: row.room_id, name: row.name, metadata: JSON.stringify({ person: row.room_id, device: row.room_id, room: true }) },
    config,
  );
  return { url: config.url, token, expiresAt: now + TOKEN_TTL_SECONDS * 1000 };
}
type Recording = { status: "asking" | "recording" | "stopping"; kind: "av" | "audio"; by: string | null };
async function recordingOf(callId: string): Promise<(Recording & { id: string; stored: RecordingStatus }) | null> {
  const r = await one<{ id: string; status: "consent" | "recording" | "stopping"; kind: "av" | "audio"; name: string | null }>(
    "SELECT r.id,r.status,r.kind,u.name FROM call_recordings r LEFT JOIN users u ON u.id=r.requested_by WHERE r.call_id=? AND r.status IN ('consent','recording','stopping') ORDER BY r.requested_at DESC LIMIT 1",
    callId,
  );
  return r ? { id: r.id, stored: r.status, status: r.status === "consent" ? "asking" : r.status, kind: r.kind, by: r.name?.slice(0, 200) ?? null } : null;
}
const shownRecording = (r: Recording | null) => (r ? { status: r.status, kind: r.kind, by: r.by } : null);
// The meeting's title where the room may show it, else only that there is
// one. A display of one's own shows what its owner sees.
async function titleOf(row: Pick<CallRoomRow, "slot_id" | "room_id" | "display_id" | "call_id">, lang: Locale) {
  if (isRoom(row)) return await callTitle(row.slot_id, row.room_id, lang);
  const [send, call] = [await sentTo(row), await callRow(row.call_id)];
  return (send && call && (await senderAccess(send.sent_by, call))?.title.slice(0, 200)) || ct("Meeting", "Meeting");
}
async function callTitle(slotId: string, roomId: string, lang: Locale) {
  const h = await held(slotId, roomId);
  return (h && (await shownDetails(h.booking, lang))?.title) || ct("Meeting", "Meeting");
}

// The call this display's room is in, and the meeting somebody sent to this
// display: from the moment it was sent until it is over. The display comes in
// by itself (call/join with this callId).
export type SentCall = { id: string; callId: string; title: string; by: string; listens: boolean };
export async function displayCalls(display: DisplayRow, now: number, lang: Locale): Promise<{ call: { callId: string; title: string; since: number } | null; sent: SentCall | null }> {
  const row = await roomCall(seatOf(display), now);
  const send = await sendOn(display.id);
  const call = send && (await callRow(send.call_id));
  const sent = send && call && (await sendHolds(send, call, display, now)) ? send : null;
  return {
    call: row ? { callId: row.call_id, title: await titleOf(row, lang), since: Number(row.joined_at) } : null,
    sent: sent && { id: sent.id, callId: sent.call_id, title: await titleOf({ slot_id: sent.slot_id ?? "", room_id: seatOf(display), display_id: display.id, call_id: sent.call_id }, lang), by: await senderName(sent), listens: !sent.room_id },
  };
}

const joinBody = z
  .object({ booking: z.string().min(1).max(100).optional(), callId: z.uuid().optional(), consent: z.boolean().optional() })
  .refine((b) => !!b.booking || !!b.callId);
export async function joinRoomCall(display: DisplayRow, input: Parameters<typeof joinBody.parse>[0], lang: Locale, now = Date.now()) {
  const b = joinBody.parse(input);
  const send = b.booking ? null : await sendOn(display.id);
  if (send && send.call_id === b.callId) return await joinSent(display, send, b.consent, lang, now);
  const roomId = display.room_id;
  if (!roomId) throw notAllowed();
  const h = b.booking ? await held(b.booking, roomId) : await runningSlot(roomId, now).then((s) => (s ? held(s.id, roomId) : null));
  if (!h || h.slot.state !== "booked" || !h.booking.meeting_id) throw notAllowed();
  if (Number(h.slot.start_ms) > now) throw notStarted();
  const holds = now < Number(h.slot.end_ms) && (h.slot.checkin_until === null || h.slot.checkin_at !== null || Number(h.slot.checkin_until) > now);
  const running = await runningCall({ kind: "meeting", id: h.booking.meeting_id });
  const existing = running ? await rowIn(running.id, roomId) : undefined;
  // Over, or given back: only a room already in its call stays a little.
  if (!holds && !existing) throw notAllowed();
  if (!running) throw notStarted();
  const call = (await callRow(running.id))!;
  if (b.callId && b.callId !== call.id) throw notAllowed();
  if ((await moduleOffIn("calls", call.workspace_id)) || (await encryptedContext(call)) || removedFrom(call).includes(roomId)) throw notAllowed();
  await checkMedia(call);
  if (!existing) await checkSize(call);
  await checkConsent(call, roomId, !!existing, b.consent, now);
  // Somebody is there: that counts as the check-in.
  if (h.slot.checkin_until !== null && h.slot.checkin_at === null) await roomAction(roomId, "checkin", { booking: h.slot.id }, { displayId: display.id, displayName: display.name }, now).catch((error) => {
      // Refused (somebody else just checked in): the call is joined all the same.
      if (!(error instanceof HttpError)) console.error("A room's booking could not be checked in", error);
    });
  const room = await one<{ name: string }>("SELECT name FROM rooms WHERE id=?", roomId);
  return await enter(display, call, { slotId: h.slot.id, name: room?.name || display.name, speaker: call.webinar ? 0 : 1, fresh: false }, existing, lang, now);
}

async function checkMedia(call: CallRow) {
  if (!mediaServerConfigured() || !usesMediaServer(routeOfRow(call))) throw new DisplayError(409, "no_media_server", ct("Dieser Anruf läuft ohne Medienserver; Räume können ihm nicht beitreten.", "This call runs without a media server; rooms can't join it."));
}
async function checkSize(call: CallRow) {
  const size = (await callOf(call.id))!;
  if (!callHasRoom(size.members + size.added + extraDevices(await extraParticipants(call.id)), routeMaxPeople(call))) throw new DisplayError(409, "full", ct("Der Anruf ist voll.", "The call is full."));
}
// Whether a call can go to a display now (also send.ts).
export async function checkCall(call: CallRow) {
  if ((await moduleOffIn("calls", call.workspace_id)) || (await encryptedContext(call))) throw notAllowed();
  await checkMedia(call);
  await checkSize(call);
}
async function checkConsent(call: CallRow, roomId: string, inside: boolean, consent: boolean | undefined, now: number) {
  const recording = await recordingOf(call.id);
  if (!recording || !joinNeedsConsent(recording.stored)) return;
  const answered = await one<{ agreed: number }>("SELECT agreed FROM call_room_consents WHERE recording_id=? AND room_id=?", recording.id, roomId);
  const pending = recording.stored === "consent" && inside;
  if (pending && consent !== undefined) await answerRoomConsent(roomId, call.id, recording.id, consent, now);
  else if (!Number(answered?.agreed) && !consent && !pending) throw new DisplayError(428, "consent", RECORDING_CONSENT);
  else if (consent) await run("INSERT INTO call_room_consents(recording_id,room_id,agreed,at) VALUES(?,?,1,?) ON CONFLICT(recording_id,room_id) DO UPDATE SET agreed=1,at=excluded.at", recording.id, roomId, now);
}

// Sent here (#1518). Whatever stands against it now ends it, and the room is
// free again; only the question about a recording waits (JOIN_MS).
async function joinSent(display: DisplayRow, send: SendRow, consent: boolean | undefined, lang: Locale, now: number) {
  const seat = seatOf(display);
  const call = await callRow(send.call_id);
  const existing = call && (await rowIn(call.id, seat));
  // An answer about a recording, given in the call, starts nothing over.
  const answer = !!existing && consent !== undefined;
  try {
    if (!call || !(await sendHolds(send, call, display, now))) throw over();
    if (!existing) await checkCall(call);
    if (send.room_id) await checkConsent(call, seat, !!existing, consent, now);
  } catch (error) {
    if (error instanceof DisplayError && error.status !== 428) await endSend(send);
    throw error;
  }
  // In anew (also after the page was loaded again): the microphone and the
  // camera wait for somebody in the room again.
  if (!answer) await run("UPDATE display_sends SET voice=0 WHERE id=?", send.id);
  const room = send.room_id ? await one<{ name: string }>("SELECT name FROM rooms WHERE id=?", send.room_id) : undefined;
  const name = room?.name || (send.room_id ? display.name : `${await senderName(send)} · ${display.name}`);
  return await enter(display, call, { slotId: send.slot_id ?? "", name, speaker: maySpeak(call, answer ? send : { ...send, voice: 0 }), fresh: !answer }, existing, lang, now);
}
// Whether a laptop's screen goes into the call (share.ts): whoever shares
// typed the code of this display, so also before anybody has spoken.
export async function takesScreen(row: CallRoomRow) {
  if (Number(row.speaker)) return true;
  const call = await callRow(row.call_id);
  return !!call && !call.webinar && !!(await sentTo(row))?.room_id;
}
// Somebody in the room wants to speak or be seen: from now on it may.
export async function roomCallSpeak(display: DisplayRow, input: Parameters<typeof inCall.parse>[0], now = Date.now()) {
  const { row, call } = await present(display, input, now);
  const send = await sentTo(row);
  if (call.webinar || !isRoom(row)) throw notAllowed();
  if (send) await run("UPDATE display_sends SET voice=1 WHERE id=?", send.id);
  await followSpeaking(row, call);
  const after = (await rowIn(row.call_id, row.room_id)) ?? row;
  // The token is for a display that does not hear of its new right.
  return { publish: publishOf(after), media: await mediaFor(after, now) };
}
const publishOf = (row: CallRoomRow) => ({ microphone: !!Number(row.speaker), camera: !!Number(row.speaker), screen: false });

type Entry = { slotId: string; name: string; speaker: number; fresh: boolean };
async function enter(display: DisplayRow, call: CallRow, { slotId, name, speaker, fresh }: Entry, existing: CallRoomRow | undefined, lang: Locale, now: number) {
  const roomId = seatOf(display);
  // Another display of the room takes over from the one before, whose stream
  // notices it (callFollower).
  await run(
    `INSERT INTO call_rooms(call_id,room_id,display_id,slot_id,name,speaker,media,joined_at,seen_at) VALUES(?,?,?,?,?,?,NULL,?,?)
     ON CONFLICT(call_id,room_id) DO UPDATE SET display_id=excluded.display_id,slot_id=excluded.slot_id,name=excluded.name,speaker=excluded.speaker,seen_at=excluded.seen_at${existing?.display_id === display.id && !fresh ? "" : ",media=NULL"}`,
    call.id,
    roomId,
    display.id,
    slotId,
    name.slice(0, 200),
    speaker,
    now,
    now,
  );
  const row = (await rowIn(call.id, roomId))!;
  await announce(call);
  await tellRoom(roomId);
  const send = await sentTo(row);
  return {
    callId: call.id,
    title: await titleOf(row, lang),
    media: await mediaFor(row, now),
    me: roomId,
    publish: publishOf(row),
    // Sent here: who by, and whether the room may ask to speak (call/speak).
    ...(send && { sent: { by: await senderName(send), speak: isRoom(row) && !call.webinar } }),
    captions: !!captionsOf(call),
    recording: shownRecording(await recordingOf(call.id)),
  };
}

// This display's room in this call, still allowed; 410 else.
const inCall = z.object({ callId: z.uuid() });
async function present(display: DisplayRow, input: Parameters<typeof inCall.parse>[0], now: number) {
  const { callId } = inCall.parse(input);
  const [row, call] = [await rowIn(callId, seatOf(display)), await callRow(callId)];
  if (!row || !call || row.display_id !== display.id) throw over();
  if (!(await stillAllowed({ ...row, seen_at: now }, call, now))) {
    await takeOut(row);
    throw over();
  }
  return { row, call };
}
export async function roomCallToken(display: DisplayRow, input: Parameters<typeof inCall.parse>[0], now = Date.now()) {
  const { row } = await present(display, input, now);
  return { media: await mediaFor(row, now) };
}
const mediaInput = z.object({ mic: z.boolean(), cam: z.boolean() });
export async function roomCallMedia(display: DisplayRow, input: Parameters<typeof mediaInput.parse>[0], now = Date.now()) {
  const { mic, cam } = mediaInput.parse(input);
  const { row, call } = await present(display, input, now);
  if ((mic || cam) && !Number(row.speaker)) throw notAllowed();
  await run("UPDATE call_rooms SET media=?,seen_at=? WHERE call_id=? AND room_id=?", JSON.stringify({ mic, cam }), now, row.call_id, row.room_id);
  await announce(call);
  return { ok: true };
}
export async function roomCallAlive(display: DisplayRow, input: Parameters<typeof inCall.parse>[0], now = Date.now()) {
  const { row, call } = await present(display, input, now);
  await run("UPDATE call_rooms SET seen_at=? WHERE call_id=? AND room_id=?", now, row.call_id, row.room_id);
  await followSpeaking(row, call);
  const send = await sentTo(row);
  if (send) await keepRoom(send, now);
  return { ok: true };
}
export async function roomCallLeave(display: DisplayRow, input: Parameters<typeof inCall.parse>[0]) {
  const { callId } = inCall.parse(input);
  const row = await rowIn(callId, seatOf(display));
  if (row && row.display_id === display.id) await takeOut(row);
  // Declined before it was in.
  const send = await sendOn(display.id);
  if (send?.call_id === callId) await endSend(send);
  return { ok: true };
}

/* ---------- What the displays hear ---------- */

// A display's stream follows the call its room is in through it: captions,
// recordings and the end. `send` gets the contract's `call` events. Asked
// again with every `state` signal.
type SeenRecording = { status: "asking" | Exclude<RecordingStatus, "consent">; kind: "av" | "audio"; by: string | null };
export type CallEvent = { callId: string } & ({ type: "ended" } | { type: "captions"; name: string; text: string } | { type: "recording"; recording: SeenRecording | null });
// What of a call's own events (modules/calls/hub.ts) a display is told.
type HubEvent = { type: string; name?: string; text?: string; call?: { recording: { status: RecordingStatus; kind: "av" | "audio"; by: string | null } | null } };
export function callFollower(displayId: string, send: (data: CallEvent) => void) {
  let current: { callId: string; stop: () => void } | null = null;
  let closed = false;
  const stop = () => {
    current?.stop();
    current = null;
  };
  return {
    async follow() {
      const row = await one<CallRoomRow>("SELECT * FROM call_rooms WHERE display_id=? AND seen_at>=? ORDER BY joined_at DESC LIMIT 1", displayId, Date.now() - STALE_MS);
      if (closed || row?.call_id === current?.callId) return;
      // Out of the call it followed, whatever the reason.
      if (current) send({ callId: current.callId, type: "ended" });
      stop();
      if (!row) return;
      const callId = row.call_id;
      let recording = JSON.stringify(shownRecording(await recordingOf(callId)));
      if (closed) return;
      const unwatch = watchCall(callId, row.room_id, displayId, (chunk) => {
        for (const line of chunk.split("\n")) {
          if (!line.startsWith("data: ")) continue;
          const event: HubEvent = JSON.parse(line.slice(6));
          if (event.type === "caption") send({ callId, type: "captions", name: event.name ?? "", text: event.text ?? "" });
          else if (event.type === "ended") {
            send({ callId, type: "ended" });
            stop();
          } else if (event.type === "state") {
            const r = event.call?.recording;
            const next: SeenRecording | null = r ? { status: r.status === "consent" ? "asking" : r.status, kind: r.kind, by: r.by } : null;
            if (JSON.stringify(next) === recording) continue;
            recording = JSON.stringify(next);
            send({ callId, type: "recording", recording: next });
          }
        }
      });
      current = { callId, stop: unwatch };
    },
    close() {
      closed = true;
      stop();
    },
  };
}

// A meeting's call began or ended (modules/calls/call-features.ts): the displays
// of its rooms offer or withdraw "Join" at once. `started`: only in its
// first seconds, not with every change of a running call.
async function meetingCallChanged(call: CallRow, ended: boolean, now = Date.now()) {
  if (call.context_kind !== "meeting" || (!ended && now - Number(call.started_at) > 5000)) return;
  for (const { room_id } of await all<{ room_id: string }>("SELECT DISTINCT room_id FROM room_bookings WHERE meeting_id=?", call.context_id)) await tellRoom(room_id);
}
