import { z } from "zod";
import { escapeInline } from "@/modules/shared/inline-markdown";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { posix, resolve } from "node:path";
import Papa from "papaparse";
import { eq } from "drizzle-orm";
import { all, id, one } from "@/modules/platform/db";
import { foldName } from "@/modules/shared/fold-name";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { archiveFileLimit, streamedFileLimit } from "@/modules/instance/read-zip";
import { HttpError } from "@/modules/platform/http-error";
import { ARCHIVE_LIMIT } from "@/modules/platform/zip-write";
import { requireMember, spaceRole } from "@/modules/workspaces/permissions";
import { LAZY_ZIP_TEXT, LAZY_ZIP_TOTAL, readZip, readZipFile } from "./archive";
import { extractZipEntry, writeZipData, zipText, type ZipData } from "./zip-file";
import { importRun } from "./importers/batches";
import { importScratchDir } from "./importers/upload";
import { jobProgress } from "@/modules/platform/background-jobs";
import { decodeName, nameKey } from "@/modules/platform/zip-names";
import { exportName, exportTitle, NOTION_ID } from "./zip-import-fields";
export { exportTitle };
import { createPage } from "@/modules/workspaces/seed";
import { cleanHtmlAsync, storedDocument } from "@/modules/document-model/document-server";
import { markdownToHtmlAsync } from "./markdown-import";
import { splitFrontmatter } from "./frontmatter";
import { RECORD_WORDS, SUBPAGE_WORDS } from "./export-words";
import { frontmatterAliases, storedAliases } from "@/modules/shared/aliases";
import { numberedInFrontmatter } from "@/modules/document-model/block-captions";
import { applyPortableMeta, canManageScope, frontmatterMeta, memberByName } from "@/modules/documents/page-properties-server";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { enforceUserStorage } from "@/modules/admin/user-limits";
import { boardState, storeBoardImages } from "@/modules/whiteboards/whiteboard-import-server";
import { writeWhiteboard } from "@/modules/whiteboards/whiteboard";
import { BOARD_IMPORT_LIMITS, BoardImportError, parseBoardFile, type ImportedBoard } from "@/modules/whiteboards/whiteboard-import";
import { drawingTitle, isExcalidrawMarkdown } from "./excalidraw-markdown";
import { excalidrawNoteBoard, type DrawingFile, type DrawingProblem } from "./importers/excalidraw-note";
import type { Field, Identity, Row, Space } from "@/modules/shared/types";
import { maxImportEntries, maxImportPages, tooManyPages, importReport } from "./importers/types";
import { documentAnchors, findAnchor, pendingAnchor, resolvePendingAnchors } from "./import-anchors";
import { forEachAsync } from "@/modules/shared/each-async";
import { isNotionHtml, notionHtmlPage, notionOptionColors, notionPageProperties, notionTableRows, notionTimes } from "./importers/notion-html";
import { matchRecordPages, notionIdOf } from "./importers/notion-tree";
import { colorOptions } from "@/modules/database-model/option-colors";
import type { PageTagColor } from "@/modules/document-model/page-properties";
import { notionCsvColumns, notionPropertyTypes, notionDate, relationItems, type NotionType, type RelationItem } from "./importers/notion-props";
import { writeImportReport } from "./importers/report";
import { ct } from "@/modules/platform/content-locale";
import { publishUpload } from "@/modules/platform/storage";
import { IMPORT_MAX_ROWS } from "@/modules/databases/import-batches";

const updatePage = (pageId: string, values: Partial<typeof pagesTable.$inferInsert>) => orm.update(pagesTable).set(values).where(eq(pagesTable.id, pageId));
const updateRow = (rowId: string, values: Partial<typeof rowsTable.$inferInsert>) => orm.update(rowsTable).set(values).where(eq(rowsTable.id, rowId));
const updateDatabase = (pageId: string, values: Partial<typeof databasesTable.$inferInsert>) =>
  orm.update(databasesTable).set(values).where(eq(databasesTable.page_id, pageId));

// Imports Markdown/CSV exports (Notion, AppFlowy, Obsidian-like folders):
// every .md becomes a document, every .csv a database; a folder named like a
// page holds its subpages; files referenced from Markdown become attachments;
// Excalidraw and draw.io drawings – and those of Obsidian's Excalidraw
// plugin, *.excalidraw.md (#935) – become whiteboards. Notion's HTML export
// (#234) is read the same way: its .html pages become documents
// (modules/import-export/importers/notion-html.ts) – with toggles, callouts and colours –, the
// CSV beside a database's HTML table the database.
// Records of one CSV of the ZIP (a database): as many as the CSV import into
// a database takes (modules/databases/import-batches.ts IMPORT_MAX_ROWS) – they are written
// in short transactions like everything here (modules/import-export/importers/batches.ts).
export const MAX_IMPORT_ROWS = IMPORT_MAX_ROWS;
const mimeTypes = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "text/plain",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  zip: "application/zip",
};

const isKnownExtension = (ext: string): ext is keyof typeof mimeTypes => ext in mimeTypes;

type Node = {
  key: string; // path without extension, e.g. "Wiki abc/Seite def"
  path: string;
  kind: "document" | "database" | "whiteboard";
  title: string;
  depth: number;
};
function nodeKey(path: string) {
  return path.replace(/\.(md|html?|csv|excalidraw|drawio)$/i, "").replace(/_all$/i, "");
}
// A data source of a Notion database of several: "<DB> <id>_<source> <id>"
// (its records in "<DB>/<source>/"). Notion names an unnamed one "New
// data source".
const UNNAMED_SOURCE = "New data source";
function dataSource(key: string) {
  const match = /^(?:(.*) )?([0-9a-f]{32})_(.+) [0-9a-f]{32}$/i.exec(posix.basename(key));
  return match && { at: posix.dirname(key), database: match[1] ?? "", id: match[2], source: match[3] };
}

// The page each folder of the ZIP belongs to. Older Notion exports, and
// every other source, name the folder like the page ("Title <id>/" beside
// "Title <id>.md"). Notion's current export names it by the title alone
// ("Title/" beside "Title <id>.md" or "Title <id>.csv") and tells two of one
// title apart by "Title abcd-wxyz" (the id's first and last four digits).
// `own`: the page whose folder it is, if one is found. `page`: the same, or
// for a folder of a title that several pages share, the page of the folder
// it lies in (the twins' parent), so its pages stay below that one.
// `twins`: the pages that share such a folder, for a page in it that one of
// them names. `keys`: the pages, the only owners. `entries`: every path of the ZIP, so a
// folder holding only attachments ("Title abcd-wxyz/bild.png") claims its page.
export function folderPages(keys: Iterable<string>, entries: Iterable<string>) {
  const all = new Set(keys);
  // Pages by folder and title, and by folder, title and short id.
  const byTitle = new Map<string, string[]>(),
    byShort = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, at: string, key: string) => {
    const list = map.get(at);
    if (list) list.push(key);
    else map.set(at, [key]);
  };
  const folders = new Set<string>();
  const addFolders = (path: string) => {
    for (let dir = posix.dirname(path); dir !== "." && !folders.has(dir); dir = posix.dirname(dir)) folders.add(dir);
  };
  for (const key of all) {
    const match = /^(.*) ([0-9a-f]{32})$/i.exec(key);
    if (match) {
      const pageId = match[2].toLowerCase();
      add(byTitle, match[1], key);
      add(byShort, `${match[1]} ${pageId.slice(0, 4)}-${pageId.slice(-4)}`, key);
    }
    const source = dataSource(key);
    if (source?.database) add(byTitle, posix.join(source.at, source.database, source.source), key);
    addFolders(key);
  }
  for (const path of entries) addFolders(path);
  const shortOf = (folder: string) => /^(.*) ([0-9a-f]{4}-[0-9a-f]{4})$/i.exec(folder);
  // A level below a twin's folder ("Untitled abcd-wxyz/Team <id>.md")
  // Notion names the folders by the twin's title alone ("Untitled/Team/").
  const byTitleAlone = new Map<string, string[]>();
  for (const key of all) {
    const parts = /^(.*) [0-9a-f]{32}$/i.exec(key)?.[1].split("/") ?? [];
    let alone = false;
    for (let i = 0; i < parts.length - 1; i++) {
      const short = shortOf(parts[i]);
      if (!short || !byShort.has([...parts.slice(0, i), `${short[1]} ${short[2].toLowerCase()}`].join("/"))) continue;
      parts[i] = short[1];
      alone = true;
    }
    if (alone) add(byTitleAlone, parts.join("/"), key);
  }
  const own = new Map<string, string>(),
    claimed = new Set<string>(),
    shared = new Set<string>();
  for (const folder of folders) {
    if (all.has(folder)) own.set(folder, folder);
    const short = shortOf(folder);
    if (own.has(folder) || !short) continue;
    const matches = byShort.get(`${short[1]} ${short[2].toLowerCase()}`) || [];
    if (matches.length === 1) {
      own.set(folder, matches[0]);
      claimed.add(matches[0]);
    }
  }
  // The one unclaimed page of the folder's full name (also where it ends
  // like a short id that names no page: "Release abcd-1234/").
  for (const folder of folders) {
    if (own.has(folder)) continue;
    const title = shortOf(folder)?.[1];
    const matches = (byTitle.get(folder) || []).filter((key) => !claimed.has(key));
    if (matches.length === 1) own.set(folder, matches[0]);
    else if ((byTitle.get(folder) || []).length > 1 || (title !== undefined && (byTitle.get(title) || []).length > 1)) shared.add(folder);
  }
  for (const folder of folders) {
    const matches = own.has(folder) || shared.has(folder) ? [] : byTitleAlone.get(folder) || [];
    if (matches.length === 1) own.set(folder, matches[0]);
  }
  const page = (folder: string): string => own.get(folder) ?? (shared.has(folder) ? page(posix.dirname(folder)) : folder);
  const twins = (folder: string) => (shared.has(folder) ? [...new Set([...(byTitle.get(folder) || []), ...(byTitle.get(shortOf(folder)?.[1] ?? "") || [])])] : []);
  return { own: (folder: string) => own.get(folder) ?? folder, page, twins };
}

// Notion writes a link's path with spaces as %20 but "#", "(" and ")" as
// they are ("Treffen%20#14/bild.png", "Seite（Entwurf)/bild.png"): Markdown
// cuts it at the "#" or the unmatched ")". Where marked reads a link whose
// path up to a later ")" of the line names an entry of the ZIP, the link
// keeps it whole (modules/document-model/markdown-html.ts wholePathLinks) –
// not where the path before a "#" is a page (a link to its heading; an
// image is never one).
function exportPaths(from: string, exists: (path: string) => boolean, isPage: (path: string) => boolean) {
  const resolved = (href: string) => posix.normalize(posix.join(posix.dirname(from), decodeName(href)));
  return (href: string, kind: "link" | "image") => {
    try {
      if (kind === "link" && href.includes("#") && isPage(resolved(href.slice(0, href.indexOf("#"))))) return false;
      return exists(resolved(href));
    } catch {
      return false;
    }
  };
}

// The entries the import reads as text at once (pages, tables, drawings,
// the README of a Flowplan export); everything else of a ZIP on disk stays
// in it until it is written (modules/import-export/archive.ts readZipFile).
const TEXT_ENTRY = /\.(md|html?|csv|excalidraw|drawio)$|(^|\/)README\.txt$/i;
const sizeOf = (data: ZipData) => (Buffer.isBuffer(data) ? data.length : data.size);
const bytesOf = (data: ZipData) => (Buffer.isBuffer(data) ? data : data.read());

// The upload: its bytes (up to 100 MB, read in memory), or the path of the
// upload on disk (POST /api/import/zip, up to the import limit,
// modules/import-export/importers/upload.ts). `scratch`: a folder for the part ZIPs of a
// Notion export, removed after the import.
type ZipSource = Buffer | { path: string };
async function entriesOf(source: ZipSource, scratch: () => string) {
  let entries: Map<string, ZipData>;
  if (Buffer.isBuffer(source)) {
    // One budget for the outer ZIP and every inner one.
    const budget = { left: 512 * 1024 * 1024 };
    const outer = await readZip(source, { foreign: true, maxEntries: maxImportEntries(), budget });
    entries = outer;
    const names = [...outer.keys()];
    if (names.length && names.every((n) => /\.zip$/i.test(n))) {
      const merged = new Map<string, ZipData>();
      for (const inner of outer.values())
        for (const [name, data] of await readZip(inner, {
          foreign: true,
          maxEntries: maxImportEntries(),
          budget,
        }))
          merged.set(name, data);
      entries = merged;
    }
  } else {
    // From disk (0.12.3): text within LAZY_ZIP_TEXT at once, attachments
    // when they are written; the zip-bomb checks of readZipFile.
    const size = statSync(source.path).size;
    let total = Math.max(LAZY_ZIP_TOTAL, 2 * size),
      text = LAZY_ZIP_TEXT;
    // Attachments are streamed where they are written: up to the upload limit.
    const lazyEntryBytes = await streamedFileLimit();
    entries = await readZipFile(source.path, { maxEntries: maxImportEntries(), eager: (name) => TEXT_ENTRY.test(name), totalBytes: total, textBytes: text, nestedZipBytes: total, lazyEntryBytes });
    const names = [...entries.keys()];
    const partZips = names.length > 0 && names.every((n) => /\.zip$/i.test(n));
    // Only part ZIPs may be larger than a ZIP inside an export otherwise.
    if (!partZips) {
      const max = Math.max(ARCHIVE_LIMIT, await archiveFileLimit());
      if (names.some((n) => /\.zip$/i.test(n) && sizeOf(entries.get(n)!) > max)) throw new HttpError(413, "Entpacktes Archiv überschreitet das Größenlimit.");
    }
    // Notion's part ZIPs: each streamed into a file of the scratch folder
    // (checked as it is unpacked) and read from there in turn, with one
    // budget for all of them.
    if (partZips) {
      const merged = new Map<string, ZipData>();
      let part = 0;
      for (const inner of entries.values()) {
        if (Buffer.isBuffer(inner) || !inner.zip) continue;
        const path = resolve(scratch(), `part-${++part}.zip`);
        await extractZipEntry(inner.zip, path);
        const read = await readZipFile(path, { maxEntries: maxImportEntries(), eager: (name) => TEXT_ENTRY.test(name), totalBytes: total, textBytes: text, lazyEntryBytes });
        for (const [name, data] of read) {
          total -= sizeOf(data);
          if (TEXT_ENTRY.test(name)) text -= sizeOf(data);
          merged.set(name, data);
        }
      }
      entries = merged;
    }
  }
  // A single top folder around everything is not a page.
  const tops = new Set([...entries.keys()].map((n) => n.split("/")[0]));
  if (tops.size === 1) {
    const [top] = [...tops];
    if ([...entries.keys()].every((n) => n.startsWith(top + "/")))
      entries = new Map(
        [...entries].map(([n, d]) => [n.slice(top.length + 1), d]),
      );
  }
  return entries;
}

export { importDate, inferField } from "./zip-import-fields";

// A file a drawing of the Excalidraw plugin embeds ([[image.png]], #935):
// beside the drawing, at that path from the top, or the first of that name
// anywhere (Obsidian's attachment folder). Read only when it is not larger
// than a board picture may be.
function zipDrawingFiles(entries: Map<string, ZipData>): (from: string) => DrawingFile {
  const byPath = new Map<string, string>(),
    byName = new Map<string, string>();
  for (const name of [...entries.keys()].sort()) {
    if (!byPath.has(nameKey(name))) byPath.set(nameKey(name), name);
    if (!byName.has(nameKey(posix.basename(name)))) byName.set(nameKey(posix.basename(name)), name);
  }
  return (from) => (target) => {
    const clean = target.replace(/\\/g, "/").replace(/^\.?\//, "");
    const path =
      byPath.get(nameKey(posix.normalize(posix.join(posix.dirname(from), clean)))) ?? byPath.get(nameKey(clean)) ?? byName.get(nameKey(posix.basename(clean)));
    const data = path ? entries.get(path) : undefined;
    if (!path || !data) return null;
    return { name: path, read: () => (sizeOf(data) > BOARD_IMPORT_LIMITS.imageBytes ? null : bytesOf(data)) };
  };
}
// Row pages repeat the properties as "Name: value" lines below the title.
function rowBody(markdown: string) {
  const lines = markdown.replace(/^﻿/, "").split("\n");
  let i = 0;
  if (/^#\s/.test(lines[0] || "")) i++;
  while (i < lines.length && !lines[i].trim()) i++;
  while (i < lines.length && /^[^:\n]{1,100}: /.test(lines[i])) i++;
  return lines.slice(i).join("\n").trim();
}

// The record pages of databases and the rows of their CSVs. A page in a
// database's folder takes the next free row of its name's title (the
// pages in the folder of the database's full name first), unless its
// heading is another row's title ("A|B" is written as "AB <id>.md", which
// may be the name of a row of its own). A Notion record
// (its name ends in its id) that no row takes so falls back to its
// heading: its name lost what a file name cannot hold ("|||" becomes
// " <id>.md", beside the CSV), or it is "Untitled" for an empty title.
// Beside the CSVs it may be a record of any database of its folder. Where
// a title has several pages or rows, the properties Notion writes below
// the heading pick the row: exactly the row's filled cells. Rows alike in
// every cell take their pages only when they are as many. A page that
// fits no row, a row of several alike, or one of rows of several
// databases, stays a page.
// `data`: a CSV's header and rows. `markdown`: the page's text.
export type RecordTable = { key: string; folder: string; data: string[][] };
export type RecordPage = { key: string; database?: string; folder: string; name: string; notion: boolean; markdown?: () => string };
export function recordRows(tables: RecordTable[], pages: RecordPage[]) {
  type Row = { table: RecordTable; index: number; taken?: boolean; signature?: string };
  const add = <T,>(map: Map<string, T[]>, key: string, item: T) => {
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  };
  // Free rows by database and title, and by folder and title.
  const inTable = new Map<string, Row[]>(),
    inFolder = new Map<string, Row[]>();
  for (const table of tables)
    for (let index = 0; index < table.data.length - 1; index++) {
      const row = { table, index };
      const title = (table.data[index + 1][0] || "").trim().slice(0, 10000).normalize("NFC");
      add(inTable, `${table.key}\u0000${title}`, row);
      add(inFolder, `${table.folder}\u0000${title}`, row);
    }
  const found = new Map<string, { database: string; row: number }>();
  const take = (page: RecordPage, row: Row) => {
    row.taken = true;
    found.set(page.key, { database: row.table.key, row: row.index });
  };
  const norm = (value: string) => value.replace(/\r\n?/g, "\n").trim().normalize("NFC");
  const signature = (cells: [string, string][]) =>
    cells
      .flatMap(([name, value]) => (norm(value) ? [`${norm(name)}\u0000${norm(value)}`] : []))
      .sort()
      .join("\u0001");
  const rowSignature = (row: Row) => {
    const header = row.table.data[0];
    return (row.signature ??= signature(row.table.data[row.index + 1].slice(1).map((value, j): [string, string] => [header[j + 1] || "", value])));
  };
  const markdownOf = (page: RecordPage) => (page.markdown?.() ?? "").replace(/\r\n?/g, "\n");
  const match = (rows: Row[], candidates: { page: RecordPage; markdown: string }[]) => {
    const rowsOf = new Map<string, Row[]>(),
      pagesOf = new Map<string, RecordPage[]>();
    for (const row of rows) if (!row.taken) add(rowsOf, rowSignature(row), row);
    for (const { page, markdown } of candidates) add(pagesOf, signature(recordProperties(markdown)), page);
    for (const [key, list] of pagesOf) {
      const fit = rowsOf.get(key);
      // Rows of one signature are alike: as many pages take them in order.
      if (fit && fit.length === list.length && fit.every((row) => row.table === fit[0].table)) list.forEach((page, i) => take(page, fit[i]));
    }
  };
  const headingOf = (markdown: string) => /^#[ \t]+([^\n]*)/.exec(markdown)?.[1].trim();
  // A heading that names another row of the database than the file name does.
  const namesOther = (page: RecordPage) => {
    if (!page.notion || page.name === "Untitled") return false;
    const heading = headingOf(markdownOf(page));
    return !!heading && heading !== page.name && inTable.has(`${page.database}\u0000${heading.normalize("NFC")}`);
  };
  const named = new Map<string, RecordPage[]>();
  for (const page of pages)
    if (page.database !== undefined && page.name && !namesOther(page)) add(named, `${page.database}\u0000${page.name.normalize("NFC")}`, page);
  for (const [key, list] of named) {
    const rows = inTable.get(key);
    if (rows?.length === 1) take(list[0], rows[0]);
    else if (rows) match(rows, list.map((page) => ({ page, markdown: markdownOf(page) })));
  }
  // The rest of Notion's records by their headings: in a database's folder
  // first, then beside the CSVs.
  const groups = new Map<string, { rows: Row[]; pages: { page: RecordPage; markdown: string }[] }>();
  for (const inDatabase of [true, false])
    for (const page of pages) {
      if (found.has(page.key) || !page.notion || (page.database !== undefined) !== inDatabase) continue;
      const markdown = markdownOf(page);
      const heading = headingOf(markdown);
      const title = !page.name ? heading || "" : page.name === "Untitled" ? "" : heading !== undefined && heading !== page.name ? heading : null;
      if (title === null) continue;
      const at = `${page.database ?? page.folder}\u0000${title.normalize("NFC")}`;
      const group = groups.get(`${inDatabase}\u0000${at}`);
      if (group) group.pages.push({ page, markdown });
      else groups.set(`${inDatabase}\u0000${at}`, { rows: (inDatabase ? inTable : inFolder).get(at) || [], pages: [{ page, markdown }] });
    }
  for (const group of groups.values()) {
    const rows = group.rows.filter((row) => !row.taken);
    if (group.rows.length === 1 && rows.length === 1 && group.pages.length === 1) take(group.pages[0].page, rows[0]);
    else if (rows.length) match(rows, group.pages);
  }
  return found;
}
// The properties Notion writes below a record's heading: "Name: value"
// lines up to the first empty line, a value of several lines continued.
function recordProperties(markdown: string) {
  const lines = markdown.split("\n");
  let i = /^#\s/.test(lines[0] || "") ? 1 : 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const found: [string, string][] = [];
  for (; i < lines.length && lines[i].trim(); i++) {
    const match = /^([^:\n]{1,100}): (.*)$/.exec(lines[i]);
    if (match) found.push([match[1], match[2]]);
    else if (found.length) found[found.length - 1][1] += `\n${lines[i]}`;
    else break;
  }
  return found;
}
// A Notion record page no row took (its database's CSV is not in the
// export, or no row fits): the property lines below its heading become
// the page's properties instead of a paragraph of text. Only a paragraph
// right below the heading made of two or more "Name: value" lines and
// nothing else: Notion writes each block of a page as its own paragraph,
// so a page's own first paragraph is one line. A value that is a whole
// date as Notion writes it ("June 5, 2026 11:24 AM") becomes a date;
// anything else stays text. `source`: the line that gave each name's value
// (by its folded name).
const WHOLE_DATE = /^(?:[A-Z][a-z]+ \d{1,2}, \d{4}(?: (?:1[0-2]|0?[1-9]):[0-5]\d [AP]M)?|\d{4}-\d{2}-\d{2}(?:[T ](?:[01]\d|2[0-3]):[0-5]\d)?)$/;
function orphanRecordProperties(markdown: string) {
  const lines = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  if (!/^#\s/.test(lines[0] || "")) return null;
  let i = 1;
  while (i < lines.length && !lines[i].trim()) i++;
  const found: { name: string; value: string; line: string }[] = [];
  for (; i < lines.length; i++) {
    const match = /^([^:\n]{1,100}): (.*)$/.exec(lines[i]);
    if (!match) break;
    found.push({ name: match[1], value: match[2].trim(), line: lines[i] });
  }
  if (found.length < 2 || (i < lines.length && lines[i].trim())) return null;
  const data: Record<string, string> = {};
  const source = new Map<string, number>();
  found.forEach(({ name, value }, index) => {
    // Names alike but for case or spaces are one property: the first value.
    if (!value || source.has(foldName(name))) return;
    data[name] = (WHOLE_DATE.test(value) && notionDate(value)) || value;
    source.set(foldName(name), index);
  });
  return { data, found, source, rest: lines.slice(i).join("\n") };
}

// The properties of a Flowplan record file: its frontmatter.
function frontmatterProperties(markdown: string) {
  const { flowplan, ...own } = splitFrontmatter(markdown).data;
  const computed = z.util.isObject(flowplan) ? flowplan : {};
  return new Map(Object.entries({ ...computed, ...own }).map(([name, value]) => [name, Array.isArray(value) ? value.join(", ") : String(value ?? "")]));
}

// Day files of journals in a Flowplan export: <journal folder>/YYYY/MM/
// YYYY-MM-DD.md below a Markdown page (the journal: <folder>/index.md or
// <folder>.md). The heading is the day's title; a second file of the same
// journal and date is left out instead of becoming another day.
function flowplanDays(nodes: Map<string, Node>, text: (path: string) => string) {
  const days = new Map<string, { journal: string; date: string; title: string; skip?: boolean }>();
  const seen = new Set<string>();
  for (const node of [...nodes.values()].sort((a, b) => a.key.localeCompare(b.key))) {
    if (node.kind !== "document") continue;
    const match = /^(?:(.*)\/)?(\d{4})\/(\d{2})\/((\d{4})-(\d{2})-(\d{2}))$/.exec(node.key);
    if (!match || match[2] !== match[5] || match[3] !== match[6]) continue;
    const date = match[4];
    if (new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) continue;
    const folder = match[1] || "";
    const journal = [folder, folder ? `${folder}/index` : "index"].find((key) => key && nodes.get(key)?.kind === "document");
    if (!journal) continue;
    const heading = /^#\s+([^\n]+)/m.exec(splitFrontmatter(text(node.path)).body)?.[1]?.trim();
    const key = `${journal}\u0000${date}`;
    days.set(node.key, { journal, date, title: (heading || date).slice(0, 500), skip: seen.has(key) });
    seen.add(key);
  }
  return days;
}

// Flowplan's own Markdown export (modules/import-export/markdown-export.ts; README.txt and
// index.md at the top). A page export: index.md is the page, pages/ holds
// every page below it side by side, with "## Unterseiten" lists naming each
// page's children; a database is pages/<title>-<id>.md plus tables/<id>.csv
// and its record documents records/<id>/*.md. A space export holds one such
// folder (<title>-<id>/) per top-level page and an index.md listing them;
// a sub-space (#1708) is a folder of the same layout inside, its index.md
// naming the space in the frontmatter – it becomes a page with the
// sub-space's pages below it.
// Returns each page's parent and title from that structure, the records of
// each database, and leaves out what is no page (the space's list, comments
// and versions of the history option).
const SUBPAGES = new RegExp(`\\n+## (?:${SUBPAGE_WORDS.join("|")})\\n+((?:- \\[[^\\n]*(?:\\n|$))+)\\s*$`);
// Its README's first line, in every language: "K-Note Markdown export"
// ("Flowplan Markdown export" in older files and upstream's),
// "Export Markdown de Flowplan", "Экспорт Flowplan в Markdown" …
const FLOWPLAN_README = /^\ufeff?(?=[^\n]*(?:Flowplan|K-Note))(?=[^\n]*Markdown)/;
// The CSV of a database in it. A record of one property without a value is
// an empty line, and texts that start like a spreadsheet formula carry an
// apostrophe the export put in front.
function flowplanCsv(csv: string) {
  const { data } = Papa.parse<string[]>(csv.replace(/\r?\n$/, ""));
  // [^!-\uffff]: a control character or a space.
  const guarded = /^'(?=[^!-\uffff]*[=+\-@]|[\t\r\n])/;
  return data.filter((row) => data[0].length === 1 || row.length > 1 || row[0]).map((row) => row.map((value) => value.replace(guarded, "")));
}
// The record files in the order of the CSV: the first link of each row of
// the table in the database's Markdown.
function recordLinks(markdown: string) {
  const lines = markdown.split("\n");
  const links: { title: string; href: string }[] = [];
  for (let i = lines.findIndex((line) => /^\|(?: --- \|)+\s*$/.test(line)) + 1; i > 0 && lines[i]?.startsWith("| "); i++) {
    const link = /^\| \[((?:\\.|[^\\\]])*)\]\(<?([^>\n)]+\.md)>?\)/.exec(lines[i]);
    links.push({ title: link?.[1] ?? "", href: link?.[2] ?? "" });
  }
  return links;
}
const letters = (text: string) => text.replaceAll("&amp;", "").replaceAll("<br>", "").replace(/[^\p{L}\p{M}\p{N}]/gu, "").toLowerCase();
function flowplanLayout(entries: Map<string, ZipData>, nodes: Map<string, Node>, text: (path: string) => string) {
  const readme = entries.get("README.txt");
  if (!entries.has("index.md") || !FLOWPLAN_README.test(readme ? zipText(readme) : "")) return null;
  const folderIndex = /^((?:[^/]+\/)*)[^/]+\/index$/;
  // The folders of sub-spaces ("" the space itself), then the folders of
  // the top-level pages directly in one of them.
  const spaces = new Set([""]);
  for (const key of [...nodes.keys()].filter((key) => folderIndex.test(key)).sort((a, b) => a.split("/").length - b.split("/").length)) {
    const flowplan = spaces.has(folderIndex.exec(key)![1]) && nodes.get(key)!.kind === "document" ? splitFrontmatter(text(nodes.get(key)!.path)).data.flowplan : null;
    if (z.util.isObject(flowplan) && "space" in flowplan) spaces.add(key.slice(0, -"index".length));
  }
  const units = [...nodes.keys()]
    .filter((key) => folderIndex.test(key) && spaces.has(folderIndex.exec(key)![1]))
    .map((key) => key.slice(0, -"index".length))
    // The nearest folder first (unitOf).
    .sort((a, b) => b.length - a.length);
  // A space export: the space's own list is no page.
  if (units.length) nodes.delete("index");
  else units.push("");
  const unitOf = (key: string) => units.find((unit) => key.startsWith(unit));
  // What lies in a sub-space's folder goes below its page.
  const parents = new Map<string, string>(
      units.flatMap((unit) => {
        const above = folderIndex.exec(`${unit}index`)?.[1];
        return above ? [[`${unit}index`, `${above}index`] as const] : [];
      }),
    ),
    records = new Map<string, string[]>(),
    recordTitles = new Map<string, string>(),
    databases = new Map<string, string>(),
    // Record documents: their "## Unterseiten" lists name their sub-pages (#231).
    recordNodes = new Map<string, string>();
  const recordTitle = z.string();
  const heading = (path: string | null) => (path ? /^#\s+([^\n]+)/m.exec(splitFrontmatter(text(path)).body)?.[1]?.trim() : undefined);
  // A database's own Markdown file once its CSV took its place.
  const markdownOf = (node: Pick<Node, "key" | "path">) => (/\.md$/i.test(node.path) ? node.path : entries.has(`${node.key}.md`) ? `${node.key}.md` : null);
  for (const node of nodes.values()) {
    const unit = unitOf(node.key);
    if (unit === undefined || /\.comments$|\.versions\//.test(node.key)) {
      if (unit !== undefined) nodes.delete(node.key);
      continue;
    }
    const rest = node.key.slice(unit.length);
    // tables/<id>.csv: the database of pages/<title>-<id>.md, or of index.md.
    const table = /^tables\/([0-9a-f-]{36})$/.exec(rest);
    if (table && node.kind === "database") {
      nodes.delete(node.key);
      const page = [...nodes.values()].find((n) => n.kind === "document" && n.key.startsWith(`${unit}pages/`) && n.key.endsWith(`-${table[1]}`)) || nodes.get(`${unit}index`);
      if (page && !databases.has(page.key)) {
        Object.assign(page, { kind: "database", path: node.path });
        databases.set(page.key, table[1]);
      }
      continue;
    }
    const record = /^records\/([0-9a-f-]{36})\/[^/]+$/.exec(rest);
    if (record && node.kind === "document") {
      nodes.delete(node.key);
      recordNodes.set(node.key, node.path);
      const list = records.get(`${unit}\u0000${record[1]}`) || [];
      list.push(node.key);
      records.set(`${unit}\u0000${record[1]}`, list);
      const { data } = splitFrontmatter(text(node.path));
      recordTitles.set(node.key, recordTitle.safeParse(data.title).data ?? heading(node.path) ?? "");
      continue;
    }
    const title = heading(markdownOf(node));
    if (title) node.title = title.slice(0, 500);
    else if (rest.startsWith("pages/")) node.title = node.title.replace(/-[0-9a-f-]{36}$/, "") || node.title;
  }
  // Parents from the "## Unterseiten" lists.
  const ancestor = (key: string, of: string) => {
    for (let at: string | undefined = key; at; at = parents.get(at)) if (at === of) return true;
    return false;
  };
  for (const node of [...nodes.values(), ...[...recordNodes].map(([key, path]) => ({ key, path, kind: "document" as const }))]) {
    const markdown = recordNodes.has(node.key) ? node.path : markdownOf(node);
    const list = (markdown && SUBPAGES.exec(text(markdown))?.[1]) || "";
    for (const link of list.matchAll(/^- \[[^\n]*\]\(<?([^>\n)]+\.md)>?\)$/gm)) {
      let target: string;
      try {
        target = nodeKey(posix.normalize(posix.join(posix.dirname(node.key), decodeName(link[1]))));
      } catch {
        continue;
      }
      if (target !== node.key && nodes.has(target) && !parents.has(target) && !ancestor(node.key, target)) parents.set(target, node.key);
    }
  }
  const rowPages = new Map<string, string[]>();
  for (const [key, dbId] of databases) rowPages.set(key, records.get(`${unitOf(key)}\u0000${dbId}`) || []);
  // Record files whose table is not in the ZIP: pages below their database's
  // page, or the page of the folder.
  const orphans = new Map<string, string>();
  for (const [group, keys] of records) {
    const [unit, dbId] = group.split("\u0000");
    if ([...databases].some(([key, table]) => table === dbId && unitOf(key) === unit)) continue;
    const page = [...nodes.keys()].find((key) => key.startsWith(`${unit}pages/`) && key.endsWith(`-${dbId}`)) ?? `${unit}index`;
    for (const key of keys) orphans.set(key, page);
  }
  // Which file each row of a database's CSV has, as its table says it;
  // null when the two do not list the same records.
  const rowFiles = (database: string, rows: string[][]) => {
    const path = markdownOf(nodes.get(database)!);
    const links = path ? recordLinks(text(path)) : [];
    const known = new Set(rowPages.get(database));
    if (links.length !== rows.length) return null;
    const files = new Map<number, string>();
    for (const [i, { title, href }] of links.entries()) {
      const own = rows[i][0] || "";
      if (letters(title) !== letters(own) && !(!own.trim() && RECORD_WORDS.includes(title))) return null;
      try {
        const key = nodeKey(posix.normalize(posix.join(posix.dirname(database), decodeName(href))));
        if (known.delete(key)) files.set(i, key);
      } catch {}
    }
    return { matched: files, unmatched: [...known] };
  };
  return { parents, rowPages, recordTitles, orphans, rowFiles };
}

export async function importZip(
  user: Identity,
  workspaceId: string,
  spaceId: string,
  source: ZipSource,
) {
  await requireMember(user, workspaceId, "editor");
  // Raw: the whole row as a Space for spaceRole().
  const space = await one<Space>(
    "SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL",
    spaceId,
    workspaceId,
  );
  if (!space || !["editor", "owner"].includes(await spaceRole(user, space) || ""))
    throw new HttpError(403, "Keine Schreibrechte im Zielbereich.");
  // Part ZIPs of a Notion export unpacked to disk: removed afterwards
  // (else swept with the import uploads, modules/import-export/importers/upload.ts).
  let scratch: string | null = null;
  try {
    return await importEntries(user, workspaceId, spaceId, await entriesOf(source, () => (scratch ??= importScratchDir(user.id))));
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

async function importEntries(user: Identity, workspaceId: string, spaceId: string, entries: Map<string, ZipData>) {
  // An Obsidian vault (its settings folder): wikilinks, embeds, folder
  // notes and tags need the vault importer (modules/import-export/importers/obsidian.ts).
  if ([...entries.keys()].some((name) => name.startsWith(".obsidian/"))) {
    const { parseObsidian } = await import("./importers/obsidian");
    const { writeImport } = await import("./importers/write");
    const result = await writeImport(user, workspaceId, spaceId, parseObsidian(entries));
    return { rootIds: result.rootIds, pages: result.pages + result.folders, rows: 0, files: result.files };
  }
  // Notion exports "Name.csv" (current view) and "Name_all.csv" (all rows).
  // HTML pages count where they are Notion's, or where the ZIP has no
  // Markdown at all; a database's HTML table gives way to its CSV.
  const nodes = new Map<string, Node>();
  const withMarkdown = [...entries.keys()].some((path) => /\.md$/i.test(path));
  const isHtml = (path: string) => /\.html?$/i.test(path);
  const text = (path: string) => zipText(entries.get(path)!).replace(/^﻿/, "");
  // The first line's heading of a Markdown page: its title as written.
  const markdownHeading = (path: string) => /^#[ \t]+([^\n]*)/.exec(text(path))?.[1].trim();
  // A drawing of Obsidian's Excalidraw plugin (#935) is a whiteboard.
  const isDrawing = (path: string) => /\.md$/i.test(path) && isExcalidrawMarkdown(path, text(path));
  for (const path of entries.keys()) {
    const kind = /\.md$/i.test(path)
      ? isDrawing(path)
        ? "whiteboard"
        : "document"
      : isHtml(path)
        ? !withMarkdown || isNotionHtml(bytesOf(entries.get(path)!).subarray(0, 64 * 1024).toString("utf8"))
          ? "document"
          : null
        : /\.csv$/i.test(path)
          ? "database"
          : /\.(excalidraw|drawio)$/i.test(path)
            ? "whiteboard"
            : null;
    if (!kind) continue;
    const key = nodeKey(path);
    const existing = nodes.get(key);
    const replaces = existing && ((kind === "database" && (/_all\.csv$/i.test(path) || isHtml(existing.path))) || (kind === "document" && !isHtml(path) && isHtml(existing.path)));
    if (existing && !replaces)
      continue;
    nodes.set(key, {
      key,
      path,
      kind,
      // A Markdown page whose name lost its title ("|||" → " <id>.md") keeps its heading's.
      title: (!exportName(posix.basename(path)) && kind === "document" && /\.md$/i.test(path) && markdownHeading(path)?.slice(0, 500)) || exportTitle(posix.basename(path)),
      depth: key.split("/").length,
    });
  }
  // Notion's data sources (dataSource): named by their database, and
  // "<DB> – <source>" where it has several; one named like its database
  // whose CSV is the database's own, cell for cell, is a copy of it: left
  // out, its records' folder the database's (folders below).
  const sources = [...nodes.values()].flatMap((node) => {
    const found = node.kind === "database" ? dataSource(node.key) : null;
    return found ? [{ node, ...found, base: posix.join(found.at, `${found.database} ${found.id}`) }] : [];
  });
  const named = new Map<string, number>();
  for (const { base, source } of sources) if (source !== UNNAMED_SOURCE) named.set(base, (named.get(base) || 0) + 1);
  const csvData = (path: string) => JSON.stringify(Papa.parse<string[]>(text(path), { skipEmptyLines: true }).data);
  const copyOf = new Map<string, string>();
  for (const { node, database, source, base } of sources) {
    const own = nodes.get(base);
    if (database && source === database && own?.kind === "database" && csvData(own.path) === csvData(node.path)) {
      copyOf.set(node.key, base);
      continue;
    }
    node.title = (
      source === UNNAMED_SOURCE
        ? database || ct("Ohne Titel", "Untitled")
        : !database || database === "Untitled"
          ? source
          : source === database || (named.get(base) || 0) <= 1
            ? database
            : `${database} – ${source}`
    ).slice(0, 500);
  }
  // Notion's HTML pages, read once: their title and content.
  const htmlPages = new Map<string, ReturnType<typeof notionHtmlPage>>();
  const htmlPage = (path: string) => {
    if (!htmlPages.has(path)) htmlPages.set(path, notionHtmlPage(text(path)));
    return htmlPages.get(path)!;
  };
  for (const node of nodes.values())
    if (node.kind === "document" && isHtml(node.path)) node.title = (htmlPage(node.path).title || node.title).slice(0, 500);
  // The file of each document (record pages leave the list of nodes below).
  const documentPath = new Map([...nodes.values()].filter((node) => node.kind === "document").map((node) => [node.key, node.path]));
  const layout = flowplanLayout(entries, nodes, text);
  // Markdown pages inside a database folder are its records.
  const rowPages = new Map<string, string[]>(layout?.rowPages);
  // Before the record pages leave the nodes: a folder may be a record's.
  const owners = folderPages(nodes.keys(), entries.keys());
  for (const key of copyOf.keys()) nodes.delete(key);
  const folders = {
    own: (folder: string) => copyOf.get(owners.own(folder)) ?? owners.own(folder),
    page: (folder: string) => copyOf.get(owners.page(folder)) ?? owners.page(folder),
  };
  const sourcesOf = (key: string) => [`${key}.html`, `${key}.htm`, `${key}.md`, `${key}.csv`, `${key}_all.csv`].filter((path) => entries.has(path));
  // Two pages of one title share a folder in Notion's newer exports: a page
  // in it belongs to the one whose files name its id (#1719). Named by none
  // or by both, it stays beside them and the report says so.
  const twinOf = new Map<string, string>();
  const ambiguous: string[] = [];
  const idsIn = new Map<string, Set<string>>();
  const namedBy = (page: string) => {
    let ids = idsIn.get(page);
    if (!ids) {
      const found = sourcesOf(page).flatMap((path) => text(path).replaceAll("%20", " ").match(/(?<![0-9a-f])[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}/gi) || []);
      ids = new Set(found.map((id) => id.replaceAll("-", "").toLowerCase()));
      idsIn.set(page, ids);
    }
    return ids;
  };
  if (!layout)
    for (const key of nodes.keys()) {
      const twins = owners.twins(posix.dirname(key)).filter((page) => page !== key);
      if (!twins.length) continue;
      const nid = notionIdOf(key);
      const naming = nid ? twins.filter((page) => namedBy(page).has(nid)) : [];
      if (naming.length === 1) twinOf.set(key, copyOf.get(naming[0]) ?? naming[0]);
      else ambiguous.push(key);
    }
  // The title a record page is matched by.
  const recordTitle = (key: string) => {
    const path = documentPath.get(key);
    return layout?.recordTitles.get(key) ?? (path && isHtml(path) ? htmlPage(path).title : null) ?? exportName(posix.basename(key));
  };
  // A page in a database's folder is a record where a row of the CSV takes
  // it (recordRows; NFC: a CSV may compose "é" differently from the ZIP's
  // names): first the pages in the folder of the database's full name
  // ("Title <id>/"), then those in the folder of its title alone ("Title/"),
  // then a page whose name holds no title beside the CSVs (Notion puts it
  // there). A page no row takes stays a page below the database.
  const inDatabase = new Map<string, { full: RecordPage[]; short: RecordPage[] }>();
  const beside: RecordPage[] = [];
  const databasesIn = new Map<string, Node[]>();
  for (const node of nodes.values()) {
    if (node.kind !== "database") continue;
    const list = databasesIn.get(posix.dirname(node.key));
    if (list) list.push(node);
    else databasesIn.set(posix.dirname(node.key), [node]);
  }
  for (const node of nodes.values()) {
    if (node.kind !== "document") continue;
    const folder = posix.dirname(node.key);
    const parent = nodes.get(twinOf.get(node.key) ?? folders.own(folder));
    const page = {
      key: node.key,
      folder,
      name: recordTitle(node.key),
      notion: !layout && NOTION_ID.test(posix.basename(node.key)),
      markdown: /\.md$/i.test(node.path) ? () => text(node.path) : undefined,
    };
    if (parent?.kind === "database") {
      let found = inDatabase.get(parent.key);
      if (!found) inDatabase.set(parent.key, (found = { full: [], short: [] }));
      (folders.own(folder) === folder ? found.full : found.short).push({ ...page, database: parent.key });
    } else if (!layout && !exportName(posix.basename(node.path)) && databasesIn.has(folder)) beside.push(page);
  }
  const tables = new Set([...inDatabase.keys()].map((key) => nodes.get(key)!));
  for (const folder of new Set(beside.map((page) => page.folder))) for (const database of databasesIn.get(folder)!) tables.add(database);
  // The row of each record page the CSV's rows took (rowPages).
  const recordRow = new Map<string, number>();
  const takenRow = (database: string, key: string, row: number) => {
    recordRow.set(key, row);
    const list = rowPages.get(database);
    if (!list) rowPages.set(database, [key]);
    else if (!list.includes(key)) list.push(key);
    nodes.delete(key);
  };
  const withoutRow: string[] = [];
  // A record file of a Flowplan export without a row: a page below its database.
  const keepAsPage = (key: string, parent: string) => {
    nodes.set(key, {
      key,
      path: documentPath.get(key) ?? `${key}.md`,
      kind: "document",
      title: (layout?.recordTitles.get(key) || exportTitle(posix.basename(key))).slice(0, 500),
      depth: 1,
    });
    layout?.parents.set(key, parent);
    withoutRow.push(key);
  };
  const csvRows = (path: string) => (layout ? flowplanCsv(text(path)) : Papa.parse<string[]>(text(path), { skipEmptyLines: true }).data);
  // Notion's HTML records say which row they are: the database's table
  // names their ids, their own table the properties (#1719). The records of
  // a Flowplan export go by title, in order.
  const matchPages = (database: string, keys: string[]) => {
    const path = nodes.get(database)?.path;
    if (!path || !keys.length) return;
    const [header = [], ...records] = csvRows(path);
    if (records.length > MAX_IMPORT_ROWS) return; // refused below
    const table = sourcesOf(database).find(isHtml);
    const titles = new Set(records.map((record) => record[0]));
    // A record without a title has the word for "Record" in its file.
    const titleOf = (key: string) => {
      const title = recordTitle(key);
      return layout && RECORD_WORDS.includes(title) && !titles.has(title) ? "" : title;
    };
    const { matched, unmatched } = layout?.rowFiles(database, records) ?? matchRecordPages(
      header,
      records,
      keys.map((key) => {
        const page = documentPath.get(key);
        return {
          key,
          title: titleOf(key),
          properties: () => (page && layout ? frontmatterProperties(text(page)) : page && isHtml(page) ? notionPageProperties(text(page)) : new Map<string, string>()),
        };
      }),
      table ? notionTableRows(text(table)) : [],
    );
    for (const [row, key] of matched) takenRow(database, key, row);
    // Notion's stay nodes: they may still find a row by their heading (recordRows).
    if (!layout) return;
    for (const key of unmatched) keepAsPage(key, database);
    rowPages.set(database, keys.filter((key) => recordRow.has(key)));
  };
  const isHtmlPage = (key: string) => isHtml(documentPath.get(key) ?? "");
  for (const [database, keys] of layout?.rowPages ?? []) matchPages(database, [...keys]);
  for (const [key, page] of layout?.orphans ?? []) keepAsPage(key, page);
  for (const [database, { full, short }] of inDatabase) matchPages(database, [...full, ...short].map((page) => page.key).filter(isHtmlPage));
  const inFolders = [...inDatabase.values()].flatMap(({ full, short }) => [...full, ...short]);
  for (const [key, { database, row }] of recordRows(
    [...tables].map((database) => ({ key: database.key, folder: posix.dirname(database.key), data: csvRows(database.path) })),
    [...inFolders.filter((page) => !isHtmlPage(page.key)), ...beside],
  ))
    takenRow(database, key, row);
  withoutRow.push(...inFolders.map((page) => page.key).filter((key) => nodes.has(key)));
  // The record made of each record page, for links to it and the pages below it.
  const recordIds = new Map([...recordRow.keys()].map((key) => [key, id()] as const));
  // The pages of a record (#231): Notion puts them in a folder named like
  // the record page, next to it in the database's folder (a Flowplan
  // export lists them in the record's document). They go below the record
  // – created below its database, placed under the record once it exists.
  const recordDatabase = new Map<string, string>();
  for (const [database, keys] of rowPages) for (const key of keys) recordDatabase.set(key, database);
  if (!nodes.size)
    throw new HttpError(
      400,
      "Die ZIP-Datei enthält keine Markdown-, CSV-, Excalidraw- oder draw.io-Dateien.",
    );
  // The same page limit as the other importers (#82).
  if (nodes.size > maxImportPages()) throw new HttpError(413, tooManyPages(nodes.size));
  // Journals of a Flowplan export (#49): days at <journal folder>/2026/10/
  // 2026-10-27.md become the days of that journal again, one per date.
  const days = flowplanDays(nodes, text);
  for (const [key, day] of days) if (day.skip) nodes.delete(key);
  // A page's parent: a journal for its days, in a Flowplan export the page
  // whose list names it, otherwise the page of its folder.
  const folderKey = (key: string) => days.get(key)?.journal ?? layout?.parents.get(key) ?? twinOf.get(key) ?? folders.page(posix.dirname(key));
  // Below a record: its database is the page's parent.
  const parentKey = (key: string) => recordDatabase.get(folderKey(key)) ?? folderKey(key);
  const recordOf = (key: string) => (recordDatabase.has(folderKey(key)) ? folderKey(key) : undefined);
  if (layout)
    for (const node of nodes.values()) {
      node.depth = 1;
      for (let at = parentKey(node.key); nodes.has(at) && node.depth <= nodes.size; at = parentKey(at)) node.depth++;
    }
  const withSubpages = new Set(layout ? [...nodes.keys()].map(parentKey) : []);
  // Drawings are read before anything is written; one that cannot be read
  // becomes a board with a note saying why.
  // A drawing of the Excalidraw plugin that cannot be read stays a page and
  // goes into the report (#935).
  const boards = new Map<string, ImportedBoard>();
  const drawingProblems = new Map<string, DrawingProblem[]>();
  const drawingFile = zipDrawingFiles(entries);
  for (const node of nodes.values())
    if (node.kind === "whiteboard" && /\.md$/i.test(node.path)) {
      const read = excalidrawNoteBoard(text(node.path), drawingFile(node.path));
      if ("error" in read) {
        node.kind = "document";
        documentPath.set(node.key, node.path);
        drawingProblems.set(node.key, [
          { kind: "other", detail: ct(`Zeichnung nicht lesbar, als Seite übernommen: ${read.error}`, `Drawing could not be read, kept as a page: ${read.error}`) },
        ]);
        continue;
      }
      node.title = drawingTitle(node.title);
      boards.set(node.key, read.board);
      drawingProblems.set(node.key, read.problems);
    } else if (node.kind === "whiteboard")
      try {
        boards.set(node.key, await parseBoardFile(node.path, text(node.path)));
      } catch (error) {
        if (!(error instanceof BoardImportError)) throw error;
        boards.set(node.key, {
          format: /\.drawio$/i.test(node.path) ? "drawio" : "excalidraw",
          images: [],
          replaced: 1,
          items: [{ id: "n", type: "sticky", x: 0, y: 0, w: 320, h: 160, text: `${posix.basename(node.path)}: ${error.message}`, fill: "#ffc9c9", fontSize: 14 }],
        });
      }
  const journals = new Set([...days.values()].filter((d) => !d.skip).map((d) => d.journal));
  // Written in short transactions (modules/import-export/importers/batches.ts): other
  // requests write in between; a failure deletes what was made so far.
  // Documents and records are converted outside of them.
  const batches = importRun(user, workspaceId);
  return await (async () => {
    const pageIds = new Map<string, string>();
    const ordered = [...nodes.values()].sort(
      (a, b) => a.depth - b.depth || a.key.localeCompare(b.key, "de"),
    );
    await batches.each(ordered, async (node) => {
      const day = days.get(node.key);
      const parent = pageIds.get(parentKey(node.key)) || null;
      const created = await createPage(
        workspaceId,
        spaceId,
        user.id,
        day ? day.title : node.title,
        journals.has(node.key) ? "journal" : node.kind,
        parent,
      );
      if (day && parent)
        await updatePage(created, { journal_date: day.date, icon: "day", position: -Number(day.date.replaceAll("-", "")) });
      batches.page(created);
      pageIds.set(node.key, created);
    }, (count) => jobProgress(0.1 + (0.2 * count) / ordered.length, { phase: "create", done: count, total: ordered.length }));
    const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
    const uploaded = new Map<string, string>();
    // The files being written now; those recorded count as stored.
    let writing = 0;
    // Notion links to its pages (and their blocks) by the id at the end of
    // a file name: https://www.notion.so/Title-<id>#<block>.
    const notionPages = new Map<string, string>();
    const recordHref = (key: string) => {
      const [rid, page] = [recordIds.get(key), pageIds.get(recordDatabase.get(key) || "")];
      return rid && page ? `/#page=${page}&row=${rid}` : undefined;
    };
    const recordKeys = new Map(
      [...recordIds.keys()].flatMap((key) => {
        const nid = notionIdOf(key);
        return nid ? [[nid, key] as const] : [];
      }),
    );
    for (const node of ordered) {
      const match = NOTION_ID.exec(posix.basename(node.key));
      if (match && !notionPages.has(match[1].toLowerCase())) notionPages.set(match[1].toLowerCase(), pageIds.get(node.key)!);
    }
    // Resolves a Markdown link relative to its file inside the export.
    // Links to a block or heading (other.md#^id, other.md#Heading, #Heading
    // on the same page; #88) wait for the targets' ids (resolvePendingAnchors).
    const resolver =
      (from: string, pageId: string, self?: string) =>
      async (href: string, kind: "link" | "image") => {
        const notion = kind === "link" ? /^https?:\/\/(?:www\.|app\.)?notion\.(?:so|com)\/[^?#\s]*?([0-9a-f]{32})(?:\?[^#\s]*)?(?:#([0-9a-f]{32}))?$/i.exec(href) : null;
        const notionPage = notion && notionPages.get(notion[1].toLowerCase());
        if (notionPage) return notion![2] ? pendingAnchor(`/#page=${notionPage}`, notion![2]) : `/#page=${notionPage}`;
        const notionRecord = notion && recordKeys.get(notion[1].toLowerCase());
        const recordLink = notionRecord && recordHref(notionRecord);
        if (recordLink) return recordLink;
        if (/^(https?:|mailto:)/i.test(href)) return href;
        if (href.startsWith("#") && self && kind === "link" && href.length > 1) return pendingAnchor(`/#page=${self}`, href.slice(1));
        // Any other scheme ("chrome-extension:", RFC 3986) is no file of the ZIP.
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#")) return null;
        const fragment = href.includes("#") ? href.slice(href.indexOf("#") + 1) : "";
        let target: string;
        try {
          target = posix.normalize(
            posix.join(
              posix.dirname(from),
              decodeName(href.split("#")[0]),
            ),
          );
        } catch {
          return null;
        }
        // Plan.excalidraw names the plugin's drawing Plan.excalidraw.md (#935).
        const page = pageIds.get(nodeKey(target)) || (/\.excalidraw$/i.test(target) ? pageIds.get(target) : undefined);
        if (page && kind === "link") return fragment ? pendingAnchor(`/#page=${page}`, fragment) : `/#page=${page}`;
        // A record: opened in its database.
        const record = kind === "link" ? recordHref(nodeKey(target)) : undefined;
        if (record) return record;
        const data = entries.get(target);
        if (!data && (kind === "image" || /\.(pdf|png|jpe?g|gif|webp|avif|svg|zip|docx?|xlsx?|pptx?|odt|txt|mp3|m4a|wav|mp4|mov|webm)$/i.test(target)))
          report.add("file", ct(`„${posix.basename(target).slice(0, 200)}“ fehlt in der ZIP-Datei`, `“${posix.basename(target).slice(0, 200)}” is missing from the ZIP file`), pageId);
        if (!data || /\.(md|csv)$/i.test(target)) return null;
        if (uploaded.has(target)) return uploaded.get(target)!;
        const fid = id(),
          ext = target.split(".").pop()!.toLowerCase();
        const url = `/api/files/${fid}`;
        // Taken at once: the same file named twice while it is written.
        uploaded.set(target, url);
        writing += sizeOf(data);
        await enforceQuota(workspaceId, writing);
        await enforceUserStorage(user, writing);
        mkdirSync(dir, { recursive: true });
        // Written outside a transaction (an entry of a ZIP on disk streamed),
        // then recorded in one; removed again when that fails.
        try {
          const size = await writeZipData(data, resolve(dir, fid));
          await publishUpload(fid);
          await batches.step(
            async () =>
              await orm.insert(filesTable).values({
                id: fid,
                page_id: pageId,
                name: posix.basename(target).slice(0, 200),
                mime: isKnownExtension(ext) ? mimeTypes[ext] : "application/octet-stream",
                size,
                created_by: user.id,
              }),
          );
        } catch (error) {
          rmSync(resolve(dir, fid), { force: true });
          throw error;
        }
        writing -= sizeOf(data);
        return url;
      };
    // A Notion HTML page: its links and images resolved like Markdown's,
    // the result sanitised; what cannot be resolved loses its address.
    const htmlDocument = (path: string, pageId: string, self?: string) => {
      const resolve = resolver(path, pageId, self);
      for (const note of htmlPage(path).notes) report.add(note.kind, note.detail, pageId);
      return cleanHtmlAsync(htmlPage(path).html, async (tagName, attribs) => {
        const key = tagName === "a" ? "href" : tagName === "img" ? "src" : null;
        if (!key || !attribs[key]) return { tagName, attribs };
        const target = await resolve(attribs[key], tagName === "a" ? "link" : "image");
        const { [key]: _dropped, ...rest } = attribs;
        return { tagName, attribs: target ? { ...rest, [key]: target } : rest };
      });
    };
    const manageProperties = await canManageScope(user, workspaceId, spaceId),
      people = await memberByName(workspaceId);
    let rowCount = 0,
      boardImages = 0;
    const anchors = new Map<string, Map<string, string>>();
    const documents: { pid: string; html: string }[] = [];
    const recordDocs: { rid: string; html: string }[] = [];
    // The import report (modules/import-export/importers/report.ts): entries name the page
    // (and record) by its id.
    const report = importReport();
    for (const key of withoutRow) {
      const title = nodes.get(key)?.title;
      if (title !== undefined) report.add("other", ct(`„${title}“ passt zu keinem Eintrag der Tabelle, als Seite übernommen`, `“${title}” matches no record of the table, kept as a page`), pageIds.get(key));
    }
    for (const key of ambiguous) {
      const title = nodes.get(key)?.title;
      if (title !== undefined) report.add("other", ct(`Übergeordnete Seite von „${title}“ ist nicht eindeutig`, `The parent page of “${title}” is ambiguous`), pageIds.get(key));
    }
    for (const [key, problems] of drawingProblems) for (const problem of problems) report.add(problem.kind, problem.detail, pageIds.get(key));
    const databases = new Map<string, { fields: Field[]; path: string; title: string }>();
    const allRows: { rid: string; pid: string; title: string; cells: Row["cells"]; relations: { field: string; items: RelationItem[] }[] }[] = [];
    let converted = 0;
    for (const node of ordered) {
      await jobProgress(0.3 + (0.5 * converted) / ordered.length, { phase: "write", done: converted++, total: ordered.length });
      const pid = pageIds.get(node.key)!;
      if (node.kind === "whiteboard") {
        await batches.step(async () => {
          const urls = await storeBoardImages(user, pid, workspaceId, boards.get(node.key)!);
          boardImages += urls.size;
          await writeWhiteboard(pid, boardState(boards.get(node.key)!, urls));
        });
        continue;
      }
      if (node.kind === "document" && isHtml(node.path)) {
        const converted = documentAnchors(await htmlDocument(node.path, pid, pid), node.title, false);
        anchors.set(pid, converted.anchors);
        documents.push({ pid, html: converted.html });
        continue;
      }
      if (node.kind === "document") {
        // Obsidian aliases in the frontmatter become the page's aliases; a
        // frontmatter with nothing else (as Flowplan exports it) is dropped.
        const orphan = !layout && /\.md$/i.test(node.path) && NOTION_ID.test(posix.basename(node.key)) ? orphanRecordProperties(text(node.path)) : null;
        if (orphan) {
          const stored = await batches.step(async () => {
            const { meta } = await frontmatterMeta(orphan.data, workspaceId, people, { createDefinitions: manageProperties, spaceId });
            await applyPortableMeta(user, { id: pid, workspace_id: workspaceId, space_id: spaceId }, meta, { createDefinitions: manageProperties });
            const names = await all<{ name: string }>("SELECT d.name FROM page_property_values v JOIN page_property_defs d ON d.id=v.property_id WHERE v.page_id=?", pid);
            return new Set(names.map(({ name }) => foldName(name)));
          });
          // Only a line whose value was stored leaves the text: a repeated
          // name, an empty value or a value a property refused stays.
          const kept = orphan.found.filter(({ name }, index) => orphan.source.get(foldName(name)) !== index || !stored.has(foldName(name))).map(({ line }) => line);
          const body = [kept.join("\n"), orphan.rest].filter((part) => part.trim()).join("\n\n");
          const converted = documentAnchors(await markdownToHtmlAsync(body, resolver(node.path, pid, pid), { wholePath: exportPaths(node.path, (path) => entries.has(path), (path) => pageIds.has(nodeKey(path))) }), node.title, false);
          anchors.set(pid, converted.anchors);
          documents.push({ pid, html: converted.html });
          continue;
        }
        const { data, body: rest } = splitFrontmatter(text(node.path));
        const aliases = frontmatterAliases(data);
        const consumed = await batches.step(async () => {
          if (aliases.length) await updatePage(pid, { aliases: storedAliases(aliases) });
          if (numberedInFrontmatter(data)) await updatePage(pid, { caption_numbers: 1 });
          // Tags and properties (#70): known properties by name; other keys
          // become properties when the person manages them.
          const { meta, consumed } = await frontmatterMeta(data, workspaceId, people, { createDefinitions: manageProperties, spaceId });
          await applyPortableMeta(user, { id: pid, workspace_id: workspaceId, space_id: spaceId }, meta, { createDefinitions: manageProperties });
          return consumed;
        });
        // Flowplan's own keys (a journal day's id and date) go too.
        const taken = new Set(consumed.map((key) => key.trim().toLowerCase()));
        const keys = Object.keys(data).map((key) => key.trim().toLowerCase());
        const onlyAliases =
          (aliases.length || keys.includes("flowplan") || taken.size > 0) && keys.every((key) => ["aliases", "alias", "flowplan"].includes(key) || taken.has(key));
        // The first heading repeats the page title.
        let body = (onlyAliases ? rest.replace(/^\s*\n/, "") : text(node.path)).replace(/^#\s+[^\n]*\n?/, "");
        // A journal lists its days below; they are its days again.
        // So does a page of a Flowplan export its subpages.
        if (journals.has(node.key) || withSubpages.has(node.key)) body = body.replace(SUBPAGES, "\n");
        // Stored once all documents are read (block links, #88).
        const converted = documentAnchors(await markdownToHtmlAsync(body, resolver(node.path, pid, pid), { wholePath: exportPaths(node.path, (path) => entries.has(path), (path) => pageIds.has(nodeKey(path))) }), node.title, false);
        anchors.set(pid, converted.anchors);
        documents.push({ pid, html: converted.html });
        continue;
      }
      const [header = ["Name"], ...records] = csvRows(node.path);
      if (records.length > MAX_IMPORT_ROWS)
        throw new HttpError(
          413,
          `Maximal ${MAX_IMPORT_ROWS} Einträge je Tabelle.`,
        );
      rowCount += records.length;
      // Option colours (#242) and property types: Notion's HTML export has
      // them on the database's table and its record pages; otherwise the
      // types come from the values and the colours in turn.
      const htmlSources = [
        ...[...entries.keys()].filter((path) => isHtml(path) && nodeKey(path) === node.key),
        ...(rowPages.get(node.key) || []).map((key) => documentPath.get(key) || "").filter(isHtml),
      ];
      const notionColors = new Map<string, Map<string, PageTagColor>>();
      const notionTypes = new Map<string, NotionType>();
      const times = new Map<string, string>();
      for (const path of htmlSources)
        if (entries.has(path)) {
          notionOptionColors(text(path), notionColors);
          notionPropertyTypes(text(path), notionTypes);
          notionTimes(text(path), times);
        }
      const columns = notionCsvColumns(header.slice(0, 80), records, notionTypes, people, escapeInline, times);
      const fields = columns.map((c) => c.field);
      for (const f of fields) {
        const colors = notionColors.get(f.name);
        if ((f.type === "select" || f.type === "multiselect") && colors)
          f.optionColors = Object.fromEntries((f.options || []).flatMap((o) => (colors.has(o) ? [[o, colors.get(o)!]] : [])));
      }
      colorOptions(fields);
      // Formulas and rollups of the export are only their values (text).
      for (const column of columns)
        if (column.approximated)
          report.add(
            column.approximated,
            column.approximated === "formula"
              ? ct(`Formel „${column.field.name}“: Werte als Text übernommen`, `Formula “${column.field.name}”: values kept as text`)
              : column.approximated === "rollup"
                ? ct(`Rollup „${column.field.name}“: Werte als Text übernommen`, `Rollup “${column.field.name}”: values kept as text`)
                : ct(`Eigenschaft „${column.field.name}“ als Text übernommen`, `Property “${column.field.name}” kept as text`),
            pid,
          );
      databases.set(pid, { fields, path: node.path, title: node.title });
      // Default views may refer to default properties; start with a table.
      await batches.step(
        async () =>
          await updateDatabase(pid, {
            fields: JSON.stringify(fields),
            views: JSON.stringify([{ id: id(), name: "Tabelle", type: "table", filters: [], sorts: [] }]),
          }),
      );
      // The records: converted one by one, then written in batches.
      const rowWrites: (() => Promise<void>)[] = [];
      // Record pages: by the row they took.
      const pagesByRow = new Map(
        (rowPages.get(node.key) || []).flatMap((key) => {
          const row = recordRow.get(key);
          return row === undefined ? [] : [[row, key] as const];
        }),
      );
      await forEachAsync(records, async (record, i) => {
        const relationCells: { field: string; items: RelationItem[] }[] = [];
        let created: string | null = null,
          updated: string | null = null;
        const cells = Object.fromEntries(
          columns.flatMap((column, j) => {
            const raw = record[j] || "";
            if (column.relation) {
              relationCells.push({ field: column.field.id, items: relationItems(raw) });
              return [[column.field.id, []]];
            }
            if (column.timestamp) {
              const value = notionDate(raw);
              if (column.timestamp === "created") created = value || created;
              else updated = value || updated;
              return [];
            }
            return [[column.field.id, column.value(raw)]];
          }),
        );
        const title = String(cells.title || "");
        const pageKey = pagesByRow.get(i);
        // Flowplan's record documents: properties in the frontmatter (and
        // the CSV), the text below the heading.
        // A Notion HTML record page: its body (the properties are above it).
        const path = pageKey ? documentPath.get(pageKey) || `${pageKey}.md` : "";
        const markdown = !pageKey || isHtml(path)
          ? ""
          : layout
            ? splitFrontmatter(text(path)).body.replace(/^\s*#\s[^\n]*\n?/, "").replace(SUBPAGES, "\n").trim()
            : rowBody(text(path));
        const html = pageKey && isHtml(path)
          ? htmlPage(path).html.trim() ? await htmlDocument(path, pid) : ""
          : markdown
            ? await markdownToHtmlAsync(markdown, resolver(path, pid), { wholePath: exportPaths(path, (file) => entries.has(file), (file) => pageIds.has(nodeKey(file))) })
            : "";
        const rid = (pageKey && recordIds.get(pageKey)) || id();
        // Created and edited time of Notion's columns as the record's own.
        const stamp = (value: string | null) => (value ? value.replace("T", " ").slice(0, 16).padEnd(16, " 00:00").slice(0, 16) + ":00" : null);
        const [createdAt, updatedAt] = [stamp(created), stamp(updated)];
        const stored = JSON.stringify(cells);
        rowWrites.push(async () => {
          await orm.insert(rowsTable).values({ id: rid, page_id: pid, cells: stored, position: i, created_by: user.id, updated_by: user.id, content: html });
          // COALESCE(?, column): a time left out keeps the column's own.
          if (createdAt || updatedAt)
            await updateRow(rid, { created_at: createdAt ?? undefined, updated_at: updatedAt ?? createdAt ?? undefined });
        });
        allRows.push({ rid, pid, title, cells, relations: relationCells });
        if (html) recordDocs.push({ rid, html });
      });
      await batches.each(rowWrites, (write) => write());
    }
    // Relations (Notion): a cell names records by their record page's path,
    // Notion address or title – of this database or another of the export.
    const notionRecords = new Map<string, string>();
    for (const [key, rid] of recordIds) {
      const match = NOTION_ID.exec(posix.basename(key));
      if (match) notionRecords.set(match[1].toLowerCase(), rid);
    }
    const databaseOf = new Map(allRows.map((r) => [r.rid, r.pid]));
    const byTitle = new Map<string, string[]>();
    for (const r of allRows)
      if (r.title) {
        const same = byTitle.get(r.title);
        if (same) same.push(r.rid);
        else byTitle.set(r.title, [r.rid]);
      }
    const notionId = (href: string) => {
      const bare = href.split(/[?#]/)[0].replace(/\.(md|html?)$/i, "");
      return (/([0-9a-f]{32})$/i.exec(bare) || /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(bare))?.[1].replaceAll("-", "").toLowerCase();
    };
    const relationTarget = (from: string, item: RelationItem) => {
      if (item.href) {
        if (!/^https?:/i.test(item.href))
          try {
            const key = nodeKey(posix.normalize(posix.join(posix.dirname(from), decodeName(item.href))));
            if (recordIds.has(key)) return [recordIds.get(key)!];
          } catch {}
        const nid = notionId(item.href);
        if (nid && notionRecords.has(nid)) return [notionRecords.get(nid)!];
      }
      return byTitle.get(item.title) || [];
    };
    const changedDatabases = new Set<string>();
    for (const [pid, database] of databases) {
      const rowsOf = allRows.filter((r) => r.pid === pid);
      for (const field of database.fields.filter((f) => f.type === "relation")) {
        const resolved = new Map<string, string[][]>();
        const votes = new Map<string, number>();
        for (const row of rowsOf) {
          const items = row.relations.find((r) => r.field === field.id)?.items || [];
          const targets = items.map((item) => relationTarget(database.path, item));
          resolved.set(row.rid, targets);
          for (const t of targets) if (t.length === 1) votes.set(databaseOf.get(t[0])!, (votes.get(databaseOf.get(t[0])!) || 0) + 1);
        }
        // The database most of the named records are in (Notion relates to
        // one database).
        const target = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
        if (target) {
          field.relationPage = target;
          changedDatabases.add(pid);
        }
        for (const row of rowsOf) {
          const items = row.relations.find((r) => r.field === field.id)?.items || [];
          const targets = resolved.get(row.rid) || [];
          const ids: string[] = [];
          items.forEach((item, i) => {
            const own = (targets[i] || []).filter((rid) => databaseOf.get(rid) === target);
            if (own.length === 1) ids.push(own[0]);
            else
              report.add(
                "relation",
                own.length > 1
                  ? ct(`„${field.name}“: „${item.title}“ ist nicht eindeutig`, `“${field.name}”: “${item.title}” is ambiguous`)
                  : ct(`„${field.name}“: „${item.title}“ ist nicht Teil des Imports`, `“${field.name}”: “${item.title}” is not part of the import`),
                pid,
                row.rid,
              );
          });
          // Without any record of the import: the titles as text.
          row.cells[field.id] = target ? [...new Set(ids)] : escapeInline(items.map((item) => item.title).join(", ").slice(0, 10000)) || null;
        }
        if (!target) {
          field.type = "text";
          changedDatabases.add(pid);
        }
        await batches.each(rowsOf, async (row) => await updateRow(row.rid, { cells: JSON.stringify(row.cells) }));
      }
    }
    await batches.each([...changedDatabases], async (pid) => await updateDatabase(pid, { fields: JSON.stringify(databases.get(pid)!.fields) }));
    // Pages of records below their record (#231); one whose record page
    // matched no row of the table stays below the database.
    await batches.each(ordered, async (node) => {
      const record = recordOf(node.key);
      const rid = record && recordIds.get(record);
      if (rid) await updatePage(pageIds.get(node.key)!, { parent_row_id: rid });
    });
    // Links to blocks and headings, now that every document has its ids;
    // the editor state is computed outside the transactions.
    const lookup = (pageId: string, anchor: string) => findAnchor(anchors.get(pageId), anchor);
    const total = documents.length + recordDocs.length;
    await batches.prepared(
      documents,
      (doc) => storedDocument(resolvePendingAnchors(doc.html, lookup)),
      async (prepared, doc) => await orm.update(documentsTable).set({ html: prepared.html, state: prepared.state }).where(eq(documentsTable.page_id, doc.pid)),
      (count) => jobProgress(0.8 + (0.2 * count) / Math.max(1, total), { phase: "write", done: count, total: Math.max(1, total) }),
    );
    await batches.prepared(
      recordDocs,
      (record) => storedDocument(resolvePendingAnchors(record.html, lookup)),
      async (prepared, record) => {
        if (prepared.html !== record.html) await updateRow(record.rid, { content: prepared.html });
        await orm.insert(rowDocumentsTable).values({ row_id: record.rid, state: prepared.state, html: prepared.html, generation: id() });
      },
    );
    const titles = new Map(ordered.map((n) => [pageIds.get(n.key)!, days.get(n.key)?.title || n.title]));
    const rowTitles = new Map(allRows.map((r) => [r.rid, r.title]));
    const rootIds = ordered.filter((n) => !pageIds.has(parentKey(n.key))).map((n) => pageIds.get(n.key)!);
    // The report in the last transaction, which also ends the run's record.
    const summary = await batches.finish(() =>
      writeImportReport(user, workspaceId, spaceId, notionPages.size ? "Notion" : ct("ZIP-Import", "ZIP import"), report, (entry) =>
        entry.page && titles.has(entry.page)
          ? {
              href: `/#page=${entry.page}${entry.row ? `&row=${entry.row}` : ""}`,
              title: entry.row ? `${titles.get(entry.page)} › ${rowTitles.get(entry.row) || ct("Ohne Titel", "Untitled")}` : titles.get(entry.page)!,
            }
          : null,
      ),
    );
    return {
      rootIds,
      pages: ordered.length,
      rows: rowCount,
      files: uploaded.size + boardImages,
      ...(!!summary && { report: summary }),
    };
  })().catch(async (error) => {
    await batches.abort();
    throw error;
  });
}
