// Meeting minutes and occurrence pages use the same rights as other page creation commands.
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { schedMeetingsTable } from "@/modules/platform/db-schema/sched-meetings";
import { schedOccurrencesTable } from "@/modules/platform/db-schema/sched-occurrences";
import { usersTable } from "@/modules/platform/db-schema/users";
import { contentLocale } from "@/modules/platform/content-locale";
import { localeTag, translate, type Locale } from "@/modules/i18n/i18n";
import type { ClockHours } from "@/modules/shared/clock-pref";
import { meetingWhen, meetingWhenParams } from "@/modules/shared/when-text";
import { treeChanged } from "@/modules/workspaces/workspace-live";
import type { Identity } from "@/modules/shared/types";
import { isOccurrence, localToMs, msToLocal } from "@/modules/shared/time";
import { meetingHash } from "@/modules/shared/meeting-rules";
import { attendeesOf, ruleOf, timeOf } from "./meeting-read";
import type { MeetingRow } from "./meeting-read";

// `hours`: the reader's clock (#1276, modules/notifications/user-clock.ts
// userClockHours); the text stays in 24 hours (modules/shared/when-text.ts).
export function whenText(m: Pick<MeetingRow, "start_local" | "time_zone" | "duration_min">, locale: Locale, start?: number, hours: ClockHours = null) {
  const at = start ?? localToMs(m.start_local, m.time_zone);
  return meetingWhen(at, m.duration_min, m.time_zone, localeTag(locale), hours);
}
// The params of a meeting notification for the inbox to write the time
// anew (modules/shared/when-text.ts meetingWhenOf).
export function whenParams(m: Pick<MeetingRow, "start_local" | "time_zone" | "duration_min">, start?: number) {
  return meetingWhenParams(start ?? localToMs(m.start_local, m.time_zone), m.duration_min, m.time_zone);
}

export async function organizerName(m: MeetingRow) {
  return m.organizer_id ? ((await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, m.organizer_id)).limit(1))[0]?.name ?? "") : "";
}

// ---- Minutes pages ----

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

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
  const { htmlState } = await import("@/modules/document-model/document-server");
  await orm
    .insert(documentsTable)
    .values({ page_id: pageId, state: htmlState(html), html })
    .onConflictDoUpdate({ target: documentsTable.page_id, set: { state: sql`excluded.state`, html: sql`excluded.html` } });
}

// A page in the meeting's space, by this person (their rights apply).
async function newPage(user: Identity, m: MeetingRow, title: string, parentId: string | null) {
  const command = registeredCommandRunner();
  const created = await command(user, { action: "page.create", workspaceId: m.workspace_id, spaceId: m.space_id, ...(!!parentId && { parentId }), title, kind: "document" }, true);
  return z.object({ id: z.string() }).parse(created).id;
}

// Members invited who cannot read the meeting's space get the page shared
// with them to edit (by the one who made it; skipped where they may not).
async function shareWithAttendees(user: Identity, m: MeetingRow, pageId: string) {
  const command = registeredCommandRunner();
  const { pageRole } = await import("@/modules/workspaces/permissions");
  const page = await one<import("@/modules/shared/types").Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!page) return;
  for (const a of await attendeesOf(m.id)) {
    if (!a.user_id) continue;
    const [person] = await orm.select({ id: usersTable.id, name: usersTable.name, email: usersTable.email }).from(usersTable).where(eq(usersTable.id, a.user_id)).limit(1);
    if (!person) continue;
    const them: Identity = { ...person, groups: [], isAdmin: false, disabled: 0, created_at: "" };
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
  await orm.update(schedMeetingsTable).set({ page_id: pageId }).where(eq(schedMeetingsTable.id, m.id));
  await shareWithAttendees(user, m, pageId);
  return pageId;
}

// The page of one occurrence of a series, made when it is first needed
// (the occurrence starts – modules/scheduling/reminders.ts – or someone opens
// it). By the organiser (else the acting person); null without a space or
// series page.
export async function ensureOccurrencePage(m: MeetingRow, start: number, actor: Identity | null) {
  if (!ruleOf(m)) return m.page_id;
  const [existing] = await orm
    .select({ page_id: schedOccurrencesTable.page_id })
    .from(schedOccurrencesTable)
    .where(and(eq(schedOccurrencesTable.meeting_id, m.id), eq(schedOccurrencesTable.start_ms, start)))
    .limit(1);
  if (existing?.page_id && (await orm.select({ x: sql`1` }).from(pagesTable).where(and(eq(pagesTable.id, existing.page_id), isNull(pagesTable.deleted_at))).limit(1))[0]) return existing.page_id;
  if (!m.space_id || !m.page_id || !isOccurrence(timeOf(m), start)) return null;
  const [parent] = await orm.select({ deleted_at: pagesTable.deleted_at }).from(pagesTable).where(eq(pagesTable.id, m.page_id)).limit(1);
  if (!parent || parent.deleted_at) return null;
  const organizer = m.organizer_id
    ? (await orm.select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, disabled: usersTable.disabled }).from(usersTable).where(eq(usersTable.id, m.organizer_id)).limit(1))[0]
    : null;
  const by: Identity | null = organizer && !organizer.disabled ? { ...organizer, groups: [], isAdmin: false, disabled: organizer.disabled ?? 0, created_at: "" } : actor;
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
  await orm
    .insert(schedOccurrencesTable)
    .values({ meeting_id: m.id, start_ms: start, page_id: pageId })
    .onConflictDoUpdate({ target: [schedOccurrencesTable.meeting_id, schedOccurrencesTable.start_ms], set: { page_id: sql`excluded.page_id` } });
  treeChanged(m.workspace_id);
  return pageId;
}
