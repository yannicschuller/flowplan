// What invited addresses do without an account (#953): the page behind the
// link of their invitation (/meet/r/<token>) shows the meeting – title,
// time, agenda, organiser's name, their own answer, the poll's times with
// their own votes – and takes their answer or votes. Nothing about the
// other attendees, no workspace, no page. The link is signed, ends a week
// after the meeting and stops working once the person is removed or the
// meeting is deleted (lib/scheduling/tokens.ts). Answers are taken only by
// POST (a mail scanner that opens the link changes nothing); requests are
// limited per address (ipKey, memory only).
import { z } from "zod";
import { HttpError } from "../auth";
import { allow } from "../action-limits";
import { one } from "../db";
import { moduleOffIn } from "../workspace-modules";
import { readToken } from "./tokens";
import { meetingRow, respondByToken, ruleOf, type AttendeeRow, type MeetingRow } from "./meetings";
import { pollFor, storeVotes } from "./poll";

export const PUBLIC_TEXTS = {
  invalid: "Dieser Link ist ungültig oder abgelaufen.",
  many: "Zu viele Anfragen. Bitte versuche es in ein paar Minuten noch einmal.",
};
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

export async function invitationOf(token: unknown, address = "", now = Date.now()): Promise<{ m: MeetingRow; a: AttendeeRow }> {
  if (address && !allow(`meet-public:${address}`, 120, 10 * 60_000, now)) fail(429, PUBLIC_TEXTS.many);
  const t = readToken(token, "respond", now);
  const m = t ? await meetingRow(t.meeting) : null;
  const a = t && m ? await one<AttendeeRow>("SELECT * FROM sched_attendees WHERE id=? AND meeting_id=? AND user_id IS NULL", t.attendee, m.id) : null;
  if (!t || !m || !a || a.nonce !== t.nonce || (await moduleOffIn("scheduling", m.workspace_id))) return fail(404, PUBLIC_TEXTS.invalid);
  return { m: m!, a: a! };
}

export async function publicInvitation(token: unknown, address = "") {
  const { m, a } = await invitationOf(token, address);
  const organizer = m.organizer_id ? ((await one<{ name: string }>("SELECT name FROM users WHERE id=?", m.organizer_id))?.name ?? "") : "";
  const { guestUrl } = await import("./guests");
  return {
    title: m.title,
    agenda: m.agenda,
    organizer,
    start: m.start_local,
    startsAt: Number(m.starts_at),
    timeZone: m.time_zone,
    duration: m.duration_min,
    ...(m.all_day ? { allDay: true } : {}),
    rule: ruleOf(m),
    status: m.status,
    name: a.name,
    response: a.response,
    poll: m.status === "poll" ? await pollFor(m, a.id) : null,
    join: m.status === "scheduled" ? await guestUrl(m) : null,
  };
}
export async function publicRespond(token: unknown, response: unknown, address = "") {
  const { m, a } = await invitationOf(token, address);
  const r = z.enum(["accepted", "declined", "tentative"]).parse(response);
  await respondByToken(m, a, r);
  return { response: r };
}
export async function publicVote(token: unknown, votes: unknown, address = "") {
  const { m, a } = await invitationOf(token, address);
  await storeVotes(m, a, votes);
  return { poll: await pollFor(m, a.id) };
}
