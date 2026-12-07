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
// workspace or deleting the account removes it (schema 150, lib/db.ts).
//
// The worker (startPageReminderWorker) runs on the cluster's leader only,
// every 20 seconds: everything due by now goes out, so reminders missed
// while the server was down arrive at the next start (catch-up). Each one
// is deleted in the same transaction as its notification is written – a
// second round, or a second server, finds nothing left to send.
import { z } from "zod";
import { all, id, one, run, transaction } from "./db";
import { HttpError } from "./auth";
import { pageRole, requirePage } from "./permissions";
import { requireRow } from "./row-documents";
import { mayHear } from "./comment-recipients";
import { cellText } from "./cell-text";
import { isEncryptedPage } from "./e2ee-server";
import { validZone } from "./date-values";
import { leaderDuty } from "./cluster/leader";
import { workersPaused } from "./instance-read-only";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";
import type { Field, Identity, Page } from "./types";

export const MAX_PAGE_REMINDERS = 500;
export const PAGE_REMINDER_NOTE_MAX = 300;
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
};
type Stored = { id: string; user_id: string; workspace_id: string; page_id: string; row_id: string | null; at: number; time_zone: string; note: string; created_at: number };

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
  const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", rowId, page.id);
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]") as Field[];
  const cells = row ? (JSON.parse(row.cells || "{}") as Record<string, unknown>) : {};
  return (fields[0] && cellText(cells[fields[0].id]).slice(0, 200)) || "";
}
function shape(r: Stored, title: string, icon: string): PageReminder {
  return {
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
export async function setPageReminder(user: Identity, input: unknown, now = Date.now()) {
  const b = pageReminderInput.parse(input);
  const page = await requirePage(user, b.pageId);
  const rowId = b.rowId || null;
  if (rowId) await requireRow(user, page.id, rowId);
  if (b.timeZone && !validZone(b.timeZone)) throw new HttpError(400, "Ungültige Zeitzone.");
  const zone = b.timeZone || "UTC";
  const at = Math.floor((typeof b.at === "number" ? b.at : Date.parse(b.at)) / MINUTE) * MINUTE;
  // The current minute still counts (it goes out with the next round).
  if (at < Math.floor(now / MINUTE) * MINUTE) throw new HttpError(400, "Der Zeitpunkt liegt in der Vergangenheit.");
  if (at > now + LATEST) throw new HttpError(400, "Der Zeitpunkt liegt zu weit in der Zukunft.");
  const note = b.note || "";
  // Nothing of an end-to-end encrypted page is kept in plain text.
  if (note && (await isEncryptedPage(page))) throw new HttpError(409, "Eine Notiz ist bei verschlüsselten Seiten nicht möglich.");
  let stored: Stored;
  if (b.id) {
    const own = await one<Stored>("SELECT * FROM page_reminders WHERE id=? AND user_id=?", b.id, user.id);
    if (!own) throw new HttpError(404, "Erinnerung nicht gefunden.");
    if (own.page_id !== page.id || (own.row_id || null) !== rowId) throw new HttpError(400, "Die Erinnerung gehört zu einer anderen Seite.");
    await run("UPDATE page_reminders SET at=?,time_zone=?,note=? WHERE id=? AND user_id=?", at, zone, note, own.id, user.id);
    stored = { ...own, at, time_zone: zone, note };
  } else {
    const count = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM page_reminders WHERE user_id=?", user.id))?.n || 0);
    if (count >= MAX_PAGE_REMINDERS) throw new HttpError(400, "Du hast schon zu viele offene Erinnerungen.");
    stored = { id: id(), user_id: user.id, workspace_id: page.workspace_id, page_id: page.id, row_id: rowId, at, time_zone: zone, note, created_at: now };
    await run(
      "INSERT INTO page_reminders(id,user_id,workspace_id,page_id,row_id,at,time_zone,note,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      stored.id,
      user.id,
      stored.workspace_id,
      page.id,
      rowId,
      at,
      zone,
      note,
      now,
    );
  }
  return { reminder: shape(stored, await titleOf(page, rowId), page.icon || "") };
}

// Command "pageReminder.delete": only the person's own.
export async function deletePageReminder(user: Identity, input: unknown) {
  const b = z.object({ id: z.uuid() }).parse(input);
  const removed = await run("DELETE FROM page_reminders WHERE id=? AND user_id=?", b.id, user.id);
  if (!removed.changes) throw new HttpError(404, "Erinnerung nicht gefunden.");
  return { ok: true };
}

// Command "pageReminder.list": the person's open reminders, soonest first –
// all of them, or those of one workspace, page or record. Pages they can no
// longer read are left out (their reminders lapse when due).
export async function listPageReminders(user: Identity, input: unknown) {
  const b = z
    .object({ workspaceId: z.uuid().optional(), pageId: z.uuid().optional(), rowId: z.uuid().nullable().optional() })
    .parse(input ?? {});
  const where = ["r.user_id=?", "p.deleted_at IS NULL"];
  const params: (string | null)[] = [user.id];
  const add = (clause: string, value: string | null) => {
    where.push(clause);
    params.push(value);
  };
  if (b.workspaceId) add("r.workspace_id=?", b.workspaceId);
  if (b.pageId) add("r.page_id=?", b.pageId);
  if (b.rowId !== undefined) add("r.row_id IS NOT DISTINCT FROM ?", b.rowId);
  const rows = await all<Stored & { title: string; icon: string }>(
    `SELECT r.*,p.title,p.icon FROM page_reminders r JOIN pages p ON p.id=r.page_id WHERE ${where.join(" AND ")} ORDER BY r.at,r.created_at LIMIT ${MAX_PAGE_REMINDERS}`,
    ...params,
  );
  const readable = new Map<string, Page | null>();
  const reminders: PageReminder[] = [];
  for (const r of rows) {
    if (!readable.has(r.page_id)) {
      const page = await one<Page>("SELECT * FROM pages WHERE id=?", r.page_id);
      readable.set(r.page_id, page && (await pageRole(user, page)) ? page : null);
    }
    const page = readable.get(r.page_id);
    if (!page || (r.row_id && !(await mayHear(user.id, page, r.row_id)))) continue;
    reminders.push(shape(r, await titleOf(page, r.row_id || null), r.icon || ""));
  }
  return { reminders };
}

// Sends what is due by `now`; returns how many notifications went out.
export async function processPageReminders(now = Date.now()) {
  const due = await all<Stored>("SELECT * FROM page_reminders WHERE at<=? ORDER BY at LIMIT 500", now);
  let fired = 0;
  for (const reminder of due) {
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", reminder.page_id);
    const rowId = reminder.row_id || null;
    // Still readable for the person (an active account, the page and the
    // record), and the page not in the trash: else it lapses unseen.
    const deliver =
      !!page && !page.deleted_at && (!rowId || !!(await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", rowId, page.id))) && (await mayHear(reminder.user_id, page, rowId));
    const title = page && deliver ? await titleOf(page, rowId) : "";
    await transaction(async () => {
      // Gone already: another round or server sent it.
      if (!(await run("DELETE FROM page_reminders WHERE id=?", reminder.id)).changes || !deliver) return;
      await run(
        `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,'page_reminder',${NOTIFICATION_FIELD_VALUES})`,
        id(),
        reminder.user_id,
        `Erinnerung: „${title || "Ohne Titel"}“${reminder.note ? ` – ${reminder.note}` : ""}`,
        reminder.page_id,
        rowId,
        ...notificationFields({ subtype: "page_reminder", params: { page: title, ...(reminder.note ? { note: reminder.note } : {}) } }),
      );
      fired++;
    });
  }
  return fired;
}

const runtime = globalThis as typeof globalThis & { flowplanPageReminderTimer?: ReturnType<typeof setInterval>; flowplanPageReminderRound?: boolean };
// One round; left out while the previous one still runs.
export async function pageReminderRound(onFired: () => void = () => {}, now = Date.now()) {
  if (runtime.flowplanPageReminderRound) return false;
  runtime.flowplanPageReminderRound = true;
  try {
    if (await workersPaused()) return true;
    if (await processPageReminders(now)) onFired();
    // The chat's messages sent later and its reminders (#951, lib/chat-extras.ts).
    if (await (await import("./chat-extras")).chatDueRound(now)) onFired();
    // Scheduled meetings (#953): reminders, minutes pages of a series.
    if (await (await import("./scheduling/reminders")).schedulingDueRound(now)) onFired();
  } catch (error) {
    console.error("Page reminders failed", error);
  } finally {
    runtime.flowplanPageReminderRound = false;
  }
  return true;
}
export async function startPageReminderWorker(onFired: () => void) {
  if (runtime.flowplanPageReminderTimer) return;
  // Cluster mode: the leader only (lib/cluster/leader.ts).
  const tick = () => leaderDuty("page-reminders", () => pageReminderRound(onFired));
  runtime.flowplanPageReminderTimer = setInterval(tick, 20_000);
  runtime.flowplanPageReminderTimer.unref();
  await tick();
}
