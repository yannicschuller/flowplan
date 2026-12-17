import { z } from "zod";
import { escapeInline } from "@/modules/shared/inline-markdown";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { posix, resolve } from "node:path";
import Papa from "papaparse";
import { eq } from "drizzle-orm";
import { id, one } from "@/modules/platform/db";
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
import { exportTitle, NOTION_ID } from "./zip-import-fields";
export { exportTitle };
import { createPage } from "@/modules/workspaces/seed";
import { htmlState, cleanHtmlAsync } from "@/modules/document-model/document-server";
import { markdownToHtmlAsync } from "./markdown-import";
import { splitFrontmatter } from "./frontmatter";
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
import { isNotionHtml, notionHtmlPage, notionOptionColors } from "./importers/notion-html";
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

// The page each folder of the ZIP belongs to. Older Notion exports, and
// every other source, name the folder like the page ("Title <id>/" beside
// "Title <id>.md"). Notion's current export names it by the title alone
// ("Title/" beside "Title <id>.md" or "Title <id>.csv") and tells two of one
// title apart by "Title abcd-wxyz" (the id's first and last four digits).
// `own`: the page whose folder it is, if one is found. `page`: the same, or
// for a folder of a title that several pages share, the page of the folder
// it lies in (the twins' parent), so its pages stay below that one.
// `keys`: the pages, the only owners. `entries`: every path of the ZIP, so a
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
    addFolders(key);
  }
  for (const path of entries) addFolders(path);
  const own = new Map<string, string>(),
    claimed = new Set<string>(),
    shared = new Set<string>();
  const shortOf = (folder: string) => /^(.*) ([0-9a-f]{4}-[0-9a-f]{4})$/i.exec(folder);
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
  const page = (folder: string): string => own.get(folder) ?? (shared.has(folder) ? page(posix.dirname(folder)) : folder);
  return { own: (folder: string) => own.get(folder) ?? folder, page };
}

// Where Markdown shows text as it is: fenced and indented code blocks and
// code spans (a run of backticks up to the next run as long, within its
// paragraph). Sorted [start, end) ranges.
function codeRanges(markdown: string) {
  const ranges: [number, number][] = [];
  const spans = (from: number, to: number) => {
    for (let i = markdown.indexOf("`", from); i >= 0 && i < to; i = markdown.indexOf("`", i)) {
      let n = 0;
      while (i + n < to && markdown[i + n] === "`") n++;
      const blank = /\n[ \t]*(?:\n|$)/g;
      blank.lastIndex = i;
      const limit = Math.min(to, blank.exec(markdown)?.index ?? to);
      let close = -1;
      for (let j = markdown.indexOf("`", i + n); j >= 0 && j < limit; j = markdown.indexOf("`", j)) {
        let m = 0;
        while (j + m < limit && markdown[j + m] === "`") m++;
        if (m === n) {
          close = j;
          break;
        }
        j += m;
      }
      if (close < 0) {
        i += n;
        continue;
      }
      ranges.push([i, close + n]);
      i = close + n;
    }
  };
  let fence: { char: string; size: number; from: number } | null = null,
    text = 0;
  // Indented code (CommonMark): a line 4 columns past the content of the
  // list item it lies in (`items`: the content columns of the open ones),
  // after a blank line, a heading or a fence, as it cannot interrupt a
  // paragraph.
  let indented: [number, number] | null = null,
    afterBreak = true;
  const items: number[] = [];
  const columns = (space: string) => [...space].reduce((at, c) => (c === "\t" ? at + 4 - (at % 4) : at + 1), 0);
  for (let line = 0; line < markdown.length; ) {
    const next = markdown.indexOf("\n", line) < 0 ? markdown.length : markdown.indexOf("\n", line) + 1;
    const content = markdown.slice(line, next);
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(content);
    if (fence) {
      // A closing fence: the opener's character, at least as many, then only spaces.
      if (marker && marker[1][0] === fence.char && marker[1].length >= fence.size && /^[ \t]*\r?\n?$/.test(content.slice(marker[0].length))) {
        ranges.push([fence.from, next]);
        fence = null;
        text = next;
        afterBreak = true;
      }
      line = next;
      continue;
    }
    if (/^[ \t]*\r?\n?$/.test(content)) {
      afterBreak = true;
      line = next;
      continue;
    }
    const indent = columns(/^[ \t]*/.exec(content)![0]);
    if (afterBreak) while (items.length && items[items.length - 1] > indent) items.pop();
    if (afterBreak && indent - (items[items.length - 1] ?? 0) >= 4) {
      if (indented) indented[1] = next;
      else {
        spans(text, line);
        indented = [line, next];
      }
      line = next;
      continue;
    }
    if (indented) {
      ranges.push(indented);
      text = indented[1];
      indented = null;
    }
    const item = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]*)(\r?\n?$|[^ \t])/.exec(content);
    // A thematic break or a heading's underline ends a paragraph too.
    const rule = /^ {0,3}(?:([-*_])(?:[ \t]*\1){2,}|=+)[ \t]*\r?\n?$/.test(content);
    if (marker && !(marker[1][0] === "`" && content.slice(marker[0].length).includes("`"))) {
      spans(text, line);
      fence = { char: marker[1][0], size: marker[1].length, from: line };
    } else if (item && (item[3] || !item[4].trim()) && !rule) {
      const start = columns(item[1]);
      while (items.length && items[items.length - 1] > start) items.pop();
      const gap = columns(item[1] + item[2] + item[3]) - start - item[2].length;
      items.push(start + item[2].length + (!item[4].trim() || gap > 4 ? 1 : gap));
    }
    afterBreak = rule || /^ {0,3}#{1,6}(?:[ \t]|\r?\n?$)/.test(content);
    line = next;
  }
  if (indented) {
    ranges.push(indented);
    text = indented[1];
  }
  if (fence) ranges.push([fence.from, markdown.length]);
  else spans(text, markdown.length);
  return ranges;
}

// Whether the "](" at `at` ends the text of an image ("![…](").
function imageAt(markdown: string, at: number) {
  let depth = 0;
  for (let i = at - 1; i >= 0 && at - i <= 10000; i--) {
    if (markdown[i] === "]") depth++;
    else if (markdown[i] === "[" && depth-- === 0) return markdown[i - 1] === "!";
    else if (markdown[i] === "\n" && markdown[i - 1] === "\n") return false;
  }
  return false;
}

// Notion writes a link's path with spaces as %20 but "#", "(" and ")" as
// they are ("Treffen%20#14/bild.png", "Seite（Entwurf)/bild.png"): Markdown
// cuts it at the "#" or the unmatched ")". Where the path up to a later ")"
// of the line names an entry of the ZIP, those characters are encoded so
// the link reaches it – not in code, and not where the path before a "#"
// is a page (a link to its heading; an image is never one).
function exportLinkPaths(markdown: string, from: string, exists: (path: string) => boolean, isPage: (path: string) => boolean) {
  if (!/\]\([^\n]*[#()]/.test(markdown)) return markdown;
  const code = codeRanges(markdown);
  let out = "",
    at = 0,
    range = 0;
  const resolved = (href: string) => posix.normalize(posix.join(posix.dirname(from), decodeName(href)));
  for (let start = markdown.indexOf("](", at); start >= 0; start = markdown.indexOf("](", at)) {
    const begin = start + 2;
    while (range < code.length && code[range][1] <= start) range++;
    if (range < code.length && code[range][0] <= start) {
      out += markdown.slice(at, code[range][1]);
      at = code[range][1];
      continue;
    }
    const line = markdown.indexOf("\n", begin) < 0 ? markdown.length : markdown.indexOf("\n", begin);
    const end = range < code.length ? Math.min(line, code[range][0]) : line;
    let replaced = false;
    // The nearest ")" that ends a path of the ZIP; none past a space or the next link.
    for (let close = markdown.indexOf(")", begin); close > begin && close < end; close = markdown.indexOf(")", close + 1)) {
      const href = markdown.slice(begin, close);
      if (/[ \t]|\]\(/.test(href)) break;
      if (!/[#()]/.test(href)) continue;
      let path: string;
      try {
        path = resolved(href);
        if (href.includes("#") && isPage(resolved(href.slice(0, href.indexOf("#")))) && !imageAt(markdown, start)) continue;
      } catch {
        continue;
      }
      if (!exists(path)) continue;
      out += markdown.slice(at, begin) + href.replace(/[#()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
      at = close;
      replaced = true;
      break;
    }
    if (!replaced) {
      out += markdown.slice(at, begin);
      at = begin;
    }
  }
  return out + markdown.slice(at);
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
// folder (<title>-<id>/) per top-level page and an index.md listing them.
// Returns each page's parent and title from that structure, the records of
// each database, and leaves out what is no page (the space's list, comments
// and versions of the history option).
const SUBPAGES = /\n+## (?:Unterseiten|Sub-pages)\n([\s\S]*)$/;
function flowplanLayout(entries: Map<string, ZipData>, nodes: Map<string, Node>, text: (path: string) => string) {
  const readme = entries.get("README.txt");
  if (!entries.has("index.md") || !/^﻿?(?:Flowplan|K-Note) Markdown/.test(readme ? zipText(readme) : "")) return null;
  const units = [...nodes.keys()].filter((key) => /^[^/]+\/index$/.test(key)).map((key) => key.slice(0, -"index".length));
  // A space export: the space's own list is no page.
  if (units.length) nodes.delete("index");
  else units.push("");
  const unitOf = (key: string) => units.find((unit) => key.startsWith(unit));
  const parents = new Map<string, string>(),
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
  return { parents, rowPages, recordTitles };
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
      title: exportTitle(posix.basename(path)),
      depth: key.split("/").length,
    });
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
  const folders = folderPages(nodes.keys(), entries.keys());
  // The title a record page is matched by (pagesByTitle below).
  const recordTitle = (key: string) => {
    const path = documentPath.get(key);
    return layout?.recordTitles.get(key) ?? (path && isHtml(path) ? htmlPage(path).title : null) ?? exportTitle(posix.basename(key));
  };
  // A page in a database's folder is a record where a row of the CSV takes
  // it by title (NFC: a CSV may compose "é" differently from the ZIP's
  // names): first the pages in the folder of the database's full name
  // ("Title <id>/"), then those in the folder of its title alone ("Title/").
  // A page no row takes stays a page below the database.
  const candidates = new Map<string, { database: Node; full: string[]; short: string[] }>();
  for (const node of nodes.values()) {
    const folder = posix.dirname(node.key);
    const parent = nodes.get(folders.own(folder));
    if (node.kind !== "document" || parent?.kind !== "database") continue;
    let found = candidates.get(parent.key);
    if (!found) candidates.set(parent.key, (found = { database: parent, full: [], short: [] }));
    (folders.own(folder) === folder ? found.full : found.short).push(node.key);
  }
  for (const { database, full, short } of candidates.values()) {
    const free = new Map<string, number>();
    for (const record of Papa.parse<string[]>(text(database.path), { skipEmptyLines: true }).data.slice(1)) {
      const title = (record[0] || "").trim().slice(0, 10000).normalize("NFC");
      free.set(title, (free.get(title) || 0) + 1);
    }
    for (const key of [...full, ...short]) {
      const title = recordTitle(key).normalize("NFC");
      const left = free.get(title) || 0;
      if (!left) continue;
      free.set(title, left - 1);
      const list = rowPages.get(database.key);
      if (list) list.push(key);
      else rowPages.set(database.key, [key]);
      nodes.delete(key);
    }
  }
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
  const folderKey = (key: string) => days.get(key)?.journal ?? layout?.parents.get(key) ?? folders.page(posix.dirname(key));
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
    let bytesAdded = 0;
    // Notion links to its pages (and their blocks) by the id at the end of
    // a file name: https://www.notion.so/Title-<id>#<block>.
    const notionPages = new Map<string, string>();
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
        const notion = kind === "link" ? /^https?:\/\/(?:www\.)?notion\.so\/[^?#\s]*?([0-9a-f]{32})(?:\?[^#\s]*)?(?:#([0-9a-f]{32}))?$/i.exec(href) : null;
        const notionPage = notion && notionPages.get(notion[1].toLowerCase());
        if (notionPage) return notion![2] ? pendingAnchor(`/#page=${notionPage}`, notion![2]) : `/#page=${notionPage}`;
        if (/^(https?:|mailto:)/i.test(href)) return href;
        if (href.startsWith("#") && self && kind === "link" && href.length > 1) return pendingAnchor(`/#page=${self}`, href.slice(1));
        if (/^[a-z]+:/i.test(href) || href.startsWith("#")) return null;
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
        bytesAdded += sizeOf(data);
        await enforceQuota(workspaceId, bytesAdded);
        await enforceUserStorage(user, bytesAdded);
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
    // The record made of each record page (for the pages below it).
    const recordIds = new Map<string, string>();
    const imageBytes = { bytes: 0 };
    // The import report (modules/import-export/importers/report.ts): entries name the page
    // (and record) by its id.
    const report = importReport();
    for (const [key, problems] of drawingProblems) for (const problem of problems) report.add(problem.kind, problem.detail, pageIds.get(key));
    const databases = new Map<string, { fields: Field[]; path: string; title: string }>();
    const allRows: { rid: string; pid: string; title: string; cells: Row["cells"]; relations: { field: string; items: RelationItem[] }[] }[] = [];
    let converted = 0;
    for (const node of ordered) {
      await jobProgress(0.3 + (0.5 * converted) / ordered.length, { phase: "write", done: converted++, total: ordered.length });
      const pid = pageIds.get(node.key)!;
      if (node.kind === "whiteboard") {
        await batches.step(async () => {
          imageBytes.bytes = bytesAdded;
          const urls = await storeBoardImages(user, pid, workspaceId, boards.get(node.key)!, imageBytes);
          bytesAdded = imageBytes.bytes;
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
        if (journals.has(node.key) || withSubpages.has(node.key)) body = body.replace(/\n+## (Unterseiten|Sub-pages)\n[\s\S]*$/, "\n");
        // Stored once all documents are read (block links, #88).
        const converted = documentAnchors(await markdownToHtmlAsync(exportLinkPaths(body, node.path, (path) => entries.has(path), (path) => pageIds.has(nodeKey(path))), resolver(node.path, pid, pid)), node.title, false);
        anchors.set(pid, converted.anchors);
        documents.push({ pid, html: converted.html });
        continue;
      }
      const parsed = Papa.parse<string[]>(text(node.path), {
        skipEmptyLines: true,
      });
      const [header = ["Name"], ...records] = parsed.data;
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
      for (const path of htmlSources)
        if (entries.has(path)) {
          notionOptionColors(text(path), notionColors);
          notionPropertyTypes(text(path), notionTypes);
        }
      const columns = notionCsvColumns(header.slice(0, 80), records, notionTypes, people, escapeInline);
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
      // Record pages are matched by title in order of appearance.
      const pagesByTitle = new Map<string, string[]>();
      for (const key of rowPages.get(node.key) || []) {
        const title = recordTitle(key).normalize("NFC");
        pagesByTitle.set(title, [...(pagesByTitle.get(title) || []), key]);
      }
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
        const pageKey = pagesByTitle.get(title.normalize("NFC"))?.shift();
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
            ? await markdownToHtmlAsync(exportLinkPaths(markdown, path, (file) => entries.has(file), (file) => pageIds.has(nodeKey(file))), resolver(path, pid))
            : "";
        const rid = id();
        if (pageKey) recordIds.set(pageKey, rid);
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
      (doc) => {
        const html = resolvePendingAnchors(doc.html, lookup);
        return { html, state: htmlState(html) };
      },
      async (prepared, doc) => await orm.update(documentsTable).set({ html: prepared.html, state: prepared.state }).where(eq(documentsTable.page_id, doc.pid)),
      (count) => jobProgress(0.8 + (0.2 * count) / Math.max(1, total), { phase: "write", done: count, total: Math.max(1, total) }),
    );
    await batches.prepared(
      recordDocs,
      (record) => {
        const html = resolvePendingAnchors(record.html, lookup);
        return { html, state: htmlState(html) };
      },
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
