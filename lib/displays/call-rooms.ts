// A meeting room in a call (#1475, docs/specs/displays.md §8), through the
// display that stands in it: a participant of its own kind
// (lib/calls/extras.ts), known by the room's id and shown by its name.
//
// - It joins only the call of the booking that is running in the room, only
//   over the media server and never one of an end-to-end encrypted space.
//   Whether the person who paired the display may see the meeting plays no
//   part: the organizer put the meeting into this room, and nothing the
//   room does is anybody's.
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
import { all, one, run } from "../db";
import { extraDevices, extraParticipants, registerCallExtras } from "../calls/extras";
import { watchCall } from "../calls/hub";
import { captionsOf, encryptedContext } from "../calls/captions";
import { bestEffort, livekitToken, roomName, TOKEN_TTL_SECONDS } from "../calls/livekit";
import { callHasRoom } from "../calls/limits";
import { mediaServerConfig, mediaServerConfigured } from "../calls/media-config";
import { joinNeedsConsent, type RecordingStatus } from "../calls/media-rules";
import { answerRoomConsent, settleCallConsent } from "../calls/recording";
import { routeMaxPeople, routeOfRow, usesMediaServer } from "../calls/route";
import { announce, callOf, callRow, RECORDING_CONSENT, registerCallTick, removedFrom, runningCall, STALE_MS, type CallMedia, type CallRow } from "../calls/store";
import { ct } from "../content-locale";
import type { Locale } from "../i18n";
import { shownDetails } from "../rooms/privacy";
import { HOLDS, type BookingRow, type SlotRow } from "../rooms/store";
import { roomAction } from "../rooms";
import { moduleOffIn } from "../workspace-modules";
import { signalDisplay } from "./events";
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
    const m = JSON.parse(row.media || "null") as { mic?: unknown; cam?: unknown } | null;
    return { mic: m?.mic === true, cam: m?.cam === true, screen: false };
  } catch {
    return { mic: false, cam: false, screen: false };
  }
}
const rowIn = async (callId: string, roomId: string) => await one<CallRoomRow>("SELECT * FROM call_rooms WHERE call_id=? AND room_id=?", callId, roomId);
// The call a room is in now.
export const roomCall = async (roomId: string, now: number) => await one<CallRoomRow>("SELECT * FROM call_rooms WHERE room_id=? AND seen_at>=? ORDER BY joined_at DESC LIMIT 1", roomId, now - STALE_MS);
// The laptop shared to the display that is in the call.
const sharesIn = async (row: CallRoomRow) =>
  await all<ShareDevice>("SELECT id,started_at FROM display_shares WHERE display_id=? AND call_id=? AND started_at IS NOT NULL AND seen_at>=? ORDER BY started_at", row.display_id, row.call_id, Date.now() - STALE_MS);

registerCallExtras({
  changed: (call, ended) => meetingCallChanged(call, ended),
  async list(callId) {
    const out = [];
    for (const row of await all<CallRoomRow>("SELECT * FROM call_rooms WHERE call_id=? AND seen_at>=? ORDER BY joined_at,room_id", callId, Date.now() - STALE_MS)) {
      const devices = (await sharesIn(row)).map((s) => ({ peer: s.id, media: { mic: false, cam: false, screen: true }, hand: null, joinedAt: Number(s.started_at) }));
      out.push({ id: row.room_id, name: row.name, media: mediaOf(row), joinedAt: Number(row.joined_at), kind: "room" as const, speaker: !!Number(row.speaker), devices });
    }
    return out;
  },
  async remove(callId, id) {
    const [call, row] = [await callRow(callId), await rowIn(callId, id)];
    if (!call || !row) return false;
    const removed = removedFrom(call).filter((x) => x !== id);
    await run("UPDATE calls SET removed=? WHERE id=?", JSON.stringify([...removed, id].slice(-500)), callId);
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
  if (!display?.token_hash || display.room_id !== row.room_id) return false;
  if (!usesMediaServer(routeOfRow(call)) || (await moduleOffIn("calls", call.workspace_id)) || (await encryptedContext(call))) return false;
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
  // (lib/displays/share.ts aliveShare).
  for (const s of await all<{ id: string }>("SELECT id FROM display_shares WHERE display_id=? AND call_id=?", row.display_id, row.call_id)) {
    await run("UPDATE display_shares SET call_id=NULL WHERE id=?", s.id);
    await bestEffort("remove", (api) => api.remove(roomName(row.call_id), `${row.room_id}:${s.id}`));
  }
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
}
// With the members' keepalives, every 15 seconds: who is no longer there or
// allowed is out; a webinar switched on or off changes who may speak.
registerCallTick(async (call, now, ended) => {
  if (ended) return;
  for (const row of await all<CallRoomRow>("SELECT * FROM call_rooms WHERE call_id=?", call.id)) {
    if (!(await stillAllowed(row, call, now))) {
      await takeOut(row);
      continue;
    }
    await followWebinar(row, call);
  }
});
async function followWebinar(row: CallRoomRow, call: CallRow) {
  const speaker = call.webinar ? 0 : 1;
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
  const r = await one<{ id: string; status: RecordingStatus; kind: "av" | "audio"; name: string | null }>(
    "SELECT r.id,r.status,r.kind,u.name FROM call_recordings r LEFT JOIN users u ON u.id=r.requested_by WHERE r.call_id=? AND r.status IN ('consent','recording','stopping') ORDER BY r.requested_at DESC LIMIT 1",
    callId,
  );
  return r ? { id: r.id, stored: r.status, status: r.status === "consent" ? "asking" : (r.status as "recording" | "stopping"), kind: r.kind, by: r.name?.slice(0, 200) ?? null } : null;
}
const shownRecording = (r: Recording | null) => (r ? { status: r.status, kind: r.kind, by: r.by } : null);
// The meeting's title where the room may show it, else only that there is one.
export async function callTitle(slotId: string, roomId: string, lang: Locale) {
  const h = await held(slotId, roomId);
  return (h && (await shownDetails(h.booking, lang))?.title) || ct("Meeting", "Meeting");
}

const joinBody = z
  .object({ booking: z.string().min(1).max(100).optional(), callId: z.uuid().optional(), consent: z.boolean().optional() })
  .refine((b) => !!b.booking || !!b.callId);
export async function joinRoomCall(display: DisplayRow, input: unknown, lang: Locale, now = Date.now()) {
  const b = joinBody.parse(input);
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
  if (!mediaServerConfigured() || !usesMediaServer(routeOfRow(call))) throw new DisplayError(409, "no_media_server", ct("Dieser Anruf läuft ohne Medienserver; Räume können ihm nicht beitreten.", "This call runs without a media server; rooms can't join it."));
  if (!existing) {
    const size = (await callOf(call.id))!;
    if (!callHasRoom(size.members + size.added + extraDevices(await extraParticipants(call.id)), routeMaxPeople(call))) throw new DisplayError(409, "full", ct("Der Anruf ist voll.", "The call is full."));
  }
  const recording = await recordingOf(call.id);
  if (recording && joinNeedsConsent(recording.stored)) {
    const answered = await one<{ agreed: number }>("SELECT agreed FROM call_room_consents WHERE recording_id=? AND room_id=?", recording.id, roomId);
    const pending = recording.stored === "consent" && existing;
    if (pending && b.consent !== undefined) await answerRoomConsent(roomId, call.id, recording.id, b.consent, now);
    else if (!Number(answered?.agreed) && !b.consent && !pending) throw new DisplayError(428, "consent", RECORDING_CONSENT);
    else if (b.consent) await run("INSERT INTO call_room_consents(recording_id,room_id,agreed,at) VALUES(?,?,1,?) ON CONFLICT(recording_id,room_id) DO UPDATE SET agreed=1,at=excluded.at", recording.id, roomId, now);
  }
  // Somebody is there: that counts as the check-in.
  if (h.slot.checkin_until !== null && h.slot.checkin_at === null) await roomAction(roomId, "checkin", { booking: h.slot.id }, { displayId: display.id, displayName: display.name }, now).catch(() => {});
  const room = await one<{ name: string }>("SELECT name FROM rooms WHERE id=?", roomId);
  // Another display of the room takes over from the one before, whose stream
  // notices it (callFollower).
  await run(
    `INSERT INTO call_rooms(call_id,room_id,display_id,slot_id,name,speaker,media,joined_at,seen_at) VALUES(?,?,?,?,?,?,NULL,?,?)
     ON CONFLICT(call_id,room_id) DO UPDATE SET display_id=excluded.display_id,slot_id=excluded.slot_id,name=excluded.name,speaker=excluded.speaker,seen_at=excluded.seen_at${existing?.display_id === display.id ? "" : ",media=NULL"}`,
    call.id,
    roomId,
    display.id,
    h.slot.id,
    (room?.name || display.name).slice(0, 200),
    call.webinar ? 0 : 1,
    now,
    now,
  );
  const row = (await rowIn(call.id, roomId))!;
  await announce(call);
  await tellRoom(roomId);
  const speaks = !!Number(row.speaker);
  return {
    callId: call.id,
    title: await callTitle(h.slot.id, roomId, lang),
    media: await mediaFor(row, now),
    me: roomId,
    publish: { microphone: speaks, camera: speaks, screen: false },
    captions: !!captionsOf(call),
    recording: shownRecording(await recordingOf(call.id)),
  };
}

// This display's room in this call, still allowed; 410 else.
const inCall = z.object({ callId: z.uuid() });
async function present(display: DisplayRow, input: unknown, now: number) {
  const { callId } = inCall.parse(input);
  const [row, call] = [display.room_id ? await rowIn(callId, display.room_id) : undefined, await callRow(callId)];
  if (!row || !call || row.display_id !== display.id) throw over();
  if (!(await stillAllowed({ ...row, seen_at: now }, call, now))) {
    await takeOut(row);
    throw over();
  }
  return { row, call };
}
export async function roomCallToken(display: DisplayRow, input: unknown, now = Date.now()) {
  const { row } = await present(display, input, now);
  return { media: await mediaFor(row, now) };
}
export async function roomCallMedia(display: DisplayRow, input: unknown, now = Date.now()) {
  const { mic, cam } = z.object({ mic: z.boolean(), cam: z.boolean() }).parse(input);
  const { row, call } = await present(display, input, now);
  if ((mic || cam) && !Number(row.speaker)) throw notAllowed();
  await run("UPDATE call_rooms SET media=?,seen_at=? WHERE call_id=? AND room_id=?", JSON.stringify({ mic, cam }), now, row.call_id, row.room_id);
  await announce(call);
  return { ok: true };
}
export async function roomCallAlive(display: DisplayRow, input: unknown, now = Date.now()) {
  const { row, call } = await present(display, input, now);
  await run("UPDATE call_rooms SET seen_at=? WHERE call_id=? AND room_id=?", now, row.call_id, row.room_id);
  await followWebinar(row, call);
  return { ok: true };
}
export async function roomCallLeave(display: DisplayRow, input: unknown) {
  const { callId } = inCall.parse(input);
  const row = display.room_id ? await rowIn(callId, display.room_id) : undefined;
  if (row && row.display_id === display.id) await takeOut(row);
  return { ok: true };
}

/* ---------- What the displays hear ---------- */

// A display's stream follows the call its room is in through it: captions,
// recordings and the end. `send` gets the contract's `call` events. Asked
// again with every `state` signal.
export function callFollower(displayId: string, send: (data: Record<string, unknown>) => void) {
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
          const event = JSON.parse(line.slice(6)) as { type: string; name?: string; text?: string; call?: { recording: { status: RecordingStatus; kind: "av" | "audio"; by: string | null } | null } };
          if (event.type === "caption") send({ callId, type: "captions", name: event.name ?? "", text: event.text ?? "" });
          else if (event.type === "ended") {
            send({ callId, type: "ended" });
            stop();
          } else if (event.type === "state") {
            const r = event.call?.recording;
            const next = r ? { status: r.status === "consent" ? "asking" : r.status, kind: r.kind, by: r.by } : null;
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

// A meeting's call began or ended (lib/calls/call-features.ts): the displays
// of its rooms offer or withdraw "Join" at once. `started`: only in its
// first seconds, not with every change of a running call.
async function meetingCallChanged(call: CallRow, ended: boolean, now = Date.now()) {
  if (call.context_kind !== "meeting" || (!ended && now - Number(call.started_at) > 5000)) return;
  for (const { room_id } of await all<{ room_id: string }>("SELECT DISTINCT room_id FROM room_bookings WHERE meeting_id=?", call.context_id)) await tellRoom(room_id);
}
