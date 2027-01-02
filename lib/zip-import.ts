import { escapeInline } from "./inline-markdown";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { posix, resolve } from "node:path";
import Papa from "papaparse";
import { id, one, run } from "./db";
import { HttpError } from "./auth";
import { requireMember, spaceRole } from "./permissions";
import { LAZY_ZIP_TEXT, LAZY_ZIP_TOTAL, readZip, readZipFile } from "./archive";
import { extractZipEntry, writeImportedFile, zipText, type ZipData } from "./zip-file";
import { BATCH_MS, importRun } from "./importers/batches";
import { importScratchDir } from "./importers/upload";
import { jobProgress, jobStopPoint, jobWrites } from "./background-jobs";
import { decodeName, nameKey } from "./zip-names";
import { createPage } from "./seed";
import { storedDocument } from "./document-server";
import { markdownToHtml, markdownToHtmlAsync } from "./markdown-import";
import { splitFrontmatter } from "./frontmatter";
import { RECORD_WORDS, SUBPAGE_WORDS } from "./export-words";
import { frontmatterAliases, storedAliases } from "./aliases";
import { numberedInFrontmatter } from "./block-captions";
import { applyPortableMeta, canManageScope, frontmatterMeta, memberByName } from "./page-properties-server";
import { enforceQuota } from "./instance-ops";
import { enforceUserStorage } from "./user-limits";
import { boardState, storeBoardImages } from "./whiteboard-import-server";
import { writeWhiteboard } from "./whiteboard";
import { BOARD_IMPORT_LIMITS, BoardImportError, parseBoardFile, type ImportedBoard } from "./whiteboard-import";
import { drawingTitle, isExcalidrawMarkdown } from "./excalidraw-markdown";
import { excalidrawNoteBoard, type DrawingFile, type DrawingProblem } from "./importers/excalidraw-note";
import type { Field, Identity, Space } from "./types";
import { maxImportEntries, maxImportPages, tooManyPages } from "./importers/types";
import { documentAnchors, findAnchor, pendingAnchor, resolvePendingAnchors } from "./import-anchors";
import { forEachAsync } from "./each-async";
import { cleanHtmlAsync } from "./document-server";
import { isNotionHtml, notionHtmlPage, notionOptionColors, notionPageProperties, notionTableRows, notionTimes } from "./importers/notion-html";
import { folderPages, matchRecordPages, notionIdOf, NOTION_ID, type RecordPage } from "./importers/notion-tree";
import { colorOptions } from "./option-colors";
import type { PageTagColor } from "./page-properties";
import { notionCsvColumns, notionPropertyTypes, type NotionType, type RelationItem } from "./importers/notion-props";
import { importReport } from "./importers/types";
import { type ReportSummary, writeImportReport } from "./importers/report";
import { ct } from "./content-locale";
import { publishUpload } from "./storage";
import { IMPORT_MAX_ROWS } from "./import-batches";

// Imports Markdown/CSV exports (Notion, AppFlowy, Obsidian-like folders):
// every .md becomes a document, every .csv a database; a folder named like a
// page holds its subpages; files referenced from Markdown become attachments;
// Excalidraw and draw.io drawings – and those of Obsidian's Excalidraw
// plugin, *.excalidraw.md (#935) – become whiteboards. Notion's HTML export
// (#234) is read the same way: its .html pages become documents
// (lib/importers/notion-html.ts) – with toggles, callouts and colours –, the
// CSV beside a database's HTML table the database.
// Records of one CSV of the ZIP (a database): as many as the CSV import into
// a database takes (lib/import-batches.ts IMPORT_MAX_ROWS) – they are written
// in short transactions like everything here (lib/importers/batches.ts).
export const MAX_IMPORT_ROWS = IMPORT_MAX_ROWS;
const mimeTypes: Record<string, string> = {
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

type Node = {
  key: string; // path without extension, e.g. "Wiki abc/Seite def"
  path: string;
  kind: "document" | "database" | "whiteboard";
  title: string;
  depth: number;
};
export function exportTitle(name: string) {
  return (
    name
      .replace(/\.(md|html?|csv|excalidraw|drawio)$/i, "")
      .replace(/_all$/i, "")
      .replace(NOTION_ID, "")
      .trim() || "Ohne Titel"
  );
}
function nodeKey(path: string) {
  return path.replace(/\.(md|html?|csv|excalidraw|drawio)$/i, "").replace(/_all$/i, "");
}

// The entries the import reads as text at once (pages, tables, drawings,
// the README of a Flowplan export); everything else of a ZIP on disk stays
// in it until it is written (lib/archive.ts readZipFile).
const TEXT_ENTRY = /\.(md|html?|csv|excalidraw|drawio)$|(^|\/)README\.txt$/i;
const sizeOf = (data: ZipData) => (Buffer.isBuffer(data) ? data.length : data.size);
const bytesOf = (data: ZipData) => (Buffer.isBuffer(data) ? data : data.read());

// The upload: its bytes (up to 100 MB, read in memory), or the path of the
// upload on disk (POST /api/import/zip, up to the import limit,
// lib/importers/upload.ts). `scratch`: a folder for the part ZIPs of a
// Notion export, removed after the import.
type ZipSource = Buffer | { path: string };
async function entriesOf(source: ZipSource, scratch: () => string) {
  let entries: Map<string, ZipData>;
  if (Buffer.isBuffer(source)) {
    // One budget for the outer ZIP and every inner one.
    const budget = { left: 512 * 1024 * 1024 };
    entries = await readZip(source, { foreign: true, maxEntries: maxImportEntries(), budget });
    const names = [...entries.keys()];
    if (names.length && names.every((n) => /\.zip$/i.test(n))) {
      const merged = new Map<string, ZipData>();
      for (const inner of entries.values())
        for (const [name, data] of await readZip(inner as Buffer, {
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
    entries = await readZipFile(source.path, { maxEntries: maxImportEntries(), eager: (name) => TEXT_ENTRY.test(name), totalBytes: total, textBytes: text });
    const names = [...entries.keys()];
    // Notion's part ZIPs: each streamed into a file of the scratch folder
    // (checked as it is unpacked) and read from there in turn, with one
    // budget for all of them.
    if (names.length && names.every((n) => /\.zip$/i.test(n))) {
      const merged = new Map<string, ZipData>();
      let part = 0;
      for (const inner of entries.values()) {
        if (Buffer.isBuffer(inner) || !inner.zip) continue;
        await jobStopPoint();
        const path = resolve(scratch(), `part-${++part}.zip`);
        await extractZipEntry(inner.zip, path);
        const read = await readZipFile(path, { maxEntries: maxImportEntries(), eager: (name) => TEXT_ENTRY.test(name), totalBytes: total, textBytes: text });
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

// The same lines, as properties.
function markdownProperties(markdown: string) {
  const properties = new Map<string, string>();
  const lines = markdown.replace(/^\ufeff?#\s[^\n]*\n+/, "").split("\n");
  for (const line of lines) {
    const property = /^([^:\n]{1,100}): (.*)$/.exec(line);
    if (!property) break;
    properties.set(property[1], property[2].trim());
  }
  return properties;
}

// The properties of a Flowplan record file: its frontmatter.
function frontmatterProperties(markdown: string) {
  const { flowplan, ...own } = splitFrontmatter(markdown).data as Record<string, unknown>;
  const computed = flowplan && typeof flowplan === "object" ? (flowplan as Record<string, unknown>) : {};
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

// Flowplan's own Markdown export (lib/markdown-export.ts; README.txt and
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
// Its README's first line, in every language: "Flowplan Markdown export",
// "Export Markdown de Flowplan", "Экспорт Flowplan в Markdown" …
const FLOWPLAN_README = /^\ufeff?(?=[^\n]*Flowplan)(?=[^\n]*Markdown)/;
// The CSV of a database in it. A record of one property without a value is
// an empty line, and texts that start like a spreadsheet formula carry an
// apostrophe the export put in front.
function flowplanCsv(csv: string) {
  const { data } = Papa.parse<string[]>(csv.replace(/\r?\n$/, ""));
  const guarded = /^'(?=[\u0000-\u0020]*[=+\-@]|[\t\r\n])/;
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
    if (flowplan && typeof flowplan === "object" && "space" in flowplan) spaces.add(key.slice(0, -"index".length));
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
  const heading = (path: string | null) => (path ? /^#\s+([^\n]+)/m.exec(splitFrontmatter(text(path)).body)?.[1]?.trim() : undefined);
  // A database's own Markdown file once its CSV took its place.
  const markdownOf = (node: Node) => (/\.md$/i.test(node.path) ? node.path : entries.has(`${node.key}.md`) ? `${node.key}.md` : null);
  for (const node of [...nodes.values()]) {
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
      const data = splitFrontmatter(text(node.path)).data as Record<string, unknown>;
      recordTitles.set(node.key, typeof data.title === "string" ? data.title : heading(node.path) || "");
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
    const markdown = recordNodes.has(node.key) ? node.path : markdownOf(node as Node);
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
  const space = await one<Space>(
    "SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL",
    spaceId,
    workspaceId,
  );
  if (!space || !["editor", "owner"].includes(await spaceRole(user, space) || ""))
    throw new HttpError(403, "Keine Schreibrechte im Zielbereich.");
  // Part ZIPs of a Notion export unpacked to disk: removed afterwards
  // (else swept with the import uploads, lib/importers/upload.ts).
  let scratch: string | null = null;
  try {
    return await importEntries(user, workspaceId, spaceId, await entriesOf(source, () => (scratch ??= importScratchDir(user.id))));
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

// Reading the files holds the thread: between two of them, every BATCH_MS a
// turn of the event loop for everybody else's requests, among them the one
// that cancels this import (lib/background-jobs.ts).
function readingTurns() {
  let since = performance.now();
  return async (share?: number) => {
    if (performance.now() - since < BATCH_MS) return;
    await new Promise((resolve) => setImmediate(resolve));
    await jobStopPoint();
    if (share !== undefined) await jobProgress(share);
    since = performance.now();
  };
}

type ZipResult = { rootIds: string[]; pages: number; folders?: number; databases: number; whiteboards: number; rows: number; files: number; report?: ReportSummary };
async function importEntries(user: Identity, workspaceId: string, spaceId: string, entries: Map<string, ZipData>): Promise<ZipResult> {
  // An Obsidian vault (its settings folder): wikilinks, embeds, folder
  // notes and tags need the vault importer (lib/importers/obsidian.ts).
  if ([...entries.keys()].some((name) => name.startsWith(".obsidian/"))) {
    const { parseObsidian } = await import("./importers/obsidian");
    const { writeImport } = await import("./importers/write");
    const result = await writeImport(user, workspaceId, spaceId, parseObsidian(entries));
    return { rootIds: result.rootIds, pages: result.pages + result.folders, folders: result.folders, databases: 0, whiteboards: 0, rows: 0, files: result.files };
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
  const turn = readingTurns();
  for (const path of entries.keys()) {
    await turn();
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
  let readPages = 0;
  for (const node of nodes.values()) {
    await turn((0.1 * readPages++) / nodes.size);
    if (node.kind === "document" && isHtml(node.path)) node.title = (htmlPage(node.path).title || node.title).slice(0, 500);
  }
  // The file of each document (record pages leave the list of nodes below).
  const documentPath = new Map([...nodes.values()].filter((node) => node.kind === "document").map((node) => [node.key, node.path]));
  const layout = flowplanLayout(entries, nodes, text);
  // The page each folder belongs to. Two pages of one title share a folder
  // in Notion's newer exports: then the one that names the page's id.
  const pagesOfFolder = folderPages(nodes.keys());
  const owners = new Map<string, string>();
  const ambiguous: string[] = [];
  const sourcesOf = (key: string) => [`${key}.html`, `${key}.htm`, `${key}.md`, `${key}.csv`, `${key}_all.csv`].filter((path) => entries.has(path));
  // The ids each page's own files name, read once.
  const named = new Map<string, Set<string>>();
  const names = (page: string) => {
    let ids = named.get(page);
    if (!ids) {
      ids = new Set(sourcesOf(page).flatMap((path) => (text(path).replaceAll("%20", " ").match(/(?<![0-9a-f])[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}/gi) || []).map((found) => found.replaceAll("-", "").toLowerCase())));
      named.set(page, ids);
    }
    return ids;
  };
  for (const { key } of nodes.values()) {
    const folder = posix.dirname(key);
    const candidates = pagesOfFolder(folder).filter((page) => page !== key);
    let owner = candidates[0];
    if (candidates.length > 1) {
      const nid = notionIdOf(key);
      const naming = nid ? candidates.filter((page) => names(page).has(nid)) : [];
      if (naming.length !== 1) ambiguous.push(key);
      owner = naming.length === 1 ? naming[0] : posix.dirname(folder);
    }
    if (owner) owners.set(key, owner);
  }
  const ownerOf = (key: string) => {
    let owner = owners.get(key) ?? posix.dirname(key);
    // An ambiguous folder is left out: its own folder's page.
    if (!nodeKeys.has(owner)) owner = pagesOfFolder(owner)[0] ?? owner;
    return owner;
  };
  const nodeKeys = new Set(nodes.keys());
  // Markdown pages inside a database folder are its records.
  const rowPages = new Map<string, string[]>(layout?.rowPages);
  const recordNodes = new Map<string, Node>();
  for (const node of [...nodes.values()]) {
    const parent = nodes.get(ownerOf(node.key));
    if (node.kind === "document" && parent?.kind === "database") {
      rowPages.set(parent.key, [...(rowPages.get(parent.key) || []), node.key]);
      recordNodes.set(node.key, node);
      nodes.delete(node.key);
    }
  }
  // Which row of the database's CSV each of them is, before anything is
  // written: links to a record need its id. A page without a row stays a
  // page below the database.
  const rowPage = new Map<string, Map<number, string>>();
  const recordIds = new Map<string, string>();
  const withoutRow: string[] = [];
  const keepAsPage = (key: string, parent: string) => {
    nodes.set(key, recordNodes.get(key) ?? { key, path: documentPath.get(key)!, kind: "document", title: (layout?.recordTitles.get(key) || exportTitle(posix.basename(key))).slice(0, 500), depth: 1 });
    layout?.parents.set(key, parent);
    withoutRow.push(key);
  };
  const csvRows = (path: string) => (layout ? flowplanCsv(text(path)) : Papa.parse<string[]>(text(path), { skipEmptyLines: true }).data);
  for (const [database, keys] of rowPages) {
    await turn();
    const path = nodes.get(database)?.path;
    if (!path || !keys.length) continue;
    const [header = [], ...records] = csvRows(path);
    if (records.length > MAX_IMPORT_ROWS) continue; // refused below
    const html = sourcesOf(database).find(isHtml);
    const titles = new Set(records.map((record) => record[0]));
    // A record without a title has the word for "Record" in its file.
    const recordTitle = (key: string) => {
      const title = layout?.recordTitles.get(key);
      return title !== undefined && RECORD_WORDS.includes(title) && !titles.has(title) ? "" : title;
    };
    const { matched, unmatched } = layout?.rowFiles(database, records) ?? matchRecordPages(
      header,
      records,
      keys.map((key): RecordPage => {
        const page = documentPath.get(key);
        const heading = page && !isHtml(page) && NOTION_ID.test(posix.basename(key)) ? /^#\s+([^\n]+)/.exec(text(page))?.[1]?.trim() : undefined;
        return {
          key,
          title: recordTitle(key) ?? (page && isHtml(page) ? htmlPage(page).title : heading) ?? exportTitle(posix.basename(key)),
          properties: () => (page ? (layout ? frontmatterProperties(text(page)) : isHtml(page) ? notionPageProperties(text(page)) : markdownProperties(text(page))) : new Map()),
        };
      }),
      html ? notionTableRows(text(html)) : [],
    );
    rowPage.set(database, matched);
    for (const key of matched.values()) recordIds.set(key, id());
    for (const key of unmatched) keepAsPage(key, database);
    rowPages.set(database, keys.filter((key) => recordIds.has(key)));
  }
  for (const [key, page] of layout?.orphans ?? []) keepAsPage(key, page);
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
  const folderKey = (key: string) => days.get(key)?.journal ?? layout?.parents.get(key) ?? ownerOf(key);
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
  for (const node of nodes.values()) {
    await turn();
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
  }
  const journals = new Set([...days.values()].filter((d) => !d.skip).map((d) => d.journal));
  // From here on the import changes the space: no cancelling any more.
  await jobWrites();
  // Written in short transactions (lib/importers/batches.ts): other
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
        await run(
          "UPDATE pages SET journal_date=?,icon='day',position=? WHERE id=?",
          day.date,
          -Number(day.date.replaceAll("-", "")),
          created,
        );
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
    const recordKeys = new Map([...recordIds.keys()].flatMap((key) => (notionIdOf(key) ? [[notionIdOf(key)!, key] as const] : [])));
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
        if (notionRecord) return recordHref(notionRecord)!;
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
          const mime = mimeTypes[ext] || "application/octet-stream";
          const size = await writeImportedFile(data, resolve(dir, fid), mime);
          await publishUpload(fid);
          await batches.step(() =>
            run(
              "INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)",
              fid,
              pageId,
              posix.basename(target).slice(0, 200),
              mime,
              size,
              user.id,
            ),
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
    // The import report (lib/importers/report.ts): entries name the page
    // (and record) by its id.
    const report = importReport();
    for (const key of withoutRow)
      report.add("other", ct(`„${nodes.get(key)!.title}“ passt zu keinem Eintrag der Tabelle, als Seite übernommen`, `“${nodes.get(key)!.title}” matches no record of the table, kept as a page`), pageIds.get(key));
    for (const key of ambiguous)
      if (nodes.has(key))
        report.add("other", ct(`Übergeordnete Seite von „${nodes.get(key)!.title}“ ist nicht eindeutig`, `The parent page of “${nodes.get(key)!.title}” is ambiguous`), pageIds.get(key));
    for (const [key, problems] of drawingProblems) for (const problem of problems) report.add(problem.kind, problem.detail, pageIds.get(key));
    const databases = new Map<string, { fields: Field[]; path: string; title: string }>();
    const allRows: { rid: string; pid: string; title: string; cells: Record<string, unknown>; relations: { field: string; items: RelationItem[] }[] }[] = [];
    let converted = 0;
    for (const node of ordered) {
      await jobProgress(0.3 + (0.5 * converted) / ordered.length, { phase: "prepare", done: converted++, total: ordered.length });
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
        const { data, body: rest } = splitFrontmatter(text(node.path));
        const aliases = frontmatterAliases(data);
        const consumed = await batches.step(async () => {
          if (aliases.length) await run("UPDATE pages SET aliases=? WHERE id=?", storedAliases(aliases), pid);
          if (numberedInFrontmatter(data)) await run("UPDATE pages SET caption_numbers=1 WHERE id=?", pid);
          // Tags and properties (#70): known properties by name; other keys
          // become properties when the person manages them.
          const { meta, consumed } = await frontmatterMeta(data, workspaceId, people, { createDefinitions: manageProperties, spaceId, reader: user });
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
        const converted = documentAnchors(await markdownToHtmlAsync(body, resolver(node.path, pid, pid)), node.title, false);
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
      await batches.step(() =>
        run(
          "UPDATE databases SET fields=?,views=? WHERE page_id=?",
          JSON.stringify(fields),
          JSON.stringify([
            { id: id(), name: "Tabelle", type: "table", filters: [], sorts: [] },
          ]),
          pid,
        ),
      );
      // The records: converted one by one, then written in batches.
      const rowWrites: (() => Promise<void>)[] = [];
      await forEachAsync(records, async (record, i) => {
        const relationCells: { field: string; items: RelationItem[] }[] = [];
        let created: string | null = null,
          updated: string | null = null;
        const cells = Object.fromEntries(
          columns.flatMap((column, j) => {
            const value = column.value(record[j] || "");
            if (column.relation) {
              relationCells.push({ field: column.field.id, items: value as RelationItem[] });
              return [[column.field.id, []]];
            }
            if (column.timestamp) {
              if (column.timestamp === "created") created = (value as string | null) || created;
              else updated = (value as string | null) || updated;
              return [];
            }
            return [[column.field.id, value]];
          }),
        );
        const title = String(cells.title || "");
        const pageKey = rowPage.get(node.key)?.get(i);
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
            ? await markdownToHtmlAsync(markdown, resolver(path, pid))
            : "";
        const rid = (pageKey && recordIds.get(pageKey)) || id();
        // Created and edited time of Notion's columns as the record's own.
        const stamp = (value: string | null) => (value ? value.replace("T", " ").slice(0, 16).padEnd(16, " 00:00").slice(0, 16) + ":00" : null);
        const [createdAt, updatedAt] = [stamp(created), stamp(updated)];
        const stored = JSON.stringify(cells);
        rowWrites.push(async () => {
          await run(
            "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,content) VALUES(?,?,?,?,?,?,?)",
            rid,
            pid,
            stored,
            i,
            user.id,
            user.id,
            html,
          );
          if (createdAt || updatedAt)
            await run("UPDATE rows SET created_at=COALESCE(?,created_at),updated_at=COALESCE(?,?,updated_at) WHERE id=?", createdAt, updatedAt, createdAt, rid);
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
        await batches.each(rowsOf, (row) => run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify(row.cells), row.rid));
      }
    }
    await batches.each([...changedDatabases], (pid) => run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(databases.get(pid)!.fields), pid));
    // Pages of records below their record (#231); one whose record page
    // matched no row of the table stays below the database.
    await batches.each(ordered, async (node) => {
      const record = recordOf(node.key);
      const rid = record && recordIds.get(record);
      if (rid) await run("UPDATE pages SET parent_row_id=? WHERE id=?", rid, pageIds.get(node.key)!);
    });
    // Links to blocks and headings, now that every document has its ids;
    // the editor state is computed outside the transactions.
    const lookup = (pageId: string, anchor: string) => findAnchor(anchors.get(pageId), anchor);
    const total = documents.length + recordDocs.length;
    await batches.prepared(
      documents,
      (doc) => storedDocument(resolvePendingAnchors(doc.html, lookup)),
      (prepared, doc) => run("UPDATE documents SET html=?,state=? WHERE page_id=?", prepared.html, prepared.state, doc.pid),
      (count) => jobProgress(0.8 + (0.2 * count) / Math.max(1, total), { phase: "write", done: count, total: Math.max(1, total) }),
    );
    await batches.prepared(
      recordDocs,
      (record) => storedDocument(resolvePendingAnchors(record.html, lookup)),
      async (prepared, record) => {
        if (prepared.html !== record.html) await run("UPDATE rows SET content=? WHERE id=?", prepared.html, record.rid);
        await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", record.rid, prepared.state, prepared.html, id());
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
      // Of those, for the summary (components/import-client.ts).
      databases: ordered.filter((n) => n.kind === "database").length,
      whiteboards: ordered.filter((n) => n.kind === "whiteboard").length,
      rows: rowCount,
      files: uploaded.size + boardImages,
      ...(summary ? { report: summary } : {}),
    };
  })().catch(async (error: unknown) => {
    await batches.abort();
    throw error;
  });
}
