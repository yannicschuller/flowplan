// "Send to a display" (#1518, docs/specs/displays.md §8): the person's side.
//
// - Who: somebody in the call, signed in in the browser or the app, member
//   of the call's workspace – never a guest, an API token or a demo account.
//   A room also takes the right to speak in the call: the people in it may.
// - Where: the rooms that are free now, open to the call's workspace, with a
//   room display that is online and not opted out by an administrator; and
//   the person's own displays (#1516) in that workspace. Never a door.
// - One click books the room for the call: until the meeting's end, at most
//   until the next booking, and longer while the call goes on and nobody
//   else has it (send-store.ts keepRoom). Two at the same moment take turns
//   at the room's lock: the first one has it.
// - The sender and whoever moderates the call end it again; so does anybody
//   at the display.
import { z } from "zod";
import { all, audit, id as newId, lockFor, one, run, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { encryptedContext } from "@/modules/calls/captions";
import { callRow, participant, STALE_MS, type CallRow } from "@/modules/calls/store";
import { ct } from "@/modules/platform/content-locale";
import { heldSlots, lockRoom, MINUTE, openRooms, roomChanged, roomRow, type BookingRow } from "@/modules/rooms/store";
import { readSoon } from "@/modules/rooms/external-store";
import { eventTimes, freshen, syncBooking } from "@/modules/rooms/sync";
import type { Identity } from "@/modules/shared/types";
import { checkCall, endSend, roomCall, sentInCall } from "./call-rooms";
import { signalDisplay } from "./events";
import { presentationOn } from "./present-store";
import { fullMember, heldSlot, isOwn, receivesCalls, sendById, senderAccess, senderName, sendOn, sendsOf } from "./send-store";
import { DisplayError, displayRow, displaysOn, memberDisplaysOn, ONLINE_MS, OWN, tooMany, type DisplayRow } from "./store";

// A call nobody scheduled, or that began well before its meeting.
const DEFAULT_MS = 60 * MINUTE;
const EARLY_MS = 30 * MINUTE;
// Free for less than this is not free.
const MIN_FREE_MS = 5 * MINUTE;

const noDisplay = () => new HttpError(404, ct("An dieses Display lässt sich der Anruf nicht senden.", "The call can't be sent to this display."));
const notReached = () => new HttpError(409, ct("Dieser Bildschirm ist gerade nicht erreichbar.", "This display can't be reached right now."));
const taken = () => new HttpError(409, ct("Der Raum wurde gerade belegt. Wähle einen anderen.", "The room has just been taken. Choose another one."));

const inCall = z.object({ call: z.uuid(), client: z.uuid() });
async function sender(user: Identity, input: Parameters<typeof inCall.parse>[0]) {
  const { call, client } = inCall.parse(input);
  if (user.apiScope || user.demo) throw new HttpError(403, ct("An ein Display sendest du nur angemeldet im Browser oder in der App.", "You send to a display only signed in, in the browser or the app."));
  const { row, right, member } = await participant(user, call, client);
  return { row, speaks: right === "speak", moderates: !!Number(member.moderator) };
}
async function mayLookFor(user: Identity, row: CallRow) {
  if (!(await fullMember(user, row.workspace_id))) throw new HttpError(403, ct("Gäste können Anrufe nicht an ein Display senden.", "Guests can't send calls to a display."));
}
const online = (display: DisplayRow, now: number) => !!display.token_hash && now - Number(display.last_seen_at ?? 0) < ONLINE_MS;

// Somebody is using the display, also without a booking: a call that runs
// over, a presentation, a laptop – which would come into the call unasked.
const inUse = async (display: DisplayRow, now: number) =>
  !!(await roomCall(display.room_id!, now)) ||
  !!(await presentationOn(display.id, now)) ||
  !!(await one("SELECT 1 FROM display_shares WHERE display_id=? AND started_at IS NOT NULL AND seen_at>=? LIMIT 1", display.id, now - STALE_MS));

// Until when the room is held: the end of the meeting that runs or is about to.
async function endOf(call: CallRow, now: number) {
  if (call.context_kind === "meeting") {
    const { times } = await eventTimes({ meeting_id: call.context_id, row_id: null, view_id: null, time_zone: "UTC" }, now, now + EARLY_MS);
    if (times.length && times[0].end > now + MIN_FREE_MS) return times[0].end;
  }
  return Math.floor(now / MINUTE) * MINUTE + DEFAULT_MS;
}

export type SendTargets = {
  // `until`: when somebody else has the room, today or later within a day.
  rooms: { id: string; name: string; display: string | null; capacity: number; until: number | null }[];
  own: { id: string; name: string }[];
  // Where this call was sent already.
  sent: { id: string; displayId: string; name: string; own: boolean; by: string; joined: boolean; mayEnd: boolean }[];
};
export async function sendTargets(user: Identity, input: Parameters<typeof inCall.parse>[0], now = Date.now()): Promise<SendTargets> {
  const { row, speaks, moderates } = await sender(user, input);
  await mayLookFor(user, row);
  const out: SendTargets = { rooms: [], own: [], sent: [] };
  if (!(await displaysOn())) return out;
  await checkCall(row).catch((error) => {
    // Full: what was sent already can still be ended here.
    if (!(error instanceof DisplayError) || error.code !== "full") throw error;
  });
  const busy = new Set<string>();
  for (const send of await sendsOf(row.id)) {
    const display = await displayRow(send.display_id);
    if (!display) continue;
    busy.add(display.id);
    const room = send.room_id ? await roomRow(send.room_id) : undefined;
    out.sent.push({ id: send.id, displayId: display.id, name: room?.name ?? display.name, own: !send.room_id, by: await senderName(send), joined: await sentInCall(send, now), mayEnd: moderates || send.sent_by === user.id });
  }
  if (speaks) {
    const found: DisplayRow[] = [];
    for (const { id } of await all<{ id: string }>("SELECT d.id FROM displays d JOIN rooms r ON r.id=d.room_id WHERE d.kind='room' AND d.receive_calls=1 AND d.token_hash IS NOT NULL AND d.last_seen_at>? ORDER BY r.position,lower(r.name),lower(d.name),d.id LIMIT 200", now - ONLINE_MS)) {
      const display = await displayRow(id);
      if (display && receivesCalls(display) && !busy.has(id)) found.push(display);
    }
    const open = new Set(await openRooms(found.map((d) => d.room_id!), row.workspace_id));
    await freshen([...open], now);
    for (const display of found) {
      const roomId = display.room_id!;
      if (!open.has(roomId) || (await inUse(display, now))) continue;
      const next = (await heldSlots(roomId, now, now + 24 * 60 * MINUTE, now))[0];
      if (next && Number(next.start_ms) < now + MIN_FREE_MS) continue;
      const room = (await roomRow(roomId))!;
      out.rooms.push({ id: display.id, name: room.name, display: found.filter((d) => d.room_id === roomId).length > 1 ? display.name : null, capacity: room.capacity, until: next ? Number(next.start_ms) : null });
    }
  }
  if (await memberDisplaysOn())
    for (const d of await all<{ id: string; name: string }>(`SELECT id,name FROM displays WHERE ${OWN} AND workspace_id=? AND token_hash IS NOT NULL AND last_seen_at>? ORDER BY lower(name),id`, user.id, row.workspace_id, now - ONLINE_MS))
      if (!busy.has(d.id)) out.own.push({ id: d.id, name: d.name });
  return out;
}

const toDisplay = z.object({ display: z.uuid() });
export async function sendCall(user: Identity, input: Parameters<typeof toDisplay.parse>[0], now = Date.now()): Promise<{ id: string }> {
  const { display: displayId } = toDisplay.parse(input);
  const { row, speaks } = await sender(user, input);
  await mayLookFor(user, row);
  if (!allow(`display-send:${user.id}`, 20, 60_000, now)) throw tooMany(60);
  const display = await displayRow(displayId);
  if (!(await displaysOn()) || !display?.token_hash) throw noDisplay();
  const roomId = receivesCalls(display) ? display.room_id : null;
  if (roomId ? !speaks || !(await openRooms([roomId], row.workspace_id)).length : !(await memberDisplaysOn()) || display.workspace_id !== row.workspace_id || !(await isOwn(display, user.id))) throw noDisplay();
  // As the display will be asked about it: the sender's own rights, without
  // what is unlocked only in this session.
  if ((await encryptedContext(row)) || !(await senderAccess(user.id, row))) throw new HttpError(403, ct("Dieser Anruf lässt sich nicht an ein Display senden.", "This call can't be sent to a display."));
  await checkCall(row);
  if (!online(display, now)) throw notReached();
  if (roomId && (await inUse(display, now))) throw taken();
  const before = await sendOn(display.id);
  // One's own display changes over; in a room what was ended there makes way.
  if (before && (!roomId || !(await heldSlot(before)))) await endSend(before);
  const id = newId();
  await transaction(async () => {
    let slotId: string | null = null;
    if (roomId) {
      slotId = newId();
      await bookRoom(roomId, slotId, { call: row, display, user }, now);
    } else await lockFor(`display-send:${display.id}`);
    if (await sendOn(display.id)) throw taken();
    await run("INSERT INTO display_sends(id,call_id,display_id,room_id,slot_id,sent_by,created_at) VALUES(?,?,?,?,?,?,?)", id, row.id, display.id, roomId, slotId, user.id, now);
    await audit(user.id, "display.send", display.id, `${row.context_kind} ${row.context_id}`);
  });
  signalDisplay(display.id, "state");
  return { id };
}
// Inside the transaction. As a booking made at the display, but with the
// sender as its organizer; the call holds it, so nobody has to check in.
async function bookRoom(roomId: string, slotId: string, by: { call: CallRow; display: DisplayRow; user: Identity }, now: number) {
  await lockRoom(roomId);
  const room = await roomRow(roomId);
  if (!room) throw noDisplay();
  for (const b of await all<BookingRow>("SELECT * FROM room_bookings WHERE room_id=? AND stale=1 ORDER BY id LIMIT 200", roomId)) await syncBooking(b, now, { tell: true });
  const wanted = await endOf(by.call, now);
  const next = (await heldSlots(roomId, now, wanted, now))[0];
  if (next && Number(next.start_ms) < now + MIN_FREE_MS) throw taken();
  const end = next ? Number(next.start_ms) : wanted;
  const booking = newId();
  await run("INSERT INTO room_bookings(id,room_id,workspace_id,time_zone,display_id,organizer_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)", booking, roomId, by.call.workspace_id, room.time_zone, by.display.id, by.user.id, now, now);
  await run("INSERT INTO room_slots(id,booking_id,room_id,occurrence_ms,planned_end,start_ms,end_ms,state) VALUES(?,?,?,?,?,?,?,'booked')", slotId, booking, roomId, now, end, now, end);
  await readSoon(roomId, now);
  roomChanged(roomId);
}

export async function takeBack(user: Identity, sendId: string, input: Parameters<typeof inCall.parse>[0]) {
  const { row, moderates } = await sender(user, input);
  const send = await sendById(z.uuid().parse(sendId));
  // Over already: nothing left to do.
  if (!send) return { ok: true };
  if (send.call_id !== row.id || !(await callRow(send.call_id))) throw new HttpError(404, "Nicht gefunden.");
  if (!moderates && send.sent_by !== user.id) throw new HttpError(403, ct("Das beendet, wer gesendet hat oder den Anruf moderiert.", "Whoever sent it or moderates the call ends this."));
  await endSend(send);
  return { ok: true };
}
