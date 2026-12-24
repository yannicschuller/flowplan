// Quick capture of the desktop app (flowplan-desktop), with the person's
// browser session like the web app:
//
//   GET  /api/capture/targets  where a capture can go: the inbox, every
//                              database and document the person may add
//                              to, today's journal entry – with the
//                              properties the shorthand can fill and what
//                              the instance offers (voice notes, AI)
//   POST /api/capture/preview  the shorthand of a text as chips for a target
//                              (modules/database-model/capture-parse.ts; a task's reminder,
//                              "!", "!30m", as in My tasks, #1116 – into a
//                              database the record's date reminder, #1136;
//                              nothing is saved; into a page "#Heading" names one
//                              of its headings, #1122)
//   GET  /api/capture/fields   the properties "+ Eigenschaft" can set, and
//   GET  /api/capture/records  records for a relation (modules/capture/capture-fields.ts)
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
// apps' capture (modules/mobile/mobile-capture.ts, captureTarget): pages of end-to-end
// encrypted spaces are never targets – the server cannot write into them,
// and the desktop window has no keys – nor journals behind a PIN.
// Idempotency-Key (modules/platform/idempotency.ts) makes the offline queue's retries safe.
import { createHash } from "node:crypto";
import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { displayWeekdayDate } from "@/modules/shared/display-date";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { personalTaskPagesTable } from "@/modules/platform/db-schema/personal-task-pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { cleanHtml, escaped, htmlJson } from "@/modules/document-model/document-server";
import { rewriteDocument, rewriteSchema } from "@/modules/document-model/document-rewrite";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { localToInstant, validDateValue, validZone } from "@/modules/shared/date-values";
import { ALL_DAY_OFFSETS, TIMED_OFFSETS, reminderOffsets, reminderTarget } from "@/modules/database-model/date-reminder-options";
import { markdownToHtml } from "@/modules/import-export/markdown-import";
import { captureTarget, type UploadFile } from "@/modules/mobile/mobile-widget-actions";
import { captureTargetList, pageAccess, writableJournals, writerOf } from "@/modules/mobile/mobile-widgets";
import { contentNodes, inboxTarget, MAX_CAPTURE_FILES, mediaHtml, prepareCaptureFiles, storeCaptureFiles, type Prepared } from "@/modules/mobile/mobile-capture";
import { recordPageEdit } from "@/modules/documents/page-activity";
import { pageLocationHash } from "@/modules/ui/page-location";
import { rowTemplates } from "@/modules/databases/row-documents";
import { syncDocTasks } from "@/modules/tasks/doc-tasks";
import { appendBlocks, contentEnd } from "@/modules/tasks/task-append";
import { pageHeadingTitles } from "@/modules/tasks/page-headings";
import { reminderToken, reminderWallTime, type ReminderToken } from "@/modules/tasks/task-reminder-parse";
import { clockHours, languageHours, regionalHours24, withClock, type ClockHours } from "@/modules/shared/clock-pref";
import { transcribe, transcriptionEnabled } from "@/modules/transcription/transcribe";
import { enforceUserStorage, maxUploadMbFor } from "@/modules/admin/user-limits";
import { allDayRange, parseCapture, type CaptureMember, type CaptureProperty } from "@/modules/database-model/capture-parse";
import { captureFieldCells, captureFieldsOf, captureRecordsOf, relationProperties } from "./capture-fields";
import { captureProperties } from "@/modules/databases/capture-properties";
export { captureProperties };
import { captureSuggestMode } from "@/modules/ai/capture-suggest";
import { captureImproveMode } from "@/modules/ai/capture-improve";
import type { Identity, Page, Row } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";
import { taskAssigneesValue } from "@/modules/document-model/task-assignee";
// The headings of a page live in modules/tasks/page-headings.ts; re-exported for the importers of this file.
export { pageHeadingTitles };

const url = (pageId: string, rowId?: string | null) => `/${pageLocationHash({ pageId, ...(!!rowId && { rowId }) })}`;
const isCellText = (value: Row["cells"][string]): value is string => z.util.getParsedType(value) === "string";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Text and Markdown files dropped into the capture window: their text.
export const MAX_TEXT_FILE = 1_000_000;
// ---- Targets ----

async function members(workspaceId: string): Promise<CaptureMember[]> {
  return await orm
    .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email })
    .from(membersTable)
    .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
    .where(and(eq(membersTable.workspace_id, workspaceId), sql`coalesce(${usersTable.disabled},0) = 0`))
    .orderBy(asc(usersTable.name))
    .limit(500);
}
const encryptedCount = async (user: Identity) =>
  (
    await orm
      .select({ n: sql<number>`count(*)` })
      .from(pagesTable)
      .innerJoin(spacesTable, eq(spacesTable.id, pagesTable.space_id))
      .innerJoin(membersTable, and(eq(membersTable.workspace_id, pagesTable.workspace_id), eq(membersTable.user_id, user.id)))
      .where(
        and(
          isNull(pagesTable.deleted_at),
          isNull(spacesTable.deleted_at),
          sql`coalesce(${spacesTable.encrypted},0) = 1`,
          inArray(pagesTable.kind, ["database", "document", "journal"]),
        ),
      )
  )[0]?.n || 0;

export async function desktopCaptureTargets(user: Identity) {
  const inbox = await inboxTarget(user);
  const targets = await mapAsync(await captureTargetList(user), async (t) => {
    if (t.kind !== "database") return t;
    // Raw: the whole row, read as a Page.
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
type Resolved = { page: Page; journal: Page | null; properties: CaptureProperty[] };
async function resolveTarget(user: Identity, targetId: string, today: string, create: boolean): Promise<Resolved> {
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
    const rolled = await registeredCommandRunner()(writerOf(user), { action: "journal.roll", pageId: access.page.id, date: today, write: true }, true);
    const { dayId } = z.object({ dayId: z.string() }).parse(rolled);
    return { page: (await captureTarget(user, dayId)).page, journal: access.page, properties: [] };
  }
  const { page } = await captureTarget(user, targetId);
  return { page, journal: null, properties: page.kind === "database" ? (await captureProperties(user, page)) : [] };
}

// ---- "#Heading" (#1122) ----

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

// The person's own page "Aufgaben" of My tasks (modules/tasks/personal-tasks.ts,
// personal_task_pages): a capture into it is always a task, with "As a
// task" ticked or not – a plain paragraph there never shows under My tasks.
async function ownTaskPage(user: Identity, page: Page) {
  return (
    page.kind === "document" &&
    (await orm
      .select({ one: sql`1` })
      .from(personalTaskPagesTable)
      .where(and(eq(personalTaskPagesTable.user_id, user.id), eq(personalTaskPagesTable.page_id, page.id)))
      .limit(1)).length > 0
  );
}

// ---- A task's reminder (#1116) ----
//
// The reminder shorthand of "Aufgabe hinzufügen …" in My tasks
// (modules/tasks/task-reminder-parse.ts, #973): a "!" of its own in the first line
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
  const value = z.object({ date: z.string(), time: z.string().optional() }).safeParse(chip?.value).data;
  const base = value ? (value.time ? `${value.date}T${value.time}` : value.date) : fallback;
  return base ? reminderWallTime(base, token.offset) : null;
}
// Into a database (#1136) a record is the task, with "As a task" or without:
// the "!" reminds of its date – the reminder of the date property the text's
// date went into, as "Erinnerung (Start)" in the record's properties sets it
// (modules/databases/date-reminders.ts), when the offset is one of that menu's (timed:
// 0, 5, 10, 15, 30 minutes, 1, 2 hours, 1, 2 days, 1 week; a day without a
// time: 0, 1, 2 days, 1 week, from 09:00). Another offset ("!45m") is an
// ordinary reminder of the record at that moment, as before. "!" never
// meets the priority shorthand: that is "!!", "!!!", "!1"–"!4", "!p1",
// "!hoch" (modules/database-model/capture-parse.ts PRIORITY), a reminder only "!" alone or
// "!<n>m|h|d".
function propertyReminder(token: ReminderToken, chips: { kind: string; field: { id: string; name: string } | null; value?: unknown }[], properties: readonly CaptureProperty[]) {
  const chip = chips.find((c) => c.kind === "date" && c.field);
  const property = chip && properties.find((p) => p.id === chip.field!.id && p.type === "date");
  if (!chip || !property) return null;
  const timed = !property.noTime && !!storedObject.safeParse(chip.value).data?.time;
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
const KIND_TYPES = { date: "date", end: "date", tag: "multiselect", person: "person", priority: "select", relation: "relation", heading: "heading" };
const isChipKind = (kind: string): kind is keyof typeof KIND_TYPES => Object.hasOwn(KIND_TYPES, kind);
function chipType(kind: string, field: { id: string } | null, properties: readonly { id: string; type: string }[]) {
  const property = field ? properties.find((p) => p.id === field.id) : undefined;
  return property?.type ?? (isChipKind(kind) ? KIND_TYPES[kind] : "text");
}
// The chip: when, as My tasks shows it ("15:00" today, else with the day),
// in the person's clock (#1134, modules/shared/clock-pref.ts) like the date chip the
// app words itself: "Tue, Dec 15, 08:00" with 24 hours.
function reminderChip(token: ReminderToken, wall: string, today: string, locale: string | undefined, hours: ClockHours, property?: { name: string } | null): PreviewChip {
  const at = new Date(`${wall}:00Z`);
  const lang = locale || contentLocale();
  const clock = hours ?? languageHours(lang);
  const time = new Intl.DateTimeFormat(lang, withClock({ timeZone: "UTC", hour: "2-digit", minute: "2-digit" }, clock)).format(at);
  const label = wall.slice(0, 10) === today ? time : `${displayWeekdayDate(at, lang, "short", "UTC")} ${time}`;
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
export async function captureFields(user: Identity, raw: Parameters<typeof targetSchema.parse>[0]) {
  const targetId = targetSchema.parse(z.util.isObject(raw) ? raw.target ?? undefined : undefined);
  const { page, properties } = await resolveTarget(user, targetId, "", false);
  return { target: { id: page.id, kind: page.kind }, ...(await captureFieldsOf(user, page, () => members(page.workspace_id), properties)) };
}
// Records of a relation property's database by title (`q`; empty: the most
// recently changed), only those the person may read.
export async function captureRecords(user: Identity, raw: Parameters<typeof targetSchema.parse>[0]) {
  const input = z.util.isObject(raw) ? raw : undefined;
  const { page } = await resolveTarget(user, targetSchema.parse(input?.target ?? undefined), "", false);
  return await captureRecordsOf(user, page, { field: input?.field, q: input?.q ?? "" });
}

// ---- Preview ----

const literalSchema = z.array(z.string().max(300)).max(50).default([]);
export const previewSchema = z.object({
  targetId: z.union([z.uuid(), z.literal("inbox")]).default("inbox"),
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
// "en-US": 12; modules/shared/clock-pref.ts regionalHours24), else the language's.
async function previewClock(user: Identity, input: { locale?: string; hours24?: boolean }, acceptLanguage?: string | null): Promise<ClockHours> {
  const { userClock } = await import("@/modules/notifications/user-clock");
  const tags = (acceptLanguage || "").split(",").map((part) => part.split(";")[0].trim()).filter(Boolean);
  return clockHours(await userClock(user.id), input.hours24 ?? null, regionalHours24(input.locale || contentLocale(), tags));
}
export async function capturePreview(user: Identity, raw: Parameters<typeof previewSchema.parse>[0], acceptLanguage?: string | null) {
  const input = previewSchema.parse(raw);
  const { page, journal, properties } = await resolveTarget(user, input.targetId, input.today, false);
  const task = input.task || (await ownTaskPage(user, page));
  // A page or the journal's day: "#word" may name one of its headings (#1122).
  const headings = page.kind === "database" ? undefined : await headingsOf(page, journal, input.today);
  const context = {
    today: input.today,
    locale: input.locale,
    zone: input.timeZone && validZone(input.timeZone) ? input.timeZone : undefined,
    literal: input.literal,
    headings,
    // ">Title": the relations with the records the text may mean (#821).
    properties: [...properties, ...(await relationProperties(user, page, input.text))],
    members: await members(page.workspace_id),
    task,
  };
  // A record is a task with "As a task" or without (#1136).
  const reminder = task || page.kind === "database" ? reminderIn(input.text, input.literal) : null;
  let parsed = parseCapture(reminder ? reminder.text : input.text, context);
  const wall = reminder ? reminderWall(reminder.token, parsed.chips, input.dueToday ? input.today : null) : null;
  const dateReminder = reminder && wall && page.kind === "database" ? propertyReminder(reminder.token, parsed.chips, context.properties) : null;
  // Without a date to count from the "!" stays text, as in My tasks.
  if (reminder && !wall) parsed = parseCapture(input.text, context);
  return {
    target: { id: page.id, kind: page.kind },
    // Whether it is saved as a task (the own task page: always).
    task,
    title: parsed.title,
    text: parsed.text,
    chips: [
      ...parsed.chips.map((c): PreviewChip => ({
        id: c.id,
        kind: c.kind,
        raw: c.raw,
        start: c.start,
        end: c.end,
        label: c.label,
        // "Unter: Routines" (#1122): the heading the capture goes under.
        field: c.kind === "heading" && c.field ? { id: "heading", name: ct("Unter", "Under") } : c.field,
        applies: !!c.field,
        // ">" that may mean more than one record: those to pick from.
        ...(!!c.candidates && { candidates: c.candidates }),
        type: chipType(c.kind, c.field, context.properties),
      })),
      // #1116: "🔔 Erinnerung: 15:00", removable like the others.
      ...(reminder && wall ? [reminderChip(reminder.token, wall, input.today, input.locale, await previewClock(user, input, acceptLanguage), dateReminder)] : []),
    ],
    // #1122: the headings "#" may name in a page or the journal's day (for
    // suggestions while typing "#"); left out for a database.
    ...(!!headings && { headings }),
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
  // id), checked with their rights (modules/capture/capture-fields.ts).
  fields: cellsSchema.optional(),
});

const isHttps = (value: string | undefined) => !!value && /^https:\/\/\S+$/i.test(value);
// The person as the task's assignee (#998, modules/document-model/task-assignee.ts), not a name in its text.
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

export async function desktopCaptureSave(user: Identity, raw: Parameters<typeof desktopSaveSchema.parse>[0], files: UploadFile[] = []) {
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
    const { page, journal, properties } = await resolveTarget(user, input.targetId, input.today, true);
    const task = input.task || (await ownTaskPage(user, page));
    if (size) {
      await enforceQuota(page.workspace_id, size);
      await enforceUserStorage(user, size);
    }
    const relations = input.parse ? await relationProperties(user, page, text) : [];
    // A page or the journal's day (rolled above): "#word" names a heading (#1122).
    const headings = input.parse && page.kind !== "database" ? await pageHeadingTitles(page.id) : undefined;
    // "in 2 Stunden" (#1266): from now in the capturing computer's zone.
    const shorthand = { today: input.today, locale: input.locale, zone: input.timeZone && validZone(input.timeZone) ? input.timeZone : undefined, literal: input.literal, properties: [...properties, ...relations], members: await members(page.workspace_id), task, headings };
    // A task's reminder (#1116): "!", "!30m" … as in My tasks; a note keeps
    // its text – into a database a record is the task either way (#1136).
    const reminder = (task || page.kind === "database") && input.parse ? reminderIn(text, input.literal) : null;
    let parsed = input.parse
      ? parseCapture(reminder ? reminder.text : text, shorthand)
      : { chips: [], cells: {}, title: text.trim().split("\n")[0].trim().slice(0, 300), text: text.trim().split("\n").slice(1).join("\n").trim(), due: undefined, assignee: undefined, heading: undefined };
    const reminderAt = reminder ? reminderWall(reminder.token, parsed.chips, input.dueToday ? input.today : null) : null;
    // Without a date to count from the "!" stays text.
    if (reminder && !reminderAt) parsed = parseCapture(text, shorthand);
    // Times as the instant they mean in the capturing computer's zone.
    const zone = input.timeZone && validZone(input.timeZone) ? input.timeZone : null;
    const cells: Row["cells"] = {};
    // Accepted suggestions first; what the text itself says wins.
    for (const [key, value] of Object.entries(input.cells || {}).slice(0, 30)) if (properties.some((p) => p.id === key && p.type !== "files")) cells[key] = value;
    for (const [key, value] of Object.entries(parsed.cells)) {
      if (isCellText(value) && /T\d{2}:\d{2}$/.test(value)) {
        try {
          cells[key] = zone ? localToInstant(value, zone, "earlier") : value.slice(0, 10);
        } catch {
          cells[key] = value.slice(0, 10);
        }
      } else cells[key] = value;
    }
    // "+ Eigenschaft" last: set on purpose; records and options of a list
    // join those of the text.
    const set = await captureFieldCells(user, page, input.fields || {}, zone);
    for (const [key, value] of Object.entries(set.cells)) {
      const previous = cells[key];
      cells[key] = Array.isArray(value) && Array.isArray(previous) ? [...new Set([...previous, ...value])] : value;
    }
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
    const dateChip = parsed.chips.find((c) => c.kind === "date" && c.field && isCellText(parsed.cells[c.field.id]));
    const due = parsed.due || (dateChip ? String(parsed.cells[dateChip.field!.id]).slice(0, 10) : input.dueToday ? input.today : null);
    const me = people.find((m) => m.id === user.id);
    const card =
      link && isHttps(link) && input.linkTitle
        ? `<div data-link-card="${escaped(link)}" data-link-title="${escaped(input.linkTitle)}" data-link-provider="${escaped(input.linkProvider || new URL(link).hostname)}" data-link-description="${escaped(input.linkDescription || "")}" data-link-image="${isHttps(input.linkImage) ? escaped(input.linkImage!) : ""}"></div>`
        : "";
    const extraHtml = texts.map((t) => t.html).join("");

    if (page.kind === "database") {
      await storeCaptureFiles(user, prepared, page.id);
      const article = [
        task ? taskHtml(title, due, assignee || (me ? { id: me.id, name: me.name } : null)) : "",
        task ? paragraphs(body) : "",
        card,
        extraHtml,
        mediaHtml(prepared),
      ].join("");
      const record = await registeredCommandRunner()(
        writer,
        {
          action: "capture.record",
          pageId: page.id,
          title,
          text: task ? "" : body,
          url: link || undefined,
          article: article || undefined,
          ...(!!input.templateId && { templateId: input.templateId === "none" ? null : input.templateId }),
        },
        true,
      );
      const created = z.object({ rowId: z.string() }).parse(record);
      const [db] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1);
      const filesField = (await visibleFields(user, page, JSON.parse(db!.fields))).find(
        (f) => f.type === "files" && !f.access?.write,
      );
      const patch = { ...cells, ...(!!filesField && !!prepared.length && { [filesField.id]: prepared.map((f) => f.url) }) };
      if (Object.keys(patch).length) {
        const version = (await orm.select({ version: rowsTable.version }).from(rowsTable).where(eq(rowsTable.id, created.rowId)).limit(1))[0]!.version;
        await registeredCommandRunner()(writer, { action: "row.update", pageId: page.id, rowId: created.rowId, version, cells: patch }, true);
      }
      const reminded = reminderAt
        ? await recordReminder(writer, page.id, created.rowId, reminder!.token, propertyReminder(reminder!.token, parsed.chips, shorthand.properties), zone)
          ?? (await (await import("@/modules/tasks/personal-tasks")).remindOfNewTask(writer, { pageId: page.id, rowId: created.rowId, target: "database" }, reminderAt, zone || undefined))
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

    // A page or today's journal entry: the content appended as blocks.
    await storeCaptureFiles(user, prepared, page.id);
    const schema = rewriteSchema();
    const html = cleanHtml(
      [
        task ? taskHtml(title, due, assignee) : paragraphs([title, body].filter(Boolean).join("\n\n")),
        task ? paragraphs(body) : "",
        card,
        !card && link ? `<p><a href="${escaped(link)}">${escaped(link)}</a></p>` : "",
        extraHtml,
      ].join(""),
    );
    const nodes: PMNode[] = [...htmlNodes(html, schema), ...contentNodes("", "", prepared)];
    // A task joins the task list the page ends with (#1111, modules/tasks/task-append.ts)
    // – or, with "#Heading" (#1122), the one that ends that heading's section.
    let merged = 0;
    let at: number | undefined;
    const changed = await rewriteDocument(page.id, null, writer.id, (doc) => {
      const next = appendBlocks(doc, nodes, { under: parsed.heading?.word });
      merged = next.merged;
      at = next.at;
      return next.doc;
    });
    if (changed) {
      publish = changed.publish;
      if (task) await syncDocTasks(writer, page, null, changed.ydoc);
    }
    await recordPageEdit(writer, page.id);
    // The reminder's note is the task's text, so its row in My tasks finds it.
    const reminded = reminderAt && task ? await (await import("@/modules/tasks/personal-tasks")).remindOfNewTask(writer, { pageId: page.id, rowId: null, note: title }, reminderAt, zone || undefined) : undefined;
    return {
      kind: "append" as const,
      pageId: page.id,
      url: url(page.id),
      title,
      target: journal ? journal.title : page.title,
      // Joined a list: its last `items` items and the `blocks` after it.
      // `at` (#1122): where the blocks start when not at the page's end.
      undo: {
        ...(merged ? { blocks: nodes.length - 1, items: merged, digest: digest([...itemsOf(nodes[0]), ...nodes.slice(1)]) } : { blocks: nodes.length, digest: digest(nodes) }),
        ...(at !== undefined && { at }),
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
  const [row] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1);
  const value = row ? (storedObject.parse(JSON.parse(row.cells)))[property.id] : undefined;
  if (!validDateValue(value) || !reminderOffsets(value).includes(token.offset)) return undefined;
  const target = reminderTarget(value, token.offset, zone);
  if (!target) return undefined;
  if (target.epochMilliseconds < Date.now()) return null;
  const { setDateReminder } = await import("@/modules/databases/date-reminders");
  await setDateReminder(user, { pageId, rowId, fieldId: property.id, offset: token.offset, timeZone: zone });
  return new Date(target.epochMilliseconds).toISOString();
}

// Sanitized HTML as top-level nodes of the document schema.
function htmlNodes(html: string, schema: Awaited<ReturnType<typeof rewriteSchema>>): PMNode[] {
  if (!html) return [];
  const nodes = htmlJson(html).content || [];
  if (!Array.isArray(nodes)) throw new TypeError("Expected document content to be an array");
  return nodes.map((node) => schema.nodeFromJSON(node));
}

// ---- Undo ----

export const undoSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("record"), pageId: z.uuid(), rowId: z.uuid() }),
  // `items`: a task that joined the task list the page ended with (#1111) –
  // the last items of the list before the `blocks`.
  z
    // `at` (#1122): the blocks start there (under a heading), not at the end.
    .object({ kind: z.literal("append"), pageId: z.uuid(), blocks: z.number().int().min(0).max(200), items: z.number().int().min(1).max(50).optional(), at: z.number().int().min(0).max(100_000).optional(), digest: z.string().regex(/^[a-f0-9]{32}$/) })
    .refine((v) => v.blocks + (v.items || 0) > 0),
]);

// A record goes to the trash (row.delete – "Rückgängig" in the trash brings
// it back); appended blocks are removed while they are still the last ones
// (under a heading, #1122: still at `at`, or the one place they are now),
// unchanged, and a task that joined a list (`items`) while it is still that
// list's last item, unchanged. Anything edited since stays.
export async function captureUndo(user: Identity, raw: Parameters<typeof undoSchema.parse>[0]) {
  const input = undoSchema.parse(raw);
  const writer = writerOf(user);
  if (input.kind === "record") {
    const { page } = await captureTarget(user, input.pageId);
    const [row] = await orm
      .select({ created_by: rowsTable.created_by, created_at: rowsTable.created_at })
      .from(rowsTable)
      .where(and(eq(rowsTable.id, input.rowId), eq(rowsTable.page_id, page.id)))
      .limit(1);
    if (!row) return { undone: false, reason: "gone" as const };
    if (row.created_by !== user.id) throw new HttpError(403, ct("Nur eigene Einträge.", "Only your own records."));
    await registeredCommandRunner()(writer, { action: "row.delete", pageId: page.id, rowId: input.rowId });
    return { undone: true };
  }
  const { page } = await captureTarget(user, input.pageId);
  let undone = false;
  let publish: () => void = () => {};
  await transaction(async () => {
    const changed = await rewriteDocument(page.id, null, writer.id, (doc) => {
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
      // list that ends the document (modules/tasks/task-append.ts, taskListEnd): the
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
      await syncDocTasks(writer, page, null, changed.ydoc);
      await recordPageEdit(writer, page.id);
    }
  }, writer);
  publish();
  return undone ? { undone: true } : { undone: false, reason: "changed" as const };
}

export type { Prepared };
