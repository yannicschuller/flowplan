// Quick capture of the desktop app (flowplan-desktop), with the person's
// browser session like the web app:
//
//   GET  /api/capture/targets  where a capture can go: the inbox, every
//                              database and document the person may add
//                              to, today's journal entry – with the
//                              properties the shorthand can fill and what
//                              the instance offers (voice notes, AI)
//   POST /api/capture/preview  the shorthand of a text as chips for a target
//                              (modules/database-model/capture-parse.ts, nothing is saved)
//   GET  /api/capture/fields   the properties "+ Eigenschaft" can set, and
//   GET  /api/capture/records  records for a relation (modules/capture/capture-fields.ts)
//   POST /api/capture/save     text (parsed again), a link with its preview,
//                              images, PDFs, text files and a voice note as a
//                              record, appended to a page or today's journal
//   POST /api/capture/undo     takes a capture back within a few minutes:
//                              a record or sub page to the trash (row.delete,
//                              page.delete), appended blocks removed again
//
// Saving goes through the same commands and target checks as the mobile
// apps' capture (modules/mobile/mobile-capture.ts, captureTarget): pages of end-to-end
// encrypted spaces are never targets – the server cannot write into them,
// and the desktop window has no keys – nor journals behind a PIN.
// Idempotency-Key (modules/platform/idempotency.ts) makes the offline queue's retries safe.
import { createHash } from "node:crypto";
import { z } from "zod";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { personalTaskPagesTable } from "@/modules/platform/db-schema/personal-task-pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { ct } from "@/modules/platform/content-locale";
import { cleanHtml, escaped, htmlJson } from "@/modules/document-model/document-server";
import { rewriteDocument, rewriteSchema } from "@/modules/document-model/document-rewrite";
import { visibleFields } from "@/modules/record-access/visible-fields";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { localToInstant, validZone } from "@/modules/shared/date-values";
import { markdownToHtml } from "@/modules/import-export/markdown-import";
import { captureTarget, type UploadFile } from "@/modules/mobile/mobile-widget-actions";
import { captureTargetList, pageAccess, writableJournals, writerOf } from "@/modules/mobile/mobile-widgets";
import { contentNodes, inboxTarget, MAX_CAPTURE_FILES, mediaHtml, prepareCaptureFiles, storeCaptureFiles, type Prepared } from "@/modules/mobile/mobile-capture";
import { recordPageEdit } from "@/modules/documents/page-activity";
import { pageLocationHash } from "@/modules/ui/page-location";
import { rowTemplates } from "@/modules/databases/row-documents";
import { syncDocTasks } from "@/modules/tasks/doc-tasks";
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

// ---- "+ Eigenschaft" (#821) ----

const targetSchema = z.union([z.uuid(), z.literal("inbox")]).default("inbox");
// The properties a capture into the target can set (none for a page or a
// journal): only a target the person may capture into.
export async function captureFields(user: Identity, raw: Parameters<typeof targetSchema.parse>[0]) {
  const targetId = targetSchema.parse(z.util.isObject(raw) ? raw.target ?? undefined : undefined);
  const { page } = await resolveTarget(user, targetId, "", false);
  return { target: { id: page.id, kind: page.kind }, ...(await captureFieldsOf(user, page, () => members(page.workspace_id))) };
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
  locale: z.enum(["de", "en", "fr"]).optional(),
});

export async function capturePreview(user: Identity, raw: Parameters<typeof previewSchema.parse>[0]) {
  const input = previewSchema.parse(raw);
  const { page, properties } = await resolveTarget(user, input.targetId, input.today, false);
  const task = input.task || (await ownTaskPage(user, page));
  const parsed = parseCapture(input.text, {
    today: input.today,
    locale: input.locale,
    literal: input.literal,
    // ">Title": the relations with the records the text may mean (#821).
    properties: [...properties, ...(await relationProperties(user, page, input.text))],
    members: await members(page.workspace_id),
    task,
  });
  return {
    target: { id: page.id, kind: page.kind },
    // Whether it is saved as a task (the own task page: always).
    task,
    title: parsed.title,
    text: parsed.text,
    chips: parsed.chips.map((c) => ({
      id: c.id,
      kind: c.kind,
      raw: c.raw,
      start: c.start,
      end: c.end,
      label: c.label,
      field: c.field,
      applies: !!c.field,
      // ">" that may mean more than one record: those to pick from.
      ...(!!c.candidates && { candidates: c.candidates }),
    })),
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
    const parsed = input.parse
      ? parseCapture(text, { today: input.today, locale: input.locale, literal: input.literal, properties: [...properties, ...relations], members: await members(page.workspace_id), task })
      : { chips: [], cells: {}, title: text.trim().split("\n")[0].trim().slice(0, 300), text: text.trim().split("\n").slice(1).join("\n").trim(), due: undefined, assignee: undefined };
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
      return { kind: "record" as const, pageId: page.id, rowId: created.rowId, url: url(page.id, created.rowId), title, target: page.title, skipped: set.skipped };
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
    const changed = await rewriteDocument(page.id, null, writer.id, (doc) => doc.type.create(doc.attrs, doc.content.append(Fragment.fromArray(nodes)), doc.marks));
    if (changed) {
      publish = changed.publish;
      if (task) await syncDocTasks(writer, page, null, changed.ydoc);
    }
    await recordPageEdit(writer, page.id);
    return {
      kind: "append" as const,
      pageId: page.id,
      url: url(page.id),
      title,
      target: journal ? journal.title : page.title,
      undo: { blocks: nodes.length, digest: digest(nodes) },
    };
  }, writer);
  publish();
  return { ok: true, ...result, transcribed, files: prepared.map((f) => f.url), at: Date.now() };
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
  z.object({ kind: z.literal("append"), pageId: z.uuid(), blocks: z.number().int().min(1).max(200), digest: z.string().regex(/^[a-f0-9]{32}$/) }),
]);

// A record goes to the trash (row.delete – "Rückgängig" in the trash brings
// it back); appended blocks are removed while they are still the last ones,
// unchanged. Anything edited since stays.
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
      if (doc.childCount < input.blocks) return null;
      const tail: PMNode[] = [];
      for (let i = doc.childCount - input.blocks; i < doc.childCount; i++) tail.push(doc.child(i));
      if (digest(tail) !== input.digest) return null;
      const kept: PMNode[] = [];
      for (let i = 0; i < doc.childCount - input.blocks; i++) kept.push(doc.child(i));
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
