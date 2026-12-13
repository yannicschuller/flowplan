// What invited addresses do without an account (#953): the page behind the
// link of their invitation (/meet/r/<token>) shows the meeting – title,
// time, agenda, organiser's name, their own answer, the poll's times with
// their own votes – and takes their answer or votes. Nothing about the
// other attendees, no workspace, no page. The link is signed, ends a week
// after the meeting and stops working once the person is removed or the
// meeting is deleted (modules/calls/tokens.ts). Answers are taken only by
// POST (a mail scanner that opens the link changes nothing); requests are
// limited per address (ipKey, memory only).
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { eq } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { readToken } from "@/modules/calls/tokens";
import { meetingRow, respondByToken, RESPONSES, ruleOf, type AttendeeRow, type MeetingRow } from "@/modules/calls/meetings";
import { guestUrl } from "@/modules/calls/guests";
import { pollFor, storeVotes } from "./poll";

const invitationResponse = z.enum(RESPONSES.filter((response) => response !== "needs"));
const PUBLIC_TEXTS = {
  invalid: "Dieser Link ist ungültig oder abgelaufen.",
  many: "Zu viele Anfragen. Bitte versuche es in ein paar Minuten noch einmal.",
};
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

async function invitationOf(token: Parameters<typeof readToken>[0], address = "", now = Date.now()): Promise<{ m: MeetingRow; a: AttendeeRow }> {
  if (address && !allow(`meet-public:${address}`, 120, 10 * 60_000, now)) fail(429, PUBLIC_TEXTS.many);
  const t = readToken(token, "respond", now);
  const m = t ? await meetingRow(t.meeting) : null;
  // Raw: the whole attendee row, read as an AttendeeRow.
  const a = t && m ? await one<AttendeeRow>("SELECT * FROM sched_attendees WHERE id=? AND meeting_id=? AND user_id IS NULL", t.attendee, m.id) : null;
  if (!t || !m || !a || a.nonce !== t.nonce || (await moduleOffIn("scheduling", m.workspace_id))) return fail(404, PUBLIC_TEXTS.invalid);
  return { m, a };
}

export async function publicInvitation(token: Parameters<typeof readToken>[0], address = "") {
  const { m, a } = await invitationOf(token, address);
  const organizer = m.organizer_id ? ((await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, m.organizer_id)).limit(1))[0]?.name ?? "") : "";
  return {
    title: m.title,
    agenda: m.agenda,
    organizer,
    start: m.start_local,
    startsAt: Number(m.starts_at),
    timeZone: m.time_zone,
    duration: m.duration_min,
    rule: ruleOf(m),
    status: m.status,
    name: a.name,
    response: a.response,
    poll: m.status === "poll" ? await pollFor(m, a.id) : null,
    join: m.status === "scheduled" ? await guestUrl(m) : null,
  };
}
export async function publicRespond(token: Parameters<typeof readToken>[0], response: Parameters<typeof invitationResponse.parse>[0], address = "") {
  const { m, a } = await invitationOf(token, address);
  const r = invitationResponse.parse(response);
  await respondByToken(m, a, r);
  return { response: r };
}
export async function publicVote(token: Parameters<typeof readToken>[0], votes: Parameters<typeof storeVotes>[2], address = "") {
  const { m, a } = await invitationOf(token, address);
  await storeVotes(m, a, votes);
  return { poll: await pollFor(m, a.id) };
}
