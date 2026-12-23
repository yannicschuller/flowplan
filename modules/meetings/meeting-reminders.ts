// The reminder when a meeting starts (#199): a meeting block linked to a
// calendar event (the block's event picker, or the journal's meeting note
// for an appointment) reminds the person who linked it when the event
// starts – a few minutes before a timed event (5, one of the date
// reminders' offsets), at 09:00 on the day of an all-day one
// (modules/database-model/date-reminder-options.ts reminderTarget). The notification is a
// "reminder" (inbox, push, e-mail and chat apps as the person set it up for
// date reminders) and opens the page at the block.
//
//   meeting_reminders(meeting_id, user_id, page_id, row_id, event_key, title, remind_at, fired_at)
//
// One per block: linking another event replaces it. fired_at makes it fire
// once per event occurrence (the key carries the date). Before it fires the
// worker checks again that the block is still there with that event, that
// the person may still read the page (and the record) and that the account
// is active; a journal behind a PIN gets the general notice only (the push
// and the inbox hide the text while it is locked). Paused with the other
// workers while the instance moves or is read-only.
import { z } from "zod";
import { and, asc, eq, isNull, lte, sql } from "drizzle-orm";
import { id as newId, one, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { meetingRemindersTable } from "@/modules/platform/db-schema/meeting-reminders";
import { MEETING_COPY, documentNode, findMeeting, storedPageDocument } from "./meeting-store";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import { rowRole } from "@/modules/record-access/row-access";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { validBlockId } from "@/modules/document-model/block-ids";
import { reminderTarget } from "@/modules/database-model/date-reminder-options";
import { validZone } from "@/modules/shared/date-values";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import type { Identity, Page } from "@/modules/shared/types";

// Minutes before a timed event (one of the date reminders' offsets).
const MEETING_REMINDER_MINUTES = 5;
// A reminder whose moment passed longer ago than this (server down) is
// not sent any more: the meeting is over.
const STALE_MS = 2 * 60 * 60_000;

// When the reminder is due, or null for a start the server cannot read.
export function meetingReminderAt(start: string, timed: boolean, zone: string) {
  const tz = validZone(zone) ? zone : "UTC";
  const target = reminderTarget(start, timed ? MEETING_REMINDER_MINUTES : 0, tz);
  if (target) return target.epochMilliseconds;
  const parsed = Date.parse(start);
  return Number.isFinite(parsed) ? parsed - (timed ? MEETING_REMINDER_MINUTES * 60_000 : 0) : null;
}

export async function setMeetingReminder(
  user: Pick<Identity, "id">,
  input: { meetingId: string; pageId: string; rowId: string | null; eventKey: string; title: string; start: string; timed: boolean; zone: string },
) {
  const at = meetingReminderAt(input.start, input.timed, input.zone);
  if (at === null) return null;
  const r = meetingRemindersTable;
  await orm
    .insert(r)
    .values({
      meeting_id: input.meetingId,
      user_id: user.id,
      page_id: input.pageId,
      row_id: input.rowId,
      event_key: input.eventKey.slice(0, 600),
      title: input.title.slice(0, 300),
      remind_at: at,
      fired_at: null,
      created_at: Date.now(),
    })
    .onConflictDoUpdate({
      target: r.meeting_id,
      // SET reads the stored row: the same event at the same time keeps fired_at.
      set: {
        user_id: sql`excluded.user_id`,
        page_id: sql`excluded.page_id`,
        row_id: sql`excluded.row_id`,
        title: sql`excluded.title`,
        remind_at: sql`excluded.remind_at`,
        fired_at: sql`CASE WHEN ${r.event_key}=excluded.event_key AND ${r.remind_at}=excluded.remind_at THEN ${r.fired_at} ELSE NULL END`,
        event_key: sql`excluded.event_key`,
      },
    });
  return at;
}

const linkInput = z.object({
  pageId: z.uuid(),
  rowId: z.uuid().nullable().optional(),
  // null: the block has no event any more.
  event: z.string().min(1).max(600).nullable(),
  title: z.string().max(300).default(""),
  start: z.string().max(40).default(""),
  timed: z.boolean().default(false),
  zone: z.string().max(100).default("UTC"),
});
// The block's event picker (POST /api/meetings/{id}/event): the person who
// links the event is reminded. Needs edit rights on the page, like the link.
export async function linkMeetingEvent(user: Identity, meetingId: string, raw: Parameters<typeof linkInput.parse>[0]) {
  if (user.demo || user.apiScope) throw new HttpError(403, "Hier nicht verfügbar.");
  const id = z.uuid().parse(meetingId);
  const b = linkInput.parse(raw);
  const rowId = b.rowId || null;
  const page = rowId ? (await requireRow(user, b.pageId, rowId, true)).page : await requirePage(user, b.pageId, true);
  await requireUnlocked(user, page);
  const [existing] = await orm
    .select({ page_id: meetingRemindersTable.page_id, row_id: meetingRemindersTable.row_id })
    .from(meetingRemindersTable)
    .where(eq(meetingRemindersTable.meeting_id, id))
    .limit(1);
  // A block id belongs to one page (a copy gets its own in the editor).
  if (existing && (existing.page_id !== page.id || (existing.row_id || null) !== rowId)) throw new HttpError(409, MEETING_COPY);
  if (!b.event || !b.start) {
    await orm.delete(meetingRemindersTable).where(eq(meetingRemindersTable.meeting_id, id));
    return { reminder: null };
  }
  const at = await setMeetingReminder(user, { meetingId: id, pageId: page.id, rowId, eventKey: b.event, title: b.title, start: b.start, timed: b.timed, zone: b.zone });
  return { reminder: at };
}

// The meeting block in the stored document (page or record), or null;
// a record without a document is not given one here.
async function storedMeeting(pageId: string, rowId: string | null, meetingId: string) {
  const stored = rowId
    ? (await orm.select({ state: rowDocumentsTable.state, html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, rowId)).limit(1))[0]
    : await storedPageDocument(pageId);
  return stored ? (findMeeting(documentNode(stored), meetingId)?.node ?? null) : null;
}

export async function processMeetingReminders(now = Date.now()) {
  let fired = 0;
  const r = meetingRemindersTable;
  const due = await orm
    .select({
      meeting_id: r.meeting_id,
      user_id: r.user_id,
      page_id: r.page_id,
      row_id: r.row_id,
      event_key: r.event_key,
      title: r.title,
      remind_at: r.remind_at,
      disabled: usersTable.disabled,
      name: usersTable.name,
      email: usersTable.email,
      created_at: usersTable.created_at,
    })
    .from(r)
    .innerJoin(usersTable, eq(usersTable.id, r.user_id))
    .where(and(isNull(r.fired_at), lte(r.remind_at, now)))
    .orderBy(asc(r.remind_at))
    .limit(500);
  for (const reminder of due) {
    // Too late (the server was down): dropped without a message.
    if (reminder.remind_at < now - STALE_MS) {
      await orm.update(r).set({ fired_at: now }).where(and(eq(r.meeting_id, reminder.meeting_id), isNull(r.fired_at)));
      continue;
    }
    if (reminder.disabled) continue;
    // Raw: the whole page row, read as a Page.
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", reminder.page_id);
    const person: Identity = {
      id: reminder.user_id,
      name: reminder.name,
      email: reminder.email,
      created_at: reminder.created_at ?? "",
      disabled: reminder.disabled ?? 0,
      groups: [],
      isAdmin: false,
    };
    // Missing access keeps the reminder; it may fire after access returns.
    if (!page || !(await pageRole(person, page))) continue;
    if (reminder.row_id) {
      const [row] = await orm
        .select({ id: rowsTable.id, access: rowsTable.access, created_by: rowsTable.created_by })
        .from(rowsTable)
        .where(and(eq(rowsTable.id, reminder.row_id), eq(rowsTable.page_id, page.id)))
        .limit(1);
      if (!row || !(await rowRole(person, page, row))) continue;
    }
    // The block removed, or linked to another event since: no reminder.
    const block = await storedMeeting(page.id, reminder.row_id, reminder.meeting_id);
    if (!block || String(block.attrs.event || "") !== reminder.event_key) {
      await orm.delete(r).where(and(eq(r.meeting_id, reminder.meeting_id), eq(r.event_key, reminder.event_key)));
      continue;
    }
    const title = String(block.attrs.title || reminder.title || "").trim().slice(0, 200) || "Besprechung";
    const blockId = validBlockId(block.attrs.blockId);
    await transaction(async () => {
      // Once per event occurrence, also with two workers at once.
      if (!(await changes(orm.update(r).set({ fired_at: now }).where(and(eq(r.meeting_id, reminder.meeting_id), eq(r.event_key, reminder.event_key), isNull(r.fired_at)))))) return;
      await orm.insert(notificationsTable).values({
        id: newId(),
        user_id: reminder.user_id,
        body: `Die Besprechung „${title}“ beginnt gleich.`,
        page_id: page.id,
        row_id: reminder.row_id,
        kind: "reminder",
        link: blockId ? `block:${blockId}` : null,
      });
      fired++;
    });
  }
  return fired;
}

const runtime: typeof globalThis & { flowplanMeetingReminderTimer?: ReturnType<typeof setInterval> } = globalThis;
// One round: the reminders fired, null when it did not run – while the
// instance moves or meetings are switched off for it (#386).
export async function meetingReminderRound(now?: number): Promise<number | null> {
  if ((await workersPaused()) || (await moduleOff("meetings"))) return null;
  return await processMeetingReminders(now);
}
export function startMeetingReminderWorker(onFired: () => void) {
  if (runtime.flowplanMeetingReminderTimer) return;
  // Cluster mode: the leader only.
  const tick = () => {
    leaderDuty("meeting-reminders", async () => {
      try {
        if (await meetingReminderRound()) onFired();
      } catch (error) {
        console.error("Besprechungserinnerungen fehlgeschlagen", error);
      }
    }).catch((error) => console.error("Besprechungserinnerungen fehlgeschlagen", error));
  };
  runtime.flowplanMeetingReminderTimer = setInterval(tick, 30_000);
  runtime.flowplanMeetingReminderTimer.unref();
  tick();
}
