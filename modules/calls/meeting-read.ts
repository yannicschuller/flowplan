// Reading a scheduled meeting: its row, its attendees and who may do
// what with it. Moved out of modules/calls/meetings.ts so a leaf (the
// chat's presence, the guests, the call context, the call history) can
// read a meeting without importing the whole meetings module.
import { z } from "zod";
import { all, one } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, memberRole, spaceRole } from "@/modules/workspaces/permissions";
import { parseRule, type MeetingTime } from "@/modules/shared/time";
import type { Identity, Space } from "@/modules/shared/types";

export type Response = "needs" | "accepted" | "declined" | "tentative";
export type MeetingRow = {
  id: string;
  workspace_id: string;
  space_id: string | null;
  organizer_id: string | null;
  title: string;
  agenda: string;
  start_local: string;
  time_zone: string;
  duration_min: number;
  rrule: string | null;
  starts_at: number;
  ends_at: number | null;
  uid: string;
  sequence: number;
  status: "scheduled" | "poll";
  page_id: string | null;
  db_page_id: string | null;
  row_id: string | null;
  remind_min: number;
  guest_nonce: string | null;
  guest_share: string | null;
  created_at: number;
  updated_at: number;
};
export type AttendeeRow = { id: string; meeting_id: string; user_id: string | null; email: string | null; name: string; response: Response; responded_at: number | null; nonce: string; created_at: number };

const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};
export const TEXTS = {
  notFound: "Meeting nicht gefunden.",
  members: "Eingeladen werden können nur Mitglieder dieses Arbeitsbereichs.",
  moderators: "Das können nur die Organisatorin, der Organisator und wer den Bereich bearbeiten darf.",
  smtp: "Einladungen per E-Mail brauchen einen eingerichteten Mailversand (SMTP).",
  notInvited: "Du bist zu diesem Meeting nicht eingeladen.",
  series: "Nur Termine einer Serie lassen sich einzeln absagen.",
  occurrence: "Zu dieser Zeit findet kein Termin der Serie statt.",
  poll: "Für dieses Meeting läuft keine Terminabstimmung.",
  slot: "Diese Zeit steht nicht zur Wahl.",
  space: "Wähle einen Bereich, in dem du Seiten erstellen darfst.",
  past: "Der Beginn liegt zu weit in der Vergangenheit.",
};

// Raw: whole rows (SELECT *) of meetings, attendees, spaces and pages – they go to other modules (scheduling) and the views.
export const meetingRow = async (id: string) => await one<MeetingRow>("SELECT * FROM sched_meetings WHERE id=?", id);
export const ruleOf = (m: Pick<MeetingRow, "rrule">) => parseRule(m.rrule);
export const timeOf = (m: MeetingRow): MeetingTime => ({ start_local: m.start_local, time_zone: m.time_zone, duration_min: m.duration_min, rrule: ruleOf(m) });
export const attendeesOf = async (meetingId: string) => await all<AttendeeRow>("SELECT * FROM sched_attendees WHERE meeting_id=? ORDER BY CASE WHEN user_id IS NULL THEN 1 ELSE 0 END,created_at,name,id", meetingId);

// A full member of the workspace (not a workspace guest): their role.
export async function fullMember(user: Identity, workspaceId: string) {
  const role = await memberRole(user, workspaceId);
  if (!role || (await isGuest(user, workspaceId))) return null;
  return role;
}
// Moderators: the organiser, and who may edit the meeting's space (without
// one: the workspace's owners and editors).
export async function isModerator(user: Identity, m: MeetingRow) {
  if (m.organizer_id === user.id) return true;
  const role = await fullMember(user, m.workspace_id);
  if (!role) return false;
  // Several members of a team have a booked appointment together (#1656).
  if (await one("SELECT 1 FROM appt_booking_hosts h JOIN appt_bookings b ON b.id=h.booking_id WHERE b.meeting_id=? AND h.user_id=?", m.id, user.id)) return true;
  if (m.space_id) {
    const space = await one<Space>("SELECT * FROM spaces WHERE id=?", m.space_id);
    const r = space ? await spaceRole(user, space) : null;
    return r === "owner" || r === "editor";
  }
  return role === "owner" || role === "editor";
}
export type Access = { organizer: boolean; moderator: boolean; attendee: AttendeeRow | undefined };
// What this person may do with the meeting; null: they may not see it.
export async function meetingAccess(user: Identity, m: MeetingRow): Promise<Access | null> {
  if (!(await fullMember(user, m.workspace_id))) return null;
  const attendee = await one<AttendeeRow>("SELECT * FROM sched_attendees WHERE meeting_id=? AND user_id=?", m.id, user.id);
  const moderator = await isModerator(user, m);
  if (!attendee && !moderator) return null;
  return { organizer: m.organizer_id === user.id, moderator, attendee };
}
const meetingIdInput = z.uuid();
export async function requireMeeting(user: Identity, meetingId: Parameters<typeof meetingIdInput.parse>[0], moderate = false) {
  const id = meetingIdInput.parse(meetingId);
  const m = await meetingRow(id);
  const access = m ? await meetingAccess(user, m) : null;
  if (!m || !access) return fail(404, TEXTS.notFound);
  if (moderate && !access.moderator) fail(403, TEXTS.moderators);
  return { m: m!, access: access! };
}
