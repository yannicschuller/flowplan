// Finding a time by vote (#953): a meeting made with proposed times
// (status 'poll') asks every attendee – members in the app, invited
// addresses through the link in their mail – "yes", "maybe" or "no" for
// each time. A moderator then picks one: the meeting gets that time and
// the invitations with their calendar files go out.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, asc, eq, sql } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { schedAttendeesTable } from "@/modules/platform/db-schema/sched-attendees";
import { schedMeetingsTable } from "@/modules/platform/db-schema/sched-meetings";
import { schedPollSlotsTable } from "@/modules/platform/db-schema/sched-poll-slots";
import { schedPollVotesTable } from "@/modules/platform/db-schema/sched-poll-votes";
import type { Identity } from "@/modules/shared/types";
import { announceMeeting, meetingRow, meetingView, requireMeeting, TEXTS, type AttendeeRow, type MeetingRow } from "@/modules/calls/meetings";
import { localToMs, seriesEndMs } from "@/modules/shared/time";
import { VOTES } from "@/modules/shared/meeting-rules";
import { setMeetingRoom } from "@/modules/rooms/book";

const votesSchema = z.record(z.uuid(), z.enum(VOTES)).refine((v) => Object.keys(v).length <= 20, "Zu viele Zeiten.");
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

// The attendee's votes, for the slots of this meeting only: one unknown slot
// refuses them all, before any is stored.
export async function storeVotes(m: MeetingRow, attendee: AttendeeRow, raw: Parameters<typeof votesSchema.parse>[0]) {
  if (m.status !== "poll") fail(409, TEXTS.poll);
  const votes = Object.entries(votesSchema.parse(raw));
  const slots = new Set((await orm.select({ id: schedPollSlotsTable.id }).from(schedPollSlotsTable).where(eq(schedPollSlotsTable.meeting_id, m.id))).map((s) => s.id));
  if (votes.some(([slot]) => !slots.has(slot))) fail(400, TEXTS.slot);
  const v = schedPollVotesTable;
  for (const [slot, vote] of votes) {
    await orm
      .insert(v)
      .values({ slot_id: slot, attendee_id: attendee.id, vote })
      .onConflictDoUpdate({ target: [v.slot_id, v.attendee_id], set: { vote: sql`excluded.vote` } });
  }
}

const voteInput = z.object({ meetingId: z.uuid(), votes: z.unknown() });
export async function voteMeeting(user: Identity, input: Parameters<typeof voteInput.parse>[0]) {
  const b = voteInput.parse(input);
  const { m, access } = await requireMeeting(user, b.meetingId);
  if (!access.attendee) fail(403, TEXTS.notInvited);
  await storeVotes(m, access.attendee!, b.votes);
  return await meetingView(user, m);
}

const decideInput = z.object({ meetingId: z.uuid(), slotId: z.uuid() });
export async function decideMeeting(user: Identity, input: Parameters<typeof decideInput.parse>[0], now = Date.now()) {
  const b = decideInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId, true);
  if (m.status !== "poll") fail(409, TEXTS.poll);
  const s = schedPollSlotsTable;
  const [slot] = await orm
    .select({ start_local: s.start_local })
    .from(s)
    .where(and(eq(s.id, b.slotId), eq(s.meeting_id, m.id)))
    .limit(1);
  if (!slot) return fail(400, TEXTS.slot);
  const time = { start_local: slot.start_local, time_zone: m.time_zone, duration_min: m.duration_min, rrule: null };
  const meetings = schedMeetingsTable;
  await orm
    .update(meetings)
    .set({
      start_local: slot.start_local,
      starts_at: localToMs(slot.start_local, m.time_zone),
      ends_at: seriesEndMs(time),
      status: "scheduled",
      sequence: sql`${meetings.sequence}+1`,
      updated_at: now,
    })
    .where(eq(meetings.id, m.id));
  // The votes did their work; answers start afresh with the invitation.
  await orm.delete(s).where(eq(s.meeting_id, m.id));
  await orm.update(schedAttendeesTable).set({ response: "needs", responded_at: null }).where(eq(schedAttendeesTable.meeting_id, m.id));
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
  const s = schedPollSlotsTable;
  const v = schedPollVotesTable;
  const slots = await orm
    .select({ id: s.id, start_local: s.start_local, starts_at: s.starts_at })
    .from(s)
    .where(eq(s.meeting_id, m.id))
    .orderBy(asc(s.position), asc(s.starts_at));
  const mine = await orm
    .select({ slot_id: v.slot_id, vote: v.vote })
    .from(v)
    .innerJoin(s, eq(s.id, v.slot_id))
    .where(and(eq(s.meeting_id, m.id), eq(v.attendee_id, attendeeId)));
  return slots.map((s) => ({ id: s.id, start: s.start_local, startsAt: Number(s.starts_at), vote: mine.find((v) => v.slot_id === s.id)?.vote ?? null }));
}
