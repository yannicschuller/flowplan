// "Erinnern …" / "Remind me …" (#810): a person's own reminder of a page or
// a record at a date and time they choose – not only the morning of a due
// date. It arrives as a notification of the kind "page_reminder" (inbox,
// push, e-mail and chat apps as the person set that kind up) at that
// minute; "Meine Erinnerungen" in My tasks lists the open ones to change or
// delete.
//
// Private: only its person sees, changes or deletes it; nothing about it
// appears in the activity log, and nobody else is told. Anyone who can read
// the page (and the record) may set one; it is delivered only while they
// still can – otherwise it lapses unseen. A reminder of a page in the trash
// lapses too; one of an archived page (#806) still arrives (archived pages
// stay readable and linkable). Deleting the page for good, leaving the
// workspace or deleting the account removes it (schema 150, modules/platform/db.ts).
//
// The worker (startPageReminderWorker) runs on the cluster's leader only,
// every 20 seconds: everything due by now goes out, so reminders missed
// while the server was down arrive at the next start (catch-up). Each one
// is deleted in the same transaction as its notification is written – a
// second round, or a second server, finds nothing left to send.
//
// #1025: a reminder of a task that is done does not go out. Whether it is
// is decided when it is due (reminderPaused): a reminder whose note is the
// text of a task in the page's (or record's) document belongs to that task
// – done when every task with that text is closed; otherwise a reminder of
// a record is the record's – done by the database's done rule (status or
// checkbox). A due reminder of a done task is kept with `paused_at` set
// and looked at again in later rounds; once the task is open again it goes
// out (late, as a missed one would). "Meine Erinnerungen" and the bells
// show it as paused. When a recurring task is ticked off, its reminders
// move on to the next one (shiftTaskReminders, moveRecordReminders).
import { z } from "zod";
import { and, asc, count, eq, isNotNull, isNull, lte, sql, type SQL } from "drizzle-orm";
import { id, one, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { docTasksTable } from "@/modules/platform/db-schema/doc-tasks";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { pageRemindersTable } from "./db-schema/page-reminders";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/workspaces/page-lock-check";
import { notificationHooks } from "./notification-hooks";
import { cellText } from "@/modules/shared/cell-text";
import { isEncryptedPage } from "@/modules/workspaces/encrypted-space";
import { validZone } from "@/modules/shared/date-values";
import { PAGE_REMINDER_NOTE_MAX, STORED, asNote, moveRecordReminders, shiftTaskReminders } from "./page-reminder-shift";
import { doneRule, isDone, type DoneDueSettings } from "@/modules/shared/done-rule";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { notificationFields } from "@/modules/platform/notification-fields";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { shownPageIcon } from "@/modules/shared/page-kind-icon";

export { PAGE_REMINDER_NOTE_MAX, moveRecordReminders, shiftTaskReminders };

export const MAX_PAGE_REMINDERS = 500;
const MINUTE = 60_000;
// At most ten years ahead.
const LATEST = 10 * 366 * 86_400_000;

export type PageReminder = {
  id: string;
  pageId: string;
  rowId: string | null;
  workspaceId: string;
  // The minute it is due (ISO, UTC) and the zone it was set in.
  at: string;
  timeZone: string;
  note: string;
  title: string;
  icon: string;
  // Its task is done (#1025): it waits and does not go out.
  paused?: boolean;
  // #1132: it belongs to a task in the page's or record's document (its
  // note is that task's text) – the task's bell shows it, not the record's.
  task?: boolean;
};
type Stored = {
  id: string;
  user_id: string;
  workspace_id: string;
  page_id: string;
  row_id: string | null;
  at: number;
  time_zone: string;
  note: string;
  created_at: number;
  paused_at?: number | null;
};
const pr = pageRemindersTable;

export const pageReminderInput = z.object({
  // Given: that reminder of the person changes (its time and note).
  id: z.uuid().optional(),
  pageId: z.uuid(),
  rowId: z.uuid().nullable().optional(),
  // The moment (ISO 8601 with offset, or epoch milliseconds); seconds are dropped.
  at: z.union([z.iso.datetime({ offset: true }), z.number().int().positive()]),
  // The person's time zone (IANA), for showing it again; default UTC.
  timeZone: z.string().max(100).optional(),
  note: z.string().trim().max(PAGE_REMINDER_NOTE_MAX).optional(),
});

// The title of the page, or of the record for a record's reminder.
async function titleOf(page: Page, rowId: string | null) {
  if (!rowId) return page.title || "";
  const [row] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, page.id))).limit(1);
  const fields: Field[] = JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1))[0]?.fields || "[]");
  const cells: Row["cells"] = row ? JSON.parse(row.cells || "{}") : {};
  return (fields[0] && cellText(cells[fields[0].id]).slice(0, 200)) || "";
}
function toPageReminder(r: Stored, title: string, icon: string, paused = false, task = false): PageReminder {
  return {
    ...(paused && { paused: true }),
    ...(task && { task: true }),
    id: r.id,
    pageId: r.page_id,
    rowId: r.row_id || null,
    workspaceId: r.workspace_id,
    at: new Date(Number(r.at)).toISOString(),
    timeZone: r.time_zone,
    note: r.note,
    title,
    icon,
  };
}

// Command "pageReminder.set": a new reminder, or (with `id`) one of the
// person's own changed.
export async function setPageReminder(user: Identity, input: Parameters<CommandRunner>[1], now = Date.now()) {
  const b = pageReminderInput.parse(input);
  const page = await requirePage(user, b.pageId);
  const rowId = b.rowId || null;
  if (rowId) await notificationHooks().recordAccess.requireRow(user, page.id, rowId);
  if (b.timeZone && !validZone(b.timeZone)) throw new HttpError(400, "Ungültige Zeitzone.");
  const zone = b.timeZone || "UTC";
  const at = Math.floor((Number.isFinite(b.at) ? Number(b.at) : Date.parse(String(b.at))) / MINUTE) * MINUTE;
  // The current minute still counts (it goes out with the next round).
  if (at < Math.floor(now / MINUTE) * MINUTE) throw new HttpError(400, "Der Zeitpunkt liegt in der Vergangenheit.");
  if (at > now + LATEST) throw new HttpError(400, "Der Zeitpunkt liegt zu weit in der Zukunft.");
  const note = b.note || "";
  // Nothing of an end-to-end encrypted page is kept in plain text.
  if (note && (await isEncryptedPage(page))) throw new HttpError(409, "Eine Notiz ist bei verschlüsselten Seiten nicht möglich.");
  let stored: Stored;
  if (b.id) {
    const [own] = await orm.select(STORED).from(pr).where(and(eq(pr.id, b.id), eq(pr.user_id, user.id))).limit(1);
    if (!own) throw new HttpError(404, "Erinnerung nicht gefunden.");
    if (own.page_id !== page.id || (own.row_id || null) !== rowId) throw new HttpError(400, "Die Erinnerung gehört zu einer anderen Seite.");
    // Changed: looked at afresh when it is due (#1025).
    await orm.update(pr).set({ at, time_zone: zone, note, paused_at: null }).where(and(eq(pr.id, own.id), eq(pr.user_id, user.id)));
    stored = { ...own, at, time_zone: zone, note, paused_at: null };
  } else {
    const stock = Number((await orm.select({ n: count() }).from(pr).where(eq(pr.user_id, user.id)))[0]?.n || 0);
    if (stock >= MAX_PAGE_REMINDERS) throw new HttpError(400, "Du hast schon zu viele offene Erinnerungen.");
    stored = { id: id(), user_id: user.id, workspace_id: page.workspace_id, page_id: page.id, row_id: rowId, at, time_zone: zone, note, created_at: now };
    await orm.insert(pr).values(stored);
  }
  return { reminder: toPageReminder(stored, await titleOf(page, rowId), shownPageIcon(page.icon, page.kind), false, !!(await tasksOfReminder(stored)).length) };
}

// Command "pageReminder.delete": only the person's own.
export async function deletePageReminder(user: Identity, input: Parameters<CommandRunner>[1]) {
  const b = z.object({ id: z.uuid() }).parse(input);
  const removed = await changes(orm.delete(pr).where(and(eq(pr.id, b.id), eq(pr.user_id, user.id))));
  if (!removed) throw new HttpError(404, "Erinnerung nicht gefunden.");
  return { ok: true };
}

// Command "pageReminder.list": the person's open reminders, soonest first –
// all of them, or those of one workspace, page or record. Pages they can no
// longer read are left out (their reminders lapse when due).
export async function listPageReminders(user: Identity, input: Parameters<CommandRunner>[1]) {
  const b = z
    .object({ workspaceId: z.uuid().optional(), pageId: z.uuid().optional(), rowId: z.uuid().nullable().optional() })
    .parse(input ?? {});
  const p = pagesTable;
  const where: (SQL | undefined)[] = [eq(pr.user_id, user.id), isNull(p.deleted_at)];
  if (b.workspaceId) where.push(eq(pr.workspace_id, b.workspaceId));
  if (b.pageId) where.push(eq(pr.page_id, b.pageId));
  if (b.rowId !== undefined) where.push(sql`${pr.row_id} is not distinct from ${b.rowId}`);
  const rows = await orm
    .select(STORED)
    .from(pr)
    .innerJoin(p, eq(p.id, pr.page_id))
    .where(and(...where))
    .orderBy(asc(pr.at), asc(pr.created_at))
    .limit(MAX_PAGE_REMINDERS);
  const readable = new Map<string, Page | null>();
  // Databases locked for the person: their records have no title here.
  const locked = new Set<string>();
  const done = doneCache();
  const reminders: PageReminder[] = [];
  for (const r of rows) {
    if (!readable.has(r.page_id)) {
      // The whole page row goes to pageRole and mayHear: raw, so no column is left out.
      const page = await one<Page>("SELECT * FROM pages WHERE id=?", r.page_id);
      readable.set(r.page_id, page && (await pageRole(user, page)) ? page : null);
      if (page && (await journalLocked(user, page))) locked.add(r.page_id);
    }
    const page = readable.get(r.page_id);
    if (!page || (r.row_id && !(await notificationHooks().recordAccess.mayHear(user.id, page, r.row_id)))) continue;
    reminders.push(toPageReminder(r, r.row_id && locked.has(page.id) ? "" : await titleOf(page, r.row_id || null), shownPageIcon(page.icon, page.kind), await reminderPaused(r, done), !!(await tasksOfReminder(r, done)).length));
  }
  return { reminders };
}

// What reminderPaused reads, kept for one round or list: the tasks of a
// document and the done rule of a database.
function doneCache() {
  return {
    tasks: new Map<string, { text: string; checked: number }[]>(),
    rules: new Map<string, ReturnType<typeof doneRule>>(),
  };
}
type DoneCache = ReturnType<typeof doneCache>;

// Is the task this reminder belongs to done (#1025)? A task in the page's or
// the record's document with the note as its text: done when every task
// with that text is closed (done or cancelled). Otherwise, for a record:
// done by its database's done rule. A page without such a task: never.
// The tasks in the page's or the record's document a reminder belongs to:
// those whose text is its note (none: a reminder of the page or record).
export async function tasksOfReminder(reminder: Pick<Stored, "page_id" | "row_id" | "note">, cache: DoneCache = doneCache()) {
  const note = reminder.note.trim();
  if (!note) return [];
  const rowId = reminder.row_id || "";
  const key = `${reminder.page_id}\u0000${rowId}`;
  if (!cache.tasks.has(key)) {
    const d = docTasksTable;
    cache.tasks.set(key, await orm.select({ text: d.text, checked: d.checked }).from(d).where(and(eq(d.page_id, reminder.page_id), eq(d.row_id, rowId))));
  }
  return cache.tasks.get(key)!.filter((t) => asNote(t.text) === note);
}

export async function reminderPaused(reminder: Pick<Stored, "page_id" | "row_id" | "note">, cache: DoneCache = doneCache()) {
  const rowId = reminder.row_id || null;
  const tasks = await tasksOfReminder(reminder, cache);
  if (tasks.length) return tasks.every((t) => Number(t.checked) === 1);
  if (!rowId) return false;
  if (!cache.rules.has(reminder.page_id)) {
    const [db] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, reminder.page_id)).limit(1);
    const settings: DoneDueSettings = db ? await notificationHooks().databases.settings(reminder.page_id) : {};
    cache.rules.set(reminder.page_id, db ? doneRule(JSON.parse(db.fields || "[]"), settings) : null);
  }
  const rule = cache.rules.get(reminder.page_id);
  if (!rule) return false;
  const [row] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, reminder.page_id))).limit(1);
  return !!row && isDone(rule, JSON.parse(row.cells || "{}"));
}

// Paused reminders whose task is open again: no longer paused, so they go
// out with this round (#1025). A batch per round, the longest unchecked
// first; those still paused wait for their next turn.
const PAUSED_BATCH = 200;
async function resumePageReminders(now: number, cache: DoneCache) {
  const paused = await orm.select(STORED).from(pr).where(isNotNull(pr.paused_at)).orderBy(asc(pr.paused_at), asc(pr.id)).limit(PAUSED_BATCH);
  for (const reminder of paused)
    await orm.update(pr).set({ paused_at: (await reminderPaused(reminder, cache)) ? now : null }).where(eq(pr.id, reminder.id));
}

// Sends what is due by `now`; returns how many notifications went out.
export async function processPageReminders(now = Date.now()) {
  const cache = doneCache();
  await resumePageReminders(now, cache);
  const due = await orm.select(STORED).from(pr).where(and(lte(pr.at, now), isNull(pr.paused_at))).orderBy(asc(pr.at)).limit(500);
  let fired = 0;
  for (const reminder of due) {
    // The whole page row goes to mayHear: raw, so no column is left out.
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", reminder.page_id);
    const rowId = reminder.row_id || null;
    // Still readable for the person (an active account, the page and the
    // record), and the page not in the trash: else it lapses unseen.
    const deliver =
      !!page && !page.deleted_at && (!rowId || (await orm.select({ one: sql`1` }).from(rowsTable).where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, page.id))).limit(1)).length > 0) && (await notificationHooks().recordAccess.mayHear(reminder.user_id, page, rowId));
    // Its task is done (#1025): kept, but not sent – checked when it is
    // due, so a task ticked off after the reminder was set counts too.
    if (deliver && (await reminderPaused(reminder, cache))) {
      await orm.update(pr).set({ paused_at: now }).where(eq(pr.id, reminder.id));
      continue;
    }
    const title = page && deliver ? await titleOf(page, rowId) : "";
    await transaction(async () => {
      // Gone already: another round or server sent it.
      if (!(await changes(orm.delete(pr).where(eq(pr.id, reminder.id)))) || !deliver) return;
      const [actor_id, subtype, severity, params, excerpt] = notificationFields({ subtype: "page_reminder", params: { page: title, ...(!!reminder.note && { note: reminder.note }) } });
      await orm.insert(notificationsTable).values({
        id: id(),
        user_id: reminder.user_id,
        body: `Erinnerung: „${title || "Ohne Titel"}“${reminder.note ? ` – ${reminder.note}` : ""}`,
        page_id: reminder.page_id,
        row_id: rowId,
        kind: "page_reminder",
        actor_id,
        subtype,
        severity,
        params,
        excerpt,
      });
      fired++;
    });
  }
  return fired;
}

const runtime: typeof globalThis & { flowplanPageReminderTimer?: ReturnType<typeof setInterval>; flowplanPageReminderRound?: boolean } = globalThis;
// One round; left out while the previous one still runs.
export async function pageReminderRound(onFired: () => void = () => {}, now = Date.now()) {
  if (runtime.flowplanPageReminderRound) return false;
  runtime.flowplanPageReminderRound = true;
  try {
    if (await workersPaused()) return true;
    if (await processPageReminders(now)) onFired();
    // The chat's messages sent later and its reminders (#951, modules/chat/chat-extras.ts).
    if (await notificationHooks().chat.dueRound(now)) onFired();
    // Scheduled meetings (#953): reminders, minutes pages of a series.
    if (await notificationHooks().scheduling.dueRound(now)) onFired();
    // Meeting rooms (#1472): released without a check-in, following their events.
    if (await notificationHooks().rooms.dueRound(now)) onFired();
    // Meetings sent to displays (#1518): over with their call, the room free.
    await notificationHooks().calls.extrasRound(now);
  } catch (error) {
    console.error("Page reminders failed", error);
  } finally {
    runtime.flowplanPageReminderRound = false;
  }
  return true;
}
export async function startPageReminderWorker(onFired: () => void) {
  if (runtime.flowplanPageReminderTimer) return;
  // Cluster mode: the leader only (modules/platform/cluster/leader.ts).
  const tick = () => leaderDuty("page-reminders", () => pageReminderRound(onFired));
  runtime.flowplanPageReminderTimer = setInterval(tick, 20_000);
  runtime.flowplanPageReminderTimer.unref();
  await tick();
}
