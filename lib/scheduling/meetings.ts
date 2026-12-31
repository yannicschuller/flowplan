// Scheduled meetings (#953, epic #956): an appointment in the calendar with
// a join link (the call context "meeting", lib/scheduling/call-context.ts),
// invitations by e-mail with an iCalendar file, answers, a reminder, an
// agenda and minutes page from a template, series, a time poll and guest
// links (lib/scheduling/guests.ts). The feature switch "scheduling" is off
// until a workspace's owners switch it on (OPT_IN_MODULES); guest links
// have their own, "guestlinks".
//
// Who sees a meeting: its organiser, the members invited and its
// moderators – the organiser and whoever may edit the space the meeting
// lives in (without a space: the workspace's owners and editors).
// Moderators change and cancel it, admit guests and create guest links.
// Invited addresses (people without an account) are kept only while the
// meeting exists and at most 30 days after its last occurrence ended
// (purgeEnded); they answer through signed links (lib/scheduling/tokens.ts).
//
// Times: lib/scheduling/time.ts; iCalendar: lib/scheduling/ics.ts. The
// organiser in the calendar file is the instance's sender address with the
// organiser's name – people's own addresses never go to someone else.
import { ALL_DAY_REMIND, ALL_DAY_REMIND_CHOICES } from "../meeting-wizard";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { all, audit, id as newId, one, run } from "../db";
import { HttpError, appUrl } from "../auth";
import { memberRole, isGuest, spaceRole } from "../permissions";
import { requireModuleIn, moduleOffIn } from "../workspace-modules";
import { requireAllowed } from "../action-limits";
import { mailConfig, mailEscape, mailLayout, queueMail, senderAddress } from "../mail";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "../notification-fields";
import { contentLocale } from "../content-locale";
import { localeTag, translate, type Locale } from "../i18n";
import { userLocale } from "../user-locale";
import { userClockHours } from "../user-clock";
import type { ClockHours } from "../clock-pref";
import { meetingDay, meetingWhen, meetingWhenParams } from "./when-text";
import { recurrenceSchema, recurrenceText, type Recurrence } from "../recurrence";
import { treeChanged } from "../workspace-live";
import type { Place } from "../appointments/config";
import type { CalendarQuestion } from "../appointments/shared";
import type { Identity, Space } from "../types";
import { leaveRoom, meetingRoom, meetingRoomName, roomInput, setMeetingRoom } from "../rooms/book";
import type { EventRoom } from "../rooms/types";
import { buildIcs, type IcsAttendee } from "./ics";
import { MAX_DURATION_MIN, isOccurrence, localToMs, msToLocal, nextOccurrence, occurrenceEnd, occurrenceStarts, parseRule, runningAt, seriesEndMs, validLocal, validZone, type MeetingTime } from "./time";
import { signToken } from "./tokens";

export type Response = "needs" | "accepted" | "declined" | "tentative";
export const RESPONSES: readonly Response[] = ["needs", "accepted", "declined", "tentative"];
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
  // A whole day (#1901): start_local at 00:00, no call.
  all_day: number;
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

export const LIMITS = { members: 100, emails: 50, slots: 20, title: 200, agenda: 5000 } as const;
const DAY = 86_400_000;
// Invited addresses are forgotten this long after the last occurrence.
export const KEEP_ADDRESSES_MS = 30 * DAY;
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
  allDayCall: "Ganztägige Meetings haben keinen Anruf.",
  allDayBooking: "Ein gebuchter Termin braucht eine Uhrzeit.",
  readers: "Wer im Arbeitsbereich nur liest, kann keine Meetings planen.",
  past: "Der Beginn liegt zu weit in der Vergangenheit.",
};

// ---- Reading ----

export const meetingRow = async (id: string) => await one<MeetingRow>("SELECT * FROM sched_meetings WHERE id=?", id);
export const ruleOf = (m: Pick<MeetingRow, "rrule">) => parseRule(m.rrule);
export const timeOf = (m: MeetingRow): MeetingTime => ({ start_local: m.start_local, time_zone: m.time_zone, duration_min: m.duration_min, all_day: m.all_day, rrule: ruleOf(m) });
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
export async function requireMeeting(user: Identity, meetingId: unknown, moderate = false) {
  const id = z.uuid().parse(meetingId);
  const m = await meetingRow(id);
  const access = m ? await meetingAccess(user, m) : null;
  if (!m || !access) return fail(404, TEXTS.notFound);
  if (moderate && !access.moderator) fail(403, TEXTS.moderators);
  return { m: m!, access: access! };
}

// ---- Links and texts ----

const base = () => appUrl().replace(/\/$/, "");
export const meetingLink = (id: string) => `${base()}/#meeting/${id}`;
export const meetingHash = (id: string) => `#meeting/${id}`;
const nonce = () => randomBytes(16).toString("base64url");
// The respond link of an invited address: valid until a week after the
// meeting's last occurrence (a year and a week for a series without end).
export function respondToken(m: MeetingRow, a: AttendeeRow, now = Date.now()) {
  const until = Math.min((m.ends_at ?? now + 365 * DAY) + 7 * DAY, now + 2 * 365 * DAY);
  return signToken({ scope: "respond", meeting: m.id, attendee: a.id, nonce: a.nonce, expires: Math.max(until, now + DAY) });
}
export const respondUrl = (m: MeetingRow, a: AttendeeRow) => `${base()}/meet/r/${respondToken(m, a)}`;

// In the reader's clock (#1276): `hours` per member (lib/user-clock.ts
// userClockHours); outside guests get their language's.
export function whenText(m: Pick<MeetingRow, "start_local" | "time_zone" | "duration_min" | "all_day">, locale: Locale, start?: number, hours: ClockHours = null) {
  const at = start ?? localToMs(m.start_local, m.time_zone);
  if (m.all_day) {
    const day = meetingDay(at, m.time_zone, localeTag(locale));
    return translate(locale)(`${day}, ganztägig`, `${day}, all day`);
  }
  return meetingWhen(at, m.duration_min, m.time_zone, localeTag(locale), hours);
}
// The params of a meeting notification for the inbox to write the time
// anew in the reader's clock (lib/scheduling/when-text.ts).
export function whenParams(m: Pick<MeetingRow, "start_local" | "time_zone" | "duration_min" | "all_day">, start?: number) {
  return meetingWhenParams(start ?? localToMs(m.start_local, m.time_zone), m.duration_min, m.time_zone, !!m.all_day);
}
function ruleText(rule: Recurrence | null, tr: (de: string, en: string) => string) {
  return rule ? recurrenceText(rule, tr) : "";
}

// ---- Invitations ----

type Kind = "invite" | "update" | "cancel" | "poll";
// `visitor`: the visitor of a booked appointment did it, with the member's
// rights (#1655); `sameTime`: a change that leaves the time as it is.
type Change = { kind: Kind; occurrence?: number; by: Identity | null; visitor?: boolean; sameTime?: boolean };
// A booked appointment (#1655, lib/appointments/book.ts) as a meeting:
// `attach` ties the booking to it before anyone is told; `call`: it takes
// place in Flowplan and gets a guest link.
export type BookingMeeting = { attach: (m: MeetingRow) => Promise<void>; call: boolean };
// The visitor changes it through their link.
export type ByVisitor = { reason: string };

async function organizerName(m: MeetingRow) {
  return m.organizer_id ? ((await one<{ name: string }>("SELECT name FROM users WHERE id=?", m.organizer_id))?.name ?? "") : "";
}
function icsFor(m: MeetingRow, to: IcsAttendee, change: Change, organizer: string, room: string | null) {
  const config = mailConfig();
  return buildIcs({
    ...timeOf(m),
    method: change.kind === "cancel" ? "CANCEL" : "REQUEST",
    uid: m.uid,
    sequence: m.sequence,
    title: m.title,
    description: m.agenda,
    url: meetingLink(m.id),
    ...(room ? { location: room } : {}),
    organizer: { name: organizer || "Flowplan", email: config ? senderAddress(config) : "flowplan@localhost" },
    attendees: [to],
    stamp: Date.now(),
    ...(change.occurrence !== undefined ? { occurrence: change.occurrence } : {}),
  });
}
const partstat = (r: Response): IcsAttendee["partstat"] => (r === "accepted" ? "ACCEPTED" : r === "declined" ? "DECLINED" : r === "tentative" ? "TENTATIVE" : "NEEDS-ACTION");

// The mail of one recipient: in their language, with the calendar file
// (not for a poll), the meeting's link for members, the answer link and –
// when the meeting has one – the guest link for invited addresses.
async function mailTo(m: MeetingRow, a: AttendeeRow, change: Change, organizer: string, guestUrl: string | null, room: string | null) {
  const email = a.user_id ? (await one<{ email: string | null; disabled: number }>("SELECT email,disabled FROM users WHERE id=?", a.user_id)) : null;
  const address = a.user_id ? (email && !email.disabled ? email.email : null) : a.email;
  if (!address) return false;
  const locale: Locale = a.user_id ? ((await userLocale(a.user_id)) ?? contentLocale()) : contentLocale();
  const tr = translate(locale);
  const who = organizer || tr("Jemand", "Someone");
  const when = whenText(m, locale, change.occurrence, a.user_id ? await userClockHours(a.user_id, locale) : null);
  const rule = change.occurrence === undefined ? ruleText(ruleOf(m), tr) : "";
  const subject = {
    invite: tr(`Einladung: ${m.title}`, `Invitation: ${m.title}`),
    update: tr(`Geändert: ${m.title}`, `Changed: ${m.title}`),
    cancel: tr(`Abgesagt: ${m.title}`, `Cancelled: ${m.title}`),
    poll: tr(`Terminabstimmung: ${m.title}`, `Find a time: ${m.title}`),
  }[change.kind];
  const lead = {
    invite: tr(`${who} lädt dich zu „${m.title}“ ein.`, `${who} invites you to “${m.title}”.`),
    update: tr(`${who} hat „${m.title}“ geändert.`, `${who} changed “${m.title}”.`),
    cancel: tr(`${who} hat „${m.title}“ abgesagt.`, `${who} cancelled “${m.title}”.`),
    poll: tr(`${who} sucht einen Termin für „${m.title}“. Sag, wann du kannst.`, `${who} is looking for a time for “${m.title}”. Say when you can.`),
  }[change.kind];
  const paragraphs = [mailEscape(lead)];
  if (change.kind !== "poll") paragraphs.push(mailEscape(rule ? `${when} · ${rule}` : when));
  const place = room && change.kind !== "poll" && change.kind !== "cancel" ? tr(`Raum: ${room}`, `Room: ${room}`) : "";
  if (place) paragraphs.push(mailEscape(place));
  if (m.agenda.trim() && change.kind !== "cancel") paragraphs.push(mailEscape(m.agenda.trim()).replace(/\n/g, "<br>"));
  const respond = a.user_id ? null : respondUrl(m, a);
  if (respond && change.kind !== "cancel")
    paragraphs.push(mailEscape(tr("Über den Knopf sagst du zu oder ab – ohne Konto.", "Use the button to accept or decline – no account needed.")));
  if (guestUrl && !a.user_id && change.kind !== "cancel" && change.kind !== "poll")
    paragraphs.push(`${mailEscape(tr("Teilnehmen ohne Konto:", "Join without an account:"))} <a href="${mailEscape(guestUrl)}">${mailEscape(guestUrl)}</a>`);
  const action =
    change.kind === "cancel"
      ? undefined
      : a.user_id
        ? { label: tr("Meeting öffnen", "Open meeting"), url: meetingLink(m.id) }
        : { label: change.kind === "poll" ? tr("Abstimmen", "Vote") : tr("Antworten", "Respond"), url: respond! };
  const html = await mailLayout(subject, paragraphs, action, locale);
  const text = [lead, change.kind !== "poll" ? when : "", rule, place, m.agenda.trim(), action ? `${action.label}: ${action.url}` : "", guestUrl && !a.user_id && change.kind !== "cancel" && change.kind !== "poll" ? guestUrl : ""]
    .filter(Boolean)
    .join("\n\n");
  const ics = change.kind === "poll" ? undefined : icsFor(m, { name: a.name || address, email: address, partstat: partstat(a.response) }, change, organizer, room);
  return await queueMail(address, subject, text, html, { ics });
}

async function notifyMember(m: MeetingRow, userId: string, change: Change, occurrence?: number) {
  const subtype = change.kind === "cancel" ? "meeting_cancel" : change.kind === "update" ? "meeting_update" : "meeting_invite";
  const locale = (await userLocale(userId)) ?? contentLocale();
  const when = change.kind === "poll" ? translate(locale)("Terminabstimmung", "Finding a time") : whenText(m, locale, occurrence, await userClockHours(userId, locale));
  await run(
    `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'meeting',?,${NOTIFICATION_FIELD_VALUES})`,
    newId(),
    userId,
    `${{ meeting_invite: "Einladung", meeting_update: "Geändert", meeting_cancel: "Abgesagt" }[subtype]}: ${m.title}`,
    meetingHash(m.id),
    ...notificationFields({ actorId: change.by?.id ?? null, subtype, params: { meeting: m.title, when, ...(change.kind === "poll" ? {} : whenParams(m, occurrence)) } }),
  );
}

// Tells the attendees: in-app for members (not the one who acted), and by
// e-mail with the calendar file to everyone with an address. `only`: these
// attendees alone (new ones, removed ones).
export async function announceMeeting(m: MeetingRow, change: Change, only?: AttendeeRow[]) {
  const organizer = await organizerName(m);
  const attendees = only ?? (await attendeesOf(m.id));
  const { guestUrl } = await import("./guests");
  const guest = change.kind === "cancel" || change.kind === "poll" ? null : await guestUrl(m);
  const room = await meetingRoomName(m.id);
  const { bookingOfMeeting, hostsOf } = await import("../appointments/store");
  const booking = attendees.length ? await bookingOfMeeting(m.id) : null;
  const hosts = booking ? await hostsOf(booking) : [];
  const visited = !!booking && !(change.kind === "update" && change.sameTime) && attendees.some((a) => a.email === booking.visitor.email);
  let mailed = 0;
  for (const a of attendees) {
    // Who booked it gets the booking's mails, in their language and zone;
    // what the member writes into the meeting stays theirs.
    if (booking && a.email === booking.visitor.email) {
      if (change.kind === "update" && change.sameTime) continue;
      const { mailVisitor, tellHost } = await import("../appointments/mails");
      const news = change.kind === "cancel" ? "cancelled" : change.kind === "update" ? "moved" : "confirmed";
      const by = { visitor: news === "confirmed" || !!change.visitor };
      if (await mailVisitor(booking, m, news, by)) mailed++;
      // Everyone it is with, a team's further members too.
      for (const id of hosts) await tellHost(booking, m, id, news, { ...by, actor: change.by });
      continue;
    }
    if (visited && a.user_id && hosts.includes(a.user_id)) continue;
    if (a.user_id && a.user_id !== change.by?.id) await notifyMember(m, a.user_id, change, change.occurrence);
    if (await mailTo(m, a, change, organizer, guest, room)) mailed++;
  }
  return mailed;
}

// ---- Minutes pages ----

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// The agenda and minutes page from its template: a link to the meeting,
// the agenda, who is invited, notes, decisions and action items (a task
// list – "Aufgaben übernehmen" makes records of them).
export async function minutesHtml(m: MeetingRow, start: number | null, locale: Locale = contentLocale()) {
  const tr = translate(locale);
  const people = [await organizerName(m), ...(await attendeesOf(m.id)).map((a) => (a.user_id ? a.name : a.name || tr("Gast", "Guest")))].filter(Boolean);
  const agenda = m.agenda
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);
  return [
    `<p><a href="/${meetingHash(m.id)}">${esc(tr("Zum Meeting", "Open the meeting"))}: ${esc(m.title)}</a> · ${esc(start === null ? "" : whenText(m, locale, start))}</p>`,
    `<h2>${esc(tr("Agenda", "Agenda"))}</h2>`,
    `<ol>${(agenda.length ? agenda : [""]).map((l) => `<li><p>${esc(l)}</p></li>`).join("")}</ol>`,
    `<h2>${esc(tr("Teilnehmende", "Participants"))}</h2>`,
    `<ul>${people.map((p) => `<li><p>${esc(p)}</p></li>`).join("")}</ul>`,
    `<h2>${esc(tr("Notizen", "Notes"))}</h2><p></p>`,
    `<h2>${esc(tr("Beschlüsse", "Decisions"))}</h2><ul><li><p></p></li></ul>`,
    `<h2>${esc(tr("Aufgaben", "Action items"))}</h2>`,
    `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p></p></li></ul>`,
  ].join("");
}
async function writeDocument(pageId: string, html: string) {
  const { htmlState } = await import("../document-server");
  await run("INSERT INTO documents(page_id,state,html) VALUES(?,?,?) ON CONFLICT(page_id) DO UPDATE SET state=excluded.state,html=excluded.html", pageId, htmlState(html), html);
}
// A page in the meeting's space, by this person (their rights apply).
async function newPage(user: Identity, m: MeetingRow, title: string, parentId: string | null) {
  const { command } = await import("../api");
  return ((await command(user, { action: "page.create", workspaceId: m.workspace_id, spaceId: m.space_id, ...(parentId ? { parentId } : {}), title, kind: "document" }, true)) as { id: string }).id;
}
// Members invited who cannot read the meeting's space get the page shared
// with them to edit (by the one who made it; skipped where they may not).
async function shareWithAttendees(user: Identity, m: MeetingRow, pageId: string) {
  const { command } = await import("../api");
  const { pageRole } = await import("../permissions");
  const page = await one<import("../types").Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!page) return;
  for (const a of await attendeesOf(m.id)) {
    if (!a.user_id) continue;
    const person = await one<{ id: string; name: string; email: string }>("SELECT id,name,email FROM users WHERE id=?", a.user_id);
    if (!person) continue;
    const them = { ...person, groups: [], isAdmin: false } as unknown as Identity;
    if (await pageRole(them, page)) continue;
    try {
      await command(user, { action: "grant.set", resourceId: pageId, userId: a.user_id, role: "editor" }, true);
    } catch {}
  }
}
// The minutes page of a single meeting, or the series page under which
// each occurrence gets its own (ensureOccurrencePage).
export async function createMinutes(user: Identity, m: MeetingRow) {
  if (!m.space_id) return null;
  const rule = ruleOf(m);
  const tr = translate(contentLocale());
  const title = rule ? tr(`${m.title} (Serie)`, `${m.title} (series)`) : m.title;
  const pageId = await newPage(user, m, title, null);
  const html = rule
    ? `<p><a href="/${meetingHash(m.id)}">${esc(tr("Zum Meeting", "Open the meeting"))}: ${esc(m.title)}</a></p><p>${esc(tr("Jeder Termin der Serie bekommt hier seine eigene Protokollseite, sobald er beginnt oder geöffnet wird.", "Every meeting of the series gets its own minutes page here once it starts or is opened."))}</p>`
    : await minutesHtml(m, localToMs(m.start_local, m.time_zone));
  await writeDocument(pageId, html);
  await run("UPDATE sched_meetings SET page_id=? WHERE id=?", pageId, m.id);
  await shareWithAttendees(user, m, pageId);
  return pageId;
}
// The page of one occurrence of a series, made when it is first needed
// (the occurrence starts – lib/scheduling/reminders.ts – or someone opens
// it). By the organiser (else the acting person); null without a space or
// series page.
export async function ensureOccurrencePage(m: MeetingRow, start: number, actor: Identity | null) {
  if (!ruleOf(m)) return m.page_id;
  const existing = await one<{ page_id: string | null }>("SELECT page_id FROM sched_occurrences WHERE meeting_id=? AND start_ms=?", m.id, start);
  if (existing?.page_id && (await one("SELECT 1 FROM pages WHERE id=? AND deleted_at IS NULL", existing.page_id))) return existing.page_id;
  if (!m.space_id || !m.page_id || !isOccurrence(timeOf(m), start)) return null;
  const parent = await one<{ deleted_at: string | null }>("SELECT deleted_at FROM pages WHERE id=?", m.page_id);
  if (!parent || parent.deleted_at) return null;
  const organizer = m.organizer_id ? await one<{ id: string; name: string; email: string; disabled: number }>("SELECT id,name,email,disabled FROM users WHERE id=?", m.organizer_id) : null;
  const by = organizer && !organizer.disabled ? ({ ...organizer, groups: [], isAdmin: false } as unknown as Identity) : actor;
  if (!by) return null;
  const date = msToLocal(start, m.time_zone).slice(0, 10);
  let pageId: string;
  try {
    pageId = await newPage(by, m, `${m.title} – ${date}`, m.page_id);
  } catch (e) {
    if (actor && by !== actor) pageId = await newPage(actor, m, `${m.title} – ${date}`, m.page_id);
    else throw e;
  }
  await writeDocument(pageId, await minutesHtml(m, start));
  await run(
    "INSERT INTO sched_occurrences(meeting_id,start_ms,page_id) VALUES(?,?,?) ON CONFLICT(meeting_id,start_ms) DO UPDATE SET page_id=excluded.page_id",
    m.id,
    start,
    pageId,
  );
  treeChanged(m.workspace_id);
  return pageId;
}

// ---- Commands ----

const uuid = z.uuid();
const local = z.string().refine(validLocal, "Ungültige Zeit.");
const zone = z.string().max(100).refine(validZone, "Ungültige Zeitzone.");
const emailInput = z.object({ email: z.email().max(254).transform((e) => e.toLowerCase()), name: z.string().trim().max(120).optional() });
const fields = {
  title: z.string().trim().min(1).max(LIMITS.title),
  agenda: z.string().max(LIMITS.agenda),
  start: local,
  timeZone: zone,
  duration: z.number().int().min(5).max(MAX_DURATION_MIN),
  rule: recurrenceSchema.nullable(),
  members: z.array(uuid).max(LIMITS.members),
  emails: z.array(emailInput).max(LIMITS.emails),
  // Below 0 only the morning of a whole day (ALL_DAY_REMIND).
  remindMin: z.union([z.number().int().min(0).max(7 * 24 * 60), z.literal(ALL_DAY_REMIND.morning)]),
};
export const createInput = z.object({
  workspaceId: uuid,
  spaceId: uuid.nullable().optional(),
  title: fields.title,
  agenda: fields.agenda.optional(),
  start: fields.start,
  timeZone: fields.timeZone,
  duration: fields.duration,
  // The whole day of `start` (#1901); not for a poll.
  allDay: z.boolean().optional(),
  rule: fields.rule.optional(),
  members: fields.members.optional(),
  emails: fields.emails.optional(),
  remindMin: fields.remindMin.optional(),
  // Proposed times (local, in timeZone): the meeting waits for the vote.
  poll: z.array(local).min(2).max(LIMITS.slots).optional(),
  // Made from a calendar view: a record for it there.
  calendar: z.object({ pageId: uuid, viewId: z.string().min(1).max(100) }).optional(),
  guestLink: z.boolean().optional(),
  // A meeting room for its times (#1472, lib/rooms/book.ts).
  room: roomInput.nullable().optional(),
});
export const updateInput = z.object({
  meetingId: uuid,
  title: fields.title.optional(),
  agenda: fields.agenda.optional(),
  start: fields.start.optional(),
  timeZone: fields.timeZone.optional(),
  duration: fields.duration.optional(),
  allDay: z.boolean().optional(),
  rule: fields.rule.optional(),
  members: fields.members.optional(),
  emails: fields.emails.optional(),
  remindMin: fields.remindMin.optional(),
  // null gives the room back; left out, it follows the meeting's time.
  room: roomInput.nullable().optional(),
});

async function checkMembers(workspaceId: string, ids: readonly string[]) {
  const unique = [...new Set(ids)];
  const found: { id: string; name: string }[] = [];
  for (const userId of unique) {
    const row = await one<{ id: string; name: string }>(
      "SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id=? AND u.disabled=0 AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=m.user_id)",
      workspaceId,
      userId,
    );
    if (!row) fail(400, TEXTS.members);
    found.push(row!);
  }
  return found;
}
function checkTime(start: string, timeZone: string, rule: Recurrence | null | undefined, now: number) {
  // A meeting may be entered after it happened (a day back), not years.
  if (!rule && localToMs(start, timeZone) < now - 2 * DAY) fail(400, TEXTS.past);
}
async function insertAttendees(meetingId: string, people: { id: string; name: string }[], emails: { email: string; name?: string }[], now: number) {
  for (const p of people)
    await run("INSERT INTO sched_attendees(id,meeting_id,user_id,email,name,response,nonce,created_at) VALUES(?,?,?,NULL,?,'needs',?,?) ON CONFLICT DO NOTHING", newId(), meetingId, p.id, p.name.slice(0, 200), nonce(), now);
  for (const e of emails)
    await run("INSERT INTO sched_attendees(id,meeting_id,user_id,email,name,response,nonce,created_at) VALUES(?,?,NULL,?,?,'needs',?,?) ON CONFLICT DO NOTHING", newId(), meetingId, e.email, (e.name ?? "").slice(0, 120), nonce(), now);
}
// A whole day: from 00:00 of the start's day, whatever time came with it.
const wholeDay = (t: MeetingTime): MeetingTime => (t.all_day ? { ...t, start_local: `${t.start_local.slice(0, 10)}T00:00`, duration_min: MAX_DURATION_MIN, all_day: 1 } : { ...t, all_day: 0 });
// The reminder as it is kept: a whole day has its own times of day (another
// value, e.g. an older app's ten minutes, means none), a time never those.
const reminder = (allDay: boolean, wanted: number) => (allDay ? ((ALL_DAY_REMIND_CHOICES as readonly number[]).includes(wanted) ? wanted : 0) : Math.max(0, wanted));
const startsAndEnds = (t: MeetingTime) => ({ starts_at: localToMs(t.start_local, t.time_zone), ends_at: seriesEndMs(t) });

export async function createMeeting(user: Identity, input: unknown, now = Date.now(), booking?: BookingMeeting) {
  const b = createInput.parse(input);
  if (user.apiScope === "read") fail(403, "Dieses API-Token darf nur lesen.");
  const role = await fullMember(user, b.workspaceId);
  if (!role) fail(403, "Keine Berechtigung für diesen Arbeitsbereich.");
  await requireModuleIn("scheduling", b.workspaceId);
  // Viewers answer and join, but plan nothing; what a visitor books with
  // them (lib/appointments/book.ts) is not their planning.
  if (role === "viewer" && !booking) fail(403, TEXTS.readers);
  const rule = b.poll ? null : (b.rule ?? null);
  const time = wholeDay({ start_local: b.poll ? [...b.poll].sort()[0] : b.start, time_zone: b.timeZone, duration_min: b.duration, all_day: !b.poll && !!b.allDay, rrule: rule });
  const start = time.start_local;
  checkTime(start, b.timeZone, rule, now);
  const people = (await checkMembers(b.workspaceId, b.members ?? [])).filter((p) => p.id !== user.id);
  const emails = [...new Map((b.emails ?? []).map((e) => [e.email, e])).values()];
  if (emails.length && !mailConfig()) fail(400, TEXTS.smtp);
  if (people.length + emails.length && !booking) requireAllowed(`meeting-invites:${user.id}`, 200, 3_600_000);
  if (b.spaceId) {
    const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=?", b.spaceId, b.workspaceId);
    const role = space ? await spaceRole(user, space) : null;
    if (role !== "owner" && role !== "editor") fail(403, TEXTS.space);
  }
  const id = newId();
  const { starts_at, ends_at } = startsAndEnds(time);
  const host = new URL(base()).hostname || "flowplan";
  await run(
    "INSERT INTO sched_meetings(id,workspace_id,space_id,organizer_id,title,agenda,start_local,time_zone,duration_min,all_day,rrule,starts_at,ends_at,uid,sequence,status,remind_min,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)",
    id,
    b.workspaceId,
    b.spaceId ?? null,
    user.id,
    b.title,
    b.agenda ?? "",
    start,
    b.timeZone,
    time.duration_min,
    time.all_day ? 1 : 0,
    rule ? JSON.stringify(rule) : null,
    starts_at,
    ends_at,
    `${id}@${host}`,
    b.poll ? "poll" : "scheduled",
    reminder(!!time.all_day, b.remindMin ?? (time.all_day ? 0 : 10)),
    now,
    now,
  );
  await insertAttendees(id, people, emails, now);
  if (b.poll) {
    let position = 0;
    for (const slot of [...new Set(b.poll)].sort())
      await run("INSERT INTO sched_poll_slots(id,meeting_id,start_local,starts_at,position) VALUES(?,?,?,?,?)", newId(), id, slot, localToMs(slot, b.timeZone), position++);
  }
  let m = (await meetingRow(id))!;
  if (b.room) await setMeetingRoom(user, m, b.room, now);
  if (b.spaceId) await createMinutes(user, m);
  if (b.calendar) await calendarRecord(user, m, b.calendar).catch(() => null);
  if (booking) {
    await booking.attach(m);
    await run("UPDATE sched_attendees SET response='accepted',responded_at=? WHERE meeting_id=?", now, id);
  }
  if (booking ? booking.call : !time.all_day && (b.guestLink || emails.length)) {
    const { enableGuestLink } = await import("./guests");
    if (!(await moduleOffIn("guestlinks", b.workspaceId)) && !(await moduleOffIn("calls", b.workspaceId))) await enableGuestLink(user, (await meetingRow(id))!, now);
  }
  m = (await meetingRow(id))!;
  await announceMeeting(m, { kind: b.poll ? "poll" : "invite", by: user });
  // A booking's title has the visitor's name: not for the log, which stays.
  await audit(user.id, "scheduling.create", id, booking ? "" : b.title.slice(0, 120));
  return await meetingView(user, m, now);
}

const recordDates = (m: MeetingRow, start: string, end?: string) =>
  m.all_day
    ? { [start]: m.start_local.slice(0, 10), ...(end ? { [end]: "" } : {}) }
    : { [start]: new Date(m.starts_at).toISOString(), ...(end ? { [end]: new Date(m.starts_at + m.duration_min * 60_000).toISOString() } : {}) };
// A record in the calendar view the meeting was made from: its title and
// the meeting's first start and end in the view's date properties.
async function calendarRecord(user: Identity, m: MeetingRow, calendar: { pageId: string; viewId: string }) {
  const db = await one<{ fields: string; views: string }>("SELECT d.fields,d.views FROM databases d JOIN pages p ON p.id=d.page_id WHERE d.page_id=? AND p.workspace_id=?", calendar.pageId, m.workspace_id);
  if (!db) return null;
  const { scheduleFields } = await import("../database-timeline");
  const fieldsList = JSON.parse(db.fields) as import("../types").Field[];
  const view = (JSON.parse(db.views) as import("../types").View[]).find((v) => v.id === calendar.viewId);
  if (!view) return null;
  const { start, end, computed } = scheduleFields(fieldsList, view);
  // A calendar placed by a formula (#1385) takes no records with a date.
  if (!start || computed) return null;
  const cells: Record<string, unknown> = { [fieldsList[0]?.id || "title"]: m.title, ...recordDates(m, start.id, end?.id) };
  const { command } = await import("../api");
  const rowId = newId();
  await command(user, { action: "row.create", pageId: calendar.pageId, rowId, cells, timeZone: m.time_zone }, true);
  await run("UPDATE sched_meetings SET db_page_id=?,row_id=? WHERE id=?", calendar.pageId, rowId, m.id);
  return rowId;
}
async function moveCalendarRecord(user: Identity, m: MeetingRow) {
  if (!m.db_page_id || !m.row_id) return;
  const row = await one<{ version: number; cells: string }>("SELECT version,cells FROM rows WHERE id=? AND page_id=?", m.row_id, m.db_page_id);
  const db = await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", m.db_page_id);
  if (!row || !db) return;
  const { scheduleFields } = await import("../database-timeline");
  const fieldsList = JSON.parse(db.fields) as import("../types").Field[];
  const view = (JSON.parse(db.views) as import("../types").View[]).find((v) => v.type === "calendar");
  if (!view) return;
  const { start, end, computed } = scheduleFields(fieldsList, view);
  if (!start || computed) return;
  const cells: Record<string, unknown> = { [fieldsList[0]?.id || "title"]: m.title, ...recordDates(m, start.id, end?.id) };
  const { command } = await import("../api");
  try {
    await command(user, { action: "row.update", pageId: m.db_page_id, rowId: m.row_id, version: row.version, cells }, true);
  } catch {}
}

export async function updateMeeting(user: Identity, input: unknown, now = Date.now(), visitor?: ByVisitor) {
  const b = updateInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId, true);
  await requireModuleIn("scheduling", m.workspace_id);
  const rule = b.rule !== undefined ? b.rule : ruleOf(m);
  // Without `allDay` (an older app) another length gives it a time again.
  const time = wholeDay({ start_local: b.start ?? m.start_local, time_zone: b.timeZone ?? m.time_zone, duration_min: b.duration ?? m.duration_min, all_day: b.allDay ?? (!!m.all_day && (b.duration ?? MAX_DURATION_MIN) === MAX_DURATION_MIN), rrule: rule });
  const { bookingOfMeeting } = await import("../appointments/store");
  if (time.all_day && (await bookingOfMeeting(m.id))) fail(400, TEXTS.allDayBooking);
  const timeChanged = time.start_local !== m.start_local || time.time_zone !== m.time_zone || time.duration_min !== m.duration_min || time.all_day !== Number(m.all_day) || JSON.stringify(rule) !== JSON.stringify(ruleOf(m));
  if (timeChanged) checkTime(time.start_local, time.time_zone, rule, now);
  let shown = timeChanged || (b.title !== undefined && b.title !== m.title) || (b.agenda !== undefined && b.agenda !== m.agenda);
  // Who goes and who comes.
  const before = await attendeesOf(m.id);
  let removed: AttendeeRow[] = [];
  let added: AttendeeRow[] = [];
  if (b.members !== undefined || b.emails !== undefined) {
    const people = b.members !== undefined ? (await checkMembers(m.workspace_id, b.members)).filter((p) => p.id !== m.organizer_id) : null;
    const emails = b.emails !== undefined ? [...new Map(b.emails.map((e) => [e.email, e])).values()] : null;
    if (emails && emails.some((e) => !before.some((a) => a.email === e.email)) && !mailConfig()) fail(400, TEXTS.smtp);
    removed = before.filter((a) => (a.user_id ? people && !people.some((p) => p.id === a.user_id) : emails && !emails.some((e) => e.email === a.email)));
    const newPeople = (people ?? []).filter((p) => !before.some((a) => a.user_id === p.id));
    const newEmails = (emails ?? []).filter((e) => !before.some((a) => a.email === e.email));
    if (newPeople.length + newEmails.length) requireAllowed(`meeting-invites:${user.id}`, 200, 3_600_000);
    await insertAttendees(m.id, newPeople, newEmails, now);
    const after = await attendeesOf(m.id);
    added = after.filter((a) => !before.some((x) => x.id === a.id));
  }
  const { starts_at, ends_at } = startsAndEnds(time);
  // Another room is news to those invited as well.
  if (b.room !== undefined && (b.room?.id ?? null) !== ((await meetingRoom(user, m.id, now))?.id ?? null)) shown = true;
  await run(
    "UPDATE sched_meetings SET title=?,agenda=?,start_local=?,time_zone=?,duration_min=?,all_day=?,rrule=?,starts_at=?,ends_at=?,remind_min=?,sequence=sequence+?,updated_at=? WHERE id=?",
    b.title ?? m.title,
    b.agenda ?? m.agenda,
    time.start_local,
    time.time_zone,
    time.duration_min,
    time.all_day ? 1 : 0,
    rule ? JSON.stringify(rule) : null,
    starts_at,
    ends_at,
    // Left out it stays, except where a whole day becomes a time or back.
    reminder(!!time.all_day, b.remindMin ?? (!!time.all_day === !!m.all_day ? m.remind_min : 0)),
    shown || removed.length ? 1 : 0,
    now,
    m.id,
  );
  // A whole day has no call: the guest link and who waited behind it go.
  if (time.all_day && m.guest_nonce) {
    await run("UPDATE sched_meetings SET guest_nonce=NULL,guest_share=NULL WHERE id=?", m.id);
    await (await import("./guests")).dropGuests(m.id);
  }
  // A new time asks everyone again.
  if (timeChanged) await run("UPDATE sched_attendees SET response='needs',responded_at=NULL WHERE meeting_id=?", m.id);
  const next = (await meetingRow(m.id))!;
  if (b.room !== undefined || timeChanged) await setMeetingRoom(user, next, b.room, now);
  const booked = await bookingOfMeeting(m.id);
  const events = await import("../appointments/events");
  if (timeChanged) {
    await events.bookingMoved(m.id, starts_at, starts_at + time.duration_min * 60_000, now, visitor?.reason ?? "");
    // Who booked it is not asked again: they move or cancel it themselves.
    if (booked) await run("UPDATE sched_attendees SET response='accepted' WHERE meeting_id=? AND email=?", m.id, booked.visitor.email);
  }
  if (removed.length) {
    await announceMeeting(next, { kind: "cancel", by: user }, removed);
    // One of several members of a team taken off it (#1656).
    if (booked) for (const a of removed) if (a.user_id) await events.bookingLeft(booked.id, a.user_id);
    if (booked && removed.some((a) => a.email === booked.visitor.email)) await events.bookingCancelled(m.id, now, "");
    for (const a of removed) await run("DELETE FROM sched_attendees WHERE id=?", a.id);
  }
  if (next.status === "scheduled") {
    if (added.length) await announceMeeting(next, { kind: "invite", by: user }, added);
    if (shown) await announceMeeting(next, { kind: "update", by: user, visitor: !!visitor, sameTime: !timeChanged }, (await attendeesOf(m.id)).filter((a) => !added.some((x) => x.id === a.id)));
    if (timeChanged || b.title !== undefined) await moveCalendarRecord(user, next);
  } else if (added.length) await announceMeeting(next, { kind: "poll", by: user }, added);
  await audit(user.id, "scheduling.update", m.id, [timeChanged ? "time" : "", added.length ? `+${added.length}` : "", removed.length ? `-${removed.length}` : ""].filter(Boolean).join(" "));
  return await meetingView(user, next, now);
}

export const cancelInput = z.object({ meetingId: uuid, occurrence: z.number().int().positive().optional() });
// The whole meeting (CANCEL to everyone, then it is deleted with its
// invited addresses), or one occurrence of a series (skipped in the rule,
// CANCEL with its RECURRENCE-ID). Minutes pages stay.
export async function cancelMeeting(user: Identity, input: unknown, now = Date.now(), visitor?: ByVisitor) {
  const b = cancelInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId, true);
  if (b.occurrence !== undefined) {
    const rule = ruleOf(m);
    if (!rule) fail(400, TEXTS.series);
    if (!isOccurrence(timeOf(m), b.occurrence)) fail(400, TEXTS.occurrence);
    const day = msToLocal(b.occurrence, m.time_zone).slice(0, 10);
    const exclude = [...new Set([...(rule!.exclude ?? []), day])].sort().slice(-200);
    const nextRule = { ...rule!, exclude };
    await run("UPDATE sched_meetings SET rrule=?,ends_at=?,sequence=sequence+1,updated_at=? WHERE id=?", JSON.stringify(nextRule), seriesEndMs({ ...timeOf(m), rrule: nextRule }), now, m.id);
    await run("INSERT INTO sched_occurrences(meeting_id,start_ms,cancelled) VALUES(?,?,1) ON CONFLICT(meeting_id,start_ms) DO UPDATE SET cancelled=1", m.id, b.occurrence);
    const next = (await meetingRow(m.id))!;
    await setMeetingRoom(user, next, undefined, now);
    await announceMeeting(next, { kind: "cancel", occurrence: b.occurrence, by: user });
    await audit(user.id, "scheduling.cancel", m.id, day);
    return { ok: true, meeting: await meetingView(user, next, now) };
  }
  await run("UPDATE sched_meetings SET sequence=sequence+1 WHERE id=?", m.id);
  const last = (await meetingRow(m.id))!;
  if (visitor) await run("UPDATE appt_visitors SET reason=? WHERE booking_id=(SELECT id FROM appt_bookings WHERE meeting_id=?)", visitor.reason, m.id);
  if (last.status === "scheduled") await announceMeeting(last, { kind: "cancel", by: user, visitor: !!visitor });
  else for (const a of await attendeesOf(m.id)) if (a.user_id && a.user_id !== user.id) await notifyMember(last, a.user_id, { kind: "cancel", by: user });
  if (m.db_page_id && m.row_id) {
    const { command } = await import("../api");
    try {
      await command(user, { action: "row.delete", pageId: m.db_page_id, rowId: m.row_id }, true);
    } catch {}
  }
  // The call ends for its guests; the meeting with everything about it goes.
  const { dropGuests } = await import("./guests");
  await dropGuests(m.id);
  await leaveRoom(m.id);
  await (await import("../appointments/events")).bookingCancelled(m.id, now, visitor?.reason ?? "");
  await run("DELETE FROM sched_meetings WHERE id=?", m.id);
  await audit(user.id, "scheduling.cancel", m.id, "all");
  return { ok: true };
}

export const respondInput = z.object({ meetingId: uuid, response: z.enum(["accepted", "declined", "tentative"]) });
export async function respondMeeting(user: Identity, input: unknown, now = Date.now()) {
  const b = respondInput.parse(input);
  const { m, access } = await requireMeeting(user, b.meetingId);
  if (!access.attendee) fail(403, TEXTS.notInvited);
  await run("UPDATE sched_attendees SET response=?,responded_at=? WHERE id=?", b.response, now, access.attendee!.id);
  return await meetingView(user, m, now);
}
// An invited address answers through its link (lib/scheduling/public.ts).
export async function respondByToken(meeting: MeetingRow, attendee: AttendeeRow, response: Response, now = Date.now()) {
  await run("UPDATE sched_attendees SET response=?,responded_at=? WHERE id=?", response, now, attendee.id);
}

// The opened minutes page of an occurrence (made when missing).
export const minutesInput = z.object({ meetingId: uuid, occurrence: z.number().int().positive().optional() });
export async function openMinutes(user: Identity, input: unknown) {
  const b = minutesInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId);
  if (!ruleOf(m)) return { pageId: m.page_id };
  const start = b.occurrence ?? nextOccurrence(timeOf(m), Date.now());
  if (start === null || start === undefined) return { pageId: m.page_id };
  return { pageId: await ensureOccurrencePage(m, start, user) };
}

// Action items of a minutes page (its open tasks) as records of a database
// the person may add to – each task once (sched_actions).
export const actionsInput = z.object({ meetingId: uuid, pageId: uuid, databaseId: uuid });
export async function takeActionItems(user: Identity, input: unknown) {
  const b = actionsInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId);
  const own = b.pageId === m.page_id || !!(await one("SELECT 1 FROM sched_occurrences WHERE meeting_id=? AND page_id=?", m.id, b.pageId));
  if (!own) fail(404, "Seite nicht gefunden.");
  const { requirePage } = await import("../permissions");
  const { requireUnlocked } = await import("../journal-extras");
  await requireUnlocked(user, await requirePage(user, b.pageId));
  const { indexPageTasks, taskKey } = await import("../doc-tasks");
  await indexPageTasks(b.pageId, false);
  const tasks = await all<{ text: string; assignee: string | null; due: string | null }>("SELECT text,assignee,due FROM doc_tasks WHERE page_id=? AND row_id='' AND checked=0 ORDER BY idx", b.pageId);
  const { captureRecord } = await import("../capture");
  const created: { text: string; rowId: string }[] = [];
  for (const task of tasks) {
    const text = task.text.trim();
    if (!text) continue;
    const key = taskKey(text);
    if (await one("SELECT 1 FROM sched_actions WHERE page_id=? AND task_key=?", b.pageId, key)) continue;
    const record = await captureRecord(user, { pageId: b.databaseId, title: text.slice(0, 300), article: `<p><a href="/${meetingHash(m.id)}">${esc(m.title)}</a></p>` });
    await run("INSERT INTO sched_actions(meeting_id,page_id,task_key,record_page,row_id,created_by,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING", m.id, b.pageId, key, b.databaseId, record.rowId, user.id, Date.now());
    created.push({ text, rowId: record.rowId });
  }
  return { created };
}

// "Nicht in die Terminsuche" (Settings → Profile): busy times stay private.
export const freeBusyInput = z.object({ off: z.boolean() });
export async function setFreeBusyOff(user: Identity, input: unknown) {
  const b = freeBusyInput.parse(input);
  await run("UPDATE users SET freebusy_off=? WHERE id=?", b.off ? 1 : 0, user.id);
  return { off: b.off };
}

// ---- Views ----

export type AttendeeView = { id: string; userId: string | null; name: string; email?: string; response: Response; external: boolean };
export type MeetingView = {
  id: string;
  workspaceId: string;
  spaceId: string | null;
  title: string;
  agenda: string;
  start: string;
  timeZone: string;
  duration: number;
  allDay: boolean;
  rule: Recurrence | null;
  startsAt: number;
  endsAt: number | null;
  status: "scheduled" | "poll";
  organizer: { id: string; name: string } | null;
  attendees: AttendeeView[];
  me: { organizer: boolean; moderator: boolean; attendee: string | null; response: Response | null };
  pageId: string | null;
  calendar: { pageId: string; rowId: string } | null;
  next: number | null;
  running: boolean;
  // Its call runs now – people are in it (#1126), also past the planned end.
  callRunning: boolean;
  remindMin: number;
  link: string;
  calls: boolean;
  guestLinks: boolean;
  guest: { url: string; share: string | null } | null;
  poll: { id: string; start: string; startsAt: number; yes: number; maybe: number; no: number; mine: string | null }[] | null;
  waiting: { id: string; name: string; since: number; state: string }[];
  // Its meeting room (#1472, lib/rooms/).
  room: EventRoom | null;
  // Booked on a booking page (#1655): what the visitor told, for the member
  // or members it was booked with only.
  booking: BookingInfo | null;
};
export async function meetingView(user: Identity, m: MeetingRow, now = Date.now()): Promise<MeetingView> {
  const access = (await meetingAccess(user, m)) ?? { organizer: false, moderator: false, attendee: undefined };
  const attendees = await attendeesOf(m.id);
  const organizer = m.organizer_id ? await one<{ id: string; name: string }>("SELECT id,name FROM users WHERE id=?", m.organizer_id) : null;
  const time = timeOf(m);
  const next = m.status === "scheduled" ? nextOccurrence(time, now) : null;
  const callsOn = !m.all_day && !(await moduleOffIn("calls", m.workspace_id));
  const guestLinksOn = callsOn && !(await moduleOffIn("guestlinks", m.workspace_id));
  const { guestUrl, waitingGuests } = await import("./guests");
  let poll: MeetingView["poll"] = null;
  if (m.status === "poll") {
    const slots = await all<{ id: string; start_local: string; starts_at: number }>("SELECT id,start_local,starts_at FROM sched_poll_slots WHERE meeting_id=? ORDER BY position,starts_at", m.id);
    poll = [];
    for (const s of slots) {
      const votes = await all<{ vote: string; attendee_id: string }>("SELECT vote,attendee_id FROM sched_poll_votes WHERE slot_id=?", s.id);
      poll.push({
        id: s.id,
        start: s.start_local,
        startsAt: Number(s.starts_at),
        yes: votes.filter((v) => v.vote === "yes").length,
        maybe: votes.filter((v) => v.vote === "maybe").length,
        no: votes.filter((v) => v.vote === "no").length,
        mine: access.attendee ? (votes.find((v) => v.attendee_id === access.attendee!.id)?.vote ?? null) : null,
      });
    }
  }
  return {
    id: m.id,
    workspaceId: m.workspace_id,
    spaceId: m.space_id,
    title: m.title,
    agenda: m.agenda,
    start: m.start_local,
    timeZone: m.time_zone,
    duration: m.duration_min,
    allDay: !!m.all_day,
    rule: ruleOf(m),
    startsAt: Number(m.starts_at),
    endsAt: m.ends_at === null ? null : Number(m.ends_at),
    status: m.status,
    organizer: organizer ?? null,
    // Addresses only for moderators; members see who is invited by name.
    attendees: attendees.map((a) => ({
      id: a.id,
      userId: a.user_id,
      name: a.name || (a.user_id ? "" : access.moderator ? (a.email ?? "") : ""),
      ...(access.moderator && a.email ? { email: a.email } : {}),
      response: a.response,
      external: !a.user_id,
    })),
    me: { organizer: access.organizer, moderator: access.moderator, attendee: access.attendee?.id ?? null, response: access.attendee?.response ?? null },
    pageId: m.page_id,
    calendar: m.db_page_id && m.row_id ? { pageId: m.db_page_id, rowId: m.row_id } : null,
    next,
    running: !m.all_day && runningAt(time, next, now),
    callRunning: callsOn && m.status === "scheduled" && !!(await (await import("../calls/store")).runningCall({ kind: "meeting", id: m.id })),
    remindMin: m.remind_min,
    link: meetingLink(m.id),
    calls: callsOn,
    guestLinks: guestLinksOn,
    guest: access.moderator && guestLinksOn ? await guestUrl(m).then((url) => (url ? { url, share: m.guest_share } : null)) : null,
    poll,
    waiting: access.moderator ? await waitingGuests(m.id) : [],
    room: await meetingRoom(user, m.id, now),
    booking: await bookingInfo(user, m.id),
  };
}
// `place`: where it takes place (lib/appointments/config.ts).
export type BookingInfo = { type: string; place: Place; name: string; email: string; timeZone: string; answers: { label: string; value: string }[]; reason: string; id: string; question: CalendarQuestion | null; team?: BookingTeam };
// A team's booking (#1656): who has it, and whom it could be handed to.
export type BookingTeam = { name: string; hosts: { id: string; name: string }[]; others: { id: string; name: string }[] };
async function bookingInfo(user: Identity, meetingId: string): Promise<BookingInfo | null> {
  const { answersOf, bookingOfMeeting, hostsOf, placeOf } = await import("../appointments/store");
  const b = await bookingOfMeeting(meetingId);
  if (!b || !(await hostsOf(b)).includes(user.id)) return null;
  // Its event in the member's calendar was deleted or moved there (#1666).
  const { questionOf } = await import("../appointments/calendar-events");
  return { type: b.type_name, place: placeOf(b), name: b.visitor.name, email: b.visitor.email, timeZone: b.visitor.time_zone, answers: answersOf(b.visitor).map(({ label, value }) => ({ label, value })), reason: b.visitor.reason, id: b.id, question: await questionOf(b.id, user.id), ...(b.team_id ? { team: (await (await import("../appointments/hosts")).teamOf(b))! } : {}) };
}

// `people`: who takes part – the organiser and everyone invited who did
// not decline; `call`: its call runs now (the meetings page offers "Join");
// `callRunning` (#1126): this occurrence is the one the running call
// belongs to (callOccurrence) – it stays listed, "Läuft" with "Beitreten",
// while people are in the call, also past its planned end.
export type MeetingListItem = {
  id: string;
  title: string;
  start: number;
  end: number;
  timeZone: string;
  status: "scheduled" | "poll";
  series: boolean;
  response: Response | null;
  organizer: boolean;
  people: number;
  call: boolean;
  callRunning: boolean;
  // A whole-day meeting (#1901): the day it is on, the same for everyone.
  allDay?: true;
  day?: string;
  // Its record in a database's calendar: "Alle Kalender" shows it once.
  calendar?: { pageId: string; rowId: string };
};
// The occurrence a running call belongs to (#1126): the one going on now,
// else the nearest one – one that ended a while ago (the call ran longer)
// or one about to begin (the call started early). Pure (tests).
const CALL_SEARCH_MS = 7 * DAY;
export function callOccurrence(time: MeetingTime, now: number): number | null {
  const length = time.duration_min * 60_000;
  let best: number | null = null,
    distance = Infinity;
  for (const start of occurrenceStarts(time, now - CALL_SEARCH_MS, now + CALL_SEARCH_MS, 200)) {
    const d = start > now ? start - now : now < start + length ? 0 : now - (start + length);
    if (d < distance) (best = start), (distance = d);
  }
  return best;
}
// The meetings this person sees (organiser, invited or moderator) in a
// workspace, one item per occurrence in [from, to) – and the polls.
export const listInput = z.object({ workspaceId: uuid, from: z.number().int(), to: z.number().int() }).refine((b) => b.to > b.from && b.to - b.from <= 400 * DAY, "Zeitraum zu groß.");
// A meeting whose planned end lies before `from` is listed too while its
// call runs (#1126) – with the occurrence the call belongs to.
export async function listMeetings(user: Identity, input: unknown, now = Date.now()) {
  const b = listInput.parse(input);
  if (!(await fullMember(user, b.workspaceId))) fail(403, "Keine Berechtigung für diesen Arbeitsbereich.");
  const rows = await all<MeetingRow>(
    `SELECT * FROM sched_meetings WHERE workspace_id=? AND (status='poll' OR (starts_at<? AND (ends_at IS NULL OR ends_at>?))
       OR (status='scheduled' AND id IN (SELECT context_id FROM calls WHERE context_kind='meeting' AND workspace_id=?))) ORDER BY starts_at LIMIT 2000`,
    b.workspaceId,
    b.to,
    b.from,
    b.workspaceId,
  );
  const items: MeetingListItem[] = [];
  const { runningCall } = await import("../calls/store");
  const calls = !(await moduleOffIn("calls", b.workspaceId));
  for (const m of rows) {
    const access = await meetingAccess(user, m);
    if (!access) continue;
    const response = access.organizer ? "accepted" : (access.attendee?.response ?? null);
    const invited = await one<{ n: number }>("SELECT COUNT(*) n FROM sched_attendees WHERE meeting_id=? AND response<>'declined'", m.id);
    const people = Number(invited?.n) + (m.organizer_id ? 1 : 0);
    if (m.status === "poll") {
      items.push({ id: m.id, title: m.title, start: Number(m.starts_at), end: Number(m.starts_at) + m.duration_min * 60_000, timeZone: m.time_zone, status: "poll", series: false, response, organizer: access.organizer, people, call: false, callRunning: false });
      continue;
    }
    const call = calls && !m.all_day && !!(await runningCall({ kind: "meeting", id: m.id }));
    const time = timeOf(m);
    const starts = occurrenceStarts(time, b.from, b.to, 400);
    // The occurrence of the running call, also when it ended before `from`.
    const running = call ? callOccurrence(time, now) : null;
    if (running !== null && running < b.to && !starts.includes(running)) starts.push(running);
    for (const start of starts)
      items.push({ id: m.id, title: m.title, start, end: occurrenceEnd(time, start), timeZone: m.time_zone, status: "scheduled", series: !!m.rrule, response, organizer: access.organizer, people, call, callRunning: start === running, ...(m.all_day ? { allDay: true as const, day: msToLocal(start, m.time_zone).slice(0, 10) } : {}), ...(m.db_page_id && m.row_id ? { calendar: { pageId: m.db_page_id, rowId: m.row_id } } : {}) });
  }
  items.sort((x, y) => x.start - y.start);
  return { meetings: items.slice(0, 2000) };
}

// ---- Status for the chat's presence ("im Meeting") ----

// Whether the person is in a running meeting now: an occurrence of a
// meeting they organise or accepted is going on. The chat's presence
// (#951) reads this – only that, never which meeting or its title, goes to
// others. `until`: when the occurrence ends.
export async function meetingStatusFor(userId: string, now = Date.now()): Promise<{ status: "meeting"; until: number; meetingId: string } | null> {
  const rows = await all<MeetingRow>(
    `SELECT m.* FROM sched_meetings m WHERE m.status='scheduled' AND m.all_day=0 AND m.starts_at<=? AND (m.ends_at IS NULL OR m.ends_at>?)
       AND (m.organizer_id=? OR EXISTS(SELECT 1 FROM sched_attendees a WHERE a.meeting_id=m.id AND a.user_id=? AND a.response IN ('accepted','tentative')))
     LIMIT 200`,
    now,
    now,
    userId,
    userId,
  );
  for (const m of rows) {
    const [start] = occurrenceStarts(timeOf(m), now, now + 1, 1);
    if (start !== undefined) return { status: "meeting", until: start + m.duration_min * 60_000, meetingId: m.id };
  }
  return null;
}

// ---- Housekeeping ----

// Invited addresses of meetings whose last occurrence ended more than
// KEEP_ADDRESSES_MS ago are forgotten (their answers with them).
export async function purgeEnded(now = Date.now()) {
  return (await run("DELETE FROM sched_attendees WHERE user_id IS NULL AND meeting_id IN (SELECT id FROM sched_meetings WHERE ends_at IS NOT NULL AND ends_at<?)", now - KEEP_ADDRESSES_MS)).changes;
}

// The person's data export (GET /api/export): the meetings of the
// workspace they organise, are invited to or moderate, as they see them.
export async function exportMeetings(user: Identity, workspaceId: string) {
  const out: MeetingView[] = [];
  for (const m of await all<MeetingRow>("SELECT * FROM sched_meetings WHERE workspace_id=? ORDER BY starts_at LIMIT 5000", workspaceId))
    if (await meetingAccess(user, m)) out.push(await meetingView(user, m));
  return out;
}
