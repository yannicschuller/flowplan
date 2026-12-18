import { z } from "zod";
import { all, id, lockFor, one, run, transaction } from "@/modules/platform/db";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole } from "@/modules/workspaces/permissions";
import { rowRole } from "@/modules/record-access/row-access";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { requireRow } from "@/modules/record-access/require-row";
import { cellText } from "@/modules/database-model/database";
import {
  formatDateValue,
  validDateValue,
  validZone,
} from "@/modules/shared/date-values";
import { occurrenceDates, occurrenceValue, parseRecurrence } from "@/modules/shared/recurrence";
import {
  ARM_GRACE_MS,
  reminderOffsets,
  reminderTarget,
  type DateReminder,
} from "@/modules/database-model/date-reminder-options";
import { rememberTaskTarget } from "@/modules/notifications/notification-targets";
import { doneRule, isDone, settingsSchema, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";

export const MAX_REMINDERS_PER_USER = 1000;
export {
  reminderLabel,
  reminderOffsets,
  reminderTarget,
  type DateReminder,
} from "@/modules/database-model/date-reminder-options";

const setSchema = z.object({
  pageId: z.string().uuid(),
  rowId: z.string().uuid(),
  fieldId: z.string().min(1).max(200),
  offset: z.number().int().min(0).max(10080).nullable(),
  timeZone: z.string().max(100),
});

async function dateField(pageId: string, fieldId: string) {
  const stored = await one<{ fields: string }>(
    "SELECT fields FROM databases WHERE page_id=?",
    pageId,
  );
  if (!stored) return undefined;
  const fields: Field[] = JSON.parse(stored.fields);
  const field = fields.find((f) => f.id === fieldId);
  return field?.type === "date" ? field : undefined;
}

// Reminders are personal: anyone who can read the database may set their own,
// including viewers and locked pages, without changing the record itself.
export async function setDateReminder(user: Identity, input: Parameters<CommandRunner>[1]) {
  const parsed = setSchema.parse(input);
  const { row, page } = await requireRow(user, parsed.pageId, parsed.rowId);
  const field = await dateField(parsed.pageId, parsed.fieldId);
  // A property hidden from this person by its read rule
  // (modules/record-access/field-access.ts) counts as missing: a reminder would tell its name
  // and value. An own reminder set before the rule changed can still go.
  const hidden = !!field && (await hiddenFieldsFor(user, page)).has(field.id);
  if (!field || (hidden && parsed.offset !== null))
    throw new HttpError(400, "Datumseigenschaft fehlt.");
  if (parsed.offset === null) {
    const removed = await run(
      "DELETE FROM date_reminders WHERE user_id=? AND row_id=? AND field_id=?",
      user.id,
      row.id,
      parsed.fieldId,
    );
    if (hidden && !removed.changes)
      throw new HttpError(400, "Datumseigenschaft fehlt.");
    return { ok: true, reminder: null };
  }
  if (!validZone(parsed.timeZone))
    throw new HttpError(400, "Ungültige Zeitzone.");
  const cells: Row["cells"] = JSON.parse(String(row.cells));
  const value = cells[parsed.fieldId];
  if (!validDateValue(value))
    throw new HttpError(400, "Bitte zuerst ein Datum eintragen.");
  if (!reminderOffsets(value).includes(parsed.offset))
    throw new HttpError(400, "Diese Erinnerung passt nicht zum Datum.");
  // In the command's transaction: a person's reminders are counted one at a time.
  await lockFor(`date-reminders:${user.id}`);
  const existing = await one(
    "SELECT 1 FROM date_reminders WHERE user_id=? AND row_id=? AND field_id=?",
    user.id,
    row.id,
    parsed.fieldId,
  );
  if (
    !existing &&
    ((await one<{ n: number }>(
      "SELECT COUNT(*) n FROM date_reminders WHERE user_id=?",
      user.id,
    ))?.n ?? 0) >= MAX_REMINDERS_PER_USER
  )
    throw new HttpError(
      400,
      `Maximal ${MAX_REMINDERS_PER_USER.toLocaleString("de-DE")} Erinnerungen je Person.`,
    );
  await run(
    `INSERT INTO date_reminders(user_id,page_id,row_id,field_id,offset_minutes,time_zone,observed_value,armed_at,fired_value)
     VALUES(?,?,?,?,?,?,?,?,NULL)
     ON CONFLICT(user_id,row_id,field_id) DO UPDATE SET offset_minutes=excluded.offset_minutes,
     time_zone=excluded.time_zone,observed_value=excluded.observed_value,armed_at=excluded.armed_at,fired_value=NULL`,
    user.id,
    parsed.pageId,
    row.id,
    parsed.fieldId,
    parsed.offset,
    parsed.timeZone,
    value,
    Date.now(),
  );
  const target = reminderTarget(value, parsed.offset, parsed.timeZone);
  return {
    ok: true,
    reminder: {
      rowId: row.id,
      fieldId: parsed.fieldId,
      offset: parsed.offset,
      timeZone: parsed.timeZone,
    },
    past: !target || target.epochMilliseconds < Date.now() - ARM_GRACE_MS,
  };
}

export async function listDateReminders(
  user: Identity,
  pageId: string,
): Promise<DateReminder[]> {
  return (await all<{
    row_id: string;
    field_id: string;
    offset_minutes: number;
    time_zone: string;
  }>(
    "SELECT row_id,field_id,offset_minutes,time_zone FROM date_reminders WHERE page_id=? AND user_id=?",
    pageId,
    user.id,
  )).map((r) => ({
    rowId: r.row_id,
    fieldId: r.field_id,
    offset: r.offset_minutes,
    timeZone: r.time_zone,
  }));
}

// A database's stored settings; unreadable ones count as none.
function storedSettings(raw: string | null | undefined): DatabaseSettings {
  try {
    return settingsSchema.parse(JSON.parse(raw || "{}"));
  } catch {
    return {};
  }
}

type Due = {
  user_id: string;
  page_id: string;
  row_id: string;
  field_id: string;
  offset_minutes: number;
  time_zone: string;
  observed_value: string | null;
  armed_at: number;
  fired_value: string | null;
  cells: string;
  recurrence: string;
  disabled: number;
};

// A round stops after this much time and the next one goes on after the
// last reminder it handled, so a large or costly set of reminders cannot
// hold the shared process (#492).
export const REMINDER_ROUND_BUDGET_MS = 10000;
// Older occurrences of a repeating entry are looked at only this far back.
const OLDEST_OCCURRENCE_MS = 366 * 86400000;
const reminderKey = (r: Pick<Due, "user_id" | "row_id" | "field_id">) =>
  `${r.user_id}\u0000${r.row_id}\u0000${r.field_id}`;
const cursor: typeof globalThis & {
  flowplanReminderCursor?: string | null;
} = globalThis;

// Returns the number of created inbox notifications. Inserting a notification
// queues push deliveries through the existing trigger.
export async function processDateReminders(
  now = Date.now(),
  budgetMs = REMINDER_ROUND_BUDGET_MS,
) {
  let fired = 0;
  const started = performance.now();
  const reminders = (await all<Due>(
    `SELECT r.*,w.cells,w.recurrence,u.disabled FROM date_reminders r
     JOIN rows w ON w.id=r.row_id AND w.page_id=r.page_id
     JOIN users u ON u.id=r.user_id`,
  )).map((r) => ({ ...r, key: reminderKey(r) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  // Go on after the reminder where the last round ran out of time.
  const after = cursor.flowplanReminderCursor;
  cursor.flowplanReminderCursor = null;
  if (after) {
    const at = reminders.findIndex((r) => r.key > after);
    if (at > 0) reminders.push(...reminders.splice(0, at));
  }
  const fields = new Map<string, Field[]>();
  const done = new Map<string, ReturnType<typeof doneRule>>();
  // Per person and page: the properties hidden from them (read rules).
  const hiddenFor = new Map<string, Set<string>>();
  for (const [index, reminder] of reminders.entries()) {
    if (index && performance.now() - started > budgetMs) {
      cursor.flowplanReminderCursor = reminders[index - 1].key;
      break;
    }
    if (!fields.has(reminder.page_id)) {
      const stored = await one<{ fields: string; settings: string | null }>(
        "SELECT fields,settings FROM databases WHERE page_id=?",
        reminder.page_id,
      );
      const list: Field[] = stored ? JSON.parse(stored.fields) : [];
      fields.set(reminder.page_id, list);
      done.set(reminder.page_id, doneRule(list, storedSettings(stored?.settings)));
    }
    const field = fields
      .get(reminder.page_id)!
      .find((f) => f.id === reminder.field_id);
    const key = [reminder.user_id, reminder.row_id, reminder.field_id];
    if (field?.type !== "date") {
      await run(
        "DELETE FROM date_reminders WHERE user_id=? AND row_id=? AND field_id=?",
        ...key,
      );
      continue;
    }
    const cells: Row["cells"] = JSON.parse(reminder.cells);
    const raw = cells[field.id];
    const value = validDateValue(raw) ? raw : null;
    let armed = reminder.armed_at;
    if (value !== reminder.observed_value) {
      // A changed date re-arms the reminder from now on.
      armed = now;
      await run(
        "UPDATE date_reminders SET observed_value=?,armed_at=? WHERE user_id=? AND row_id=? AND field_id=?",
        value,
        now,
        ...key,
      );
    }
    if (!value || reminder.disabled) continue;
    // Repeating entries remind for every occurrence: the latest due one that
    // has not fired yet.
    const rule = parseRecurrence(reminder.recurrence);
    const zone = validZone(reminder.time_zone) ? reminder.time_zone : "UTC";
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    // Occurrences move in the person's zone (09:00 stays 09:00 after a clock
    // change). Only the last days matter: an offset is at most a week, and a
    // window from `armed` would stop at the occurrence limit of a long daily
    // series. Older ones count only when nothing is due recently.
    const occurrences = (from: number, to: number, limit?: number) =>
      rule
        ? occurrenceDates(value, rule, day(from - 86400000), day(to), limit, zone).map((date) =>
            occurrenceValue(value, value, date, zone),
          )
        : [];
    const recent = Math.max(armed, now - 8 * 86400000);
    let candidates = [value, ...occurrences(recent, now + 8 * 86400000)];
    const isDue = (occurrence: string) => {
      const target = reminderTarget(occurrence, reminder.offset_minutes, reminder.time_zone);
      return !!target && target.epochMilliseconds <= now && target.epochMilliseconds >= armed - ARM_GRACE_MS;
    };
    // Older ones only from a year back: a series begun long ago (or armed
    // long ago) costs no more than a new one (#492).
    const oldest = Math.max(armed, now - OLDEST_OCCURRENCE_MS);
    if (rule && oldest < recent && !candidates.slice(1).some(isDue))
      candidates = [value, ...occurrences(oldest, recent, 20000), ...candidates.slice(1)];
    const occurrence = candidates.filter(isDue).at(-1);
    if (!occurrence || occurrence === reminder.fired_value) continue;
    // A done record (#1025: its status or checkbox, by the database's done
    // rule) is not reminded of. Nothing is marked: once it is open again,
    // the occurrence still due goes out.
    if (isDone(done.get(reminder.page_id) ?? null, cells)) continue;
    const page = await one<Page>(
      "SELECT * FROM pages WHERE id=? AND deleted_at IS NULL",
      reminder.page_id,
    );
    // Missing access keeps the reminder; it may fire after access returns.
    const person: Identity = { id: reminder.user_id, disabled: reminder.disabled, groups: [], isAdmin: false, name: "", email: "", created_at: "" };
    const role = page ? await pageRole(person, page) : null;
    if (!page || !role) continue;
    // Likewise while the record is hidden from the person (made private).
    const target = await one<{ id: string; access: string; created_by: string }>(
      "SELECT id,access,created_by FROM rows WHERE id=?",
      reminder.row_id,
    );
    if (!target || !(await rowRole(person, page, target))) continue;
    // … and while a read rule hides the property from them: the notification
    // names it and its value (modules/record-access/field-access.ts, #490).
    const hiddenKey = `${reminder.user_id}:${reminder.page_id}`;
    if (!hiddenFor.has(hiddenKey))
      hiddenFor.set(hiddenKey, await hiddenFieldsFor(person, page, fields.get(reminder.page_id)!, role));
    if (hiddenFor.get(hiddenKey)!.has(field.id)) continue;
    const titleField = fields.get(reminder.page_id)![0];
    const title =
      (titleField && cellText(cells[titleField.id]).slice(0, 200)) ||
      "Ohne Titel";
    await transaction(async () => {
      if (
        !(await run(
          "UPDATE date_reminders SET fired_value=? WHERE user_id=? AND row_id=? AND field_id=? AND observed_value=? AND fired_value IS DISTINCT FROM ?",
          occurrence,
          ...key,
          value,
          occurrence,
        )).changes
      )
        return;
      const notificationId = id();
      await run(
        `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,'reminder',${NOTIFICATION_FIELD_VALUES})`,
        notificationId,
        reminder.user_id,
        `Erinnerung: „${title}“ – ${field.name}: ${formatDateValue(occurrence, reminder.time_zone)}`,
        reminder.page_id,
        reminder.row_id,
        // The raw date and zone (#1157): push, the desktop app and the inbox
        // word the date in the reader's language and clock
        // (modules/notifications/notification-body.ts); `date` stays for older clients.
        // Upstream keeps a property's own time format (#1276) as `clock`;
        // this UI always shows 24 hours, so none is sent.
        ...notificationFields({ subtype: "date_reminder", params: { record: title, field: field.name, date: formatDateValue(occurrence, reminder.time_zone), value: occurrence, zone: reminder.time_zone } }),
      );
      // "Done" and "Tomorrow" on the app's notification (modules/notifications/notification-actions.ts).
      await rememberTaskTarget(notificationId, { type: "row", pageId: reminder.page_id, rowId: reminder.row_id, fieldId: field.id });
      fired++;
    });
  }
  return fired;
}

const runtime: typeof globalThis & {
  flowplanReminderTimer?: ReturnType<typeof setInterval>;
  flowplanReminderRound?: boolean;
} = globalThis;
// One worker round; false when it was left out because the previous one
// still runs. In cluster mode leaderDuty already leaves such a tick out;
// outside it this keeps rounds from piling up (#492).
export async function dateReminderRound(onFired: () => void = () => {}) {
  if (runtime.flowplanReminderRound) return false;
  runtime.flowplanReminderRound = true;
  try {
    if (await workersPaused()) return true;
    if (await processDateReminders()) onFired();
  } catch (error) {
    console.error("Date reminders failed", error);
  } finally {
    runtime.flowplanReminderRound = false;
  }
  return true;
}
export async function startReminderWorker(onFired: () => void) {
  if (runtime.flowplanReminderTimer) return;
  // Cluster mode: the leader only (modules/platform/cluster/leader.ts).
  const tick = () => leaderDuty("date-reminders", () => dateReminderRound(onFired));
  runtime.flowplanReminderTimer = setInterval(tick, 30000);
  runtime.flowplanReminderTimer.unref();
  await tick();
}
