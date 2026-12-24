// Scheduled meetings (#953, epic #956): an appointment in the calendar with
// a join link (the call context "meeting", modules/calls/call-context.ts),
// invitations by e-mail with an iCalendar file, answers, a reminder, an
// agenda and minutes page from a template, series, a time poll and guest
// links (modules/calls/guests.ts). The feature switch "scheduling" is off
// until a workspace's owners switch it on (OPT_IN_MODULES); guest links
// have their own, "guestlinks".
//
// Who sees a meeting: its organiser, the members invited and its
// moderators – the organiser and whoever may edit the space the meeting
// lives in (without a space: the workspace's owners and editors).
// Moderators change and cancel it, admit guests and create guest links.
// Invited addresses (people without an account) are kept only while the
// meeting exists and at most 30 days after its last occurrence ended
// (purgeEnded); they answer through signed links (modules/calls/tokens.ts).
//
// Times: modules/shared/time.ts; iCalendar: modules/calls/ics.ts. The
// organiser in the calendar file is the instance's sender address with the
// organiser's name – people's own addresses never go to someone else.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { and, asc, eq, inArray, isNotNull, isNull, lt, ne, notExists, sql } from "drizzle-orm";
import { all, audit, id as newId, one, run } from "@/modules/platform/db";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { changes, orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { docTasksTable } from "@/modules/platform/db-schema/doc-tasks";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { schedAttendeesTable } from "@/modules/platform/db-schema/sched-attendees";
import { schedMeetingsTable } from "@/modules/platform/db-schema/sched-meetings";
import { schedOccurrencesTable } from "@/modules/platform/db-schema/sched-occurrences";
import { schedPollSlotsTable } from "@/modules/platform/db-schema/sched-poll-slots";
import { schedPollVotesTable } from "@/modules/platform/db-schema/sched-poll-votes";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { schedActionsTable } from "./db-schema/sched-actions";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { spaceRole } from "@/modules/workspaces/permissions";
import { requireModuleIn, moduleOffIn } from "@/modules/feature-modules/workspace-modules";
import { requireAllowed } from "@/modules/platform/action-limits";
import { mailConfig, mailEscape, mailLayout, queueMail, senderAddress } from "@/modules/notifications/mail";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { contentLocale } from "@/modules/platform/content-locale";
import { translate, type Locale } from "@/modules/i18n/i18n";
import { userLocale } from "@/modules/platform/user-locale";
import { userClockHours } from "@/modules/notifications/user-clock";
import { recurrenceSchema, recurrenceText, type Recurrence } from "@/modules/shared/recurrence";
import type { CalendarQuestion } from "@/modules/appointments/shared";
import type { Field, Identity, Space, View } from "@/modules/shared/types";
import { leaveRoom, meetingRoom, meetingRoomName, roomInput, setMeetingRoom } from "@/modules/rooms/book";
import type { EventRoom } from "@/modules/rooms/types";
import { buildIcs, type IcsAttendee } from "./ics";
import { isOccurrence, localToMs, msToLocal, nextOccurrence, occurrenceStarts, runningAt, seriesEndMs, validLocal, validZone, type MeetingTime } from "@/modules/shared/time";
import { signToken } from "./tokens";
import { DEFAULT_REMIND, MAX_DURATION_MIN, MEETING_LIMITS, MIN_DURATION_MIN, meetingHash, type Vote } from "@/modules/shared/meeting-rules";
import { TEXTS, attendeesOf, fullMember, meetingAccess, meetingRow, requireMeeting, ruleOf, timeOf } from "./meeting-read";
import type { AttendeeRow, MeetingRow, Response } from "./meeting-read";
import { whenText, whenParams, organizerName, esc, createMinutes, ensureOccurrencePage } from "./meeting-minutes";
export { whenText, whenParams, minutesHtml, createMinutes, ensureOccurrencePage } from "./meeting-minutes";

export { TEXTS, attendeesOf, fullMember, isModerator, meetingAccess, meetingRow, requireMeeting, ruleOf, timeOf } from "./meeting-read";
export type { Access, AttendeeRow, MeetingRow, Response } from "./meeting-read";

export const RESPONSES: readonly Response[] = ["needs", "accepted", "declined", "tentative"];

const DAY = 86_400_000;
// Invited addresses are forgotten this long after the last occurrence.
export const KEEP_ADDRESSES_MS = 30 * DAY;
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

// ---- Reading ----
// The meeting's row, its attendees and who may do what with it live in
// modules/calls/meeting-read.ts (re-exported above).

// ---- Links and texts ----

const base = () => appUrl().replace(/\/$/, "");
export const meetingLink = (id: string) => `${base()}/${meetingHash(id)}`;
const nonce = () => randomBytes(16).toString("base64url");
// The respond link of an invited address: valid until a week after the
// meeting's last occurrence (a year and a week for a series without end).
export function respondToken(m: MeetingRow, a: AttendeeRow, now = Date.now()) {
  const until = Math.min((m.ends_at ?? now + 365 * DAY) + 7 * DAY, now + 2 * 365 * DAY);
  return signToken({ scope: "respond", meeting: m.id, attendee: a.id, nonce: a.nonce, expires: Math.max(until, now + DAY) });
}
export const respondUrl = (m: MeetingRow, a: AttendeeRow) => `${base()}/meet/r/${respondToken(m, a)}`;

function ruleText(rule: Recurrence | null, tr: (de: string, en: string) => string) {
  return rule ? recurrenceText(rule, tr) : "";
}

// ---- Invitations ----

type Kind = "invite" | "update" | "cancel" | "poll";
// `visitor`: the visitor of a booked appointment did it, with the member's
// rights (#1655); `sameTime`: a change that leaves the time as it is.
type Change = { kind: Kind; occurrence?: number; by: Identity | null; visitor?: boolean; sameTime?: boolean };
// A booked appointment (#1655, modules/appointments/book.ts) as a meeting:
// `attach` ties the booking to it before anyone is told; `call`: it takes
// place in Flowplan and gets a guest link.
export type BookingMeeting = { attach: (m: MeetingRow) => Promise<void>; call: boolean };
// The visitor changes it through their link.
export type ByVisitor = { reason: string };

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
    ...(!!room && { location: room }),
    organizer: { name: organizer || "K-Note", email: config ? senderAddress(config) : "flowplan@localhost" },
    attendees: [to],
    stamp: Date.now(),
    ...(change.occurrence !== undefined && { occurrence: change.occurrence }),
  });
}
const partstat = (r: Response): IcsAttendee["partstat"] => (r === "accepted" ? "ACCEPTED" : r === "declined" ? "DECLINED" : r === "tentative" ? "TENTATIVE" : "NEEDS-ACTION");

// The mail of one recipient: in their language, with the calendar file
// (not for a poll), the meeting's link for members, the answer link and –
// when the meeting has one – the guest link for invited addresses.
async function mailTo(m: MeetingRow, a: AttendeeRow, change: Change, organizer: string, guestUrl: string | null, room: string | null) {
  const email = a.user_id ? (await orm.select({ email: usersTable.email, disabled: usersTable.disabled }).from(usersTable).where(eq(usersTable.id, a.user_id)).limit(1))[0] : null;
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
  // Raw: the notification fields are column and placeholder lists (notification-fields.ts).
  await run(
    `INSERT INTO notifications(id,user_id,body,page_id,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,NULL,'meeting',?,${NOTIFICATION_FIELD_VALUES})`,
    newId(),
    userId,
    `${{ meeting_invite: "Einladung", meeting_update: "Geändert", meeting_cancel: "Abgesagt" }[subtype]}: ${m.title}`,
    meetingHash(m.id),
    ...notificationFields({ actorId: change.by?.id ?? null, subtype, params: { meeting: m.title, when, ...(change.kind !== "poll" && whenParams(m, occurrence)) } }),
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
  const { bookingOfMeeting, hostsOf } = await import("@/modules/appointments/store");
  const booking = attendees.length ? await bookingOfMeeting(m.id) : null;
  const hosts = booking ? await hostsOf(booking) : [];
  const visited = !!booking && !(change.kind === "update" && change.sameTime) && attendees.some((a) => a.email === booking.visitor.email);
  let mailed = 0;
  for (const a of attendees) {
    // Who booked it gets the booking's mails, in their language and zone;
    // what the member writes into the meeting stays theirs.
    if (booking && a.email === booking.visitor.email) {
      if (change.kind === "update" && change.sameTime) continue;
      const { mailVisitor, tellHost } = await import("@/modules/appointments/mails");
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

// ---- Commands ----

const uuid = z.uuid();
const local = z.string().refine(validLocal, "Ungültige Zeit.");
const zone = z.string().max(100).refine(validZone, "Ungültige Zeitzone.");
const emailInput = z.object({ email: z.email().max(254).transform((e) => e.toLowerCase()), name: z.string().trim().max(120).optional() });
const fields = {
  title: z.string().trim().min(1).max(MEETING_LIMITS.title),
  agenda: z.string().max(MEETING_LIMITS.agenda),
  start: local,
  timeZone: zone,
  duration: z.number().int().min(MIN_DURATION_MIN).max(MAX_DURATION_MIN),
  rule: recurrenceSchema.nullable(),
  members: z.array(uuid).max(MEETING_LIMITS.members),
  emails: z.array(emailInput).max(MEETING_LIMITS.emails),
  remindMin: z.number().int().min(0).max(7 * 24 * 60),
};
export const createInput = z.object({
  workspaceId: uuid,
  spaceId: uuid.nullable().optional(),
  title: fields.title,
  agenda: fields.agenda.optional(),
  start: fields.start,
  timeZone: fields.timeZone,
  duration: fields.duration,
  rule: fields.rule.optional(),
  members: fields.members.optional(),
  emails: fields.emails.optional(),
  remindMin: fields.remindMin.optional(),
  // Proposed times (local, in timeZone): the meeting waits for the vote.
  poll: z.array(local).min(2).max(MEETING_LIMITS.slots).optional(),
  // Made from a calendar view: a record for it there.
  calendar: z.object({ pageId: uuid, viewId: z.string().min(1).max(100) }).optional(),
  guestLink: z.boolean().optional(),
  // A meeting room for its times (#1472, modules/rooms/book.ts).
  room: roomInput.nullable().optional(),
});
export const updateInput = z.object({
  meetingId: uuid,
  title: fields.title.optional(),
  agenda: fields.agenda.optional(),
  start: fields.start.optional(),
  timeZone: fields.timeZone.optional(),
  duration: fields.duration.optional(),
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
    const [row] = await orm
      .select({ id: usersTable.id, name: usersTable.name })
      .from(membersTable)
      .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
      .where(
        and(
          eq(membersTable.workspace_id, workspaceId),
          eq(membersTable.user_id, userId),
          eq(usersTable.disabled, 0),
          notExists(
            orm
              .select({ x: sql`1` })
              .from(workspaceGuestsTable)
              .where(and(eq(workspaceGuestsTable.workspace_id, membersTable.workspace_id), eq(workspaceGuestsTable.user_id, membersTable.user_id))),
          ),
        ),
      )
      .limit(1);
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
    await orm
      .insert(schedAttendeesTable)
      .values({ id: newId(), meeting_id: meetingId, user_id: p.id, email: null, name: p.name.slice(0, 200), response: "needs", nonce: nonce(), created_at: now })
      .onConflictDoNothing();
  for (const e of emails)
    await orm
      .insert(schedAttendeesTable)
      .values({ id: newId(), meeting_id: meetingId, user_id: null, email: e.email, name: (e.name ?? "").slice(0, 120), response: "needs", nonce: nonce(), created_at: now })
      .onConflictDoNothing();
}
const startsAndEnds = (t: MeetingTime) => ({ starts_at: localToMs(t.start_local, t.time_zone), ends_at: seriesEndMs(t) });

export async function createMeeting(user: Identity, input: Parameters<typeof createInput.parse>[0], now = Date.now(), booking?: BookingMeeting) {
  const b = createInput.parse(input);
  if (user.apiScope === "read") fail(403, "Dieses API-Token darf nur lesen.");
  if (!(await fullMember(user, b.workspaceId))) fail(403, "Keine Berechtigung für diesen Arbeitsbereich.");
  await requireModuleIn("scheduling", b.workspaceId);
  const rule = b.poll ? null : (b.rule ?? null);
  const start = b.poll ? [...b.poll].sort()[0] : b.start;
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
  const time: MeetingTime = { start_local: start, time_zone: b.timeZone, duration_min: b.duration, rrule: rule };
  const { starts_at, ends_at } = startsAndEnds(time);
  const host = new URL(base()).hostname || "flowplan";
  await orm.insert(schedMeetingsTable).values({
    id,
    workspace_id: b.workspaceId,
    space_id: b.spaceId ?? null,
    organizer_id: user.id,
    title: b.title,
    agenda: b.agenda ?? "",
    start_local: start,
    time_zone: b.timeZone,
    duration_min: b.duration,
    rrule: rule ? JSON.stringify(rule) : null,
    starts_at,
    ends_at,
    uid: `${id}@${host}`,
    sequence: 0,
    status: b.poll ? "poll" : "scheduled",
    remind_min: b.remindMin ?? DEFAULT_REMIND,
    created_at: now,
    updated_at: now,
  });
  await insertAttendees(id, people, emails, now);
  if (b.poll) {
    let position = 0;
    for (const slot of [...new Set(b.poll)].sort())
      await orm.insert(schedPollSlotsTable).values({ id: newId(), meeting_id: id, start_local: slot, starts_at: localToMs(slot, b.timeZone), position: position++ });
  }
  let m = (await meetingRow(id))!;
  if (b.room) await setMeetingRoom(user, m, b.room, now);
  if (b.spaceId) await createMinutes(user, m);
  if (b.calendar) await calendarRecord(user, m, b.calendar).catch(() => console.error("Failed to create the meeting calendar record"));
  if (booking) {
    await booking.attach(m);
    await orm.update(schedAttendeesTable).set({ response: "accepted", responded_at: now }).where(eq(schedAttendeesTable.meeting_id, id));
  }
  if (booking ? booking.call : b.guestLink || emails.length) {
    const { enableGuestLink } = await import("./guests");
    if (!(await moduleOffIn("guestlinks", b.workspaceId)) && !(await moduleOffIn("calls", b.workspaceId))) await enableGuestLink(user, (await meetingRow(id))!, now);
  }
  m = (await meetingRow(id))!;
  await announceMeeting(m, { kind: b.poll ? "poll" : "invite", by: user });
  // A booking's title has the visitor's name: not for the log, which stays.
  await audit(user.id, "scheduling.create", id, booking ? "" : b.title.slice(0, 120));
  return await meetingView(user, m, now);
}

// A record in the calendar view the meeting was made from: its title and
// the meeting's first start and end in the view's date properties.
async function calendarRecord(user: Identity, m: MeetingRow, calendar: { pageId: string; viewId: string }) {
  const [db] = await orm
    .select({ fields: databasesTable.fields, views: databasesTable.views })
    .from(databasesTable)
    .innerJoin(pagesTable, eq(pagesTable.id, databasesTable.page_id))
    .where(and(eq(databasesTable.page_id, calendar.pageId), eq(pagesTable.workspace_id, m.workspace_id)))
    .limit(1);
  if (!db) return null;
  const { scheduleFields } = await import("@/modules/database-model/database-timeline");
  const fieldsList: Field[] = JSON.parse(db.fields);
  const views: View[] = JSON.parse(db.views);
  const view = views.find((v) => v.id === calendar.viewId);
  if (!view) return null;
  const { start, end, computed } = scheduleFields(fieldsList, view);
  // A calendar placed by a formula (#1385) takes no records with a date.
  if (!start || computed) return null;
  const cells = { [fieldsList[0]?.id || "title"]: m.title, [start.id]: new Date(m.starts_at).toISOString() };
  if (end) cells[end.id] = new Date(m.starts_at + m.duration_min * 60_000).toISOString();
  const command = registeredCommandRunner();
  const rowId = newId();
  await command(user, { action: "row.create", pageId: calendar.pageId, rowId, cells, timeZone: m.time_zone }, true);
  await orm.update(schedMeetingsTable).set({ db_page_id: calendar.pageId, row_id: rowId }).where(eq(schedMeetingsTable.id, m.id));
  return rowId;
}
async function moveCalendarRecord(user: Identity, m: MeetingRow) {
  if (!m.db_page_id || !m.row_id) return;
  const [row] = await orm.select({ version: rowsTable.version, cells: rowsTable.cells }).from(rowsTable).where(and(eq(rowsTable.id, m.row_id), eq(rowsTable.page_id, m.db_page_id))).limit(1);
  const [db] = await orm.select({ fields: databasesTable.fields, views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, m.db_page_id)).limit(1);
  if (!row || !db) return;
  const { scheduleFields } = await import("@/modules/database-model/database-timeline");
  const fieldsList: Field[] = JSON.parse(db.fields);
  const views: View[] = JSON.parse(db.views);
  const view = views.find((v) => v.type === "calendar");
  if (!view) return;
  const { start, end, computed } = scheduleFields(fieldsList, view);
  if (!start || computed) return;
  const cells = { [fieldsList[0]?.id || "title"]: m.title, [start.id]: new Date(m.starts_at).toISOString() };
  if (end) cells[end.id] = new Date(m.starts_at + m.duration_min * 60_000).toISOString();
  const command = registeredCommandRunner();
  try {
    await command(user, { action: "row.update", pageId: m.db_page_id, rowId: m.row_id, version: row.version, cells }, true);
  } catch {}
}

export async function updateMeeting(user: Identity, input: Parameters<typeof updateInput.parse>[0], now = Date.now(), visitor?: ByVisitor) {
  const b = updateInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId, true);
  await requireModuleIn("scheduling", m.workspace_id);
  const rule = b.rule !== undefined ? b.rule : ruleOf(m);
  const time: MeetingTime = { start_local: b.start ?? m.start_local, time_zone: b.timeZone ?? m.time_zone, duration_min: b.duration ?? m.duration_min, rrule: rule };
  const timeChanged = time.start_local !== m.start_local || time.time_zone !== m.time_zone || time.duration_min !== m.duration_min || JSON.stringify(rule) !== JSON.stringify(ruleOf(m));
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
  await orm
    .update(schedMeetingsTable)
    .set({
      title: b.title ?? m.title,
      agenda: b.agenda ?? m.agenda,
      start_local: time.start_local,
      time_zone: time.time_zone,
      duration_min: time.duration_min,
      rrule: rule ? JSON.stringify(rule) : null,
      starts_at,
      ends_at,
      remind_min: b.remindMin ?? m.remind_min,
      sequence: sql`${schedMeetingsTable.sequence} + ${shown || removed.length ? 1 : 0}`,
      updated_at: now,
    })
    .where(eq(schedMeetingsTable.id, m.id));
  // A new time asks everyone again.
  if (timeChanged) await orm.update(schedAttendeesTable).set({ response: "needs", responded_at: null }).where(eq(schedAttendeesTable.meeting_id, m.id));
  const next = (await meetingRow(m.id))!;
  if (b.room !== undefined || timeChanged) await setMeetingRoom(user, next, b.room, now);
  const { bookingOfMeeting } = await import("@/modules/appointments/store");
  const booked = await bookingOfMeeting(m.id);
  const events = await import("@/modules/appointments/events");
  if (timeChanged) {
    await events.bookingMoved(m.id, starts_at, starts_at + time.duration_min * 60_000, now, visitor?.reason ?? "");
    // Who booked it is not asked again: they move or cancel it themselves.
    if (booked) await orm.update(schedAttendeesTable).set({ response: "accepted" }).where(and(eq(schedAttendeesTable.meeting_id, m.id), eq(schedAttendeesTable.email, booked.visitor.email)));
  }
  if (removed.length) {
    await announceMeeting(next, { kind: "cancel", by: user }, removed);
    // One of several members of a team taken off it (#1656).
    if (booked) for (const a of removed) if (a.user_id) await events.bookingLeft(booked.id, a.user_id);
    if (booked && removed.some((a) => a.email === booked.visitor.email)) await events.bookingCancelled(m.id, now, "");
    for (const a of removed) await orm.delete(schedAttendeesTable).where(eq(schedAttendeesTable.id, a.id));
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
export async function cancelMeeting(user: Identity, input: Parameters<typeof cancelInput.parse>[0], now = Date.now(), visitor?: ByVisitor) {
  const b = cancelInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId, true);
  if (b.occurrence !== undefined) {
    const rule = ruleOf(m);
    if (!rule) fail(400, TEXTS.series);
    if (!isOccurrence(timeOf(m), b.occurrence)) fail(400, TEXTS.occurrence);
    const day = msToLocal(b.occurrence, m.time_zone).slice(0, 10);
    const exclude = [...new Set([...(rule!.exclude ?? []), day])].sort().slice(-200);
    const nextRule = { ...rule!, exclude };
    await orm
      .update(schedMeetingsTable)
      .set({ rrule: JSON.stringify(nextRule), ends_at: seriesEndMs({ ...timeOf(m), rrule: nextRule }), sequence: sql`${schedMeetingsTable.sequence} + 1`, updated_at: now })
      .where(eq(schedMeetingsTable.id, m.id));
    await orm
      .insert(schedOccurrencesTable)
      .values({ meeting_id: m.id, start_ms: b.occurrence, cancelled: 1 })
      .onConflictDoUpdate({ target: [schedOccurrencesTable.meeting_id, schedOccurrencesTable.start_ms], set: { cancelled: 1 } });
    const next = (await meetingRow(m.id))!;
    await setMeetingRoom(user, next, undefined, now);
    await announceMeeting(next, { kind: "cancel", occurrence: b.occurrence, by: user });
    await audit(user.id, "scheduling.cancel", m.id, day);
    return { ok: true, meeting: await meetingView(user, next, now) };
  }
  await orm.update(schedMeetingsTable).set({ sequence: sql`${schedMeetingsTable.sequence} + 1` }).where(eq(schedMeetingsTable.id, m.id));
  const last = (await meetingRow(m.id))!;
  if (visitor) await run("UPDATE appt_visitors SET reason=? WHERE booking_id=(SELECT id FROM appt_bookings WHERE meeting_id=?)", visitor.reason, m.id);
  if (last.status === "scheduled") await announceMeeting(last, { kind: "cancel", by: user, visitor: !!visitor });
  else for (const a of await attendeesOf(m.id)) if (a.user_id && a.user_id !== user.id) await notifyMember(last, a.user_id, { kind: "cancel", by: user });
  if (m.db_page_id && m.row_id) {
    const command = registeredCommandRunner();
    try {
      await command(user, { action: "row.delete", pageId: m.db_page_id, rowId: m.row_id }, true);
    } catch {}
  }
  // The call ends for its guests; the meeting with everything about it goes.
  const { dropGuests } = await import("./guests");
  await dropGuests(m.id);
  await leaveRoom(m.id);
  await (await import("@/modules/appointments/events")).bookingCancelled(m.id, now, visitor?.reason ?? "");
  await orm.delete(schedMeetingsTable).where(eq(schedMeetingsTable.id, m.id));
  await audit(user.id, "scheduling.cancel", m.id, "all");
  return { ok: true };
}

export const respondInput = z.object({ meetingId: uuid, response: z.enum(["accepted", "declined", "tentative"]) });
export async function respondMeeting(user: Identity, input: Parameters<typeof respondInput.parse>[0], now = Date.now()) {
  const b = respondInput.parse(input);
  const { m, access } = await requireMeeting(user, b.meetingId);
  if (!access.attendee) fail(403, TEXTS.notInvited);
  await orm.update(schedAttendeesTable).set({ response: b.response, responded_at: now }).where(eq(schedAttendeesTable.id, access.attendee!.id));
  return await meetingView(user, m, now);
}
// An invited address answers through its link (modules/scheduling/public.ts).
export async function respondByToken(meeting: MeetingRow, attendee: AttendeeRow, response: Response, now = Date.now()) {
  await orm.update(schedAttendeesTable).set({ response, responded_at: now }).where(eq(schedAttendeesTable.id, attendee.id));
}

// The opened minutes page of an occurrence (made when missing).
export const minutesInput = z.object({ meetingId: uuid, occurrence: z.number().int().positive().optional() });
export async function openMinutes(user: Identity, input: Parameters<typeof minutesInput.parse>[0]) {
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
export async function takeActionItems(user: Identity, input: Parameters<typeof actionsInput.parse>[0]) {
  const b = actionsInput.parse(input);
  const { m } = await requireMeeting(user, b.meetingId);
  const own =
    b.pageId === m.page_id ||
    !!(await orm.select({ x: sql`1` }).from(schedOccurrencesTable).where(and(eq(schedOccurrencesTable.meeting_id, m.id), eq(schedOccurrencesTable.page_id, b.pageId))).limit(1))[0];
  if (!own) fail(404, "Seite nicht gefunden.");
  const { requirePage } = await import("@/modules/workspaces/permissions");
  await requirePage(user, b.pageId);
  const { indexPageTasks, taskKey } = await import("@/modules/tasks/doc-tasks");
  await indexPageTasks(b.pageId, false);
  const tasks = await orm
    .select({ text: docTasksTable.text, assignee: docTasksTable.assignee, due: docTasksTable.due })
    .from(docTasksTable)
    .where(and(eq(docTasksTable.page_id, b.pageId), eq(docTasksTable.row_id, ""), eq(docTasksTable.checked, 0)))
    .orderBy(asc(docTasksTable.idx));
  const command = registeredCommandRunner();
  const created: { text: string; rowId: string }[] = [];
  for (const task of tasks) {
    const text = task.text.trim();
    if (!text) continue;
    const key = taskKey(text);
    if ((await orm.select({ x: sql`1` }).from(schedActionsTable).where(and(eq(schedActionsTable.page_id, b.pageId), eq(schedActionsTable.task_key, key))).limit(1))[0]) continue;
    const captured = await command(user, { action: "capture.record", pageId: b.databaseId, title: text.slice(0, 300), article: `<p><a href="/${meetingHash(m.id)}">${esc(m.title)}</a></p>` }, true);
    const record = z.object({ rowId: z.string() }).parse(captured);
    await orm
      .insert(schedActionsTable)
      .values({ meeting_id: m.id, page_id: b.pageId, task_key: key, record_page: b.databaseId, row_id: record.rowId, created_by: user.id, created_at: Date.now() })
      .onConflictDoNothing();
    created.push({ text, rowId: record.rowId });
  }
  return { created };
}

// "Nicht in die Terminsuche" (Settings → Profile): busy times stay private.
export const freeBusyInput = z.object({ off: z.boolean() });
export async function setFreeBusyOff(user: Identity, input: Parameters<typeof freeBusyInput.parse>[0]) {
  const b = freeBusyInput.parse(input);
  await orm.update(usersTable).set({ freebusy_off: b.off ? 1 : 0 }).where(eq(usersTable.id, user.id));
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
  poll: { id: string; start: string; startsAt: number; yes: number; maybe: number; no: number; mine: Vote | null }[] | null;
  waiting: { id: string; name: string; since: number; state: string }[];
  // Its meeting room (#1472, modules/rooms/).
  room: EventRoom | null;
  // Booked on a booking page (#1655): what the visitor told, for the member
  // or members it was booked with only.
  booking: BookingInfo | null;
};
export async function meetingView(user: Identity, m: MeetingRow, now = Date.now()): Promise<MeetingView> {
  const access = (await meetingAccess(user, m)) ?? { organizer: false, moderator: false, attendee: undefined };
  const attendees = await attendeesOf(m.id);
  const organizer = m.organizer_id ? (await orm.select({ id: usersTable.id, name: usersTable.name }).from(usersTable).where(eq(usersTable.id, m.organizer_id)).limit(1))[0] : null;
  const time = timeOf(m);
  const next = m.status === "scheduled" ? nextOccurrence(time, now) : null;
  const callsOn = !(await moduleOffIn("calls", m.workspace_id));
  const guestLinksOn = callsOn && !(await moduleOffIn("guestlinks", m.workspace_id));
  const { guestUrl, waitingGuests } = await import("./guests");
  let poll: MeetingView["poll"] = null;
  if (m.status === "poll") {
    const slots = await orm
      .select({ id: schedPollSlotsTable.id, start_local: schedPollSlotsTable.start_local, starts_at: schedPollSlotsTable.starts_at })
      .from(schedPollSlotsTable)
      .where(eq(schedPollSlotsTable.meeting_id, m.id))
      .orderBy(asc(schedPollSlotsTable.position), asc(schedPollSlotsTable.starts_at));
    poll = [];
    for (const s of slots) {
      const votes = await orm.select({ vote: sql<Vote>`${schedPollVotesTable.vote}`, attendee_id: schedPollVotesTable.attendee_id }).from(schedPollVotesTable).where(eq(schedPollVotesTable.slot_id, s.id));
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
      ...(access.moderator && !!a.email && { email: a.email }),
      response: a.response,
      external: !a.user_id,
    })),
    me: { organizer: access.organizer, moderator: access.moderator, attendee: access.attendee?.id ?? null, response: access.attendee?.response ?? null },
    pageId: m.page_id,
    calendar: m.db_page_id && m.row_id ? { pageId: m.db_page_id, rowId: m.row_id } : null,
    next,
    running: runningAt(time, next, now),
    callRunning: callsOn && m.status === "scheduled" && !!(await (await import("./store")).runningCall({ kind: "meeting", id: m.id })),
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
export type BookingInfo = { type: string; name: string; email: string; timeZone: string; answers: { label: string; value: string }[]; reason: string; id: string; question: CalendarQuestion | null; team?: BookingTeam };
// A team's booking (#1656): who has it, and whom it could be handed to.
export type BookingTeam = { name: string; hosts: { id: string; name: string }[]; others: { id: string; name: string }[] };
async function bookingInfo(user: Identity, meetingId: string): Promise<BookingInfo | null> {
  const { answersOf, bookingOfMeeting, hostsOf } = await import("@/modules/appointments/store");
  const b = await bookingOfMeeting(meetingId);
  if (!b || !(await hostsOf(b)).includes(user.id)) return null;
  // Its event in the member's calendar was deleted or moved there (#1666).
  const { questionOf } = await import("@/modules/appointments/calendar-events");
  return { type: b.type_name, name: b.visitor.name, email: b.visitor.email, timeZone: b.visitor.time_zone, answers: answersOf(b.visitor).map(({ label, value }) => ({ label, value })), reason: b.visitor.reason, id: b.id, question: await questionOf(b.id, user.id), ...(b.team_id && { team: (await (await import("@/modules/appointments/hosts")).teamOf(b))! }) };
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
    if (d < distance) {
      best = start;
      distance = d;
    }
  }
  return best;
}
// The meetings this person sees (organiser, invited or moderator) in a
// workspace, one item per occurrence in [from, to) – and the polls.
export const listInput = z.object({ workspaceId: uuid, from: z.number().int(), to: z.number().int() }).refine((b) => b.to > b.from && b.to - b.from <= 400 * DAY, "Zeitraum zu groß.");
// A meeting whose planned end lies before `from` is listed too while its
// call runs (#1126) – with the occurrence the call belongs to.
export async function listMeetings(user: Identity, input: Parameters<typeof listInput.parse>[0], now = Date.now()) {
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
  const { runningCall } = await import("./store");
  const calls = !(await moduleOffIn("calls", b.workspaceId));
  for (const m of rows) {
    const access = await meetingAccess(user, m);
    if (!access) continue;
    const response = access.organizer ? "accepted" : (access.attendee?.response ?? null);
    const [invited] = await orm.select({ n: sql<number>`count(*)` }).from(schedAttendeesTable).where(and(eq(schedAttendeesTable.meeting_id, m.id), ne(schedAttendeesTable.response, "declined")));
    const people = Number(invited?.n) + (m.organizer_id ? 1 : 0);
    if (m.status === "poll") {
      items.push({ id: m.id, title: m.title, start: Number(m.starts_at), end: Number(m.starts_at) + m.duration_min * 60_000, timeZone: m.time_zone, status: "poll", series: false, response, organizer: access.organizer, people, call: false, callRunning: false });
      continue;
    }
    const call = calls && !!(await runningCall({ kind: "meeting", id: m.id }));
    const time = timeOf(m);
    const starts = occurrenceStarts(time, b.from, b.to, 400);
    // The occurrence of the running call, also when it ended before `from`.
    const running = call ? callOccurrence(time, now) : null;
    if (running !== null && running < b.to && !starts.includes(running)) starts.push(running);
    for (const start of starts)
      items.push({ id: m.id, title: m.title, start, end: start + m.duration_min * 60_000, timeZone: m.time_zone, status: "scheduled", series: !!m.rrule, response, organizer: access.organizer, people, call, callRunning: start === running });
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
    `SELECT m.* FROM sched_meetings m WHERE m.status='scheduled' AND m.starts_at<=? AND (m.ends_at IS NULL OR m.ends_at>?)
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
  return await changes(
    orm
      .delete(schedAttendeesTable)
      .where(
        and(
          isNull(schedAttendeesTable.user_id),
          inArray(schedAttendeesTable.meeting_id, orm.select({ id: schedMeetingsTable.id }).from(schedMeetingsTable).where(and(isNotNull(schedMeetingsTable.ends_at), lt(schedMeetingsTable.ends_at, now - KEEP_ADDRESSES_MS)))),
        ),
      ),
  );
}

// The person's data export (GET /api/export): the meetings of the
// workspace they organise, are invited to or moderate, as they see them.
export async function exportMeetings(user: Identity, workspaceId: string) {
  const out: MeetingView[] = [];
  for (const m of await all<MeetingRow>("SELECT * FROM sched_meetings WHERE workspace_id=? ORDER BY starts_at LIMIT 5000", workspaceId))
    if (await meetingAccess(user, m)) out.push(await meetingView(user, m));
  return out;
}
