// Taking back the completion of a repeating record or of a task in a
// document. Completing one does more than set its state: a repeating record
// gets a successor and hands it its rule and reminders
// (modules/database-model/repeat-records.ts); a task closes its subtasks, and a recurring one
// puts its next occurrence into the document and moves its reminder on
// (modules/tasks/doc-tasks.ts). What a completion did is noted here, by the server and
// in its transaction, so "Rückgängig" and un-ticking put exactly that back –
// a client only names the record or task, never the state to restore.
//
// The notes are rows of instance_state ("completion:…", the time and a JSON
// text), kept for NOTE_DAYS. They hold ids, states and hashes, no texts.
//
// A successor someone worked on is never removed: the completion then stays
// (CompletionKept), so there is still one open record or task with the rule.
import { createHash } from "node:crypto";
import { all, one, run, sql } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { requireRow } from "@/modules/record-access/require-row";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { validDateValue } from "@/modules/shared/date-values";
import type { Identity, Row } from "@/modules/shared/types";
import { isCellText } from "./empty-value";

type Cells = Row["cells"];
type MarkedRow = Pick<Row, "version" | "icon" | "cover" | "access" | "repeat" | "recurrence"> & { cells: string };
const NOTE_DAYS = 7;
const PREFIX = "completion:";
const oldest = () => String(Date.now() - NOTE_DAYS * 86_400_000).padStart(13, "0");
export const hashOf = (value: string) => createHash("sha256").update(value).digest("base64url").slice(0, 22);

export class CompletionKept extends HttpError {
  constructor() {
    super(
      409,
      ct(
        "Der nächste Termin dieser wiederkehrenden Aufgabe wurde inzwischen bearbeitet und bleibt. Diese hier bleibt deshalb erledigt.",
        "The next occurrence of this recurring task was edited in the meantime and stays. This one therefore stays completed.",
      ),
    );
  }
}

/* ---------- The notes ---------- */

export async function writeNote<Note>(key: string, note: Note) {
  await run(
    "INSERT INTO instance_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    PREFIX + key,
    String(Date.now()).padStart(13, "0") + JSON.stringify(note),
  );
}
export async function readNote<T>(key: string): Promise<T | null> {
  const value = (await one<{ value: string }>("SELECT value FROM instance_state WHERE key=?", PREFIX + key))?.value;
  if (!value || value.slice(0, 13) < oldest()) return null;
  const note: T = JSON.parse(value.slice(13));
  return note;
}
export const dropNote = (key: string) => run("DELETE FROM instance_state WHERE key=?", PREFIX + key);
// Retention (modules/documents/version-history.ts startRetentionWorker).
export const pruneCompletionNotes = () => run("DELETE FROM instance_state WHERE key LIKE ? AND substr(value,1,13)<?", `${PREFIX}%`, oldest());

/* ---------- Reminders of a page, record or document ---------- */

type ReminderAt = { id: string; at: number; paused: number | null };
export type MovedReminder = ReminderAt & { to: number };
export const remindersOf = async (pageId: string, rowId: string | null): Promise<ReminderAt[]> =>
  (await all<{ id: string; at: number; paused_at: number | null }>("SELECT id,at,paused_at FROM page_reminders WHERE page_id=? AND row_id IS NOT DISTINCT FROM ?", pageId, rowId)).map((r) => ({
    id: r.id,
    at: Number(r.at),
    paused: r.paused_at === null || r.paused_at === undefined ? null : Number(r.paused_at),
  }));
// Those of `before` that stand at another time now, with that time.
export const movedReminders = (before: ReminderAt[], now: ReminderAt[]): MovedReminder[] =>
  before.flatMap((r) => {
    const there = now.find((x) => x.id === r.id);
    return there ? [{ ...r, to: there.at }] : [];
  });
// Back to their time from before – one its person has changed since stays.
export async function returnReminders(moved: MovedReminder[]) {
  for (const r of moved) await run("UPDATE page_reminders SET at=?,paused_at=? WHERE id=? AND at=?", r.at, r.paused, r.id, r.to);
}

/* ---------- Records ---------- */

type DateReminder = { user_id: string; field_id: string; observed_value: string | null; armed_at: number; fired_value: string | null };
type RecordNote = {
  field: string;
  before: string | boolean;
  after: unknown;
  // The successor and what it looked like when it was made.
  next?: { id: string; mark: string; repeat: string; reminders: MovedReminder[]; dates: DateReminder[] };
};
const recordKey = (rowId: string) => `row:${rowId}`;

// Everything of a record a person can change, as one hash: its properties,
// look, access and rule, its document, comments, times, entries, sub-pages.
async function recordMark(rowId: string) {
  const row = await one<MarkedRow>("SELECT version,cells,icon,cover,access,repeat,recurrence FROM rows WHERE id=?", rowId);
  const html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rowId))?.html ?? "";
  const grants = await all("SELECT user_id,group_id,role FROM row_grants WHERE row_id=? ORDER BY user_id,group_id", rowId);
  const count = async (from: string) => Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${from}=?`, rowId))!.n);
  const added = [
    await count("comments WHERE row_id"),
    await count("shared_comments WHERE row_id"),
    await count("time_entries WHERE row_id"),
    await count("record_entries WHERE row_id"),
    await count("pages WHERE parent_row_id"),
  ];
  return hashOf(JSON.stringify([row, html === "<p></p>" ? "" : html, grants, added]));
}

// What a repeating record has before its successor takes it over.
export async function beforeCompletion(rowId: string) {
  const row = await one<{ page_id: string; repeat: string }>("SELECT page_id,repeat FROM rows WHERE id=?", rowId);
  if (!row?.repeat) return null;
  return {
    pageId: row.page_id,
    repeat: row.repeat,
    reminders: await remindersOf(row.page_id, rowId),
    dates: (await all<DateReminder>("SELECT user_id,field_id,observed_value,armed_at,fired_value FROM date_reminders WHERE row_id=?", rowId)).map((d) => ({ ...d, armed_at: Number(d.armed_at) })),
  };
}
// Notes a completion (modules/workflows/automations.ts rowChanged), after the rules ran
// for the successor: what they changed on it is no edit.
export async function noteRecordCompletion(
  rowId: string,
  done: { field: string; before: unknown; after: unknown },
  had: Awaited<ReturnType<typeof beforeCompletion>>,
  next: string | null,
) {
  const checkbox = done.after === true || done.after === false;
  // An unticked box is all there is to a completion without a successor.
  if (checkbox && !next) {
    await dropNote(recordKey(rowId));
    return;
  }
  const note: RecordNote = { field: done.field, before: checkbox ? false : isCellText(done.before) ? done.before : "", after: done.after };
  if (next && had)
    note.next = { id: next, mark: await recordMark(next), repeat: had.repeat, reminders: movedReminders(had.reminders, await remindersOf(had.pageId, next)), dates: had.dates };
  await writeNote(recordKey(rowId), note);
}
export const forgetRecordCompletion = (rowId: string) => dropNote(recordKey(rowId));

// The completion of a record taken back: its successor goes to the
// database's trash, rule and reminders return, and the property `field` gets
// its value from before (`value` may choose another). False when the record
// is not completed the way it was noted. Runs in the caller's transaction;
// every change goes through the ordinary commands with the person's rights.
export async function undoRecordCompletion<Reply>(
  user: Identity,
  target: { pageId: string; rowId: string; field: string },
  command: (body: Parameters<CommandRunner>[1]) => Promise<Reply>,
  value: (before: string | boolean) => string | boolean = (before) => before,
): Promise<boolean> {
  const { page, row } = await requireRow(user, target.pageId, target.rowId, true);
  const cells: Cells = isCellText(row.cells) ? JSON.parse(row.cells) : row.cells;
  const note = await readNote<RecordNote>(recordKey(row.id));
  if (!note || note.field !== target.field || cells[note.field] !== note.after) return false;
  const next = note.next;
  if (next) {
    const there = await one<{ page_id: string }>(`SELECT page_id FROM rows WHERE id=?${sql.forUpdate()}`, next.id);
    if (there) {
      if (there.page_id !== page.id || (await recordMark(next.id)) !== next.mark) throw new CompletionKept();
      await requireRow(user, page.id, next.id, true);
      await returnRecordReminders(page.id, next, row.id);
    }
    await run("UPDATE rows SET repeat=? WHERE id=? AND repeat=''", next.repeat, row.id);
    // Before the record opens again: a full column (WIP limit) has room then.
    if (there) await command({ action: "row.delete", pageId: page.id, rowId: next.id });
  }
  const version = Number((await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row.id))!.version);
  await command({ action: "row.update", pageId: page.id, rowId: row.id, version, cells: { [note.field]: value(note.before) } });
  return true;
}
// The reminders on the successor back to the record: those it had as they
// were, one set on the successor meanwhile as it is.
async function returnRecordReminders(pageId: string, next: NonNullable<RecordNote["next"]>, rowId: string) {
  // As stored: a reminder may be of a date hidden from whoever takes it back.
  const cells: Cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells);
  await run("UPDATE page_reminders SET row_id=? WHERE page_id=? AND row_id=?", rowId, pageId, next.id);
  await returnReminders(next.reminders);
  for (const r of await all<{ user_id: string; field_id: string }>("SELECT user_id,field_id FROM date_reminders WHERE row_id=? AND page_id=?", next.id, pageId)) {
    if (await one("SELECT 1 FROM date_reminders WHERE user_id=? AND row_id=? AND field_id=?", r.user_id, rowId, r.field_id)) continue;
    const had = next.dates.find((d) => d.user_id === r.user_id && d.field_id === r.field_id);
    // Its date was changed while it was done: armed for the new one.
    const date = cells[r.field_id];
    const now = validDateValue(date) ? date : null;
    const same = !!had && had.observed_value === now;
    await run(
      "UPDATE date_reminders SET row_id=?,observed_value=?,armed_at=?,fired_value=? WHERE user_id=? AND row_id=? AND field_id=?",
      rowId,
      now,
      same ? had.armed_at : Date.now(),
      same ? had.fired_value : null,
      r.user_id,
      next.id,
      r.field_id,
    );
  }
}
