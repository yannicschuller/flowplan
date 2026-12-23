// Meetings sent to a display (#1518, docs/specs/displays.md §8): what is
// stored of them, whether one still holds, and its end. Below the calls
// (call-rooms.ts), which let the display in, and the person's side
// (send.ts).
//
// - One per display: `room_id` with the time it holds the room for
//   (`slot_id`, a booking of its own made by the sender), or neither – a
//   display of the sender's own, which only watches and listens.
// - `voice`: somebody in the room switched the microphone or camera on. Until
//   then the media server takes nothing from the room (call-rooms.ts).
// - It holds only while the sender may still be in that call, and ends with
//   the call, the booking, the display, or when the display does not come.
import { all, one, run, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { contextAccess } from "@/modules/calls/rights";
import { contextOf, removedFrom, runningCall, type CallRow } from "@/modules/calls/store";
import { isGuest, memberRole } from "@/modules/workspaces/permissions";
import { heldSlots, lockRoom, MINUTE, openRooms, roomChanged, type SlotRow } from "@/modules/rooms/store";
import type { Identity } from "@/modules/shared/types";
import { sharerIdentity } from "./context";
import { signalDisplay } from "./events";
import { displaysOn, memberDisplaysOn, OWN, type DisplayRow } from "./store";

export type SendRow = { id: string; call_id: string; display_id: string; room_id: string | null; slot_id: string | null; sent_by: string | null; voice: number; created_at: number };

// The display has this long to come in: also somebody in the room who first
// has to agree to a recording. An app that knows nothing of sent meetings
// never comes, and the room is free again.
export const JOIN_MS = 3 * MINUTE;
// The room is kept while the call goes on: this much more, this long before
// the time is up, as long as nobody else has it.
const KEEP_MS = 15 * MINUTE;
const KEEP_BEFORE_MS = 5 * MINUTE;

const parse = (row: SendRow | undefined) => (row ? { ...row, voice: Number(row.voice), created_at: Number(row.created_at) } : null);
export const sendOn = async (displayId: string) => parse(await one<SendRow>("SELECT * FROM display_sends WHERE display_id=?", displayId));
export const sendById = async (id: string) => parse(await one<SendRow>("SELECT * FROM display_sends WHERE id=?", id));
export const sendsOf = async (callId: string) => (await all<SendRow>("SELECT * FROM display_sends WHERE call_id=? ORDER BY created_at,id", callId)).map((r) => parse(r)!);
export const allSends = async () => (await all<SendRow>("SELECT * FROM display_sends ORDER BY created_at,id LIMIT 1000")).map((r) => parse(r)!);

// Whom a display shows as the sender.
export const senderName = async (send: Pick<SendRow, "sent_by">) => (send.sent_by ? (await one<{ name: string }>("SELECT name FROM users WHERE id=?", send.sent_by))?.name.slice(0, 200) : undefined) ?? "";

// A member of the call's workspace, not a guest, who may take part in the
// call with rights of their own (none a running call lends, no unlocked
// journal), and whom no moderator put out. Its title for them, else null.
export async function senderAccess(userId: string | null, call: CallRow): Promise<{ title: string } | null> {
  const user = await sharerIdentity(userId);
  if (!user || removedFrom(call).includes(user.id) || !(await fullMember(user, call.workspace_id))) return null;
  try {
    return { title: (await contextAccess(user, contextOf(call))).title };
  } catch (e) {
    if (e instanceof HttpError) return null;
    throw e;
  }
}
export const fullMember = async (user: Identity, workspaceId: string) => !!(await memberRole(user, workspaceId)) && !(await isGuest(user, workspaceId));

// Still the room display it was sent to, open to receive meetings.
export const receivesCalls = (display: DisplayRow) => display.kind === "room" && !!display.room_id && !!Number(display.receive_calls);
export const isOwn = async (display: DisplayRow, userId: string | null) => !!userId && !!(await one(`SELECT 1 FROM displays WHERE id=? AND ${OWN}`, display.id, userId));

export const heldSlot = async (send: Pick<SendRow, "slot_id">) => (send.slot_id ? await one<SlotRow>("SELECT * FROM room_slots WHERE id=? AND state='booked'", send.slot_id) : undefined);

// `display` with its room as it is now (store.ts displayRow).
export async function sendHolds(send: SendRow, call: CallRow, display: DisplayRow | undefined, now: number): Promise<boolean> {
  if (!display?.token_hash || send.call_id !== call.id || !(await displaysOn()) || !(await runningCall(contextOf(call)))) return false;
  if (send.room_id) {
    const slot = await heldSlot(send);
    if (!receivesCalls(display) || display.room_id !== send.room_id || !slot || Number(slot.end_ms) <= now || !(await openRooms([send.room_id], call.workspace_id)).length) return false;
  } else if (display.workspace_id !== call.workspace_id || !(await memberDisplaysOn()) || !(await isOwn(display, send.sent_by))) return false;
  return !!(await senderAccess(send.sent_by, call));
}

// The call goes on: so does the room's time, up to the next booking.
export async function keepRoom(send: SendRow, now: number) {
  const { room_id: roomId, slot_id: slotId } = send;
  const held = await heldSlot(send);
  if (!roomId || !held || Number(held.end_ms) - now > KEEP_BEFORE_MS || Number(held.end_ms) <= now) return;
  await transaction(async () => {
    await lockRoom(roomId);
    const slot = await heldSlot(send);
    if (!slot) return;
    const end = Number(slot.end_ms);
    const next = (await heldSlots(roomId, end, end + KEEP_MS, now, slot.booking_id))[0];
    const until = Math.min(end + KEEP_MS, next ? Number(next.start_ms) : Infinity);
    if (until <= end) return;
    await run("UPDATE room_slots SET end_ms=?,planned_end=? WHERE id=?", until, until, slotId);
    roomChanged(roomId);
  });
}

// Over: the room is free at once, the display reads its state again. False:
// it was over already.
export async function finishSend(send: SendRow, now = Date.now()): Promise<boolean> {
  if (!(await run("DELETE FROM display_sends WHERE id=?", send.id)).changes) return false;
  if (send.slot_id && (await run("UPDATE room_slots SET state='ended',end_ms=CASE WHEN end_ms>? THEN ? ELSE end_ms END WHERE id=? AND state='booked'", now, now, send.slot_id)).changes && send.room_id) roomChanged(send.room_id);
  signalDisplay(send.display_id, "state");
  return true;
}
