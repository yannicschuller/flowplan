// What widgets, Live Activities and Shortcuts of the mobile apps do
// (POST /api/mobile/widgets/action, modules/mobile/mobile-widgets.ts). Every action
// goes through the command of the web app where one exists (modules/api/api.ts
// command()), so permissions, locks, versions, the activity log, webhooks,
// automations and notifications behave exactly as after a click in the
// browser. The device token gets writing rights only for these actions.
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { audit, id, onTransactionRollback, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { filesTable } from "@/modules/platform/db-schema/files";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { timeEntriesTable } from "@/modules/platform/db-schema/time-entries";
import { widgetFocusTable } from "./db-schema/widget-focus";
import { runningTimeEntries } from "./mobile-indexes";
import { storedCells } from "./widget-record-tasks";
import { HttpError } from "@/modules/platform/http-error";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { ct } from "@/modules/platform/content-locale";
import { doneRule, isDone, writableDueField, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { undoRecordCompletion } from "@/modules/database-model/completion-undo";
import { cleanHtml, escaped, htmlState } from "@/modules/document-model/document-server";
import { rewriteDocument, rewriteSchema } from "@/modules/document-model/document-rewrite";
import { appendTask as appendTaskItem, taskItemJson } from "@/modules/tasks/task-append";
import { indexPageTasks, syncDocTasks } from "@/modules/tasks/doc-tasks";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { pageModule, requireModule } from "@/modules/feature-modules/instance-modules";
import { dayTitle } from "@/modules/journal/journal";
import { recordPageEdit } from "@/modules/documents/page-activity";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import { transcribe, transcriptionEnabled } from "@/modules/transcription/transcribe";
import { sanitizeFileName, stripLocation, verifiedMime } from "@/modules/files/upload-safety";
import { enforceUserStorage, maxUploadMbFor } from "@/modules/admin/user-limits";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { allDayRange } from "@/modules/database-model/capture-parse";
import {
  finishFocus,
  focusRow,
  focusState,
  habitDay,
  pageAccess,
  runningTimer,
  writableJournals,
  writerOf,
} from "./mobile-widgets";
import { isCellText } from "@/modules/database-model/empty-value";
import type { Field, Identity, Page } from "@/modules/shared/types";
import { actionSchemas, widgetActions } from "./mobile-widget-schema";
import { markLiveActivity } from "@/modules/notifications/live-activity-queue";
import { publishUpload } from "@/modules/platform/storage";

export { actionSchemas, widgetActions, type WidgetAction } from "./mobile-widget-schema";
const url = (pageId: string, rowId?: string | null) => `/#page=${pageId}${rowId ? `&row=${rowId}` : ""}`;
const rank = { viewer: 1, editor: 2, owner: 3 } satisfies Record<string, number>;
const createdItem = z.object({ id: z.string() });
const capturedRecord = z.object({ rowId: z.string() });
const journalDay = z.object({ dayId: z.string() });
const journalEntry = z.object({ values: z.record(z.string(), z.unknown()) });
const meetingResult = createdItem.extend({ existing: z.boolean() });
const fieldsOf = async (pageId: string): Promise<Field[]> =>
  JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]?.fields || "[]");
// A record's version, for row.update.
const versionOf = async (rowId: string) => (await orm.select({ version: rowsTable.version }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1))[0]!.version;
const setDocument = async (pageId: string, html: string) =>
  await orm.update(documentsTable).set({ html, state: htmlState(html) }).where(eq(documentsTable.page_id, pageId));
const stopFocusRow = async (userId: string) => await changes(orm.delete(widgetFocusTable).where(eq(widgetFocusTable.user_id, userId)));

// ---- Capture ----

// A target the person may add to: readable for writing, not read-only, not
// behind a PIN, not end-to-end encrypted (the server would see plaintext),
// not of a feature switched off for the instance (#386, as command write()).
export async function captureTarget(user: Identity, pageId: string) {
  const access = await pageAccess(user, pageId);
  if (!access) throw new HttpError(404, ct("Seite nicht gefunden.", "Page not found."));
  if (access.encrypted) throw new HttpError(409, ct("Für verschlüsselte Seiten nicht verfügbar.", "Not available for encrypted pages."));
  if (access.locked) throw new HttpError(423, ct("Dieses Journal ist gesperrt.", "This journal is locked."));
  if (rank[access.role] < 2) throw new HttpError(403, ct("Keine Berechtigung für diese Seite.", "No permission for this page."));
  if (access.page.locked) throw new HttpError(409, ct("Diese Seite ist schreibgeschützt.", "This page is read-only."));
  await requireModule(pageModule(access.page));
  if (access.page.kind !== "database" && access.page.kind !== "document")
    throw new HttpError(400, ct("Hierhin kann nicht erfasst werden.", "Cannot capture here."));
  return access;
}
const textHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escaped(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

// Where a captured due date goes: the database's due date property (#248)
// when the person may write it; none when it has "no due date". Otherwise
// a writable date property named like a due date, else the first one.
async function dueField(user: Identity, page: Page) {
  const fields = await fieldsOf(page.id);
  const writable = (await visibleFields(user, page, fields)).filter((f) => !f.access?.write);
  return writableDueField(fields, await databaseSettings(page.id), writable);
}

// A sub page of a document with the given content (inside a transaction).
export async function subPage(writer: Identity, target: Page, title: string, html: string) {
  const created = createdItem.parse(await registeredCommandRunner()(
    writer,
    { action: "page.create", workspaceId: target.workspace_id, spaceId: target.space_id, parentId: target.id, title: title.slice(0, 300), kind: "document" },
    true,
  ));
  if (html) {
    const safe = cleanHtml(html);
    await setDocument(created.id, safe);
    await indexPageTasks(created.id, false);
  }
  return created.id;
}

// A task at the end of a document, as if typed there: into the task list
// the document ends with, else a new one (#1111, modules/tasks/task-append.ts).
async function appendTask(writer: Identity, page: Page, text: string, due?: string) {
  const item = taskItemJson(text ? [{ type: "text", text }] : [], { due });
  const result = (await rewriteDocument(page.id, null, writer.id, (doc) => appendTaskItem(doc, rewriteSchema(), item)))!;
  await syncDocTasks(writer, page, null, result.ydoc);
  await recordPageEdit(writer, page.id);
  await audit(writer.id, "task.create", page.id);
  return result.publish;
}

async function captureText(user: Identity, action: "capture.note" | "capture.task", input: z.infer<(typeof actionSchemas)["capture.note"]>) {
  const writer = writerOf(user);
  const { page } = await captureTarget(user, input.targetId);
  // The shorthand of the title (flowplan#1042): into a database, or a task
  // into a document; a note into a document stays a sub page as typed.
  if (input.parse && input.today && (page.kind === "database" || action === "capture.task")) {
    const { captureWithShorthand } = await import("@/modules/tasks/personal-tasks");
    const afterCommit: (() => void)[] = [];
    const added = await transaction(
      async () =>
        await captureWithShorthand(writer, page, { text: input.title, body: input.text, today: input.today!, locale: input.locale, zone: input.zone, ...(!!input.due && { due: input.due }) }, afterCommit),
      writer,
    );
    for (const done of afterCommit) done();
    return { pageId: added.pageId, ...(!!added.rowId && { rowId: added.rowId }), url: url(page.id, added.rowId), task: added.task, ...("reminder" in added && { reminder: added.reminder }) };
  }
  if (page.kind === "database") {
    return await transaction(async () => {
      const created = capturedRecord.parse(await registeredCommandRunner()(writer, { action: "capture.record", pageId: page.id, title: input.title, text: input.text || "" }, true));
      const due = input.due ? (await dueField(user, page)) : undefined;
      if (input.due && due) {
        const version = await versionOf(created.rowId);
        // The other end of a range the same day: an all-day item (#1038).
        const { captureProperties } = await import("@/modules/databases/capture-properties");
        const cells = allDayRange(await captureProperties(user, page), { [due.id]: input.due });
        await registeredCommandRunner()(writer, { action: "row.update", pageId: page.id, rowId: created.rowId, version, cells }, true);
      }
      return { pageId: page.id, rowId: created.rowId, url: url(page.id, created.rowId) };
    }, writer);
  }
  if (action === "capture.task") {
    // The text of a task is its first line; more text becomes a sub page.
    await requirePage(writer, page.id, true);
    let publish: () => void = () => {};
    await transaction(async () => {
      publish = await appendTask(writer, page, input.title.replace(/\s+/g, " ").slice(0, 500), input.due);
    }, writer);
    publish();
    return { pageId: page.id, url: url(page.id) };
  }
  const pageId = await transaction(async () => await subPage(writer, page, input.title, textHtml(input.text || "")), writer);
  return { pageId, url: url(pageId) };
}

export type UploadFile = { name: string; type: string; bytes: Buffer };
async function captureUpload(user: Identity, input: z.infer<(typeof actionSchemas)["capture.upload"]>, file: UploadFile | null) {
  if (!file || !file.bytes.length) throw new HttpError(400, ct("Datei fehlt.", "File missing."));
  const writer = writerOf(user);
  const { page } = await captureTarget(user, input.targetId);
  const maxMb = await maxUploadMbFor(user);
  if (file.bytes.length > maxMb * 1024 * 1024) throw new HttpError(413, ct(`Maximal ${maxMb} MB pro Datei.`, `At most ${maxMb} MB per file.`));
  const mime = verifiedMime(file.type, file.bytes);
  if (input.type === "photo" ? !/^image\/(png|jpeg|gif|webp|avif|heic|heif)$/.test(mime) : !mime.startsWith("audio/"))
    throw new HttpError(400, input.type === "photo" ? ct("Bitte ein Foto senden.", "Please send a photo.") : ct("Bitte eine Sprachnotiz senden.", "Please send a voice memo."));
  await enforceQuota(page.workspace_id, file.bytes.length);
  await enforceUserStorage(user, file.bytes.length);
  const content = input.type === "photo" ? stripLocation(file.bytes, mime) : file.bytes;
  const name = sanitizeFileName(file.name || (input.type === "photo" ? "foto.jpg" : "sprachnotiz.m4a"));
  // Voice memos become text where the instance has a transcription service;
  // without one (or when it fails) the recording is kept on its own.
  let transcript = "";
  let transcribed: boolean | null = null;
  if (input.type === "voice" && input.transcribe && transcriptionEnabled()) {
    try {
      transcript = (await transcribe(new Blob([new Uint8Array(content)], { type: mime }), name, { user })).text;
      transcribed = true;
    } catch {
      transcribed = false;
    }
  }
  const title =
    input.title ||
    transcript.split(/(?<=[.!?])\s/)[0]?.slice(0, 120) ||
    (input.type === "photo" ? ct("Foto", "Photo") : ct("Sprachnotiz", "Voice memo"));
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
  mkdirSync(dir, { recursive: true });
  const fileId = id();
  const fileUrl = `/api/files/${fileId}`;
  const media = input.type === "photo" ? `<p><img src="${fileUrl}" alt="${escaped(name)}"></p>` : `<audio src="${fileUrl}" controls></audio>`;
  const result = await transaction(async () => {
    // Again with the insert: parallel uploads take turns (locks of both).
    await enforceQuota(page.workspace_id, content.length);
    await enforceUserStorage(user, content.length);
    const store = async (ownerId: string) => {
      const path = resolve(dir, fileId);
      writeFileSync(path, content);
      onTransactionRollback(() => unlinkSync(path));
      await publishUpload(fileId);
      await orm.insert(filesTable).values({ id: fileId, page_id: ownerId, name, mime, size: content.length, created_by: user.id });
      await audit(user.id, "file.upload", ownerId, name);
    };
    if (page.kind === "database") {
      // Files of records belong to their database (like e-mail capture).
      await store(page.id);
      const created = capturedRecord.parse(await registeredCommandRunner()(writer, { action: "capture.record", pageId: page.id, title, text: transcript, article: media }, true));
      const filesField = (await visibleFields(user, page, await fieldsOf(page.id))).find((f) => f.type === "files" && !f.access?.write);
      if (filesField) {
        const version = await versionOf(created.rowId);
        await registeredCommandRunner()(writer, { action: "row.update", pageId: page.id, rowId: created.rowId, version, cells: { [filesField.id]: [fileUrl] } }, true);
      }
      return { pageId: page.id, rowId: created.rowId, url: url(page.id, created.rowId) };
    }
    const pageId = await subPage(writer, page, title, "");
    await store(pageId);
    const html = cleanHtml(media + textHtml(transcript));
    await setDocument(pageId, html);
    return { pageId, url: url(pageId) };
  }, writer);
  return { ...result, file: fileUrl, transcribed, ...(!!transcript && { text: transcript.slice(0, 500) }) };
}

// "Share" from another app: text, a link and files at once. Photos and PDFs
// only (what the share targets of the apps accept); a database gets a record
// (files in its files property when it has one), a document a sub page.
export const SHARE_MAX_FILES = 10;
const SHARE_TYPES = /^(image\/(png|jpeg|gif|webp|avif|heic|heif)|application\/pdf)$/;
async function captureShare(user: Identity, input: z.infer<(typeof actionSchemas)["capture.share"]>, files: UploadFile[]) {
  const text = (input.text || "").trim();
  // Apps often put the link into the text as well (or only there).
  const link = /^https?:\/\/\S+$/i.test(input.url || "") ? input.url! : text.match(/https?:\/\/\S+/)?.[0] || "";
  if (!text && !link && !files.length && !input.title)
    throw new HttpError(400, ct("Es wurde nichts geteilt.", "Nothing was shared."));
  if (files.length > SHARE_MAX_FILES)
    throw new HttpError(413, ct(`Höchstens ${SHARE_MAX_FILES} Dateien auf einmal.`, `At most ${SHARE_MAX_FILES} files at once.`));
  const writer = writerOf(user);
  const { page } = await captureTarget(user, input.targetId);
  const maxMb = await maxUploadMbFor(user);
  const kept = files.map((file) => {
    if (!file.bytes.length) throw new HttpError(400, ct("Datei fehlt.", "File missing."));
    if (file.bytes.length > maxMb * 1024 * 1024) throw new HttpError(413, ct(`Maximal ${maxMb} MB pro Datei.`, `At most ${maxMb} MB per file.`));
    const mime = verifiedMime(file.type, file.bytes);
    if (!SHARE_TYPES.test(mime)) throw new HttpError(400, ct("Nur Fotos und PDFs können geteilt werden.", "Only photos and PDFs can be shared."));
    const pdf = mime === "application/pdf";
    return { name: sanitizeFileName(file.name || (pdf ? "dokument.pdf" : "foto.jpg")), mime, bytes: pdf ? file.bytes : stripLocation(file.bytes, mime) };
  });
  const total = kept.reduce((sum, file) => sum + file.bytes.length, 0);
  if (total) {
    await enforceQuota(page.workspace_id, total);
    await enforceUserStorage(user, total);
  }
  const title = (
    input.title ||
    text.replace(link, "").trim().split("\n")[0].trim().slice(0, 120) ||
    (link ? new URL(link).hostname : "") ||
    kept[0]?.name ||
    ct("Geteilt", "Shared")
  ).slice(0, 300);
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
  if (kept.length) mkdirSync(dir, { recursive: true });
  const stored = kept.map((file) => {
    const fileId = id();
    return { ...file, id: fileId, url: `/api/files/${fileId}` };
  });
  // Photos show in the text, PDFs as a preview of their first page.
  const media = stored
    .map((file) =>
      file.mime === "application/pdf"
        ? `<div data-pdf="${file.url}" data-title="${escaped(file.name)}" data-display="full"><a href="${file.url}">${escaped(file.name)}</a></div>`
        : `<p><img src="${file.url}" alt="${escaped(file.name)}"></p>`,
    )
    .join("");
  const result = await transaction(async () => {
    // Again with the insert: parallel uploads take turns (locks of both).
    if (total) {
      await enforceQuota(page.workspace_id, total);
      await enforceUserStorage(user, total);
    }
    const store = async (ownerId: string) => {
      for (const file of stored) {
        const path = resolve(dir, file.id);
        writeFileSync(path, file.bytes);
        onTransactionRollback(() => unlinkSync(path));
        await publishUpload(file.id);
        await orm.insert(filesTable).values({ id: file.id, page_id: ownerId, name: file.name, mime: file.mime, size: file.bytes.length, created_by: user.id });
        await audit(user.id, "file.upload", ownerId, file.name);
      }
    };
    if (page.kind === "database") {
      await store(page.id);
      const created = capturedRecord.parse(await registeredCommandRunner()(
        writer,
        { action: "capture.record", pageId: page.id, title, text, url: link, ...(!!media && { article: media }) },
        true,
      ));
      const filesField = (await visibleFields(user, page, await fieldsOf(page.id))).find((f) => f.type === "files" && !f.access?.write);
      if (filesField && stored.length) {
        const version = await versionOf(created.rowId);
        await registeredCommandRunner()(writer, { action: "row.update", pageId: page.id, rowId: created.rowId, version, cells: { [filesField.id]: stored.map((f) => f.url) } }, true);
      }
      return { pageId: page.id, rowId: created.rowId, url: url(page.id, created.rowId) };
    }
    const body = text.replace(link, "").trim();
    const pageId = await subPage(writer, page, title, "");
    await store(pageId);
    const html = cleanHtml(textHtml(body) + (link ? `<p><a href="${escaped(link)}">${escaped(link)}</a></p>` : "") + media);
    await setDocument(pageId, html);
    return { pageId, url: url(pageId) };
  }, writer);
  return { ...result, files: stored.map((file) => file.url) };
}

// ---- Tasks and habits ----

async function completeTask(user: Identity, input: z.infer<(typeof actionSchemas)["task.complete"]>) {
  const writer = writerOf(user);
  if (input.source === "doc") {
    if (input.index === undefined || (input.key === undefined && input.text === undefined)) throw new HttpError(400, ct("Ungültige Anfrage.", "Invalid request."));
    const identity = input.key !== undefined ? { key: input.key } : { text: input.text };
    await registeredCommandRunner()(writer, { action: "task.update", pageId: input.pageId, rowId: input.rowId || null, index: input.index, ...identity, checked: input.done });
    return { done: input.done };
  }
  if (!input.rowId) throw new HttpError(400, ct("Ungültige Anfrage.", "Invalid request."));
  const { page, row } = await requireRow(writer, input.pageId, input.rowId, true);
  const raw = (await orm.select({ fields: databasesTable.fields, settings: databasesTable.settings }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1))[0]!;
  const fields: Field[] = JSON.parse(raw.fields);
  const settings: DatabaseSettings | undefined = raw.settings ? JSON.parse(raw.settings) : undefined;
  const rule = doneRule(fields, settings);
  if (!rule || !(await visibleFields(user, page, fields)).includes(rule.field))
    throw new HttpError(400, ct("Diese Datenbank kennt kein „Erledigt“.", "This database has no “done” state."));
  const value =
    rule.field.type === "checkbox"
      ? input.done
      : input.done
        ? rule.values[0]
        : (rule.field.options || []).find((o) => !rule.values.includes(o)) || "";
  if (!input.done) {
    // Open already (reopened elsewhere meanwhile): its state stays.
    // requireRow reads the row as stored: its cells are JSON text.
    const cells = isCellText(row.cells) ? storedCells(row.cells) : row.cells;
    if (!isDone(rule, cells)) return { done: false };
    // Un-ticked: back to the status from before, a repeating record's
    // successor goes and rule and reminders return (modules/database-model/completion-undo.ts).
    // A status that is gone, or that the workflow does not lead back to,
    // gives way to the first open one.
    const from = String(cells[rule.field.id] ?? "");
    const allowed = settings?.workflow?.field === rule.field.id ? settings.workflow.transitions[from] : undefined;
    const usable = (before: string | boolean) =>
      before === true || before === false || ((before === "" || !!rule.field.options?.includes(before)) && (!allowed || allowed.includes(before) || !allowed.includes(String(value))));
    const reopened = await transaction(
      () =>
        undoRecordCompletion(writer, { pageId: page.id, rowId: row.id, field: rule.field.id }, (body) => registeredCommandRunner()(writer, body, true), (before) => (usable(before) ? before : value)),
      writer,
    );
    if (reopened) return { done: false };
  }
  await registeredCommandRunner()(writer, { action: "row.update", pageId: page.id, rowId: row.id, version: row.version, cells: { [rule.field.id]: value } });
  return { done: input.done };
}

async function checkHabit(user: Identity, input: z.infer<(typeof actionSchemas)["habit.check"]>) {
  const writer = writerOf(user);
  const page = await requirePage(writer, input.pageId, true);
  const { fields, checks, dateField, row } = await habitDay(user, page, input.today);
  const field = checks.find((f) => f.id === input.fieldId);
  if (!field || !dateField) throw new HttpError(400, ct("Eigenschaft fehlt.", "Property missing."));
  if (row) {
    const version = await versionOf(row.id);
    await registeredCommandRunner()(writer, { action: "row.update", pageId: page.id, rowId: row.id, version, cells: { [field.id]: input.done } });
    return { rowId: row.id, done: input.done };
  }
  const title = fields[0] && fields[0].type === "text" ? { [fields[0].id]: dayTitle(input.today) } : {};
  const created = createdItem.parse(await registeredCommandRunner()(writer, { action: "row.create", pageId: page.id, cells: { ...title, [dateField.id]: input.today, [field.id]: input.done } }));
  return { rowId: created.id, done: input.done };
}

async function trackJournal(user: Identity, input: z.infer<(typeof actionSchemas)["journal.track"]>) {
  const writer = writerOf(user);
  const { dayId } = journalDay.parse(await registeredCommandRunner()(writer, { action: "journal.roll", pageId: input.journalId, date: input.today, write: true }));
  const entry = journalEntry.parse(await registeredCommandRunner()(writer, { action: "journal.entry", pageId: dayId, entry: { values: { [input.trackerId]: input.value } } }));
  return { dayId, value: entry.values[input.trackerId] ?? null };
}

// ---- Timer and focus ----

async function startTimer(user: Identity, input: z.infer<(typeof actionSchemas)["timer.start"]>) {
  const { entryId } = z.object({ entryId: z.string() }).parse(await registeredCommandRunner()(writerOf(user), { action: "time.start", ...input }));
  // #1107: the new entry's id, so the start page (and any client) can offer
  // "Rückgängig" with time.undoStart like a view or the record does (#1030).
  return { timer: await runningTimer(user), entryId };
}
async function stopTimer(user: Identity) {
  const t = timeEntriesTable;
  const [running] = await orm
    .select({ page_id: t.page_id, row_id: t.row_id, field_id: t.field_id })
    .from(t)
    .where(and(eq(t.user_id, user.id), runningTimeEntries()))
    .orderBy(desc(t.start))
    .limit(1);
  if (running) await registeredCommandRunner()(writerOf(user), { action: "time.stop", pageId: running.page_id, rowId: running.row_id, fieldId: running.field_id });
  // A focus session ends with its timer.
  if (await stopFocusRow(user.id)) await markLiveActivity(user.id, "focus");
  return { timer: null };
}

async function startFocus(user: Identity, input: z.infer<(typeof actionSchemas)["focus.start"]>, now = Date.now()) {
  await finishFocus(user, now);
  const target = input.pageId && input.rowId && input.fieldId ? { pageId: input.pageId, rowId: input.rowId, fieldId: input.fieldId } : null;
  if ((input.pageId || input.rowId || input.fieldId) && !target) throw new HttpError(400, ct("Ungültige Anfrage.", "Invalid request."));
  // Time is recorded like with the timer (one running timer per person).
  if (target) await registeredCommandRunner()(writerOf(user), { action: "time.start", ...target });
  const f = widgetFocusTable;
  await orm
    .insert(f)
    .values({
      user_id: user.id,
      started_at: now,
      focus_ms: input.minutes * 60_000,
      break_ms: input.breakMinutes * 60_000,
      page_id: target?.pageId ?? null,
      row_id: target?.rowId ?? null,
      field_id: target?.fieldId ?? null,
      timer: target ? 1 : 0,
      stopped_at: null,
    })
    .onConflictDoUpdate({
      target: f.user_id,
      set: {
        started_at: sql`excluded.started_at`,
        focus_ms: sql`excluded.focus_ms`,
        break_ms: sql`excluded.break_ms`,
        page_id: sql`excluded.page_id`,
        row_id: sql`excluded.row_id`,
        field_id: sql`excluded.field_id`,
        timer: sql`excluded.timer`,
        stopped_at: null,
      },
    });
  // The focus Live Activity: now, and again when the focus time and the
  // break are over (modules/mobile/live-activity-push.ts).
  const focusEnd = now + input.minutes * 60_000;
  await markLiveActivity(user.id, "focus", [now, focusEnd + 1000, focusEnd + input.breakMinutes * 60_000 + 1000]);
  return await focusState(user, now);
}
async function stopFocus(user: Identity, now = Date.now()) {
  await finishFocus(user, now);
  const focus = await focusRow(user);
  if (focus && !focus.stopped_at) {
    const t = timeEntriesTable;
    const [running] = await orm.select({ row_id: t.row_id }).from(t).where(and(eq(t.user_id, user.id), runningTimeEntries())).limit(1);
    if (focus.timer && running && running.row_id === focus.row_id)
      await registeredCommandRunner()(writerOf(user), { action: "time.stop", pageId: focus.page_id, rowId: focus.row_id, fieldId: focus.field_id });
  }
  // Also ends a running break.
  if (await stopFocusRow(user.id)) await markLiveActivity(user.id, "focus", [now]);
  return await focusState(user, now);
}

// ---- Mentions ----

async function readMention(user: Identity, input: z.infer<(typeof actionSchemas)["mention.read"]>) {
  const n = notificationsTable;
  if (!(await orm.select({ one: sql`1` }).from(n).where(and(eq(n.id, input.notificationId), eq(n.user_id, user.id), eq(n.kind, "mention"))).limit(1)).length)
    throw new HttpError(404, ct("Benachrichtigung nicht gefunden.", "Notification not found."));
  await registeredCommandRunner()(writerOf(user), { action: "notification.mark", notificationId: input.notificationId, read: input.read });
  return { read: input.read };
}
async function readAllMentions(user: Identity) {
  const n = notificationsTable;
  const changed = await changes(
    orm
      .update(n)
      .set({ read_at: new Date().toISOString().replace("T", " ").slice(0, 19) })
      .where(and(eq(n.user_id, user.id), eq(n.kind, "mention"), isNull(n.read_at))),
  );
  return { changed: Number(changed) };
}

// ---- Inbox (#1147) ----

async function readInbox(user: Identity, input: z.infer<(typeof actionSchemas)["inbox.read"]>) {
  const n = notificationsTable;
  const [found] = await orm
    .select({ one: sql`1` })
    .from(n)
    .where(and(eq(n.id, input.id), eq(n.user_id, user.id), isNull(n.push_only)))
    .limit(1);
  if (!found) throw new HttpError(404, ct("Benachrichtigung nicht gefunden.", "Notification not found."));
  await registeredCommandRunner()(writerOf(user), { action: "notification.mark", notificationId: input.id, read: input.read });
  return { read: input.read };
}
const bulkChanged = z.object({ changed: z.number() });
async function readAllInbox(user: Identity, input: z.infer<(typeof actionSchemas)["inbox.readAll"]>) {
  const n = notificationsTable;
  const unread = await orm
    .select({ id: n.id })
    .from(n)
    .where(and(eq(n.user_id, user.id), isNull(n.push_only), isNull(n.read_at), input.filter === "mentions" ? eq(n.kind, "mention") : undefined))
    .limit(5000);
  const ids = unread.map((row) => row.id);
  let changed = 0;
  // As the inbox's "mark read" (notification.bulk, at most 500 at once).
  for (let i = 0; i < ids.length; i += 500)
    changed += bulkChanged.parse(await registeredCommandRunner()(writerOf(user), { action: "notification.bulk", notificationIds: ids.slice(i, i + 500), op: "read" })).changed;
  return { changed };
}

// ---- Deadline done (#1147) ----

// The deadline widget's record or document task, done (or open again) as
// "task.complete" does it.
async function deadlineDone(user: Identity, input: z.infer<(typeof actionSchemas)["deadline.done"]>) {
  if (input.taskKey) {
    const { deadlineTaskIndex } = await import("./mobile-widget-kinds");
    const index = await deadlineTaskIndex(input.pageId, input.rowId, input.taskKey, input.index);
    if (index === null) throw new HttpError(404, ct("Aufgabe nicht gefunden.", "Task not found."));
    return await completeTask(user, { source: "doc", pageId: input.pageId, rowId: input.rowId ?? null, index, key: input.taskKey, done: input.done });
  }
  return await completeTask(user, { source: "row", pageId: input.pageId, rowId: input.rowId, done: input.done });
}

// ---- Meeting notes ----

async function meetingNote(user: Identity, input: z.infer<(typeof actionSchemas)["meeting.note"]>) {
  const writer = writerOf(user);
  const { page } = await requireRow(user, input.pageId, input.rowId);
  const journals = await writableJournals(user, page.workspace_id);
  const journal = input.journalId ? journals.find((j) => j.id === input.journalId) : journals.find((j) => j.created_by === user.id) || journals[0];
  if (!journal) throw new HttpError(404, ct("Kein Journal, in dem die Notiz entstehen kann.", "No journal to create the note in."));
  const { dayId } = journalDay.parse(await registeredCommandRunner()(writer, { action: "journal.roll", pageId: journal.id, date: input.date, write: true }));
  const note = meetingResult.parse(await registeredCommandRunner()(writer, {
    action: "meeting.note",
    pageId: dayId,
    zone: input.zone,
    event: { title: "", start: input.start, end: input.end, timed: input.timed, pageId: page.id, rowId: input.rowId },
  }));
  return { noteId: note.id, existing: note.existing, url: url(note.id) };
}

// ---- Dispatch ----

const actionRequest = z.object({ action: z.enum(widgetActions) }).passthrough();
type WidgetActionResult = {
  ok: true;
  action: (typeof widgetActions)[number];
  pageId?: string;
  rowId?: string;
  url?: string;
  task?: Extract<Awaited<ReturnType<typeof captureText>>, { task: object }>["task"];
  reminder?: string | null;
  file?: string;
  files?: string[];
  transcribed?: boolean | null;
  text?: string;
  done?: boolean;
  dayId?: string;
  value?: Awaited<ReturnType<typeof trackJournal>>["value"];
  timer?: Awaited<ReturnType<typeof runningTimer>>;
  // The started time entry (#1107): the start page's undo stops it.
  entryId?: string;
  focus?: Awaited<ReturnType<typeof focusState>>;
  read?: boolean;
  changed?: number;
  noteId?: string;
  existing?: boolean;
};

export async function widgetAction(
  user: Identity,
  input: Parameters<typeof actionRequest.parse>[0],
  file: UploadFile | null = null,
  files: UploadFile[] = file ? [file] : [],
): Promise<WidgetActionResult> {
  const { action } = actionRequest.parse(input);
  let result;
  switch (action) {
    case "capture.note":
    case "capture.task":
      result = await captureText(user, action, actionSchemas[action].parse(input));
      break;
    case "capture.upload":
      result = await captureUpload(user, actionSchemas[action].parse(input), file);
      break;
    case "capture.share":
      result = await captureShare(user, actionSchemas[action].parse(input), files);
      break;
    case "task.complete":
      result = await completeTask(user, actionSchemas[action].parse(input));
      break;
    case "habit.check":
      result = await checkHabit(user, actionSchemas[action].parse(input));
      break;
    case "journal.track":
      result = await trackJournal(user, actionSchemas[action].parse(input));
      break;
    case "timer.start":
      result = await startTimer(user, actionSchemas[action].parse(input));
      break;
    case "timer.stop":
      actionSchemas[action].parse(input);
      result = await stopTimer(user);
      break;
    case "focus.start":
      result = { focus: await startFocus(user, actionSchemas[action].parse(input)) };
      break;
    case "focus.stop":
      actionSchemas[action].parse(input);
      result = { focus: await stopFocus(user) };
      break;
    case "mention.read":
      result = await readMention(user, actionSchemas[action].parse(input));
      break;
    case "mention.readAll":
      actionSchemas[action].parse(input);
      result = await readAllMentions(user);
      break;
    case "meeting.note":
      result = await meetingNote(user, actionSchemas[action].parse(input));
      break;
    case "inbox.read":
      result = await readInbox(user, actionSchemas[action].parse(input));
      break;
    case "inbox.readAll":
      result = await readAllInbox(user, actionSchemas[action].parse(input));
      break;
    case "deadline.done":
      result = await deadlineDone(user, actionSchemas[action].parse(input));
      break;
  }
  return { ok: true, action, ...result };
}
