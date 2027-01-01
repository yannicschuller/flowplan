// What widgets, Live Activities and Shortcuts of the mobile apps do
// (POST /api/mobile/widgets/action, lib/mobile-widgets.ts). Every action
// goes through the command of the web app where one exists (lib/api.ts
// command()), so permissions, locks, versions, the activity log, webhooks,
// automations and notifications behave exactly as after a click in the
// browser. The device token gets writing rights only for these actions.
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { all, audit, id, one, onTransactionRollback, run, transaction } from "./db";
import { HttpError } from "./auth";
import { command } from "./api";
import { ct } from "./content-locale";
import { doneRule, isDone, writableDueField } from "./database-settings-schema";
import { databaseSettings } from "./database-settings";
import { undoRecordCompletion } from "./completion-undo";
import { cleanHtml, escaped, htmlJson, htmlState } from "./document-server";
import { captureParent, capturesAsPage } from "./library-capture";
import { captureDraft } from "./task-draft-due";
import { rewriteDocument, rewriteSchema } from "./document-rewrite";
import { appendBlocks, appendTask as appendTaskItem, taskItemJson } from "./task-append";
import { indexPageTasks, syncDocTasks } from "./doc-tasks";
import { enforceQuota } from "./instance-ops";
import { pageModule, requireModule } from "./instance-modules";
import { dayTitle } from "./journal";
import { recordPageEdit } from "./page-activity";
import { requirePage } from "./permissions";
import { ensureRowDocument, requireRow } from "./row-documents";
import { transcribe, transcriptionEnabled } from "./transcribe";
import { sanitizeFileName, stripLocation, verifiedMime } from "./upload-safety";
import { enforceUserStorage, maxUploadMbFor } from "./user-limits";
import { visibleFields } from "./field-access";
import { allDayRange } from "./capture-parse";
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
import type { Field, Identity, Page, Row } from "./types";
import type { DatabaseSettings } from "./database-settings-schema";
import { actionSchemas, widgetActions } from "./mobile-widget-schema";
import { markLiveActivity } from "./live-activity-queue";
import { publishUpload } from "./storage";

export { actionSchemas, widgetActions, type WidgetAction } from "./mobile-widget-schema";
const url = (pageId: string, rowId?: string | null) => `/#page=${pageId}${rowId ? `&row=${rowId}` : ""}`;
const rank: Record<string, number> = { viewer: 1, editor: 2, owner: 3 };
const fieldsOf = async (pageId: string) => JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]") as Field[];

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

// A sub page of a document with the given content (inside a transaction);
// for a book of a library in its chapter for captures (#2071).
export async function subPage(writer: Identity, into: Page, title: string, html: string) {
  const target = await captureParent(writer, into);
  const created = (await command(
    writer,
    { action: "page.create", workspaceId: target.workspace_id, spaceId: target.space_id, parentId: target.id, title: title.slice(0, 300), kind: "document" },
    true,
  )) as { id: string };
  if (html) {
    const safe = cleanHtml(html);
    await run("UPDATE documents SET html=?,state=? WHERE page_id=?", safe, htmlState(safe), created.id);
    await indexPageTasks(created.id, false);
  }
  return created.id;
}

// A task at the end of a document, as if typed there: into the task list
// the document ends with, else a new one (#1111, lib/task-append.ts).
// `row`: the document of this entry of the database (#1930).
async function appendTask(writer: Identity, page: Page, text: string, due?: string, notes?: string, row?: Row) {
  const item = taskItemJson(text ? [{ type: "text", text }] : [], { due, notes });
  if (row) await ensureRowDocument(row);
  const result = (await rewriteDocument(page.id, row?.id ?? null, writer.id, (doc) => appendTaskItem(doc, rewriteSchema(), item)))!;
  await syncDocTasks(writer, page, row?.id ?? null, result.ydoc);
  await recordPageEdit(writer, page.id);
  await audit(writer.id, "task.create", page.id);
  return result.publish;
}
// The page a captured task is added to: the target, or for a book or chapter
// of a library a new page named like the task (#2071).
async function taskPage(writer: Identity, page: Page, title: string) {
  return page.kind === "document" && (await capturesAsPage(writer, page)) ? await requirePage(writer, await subPage(writer, page, title, ""), true) : page;
}
// Text and media at the end of an entry's document (#1930).
async function appendToEntry(writer: Identity, page: Page, row: Row, html: string) {
  await ensureRowDocument(row);
  const schema = rewriteSchema();
  const nodes = ((htmlJson(cleanHtml(html)) as { content?: Record<string, unknown>[] }).content || []).map((node) => schema.nodeFromJSON(node));
  const result = await rewriteDocument(page.id, row.id, writer.id, (doc) => appendBlocks(doc, nodes).doc);
  await recordPageEdit(writer, page.id);
  return result?.publish ?? (() => {});
}

async function captureText(user: Identity, action: "capture.note" | "capture.task", input: z.infer<(typeof actionSchemas)["capture.note"]>) {
  const writer = writerOf(user);
  const { page } = await captureTarget(user, input.targetId);
  const row = input.rowId ? await entryRow(user, input.targetId, input.rowId) : undefined;
  // The shorthand of the title (flowplan#1042): into a database, or a task
  // into a document; a note into a document stays a sub page as typed.
  if (input.parse && input.today && ((page.kind === "database" && !row) || action === "capture.task")) {
    const { captureWithShorthand } = await import("./personal-tasks");
    const afterCommit: (() => unknown)[] = [];
    const added = await transaction(
      async () =>
        await captureWithShorthand(writer, row ? page : await taskPage(writer, page, captureDraft(input.title, { today: input.today!, locale: input.locale, zone: input.zone }).title || input.title), { text: input.title, body: input.text, today: input.today!, locale: input.locale, zone: input.zone, ...(input.due ? { due: input.due } : {}), ...(input.fields ? { fields: input.fields } : {}), ...(input.templateId !== undefined ? { templateId: input.templateId } : {}) }, afterCommit, row),
      writer,
    );
    for (const done of afterCommit) done();
    return { pageId: added.pageId, ...(added.rowId ? { rowId: added.rowId } : {}), url: url(added.pageId, added.rowId), task: added.task, ...("reminder" in added ? { reminder: added.reminder } : {}), ...(added.skipped?.length ? { skipped: added.skipped } : {}) };
  }
  if (row && action === "capture.note") {
    let publish: () => void = () => {};
    await transaction(async () => {
      publish = await appendToEntry(writer, page, row, textHtml([input.title, input.text || ""].join("\n\n")));
    }, writer);
    publish();
    return { pageId: page.id, rowId: row.id, url: url(page.id, row.id) };
  }
  if (page.kind === "database" && !row) {
    return await transaction(async () => {
      const created = (await command(writer, { action: "capture.record", pageId: page.id, title: input.title, text: input.text || "", ...(input.fields ? { fields: input.fields, timeZone: input.zone } : {}), ...(input.templateId !== undefined ? { templateId: input.templateId } : {}) }, true)) as { rowId: string; skipped?: string[] };
      const due = input.due ? (await dueField(user, page)) : undefined;
      if (input.due && due && !input.fields?.[due.id]) {
        const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", created.rowId))!.version;
        // The other end of a range the same day: an all-day item (#1038).
        const { captureProperties } = await import("./desktop-capture");
        const cells = allDayRange(await captureProperties(user, page), { [due.id]: input.due });
        await command(writer, { action: "row.update", pageId: page.id, rowId: created.rowId, version, cells }, true);
      }
      return { pageId: page.id, rowId: created.rowId, url: url(page.id, created.rowId), ...(created.skipped?.length ? { skipped: created.skipped } : {}) };
    }, writer);
  }
  if (action === "capture.task") {
    // More text stays with the task, below its line.
    await requirePage(writer, page.id, true);
    let publish: () => void = () => {};
    let into = page;
    await transaction(async () => {
      if (!row) into = await taskPage(writer, page, input.title);
      publish = await appendTask(writer, into, input.title.replace(/\s+/g, " ").slice(0, 500), input.due, input.text, row);
    }, writer);
    publish();
    return { pageId: into.id, ...(row ? { rowId: row.id } : {}), url: url(into.id, row?.id) };
  }
  const pageId = await transaction(async () => await subPage(writer, page, input.title, textHtml(input.text || "")), writer);
  return { pageId, url: url(pageId) };
}

// The entry a capture names (#1930, lib/capture-entries.ts), with its rights.
async function entryRow(user: Identity, pageId: string, rowId: string) {
  const { captureEntry } = await import("./capture-entries");
  return (await captureEntry(user, pageId, rowId)).row;
}

export type UploadFile = { name: string; type: string; bytes: Buffer };
async function captureUpload(user: Identity, input: z.infer<(typeof actionSchemas)["capture.upload"]>, file: UploadFile | null) {
  if (!file || !file.bytes.length) throw new HttpError(400, ct("Datei fehlt.", "File missing."));
  const writer = writerOf(user);
  const { page } = await captureTarget(user, input.targetId);
  const row = input.rowId ? await entryRow(user, input.targetId, input.rowId) : undefined;
  let publish: () => void = () => {};
  const maxMb = await maxUploadMbFor(user);
  if (file.bytes.length > maxMb * 1024 * 1024) throw new HttpError(413, ct(`Maximal ${maxMb} MB pro Datei.`, `At most ${maxMb} MB per file.`));
  const mime = verifiedMime(file.type, file.bytes);
  if (input.type === "photo" ? !/^image\/(png|jpeg|gif|webp|avif|heic|heif)$/.test(mime) : !/^audio\//.test(mime))
    throw new HttpError(400, input.type === "photo" ? ct("Bitte ein Foto senden.", "Please send a photo.") : ct("Bitte eine Sprachnotiz senden.", "Please send a voice memo."));
  await enforceQuota(page.workspace_id, file.bytes.length);
  await enforceUserStorage(user, file.bytes.length);
  const content = stripLocation(file.bytes, mime);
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
      await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fileId, ownerId, name, mime, content.length, user.id);
      await audit(user.id, "file.upload", ownerId, name);
    };
    if (row) {
      await store(page.id);
      publish = await appendToEntry(writer, page, row, `${input.title ? textHtml(input.title) : ""}${media}${textHtml(transcript)}`);
      return { pageId: page.id, rowId: row.id, url: url(page.id, row.id) };
    }
    if (page.kind === "database") {
      // Files of records belong to their database (like e-mail capture).
      await store(page.id);
      const created = (await command(writer, { action: "capture.record", pageId: page.id, title, text: transcript, article: media }, true)) as { rowId: string };
      const filesField = (await visibleFields(user, page, await fieldsOf(page.id))).find((f) => f.type === "files" && !f.access?.write);
      if (filesField) {
        const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", created.rowId))!.version;
        await command(writer, { action: "row.update", pageId: page.id, rowId: created.rowId, version, cells: { [filesField.id]: [fileUrl] } }, true);
      }
      return { pageId: page.id, rowId: created.rowId, url: url(page.id, created.rowId) };
    }
    const pageId = await subPage(writer, page, title, "");
    await store(pageId);
    const html = cleanHtml(media + textHtml(transcript));
    await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
    return { pageId, url: url(pageId) };
  }, writer);
  publish();
  return { ...result, file: fileUrl, transcribed, ...(transcript ? { text: transcript.slice(0, 500) } : {}) };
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
        await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", file.id, ownerId, file.name, file.mime, file.bytes.length, user.id);
        await audit(user.id, "file.upload", ownerId, file.name);
      }
    };
    if (page.kind === "database") {
      await store(page.id);
      const created = (await command(
        writer,
        { action: "capture.record", pageId: page.id, title, text, url: link, ...(media ? { article: media } : {}) },
        true,
      )) as { rowId: string };
      const filesField = (await visibleFields(user, page, await fieldsOf(page.id))).find((f) => f.type === "files" && !f.access?.write);
      if (filesField && stored.length) {
        const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", created.rowId))!.version;
        await command(writer, { action: "row.update", pageId: page.id, rowId: created.rowId, version, cells: { [filesField.id]: stored.map((f) => f.url) } }, true);
      }
      return { pageId: page.id, rowId: created.rowId, url: url(page.id, created.rowId) };
    }
    const body = text.replace(link, "").trim();
    const pageId = await subPage(writer, page, title, "");
    await store(pageId);
    const html = cleanHtml(textHtml(body) + (link ? `<p><a href="${escaped(link)}">${escaped(link)}</a></p>` : "") + media);
    await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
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
    await command(writer, { action: "task.update", pageId: input.pageId, rowId: input.rowId || null, index: input.index, ...identity, checked: input.done });
    return { done: input.done };
  }
  if (!input.rowId) throw new HttpError(400, ct("Ungültige Anfrage.", "Invalid request."));
  const { page, row } = await requireRow(writer, input.pageId, input.rowId, true);
  const raw = (await one<{ fields: string; settings: string | null }>("SELECT fields,settings FROM databases WHERE page_id=?", page.id))!;
  const fields = JSON.parse(raw.fields) as Field[];
  const settings = raw.settings ? (JSON.parse(raw.settings) as DatabaseSettings) : undefined;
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
    const cells = (typeof row.cells === "string" ? JSON.parse(row.cells) : row.cells) as Record<string, unknown>;
    if (!isDone(rule, cells)) return { done: false };
    // Un-ticked: back to the status from before, a repeating record's
    // successor goes and rule and reminders return (lib/completion-undo.ts).
    // A status that is gone, or that the workflow does not lead back to,
    // gives way to the first open one.
    const from = String(cells[rule.field.id] ?? "");
    const allowed = settings?.workflow?.field === rule.field.id ? settings.workflow.transitions[from] : undefined;
    const usable = (before: string | boolean) =>
      typeof before === "boolean" || ((before === "" || !!rule.field.options?.includes(before)) && (!allowed || allowed.includes(before) || !allowed.includes(String(value))));
    const reopened = await transaction(
      () =>
        undoRecordCompletion(writer, { pageId: page.id, rowId: row.id, field: rule.field.id }, (body) => command(writer, body, true), (before) => (usable(before) ? before : value)),
      writer,
    );
    if (reopened) return { done: false };
  }
  await command(writer, { action: "row.update", pageId: page.id, rowId: row.id, version: row.version, cells: { [rule.field.id]: value } });
  return { done: input.done };
}

async function checkHabit(user: Identity, input: z.infer<(typeof actionSchemas)["habit.check"]>) {
  const writer = writerOf(user);
  const page = await requirePage(writer, input.pageId, true);
  const { fields, checks, dateField, row } = await habitDay(user, page, input.today);
  const field = checks.find((f) => f.id === input.fieldId);
  if (!field || !dateField) throw new HttpError(400, ct("Eigenschaft fehlt.", "Property missing."));
  if (row) {
    const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row.id))!.version;
    await command(writer, { action: "row.update", pageId: page.id, rowId: row.id, version, cells: { [field.id]: input.done } });
    return { rowId: row.id, done: input.done };
  }
  const title = fields[0] && fields[0].type === "text" ? { [fields[0].id]: dayTitle(input.today) } : {};
  const created = (await command(writer, { action: "row.create", pageId: page.id, cells: { ...title, [dateField.id]: input.today, [field.id]: input.done } })) as { id: string };
  return { rowId: created.id, done: input.done };
}

async function trackJournal(user: Identity, input: z.infer<(typeof actionSchemas)["journal.track"]>) {
  const writer = writerOf(user);
  const { dayId } = (await command(writer, { action: "journal.roll", pageId: input.journalId, date: input.today, write: true })) as { dayId: string };
  const entry = (await command(writer, { action: "journal.entry", pageId: dayId, entry: { values: { [input.trackerId]: input.value } } })) as { values: Record<string, unknown> };
  return { dayId, value: entry.values[input.trackerId] ?? null };
}

// ---- Timer and focus ----

async function startTimer(user: Identity, input: z.infer<(typeof actionSchemas)["timer.start"]>) {
  const { entryId } = (await command(writerOf(user), { action: "time.start", ...input })) as { entryId: string };
  // #1107: the new entry's id, so the start page (and any client) can offer
  // "Rückgängig" with time.undoStart like a view or the record does (#1030).
  return { timer: await runningTimer(user), entryId };
}
async function stopTimer(user: Identity) {
  const running = await one<{ page_id: string; row_id: string; field_id: string }>(
    `SELECT page_id,row_id,field_id FROM time_entries WHERE user_id=? AND "end" IS NULL ORDER BY start DESC LIMIT 1`,
    user.id,
  );
  if (running) await command(writerOf(user), { action: "time.stop", pageId: running.page_id, rowId: running.row_id, fieldId: running.field_id });
  // A focus session ends with its timer.
  if ((await run("DELETE FROM widget_focus WHERE user_id=?", user.id)).changes) await markLiveActivity(user.id, "focus");
  return { timer: null };
}

async function startFocus(user: Identity, input: z.infer<(typeof actionSchemas)["focus.start"]>, now = Date.now()) {
  await finishFocus(user, now);
  const target = input.pageId && input.rowId && input.fieldId ? { pageId: input.pageId, rowId: input.rowId, fieldId: input.fieldId } : null;
  if ((input.pageId || input.rowId || input.fieldId) && !target) throw new HttpError(400, ct("Ungültige Anfrage.", "Invalid request."));
  // Time is recorded like with the timer (one running timer per person).
  if (target) await command(writerOf(user), { action: "time.start", ...target });
  await run(
    `INSERT INTO widget_focus(user_id,started_at,focus_ms,break_ms,page_id,row_id,field_id,timer,stopped_at) VALUES(?,?,?,?,?,?,?,?,NULL)
     ON CONFLICT(user_id) DO UPDATE SET started_at=excluded.started_at,focus_ms=excluded.focus_ms,break_ms=excluded.break_ms,
       page_id=excluded.page_id,row_id=excluded.row_id,field_id=excluded.field_id,timer=excluded.timer,stopped_at=NULL`,
    user.id,
    now,
    input.minutes * 60_000,
    input.breakMinutes * 60_000,
    target?.pageId ?? null,
    target?.rowId ?? null,
    target?.fieldId ?? null,
    target ? 1 : 0,
  );
  // The focus Live Activity: now, and again when the focus time and the
  // break are over (lib/live-activity-push.ts).
  const focusEnd = now + input.minutes * 60_000;
  await markLiveActivity(user.id, "focus", [now, focusEnd + 1000, focusEnd + input.breakMinutes * 60_000 + 1000]);
  return await focusState(user, now);
}
async function stopFocus(user: Identity, now = Date.now()) {
  await finishFocus(user, now);
  const focus = await focusRow(user);
  if (focus && !focus.stopped_at) {
    const running = await one<{ row_id: string }>(`SELECT row_id FROM time_entries WHERE user_id=? AND "end" IS NULL`, user.id);
    if (focus.timer && running && running.row_id === focus.row_id)
      await command(writerOf(user), { action: "time.stop", pageId: focus.page_id, rowId: focus.row_id, fieldId: focus.field_id });
  }
  // Also ends a running break.
  if ((await run("DELETE FROM widget_focus WHERE user_id=?", user.id)).changes) await markLiveActivity(user.id, "focus", [now]);
  return await focusState(user, now);
}

// ---- Mentions ----

async function readMention(user: Identity, input: z.infer<(typeof actionSchemas)["mention.read"]>) {
  if (!(await one("SELECT 1 FROM notifications WHERE id=? AND user_id=? AND kind='mention'", input.notificationId, user.id)))
    throw new HttpError(404, ct("Benachrichtigung nicht gefunden.", "Notification not found."));
  await command(writerOf(user), { action: "notification.mark", notificationId: input.notificationId, read: input.read });
  return { read: input.read };
}
async function readAllMentions(user: Identity) {
  const changed = (await run(
    "UPDATE notifications SET read_at=? WHERE user_id=? AND kind='mention' AND read_at IS NULL",
    new Date().toISOString().replace("T", " ").slice(0, 19),
    user.id,
  )).changes;
  return { changed: Number(changed) };
}

// ---- Inbox (#1147) ----

async function readInbox(user: Identity, input: z.infer<(typeof actionSchemas)["inbox.read"]>) {
  if (!(await one("SELECT 1 FROM notifications WHERE id=? AND user_id=? AND push_only IS NULL", input.id, user.id)))
    throw new HttpError(404, ct("Benachrichtigung nicht gefunden.", "Notification not found."));
  await command(writerOf(user), { action: "notification.mark", notificationId: input.id, read: input.read });
  return { read: input.read };
}
async function readAllInbox(user: Identity, input: z.infer<(typeof actionSchemas)["inbox.readAll"]>) {
  const { inboxFilter } = await import("./mobile-widget-kinds");
  const ids = (await all<{ id: string }>(`SELECT id FROM notifications WHERE user_id=? AND push_only IS NULL AND read_at IS NULL${inboxFilter(input.filter)} LIMIT 5000`, user.id)).map((n) => n.id);
  let changed = 0;
  // As the inbox's "mark read" (notification.bulk, at most 500 at once).
  for (let i = 0; i < ids.length; i += 500)
    changed += Number(((await command(writerOf(user), { action: "notification.bulk", notificationIds: ids.slice(i, i + 500), op: "read" })) as { changed: number }).changed);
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
  const { dayId } = (await command(writer, { action: "journal.roll", pageId: journal.id, date: input.date, write: true })) as { dayId: string };
  const note = (await command(writer, {
    action: "meeting.note",
    pageId: dayId,
    zone: input.zone,
    event: { title: "", start: input.start, end: input.end, timed: input.timed, pageId: page.id, rowId: input.rowId },
  })) as { id: string; existing: boolean };
  return { noteId: note.id, existing: note.existing, url: url(note.id) };
}

// ---- Dispatch ----

export async function widgetAction(
  user: Identity,
  input: unknown,
  file: UploadFile | null = null,
  files: UploadFile[] = file ? [file] : [],
): Promise<Record<string, unknown>> {
  const { action } = z.object({ action: z.enum(widgetActions) }).passthrough().parse(input);
  const body = actionSchemas[action].parse(input) as never;
  let result: Record<string, unknown>;
  switch (action) {
    case "capture.note":
    case "capture.task":
      result = await captureText(user, action, body);
      break;
    case "capture.upload":
      result = await captureUpload(user, body, file);
      break;
    case "capture.share":
      result = await captureShare(user, body, files);
      break;
    case "task.complete":
      result = await completeTask(user, body);
      break;
    case "habit.check":
      result = await checkHabit(user, body);
      break;
    case "journal.track":
      result = await trackJournal(user, body);
      break;
    case "timer.start":
      result = await startTimer(user, body);
      break;
    case "timer.stop":
      result = await stopTimer(user);
      break;
    case "focus.start":
      result = { focus: await startFocus(user, body) };
      break;
    case "focus.stop":
      result = { focus: await stopFocus(user) };
      break;
    case "mention.read":
      result = await readMention(user, body);
      break;
    case "mention.readAll":
      result = await readAllMentions(user);
      break;
    case "meeting.note":
      result = await meetingNote(user, body);
      break;
    case "inbox.read":
      result = await readInbox(user, body);
      break;
    case "inbox.readAll":
      result = await readAllInbox(user, body);
      break;
    case "deadline.done":
      result = await deadlineDone(user, body);
      break;
  }
  return { ok: true, action, ...result };
}
