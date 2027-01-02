// Time tracking: a "time" property sums the time worked on a record. People
// start and stop a timer (one running timer per person – starting another
// stops the first) or add time by hand; the property holds the total in
// seconds, the entries keep who worked when (weekly report).
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { validZone } from "./date-values";
import { all, id, one, run, nowText } from "./db";
import { HttpError } from "./auth";
import { isGuest, pageRole, requirePage } from "./permissions";
import { mayHear } from "./comment-recipients";
import { hiddenRowIds } from "./row-access";
import { requireRow } from "./row-documents";
import { requireUnlocked } from "./journal-extras";
import { assertFieldsWritable, hiddenFieldsFor } from "./field-access";
import { recordTitle } from "./record-title";
import type { Field, Identity, Page } from "./types";
import { markLiveActivity } from "./live-activity-queue";

type Entry = { id: string; page_id: string; row_id: string; field_id: string; user_id: string; start: number; end: number | null; note: string; billing?: string; added_by?: string | null };

const fieldsOf = async (pageId: string) =>
  JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]") as Field[];
async function timeField(pageId: string, fieldId: string) {
  const field = (await fieldsOf(pageId)).find((f) => f.id === fieldId && f.type === "time");
  if (!field) throw new HttpError(400, "Keine Eigenschaft für Zeiterfassung.");
  return field;
}
// The local calendar day (weeks start on Monday in the server's time zone).
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// Where time added by hand goes (#1044): on the chosen day in the person's
// time zone (the server's when none is given), from 9:00 – earlier when it
// would run past midnight, so the whole duration stays on that day (and in
// that week).
export function manualEntryStart(date: string, minutes: number, zone?: string) {
  let day: Temporal.PlainDate;
  try {
    day = Temporal.PlainDate.from(date);
  } catch {
    return null;
  }
  const tz = zone && validZone(zone) ? zone : Temporal.Now.timeZoneId();
  const midnight = day.toZonedDateTime({ timeZone: tz }).epochMilliseconds;
  const nextMidnight = day.add({ days: 1 }).toZonedDateTime({ timeZone: tz }).epochMilliseconds;
  const nine = day.toZonedDateTime({ timeZone: tz, plainTime: "09:00" }).epochMilliseconds;
  return Math.max(midnight, Math.min(nine, nextMidnight - minutes * 60_000));
}
const seconds = (e: Pick<Entry, "start" | "end">, now = Date.now()) => Math.max(0, Math.round(((e.end ?? now) - e.start) / 1000));

// The property's value: all finished entries of the record.
async function refreshTotal(pageId: string, rowId: string, fieldId: string) {
  const total = (await all<Entry>(`SELECT * FROM time_entries WHERE row_id=? AND field_id=? AND "end" IS NOT NULL`, rowId, fieldId)).reduce(
    (sum, e) => sum + seconds(e),
    0,
  );
  const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", rowId, pageId);
  if (!row) return;
  const cells = JSON.parse(row.cells);
  cells[fieldId] = total;
  await run("UPDATE rows SET cells=?,version=version+1,updated_at=? WHERE id=?", JSON.stringify(cells), nowText(), rowId);
}

// Also for focus sessions of the mobile app, which end at a set time
// (lib/mobile-widgets.ts).
export async function stopRunning(userId: string, now = Date.now()) {
  const running = await all<Entry>(`SELECT * FROM time_entries WHERE user_id=? AND "end" IS NULL`, userId);
  for (const e of running) {
    await run(`UPDATE time_entries SET "end"=? WHERE id=?`, Math.max(now, e.start), e.id);
    await refreshTotal(e.page_id, e.row_id, e.field_id);
  }
  // The timer's Live Activity on the person's phones (lib/live-activity-push.ts).
  if (running.length) await markLiveActivity(userId, "timer");
}

// #1030: "Timer gestartet · Rückgängig" – how long after starting a timer
// time.undoStart still takes it back.
export const UNDO_START_MS = 2 * 60_000;

const target = z.object({ rowId: z.uuid(), fieldId: z.string().min(1).max(500) });
// A time property can carry its own read and write rule (and is hidden
// with the estimate it reads, lib/field-access.ts): its entries and total
// only for people who may read it, its timer only for those who may write it.
async function assertTimeWritable(user: Identity, page: Page, fieldId: string) {
  await assertFieldsWritable(user, page, await fieldsOf(page.id), [fieldId]);
}

// #1774: owners of the database add time for other members of the workspace
// (freelancers who do not track theirs). It counts as that person's time;
// the entry says who added it. A guest sees nobody else of the workspace.
const mayAddForOthers = async (user: Identity, page: Page) => (await pageRole(user, page)) === "owner" && !(await isGuest(user, page.workspace_id));
async function assertAddsFor(user: Identity, page: Page, rowId: string, personId: string) {
  if (!(await mayAddForOthers(user, page))) throw new HttpError(403, "Nur Verantwortliche der Datenbank tragen Zeit für andere nach.");
  const member = await one("SELECT 1 FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.user_id=? AND u.disabled=0", page.workspace_id, personId);
  if (!member) throw new HttpError(404, "Person nicht gefunden.");
  if (!(await mayHear(personId, page, rowId))) throw new HttpError(400, "Diese Person kann den Eintrag nicht öffnen. Gib ihn zuerst für sie frei.");
}

export async function timeCommand(user: Identity, page: Page, action: string, input: Record<string, unknown>) {
  if (action === "time.start") {
    const { rowId, fieldId } = target.parse(input);
    await requireRow(user, page.id, rowId, true);
    await timeField(page.id, fieldId);
    await assertTimeWritable(user, page, fieldId);
    // The timer it stops ends exactly when the new one starts: that is how
    // time.undoStart finds it again (#1030).
    const now = Date.now();
    await stopRunning(user.id, now);
    const entryId = id();
    await run("INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start) VALUES(?,?,?,?,?,?)", entryId, page.id, rowId, fieldId, user.id, now);
    await markLiveActivity(user.id, "timer");
    return { ...(await recordTime(user, page, rowId, fieldId)), entryId };
  }
  if (action === "time.undoStart") return await undoStart(user, page, z.uuid().parse(input.entryId));
  if (action === "time.stop") {
    const { rowId, fieldId } = target.parse(input);
    await requireRow(user, page.id, rowId, true);
    await stopRunning(user.id);
    return await recordTime(user, page, rowId, fieldId);
  }
  if (action === "time.add") {
    const b = target
      .extend({
        minutes: z.number().int().min(1).max(24 * 60),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        note: z.string().trim().max(300).default(""),
        // The person's time zone (IANA); without it the server's.
        zone: z.string().max(100).optional(),
        // Whose time it is (#1774): someone else only for owners of the database.
        userId: z.uuid().optional(),
      })
      .parse(input);
    await requireRow(user, page.id, b.rowId, true);
    await timeField(page.id, b.fieldId);
    await assertTimeWritable(user, page, b.fieldId);
    const start = manualEntryStart(b.date, b.minutes, b.zone);
    if (start === null) throw new HttpError(400, "Ungültiges Datum.");
    const person = b.userId ?? user.id;
    if (person !== user.id) await assertAddsFor(user, page, b.rowId, person);
    await run(
      `INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start,"end",note,added_by) VALUES(?,?,?,?,?,?,?,?,?)`,
      id(),
      page.id,
      b.rowId,
      b.fieldId,
      person,
      start,
      start + b.minutes * 60_000,
      b.note,
      person === user.id ? null : user.id,
    );
    await refreshTotal(page.id, b.rowId, b.fieldId);
    return await recordTime(user, page, b.rowId, b.fieldId);
  }
  if (action === "time.delete") {
    const entryId = z.uuid().parse(input.entryId);
    const entry = await one<Entry>("SELECT * FROM time_entries WHERE id=? AND page_id=?", entryId, page.id);
    if (!entry) throw new HttpError(404, "Zeiteintrag nicht gefunden.");
    await requireRow(user, page.id, entry.row_id, true);
    await assertTimeWritable(user, page, entry.field_id);
    // Own entries; owners of the database may correct everyone's.
    if (entry.user_id !== user.id && (await pageRole(user, page)) !== "owner")
      throw new HttpError(403, "Nur eigene Zeiteinträge löschen.");
    await run("DELETE FROM time_entries WHERE id=?", entryId);
    await refreshTotal(page.id, entry.row_id, entry.field_id);
    return await recordTime(user, page, entry.row_id, entry.field_id);
  }
  throw new HttpError(400, "Unbekannte Aktion.");
}

// #1030: takes back a timer started by mistake – the entry it created goes
// (it never counted: the total holds finished entries only), and the timer
// that starting it stopped runs on as if it had never been stopped (its
// entry is open again, so no time is lost). Only the person who started it,
// only that entry, only while it still runs and within UNDO_START_MS;
// anything else is refused and nothing changes.
async function undoStart(user: Identity, page: Page, entryId: string, now = Date.now()) {
  const entry = await one<Entry>("SELECT * FROM time_entries WHERE id=? AND page_id=? AND user_id=?", entryId, page.id, user.id);
  if (!entry) throw new HttpError(404, "Zeiteintrag nicht gefunden.");
  await requireRow(user, page.id, entry.row_id, true);
  await assertTimeWritable(user, page, entry.field_id);
  if (entry.end !== null) throw new HttpError(409, "Der Timer läuft nicht mehr – lösch den Zeiteintrag bei Bedarf im Eintrag.");
  if (now - entry.start > UNDO_START_MS)
    throw new HttpError(409, "Der Timer läuft schon zu lange, um ihn zurückzunehmen – stopp ihn und lösch den Zeiteintrag im Eintrag.");
  // The timer it stopped: mine, ended at the moment this one started.
  const previous = await one<Entry>(
    `SELECT * FROM time_entries WHERE user_id=? AND "end"=? AND id<>? AND start<=? ORDER BY start DESC LIMIT 1`,
    user.id,
    entry.start,
    entry.id,
    entry.start,
  );
  await run("DELETE FROM time_entries WHERE id=?", entry.id);
  let resumed: { pageId: string; rowId: string; fieldId: string; start: number } | null = null;
  // Only while no other timer of mine runs (one per person), it was not
  // marked billed meanwhile and I may still work on its record; otherwise it
  // stays stopped at that moment (its time counted).
  const stillRunning = await one<{ id: string }>(`SELECT id FROM time_entries WHERE user_id=? AND "end" IS NULL`, user.id);
  if (previous && !stillRunning && (previous.billing ?? "open") === "open") {
    const prevPage = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", previous.page_id);
    const allowed = prevPage && (await canTrack(user, prevPage, previous));
    if (allowed) {
      await run(`UPDATE time_entries SET "end"=NULL WHERE id=?`, previous.id);
      await refreshTotal(previous.page_id, previous.row_id, previous.field_id);
      resumed = { pageId: previous.page_id, rowId: previous.row_id, fieldId: previous.field_id, start: previous.start };
    }
  }
  await markLiveActivity(user.id, "timer");
  return { ...(await recordTime(user, page, entry.row_id, entry.field_id)), resumed };
}
async function canTrack(user: Identity, page: Page, entry: Entry) {
  try {
    await requireRow(user, page.id, entry.row_id, true);
    await timeField(page.id, entry.field_id);
    await assertTimeWritable(user, page, entry.field_id);
    return true;
  } catch {
    return false;
  }
}

// My running timer, for the time tracking button of database views (#963):
// which record and property it runs on, while I may still read them.
export async function runningTimer(user: Identity) {
  const entry = await one<Entry>(`SELECT * FROM time_entries WHERE user_id=? AND "end" IS NULL ORDER BY start DESC LIMIT 1`, user.id);
  if (!entry) return null;
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", entry.page_id);
  if (!page || !(await pageRole(user, page))) return null;
  if ((await hiddenRowIds(user, page)).has(entry.row_id) || (await hiddenFieldsFor(user, page)).has(entry.field_id)) return null;
  return { pageId: entry.page_id, rowId: entry.row_id, fieldId: entry.field_id, start: entry.start };
}

// Entries of one record, newest first, and whether my timer runs here.
export async function recordTime(user: Identity, page: Page, rowId: string, fieldId: string) {
  await requireRow(user, page.id, rowId);
  if ((await hiddenFieldsFor(user, page)).has(fieldId)) throw new HttpError(404, "Eigenschaft fehlt.");
  const owner = (await pageRole(user, page)) === "owner";
  const entries = await all<Entry & { name: string; added_name: string | null }>(
    "SELECT e.*,u.name,a.name added_name FROM time_entries e LEFT JOIN users u ON u.id=e.user_id LEFT JOIN users a ON a.id=e.added_by WHERE e.row_id=? AND e.field_id=? ORDER BY e.start DESC LIMIT 200",
    rowId,
    fieldId,
  );
  const now = Date.now();
  return {
    total: entries.reduce((sum, e) => sum + seconds(e, now), 0),
    running: entries.find((e) => e.end === null && e.user_id === user.id)?.start ?? null,
    others: entries.filter((e) => e.end === null && e.user_id !== user.id).map((e) => e.name),
    // Whom time can be added for (#1774); whether they may open the record is checked then.
    people: (await mayAddForOthers(user, page))
      ? await all<{ id: string; name: string }>(
          "SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.id<>? AND u.disabled=0 ORDER BY lower(u.name) LIMIT 500",
          page.workspace_id,
          user.id,
        )
      : [],
    entries: entries.map((e) => ({
      id: e.id,
      name: e.name || "",
      mine: e.user_id === user.id,
      // Own entries; owners of the database correct everyone's (time.delete).
      deletable: e.user_id === user.id || owner,
      addedBy: e.added_by ? e.added_name || "?" : null,
      start: e.start,
      end: e.end,
      seconds: seconds(e, now),
      note: e.note,
    })),
  };
}

// Hours per person and week (Monday) over the last weeks, for a database.
export async function timeReport(user: Identity, pageId: string, weeks = 8) {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  const hidden = await hiddenRowIds(user, page);
  // Time properties hidden from this person count for nobody here.
  const hiddenFields = await hiddenFieldsFor(user, page);
  const monday = (ms: number) => {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  };
  const first = monday(Date.now());
  first.setDate(first.getDate() - 7 * (weeks - 1));
  const entries = (await all<Entry & { name: string; cells: string }>(
    "SELECT e.*,u.name,r.cells FROM time_entries e JOIN rows r ON r.id=e.row_id LEFT JOIN users u ON u.id=e.user_id WHERE e.page_id=? AND e.start>=?",
    pageId,
    first.getTime(),
  )).filter((e) => !hidden.has(e.row_id) && !hiddenFields.has(e.field_id));
  const fields = await fieldsOf(pageId);
  const names = new Map<string, string>();
  const weekKeys = Array.from({ length: weeks }, (_, i) => {
    const d = new Date(first);
    d.setDate(d.getDate() + 7 * i);
    return localDay(d);
  });
  const people = new Map<string, { name: string; weeks: Record<string, number>; total: number }>();
  const records = new Map<string, { title: string; seconds: number; estimate: number | null }>();
  for (const e of entries) {
    const week = localDay(monday(e.start));
    const person = people.get(e.user_id) || { name: e.name || "?", weeks: {}, total: 0 };
    const s = seconds(e);
    person.weeks[week] = (person.weeks[week] || 0) + s;
    person.total += s;
    people.set(e.user_id, person);
    const cells = JSON.parse(e.cells);
    const field = fields.find((f) => f.id === e.field_id);
    const estimate = field?.estimateField ? Number(cells[field.estimateField]) : NaN;
    const record = records.get(e.row_id) || { title: await recordTitle(fields, cells, undefined, { reader: user, names }), seconds: 0, estimate: Number.isFinite(estimate) ? estimate * 3600 : null };
    record.seconds += s;
    records.set(e.row_id, record);
  }
  return {
    weeks: weekKeys,
    people: [...people.values()].sort((a, b) => b.total - a.total),
    records: [...records.values()].sort((a, b) => b.seconds - a.seconds).slice(0, 50),
  };
}
