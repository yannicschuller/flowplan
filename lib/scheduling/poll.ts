// Finding a time by vote (#953): a meeting made with proposed times
// (status 'poll') asks every attendee – members in the app, invited
// addresses through the link in their mail – "yes", "maybe" or "no" for
// each time. A moderator then picks one: the meeting gets that time and
// the invitations with their calendar files go out.
import { z } from "zod";
import { HttpError } from "../auth";
import { all, audit, one, run } from "../db";
import type { Identity } from "../types";
import { announceMeeting, meetingRow, meetingView, requireMeeting, TEXTS, type AttendeeRow, type MeetingRow } from "./meetings";
import { localToMs, seriesEndMs } from "./time";
import { setMeetingRoom } from "../rooms/book";

export const VOTES = ["yes", "maybe", "no"] as const;
export type Vote = (typeof VOTES)[number];
const votesSchema = z.record(z.uuid(), z.enum(VOTES)).refine((v) => Object.keys(v).length <= 20, "Zu viele Zeiten.");
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

// The attendee's votes, for the slots of this meeting only.
export async function storeVotes(m: MeetingRow, attendee: AttendeeRow, raw: unknown) {
  if (m.status !== "poll") fail(409, TEXTS.poll);
  const votes = votesSchema.parse(raw);
  const slots = new Set((await all<{ id: string }>("SELECT id FROM sched_poll_slots WHERE meeting_id=?", m.id)).map((s) => s.id));
  for (const [slot, vote] of Object.entries(votes)) {
    if (!slots.has(slot)) fail(400, TEXTS.slot);
    await run("INSERT INTO sched_poll_votes(slot_id,attendee_id,vote) VALUES(?,?,?) ON CONFLICT(slot_id,attendee_id) DO UPDATE SET vote=excluded.vote", slot, attendee.id, vote);
  }
}

export const voteInput = z.object({ meetingId: z.uuid(), votes: z.unknown() });
export async function voteMeeting(user: Identity, input: unknown) {
  const b = voteInput.parse(input);
  const { m, access } = await requireMeeting(user, b.meetingId);
  if (!access.attendee) fail(403, TEXTS.notInvited);
  await storeVotes(m, access.attendee!, b.votes);
  return await meetingView(user, m);
}

export const decideInput = z.object({ meetingId: z.uuid(), slotId: z.uuid() });
export async function decideMeeting(user: Identity, input: unknown, now = Date.now()) {
  const b = decideInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId, true);
  if (m.status !== "poll") fail(409, TEXTS.poll);
  const slot = await one<{ start_local: string }>("SELECT start_local FROM sched_poll_slots WHERE id=? AND meeting_id=?", b.slotId, m.id);
  if (!slot) return fail(400, TEXTS.slot);
  const time = { start_local: slot.start_local, time_zone: m.time_zone, duration_min: m.duration_min, rrule: null };
  await run(
    "UPDATE sched_meetings SET start_local=?,starts_at=?,ends_at=?,status='scheduled',sequence=sequence+1,updated_at=? WHERE id=?",
    slot.start_local,
    localToMs(slot.start_local, m.time_zone),
    seriesEndMs(time),
    now,
    m.id,
  );
  // The votes did their work; answers start afresh with the invitation.
  await run("DELETE FROM sched_poll_slots WHERE meeting_id=?", m.id);
  await run("UPDATE sched_attendees SET response='needs',responded_at=NULL WHERE meeting_id=?", m.id);
  const next = (await meetingRow(m.id))!;
  // A room chosen with the poll is booked for the time it settled on.
  await setMeetingRoom(user, next, undefined, now);
  await announceMeeting(next, { kind: "invite", by: user });
  await audit(user.id, "scheduling.decide", m.id, slot.start_local);
  return await meetingView(user, next, now);
}

// What an invited address sees of a poll: the times and its own votes –
// never who else voted what.
export async function pollFor(m: MeetingRow, attendeeId: string) {
  const slots = await all<{ id: string; start_local: string; starts_at: number }>("SELECT id,start_local,starts_at FROM sched_poll_slots WHERE meeting_id=? ORDER BY position,starts_at", m.id);
  const mine = await all<{ slot_id: string; vote: Vote }>("SELECT v.slot_id,v.vote FROM sched_poll_votes v JOIN sched_poll_slots s ON s.id=v.slot_id WHERE s.meeting_id=? AND v.attendee_id=?", m.id, attendeeId);
  return slots.map((s) => ({ id: s.id, start: s.start_local, startsAt: Number(s.starts_at), vote: mine.find((v) => v.slot_id === s.id)?.vote ?? null }));
}
