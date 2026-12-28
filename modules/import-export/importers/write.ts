// Writes an import tree (modules/import-export/importers/types.ts) into a space: as a page
// tree (folders and notebooks become pages) or as one new database whose
// records carry title, tags, dates, folder and source link. Checks rights,
// the page limit and the storage quotas before anything is written; files
// are stored only when a page refers to them.
import { z } from "zod";
import { tagColorFrom } from "@/modules/document-model/page-properties";
import { colorOptions } from "@/modules/database-model/option-colors";
import { mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq, isNull, max, sql } from "drizzle-orm";
import { all, id, one, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { templateFilesTable } from "@/modules/platform/db-schema/template-files";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { writeZipData } from "../zip-file";
import { BATCH_MS, importRun } from "./batches";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, memberRole, pageRole, requireMember, requirePage, spaceRole } from "@/modules/workspaces/permissions";
import { createPage } from "@/modules/workspaces/seed";
import { journalDayTitle } from "@/modules/journal/journal";
import { journalLocked, requireUnlocked } from "@/modules/page-locks/page-locks";
import { isEncryptedPage, requirePlaintextSpace } from "@/modules/auth/e2ee-server";
import { appendHtmlToPage } from "@/modules/documents/append-html";
import { boardState, storeBoardImages } from "@/modules/whiteboards/whiteboard-import-server";
import { writeWhiteboard } from "@/modules/whiteboards/whiteboard";
import { importNotebook } from "@/modules/notebooks/notebook";
import { cleanHtml, storedCleanDocument, type StoredHtml } from "@/modules/document-model/document-server";
import { DOCUMENT_TOO_LARGE, MAX_DOCUMENT_HTML, assertDocumentFits, documentFits, importedDocumentTooLarge } from "../document-limits";
import { preparedDocument } from "../document-import";
import { withToggleIds } from "@/modules/document-model/block-ids";
import { enforceQuota, quotaCheckpoint } from "@/modules/instance/workspace-quota";
import { enforceUserStorage } from "@/modules/admin/user-limits";
import { sanitizeFileName, verifiedMime } from "@/modules/files/upload-safety";
import { storedAliases } from "@/modules/shared/aliases";
import { applyPortableMeta, canManageScope, frontmatterMeta, memberByName } from "@/modules/documents/page-properties-server";
import type { PropertyHints } from "../frontmatter-types";
import { ct } from "@/modules/platform/content-locale";
import { esc, isImage, pageRef } from "./html";
import { MAX_IMPORT_ROWS, importFileData, importFileHead, importFileSize, maxImportPages, tooManyPages, tooManyRecords, type ImportPage, type ImportTemplate, type ImportTree } from "./types";
import { savedDatabaseTemplateSchema } from "@/modules/databases/saved-database-template";
import { MAX_TEMPLATE_PAYLOAD } from "@/modules/shared/template-rules";
import { pageIconSchema } from "@/modules/ui/page-appearance";
import { documentAnchors, findAnchor, type DocumentAnchors } from "../import-anchors";
import type { Field, Identity, Page, Space } from "@/modules/shared/types";
import { filterAsync, forEachLimited } from "@/modules/shared/each-async";
import { sourceName, writeImportReport, type ReportSummary } from "./report";
import { propertyColumns } from "./property-columns";
import { publishUpload } from "@/modules/platform/storage";
import { jobProgress, jobWrites } from "@/modules/platform/background-jobs";

export type ImportMode = "pages" | "database";
export type ImportPreview = {
  source: ImportTree["source"];
  title: string;
  pages: number;
  folders: number;
  files: number;
  bytes: number;
  tags: number;
  warnings: string[];
  // Only when the source has them (AFFiNE).
  whiteboards?: number;
  databases?: number;
  journalDays?: number;
  collections?: number;
  // Notebooks and their sheets (GoodNotes PDFs).
  notebooks?: number;
  sheets?: number;
  // PDFs only recognised as GoodNotes exports (#936): how they are
  // imported – file pages or notebooks; the preview asks.
  pdfAs?: "file" | "notebook";
  // Page properties (by name) and page icons the import sets.
  properties?: number;
  icons?: number;
  // Documents that become the content of a database record (AFFiNE, #82).
  rowDocuments?: number;
  // Documents placed below the one document linking to them (AFFiNE, #167),
  // counted whether or not that is switched on.
  linkedBelow?: number;
  // Obsidian (#668, #672): daily notes, notes of the templates folder and
  // embedded notes, counted whether or not they are switched on.
  dailyNotes?: number;
  templateNotes?: number;
  noteEmbeds?: number;
  // Templates of the source saved as templates (AFFiNE, #116), and for whom.
  templates?: number;
  templateVisibility?: "workspace" | "private";
  // The title of the page everything lands below, when there is one.
  wrapper?: string;
  // More pages (records) than one import may bring: the import is refused.
  tooMany?: boolean;
};
// `report`: the page "Importbericht" listing what was not carried over or
// approximated (modules/import-export/importers/report.ts), when there is anything to list.
export type ImportResult = ImportPreview & { rootIds: string[]; rows: number; databaseId?: string; report?: ReportSummary };
const special = (page: ImportPage) => page.kind === "whiteboard" || page.kind === "database" || page.kind === "notebook";
// The pages a mode writes: databases and whiteboards only as pages; a
// document that is a record's content (#82) only in database mode, where
// databases are left out.
// The content of a synced block (Confluence excerpts, #807) only in "pages"
// mode; elsewhere it is copied where it is shown.
const pagesFor = (tree: ImportTree, mode: ImportMode) => tree.pages.filter((p) => (mode === "database" ? !special(p) && !p.synced : !p.inRecord));

const PLACEHOLDER = /fp-import:\/\/(file|page)\/([^"'\s<>)]*)/g;
const decodeKey = (key: string) => {
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
};
// The files the pages (and records of imported databases) refer to, in
// order of first use, with the page.
function referencedFiles(tree: ImportTree, mode: ImportMode = "pages") {
  const used = new Map<string, string>();
  for (const page of pagesFor(tree, mode)) {
    // A page's cover (pages mode only).
    if (mode === "pages" && page.cover && tree.files.has(page.cover) && !used.has(page.cover)) used.set(page.cover, page.key);
    // A notebook's PDF backgrounds belong to the notebook.
    for (const sheet of page.notebook?.sheets || []) if (tree.files.has(sheet.file) && !used.has(sheet.file)) used.set(sheet.file, page.key);
    for (const html of [page.html, ...(page.database?.rows.map((r) => r.html) || [])])
      for (const match of html.matchAll(PLACEHOLDER))
        if (match[1] === "file") {
          const key = decodeKey(match[2]);
          if (tree.files.has(key) && !used.has(key)) used.set(key, page.key);
        }
  }
  return used;
}
// The files only templates refer to (#116): stored with the template, not
// as uploads of a page.
const templateHtml = (template: ImportTemplate) => [template.html, ...(template.database?.rows.map((r) => r.html) || [])];
// Every document of the import within the limits of modules/import-export/document-limits.ts
// before anything is prepared or written: a note of 50,000 paragraphs, or
// an embed repeated as often, held the whole instance for minutes. One
// pass over each text.
function assertDocumentsFit(tree: ImportTree) {
  for (const page of tree.pages) {
    if (page.html && !documentFits(page.html)) throw new HttpError(413, importedDocumentTooLarge(page.title));
    for (const row of page.database?.rows || []) if (row.html && !documentFits(row.html)) throw new HttpError(413, importedDocumentTooLarge(String(row.cells.title ?? page.title)));
  }
  for (const template of tree.templates || [])
    for (const html of templateHtml(template)) if (html && !documentFits(html)) throw new HttpError(413, importedDocumentTooLarge(template.name));
}
// Whether the place `offset` of `html` lies inside a paragraph (a <p> open
// before it): the replacements call it with growing offsets on the same
// text, so the text is read once, not again before every embed.
function paragraphTracker() {
  const tag = /<p[ >]|<\/p>/g;
  let source = "",
    last = 0,
    open = -1,
    close = -1,
    // The next tag not yet passed (null: none left).
    next: RegExpExecArray | null = null;
  return (html: string, offset: number) => {
    if (html !== source || offset < last) {
      source = html;
      open = close = -1;
      tag.lastIndex = 0;
      next = tag.exec(html);
    }
    last = offset;
    while (next && next.index + next[0].length <= offset) {
      if (next[0] === "</p>") close = next.index;
      else open = next.index;
      next = tag.exec(html);
    }
    return open > close;
  };
}
function templateFiles(tree: ImportTree, used: Map<string, string>) {
  const keys = new Set<string>();
  for (const template of tree.templates || [])
    for (const html of templateHtml(template))
      for (const match of html.matchAll(PLACEHOLDER))
        if (match[1] === "file") {
          const key = decodeKey(match[2]);
          if (tree.files.has(key) && !used.has(key)) keys.add(key);
        }
  return keys;
}
// Who sees imported templates: the workspace, as a template saved in the
// app (template.save, /api/templates/import) for whoever may edit the
// workspace – else only the person importing.
export async function importTemplateVisibility(user: Identity, workspaceId: string): Promise<"workspace" | "private"> {
  const role = await memberRole(user, workspaceId);
  return (role === "editor" || role === "owner") && !(await isGuest(user, workspaceId)) && user.apiScope !== "read" ? "workspace" : "private";
}
// Limits of a saved template (modules/templates/template-files.ts captureTemplateFiles).
const TEMPLATE_FILES = 200;
const updatePage = (pageId: string, values: Partial<typeof pagesTable.$inferInsert>) => orm.update(pagesTable).set(values).where(eq(pagesTable.id, pageId));
const updateDocument = (pageId: string, { html, state }: StoredHtml) =>
  orm.update(documentsTable).set({ html, state }).where(eq(documentsTable.page_id, pageId));
const updateDatabase = (pageId: string, values: Partial<typeof databasesTable.$inferInsert>) =>
  orm.update(databasesTable).set(values).where(eq(databasesTable.page_id, pageId));
// A record's content document (row_documents).
const insertRowDocument = (rowId: string, { html, state }: StoredHtml) => orm.insert(rowDocumentsTable).values({ row_id: rowId, state, html, generation: id() });
const TEMPLATE_FILE_BYTES = 10 * 1024 * 1024;
// The journal days of an import go to: the writable journal in the target
// space, else one elsewhere in the workspace, else a new one.
async function importJournal(user: Identity, workspaceId: string, spaceId: string, created: (pageId: string) => void) {
  // Raw: whole rows as Pages for pageRole() and journalLocked().
  const journals = await filterAsync(await all<Page>(
    "SELECT * FROM pages WHERE workspace_id=? AND kind='journal' AND deleted_at IS NULL ORDER BY (space_id=?) DESC, updated_at DESC",
    workspaceId,
    spaceId,
  ), async (j) => ["editor", "owner"].includes(await pageRole(user, j) || "") && !j.locked && !(await journalLocked(user, j)) && !(await isEncryptedPage(j)));
  if (journals[0]) return { id: journals[0].id, spaceId: journals[0].space_id };
  const journal = await createPage(workspaceId, spaceId, user.id, ct("Journal", "Journal"), "journal");
  created(journal);
  return { id: journal, spaceId };
}

export async function requireSpace(user: Identity, workspaceId: string, spaceId: string) {
  await requireMember(user, workspaceId, "editor");
  // Raw: the whole row as a Space for spaceRole() and requirePlaintextSpace().
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL", spaceId, workspaceId);
  if (!space || !["editor", "owner"].includes(await spaceRole(user, space) || "")) throw new HttpError(403, "Keine Schreibrechte im Zielbereich.");
  // End-to-end encrypted spaces never take plaintext from the server.
  await requirePlaintextSpace(space);
}

// The page an import goes below (parentId of writeImport, POST
// /api/import/notion): the checks page.create makes for a parent – write
// rights, not trashed, not behind a PIN or a protected space, in the
// target space – and not encrypted, as the server writes plaintext.
export async function requireImportParent(user: Identity, workspaceId: string, spaceId: string, parentId: string) {
  const parent = await requirePage(user, parentId, true);
  await requireUnlocked(user, parent);
  if (parent.workspace_id !== workspaceId || parent.space_id !== spaceId) throw new HttpError(400, "Übergeordnete Seite liegt in anderem Bereich.");
  if (await isEncryptedPage(parent)) throw new HttpError(400, "Unter einer verschlüsselten Seite lässt sich nichts importieren.");
  return parent;
}

export async function previewImport(user: Identity, workspaceId: string, spaceId: string, tree: ImportTree, mode: ImportMode = "pages"): Promise<ImportPreview> {
  await requireSpace(user, workspaceId, spaceId);
  const used = referencedFiles(tree, mode);
  const forTemplates = templateFiles(tree, used);
  const bytes = [...used.keys(), ...forTemplates].reduce((sum, key) => sum + importFileSize(tree.files.get(key)!), 0);
  const warnings = [...tree.warnings];
  const unused = tree.files.size - used.size - forTemplates.size;
  const templates = tree.templates?.length || 0;
  const templateVisibility = templates ? (await importTemplateVisibility(user, workspaceId)) : undefined;
  if (templateVisibility === "private")
    warnings.push("Die Vorlagen werden nur für dich gespeichert („Nur für mich“): Vorlagen für den Arbeitsbereich erstellt, wer ihn bearbeiten darf.");
  if (unused > 0) warnings.push(`${unused} Dateien werden von keiner Seite verwendet und nicht übernommen.`);
  const pages = pagesFor(tree, mode);
  const boards = tree.pages.filter((p) => p.kind === "whiteboard").length;
  const databases = tree.pages.filter((p) => p.kind === "database").length;
  const journalDays = new Set(tree.pages.filter((p) => p.journalDate).map((p) => p.journalDate)).size;
  const notebooks = tree.pages.filter((p) => p.kind === "notebook");
  const sheets = notebooks.reduce((n, p) => n + (p.notebook?.sheets.length || 0), 0);
  if (mode === "database" && boards + databases)
    warnings.push("Whiteboards und Datenbanken werden nur beim Import als Seiten übernommen.");
  if (mode === "database" && notebooks.length) warnings.push("Notizbücher werden nur beim Import als Seiten übernommen.");
  const notes = tree.pages.filter((p) => !p.folder && !special(p)).length;
  const count = mode === "database" ? notes : pages.length;
  const limit = maxImportPages();
  const tooMany = !!tree.tooMany || count > limit;
  if (tooMany) warnings.unshift(mode === "database" ? tooManyRecords(count, limit) : tooManyPages(count, limit));
  const properties = new Set(pages.flatMap((p) => Object.keys(p.properties || {}))).size;
  const records = tree.pages.flatMap((p) => p.database?.rows || []);
  const rowDocuments = mode === "pages" ? records.filter((r) => r.key).length : 0;
  const icons = pages.filter((p) => importIcon(p.icon)).length + (mode === "pages" ? records.filter((r) => importIcon(r.icon)).length : 0);
  try {
    await enforceQuota(workspaceId, bytes);
    await enforceUserStorage(user, bytes);
  } catch (error) {
    if (error instanceof HttpError) warnings.push(error.message);
    else throw error;
  }
  return {
    source: tree.source,
    title: tree.title,
    // Pages: documents of their own (journal days are counted apart).
    pages: mode === "pages" ? pages.filter((p) => !p.folder && !special(p) && !p.journalDate).length : notes,
    // Folders of the source; the page holding everything is named apart.
    folders: tree.pages.filter((p) => p.folder && p.key !== tree.wrapper).length,
    files: used.size + forTemplates.size,
    bytes,
    tags: new Set(pages.flatMap((p) => p.tags || [])).size,
    warnings,
    ...(!!boards && { whiteboards: boards }),
    ...(!!databases && { databases }),
    ...(!!notebooks.length && mode === "pages" && { notebooks: notebooks.length, sheets }),
    ...(!!journalDays && mode === "pages" && { journalDays }),
    ...(!!tree.collections && { collections: tree.collections }),
    ...(!!properties && mode === "pages" && { properties }),
    ...(!!icons && mode === "pages" && { icons }),
    ...(!!rowDocuments && { rowDocuments }),
    ...(!!tree.linkedBelow && mode === "pages" && { linkedBelow: tree.linkedBelow }),
    ...(!!tree.dailyNotes && mode === "pages" && { dailyNotes: tree.dailyNotes }),
    ...(!!tree.templateNotes && { templateNotes: tree.templateNotes }),
    ...(!!tree.noteEmbeds && { noteEmbeds: tree.noteEmbeds }),
    ...(!!templates && { templates, templateVisibility }),
    ...(tooMany && { tooMany }),
    ...(!!tree.pdfAs && { pdfAs: tree.pdfAs }),
    ...(!!tree.wrapper && mode === "pages" && tree.pages.some((p) => p.key === tree.wrapper) && {
      wrapper: tree.pages.find((p) => p.key === tree.wrapper)!.title,
    }),
  };
}

const sqlTime = (iso?: string) => (iso ? iso.replace("T", " ").replace(/\.\d+Z?$|Z$/, "").slice(0, 19) : null);
const day = (iso?: string) => (iso ? iso.slice(0, 10) : null);

// What writeImport's work spans of the job's progress (modules/platform/background-jobs.ts):
// the callers that did work of their own before report from where they are.
// parentId: the page the import's top pages go below (else the space's
// top level); only pages, no journal days or templates (they have places
// of their own), checked with requireImportParent before the first write
// and again in the last transaction, so a parent trashed or closed while
// the import runs gets nothing (the run is deleted).
export type WriteImportOptions = { progress?: { from: number; to: number }; parentId?: string };
// The pages whose content is a document (whiteboards, notebooks and
// databases with their data are written apart).
const isDocument = (page: ImportPage) =>
  !(page.kind === "whiteboard" && page.board) && page.kind !== "notebook" && !(page.kind === "database" && page.database);
// Files are published to the bucket (cluster mode) a few at a time.
const PUBLISH_AT_ONCE = 8;
// Rows of `files` per INSERT.
const FILE_ROWS = 100;
// Documents prepared between two turns of the event loop – or fewer, once
// their HTML adds up to this many characters.
const PREPARE_TURN = 10;
const PREPARE_TURN_CHARS = 200_000;

export async function writeImport(
  user: Identity,
  workspaceId: string,
  spaceId: string,
  tree: ImportTree,
  mode: ImportMode = "pages",
  options: WriteImportOptions = {},
): Promise<ImportResult> {
  const preview = await previewImport(user, workspaceId, spaceId, tree, mode);
  if (!tree.pages.length && !tree.templates?.length) throw new HttpError(400, "In der Datei wurden keine Seiten gefunden.");
  if (preview.tooMany)
    throw new HttpError(413, mode === "database" ? tooManyRecords(preview.pages) : tooManyPages(pagesFor(tree, mode).length));
  const parentId = options.parentId ?? null;
  if (parentId && (mode !== "pages" || tree.templates?.length || tree.pages.some((p) => p.journalDate)))
    throw new HttpError(400, "Nur Seiten lassen sich unter eine Seite importieren.");
  await enforceQuota(workspaceId, preview.bytes);
  await enforceUserStorage(user, preview.bytes);
  assertDocumentsFit(tree);
  // From here on the import changes the space: no cancelling any more.
  await jobWrites();
  const used = referencedFiles(tree, mode);
  const pagesOf = pagesFor(tree, mode);
  const byKey = new Map(pagesOf.map((p) => [p.key, p]));
  // Parents before children; a parent outside the tree means the root.
  const depth = (page: ImportPage) => {
    let d = 0,
      parent = page.parent;
    const seen = new Set<string>();
    while (parent && byKey.has(parent) && !seen.has(parent) && d < 50) {
      seen.add(parent);
      parent = byKey.get(parent)!.parent;
      d++;
    }
    return d;
  };
  const ordered = pagesOf.map((page, index) => ({ page, index, depth: depth(page) })).sort((a, b) => a.depth - b.depth || a.index - b.index);
  // Journal days that already exist get the imported text appended after
  // the import (as an edit of the live document).
  const appends: { pageId: string; html: string }[] = [];

  // Without journal days nothing the pages' content refers to depends on
  // the database: the ids are chosen now and every document's HTML and
  // editor state is prepared before anything is written (#594), while the
  // person sees the progress and everybody else's requests are answered.
  // The transactions then mostly write. With journal days (an existing day
  // of the date or a new one) the content is prepared in them, as the
  // pages are made.
  const early = mode === "pages" && !ordered.some(({ page }) => page.journalDate);
  const documents = ordered.filter(({ page }) => isDocument(page));
  // The job's progress (#594): preparing, making the pages, writing their
  // content – each with "page n of m".
  const range = options.progress ?? { from: 0.5, to: 1 };
  const shares = early ? { prepare: [0, 0.6], create: [0.6, 0.75], write: [0.75, 1] } : { prepare: [0, 0], create: [0, 0.3], write: [0.3, 1] };
  const progress = (phase: "prepare" | "create" | "write", done: number, total: number) => {
    const [a, b] = shares[phase];
    const share = a + ((b - a) * done) / Math.max(1, total);
    return jobProgress(range.from + (range.to - range.from) * share, { phase, done, total: Math.max(1, total) });
  };

  const pageIds = new Map<string, string>();
  const rowIds = new Map<string, string>();
  const records = new Map<string, { pageId: string; rowId: string }>();
  // Files: their id, name and type (stored as the pages are written).
  const fileUrls = new Map<string, { url: string; name: string; mime: string }>();
  let databaseId: string | undefined;
  // Records that carry a document of the import (#82): their ids before
  // the content, so links to the document lead to them.
  const recordIds = () => {
    for (const { page } of ordered)
      for (const record of page.kind === "database" ? page.database?.rows.slice(0, tree.maxRows ?? MAX_IMPORT_ROWS) || [] : [])
        if (record.key && !pageIds.has(record.key) && !records.has(record.key)) records.set(record.key, { pageId: pageIds.get(page.key)!, rowId: id() });
  };
  // Block ids (#88): every document's blocks get Flowplan ids; a link to
  // a block or heading of a page of the import (pageRef with an anchor)
  // becomes a block link, or the page link when nothing matches.
  const sources = new Map(tree.pages.map((page) => [page.key, page]));
  const anchored = new Map<string, DocumentAnchors>();
  const prepared = (key: string) => {
    if (!anchored.has(key)) {
      const page = sources.get(key);
      anchored.set(key, documentAnchors(page?.html || "", page?.title || "", true));
    }
    return anchored.get(key)!;
  };
  const pageUrl = (key: string) => {
    if (databaseId) return rowIds.has(key) ? `/#page=${databaseId}&row=${rowIds.get(key)}` : null;
    if (pageIds.has(key)) return `/#page=${pageIds.get(key)}`;
    const record = records.get(key);
    return record ? `/#page=${record.pageId}&row=${record.rowId}` : null;
  };
  // The placeholders of the import as links, images and attachments.
  // Embedded databases and whiteboards name their page by id.
  // Toggles get a block id of their own (modules/document-model/block-ids.ts, #230).
  const resolveLinks = (html: string, files = fileUrls) => {
    // The copies of synced blocks count towards the document's limit.
    let copied = html.length;
    const inParagraph = paragraphTracker();
    return withToggleIds(html)
      // Synced blocks of the import (#807): the block names the page made
      // for its content, or – not made – a copy of the content stands there.
      .replace(/<div data-synced-block="fp-import:\/\/page\/([^"]*)"><\/div>/g, (_, key: string) => {
        if (pageIds.has(decodeKey(key))) return `<div data-synced-block="${pageIds.get(decodeKey(key))}"></div>`;
        const copy = sources.get(decodeKey(key))?.html || "";
        if ((copied += copy.length) > MAX_DOCUMENT_HTML) throw new HttpError(413, DOCUMENT_TOO_LARGE);
        return copy;
      })
      // Live embeds of imported pages and sections (#809, the Obsidian
      // import): the page by id, the heading by the block id it got here.
      // A page this import did not make as a page (a record) is a link.
      .replace(/<div data-page-embed="fp-import:\/\/page\/([^"#]*)"(?: data-embed-heading="([^"]*)")?><\/div>/g, (_, key: string, heading?: string) => {
        const target = decodeKey(key);
        const text = (heading || "").replace(/&(quot|amp|lt|gt);/g, (_e: string, e: string) => ({ quot: '"', amp: "&", lt: "<", gt: ">" })[e] ?? "");
        const id = databaseId ? undefined : pageIds.get(target);
        if (!id) {
          const url = pageUrl(target);
          const title = sources.get(target)?.title || target;
          return url ? `<p><a href="${esc(url)}">${esc(text ? `${title} › ${text}` : title)}</a></p>` : "";
        }
        let blockId: string | null = null;
        if (text && sources.has(target))
          try {
            blockId = findAnchor(prepared(target).anchors, encodeURIComponent(text));
          } catch {}
        return `<div data-page-embed="/#page=${id}"${blockId ? ` data-embed-block="${blockId}"` : ""}${heading ? ` data-embed-heading="${heading}"` : ""}></div>`;
      })
      .replace(/(data-linked-source|data-whiteboard)="fp-import:\/\/page\/([^"]*)"/g, (_, name: string, key: string) =>
        pageIds.has(decodeKey(key)) ? `${name}="${pageIds.get(decodeKey(key))}"` : `${name}=""`,
      )
      // Embedded files that are no pictures (#664, Obsidian's ![[file.pdf]],
      // a Markdown ![…](clip.mp4)): PDFs, audio and video become the block
      // an upload creates (attachmentHtml), other files links. An embed
      // alone in its paragraph replaces the paragraph; inside text it
      // splits the paragraph around the block.
      .replace(
        /(<p>\s*)?<img\b[^<>]*?\bsrc="fp-import:\/\/file\/([^"]*)"[^<>]*>(\s*<\/p>)?/g,
        (whole: string, open: string | undefined, key: string, close: string | undefined, offset: number, html: string) => {
          const file = files.get(decodeKey(key));
          if (!file || isImage(file.mime) || !embeddedBlock(file.mime)) return whole;
          const alt = /\balt="([^"<>]*)"/.exec(whole)?.[1]?.trim();
          const block = attachmentHtml(file, alt || esc(file.name));
          if (open && close) return block;
          if (open) return `${block}<p>`;
          // Inside a paragraph: closed before the block, opened again after it.
          return inParagraph(html, offset) ? `</p>${block}${close ? "" : "<p>"}` : `${block}${close || ""}`;
        },
      )
      // Images of files that are no pictures become links.
      .replace(/<img\b[^<>]*?\bsrc="fp-import:\/\/file\/([^"]*)"[^<>]*>/g, (tag: string, key: string) => {
        const file = files.get(decodeKey(key));
        if (!file) return "";
        // The image keeps its block id (#88) and flashcard masks (the
        // Anki import; cleaned by cleanHtml).
        const block = /\bdata-block-id="([\w-]{1,64})"/.exec(tag)?.[1];
        const masks = /\bdata-occlusion="([^"]*)"/.exec(tag)?.[1];
        return isImage(file.mime)
          ? `<img src="${esc(file.url)}" alt="${esc(file.name)}"${block ? ` data-block-id="${block}"` : ""}${masks ? ` data-occlusion="${masks}"` : ""}>`
          : `<a href="${esc(file.url)}">${esc(file.name)}</a>`;
      })
      // Attachments become the block an upload in the editor creates (#82).
      .replace(/<div data-import-file="fp-import:\/\/file\/([^"]*)" data-title="([^"]*)"><\/div>/g, (_, key: string, title: string) =>
        attachmentHtml(files.get(decodeKey(key)), title),
      )
      .replace(/<img\b[^<>]*?\bsrc="fp-import:\/\/page\/[^"]*"[^<>]*>/g, "")
      .replace(/(href|src)="fp-import:\/\/(file|page)\/([^"]*)"/g, (_, name: string, kind: string, ref: string) => {
        const [key, anchor] = ref.split("#", 2);
        let target = kind === "file" ? files.get(decodeKey(key))?.url : pageUrl(decodeKey(key));
        const blockId = target && kind === "page" && anchor && sources.has(decodeKey(key)) ? findAnchor(prepared(decodeKey(key)).anchors, decodeKey(anchor)) : null;
        if (blockId) target += `&block=${blockId}`;
        return target ? `${name}="${esc(target)}"` : "";
      });
  };
  // Resolved and cleaned – and still within the limits (embeds become
  // blocks of their own, synced blocks copies).
  const fitting = (html: string, message?: string) => {
    assertDocumentFits(html, message);
    return html;
  };
  const resolveHtml = (html: string, files = fileUrls) => fitting(cleanHtml(fitting(resolveLinks(html, files))));
  // A document's HTML as it is stored: a link to where it came from above
  // its content, cleaned once.
  const documentBody = (page: ImportPage) => {
    const source = page.url && /^https?:\/\//i.test(page.url) ? `<p><a href="${esc(page.url)}">${esc(page.url)}</a></p>` : "";
    const tooLarge = importedDocumentTooLarge(page.title);
    return fitting(cleanHtml(fitting(source + resolveLinks(prepared(page.key).html), tooLarge)), tooLarge);
  };
  // The documents prepared before the writing (early), by page key.
  const ready = new Map<string, StoredHtml>();
  if (early) {
    for (const { page } of ordered) pageIds.set(page.key, id());
    recordIds();
    for (const key of used.keys()) {
      const file = tree.files.get(key)!;
      // The first bytes decide the type: a file on disk is read in full
      // only once, when it is written below (#673).
      fileUrls.set(key, { url: `/api/files/${id()}`, name: sanitizeFileName(file.name, "datei"), mime: verifiedMime(file.mime, importFileHead(file)) });
    }
    let done = 0,
      since = 0;
    for (const { page } of documents) {
      const body = documentBody(page);
      // The editor state in a worker thread when one is free (#383).
      ready.set(page.key, await preparedDocument(body));
      // Every few pages (or after a large one) a turn of the event loop:
      // other requests and the poll of the page that waits are answered
      // meanwhile.
      since += body.length;
      if (++done % PREPARE_TURN === 0 || done === documents.length || since >= PREPARE_TURN_CHARS) {
        since = 0;
        await progress("prepare", done, documents.length);
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
  }

  // The pages are made and written now, in short transactions that let
  // other writers in between (modules/import-export/importers/batches.ts); a failure deletes
  // what the import made so far.
  await progress("create", 0, ordered.length);
  // The crawl and the preparation took a while: the parent again.
  if (parentId) await requireImportParent(user, workspaceId, spaceId, parentId);
  const batches = importRun(user, workspaceId);
  const result = await (async (): Promise<ImportResult> => {
    const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
    const existingDays = new Set<string>();
    // The space of each page made here (for its tags and properties).
    const spaces = new Map<string, string>();
    if (mode === "database") {
      databaseId = await batches.step(async () => {
        const pid = await createPage(workspaceId, spaceId, user.id, tree.title.slice(0, 200) || "Import", "database");
        batches.page(pid);
        return pid;
      });
      for (const { page } of ordered) if (!page.folder) rowIds.set(page.key, id());
    } else {
      // Journal days: an existing day of that date, or one new day per date.
      const days = new Map<string, { id: string; existing: boolean }>();
      const journal = ordered.some(({ page }) => page.journalDate) ? (await batches.step(() => importJournal(user, workspaceId, spaceId, batches.page))) : null;
      // The pages placed so far, and the last position below each parent
      // (the pages this import makes have no other children yet).
      const placed = new Set<string>();
      const made = new Set<string>();
      const last = new Map<string, number | null>();
      let created = 0;
      await batches.each(ordered, async ({ page }) => {
        if (page.journalDate && journal && mode === "pages") {
          let day = days.get(page.journalDate);
          if (!day) {
            const p = pagesTable;
            const [existing] = await orm
              .select({ id: p.id })
              .from(p)
              .where(and(eq(p.parent_id, journal.id), eq(p.journal_date, page.journalDate), isNull(p.deleted_at), eq(p.kind, "document")))
              .limit(1);
            // A day lives in its journal's space.
            day = existing
              ? { id: existing.id, existing: true }
              : { id: await createPage(workspaceId, journal.spaceId, user.id, await journalDayTitle(journal.id, page.journalDate), "document", journal.id), existing: false };
            if (!existing) {
              batches.page(day.id);
              await updatePage(day.id, { journal_date: page.journalDate, icon: "day", position: -Number(page.journalDate.replaceAll("-", "")) });
              spaces.set(day.id, journal.spaceId);
            }
            days.set(page.journalDate, day);
          }
          pageIds.set(page.key, day.id);
          placed.add(page.key);
          return;
        }
        const parent = page.parent && placed.has(page.parent) ? pageIds.get(page.parent)! : parentId;
        // At the end of its siblings (as createPage places a page), in the
        // order of the source: pages made within the same millisecond would
        // otherwise share their position.
        const at = `${spaceId}\n${parent ?? ""}`;
        if (!last.has(at))
          last.set(
            at,
            parent && made.has(parent)
              ? null
              : ((
                  await orm
                    .select({ position: max(pagesTable.position) })
                    .from(pagesTable)
                    .where(and(eq(pagesTable.space_id, spaceId), sql`${pagesTable.parent_id} IS NOT DISTINCT FROM ${parent}`))
                )[0]?.position ?? null),
          );
        const position = Math.max(Date.now(), Math.floor(Number(last.get(at) ?? 0)) + 1) + ++created;
        last.set(at, position);
        // Icons of documents, folders and collections (journal days keep theirs).
        const icon = importIcon(page.icon) || undefined;
        const pid = await createPage(
          workspaceId,
          spaceId,
          user.id,
          page.title.slice(0, 200) || ct("Ohne Titel", "Untitled"),
          special(page) ? page.kind! : "document",
          parent,
          undefined,
          early ? pageIds.get(page.key)! : id(),
          { position, icon },
        );
        batches.page(pid);
        // The content of a synced block: not in the page tree.
        if (page.synced) await updatePage(pid, { synced: 1 });
        made.add(pid);
        spaces.set(pid, spaceId);
        pageIds.set(page.key, pid);
        placed.add(page.key);
      }, (count) => progress("create", count, ordered.length));
      for (const day of days.values()) if (day.existing) existingDays.add(day.id);
      if (!early) recordIds();
    }
    // Files: stored once, at the page that uses them first – written to the
    // uploads outside a transaction (a file in a ZIP streamed, #673), a
    // batch of them then recorded in one; a failure removes the batch's
    // files (those recorded go with their pages).
    if (used.size) mkdirSync(dir, { recursive: true });
    const usedFiles = [...used];
    for (let at = 0; at < usedFiles.length; ) {
      const start = performance.now();
      const fileRows: [string, string, string, string, number, string][] = [];
      const written: string[] = [];
      try {
        do {
          const [key, pageKey] = usedFiles[at++];
          const file = tree.files.get(key)!;
          const known = fileUrls.get(key);
          const fid = known ? known.url.slice("/api/files/".length) : id();
          const name = known?.name ?? sanitizeFileName(file.name, "datei");
          const mime = known?.mime ?? verifiedMime(file.mime, importFileHead(file));
          written.push(fid);
          const size = await writeZipData("data" in file ? file.data : file, resolve(dir, fid));
          fileRows.push([fid, databaseId || pageIds.get(pageKey)!, name, mime, size, user.id]);
          fileUrls.set(key, { url: `/api/files/${fid}`, name, mime });
        } while (at < usedFiles.length && performance.now() - start < BATCH_MS);
        // Cluster mode: each file in the bucket before it is recorded.
        await forEachLimited(fileRows, PUBLISH_AT_ONCE, ([fid]) => publishUpload(fid));
        await batches.step(async () => {
          for (let i = 0; i < fileRows.length; i += FILE_ROWS) {
            const chunk = fileRows.slice(i, i + FILE_ROWS);
            await orm.insert(filesTable).values(chunk.map(([id, page_id, name, mime, size, created_by]) => ({ id, page_id, name, mime, size, created_by })));
          }
        });
      } catch (error) {
        for (const fid of written) rmSync(resolve(dir, fid), { force: true });
        throw error;
      }
    }
    // Covers: an image stored at its page.
    if (!databaseId)
      await batches.each(
        ordered.filter(({ page }) => {
          const cover = page.cover ? fileUrls.get(page.cover) : undefined;
          return cover && isImage(cover.mime) && used.get(page.cover!) === page.key;
        }),
        async ({ page }) => await updatePage(pageIds.get(page.key)!, { cover: fileUrls.get(page.cover!)!.url }),
      );
    let rows = 0;
    if (databaseId) {
      const notes = ordered.filter(({ page }) => !page.folder);
      const folderOf = (page: ImportPage) => {
        const names: string[] = [];
        let parent = page.parent;
        while (parent && byKey.has(parent) && names.length < 20) {
          names.unshift(byKey.get(parent)!.title);
          parent = byKey.get(parent)!.parent;
        }
        return names.join(" / ").slice(0, 200);
      };
      const tags = [...new Set(notes.flatMap(({ page }) => page.tags || []))].slice(0, 300);
      const folders = [...new Set(notes.map(({ page }) => folderOf(page)).filter(Boolean))].slice(0, 300);
      const fields: Field[] = [
        { id: "title", name: ct("Name", "Name"), type: "text" },
        { id: "imp_tags", name: ct("Tags", "Tags"), type: "multiselect", options: tags },
        { id: "imp_created", name: ct("Erstellt", "Created"), type: "date" },
        { id: "imp_updated", name: ct("Geändert", "Updated"), type: "date" },
        ...(folders.length ? [{ id: "imp_folder", name: ct("Ordner", "Folder"), type: "select", options: folders } satisfies Field] : []),
        ...(notes.some(({ page }) => page.url) ? [{ id: "imp_url", name: ct("Quelle", "Source"), type: "url" } satisfies Field] : []),
      ];
      // Frontmatter properties as further columns (#670).
      const columns = propertyColumns(notes.map(({ page }) => page), tree.propertyTypes, fields, tree.report);
      fields.push(...columns.fields);
      // Tags keep the colours of the source, the rest get them in turn (#242).
      const tagColors = Object.fromEntries(tags.flatMap((name) => (tree.tagColors?.[name] ? [[name, tagColorFrom(tree.tagColors[name])]] : [])));
      if (Object.keys(tagColors).length) fields[1].optionColors = tagColors;
      colorOptions(fields);
      await batches.step(
        async () =>
          await updateDatabase(databaseId!, {
            fields: JSON.stringify(fields),
            views: JSON.stringify([{ id: id(), name: ct("Tabelle", "Table"), type: "table", filters: [], sorts: [] }]),
          }),
      );
      await batches.each(notes, async ({ page }, i) => {
        const rid = rowIds.get(page.key)!;
        const document = page.html ? storedCleanDocument(resolveHtml(prepared(page.key).html)) : null;
        const folder = folderOf(page);
        const cells = {
          ...columns.cells(page),
          title: page.title.slice(0, 1000),
          imp_tags: (page.tags || []).filter((t) => tags.includes(t)),
          ...(!!day(page.created) && { imp_created: day(page.created) }),
          ...(!!day(page.updated) && { imp_updated: day(page.updated) }),
          ...(!!folder && folders.includes(folder) && { imp_folder: folder }),
          ...(!!page.url && /^https?:\/\//i.test(page.url) && { imp_url: page.url.slice(0, 2000) }),
        };
        await orm.insert(rowsTable).values({
          id: rid,
          page_id: databaseId!,
          cells: JSON.stringify(cells),
          position: i,
          created_by: user.id,
          updated_by: user.id,
          content: document?.html ?? "",
          created_at: sqlTime(page.created) ?? nowText(),
          updated_at: sqlTime(page.updated || page.created) ?? nowText(),
        });
        if (document?.html) await insertRowDocument(rid, document);
        rows++;
      }, (count) => progress("write", count, notes.length));
    } else {
      const placeholders = new Map([...pageIds].map(([key, pid]) => [pageRef(key), pid]));
      const dayBodies = new Map<string, { title: string; body: string }[]>();
      const meta: MetaContext = { spaces, manage: new Map(), hints: tree.propertyTypes };
      // Records of the imported databases, written after the pages in
      // batches of their own (a database may have thousands).
      const recordWrites: (() => Promise<void>)[] = [];
      await batches.each(ordered, async ({ page }) => {
        const pid = pageIds.get(page.key)!;
        if (page.kind === "whiteboard" && page.board) {
          const urls = await storeBoardImages(user, pid, workspaceId, page.board);
          // Cards of documents that are records' content show the record.
          const recordOf = new Map([...records].map(([key, record]) => [pageRef(key), record]));
          const board = recordOf.size
            ? { ...page.board, items: page.board.items.map((item) => (item.type === "card" && item.pageId && recordOf.has(item.pageId) ? { ...item, ...recordOf.get(item.pageId)! } : item)) }
            : page.board;
          await writeWhiteboard(pid, boardState(board, urls), placeholders);
          return;
        }
        if (page.kind === "notebook") {
          // Each sheet with its page of the PDF as background (modules/notebooks/notebook.ts):
          // the stored file's id stands for itself.
          const sheets = (page.notebook?.sheets || []).flatMap((sheet) => {
            const file = fileUrls.get(sheet.file);
            const fid = file?.url.slice("/api/files/".length);
            return fid ? [{ background: { file: fid, page: sheet.page, width: sheet.width, height: sheet.height } }] : [];
          });
          if (sheets.length) await importNotebook(pid, { paper: {}, sheets }, new Map(sheets.map((s) => [s.background.file, s.background.file])), user.id);
          return;
        }
        if (page.kind === "database" && page.database) {
          const { views, rows: rowsOf } = page.database;
          // Relations name their database by its placeholder (Notion): the
          // page it became; a target outside the import leaves the relation
          // without database (its cells empty).
          const fields = page.database.fields.map((f) => {
            if (f.type !== "relation" || !f.relationPage?.startsWith("fp-import://page/")) return f;
            const target = pageIds.get(decodeKey(f.relationPage.slice("fp-import://page/".length)));
            return { ...f, relationPage: target || "" };
          });
          const relations = fields.filter((f) => f.type === "relation");
          colorOptions(fields);
          await updateDatabase(pid, { fields: JSON.stringify(fields), views: JSON.stringify(views) });
          // Settings (a deck's card mapping) before the records: the card
          // index sees them as they come (modules/platform/db.ts study triggers).
          if (page.database.settings) await updateDatabase(pid, { settings: JSON.stringify(page.database.settings) });
          rowsOf.slice(0, tree.maxRows ?? MAX_IMPORT_ROWS).forEach((record, i) => recordWrites.push(async () => {
            const own = record.key ? records.get(record.key) : undefined;
            const rid = record.id || (own?.pageId === pid ? own.rowId : id());
            const document = record.html ? storedCleanDocument(resolveHtml(record.html)) : null;
            // Relation cells name records of the import by their placeholder.
            const cells = relations.length ? { ...record.cells } : record.cells;
            for (const f of relations) {
              const links = cells[f.id];
              if (!Array.isArray(links)) continue;
              cells[f.id] = links.flatMap((link) => {
                const value = importText.safeParse(link).data;
                if (value === undefined) return [];
                if (!value.startsWith("fp-import://page/")) return [value];
                const target = records.get(decodeKey(value.slice("fp-import://page/".length)));
                return target && f.relationPage && target.pageId === f.relationPage ? [target.rowId] : [];
              });
            }
            await orm.insert(rowsTable).values({
              id: rid,
              page_id: pid,
              cells: JSON.stringify(cells),
              position: i,
              created_by: user.id,
              updated_by: user.id,
              content: document?.html ?? "",
              created_at: sqlTime(record.created) ?? nowText(),
              updated_at: sqlTime(record.updated) ?? nowText(),
              icon: importIcon(record.icon) || "",
            });
            if (document?.html) await insertRowDocument(rid, document);
            rows++;
          }));
          return;
        }
        const doc = ready.get(page.key);
        ready.delete(page.key);
        const body = doc?.html ?? documentBody(page);
        // Tags and frontmatter properties become the page's (#70,
        // modules/documents/page-properties-server.ts).
        await importPageMeta(user, workspaceId, pid, page, tree.tagColors, meta);
        if (page.journalDate) {
          dayBodies.set(pid, [...(dayBodies.get(pid) || []), { title: page.title, body }]);
          return;
        }
        await updateDocument(pid, doc ?? storedCleanDocument(body));
        // Aliases and the source's time of the last change: one statement,
        // after the content.
        const set = [
          ...(page.aliases?.length ? [["aliases", storedAliases(page.aliases.slice(0, 10))] as const] : []),
          ...(page.updated ? [["updated_at", sqlTime(page.updated)] as const] : []),
          ...(page.created ? [["created_at", sqlTime(page.created)] as const] : []),
        ];
        if (set.length) await updatePage(pid, Object.fromEntries(set));
      }, (count) => progress("write", count, ordered.length));
      await batches.each(recordWrites, (write) => write());
      await batches.each([...dayBodies], async ([pid, bodies]) => {
        // Several documents of one day, or text added to a day that already
        // has some, follow under their title.
        const titled = bodies.length > 1 || existingDays.has(pid);
        const body = cleanHtml(bodies.map((b) => (titled ? `<h2>${esc(b.title)}</h2>` : "") + b.body).join(""));
        if (existingDays.has(pid)) appends.push({ pageId: pid, html: body });
        else await updateDocument(pid, storedCleanDocument(body));
      });
    }
    // Templates (#116): saved templates of the workspace, category "other";
    // their files go with them (template_files), as when saving one – in
    // one transaction with the check of the workspace's quota.
    const templateWarnings = !tree.templates?.length ? [] : await batches.step(async () => {
    const quota = await quotaCheckpoint(workspaceId);
    const warnings = await writeTemplates(user, workspaceId, tree, preview.templateVisibility || "private", batches.template, (template) => {
      const own = new Map<string, { url: string; name: string; mime: string }>();
      const stored: { original: string; name: string; mime: string; data: Buffer }[] = [];
      let skipped = 0;
      for (const html of templateHtml(template))
        for (const match of html.matchAll(PLACEHOLDER)) {
          const key = decodeKey(match[2]);
          const file = match[1] === "file" ? tree.files.get(key) : undefined;
          if (!file || own.has(key)) continue;
          if (stored.length >= TEMPLATE_FILES || importFileSize(file) > TEMPLATE_FILE_BYTES) {
            skipped++;
            continue;
          }
          const data = importFileData(file);
          const entry = { original: id(), name: sanitizeFileName(file.name, "datei"), mime: verifiedMime(file.mime, data), data };
          stored.push(entry);
          own.set(key, { url: `/api/files/${entry.original}`, name: entry.name, mime: entry.mime });
        }
      // Fresh block ids, as the pages get (#88).
      return { resolve: (html: string) => (html ? resolveHtml(documentAnchors(html, "", true).html, own) : ""), files: stored, skipped };
    });
    await quota();
    return warnings;
    });
    // The import report (modules/import-export/importers/report.ts): each entry with a link
    // to the page or record it concerns – in the last transaction, which
    // also ends the run's record.
    const recordTitles = new Map(
      tree.pages.flatMap((p) => (p.database?.rows || []).flatMap((r) => (r.key ? [[r.key, String(r.cells.title ?? "")]] : []))),
    );
    const report = await batches.finish(async () => {
      // Still a place for it (a throw here deletes the run).
      if (parentId) await requireImportParent(user, workspaceId, spaceId, parentId);
      return writeImportReport(user, workspaceId, spaceId, sourceName(tree.source, tree.title), tree.report, (entry) => {
        const url = entry.page ? pageUrl(entry.page) : null;
        if (!url || !entry.page) return null;
        return { href: url, title: sources.get(entry.page)?.title || recordTitles.get(entry.page) || ct("Ohne Titel", "Untitled") };
      }, parentId);
    });
    const rootIds = databaseId
      ? [databaseId]
      : [...new Set(ordered.filter(({ page }) => !page.parent || !pageIds.has(page.parent)).map(({ page }) => pageIds.get(page.key)!))];
    return { ...preview, warnings: [...preview.warnings, ...templateWarnings], rootIds, rows, ...(!!databaseId && { databaseId }), ...(!!report && { report }) };
  })().catch(async (cause: unknown) => {
    await batches.abort();
    throw cause;
  });
  for (const append of appends)
    try {
      await appendHtmlToPage(user, append);
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      result.warnings.push(`Ein Journaltag konnte nicht ergänzt werden: ${error.message}`);
    }
  return result;
}

// The templates of an import (#116), each as the template a person saves
// from a page: a document's HTML, or a database's fields, views and
// records; tags as the template's meta, the emoji as its icon.
async function writeTemplates(
  user: Identity,
  workspaceId: string,
  tree: ImportTree,
  visibility: "workspace" | "private",
  // Each template saved (the import's record, modules/import-export/importers/batches.ts).
  saved: (templateId: string) => void,
  prepare: (template: ImportTemplate) => { resolve: (html: string) => string; files: { original: string; name: string; mime: string; data: Buffer }[]; skipped: number },
) {
  const warnings: string[] = [];
  let skipped = 0;
  for (const template of tree.templates || []) {
    const files = prepare(template);
    skipped += files.skipped;
    const icon = importIcon(template.icon);
    const meta = template.tags?.length ? { meta: { tags: template.tags.map((name) => ({ name, ...(!!tree.tagColors?.[name] && { color: tree.tagColors[name] }) })) } } : {};
    let payload: string;
    if (template.kind === "database" && template.database) {
      const parsed = savedDatabaseTemplateSchema.safeParse({
        database: { fields: template.database.fields, views: template.database.views },
        rows: template.database.rows.slice(0, MAX_IMPORT_ROWS).map((row, i) => ({ id: id(), cells: row.cells, content: files.resolve(row.html), position: i })),
      });
      if (!parsed.success) {
        warnings.push(`Vorlage „${template.name}“ konnte nicht übernommen werden.`);
        continue;
      }
      payload = JSON.stringify({ ...parsed.data, ...(!!icon && { icon }), ...meta });
    } else payload = JSON.stringify({ html: files.resolve(template.html), ...(!!icon && { icon }), ...meta });
    if (payload.length > MAX_TEMPLATE_PAYLOAD) {
      warnings.push(`Vorlage „${template.name}“ konnte nicht übernommen werden.`);
      continue;
    }
    const templateId = id();
    saved(templateId);
    await orm.insert(templatesTable).values({
      id: templateId,
      workspace_id: workspaceId,
      name: template.name.slice(0, 500) || ct("Ohne Titel", "Untitled"),
      kind: template.kind,
      payload,
      created_by: user.id,
      visibility,
      category: "other",
    });
    for (const file of files.files)
      await orm.insert(templateFilesTable).values({ id: id(), template_id: templateId, original_id: file.original, name: file.name, mime: file.mime, data: file.data });
  }
  if (skipped) warnings.push(`${skipped} Anhänge von Vorlagen über 10 MB oder über 200 je Vorlage werden nicht übernommen.`);
  return warnings;
}

// An attachment of an import as the editor inserts an upload
// (modules/screens/ui/editor.tsx upload): a PDF with its preview, audio and video
// with a player, anything else as a link. The title arrives escaped.
// The types attachmentHtml shows as a block of their own (a PDF preview,
// an audio or video player) rather than a link.
const embeddedBlock = (mime: string) => mime === "application/pdf" || /^(?:audio|video)\//.test(mime);
export function attachmentHtml(file: { url: string; mime: string } | undefined, title: string) {
  if (!file) return `<p>${title}</p>`;
  const url = esc(file.url);
  if (file.mime === "application/pdf") return `<div data-pdf="${url}" data-title="${title}" data-display="full"><a href="${url}">${title}</a></div>`;
  if (String(file.mime).startsWith("audio/")) return `<audio src="${url}" controls></audio>`;
  if (String(file.mime).startsWith("video/")) return `<video src="${url}" controls></video>`;
  return `<p><a href="${url}">${title}</a></p>`;
}

// A page icon from another tool: one emoji (a sequence such as a flag or a
// family counts as one), never a link or a file.
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3)/u;
const importText = z.string();
export function importIcon(value: Parameters<typeof importText.safeParse>[0]): string | null {
  if (value == null) return null;
  const icon = importText.safeParse(value).data?.trim();
  if (!icon || icon.length > 32 || /\s/.test(icon) || !EMOJI.test(icon)) return null;
  return pageIconSchema.safeParse(icon).success ? icon : null;
}

// What importPageMeta asks once per import instead of once per page (#594):
// the space of each page the import made, who may create definitions in a
// space, the workspace's members by name; the property types decided for
// the whole import (#598).
type MetaContext = { spaces: Map<string, string>; manage: Map<string, boolean>; people?: (name: string) => string | undefined; hints?: PropertyHints };
// The tags (with the source's colours) and frontmatter properties of an
// imported page; new properties only for workspace owners.
async function importPageMeta(user: Identity, workspaceId: string, pageId: string, page: ImportPage, colors: Record<string, string> = {}, context: MetaContext) {
  const spaceId =
    context.spaces.get(pageId) ?? (await orm.select({ space_id: pagesTable.space_id }).from(pagesTable).where(eq(pagesTable.id, pageId)).limit(1))[0]?.space_id;
  if (!spaceId) return;
  let manage = context.manage.get(spaceId);
  if (manage === undefined) context.manage.set(spaceId, (manage = await canManageScope(user, workspaceId, spaceId)));
  const fromFront = page.properties
    ? (await frontmatterMeta(page.properties, workspaceId, (context.people ??= await memberByName(workspaceId)), { createDefinitions: manage, spaceId, hints: context.hints })).meta
    : {};
  await applyPortableMeta(
    user,
    { id: pageId, workspace_id: workspaceId, space_id: spaceId },
    {
      tags: [...(page.tags || []).map((name) => ({ name, color: colors[name] })), ...(fromFront.tags || [])],
      properties: fromFront.properties,
    },
    { createDefinitions: manage },
  );
}
