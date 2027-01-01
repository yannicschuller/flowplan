// Quick capture of the desktop app (flowplan-desktop), with the person's
// browser session like the web app:
//
//   GET  /api/capture/targets  where a capture can go: the inbox, every
//                              database and document the person may add
//                              to, today's journal entry – with the
//                              properties the shorthand can fill and what
//                              the instance offers (voice notes, AI)
//   POST /api/capture/preview  the shorthand of a text as chips for a target
//                              (lib/capture-parse.ts; a task's reminder,
//                              "!", "!30m", as in My tasks, #1116 – into a
//                              database the record's date reminder, #1136;
//                              nothing is saved; into a page "#Heading" names one
//                              of its headings, #1122)
//   GET  /api/capture/fields   the properties "+ Eigenschaft" can set, and
//   GET  /api/capture/records  records for a relation (lib/capture-fields.ts)
//   POST /api/capture/save     text (parsed again), a link with its preview,
//                              images, PDFs, text files and a voice note as a
//                              record, appended to a page or today's journal
//   POST /api/capture/undo     takes a capture back within a few minutes:
//                              a record or sub page to the trash (row.delete,
//                              page.delete), appended blocks removed again
//                              (a task that joined the page's last task
//                              list, #1111: that item; under a heading,
//                              #1122: at `at`)
//
// Saving goes through the same commands and target checks as the mobile
// apps' capture (lib/mobile-capture.ts, captureTarget): pages of end-to-end
// encrypted spaces are never targets – the server cannot write into them,
// and the desktop window has no keys – nor journals behind a PIN.
// Idempotency-Key (lib/idempotency.ts) makes the offline queue's retries safe.
import { createHash } from "node:crypto";
import { z } from "zod";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { all, one, transaction } from "./db";
import { HttpError } from "./auth";
import { command, database } from "./api";
import { ct } from "./content-locale";
import { cleanHtml, escaped, htmlJson, htmlState } from "./document-server";
import { rewriteDocument, rewriteSchema } from "./document-rewrite";
import { readableDatabase, readOnlyFieldIds, visibleFields } from "./field-access";
import { rangeEndOf, writableDueField } from "./database-settings-schema";
import { enforceQuota } from "./instance-ops";
import { localToInstant, validDateValue, validZone } from "./date-values";
import { ALL_DAY_OFFSETS, TIMED_OFFSETS, reminderOffsets, reminderTarget } from "./date-reminder-options";
import { markdownToHtml } from "./markdown-import";
import { captureTarget, type UploadFile } from "./mobile-widget-actions";
import { captureTargetList, pageAccess, writableJournals, writerOf } from "./mobile-widgets";
import { contentNodes, inboxTarget, MAX_CAPTURE_FILES, mediaHtml, prepareCaptureFiles, storeCaptureFiles, type Prepared } from "./mobile-capture";
import { recordPageEdit } from "./page-activity";
import { pageLocationHash } from "./page-location";
import { rowTemplates } from "./row-documents";
import { syncDocTasks } from "./doc-tasks";
import { appendBlocks, contentEnd, documentHeadings } from "./task-append";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import * as Y from "yjs";
import { reminderToken, reminderWallTime, type ReminderToken } from "./task-reminder-parse";
import { contentLocale } from "./content-locale";
import { clockHours, languageHours, regionalHours24, withClock, type ClockHours } from "./clock-pref";
import { transcribe, transcriptionEnabled } from "./transcribe";
import { enforceUserStorage, maxUploadMbFor } from "./user-limits";
import { MAX_SHORTHAND_OPTIONS, allDayRange, parseCapture, type CaptureMember, type CaptureProperty } from "./capture-parse";
import { captureFieldCells, captureFieldsOf, captureRecordsOf, relationProperties } from "./capture-fields";
import { captureSuggestMode } from "./ai/capture-suggest";
import { captureImproveMode } from "./ai/capture-improve";
import { captureEntry } from "./capture-entries";
import { capturesAsPage } from "./library-capture";
import { subPage } from "./mobile-widget-actions";
import { requirePage } from "./permissions";
import { ensureRowDocument } from "./row-documents";
import type { Field, Identity, Page, Row, View } from "./types";
import { mapAsync } from "./each-async";
import { taskAssigneesValue } from "./task-assignee";

const url = (pageId: string, rowId?: string | null) => `/${pageLocationHash({ pageId, ...(rowId ? { rowId } : {}) })}`;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Text and Markdown files dropped into the capture window: their text.
export const MAX_TEXT_FILE = 1_000_000;
const PROPERTY_TYPES = ["date", "select", "multiselect", "person", "url", "files"];

// ---- Targets ----

// The properties of a database the shorthand may fill: those the person may
// write. A date goes into the database's due date (writableDueField(),
// #248): date properties carry `due`, none of them true for "no due date"
// or when the chosen property is hidden or read-only for the person.
export async function captureProperties(user: Identity, page: Page): Promise<CaptureProperty[]> {
  const stored = await database(page.id);
  const fields = (await readableDatabase(user, page, stored)).fields;
  const readOnly = new Set(await readOnlyFieldIds(user, page, fields));
  const writable = fields.filter((f) => PROPERTY_TYPES.includes(f.type) && !readOnly.has(f.id) && !f.ai);
  const due = writableDueField(stored.fields, stored.settings, writable);
  return writable.map((f) => {
    const end = f.type === "date" ? endFieldOf(stored.views || [], f.id, writable) : undefined;
    const start = f.type === "date" && f.id === due?.id ? startFieldOf(stored.views || [], f.id, writable) : undefined;
    return {
      id: f.id,
      name: f.name,
      type: f.type,
      ...(f.options ? { options: f.options.slice(0, MAX_SHORTHAND_OPTIONS) } : {}),
      ...(f.type === "date" ? { due: f.id === due?.id, ...(f.noTime ? { noTime: true } : {}), ...(end ? { end } : {}), ...(start ? { start } : {}) } : {}),
    };
  });
}
// The end date property a calendar or timeline view pairs with a start date
// property (#834): the default view first, then calendar views, then the
// others in their order – only one the person may write.
export function endFieldOf(views: View[], startId: string, writable: { id: string; type: string }[]) {
  return rangeEndOf(views, startId, writable)?.id;
}
// The start date property of a range whose end is `endId` (#866): when the
// due date is the end of a calendar or timeline view's range, a captured
// range fills that start and the due date – same order as endFieldOf().
export function startFieldOf(views: View[], endId: string, writable: { id: string; type: string }[]) {
  const rank = (v: View) => (v.default ? 0 : v.type === "calendar" ? 1 : 2);
  return views
    .filter((v) => (v.type === "calendar" || v.type === "timeline") && v.endDateField === endId && v.dateField && v.dateField !== endId)
    .map((v, index) => ({ v, index }))
    .sort((a, b) => rank(a.v) - rank(b.v) || a.index - b.index)
    .map(({ v }) => v.dateField!)
    .find((id) => writable.some((f) => f.id === id && f.type === "date"));
}
async function members(workspaceId: string): Promise<CaptureMember[]> {
  return await all<CaptureMember>(
    "SELECT u.id,u.name,u.email FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND COALESCE(u.disabled,0)=0 ORDER BY u.name LIMIT 500",
    workspaceId,
  );
}
const encryptedCount = async (user: Identity) =>
  (await one<{ n: number }>(
    `SELECT COUNT(*) n FROM pages p JOIN spaces s ON s.id=p.space_id JOIN members m ON m.workspace_id=p.workspace_id AND m.user_id=?
     WHERE p.deleted_at IS NULL AND s.deleted_at IS NULL AND COALESCE(s.encrypted,0)=1 AND p.kind IN ('database','document','journal')`,
    user.id,
  ))?.n || 0;

export async function desktopCaptureTargets(user: Identity) {
  const inbox = await inboxTarget(user);
  const targets = await mapAsync(await captureTargetList(user), async (t) => {
    if (t.kind !== "database") return t;
    const page = (await one<Page>("SELECT * FROM pages WHERE id=?", t.id))!;
    const properties = await captureProperties(user, page);
    const named = (type: string) => properties.find((p) => p.type === type)?.name || null;
    return {
      ...t,
      // What the shorthand can fill here (the chips say it per text).
      fills: { date: properties.find((p) => p.type === "date" && p.due)?.name || null, tags: properties.some((p) => p.type === "multiselect" || p.type === "select"), person: named("person") },
      templates: (await rowTemplates(t.id)).slice(0, 20).map((r) => ({ id: r.id, name: r.name, default: !!r.is_default })),
    };
  });
  const journals = (await writableJournals(user)).map((j) => ({ id: j.id, name: j.title || ct("Journal", "Journal"), icon: j.icon || "", kind: "journal" as const, space: j.space_name, workspace: j.workspace_name }));
  return {
    inbox,
    targets: [...targets, ...journals],
    // Pages of end-to-end encrypted spaces are left out (and how many).
    encryptedExcluded: await encryptedCount(user),
    voice: transcriptionEnabled(),
    suggest: await captureSuggestMode(user),
    // "Text verbessern" (#172): POST /api/ai/capture/improve.
    improve: await captureImproveMode(user),
    maxFiles: MAX_CAPTURE_FILES,
    maxUploadMb: await maxUploadMbFor(user),
  };
}

// "inbox", "journal:<id>" or a page id → the page to write to.
// – with `rowId` an entry of the database `targetId` names (#1930): written
// to like a page, so without properties.
type Resolved = { page: Page; journal: Page | null; properties: CaptureProperty[]; entry?: { row: Row; title: string } };
async function resolveTarget(user: Identity, targetId: string, today: string, create: boolean, rowId?: string): Promise<Resolved> {
  if (rowId) {
    const { page, row, title } = await captureEntry(user, targetId, rowId);
    return { page, journal: null, properties: [], entry: { row, title } };
  }
  if (targetId === "inbox") {
    const inbox = await inboxTarget(user);
    if (!inbox) throw new HttpError(409, ct("Kein Eingang festgelegt. Bitte wähle, wohin.", "No inbox set. Please choose where to save."));
    targetId = inbox.id;
  }
  const access = await pageAccess(user, targetId);
  if (access?.page.kind === "journal") {
    if (access.encrypted) throw new HttpError(409, ct("Für verschlüsselte Seiten nicht verfügbar.", "Not available for encrypted pages."));
    if (access.locked) throw new HttpError(423, ct("Dieses Journal ist gesperrt.", "This journal is locked."));
    if (!(await writableJournals(user)).some((j) => j.id === access.page.id)) throw new HttpError(403, ct("Keine Berechtigung für diese Seite.", "No permission for this page."));
    if (!create) return { page: access.page, journal: access.page, properties: [] };
    const { dayId } = (await command(writerOf(user), { action: "journal.roll", pageId: access.page.id, date: today, write: true }, true)) as { dayId: string };
    return { page: (await captureTarget(user, dayId)).page, journal: access.page, properties: [] };
  }
  const { page } = await captureTarget(user, targetId);
  return { page, journal: null, properties: page.kind === "database" ? (await captureProperties(user, page)) : [] };
}

// ---- "#Heading" (#1122) ----

// The headings of a page "#word" may name (lib/task-append.ts
// documentHeadings: top-level h1–h3 in document order), read without
// changing it; the save matches the word again in the document it writes.
export async function pageHeadingTitles(pageId: string, row?: Pick<Row, "id" | "content"> | null): Promise<string[]> {
  const stored = row
    ? ((await one<{ state: Uint8Array | null; html: string }>("SELECT state,html FROM row_documents WHERE row_id=?", row.id)) ?? { state: null, html: row.content || "" })
    : await one<{ state: Uint8Array | null; html: string }>("SELECT state,html FROM documents WHERE page_id=?", pageId);
  if (!stored) return [];
  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, stored.state || htmlState(stored.html));
    const doc = rewriteSchema().nodeFromJSON(yDocToProsemirrorJSON(ydoc, "default"));
    return documentHeadings(doc).map((h) => h.title.slice(0, 200)).slice(0, 200);
  } catch {
    return [];
  } finally {
    ydoc.destroy();
  }
}
// The page a capture into the target writes to, for its headings: a
// document, or the journal's day of `today` while it exists (the preview
// makes none; the save reads the day it rolled).
async function headingsOf(page: Page, journal: Page | null, today: string) {
  if (journal) {
    const day = await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND journal_date=? AND deleted_at IS NULL", journal.id, today);
    return day ? await pageHeadingTitles(day.id) : [];
  }
  return page.kind === "document" ? await pageHeadingTitles(page.id) : [];
}

// The person's own page "Aufgaben" of My tasks (lib/personal-tasks.ts,
// personal_task_pages): a capture into it is always a task, with "As a
// task" ticked or not – a plain paragraph there never shows under My tasks.
async function ownTaskPage(user: Identity, page: Page) {
  return page.kind === "document" && !!(await one("SELECT 1 FROM personal_task_pages WHERE user_id=? AND page_id=?", user.id, page.id));
}

// ---- A task's reminder (#1116) ----
//
// The reminder shorthand of "Aufgabe hinzufügen …" in My tasks
// (lib/task-reminder-parse.ts, #973): a "!" of its own in the first line
// reminds at the task's due time, "!30m", "!1h", "!1d" that long before it.
// Only for a task, only with a date to count from (the date the text names,
// else the day the save gives it), and never when its chip was removed
// (`literal`) – otherwise the "!" stays text. The token leaves the text with
// its place kept (spaces), so the other chips keep their positions.
const reminderChipId = (token: ReminderToken) => `reminder:${token.raw.toLowerCase()}`;
function reminderIn(text: string, literal: string[]) {
  const line = text.split("\n")[0];
  const token = reminderToken(line);
  if (!token || literal.includes(reminderChipId(token))) return null;
  return { token, text: `${text.slice(0, token.start)}${" ".repeat(token.end - token.start)}${text.slice(token.end)}` };
}
// The moment as local wall time: the applied date chip's day and time, else `fallback` (a day).
function reminderWall(token: ReminderToken, chips: { kind: string; field: unknown; value?: unknown }[], fallback: string | null) {
  const chip = chips.find((c) => c.kind === "date" && c.field);
  const value = chip && typeof chip.value === "object" && chip.value && "date" in chip.value ? (chip.value as { date: string; time?: string }) : null;
  const base = value ? (value.time ? `${value.date}T${value.time}` : value.date) : fallback;
  return base ? reminderWallTime(base, token.offset) : null;
}
// Into a database (#1136) a record is the task, with "As a task" or without:
// the "!" reminds of its date – the reminder of the date property the text's
// date went into, as "Erinnerung (Start)" in the record's properties sets it
// (lib/date-reminders.ts), when the offset is one of that menu's (timed:
// 0, 5, 10, 15, 30 minutes, 1, 2 hours, 1, 2 days, 1 week; a day without a
// time: 0, 1, 2 days, 1 week, from 09:00). Another offset ("!45m") is an
// ordinary reminder of the record at that moment, as before. "!" never
// meets the priority shorthand: that is "!!", "!!!", "!1"–"!4", "!p1",
// "!hoch" (lib/capture-parse.ts PRIORITY), a reminder only "!" alone or
// "!<n>m|h|d".
function propertyReminder(token: ReminderToken, chips: { kind: string; field: { id: string; name: string } | null; value?: unknown }[], properties: readonly CaptureProperty[]) {
  const chip = chips.find((c) => c.kind === "date" && c.field);
  const property = chip && properties.find((p) => p.id === chip.field!.id && p.type === "date");
  if (!chip || !property) return null;
  const timed = !property.noTime && !!(chip.value && typeof chip.value === "object" && "time" in chip.value && (chip.value as { time?: string }).time);
  if (!(timed ? TIMED_OFFSETS : ALL_DAY_OFFSETS).includes(token.offset)) return null;
  return { id: property.id, name: property.name };
}
type PreviewChip = {
  id: string;
  kind: string;
  raw: string;
  start: number;
  end: number;
  label: string;
  field: { id: string; name: string } | null;
  applies: boolean;
  candidates?: { field: { id: string; name: string }; id: string; title: string }[];
  // A reminder (#1116): local wall time and the minutes before the due time.
  at?: string;
  offset?: number;
  // #1121: which icon the chip shows – the type of the property it fills
  // (as GET /api/capture/fields names it: "date", "select", "person", …),
  // else the type its kind would fill; "reminder" for a reminder (a bell).
  type: string;
};
// The type a chip's kind fills when the target has no property for it.
const KIND_TYPES: Record<string, string> = { date: "date", end: "date", tag: "multiselect", person: "person", priority: "select", relation: "relation", heading: "heading" };
function chipType(kind: string, field: { id: string } | null, properties: readonly { id: string; type: string }[]) {
  const property = field ? properties.find((p) => p.id === field.id) : undefined;
  return property?.type ?? KIND_TYPES[kind] ?? "text";
}
// The chip: when, as My tasks shows it ("15:00" today, else with the day),
// in the person's clock (#1134, lib/clock-pref.ts) like the date chip the
// app words itself: "Tue, Dec 15, 08:00" with 24 hours.
function reminderChip(token: ReminderToken, wall: string, today: string, locale: string | undefined, hours: ClockHours, property?: { name: string } | null): PreviewChip {
  const at = new Date(`${wall}:00Z`);
  const lang = locale || contentLocale();
  const clock = hours ?? languageHours(lang);
  const time = { hour: "2-digit", minute: "2-digit" } as const;
  const label = new Intl.DateTimeFormat(lang, withClock({ timeZone: "UTC", ...(wall.slice(0, 10) === today ? {} : { weekday: "short", day: "numeric", month: "short" }), ...time }, clock)).format(at);
  return {
    id: reminderChipId(token),
    kind: "reminder",
    raw: token.raw,
    start: token.start,
    end: token.end,
    label,
    // #1136: "🔔 Erinnerung (Start)" – the record's date property reminds.
    field: { id: "reminder", name: `🔔 ${ct("Erinnerung", "Reminder")}${property ? ` (${property.name})` : ""}` },
    applies: true,
    at: wall,
    offset: token.offset,
    type: "reminder",
  };
}

// ---- "+ Eigenschaft" (#821) ----

const targetSchema = z.union([z.uuid(), z.literal("inbox")]).default("inbox");
// The properties a capture into the target can set (none for a page or a
// journal): only a target the person may capture into.
export async function captureFields(user: Identity, raw: unknown) {
  const targetId = targetSchema.parse((raw as { target?: unknown })?.target ?? undefined);
  const { page, properties } = await resolveTarget(user, targetId, "", false);
  // The record templates to choose from (#1937), as in the targets.
  const templates = page.kind === "database" ? (await rowTemplates(page.id)).slice(0, 50).map((r) => ({ id: r.id, name: r.name, default: !!r.is_default })) : [];
  return { target: { id: page.id, kind: page.kind }, templates, ...(await captureFieldsOf(user, page, () => members(page.workspace_id), properties)) };
}
// Records of a relation property's database by title (`q`; empty: the most
// recently changed), only those the person may read.
export async function captureRecords(user: Identity, raw: unknown) {
  const input = raw as { target?: unknown; field?: unknown; q?: unknown };
  const { page } = await resolveTarget(user, targetSchema.parse(input?.target ?? undefined), "", false);
  return await captureRecordsOf(user, page, { field: input?.field, q: input?.q ?? "" });
}

// ---- Preview ----

const literalSchema = z.array(z.string().max(300)).max(50).default([]);
export const previewSchema = z.object({
  targetId: z.union([z.uuid(), z.literal("inbox")]).default("inbox"),
  // An entry of the database `targetId` (#1930).
  rowId: z.uuid().optional(),
  text: z.string().max(20_000),
  today: z.string().regex(DAY),
  literal: literalSchema,
  task: z.boolean().default(false),
  // As the save's `dueToday` (#1116: the day a reminder counts from when
  // the text names none); the desktop app's "As a task" saves without.
  dueToday: z.boolean().default(false),
  locale: z.enum(["de", "en", "fr"]).optional(),
  // The device's clock (true: 24 hours), for a person whose "Uhrzeit" is
  // automatic (#1134): the reminder chip shows it.
  hours24: z.boolean().optional(),
  // The computer's time zone (IANA): "in 2 Stunden" (#1266) is that long
  // from now there; without it those words stay text in the preview.
  timeZone: z.string().max(100).optional(),
});

// The clock the reminder chip shows (#1134): the person's setting; on
// "automatic" the app's (`hours24`, where it sends it), else the regional
// format its languages name (Accept-Language "en-DK", "en-GB": 24 hours,
// "en-US": 12; lib/clock-pref.ts regionalHours24), else the language's.
async function previewClock(user: Identity, input: { locale?: string; hours24?: boolean }, acceptLanguage?: string | null): Promise<ClockHours> {
  const { userClock } = await import("./user-clock");
  const tags = (acceptLanguage || "").split(",").map((part) => part.split(";")[0].trim()).filter(Boolean);
  return clockHours(await userClock(user.id), input.hours24 ?? null, regionalHours24(input.locale || contentLocale(), tags));
}
export async function capturePreview(user: Identity, raw: unknown, acceptLanguage?: string | null) {
  const input = previewSchema.parse(raw);
  const { page, journal, properties, entry } = await resolveTarget(user, input.targetId, input.today, false, input.rowId);
  // A new record of a database; an entry (#1930) is written to like a page.
  const asRecord = page.kind === "database" && !entry;
  const task = input.task || (await ownTaskPage(user, page));
  // A page or the journal's day: "#word" may name one of its headings (#1122).
  const headings = asRecord ? undefined : entry ? await pageHeadingTitles(page.id, entry.row) : !journal && (await capturesAsPage(user, page)) ? [] : await headingsOf(page, journal, input.today);
  const context = {
    today: input.today,
    locale: input.locale,
    zone: input.timeZone && validZone(input.timeZone) ? input.timeZone : undefined,
    literal: input.literal,
    headings,
    // ">Title": the relations with the records the text may mean (#821).
    properties: [...properties, ...(entry ? [] : await relationProperties(user, page, input.text))],
    members: await members(page.workspace_id),
    task,
  };
  // A record is a task with "As a task" or without (#1136).
  const reminder = task || asRecord ? reminderIn(input.text, input.literal) : null;
  let parsed = parseCapture(reminder ? reminder.text : input.text, context);
  const wall = reminder ? reminderWall(reminder.token, parsed.chips, input.dueToday ? input.today : null) : null;
  const dateReminder = reminder && wall && asRecord ? propertyReminder(reminder.token, parsed.chips, context.properties) : null;
  // Without a date to count from the "!" stays text, as in My tasks.
  if (reminder && !wall) parsed = parseCapture(input.text, context);
  return {
    target: entry ? { id: page.id, kind: "entry" as const, rowId: entry.row.id } : { id: page.id, kind: page.kind },
    // Whether it is saved as a task (the own task page: always).
    task,
    title: parsed.title,
    text: parsed.text,
    chips: [
      ...parsed.chips.map((c): PreviewChip => ({
        id: c.id,
        kind: c.kind as string,
        raw: c.raw,
        start: c.start,
        end: c.end,
        label: c.label,
        // "Unter: Routines" (#1122): the heading the capture goes under.
        field: c.kind === "heading" && c.field ? { id: "heading", name: ct("Unter", "Under") } : c.field,
        applies: !!c.field,
        // ">" that may mean more than one record: those to pick from.
        ...(c.candidates ? { candidates: c.candidates } : {}),
        type: chipType(c.kind, c.field, context.properties),
      })),
      // #1116: "🔔 Erinnerung: 15:00", removable like the others.
      ...(reminder && wall ? [reminderChip(reminder.token, wall, input.today, input.locale, await previewClock(user, input, acceptLanguage), dateReminder)] : []),
    ],
    // #1122: the headings "#" may name in a page or the journal's day (for
    // suggestions while typing "#"); left out for a database.
    ...(headings ? { headings } : {}),
  };
}

// ---- Saving ----

// Multipart fields arrive as text.
const flag = z.union([z.boolean(), z.string().transform((v) => v === "1" || v === "true")]);
const jsonList = z.union([literalSchema, z.string().transform((v, ctx) => {
  try {
    return literalSchema.parse(JSON.parse(v || "[]"));
  } catch {
    ctx.addIssue({ code: "custom", message: "literal" });
    return z.NEVER;
  }
})]);
const cellsSchema = z.union([
  z.record(z.string().max(200), z.unknown()),
  z.string().max(20_000).transform((v) => z.record(z.string().max(200), z.unknown()).parse(JSON.parse(v || "{}"))),
]);
export const desktopSaveSchema = z.object({
  targetId: z.union([z.uuid(), z.literal("inbox")]).default("inbox"),
  // An entry of the database `targetId` (#1930): appended to its text.
  rowId: z.uuid().optional(),
  text: z.string().max(20_000).default(""),
  // The text as it is, without the shorthand.
  parse: flag.default(true),
  literal: jsonList.default([]),
  task: flag.default(false),
  // With `task` and no date in the text: due today. The desktop app's "As a
  // task" (#1032) sends false – a task without a date unless the text names
  // one ("heute", "morgen 15 Uhr"); older apps ("As a task for today")
  // leave it out and keep today.
  dueToday: flag.default(true),
  // The capturing computer's day and time zone (the queue may send later).
  today: z.string().regex(DAY),
  timeZone: z.string().max(100).optional(),
  locale: z.enum(["de", "en", "fr"]).optional(),
  // A link and what its preview (GET /api/embed) said about it.
  url: z.string().trim().max(2000).optional(),
  linkTitle: z.string().trim().max(300).optional(),
  linkDescription: z.string().trim().max(500).optional(),
  linkProvider: z.string().trim().max(100).optional(),
  linkImage: z.string().trim().max(2000).optional(),
  // A record template of the target database (quick actions); "none": none.
  templateId: z.union([z.uuid(), z.literal("none")]).optional(),
  // A recording among the files: its transcript becomes the text.
  transcribe: flag.default(false),
  // Property values the person accepted from the AI suggestion (by property id).
  cells: cellsSchema.optional(),
  // Property values the person set with "+ Eigenschaft" (#821, by property
  // id), checked with their rights (lib/capture-fields.ts).
  fields: cellsSchema.optional(),
});

const isHttps = (value: string | undefined) => !!value && /^https:\/\/\S+$/i.test(value);
// The person as the task's assignee (#998, lib/task-assignee.ts), not a name in its text.
const taskHtml = (title: string, due: string | null, person: { id: string; name: string } | null) => {
  const people = person ? taskAssigneesValue([person]) : null;
  return `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"${due ? ` data-due="${due}"` : ""}${people ? ` data-assignees="${escaped(people)}"` : ""}><p>${escaped(title)}</p></li></ul>`;
};
const paragraphs = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escaped(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
const itemsOf = (list: PMNode) => {
  const items: PMNode[] = [];
  list.forEach((item) => items.push(item));
  return items;
};
const digest = (nodes: PMNode[]) => createHash("sha256").update(JSON.stringify(nodes.map((n) => n.toJSON()))).digest("hex").slice(0, 32);

type TextFile = { name: string; html: string; text: string };
// Markdown and plain text files: their content, not a file.
function textFiles(files: UploadFile[]) {
  const texts: TextFile[] = [];
  const rest: UploadFile[] = [];
  for (const file of files) {
    const kind = /\.(md|markdown)$/i.test(file.name) || /markdown/.test(file.type) ? "markdown" : /\.txt$/i.test(file.name) || file.type === "text/plain" ? "text" : null;
    if (!kind) {
      rest.push(file);
      continue;
    }
    if (file.bytes.length > MAX_TEXT_FILE) throw new HttpError(413, ct("Textdateien bis 1 MB.", "Text files up to 1 MB."));
    const value = file.bytes.toString("utf8");
    if (value.includes("\u0000")) throw new HttpError(400, ct("Das ist keine Textdatei.", "This is not a text file."));
    texts.push({ name: file.name, text: value, html: kind === "markdown" ? markdownToHtml(value) : paragraphs(value) });
  }
  return { texts, rest };
}

export async function desktopCaptureSave(user: Identity, raw: unknown, files: UploadFile[] = []) {
  const input = desktopSaveSchema.parse(raw);
  const writer = writerOf(user);
  const { texts, rest } = textFiles(files);
  if (texts.length + rest.length > MAX_CAPTURE_FILES)
    throw new HttpError(413, ct(`Höchstens ${MAX_CAPTURE_FILES} Dateien auf einmal.`, `At most ${MAX_CAPTURE_FILES} files at once.`));
  const prepared = await prepareCaptureFiles(user, rest, { audio: true });
  // A voice note: the transcript is the text; without a service (or when it
  // fails) the recording is kept on its own.
  let text = input.text.replace(/\r\n?/g, "\n");
  let transcribed: boolean | null = null;
  const recording = prepared.find((f) => f.audio);
  if (recording && input.transcribe && transcriptionEnabled()) {
    try {
      const transcript = (await transcribe(new Blob([new Uint8Array(recording.content)], { type: recording.mime }), recording.name, { user })).text.trim();
      if (transcript) text = text.trim() ? `${text.trim()}\n\n${transcript}` : transcript;
      transcribed = true;
    } catch {
      transcribed = false;
    }
  }
  const link = isHttps(input.url) || /^http:\/\/\S+$/i.test(input.url || "") ? input.url! : "";
  if (!text.trim() && !link && !prepared.length && !texts.length) throw new HttpError(400, ct("Nichts zum Speichern.", "Nothing to save."));
  const size = prepared.reduce((sum, f) => sum + f.content.length, 0);

  let publish: () => void = () => {};
  const result = await transaction(async () => {
    const { page, journal, properties, entry } = await resolveTarget(user, input.targetId, input.today, true, input.rowId);
    // A new record; an entry (#1930) is appended to like a page.
    const asRecord = page.kind === "database" && !entry;
    const task = input.task || (await ownTaskPage(user, page));
    // A book or chapter of a library (#2071): a page of its own, with no headings yet.
    const asPage = !entry && !journal && page.kind === "document" && (await capturesAsPage(user, page));
    if (size) {
      await enforceQuota(page.workspace_id, size);
      await enforceUserStorage(user, size);
    }
    const relations = input.parse && !entry ? await relationProperties(user, page, text) : [];
    // A page or the journal's day (rolled above): "#word" names a heading (#1122).
    const headings = input.parse && !asRecord ? asPage ? [] : await pageHeadingTitles(page.id, entry?.row) : undefined;
    // "in 2 Stunden" (#1266): from now in the capturing computer's zone.
    const shorthand = { today: input.today, locale: input.locale, zone: input.timeZone && validZone(input.timeZone) ? input.timeZone : undefined, literal: input.literal, properties: [...properties, ...relations], members: await members(page.workspace_id), task, headings };
    // A task's reminder (#1116): "!", "!30m" … as in My tasks; a note keeps
    // its text – into a database a record is the task either way (#1136).
    const reminder = (task || asRecord) && input.parse ? reminderIn(text, input.literal) : null;
    let parsed = input.parse
      ? parseCapture(reminder ? reminder.text : text, shorthand)
      : { chips: [], cells: {}, title: text.trim().split("\n")[0].trim().slice(0, 300), text: text.trim().split("\n").slice(1).join("\n").trim(), due: undefined, assignee: undefined, heading: undefined };
    const reminderAt = reminder ? reminderWall(reminder.token, parsed.chips, input.dueToday ? input.today : null) : null;
    // Without a date to count from the "!" stays text.
    if (reminder && !reminderAt) parsed = parseCapture(text, shorthand);
    // Times as the instant they mean in the capturing computer's zone.
    const zone = input.timeZone && validZone(input.timeZone) ? input.timeZone : null;
    const cells: Record<string, unknown> = {};
    // Accepted suggestions first; what the text itself says wins.
    for (const [key, value] of Object.entries(input.cells || {}).slice(0, 30)) if (properties.some((p) => p.id === key && p.type !== "files")) cells[key] = value;
    for (const [key, value] of Object.entries(parsed.cells)) {
      if (typeof value === "string" && /T\d{2}:\d{2}$/.test(value)) {
        try {
          cells[key] = zone ? localToInstant(value, zone, "earlier") : value.slice(0, 10);
        } catch {
          cells[key] = value.slice(0, 10);
        }
      } else cells[key] = value;
    }
    // "+ Eigenschaft" last: set on purpose; records and options of a list
    // join those of the text.
    const set = asRecord ? await captureFieldCells(user, page, input.fields || {}, zone) : { cells: {}, skipped: [] };
    for (const [key, value] of Object.entries(set.cells))
      cells[key] = Array.isArray(value) && Array.isArray(cells[key]) ? [...new Set([...(cells[key] as unknown[]), ...value])] : value;
    // A day without a time in one end of a range: the other end the same day (#1038).
    Object.assign(cells, allDayRange(properties, cells));
    const title =
      parsed.title ||
      input.linkTitle ||
      (link ? new URL(link).hostname : "") ||
      texts[0]?.name.replace(/\.[a-z0-9]+$/i, "") ||
      (recording ? ct("Sprachnotiz", "Voice note") : prepared[0]?.name.replace(/\.[a-z0-9]+$/i, "")) ||
      ct("Notiz", "Note");
    const body = parsed.text;
    const people = await members(page.workspace_id);
    const assignee = parsed.assignee ? people.find((m) => m.id === parsed.assignee) || null : null;
    // The task's day: the parsed date (of the page, or the record's date
    // property) – the start, not an end (#834) –, else today only for older
    // desktop apps (`dueToday`, #1032): none.
    const dateChip = parsed.chips.find((c) => c.kind === "date" && c.field && typeof parsed.cells[c.field.id] === "string");
    const due = parsed.due || (dateChip ? String(parsed.cells[dateChip.field!.id]).slice(0, 10) : input.dueToday ? input.today : null);
    const me = people.find((m) => m.id === user.id);
    const card =
      link && isHttps(link) && input.linkTitle
        ? `<div data-link-card="${escaped(link)}" data-link-title="${escaped(input.linkTitle)}" data-link-provider="${escaped(input.linkProvider || new URL(link).hostname)}" data-link-description="${escaped(input.linkDescription || "")}" data-link-image="${isHttps(input.linkImage) ? escaped(input.linkImage!) : ""}"></div>`
        : "";
    const extraHtml = texts.map((t) => t.html).join("");

    if (asRecord) {
      await storeCaptureFiles(user, prepared, page.id);
      const article = [
        task ? taskHtml(title, due, assignee || (me ? { id: me.id, name: me.name } : null)) : "",
        task ? paragraphs(body) : "",
        card,
        extraHtml,
        mediaHtml(prepared),
      ].join("");
      const created = (await command(
        writer,
        {
          action: "capture.record",
          pageId: page.id,
          title,
          text: task ? "" : body,
          url: link || undefined,
          article: article || undefined,
          ...(input.templateId ? { templateId: input.templateId === "none" ? null : input.templateId } : {}),
        },
        true,
      )) as { rowId: string };
      const filesField = (await visibleFields(user, page, JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))!.fields) as Field[])).find(
        (f) => f.type === "files" && !f.access?.write,
      );
      const patch = { ...cells, ...(filesField && prepared.length ? { [filesField.id]: prepared.map((f) => f.url) } : {}) };
      if (Object.keys(patch).length) {
        const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", created.rowId))!.version;
        await command(writer, { action: "row.update", pageId: page.id, rowId: created.rowId, version, cells: patch }, true);
      }
      const reminded = reminderAt
        ? await recordReminder(writer, page.id, created.rowId, reminder!.token, propertyReminder(reminder!.token, parsed.chips, shorthand.properties), zone)
          ?? (await (await import("./personal-tasks")).remindOfNewTask(writer, { pageId: page.id, rowId: created.rowId, target: "database" }, reminderAt, zone || undefined))
        : undefined;
      return {
        kind: "record" as const,
        pageId: page.id,
        rowId: created.rowId,
        url: url(page.id, created.rowId),
        title,
        target: page.title,
        skipped: set.skipped,
        // #1116: when the reminder is (null: its moment has passed); left out without one.
        reminder: reminded,
      };
    }

    // A page, today's journal entry or an entry of a database (#1930): the
    // content appended as blocks. Files of records belong to their database.
    const rowId = entry?.row.id ?? null;
    if (entry) await ensureRowDocument(entry.row);
    const into = asPage ? await requirePage(writer, await subPage(writer, page, title, ""), true) : page;
    await storeCaptureFiles(user, prepared, into.id);
    const schema = rewriteSchema();
    const html = cleanHtml(
      [
        task ? taskHtml(title, due, assignee) : paragraphs(asPage ? body : [title, body].filter(Boolean).join("\n\n")),
        task ? paragraphs(body) : "",
        card,
        !card && link ? `<p><a href="${escaped(link)}">${escaped(link)}</a></p>` : "",
        extraHtml,
      ].join(""),
    );
    const nodes: PMNode[] = [...htmlNodes(html, schema), ...contentNodes("", "", prepared)];
    // A task joins the task list the page ends with (#1111, lib/task-append.ts)
    // – or, with "#Heading" (#1122), the one that ends that heading's section.
    let merged = 0;
    let at: number | undefined;
    const changed = await rewriteDocument(into.id, rowId, writer.id, (doc) => {
      // Nothing but its title: the new page keeps its empty line.
      if (asPage) return nodes.length ? doc.type.create(doc.attrs, Fragment.fromArray(nodes), doc.marks) : null;
      const next = appendBlocks(doc, nodes, { under: parsed.heading?.word });
      merged = next.merged;
      at = next.at;
      return next.doc;
    });
    if (changed) {
      publish = changed.publish;
      if (task) await syncDocTasks(writer, into, rowId, changed.ydoc);
    }
    await recordPageEdit(writer, into.id);
    // The reminder's note is the task's text, so its row in My tasks finds it.
    const reminded = reminderAt && task ? await (await import("./personal-tasks")).remindOfNewTask(writer, { pageId: into.id, rowId, note: title }, reminderAt, zone || undefined) : undefined;
    return {
      kind: "append" as const,
      pageId: into.id,
      rowId: rowId ?? undefined,
      url: url(into.id, rowId),
      title,
      target: entry ? entry.title : journal ? journal.title : page.title,
      // Joined a list: its last `items` items and the `blocks` after it.
      // `at` (#1122): where the blocks start when not at the page's end.
      undo: {
        ...(merged ? { blocks: nodes.length - 1, items: merged, digest: digest([...itemsOf(nodes[0]), ...nodes.slice(1)]) } : { blocks: nodes.length, digest: digest(nodes) }),
        ...(at !== undefined ? { at } : {}),
        ...(asPage ? { page: true } : {}),
      },
      reminder: reminded,
    };
  }, writer);
  publish();
  return { ok: true, ...result, transcribed, files: prepared.map((f) => f.url), at: Date.now() };
}

// The record's date reminder (#1136, propertyReminder()): set for the
// capturing person on the value the record now holds, in the computer's
// zone. Its moment (ISO), null when it has passed (nothing set then, as
// #1116), undefined when it does not fit – the caller then sets an ordinary
// reminder of the record (without a zone, a time is saved as its day only).
async function recordReminder(user: Identity, pageId: string, rowId: string, token: ReminderToken, property: { id: string } | null, zone: string | null) {
  if (!property || !zone) return undefined;
  const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId);
  const value = row ? (JSON.parse(row.cells) as Record<string, unknown>)[property.id] : undefined;
  if (!validDateValue(value) || !reminderOffsets(value).includes(token.offset)) return undefined;
  const target = reminderTarget(value, token.offset, zone);
  if (!target) return undefined;
  if (target.epochMilliseconds < Date.now()) return null;
  const { setDateReminder } = await import("./date-reminders");
  await setDateReminder(user, { pageId, rowId, fieldId: property.id, offset: token.offset, timeZone: zone });
  return new Date(target.epochMilliseconds).toISOString();
}

// Sanitized HTML as top-level nodes of the document schema.
function htmlNodes(html: string, schema: Awaited<ReturnType<typeof rewriteSchema>>): PMNode[] {
  if (!html) return [];
  const json = htmlJson(html) as { content?: Record<string, unknown>[] };
  return (json.content || []).map((node) => schema.nodeFromJSON(node));
}

// ---- Undo ----

export const undoSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("record"), pageId: z.uuid(), rowId: z.uuid() }),
  // `items`: a task that joined the task list the page ended with (#1111) –
  // the last items of the list before the `blocks`.
  z
    // `at` (#1122): the blocks start there (under a heading), not at the end.
    .object({ kind: z.literal("append"), pageId: z.uuid(), rowId: z.uuid().optional(), blocks: z.number().int().min(0).max(200), items: z.number().int().min(1).max(50).optional(), at: z.number().int().min(0).max(100_000).optional(), digest: z.string().regex(/^[a-f0-9]{32}$/),
      // The capture made the page (#2071): it goes to the trash.
      page: z.boolean().optional() })
    .refine((v) => v.page || v.blocks + (v.items || 0) > 0),
]);

// Whether a page made by a capture (#2071) holds just what was captured –
// beside the empty paragraph an editor adds after a list.
async function onlyCaptured(pageId: string, input: { blocks: number; digest: string }) {
  let same = false;
  await rewriteDocument(pageId, null, "", (doc) => {
    const children: PMNode[] = [];
    doc.forEach((n) => children.push(n));
    const end = contentEnd(children);
    same = [children.length, end].some((n) => n === input.blocks && digest(children.slice(0, n)) === input.digest);
    return null;
  });
  return same;
}

// A record goes to the trash (row.delete – "Rückgängig" in the trash brings
// it back); appended blocks are removed while they are still the last ones
// (under a heading, #1122: still at `at`, or the one place they are now),
// unchanged, and a task that joined a list (`items`) while it is still that
// list's last item, unchanged. Anything edited since stays.
export async function captureUndo(user: Identity, raw: unknown) {
  const input = undoSchema.parse(raw);
  const writer = writerOf(user);
  if (input.kind === "record") {
    const { page } = await captureTarget(user, input.pageId);
    const row = await one<{ created_by: string; created_at: string }>("SELECT created_by,created_at FROM rows WHERE id=? AND page_id=?", input.rowId, page.id);
    if (!row) return { undone: false, reason: "gone" as const };
    if (row.created_by !== user.id) throw new HttpError(403, ct("Nur eigene Einträge.", "Only your own records."));
    await command(writer, { action: "row.delete", pageId: page.id, rowId: input.rowId });
    return { undone: true };
  }
  // An entry (#1930) with its own permissions, else the page.
  const { page } = input.rowId ? await captureEntry(user, input.pageId, input.rowId) : await captureTarget(user, input.pageId);
  const rowId = input.rowId ?? null;
  if (!rowId && page.kind === "database") throw new HttpError(400, ct("Hierhin kann nicht erfasst werden.", "Cannot capture here."));
  if (input.page) {
    if (rowId || page.created_by !== user.id) throw new HttpError(403, ct("Keine Berechtigung für diese Seite.", "No permission for this page."));
    // Written on since, or with pages below it: it stays.
    if (!(await onlyCaptured(page.id, input)) || await one("SELECT 1 FROM pages WHERE parent_id=? AND deleted_at IS NULL", page.id)) return { undone: false, reason: "changed" as const };
    await command(writer, { action: "page.delete", pageId: page.id });
    return { undone: true };
  }
  let undone = false;
  let publish: () => void = () => {};
  await transaction(async () => {
    const changed = await rewriteDocument(page.id, rowId, writer.id, (doc) => {
      const items = input.items || 0;
      const children: PMNode[] = [];
      doc.forEach((n) => children.push(n));
      // The capture's blocks start at `start` (a joined list right before it).
      const fits = (start: number) => {
        if (start < (items ? 1 : 0) || start + input.blocks > children.length) return false;
        const list = items ? children[start - 1] : null;
        if (list && (list.type.name !== "taskList" || list.childCount < items)) return false;
        return digest([...(list ? itemsOf(list).slice(-items) : []), ...children.slice(start, start + input.blocks)]) === input.digest;
      };
      let start = input.at === undefined ? children.length - input.blocks : input.at;
      // An editor that has the page open adds an empty paragraph after a
      // list that ends the document (lib/task-append.ts, taskListEnd): the
      // capture's blocks then end before it, and it stays.
      if (input.at === undefined && !fits(start)) start = contentEnd(children) - input.blocks;
      // Under a heading (#1122): blocks added or removed above it since move
      // the place – then the one place that still fits, if there is one.
      if (input.at !== undefined && !fits(start)) {
        const places = children.map((_n, i) => i).filter(fits);
        start = places.length === 1 ? places[0] : -1;
      }
      if (!fits(start)) return null;
      const list = items ? children[start - 1] : null;
      const kept: PMNode[] = children.slice(0, start - (list ? 1 : 0));
      // The list without the task (gone when nothing else is left in it).
      if (list && list.childCount > items) kept.push(list.copy(Fragment.fromArray(itemsOf(list).slice(0, -items))));
      kept.push(...children.slice(start + input.blocks));
      // A document keeps at least an empty paragraph.
      if (!kept.length) kept.push(rewriteSchema().nodes.paragraph.create());
      undone = true;
      return doc.type.create(doc.attrs, Fragment.fromArray(kept), doc.marks);
    });
    if (changed) {
      publish = changed.publish;
      await syncDocTasks(writer, page, rowId, changed.ydoc);
      await recordPageEdit(writer, page.id);
    }
  }, writer);
  publish();
  return undone ? { undone: true } : { undone: false, reason: "changed" as const };
}

export type { Prepared };
