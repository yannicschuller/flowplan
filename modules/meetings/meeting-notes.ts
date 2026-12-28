// Meeting notes from an appointment of a journal day: a database record
// with a date (also one synced from Google or Microsoft 365, modules/calendar/calendar-
// sync.ts) or an event of the journal's ICS calendar. The note is a page
// below the journal (so a PIN on the journal covers it) built like the
// "Besprechungsnotiz" template: date, attendees – a mention for everyone
// whose e-mail belongs to a member –, agenda, notes and a task list. Tasks
// with @person there show up in "Meine Aufgaben" right away. The note is
// remembered per journal and appointment, so the day shows "Notiz öffnen"
// afterwards. At the end a meeting block (#199, modules/document-model/meeting-schema.ts) with
// the appointment's title, date and attendees, ready to record.
import { createHash, randomUUID } from "node:crypto";
import { meetingHtml } from "../document-model/meeting-schema";
import { setMeetingReminder } from "./meeting-reminders";
import { activeMembers } from "./meeting-store";
import { meetingEventKey } from "./meeting-core";
import { newBlockId } from "@/modules/document-model/block-ids";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { and, eq, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { meetingNotesTable } from "@/modules/platform/db-schema/meeting-notes";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import type { DayEvent } from "@/modules/journal/journal-extras";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { createPage } from "@/modules/workspaces/seed";
import { escaped, htmlState } from "@/modules/document-model/document-server";
import { indexPageTasks } from "@/modules/tasks/doc-tasks";
import { syncedAttendees, type Attendee } from "@/modules/database-model/synced-attendees";
import { cellText } from "@/modules/shared/cell-text";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { localeTag } from "@/modules/i18n/i18n";
import { displayTime, displayWeekdayDate } from "@/modules/shared/display-date";
import { validZone } from "@/modules/shared/date-values";
import { task, tasks } from "@/modules/shared/catalog-html";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";

// The appointment on a given day: records by id (a repeating record has a
// note per occurrence), calendar events by UID.
// An appointment without UID: a hash of its title and start.
function noteEventKey(event: Pick<DayEvent, "rowId" | "uid" | "title" | "start">, date: string) {
  const uid = event.uid || createHash("sha256").update(`${event.title}\u0000${event.start}`).digest("hex").slice(0, 32);
  return meetingEventKey({ rowId: event.rowId, uid: uid.slice(0, 300) }, date);
}

// The notes this person can open, for the appointments of a journal day.
export async function withMeetingNotes<E extends DayEvent>(user: Identity, day: Pick<Page, "parent_id" | "journal_date">, events: E[]): Promise<(E & { noteId?: string })[]> {
  if (!day.parent_id || !day.journal_date) return events;
  const notes = new Map(
    (
      await orm.select({ event_key: meetingNotesTable.event_key, page_id: meetingNotesTable.page_id }).from(meetingNotesTable).where(eq(meetingNotesTable.journal_id, day.parent_id))
    ).map((n) => [n.event_key, n.page_id]),
  );
  if (!notes.size) return events;
  return await mapAsync(events, async (event) => {
    const noteId = notes.get(noteEventKey(event, day.journal_date!));
    if (!noteId) return event;
    // Raw: the whole page row, read as a Page.
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", noteId);
    return page && await pageRole(user, page) ? { ...event, noteId } : event;
  });
}

const attendeeSchema = z.object({ email: z.string().max(254), name: z.string().max(200).default("") });
const meetingNoteInput = z.object({
  pageId: z.uuid(),
  zone: z.string().max(100).optional(),
  event: z.object({
    title: z.string().max(500).default(""),
    start: z.string().max(40),
    end: z.string().max(40).default(""),
    timed: z.boolean().default(false),
    pageId: z.uuid().optional(),
    rowId: z.uuid().optional(),
    uid: z.string().max(500).optional(),
    attendees: z.array(attendeeSchema).max(200).optional(),
  }),
});

type Person = { userId?: string; name: string; email?: string };
// Attendees as people: members (by e-mail or id) become mentions.
async function people(workspaceId: string, attendees: Attendee[], userIds: string[]): Promise<Person[]> {
  const team = await activeMembers(workspaceId);
  const byMail = new Map(team.filter((m) => m.email).map((m) => [m.email.toLowerCase(), m]));
  const out: Person[] = [];
  const seen = new Set<string>();
  for (const uid of userIds) {
    const member = team.find((m) => m.id === uid);
    if (member && !seen.has(member.id)) {
      seen.add(member.id);
      out.push({ userId: member.id, name: member.name });
    }
  }
  for (const a of attendees) {
    const email = a.email.trim().toLowerCase();
    if (!email) continue;
    const member = byMail.get(email);
    if (member) {
      if (seen.has(member.id)) continue;
      seen.add(member.id);
      out.push({ userId: member.id, name: member.name });
    } else if (!seen.has(email)) {
      seen.add(email);
      out.push({ name: a.name.trim(), email });
    }
  }
  return out.slice(0, 100);
}

// The date (and times) of the appointment as people read them.
function whenText(start: string, end: string, timed: boolean, date: string, zone: string) {
  const tag = localeTag(contentLocale());
  const day = displayWeekdayDate(new Date(`${date}T12:00:00Z`), tag, "long", "UTC");
  if (!timed) return day;
  try {
    const time = (value: string) => displayTime(Temporal.Instant.from(value).epochMilliseconds, zone);
    return `${day} ${time(start)}${end ? `–${time(end)}` : ""}`;
  } catch {
    return day;
  }
}
const untitled = () => ct("Besprechung", "Meeting");
const noteTitle = (title: string, date: string) => `${title || untitled()} – ${date}`;

// The note's content, in the sections of the "Besprechungsnotiz" template.
function meetingNoteHtml(o: { when: string; attendees: Person[]; link?: { href: string; label: string } }) {
  const person = (p: Person) =>
    p.userId ? `<span data-mention="${escaped(p.userId)}" class="mention">@${escaped(p.name)}</span>` : escaped(p.name ? `${p.name} <${p.email}>` : p.email || "");
  const list = o.attendees.length ? `<ul>${o.attendees.map((p) => `<li><p>${person(p)}</p></li>`).join("")}</ul>` : "<ul><li><p></p></li></ul>";
  return (
    `<p><strong>${escaped(ct("Termin", "Date"))}:</strong> ${escaped(o.when)}${o.link ? ` · <a href="${escaped(o.link.href)}">${escaped(o.link.label)}</a>` : ""}</p>` +
    `<h2>${escaped(ct("Teilnehmende", "Attendees"))}</h2>${list}` +
    `<h2>${escaped(ct("Agenda", "Agenda"))}</h2><ol><li><p></p></li></ol>` +
    `<h2>${escaped(ct("Notizen", "Notes"))}</h2><p></p>` +
    `<h2>${escaped(ct("Aufgaben", "Tasks"))}</h2>${tasks(task(""))}`
  );
}

// Creates the note (or returns the one already there).
export async function createMeetingNote(user: Identity, input: Parameters<typeof meetingNoteInput.parse>[0]) {
  const b = meetingNoteInput.parse(input);
  const day = await requirePage(user, b.pageId);
  if (!day.journal_date || !day.parent_id) throw new HttpError(400, "Kein Journaltag.");
  const journal = await requirePage(user, day.parent_id, true);
  await requireUnlocked(user, journal);
  if (journal.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  const date = day.journal_date;
  const zone = b.zone && validZone(b.zone) ? b.zone : "UTC";
  let { title, start, end, timed } = b.event;
  let attendees: Attendee[] = b.event.attendees || [];
  const userIds: string[] = [];
  let link: { href: string; label: string } | undefined;
  if (b.event.rowId) {
    // A record: what the server knows about it, not what the browser says.
    if (!b.event.pageId) throw new HttpError(400, "Datensatz nicht gefunden.");
    const { page, row } = await requireRow(user, b.event.pageId, b.event.rowId);
    // Only properties the person may read.
    const declared: Field[] = JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1))[0]!.fields);
    const fields = await visibleFields(user, page, declared);
    const encoded = z.string().safeParse(row.cells);
    const cells: Row["cells"] = encoded.success ? JSON.parse(encoded.data) : row.cells;
    if (declared[0] && fields.includes(declared[0])) title = cellText(cells[declared[0].id]) || title;
    for (const f of fields.filter((f) => f.type === "person")) {
      const value = cells[f.id];
      for (const v of Array.isArray(value) ? value : [value]) {
        const id = z.string().safeParse(v).data;
        if (id) userIds.push(id);
      }
    }
    attendees = await syncedAttendees(row.id);
    link = { href: `/#page=${page.id}&row=${row.id}`, label: ct("Eintrag öffnen", "Open record") };
  }
  const key = noteEventKey({ rowId: b.event.rowId, uid: b.event.uid, title, start }, date);
  const [existing] = await orm
    .select({ page_id: meetingNotesTable.page_id })
    .from(meetingNotesTable)
    .where(and(eq(meetingNotesTable.journal_id, journal.id), eq(meetingNotesTable.event_key, key)))
    .limit(1);
  if (existing) {
    // Raw: the whole page row, read as a Page.
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", existing.page_id);
    if (page && await pageRole(user, page)) return { id: page.id, existing: true };
  }
  const persons = await people(journal.workspace_id, attendees, userIds);
  const meetingId = randomUUID();
  // The meeting block (#199) at the end, ready to record: title, date and
  // attendees of the appointment.
  const html =
    meetingNoteHtml({ when: whenText(start, end, timed, date, zone), attendees: persons, link }) +
    meetingHtml({
      meetingId,
      blockId: newBlockId(),
      title: title || untitled(),
      date,
      attendees: persons.map((p) => (p.userId ? { id: p.userId, name: p.name } : { name: p.name || p.email || "" })),
      event: key,
      eventStart: start,
    });
  const created = await createPage(journal.workspace_id, journal.space_id, user.id, noteTitle(title, date).slice(0, 500), "document", journal.id);
  await orm.update(pagesTable).set({ icon: "📝" }).where(eq(pagesTable.id, created));
  await orm.update(documentsTable).set({ html, state: htmlState(html) }).where(eq(documentsTable.page_id, created));
  // Assigned tasks count for "Meine Aufgaben" without waiting for the first edit.
  await indexPageTasks(created, false);
  await orm
    .insert(meetingNotesTable)
    .values({ journal_id: journal.id, event_key: key, page_id: created, created_by: user.id, created_at: Date.now() })
    .onConflictDoUpdate({
      target: [meetingNotesTable.journal_id, meetingNotesTable.event_key],
      set: { page_id: sql`excluded.page_id`, created_by: sql`excluded.created_by`, created_at: sql`excluded.created_at` },
    });
  // Whoever created the note is reminded when the appointment starts
  // (modules/meetings/meeting-reminders.ts).
  await setMeetingReminder(user, { meetingId, pageId: created, rowId: null, eventKey: key, title: title || "", start, timed, zone });
  return { id: created, existing: false };
}
