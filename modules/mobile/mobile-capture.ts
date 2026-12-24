// Capture from the mobile apps beyond the widgets (flowplan-app), with the
// device token like modules/mobile/mobile-widgets.ts:
//
//   GET  /api/mobile/capture/targets    where shared things can go: the inbox
//                                       (the person's capture database), every
//                                       database and document they may add to and
//                                       (`spaces`, #569) the spaces they may make
//                                       pages in
//   POST /api/mobile/capture/save       text, a link and images or PDFs (iOS share
//                                       extension, document scanner) as a record,
//                                       a sub page, or appended to a page; with
//                                       place "pages" every file as a page of its
//                                       own in a space (modules/databases/file-pages.ts)
//   GET  /api/mobile/capture/spotlight  pages and open tasks for the phone's own
//                                       search (iOS Spotlight)
//   POST /api/mobile/capture/parse      the shorthand of a title as the capture
//                                       sheet's 📅/🔁/🔔 chips (flowplan#1042,
//                                       modules/tasks/task-draft-due.ts captureDraft) and,
//                                       with its target, #tag/@person/!priority/
//                                       >record (#1034); nothing is saved
//
// Saving goes through the web app's commands (capture.record, page.create)
// and the same target checks as the capture widget (captureTarget). Text
// the phone recognised in a scan is stored as the PDF's extracted text, so
// the search finds it without the server's own OCR.
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import type { JSONContent } from "@tiptap/core";
import { isOneOf } from "@/modules/shared/is-one-of";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { and, asc, eq, sql } from "drizzle-orm";
import { all, audit, id, onTransactionRollback, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { captureTargetsTable } from "@/modules/platform/db-schema/capture-targets";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { filesTable } from "@/modules/platform/db-schema/files";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { fileTextsTable } from "@/modules/files/db-schema/file-texts";
import { HttpError } from "@/modules/platform/http-error";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { ct } from "@/modules/platform/content-locale";
import { cleanHtml, escaped } from "@/modules/document-model/document-server";
import { rewriteDocument, rewriteSchema } from "@/modules/document-model/document-rewrite";
import { openTasksEverywhere } from "@/modules/tasks/doc-tasks";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { captureTarget, subPage, type UploadFile } from "./mobile-widget-actions";
import { captureTargetList, myRecordTasks, pageAccess, writerOf } from "./mobile-widgets";
import { recordPageEdit } from "@/modules/documents/page-activity";
import { pageLocationHash } from "@/modules/ui/page-location";
import { MAX_PDF_TEXT } from "@/modules/files/pdf-text";
import { pageRole } from "@/modules/workspaces/permissions";
import { ensureRowDocument } from "@/modules/document-model/row-document";
import { requireRow } from "@/modules/record-access/require-row";
import { sanitizeFileName, stripLocation, uploadMime, verifiedMime } from "@/modules/files/upload-safety";
import { createFilePage, filePagePlace, filePageSpaces, type FilePage } from "@/modules/databases/file-pages";
import { enforceUserStorage, maxUploadMbFor } from "@/modules/admin/user-limits";
import type { Field, Identity, Page } from "@/modules/shared/types";
import { filterAsync } from "@/modules/shared/each-async";
import { captureDraft, draftShorthandText, type CaptureDraftChip } from "@/modules/tasks/task-draft-due";
import { publishUpload } from "@/modules/platform/storage";

export const MAX_CAPTURE_FILES = 10;
export const MAX_SPOTLIGHT_PAGES = 500;
export const MAX_SPOTLIGHT_TASKS = 200;
const IMAGE = /^image\/(png|jpeg|gif|webp|avif|heic|heif)$/;
const rank = { viewer: 1, editor: 2, owner: 3 } satisfies Record<string, number>;
const url = (pageId: string, rowId?: string | null) => `/${pageLocationHash({ pageId, ...(!!rowId && { rowId }) })}`;
const fieldsOf = async (pageId: string): Promise<Field[]> =>
  JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]?.fields || "[]");

// ---- Targets ----

// The inbox: the person's capture database (the first one they set, like
// the capture widget without a target), while they may still add to it.
export async function inboxTarget(user: Identity) {
  const c = captureTargetsTable;
  for (const { page_id } of await orm.select({ page_id: c.page_id }).from(c).where(eq(c.user_id, user.id)).orderBy(asc(c.seq))) {
    const access = await pageAccess(user, page_id);
    if (!access || access.locked || access.encrypted || access.page.locked || access.page.kind !== "database" || rank[access.role] < 2) continue;
    return { id: access.page.id, name: access.page.title || ct("Ohne Titel", "Untitled"), icon: access.page.icon, kind: access.page.kind };
  }
  return null;
}

// `spaces` is new with #569: apps offer "as pages in a space" only when
// the instance lists them (older instances refuse place "pages").
export async function captureTargets(user: Identity) {
  return {
    inbox: await inboxTarget(user),
    targets: await captureTargetList(user),
    spaces: await filePageSpaces(writerOf(user)),
    maxFiles: MAX_CAPTURE_FILES,
    maxUploadMb: await maxUploadMbFor(user),
  };
}

// ---- Saving ----

// Multipart fields arrive as text: "1"/"true" are on.
const flag = z.union([z.boolean(), z.string().transform((v) => v === "1" || v === "true")]);
export const captureSaveSchema = z.object({
  // A page or database, or "inbox" (the capture database).
  targetId: z.union([z.uuid(), z.literal("inbox")]).default("inbox"),
  // A record of the target database: appended to its document.
  rowId: z.uuid().optional(),
  // Into a document: a new sub page (shares) or at the end of the page
  // (scans); "pages": every file a page of its own in the space `spaceId`,
  // below the page `parentId` or at its top level (#569, modules/databases/file-pages.ts).
  place: z.enum(["subpage", "append", "pages"]).default("subpage"),
  spaceId: z.uuid().optional(),
  parentId: z.uuid().optional(),
  title: z.string().trim().max(300).optional(),
  text: z.string().max(20_000).optional(),
  url: z.string().trim().max(2000).optional(),
  // Text the phone recognised in a scanned PDF (stored as its search text).
  recognized: z.string().max(MAX_PDF_TEXT).optional(),
  scan: flag.default(false),
});

export type Prepared = { id: string; name: string; mime: string; content: Buffer; url: string; pdf: boolean; audio?: boolean };
const AUDIO = /^audio\/(webm|ogg|mp4|mpeg|aac|wav|x-wav|x-m4a|m4a)$/;

// Checked files: images and PDFs (and, for the desktop app's voice notes,
// recordings): the type from the content, photos without their location.
export async function prepareCaptureFiles(user: Identity, files: UploadFile[], options: { audio?: boolean } = {}): Promise<Prepared[]> {
  if (files.length > MAX_CAPTURE_FILES) throw new HttpError(413, ct(`Höchstens ${MAX_CAPTURE_FILES} Dateien auf einmal.`, `At most ${MAX_CAPTURE_FILES} files at once.`));
  const maxMb = await maxUploadMbFor(user);
  return files.map((file, index) => {
    if (!file.bytes.length) throw new HttpError(400, ct("Datei fehlt.", "File missing."));
    if (file.bytes.length > maxMb * 1024 * 1024) throw new HttpError(413, ct(`Maximal ${maxMb} MB pro Datei.`, `At most ${maxMb} MB per file.`));
    const claimed = (file.type || "").split(";")[0].trim().toLowerCase();
    // Recordings: the browser's own type (MediaRecorder), checked by its start.
    if (options.audio && AUDIO.test(claimed) && audioLooksRight(file.bytes)) {
      const fileId = id();
      return { id: fileId, name: sanitizeFileName(file.name || "sprachnotiz.webm"), mime: claimed, content: file.bytes, url: `/api/files/${fileId}`, pdf: false, audio: true };
    }
    const mime = verifiedMime(file.type, file.bytes);
    const pdf = mime === "application/pdf";
    if (!pdf && !IMAGE.test(mime))
      throw new HttpError(400, options.audio ? ct("Nur Bilder, PDFs und Sprachnotizen können erfasst werden.", "Only images, PDFs and voice notes can be captured.") : ct("Nur Bilder und PDFs können geteilt werden.", "Only images and PDFs can be shared."));
    const fileId = id();
    return {
      id: fileId,
      name: sanitizeFileName(file.name || (pdf ? `scan-${index + 1}.pdf` : `bild-${index + 1}.jpg`)),
      mime,
      content: pdf ? file.bytes : stripLocation(file.bytes, mime),
      url: `/api/files/${fileId}`,
      pdf,
    };
  });
}
// WebM/Matroska, Ogg, MP4/M4A, MP3 (ID3 or a frame), WAV.
function audioLooksRight(bytes: Buffer) {
  const head = bytes.subarray(0, 12);
  if (head.readUInt32BE(0) === 0x1a45dfa3) return true;
  const ascii = head.toString("latin1");
  return ascii.startsWith("OggS") || ascii.slice(4, 8) === "ftyp" || ascii.startsWith("ID3") || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) || (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WAVE");
}

// The link of a share: the url field, else the first link in the text.
function sharedLink(input: z.infer<typeof captureSaveSchema>) {
  const link = input.url || input.text?.match(/https?:\/\/\S+/)?.[0] || "";
  return /^https?:\/\/\S+$/i.test(link) ? link : "";
}
const paragraphs = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
export const mediaHtml = (files: Prepared[]) =>
  files
    .map((f) =>
      f.audio
        ? `<audio src="${f.url}" controls></audio>`
        : f.pdf
          ? `<div data-pdf="${f.url}" data-title="${escaped(f.name)}" data-display="full"></div>`
          : `<p><img src="${f.url}" alt="${escaped(f.name)}"></p>`,
    )
    .join("");

// The same content as nodes, for appending to a stored document.
export function contentNodes(text: string, link: string, files: Prepared[]): PMNode[] {
  const schema = rewriteSchema();
  const nodes: JSONContent[] = paragraphs(text).map((p) => ({
    type: "paragraph",
    content: p.split("\n").flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]),
  }));
  if (link) nodes.push({ type: "paragraph", content: [{ type: "text", text: link, marks: [{ type: "link", attrs: { href: link } }] }] });
  for (const f of files)
    nodes.push(
      f.audio
        ? { type: "media", attrs: { src: f.url, kind: "audio", title: f.name } }
        : f.pdf
          ? { type: "media", attrs: { src: f.url, kind: "pdf", title: f.name } }
          : { type: "image", attrs: { src: f.url, alt: f.name } },
    );
  return nodes.map((node) => schema.nodeFromJSON(node));
}

function titleOf(input: z.infer<typeof captureSaveSchema>, text: string, link: string, files: Prepared[]) {
  if (input.title) return input.title.slice(0, 300);
  const line = text.split("\n").find((l) => l.trim())?.trim().slice(0, 120);
  if (line) return line;
  if (link) return new URL(link).hostname;
  if (input.scan) return ct("Scan", "Scan");
  if (files[0]) return files[0].name.replace(/\.[a-z0-9]+$/i, "");
  return ct("Geteilt", "Shared");
}

// Writes checked files to the uploads and registers them with their page
// (inside the transaction: a rollback removes them again).
export async function storeCaptureFiles(user: Identity, prepared: Prepared[], ownerId: string, recognized = "") {
  if (!prepared.length) return;
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
  mkdirSync(dir, { recursive: true });
  let textStored = false;
  for (const file of prepared) {
    const path = resolve(dir, file.id);
    writeFileSync(path, file.content);
    onTransactionRollback(() => unlinkSync(path));
    await publishUpload(file.id);
    await orm.insert(filesTable).values({ id: file.id, page_id: ownerId, name: file.name, mime: file.mime, size: file.content.length, created_by: user.id });
    await audit(user.id, "file.upload", ownerId, file.name);
    // The scan's text, recognised on the phone: the search finds it at
    // once, and the server's extraction skips the file.
    if (file.pdf && recognized && !textStored) {
      // A replacement, as INSERT OR REPLACE was: the insert queues the file
      // for the search (trigger search_file_text), an upsert's update would not.
      await orm.delete(fileTextsTable).where(eq(fileTextsTable.file_id, file.id));
      await orm.insert(fileTextsTable).values({ file_id: file.id, text: recognized.slice(0, MAX_PDF_TEXT), status: "device-ocr" });
      textStored = true;
    }
  }
}

const capturedRecord = z.object({ rowId: z.string() });
export async function saveCapture(user: Identity, raw: Parameters<typeof captureSaveSchema.parse>[0], files: UploadFile[] = []) {
  const input = captureSaveSchema.parse(raw);
  const writer = writerOf(user);
  if (input.place === "pages") return await saveFilePages(writer, input, files);
  const targetId = input.targetId === "inbox" ? (await inboxTarget(user))?.id : input.targetId;
  if (!targetId) throw new HttpError(409, ct("Kein Eingang festgelegt. Bitte wähle, wohin.", "No inbox set. Please choose where to save."));
  const { page } = await captureTarget(user, targetId);
  const prepared = await prepareCaptureFiles(user, files);
  const link = sharedLink(input);
  const text = (input.text || "").replace(link, "").trim();
  if (!prepared.length && !text && !link && !input.title)
    throw new HttpError(400, ct("Nichts zum Speichern.", "Nothing to save."));
  const size = prepared.reduce((sum, f) => sum + f.content.length, 0);
  if (size) {
    await enforceQuota(page.workspace_id, size);
    await enforceUserStorage(user, size);
  }
  const title = titleOf(input, text, link, prepared);
  const recognized = input.recognized?.trim() || "";
  // Files of records belong to their database (like e-mail capture).
  const store = async (ownerId: string) => await storeCaptureFiles(user, prepared, ownerId, recognized);
  let publish: () => void = () => {};
  const result = await transaction(async () => {
    // Again with the insert: parallel uploads take turns (locks of both).
    if (size) {
      await enforceQuota(page.workspace_id, size);
      await enforceUserStorage(user, size);
    }
    const append = async (pageId: string, rowId: string | null) => {
      const nodes = contentNodes(text, link, prepared);
      const changed = await rewriteDocument(pageId, rowId, writer.id, (doc) => doc.type.create(doc.attrs, doc.content.append(Fragment.fromArray(nodes)), doc.marks));
      if (changed) publish = changed.publish;
      await recordPageEdit(writer, pageId);
    };
    if (page.kind === "database" && input.rowId) {
      const { row } = await requireRow(writer, page.id, input.rowId, true);
      await ensureRowDocument(row);
      await store(page.id);
      await append(page.id, row.id);
      return { pageId: page.id, rowId: row.id, url: url(page.id, row.id) };
    }
    if (page.kind === "database") {
      await store(page.id);
      const result = await registeredCommandRunner()(
        writer,
        { action: "capture.record", pageId: page.id, title, text, url: link || undefined, article: mediaHtml(prepared) || undefined },
        true,
      );
      const created = capturedRecord.parse(result);
      const filesField = (await visibleFields(user, page, await fieldsOf(page.id))).find((f) => f.type === "files" && !f.access?.write);
      if (filesField && prepared.length) {
        const version = (await orm.select({ version: rowsTable.version }).from(rowsTable).where(eq(rowsTable.id, created.rowId)).limit(1))[0]!.version;
        await registeredCommandRunner()(writer, { action: "row.update", pageId: page.id, rowId: created.rowId, version, cells: { [filesField.id]: prepared.map((f) => f.url) } }, true);
      }
      return { pageId: page.id, rowId: created.rowId, url: url(page.id, created.rowId) };
    }
    if (input.place === "append") {
      await store(page.id);
      await append(page.id, null);
      return { pageId: page.id, url: url(page.id) };
    }
    const html = cleanHtml(
      [
        ...paragraphs(text).map((p) => `<p>${escaped(p).replace(/\n/g, "<br>")}</p>`),
        link ? `<p><a href="${escaped(link)}">${escaped(link)}</a></p>` : "",
        mediaHtml(prepared),
      ].join(""),
    );
    const pageId = await subPage(writer, page, title, html);
    await store(pageId);
    return { pageId, url: url(pageId) };
  }, writer);
  publish();
  return { ok: true, ...result, title, files: prepared.map((f) => f.url) };
}

// Shared files as pages of their own (#569): each file a document titled
// with its name, in the space (or below a page of it). Any file type the
// web app's upload takes – its type from the content, photos without their
// location; title, text and link of a share are not used. All files or
// none: one transaction.
async function saveFilePages(writer: Identity, input: z.infer<typeof captureSaveSchema>, files: UploadFile[]) {
  if (!input.spaceId) throw new HttpError(400, ct("Bitte wähle einen Bereich.", "Please choose a space."));
  const place = await filePagePlace(writer, { spaceId: input.spaceId, parentId: input.parentId ?? null });
  if (!files.length) throw new HttpError(400, ct("Nichts zum Speichern.", "Nothing to save."));
  if (files.length > MAX_CAPTURE_FILES) throw new HttpError(413, ct(`Höchstens ${MAX_CAPTURE_FILES} Dateien auf einmal.`, `At most ${MAX_CAPTURE_FILES} files at once.`));
  const maxMb = await maxUploadMbFor(writer);
  const prepared = files.map((file, index) => {
    if (!file.bytes.length) throw new HttpError(400, ct("Datei fehlt.", "File missing."));
    if (file.bytes.length > maxMb * 1024 * 1024) throw new HttpError(413, ct(`Maximal ${maxMb} MB pro Datei.`, `At most ${maxMb} MB per file.`));
    const name = sanitizeFileName(file.name || `datei-${index + 1}`);
    const mime = uploadMime(file.type, name, file.bytes);
    return { id: id(), name, mime, content: IMAGE.test(mime) ? stripLocation(file.bytes, mime) : file.bytes };
  });
  const size = prepared.reduce((sum, f) => sum + f.content.length, 0);
  await enforceQuota(place.workspaceId, size);
  await enforceUserStorage(writer, size);
  const pages = await transaction(async () => {
    const made: FilePage[] = [];
    for (const file of prepared) made.push(await createFilePage(writer, place, file));
    return made;
  }, writer);
  const [first] = pages;
  return { ok: true, pageId: first.pageId, rowId: undefined, url: first.url, title: first.title, files: pages.map((p) => p.file), pages };
}

// ---- Spotlight ----

const plain = (html: string) =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

type SpotlightPage = Page & { space_name: string; workspace_name: string; excerpt: string | null };

// What the phone puts into its own search: the most recently changed pages
// the person may read and their open tasks – titles, place and a short
// excerpt. Nothing of end-to-end encrypted spaces, pages behind a journal
// PIN or the days of a journal.
export async function spotlightItems(user: Identity) {
  const pages: SpotlightPage[] = [];
  const encryptedSpaces = new Set<string>();
  const sp = spacesTable;
  for (const { workspace_id } of await orm.select({ workspace_id: membersTable.workspace_id }).from(membersTable).where(eq(membersTable.user_id, user.id))) {
    const locked = await lockedPageIds(user, workspace_id);
    for (const s of await orm.select({ id: sp.id }).from(sp).where(and(eq(sp.workspace_id, workspace_id), sql`coalesce(${sp.encrypted}, 0) = 1`))) encryptedSpaces.add(s.id);
    // Raw: the whole page row (p.*) is read as a Page for pageRole().
    const rows = await all<SpotlightPage>(
      `SELECT p.*,s.name space_name,w.name workspace_name,substr(d.html,1,4000) excerpt FROM pages p
         JOIN spaces s ON s.id=p.space_id JOIN workspaces w ON w.id=p.workspace_id
         LEFT JOIN documents d ON d.page_id=p.id
       WHERE p.workspace_id=? AND p.deleted_at IS NULL AND s.deleted_at IS NULL AND COALESCE(s.encrypted,0)=0
         AND COALESCE(p.synced,0)=0 AND p.journal_date IS NULL
       ORDER BY p.updated_at DESC LIMIT ?`,
      workspace_id,
      MAX_SPOTLIGHT_PAGES * 2,
    );
    for (const page of rows) if (!locked.has(page.id) && await pageRole(user, page)) pages.push(page);
  }
  pages.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  const spaceOf = new Map<string, string>();
  const documentTasks = (await filterAsync(await openTasksEverywhere(user), async (task) => {
      if (!spaceOf.has(task.pageId))
        spaceOf.set(task.pageId, (await orm.select({ space_id: pagesTable.space_id }).from(pagesTable).where(eq(pagesTable.id, task.pageId)).limit(1))[0]?.space_id || "");
      return !encryptedSpaces.has(spaceOf.get(task.pageId)!);
    })).map((t) => ({ id: `${t.pageId}:${t.rowId || ""}:${t.index}`, text: t.text, page: t.title || "", due: t.due, url: url(t.pageId, t.rowId) }));
  // And the open records assigned to the person, as in the Tasks widget
  // (myRecordTasks keeps out encrypted spaces and databases behind a PIN).
  const recordTasks = (await myRecordTasks(user, () => true)).map((t) => ({ id: `${t.pageId}:${t.rowId}:row`, text: t.text, page: t.page, due: t.due, url: t.url }));
  // Both share the room: dated ones first, the soonest first.
  const tasks = [...documentTasks, ...recordTasks]
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (a.t.due ? 0 : 1) - (b.t.due ? 0 : 1) || (a.t.due || "").localeCompare(b.t.due || "") || a.i - b.i)
    .map(({ t }) => t)
    .slice(0, MAX_SPOTLIGHT_TASKS);
  return {
    pages: pages.slice(0, MAX_SPOTLIGHT_PAGES).map((p) => ({
      id: p.id,
      title: (p.title || ct("Ohne Titel", "Untitled")).slice(0, 200),
      icon: p.icon || "",
      kind: p.kind,
      place: [p.workspace_name, p.space_name].filter(Boolean).join(" · ").slice(0, 120),
      excerpt: plain(p.excerpt || "").slice(0, 300),
      updatedAt: p.updated_at,
      url: url(p.id),
    })),
    tasks: tasks.map((t) => ({ ...t, text: t.text.slice(0, 200), page: t.page.slice(0, 120) })),
    at: Date.now(),
  };
}

// ---- The shorthand (flowplan#1042) ----

// What the capture sheet's title says, read as the save with `parse` reads
// it (capture.note / capture.task, modules/tasks/personal-tasks.ts
// captureWithShorthand) – one parser for the web and the apps. `today` is
// the device's day; the parser reads German, English and French.
//
// With the sheet's `targetId` (flowplan#1034) also the chips of the desktop
// app's capture (modules/database-model/capture-parse.ts) that the target takes, read as the
// save reads them (modules/tasks/personal-tasks.ts targetShorthand): into a database
// #tag, @person, !priority and >record; into a document a task's @person
// and "#Heading" (#1122: the heading of the page the task goes under).
// "@name" only for someone who may open the target, ">Title" only records
// the person may read and that are not ambiguous. Without a target, or one
// they cannot capture into, the 📅/🔁/🔔 chips alone.
export const captureParseSchema = z.object({
  text: z.string().max(300),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  locale: z.string().max(20).optional(),
  targetId: z.uuid().optional(),
  // The device's time zone (IANA): "in 2 Stunden" (#1266) is that long from
  // now there, as the save reads it; without it those words stay text.
  zone: z.string().max(100).optional(),
});
const TARGET_CHIPS = ["tag", "person", "priority", "relation", "heading"] as const;
export async function captureParse(user: Identity, raw: Parameters<typeof captureParseSchema.parse>[0]) {
  const input = captureParseSchema.parse(raw);
  const lang = (input.locale || "").slice(0, 2).toLowerCase();
  const locale = lang === "de" || lang === "en" || lang === "fr" ? lang : undefined;
  const context = { today: input.today, ...(!!locale && { locale }), ...(!!input.zone && { zone: input.zone }) } satisfies { today: string; locale?: "de" | "en" | "fr"; zone?: string };
  const draft = captureDraft(input.text, context);
  if (!input.targetId) return draft;
  let page: Page;
  try {
    page = (await captureTarget(user, input.targetId)).page;
  } catch (e) {
    if (e instanceof HttpError) return draft;
    throw e;
  }
  const { targetShorthand } = await import("@/modules/tasks/personal-tasks");
  const written = draftShorthandText(input.text, context);
  const parsed = await targetShorthand(writerOf(user), page, written, context);
  const chips: CaptureDraftChip[] = [];
  for (const c of parsed.chips) {
    if (!c.field || !isOneOf(TARGET_CHIPS, c.kind)) continue;
    chips.push({
      kind: c.kind,
      raw: c.raw.slice(0, 100),
      label: String(c.label).slice(0, 200),
      ...(c.field.id !== "task" && c.field.id !== "heading" && !!c.field.name && { field: c.field.name.slice(0, 100) }),
    });
  }
  return { ...draft, title: parsed.title || draft.title, chips: [...draft.chips, ...chips] };
}
