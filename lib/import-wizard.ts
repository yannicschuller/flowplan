// The import assistant ("Importieren", components/import-wizard.tsx): the
// sources it offers, how a dropped file is recognised, what a ZIP holds
// before it is sent, and the defaults of the options. Pure and client-safe;
// the imports themselves are the existing ones:
//
//   source     POST /api/import/source (lib/importers: AFFiNE, Anytype, Confluence,
//              Evernote, Google Docs, GoodNotes, PDF, Word, Obsidian) –
//              with a preview (dryRun) and the importer's options
//   zip        POST /api/import/zip (lib/zip-import.ts: Markdown, CSV,
//              Notion's and AppFlowy's export; single Excalidraw and draw.io
//              files go as a ZIP of their own)
//   files      page.import per file (Markdown, text, HTML; 2 MB each)
//   sheet      POST /api/import/sheet-database (CSV, Excel, Numbers as a new
//              database); a CSV beyond one answer goes to the new database's
//              own import in batches (lib/import-batches.ts)
//   tracker    POST /api/import/tracker (Jira CSV, Trello JSON)
//   notion     POST /api/import/notion (integration token)
//   bookstack  POST /api/import/bookstack (address and API token)
//   anki       the Anki import's own dialog (note type mapping)
//   slack      Settings → Import & Export → Slack (owners, chat on)
import { folderOf, folderPages } from "./importers/notion-tree";
import { SHEET_MAX_ROWS, SHEET_PREVIEW_LIMIT } from "./sheet-files";
import { isAnytypeNames } from "./importers/anytype-names";

export type ImportRoute = "source" | "zip" | "files" | "sheet" | "tracker" | "notion" | "bookstack" | "anki" | "slack";
export type ImportSourceId =
  | "notion-export"
  | "notion"
  | "markdown"
  | "files"
  | "obsidian"
  | "affine"
  | "anytype"
  | "confluence"
  | "evernote"
  | "gdocs"
  | "word"
  | "goodnotes"
  | "pdf"
  | "bookstack"
  | "csv"
  | "tracker"
  | "whiteboard"
  | "anki"
  | "slack";

export type ImportSourceDef = {
  id: ImportSourceId;
  route: ImportRoute;
  // "file": a file to upload; "api": a connection with a token.
  kind: "file" | "api";
  // The `source` of POST /api/import/source.
  server?: "auto" | "affine" | "anytype" | "confluence" | "evernote" | "gdocs" | "goodnotes" | "obsidian" | "word";
  accept?: string;
  multiple?: boolean;
  // The tool's own name where it has one (not translated).
  name?: string;
  // Words the search finds it by, besides its shown name.
  keywords: string;
};

export const IMPORT_SOURCES: readonly ImportSourceDef[] = [
  { id: "notion-export", route: "zip", kind: "file", accept: ".zip,application/zip", name: "Notion", keywords: "notion export zip markdown html csv" },
  { id: "notion", route: "notion", kind: "api", name: "Notion", keywords: "notion api token integration" },
  { id: "markdown", route: "zip", kind: "file", accept: ".zip,application/zip", keywords: "markdown zip appflowy logseq ordner folder csv" },
  { id: "files", route: "files", kind: "file", accept: ".md,.markdown,.txt,.html,.htm", multiple: true, keywords: "markdown text html datei file md txt" },
  { id: "obsidian", route: "source", server: "obsidian", kind: "file", accept: ".zip,application/zip", name: "Obsidian", keywords: "obsidian vault tresor" },
  { id: "affine", route: "source", server: "affine", kind: "file", accept: ".affine,.zip,application/zip", name: "AFFiNE", keywords: "affine snapshot whiteboard" },
  { id: "anytype", route: "source", server: "anytype", kind: "file", accept: ".zip,application/zip", name: "Anytype", keywords: "anytype any-block anyblock space bereich set collection sammlung" },
  { id: "confluence", route: "source", server: "confluence", kind: "file", accept: ".zip,application/zip", name: "Confluence", keywords: "confluence atlassian wiki space" },
  { id: "evernote", route: "source", server: "evernote", kind: "file", accept: ".enex,.zip,application/zip", name: "Evernote", keywords: "evernote enex notizbuch notebook" },
  { id: "gdocs", route: "source", server: "gdocs", kind: "file", accept: ".zip,.html,.htm,.docx,application/zip", name: "Google Docs", keywords: "google docs takeout drive" },
  { id: "word", route: "source", server: "word", kind: "file", accept: ".docx,.pages,.zip,application/zip", name: "Microsoft Word", keywords: "word docx onenote apple pages" },
  { id: "goodnotes", route: "source", server: "goodnotes", kind: "file", accept: ".pdf,.zip,application/pdf,application/zip", multiple: true, name: "GoodNotes", keywords: "goodnotes pdf handschrift handwriting notebook notizbuch ipad" },
  { id: "pdf", route: "source", server: "auto", kind: "file", accept: ".pdf,application/pdf", multiple: true, name: "PDF", keywords: "pdf dokument document" },
  { id: "bookstack", route: "bookstack", kind: "api", name: "BookStack", keywords: "bookstack wiki api token regal shelf" },
  { id: "csv", route: "sheet", kind: "file", accept: ".csv,.xlsx,.numbers,text/csv", keywords: "csv excel xlsx numbers tabelle table datenbank database" },
  { id: "tracker", route: "tracker", kind: "file", accept: ".csv,.json,text/csv,application/json", keywords: "jira trello board issues vorgänge" },
  { id: "whiteboard", route: "zip", kind: "file", accept: ".excalidraw,.drawio", multiple: true, keywords: "excalidraw drawio draw.io whiteboard zeichnung drawing diagram" },
  { id: "anki", route: "anki", kind: "file", accept: ".apkg,.colpkg", name: "Anki", keywords: "anki lernkarten flashcards apkg colpkg" },
  { id: "slack", route: "slack", kind: "file", accept: ".zip,application/zip", name: "Slack", keywords: "slack chat kanäle channels nachrichten messages" },
];

export const importSource = (id: ImportSourceId) => IMPORT_SOURCES.find((s) => s.id === id)!;

// The search over the grid: every word of the query in the shown name or
// the keywords, ignoring case and accents.
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase();
export function matchSources(query: string, labelOf: (id: ImportSourceId) => string, sources: readonly ImportSourceDef[] = IMPORT_SOURCES) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...sources];
  return sources.filter((s) => {
    const hay = fold(`${labelOf(s.id)} ${s.name || ""} ${s.keywords}`);
    return words.every((w) => hay.includes(w));
  });
}

/* ---------- What a ZIP holds: its central directory, nothing unpacked ---------- */

export type ZipEntryInfo = { name: string; size: number; dir: boolean };
const readU16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const readU32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const readU64 = (b: Uint8Array, at: number) => readU32(b, at) + readU32(b, at + 4) * 2 ** 32;
// The end of the central directory is in the last 22 bytes plus a comment
// of at most 64 KB.
export const ZIP_TAIL = 22 + 0xffff + 20;
const MAX_DIRECTORY = 64 * 1024 * 1024;
const MAX_ENTRIES = 200_000;

// Where the central directory is: from the file's tail (its last bytes,
// `tailStart` their offset in the file). Null: no ZIP (or a ZIP64 record
// outside the tail).
export function zipDirectoryRange(tail: Uint8Array, tailStart: number): { offset: number; size: number; count: number } | null {
  for (let at = tail.length - 22; at >= 0; at--) {
    if (readU32(tail, at) !== 0x06054b50) continue;
    let count = readU16(tail, at + 10);
    let size = readU32(tail, at + 12);
    let offset = readU32(tail, at + 16);
    if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
      // ZIP64: the locator right before points at the ZIP64 end record.
      const locator = at - 20;
      if (locator < 0 || readU32(tail, locator) !== 0x07064b50) return null;
      const record = readU64(tail, locator + 8) - tailStart;
      if (record < 0 || record + 56 > tail.length || readU32(tail, record) !== 0x06064b50) return null;
      count = readU64(tail, record + 32);
      size = readU64(tail, record + 40);
      offset = readU64(tail, record + 48);
    }
    if (size > MAX_DIRECTORY || count > MAX_ENTRIES) return null;
    return { offset, size, count };
  }
  return null;
}

// The entries of a central directory: names, sizes unpacked, folders.
export function parseZipDirectory(directory: Uint8Array, count = MAX_ENTRIES): ZipEntryInfo[] {
  const decoder = new TextDecoder("utf-8");
  const entries: ZipEntryInfo[] = [];
  let at = 0;
  while (entries.length < count && at + 46 <= directory.length && readU32(directory, at) === 0x02014b50) {
    const nameLength = readU16(directory, at + 28);
    const extraLength = readU16(directory, at + 30);
    const commentLength = readU16(directory, at + 32);
    let size = readU32(directory, at + 24);
    const name = decoder.decode(directory.subarray(at + 46, at + 46 + nameLength)).replaceAll("\\", "/");
    if (size === 0xffffffff) {
      // ZIP64: the real size in the extra field 0x0001.
      const extra = directory.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength);
      for (let x = 0; x + 4 <= extra.length; ) {
        const id = readU16(extra, x),
          length = readU16(extra, x + 2);
        if (id === 1 && length >= 8) size = readU64(extra, x + 4);
        x += 4 + length;
      }
    }
    entries.push({ name, size, dir: name.endsWith("/") });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

// A ZIP file's entries, read from its tail and its central directory only
// (also a ZIP of several GB). Null: not a ZIP or unreadable.
export async function readZipEntries(file: Blob): Promise<ZipEntryInfo[] | null> {
  try {
    const tailStart = Math.max(0, file.size - ZIP_TAIL);
    const tail = new Uint8Array(await file.slice(tailStart).arrayBuffer());
    const range = zipDirectoryRange(tail, tailStart);
    if (!range || range.offset + range.size > file.size) return null;
    const directory = range.offset >= tailStart ? tail.subarray(range.offset - tailStart, range.offset - tailStart + range.size) : new Uint8Array(await file.slice(range.offset, range.offset + range.size).arrayBuffer());
    return parseZipDirectory(directory, range.count);
  } catch {
    return null;
  }
}

// Folders and files of the system, not of the export.
export const isZipJunk = (name: string) => /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(\/|$)/i.test(name);

// What a Markdown, Notion or AppFlowy ZIP will become (lib/zip-import.ts):
// Markdown and HTML files pages, CSV files databases, drawings whiteboards,
// the rest files. A folder is no page of its own; in Notion's export it belongs
// to the page it is named like, and the pages in a database's folder are
// its records (`records`, #1719).
export type ZipSummary = { pages: number; records?: number; databases: number; whiteboards: number; files: number; bytes: number; notion: boolean };
export function zipSummary(entries: readonly ZipEntryInfo[]): ZipSummary {
  const summary: ZipSummary = { pages: 0, databases: 0, whiteboards: 0, files: 0, bytes: 0, notion: false };
  for (const entry of entries) {
    if (isZipJunk(entry.name) || entry.dir) continue;
    summary.bytes += entry.size;
    if (NOTION_ID.test(entry.name)) summary.notion = true;
    if (/\.(md|markdown|html?)$/i.test(entry.name)) summary.pages++;
    else if (/\.csv$/i.test(entry.name)) summary.databases++;
    else if (/\.(excalidraw|drawio)$/i.test(entry.name)) summary.whiteboards++;
    else summary.files++;
  }
  if (summary.notion) {
    const names = entries.filter((e) => !e.dir && !isZipJunk(e.name)).map((e) => e.name);
    const keys = (re: RegExp) => new Set(names.filter((n) => re.test(n)).map((n) => n.replace(/\.[^./]+$/, "").replace(/_all$/, "")));
    const databases = keys(/\.csv$/i);
    const documents = [...keys(/\.(md|markdown|html?)$/i)].filter((key) => !databases.has(key));
    const pagesOf = folderPages([...databases, ...documents]);
    const records = documents.filter((key) => pagesOf(folderOf(key)).some((page) => databases.has(page))).length;
    summary.databases = databases.size;
    summary.pages = documents.length - records;
    if (records) summary.records = records;
  }
  return summary;
}
// Notion names every exported page and folder "Title <32 hex digits>".
const NOTION_ID = /\s[0-9a-f]{32}(\.[a-z]+)?(\/|$)/i;

// Which source a ZIP comes from, by its names (lib/importers/index.ts
// detectSource reads the contents as well; the server decides again for
// the sources it reads).
export function zipSource(names: readonly string[]): { source: ImportSourceId; sure: boolean } {
  const list = names.filter((n) => !isZipJunk(n) && !n.endsWith("/"));
  const has = (re: RegExp) => list.some((n) => re.test(n));
  const all = (re: RegExp) => list.length > 0 && list.every((n) => re.test(n));
  if (has(/(^|\/)users\.json$/) && has(/(^|\/)channels\.json$/)) return { source: "slack", sure: true };
  if (has(/(^|\/)collection\.anki2[01]?$/)) return { source: "anki", sure: true };
  if (names.some((n) => /(^|\/)\.obsidian\//.test(n))) return { source: "obsidian", sure: true };
  if (has(/\.snapshot\.json$/i)) return { source: "affine", sure: true };
  // Anytype's "Any-Block" export: one snapshot per object (#1063).
  if (isAnytypeNames(list)) return { source: "anytype", sure: true };
  if (list.includes("entities.xml") || (list.includes("index.html") && has(/^attachments\/\d+\//))) return { source: "confluence", sure: true };
  if (all(/\.enex$/i)) return { source: "evernote", sure: true };
  const markdown = has(/\.(md|markdown)$/i);
  const html = has(/\.html?$/i);
  if (has(/\.(docx|pages)$/i) && !markdown && !html && !has(/^(Takeout|Drive|Google Drive)\//)) return { source: "word", sure: true };
  if (has(/^(Takeout|Drive|Google Drive)\//) && !markdown) return { source: "gdocs", sure: true };
  if (has(/\.pdf$/i) && !markdown && !html && !has(/\.(docx|enex|xml|csv)$/i)) return { source: "pdf", sure: true };
  if (list.some((n) => NOTION_ID.test(n))) return { source: "notion-export", sure: true };
  if (markdown || has(/\.(csv|excalidraw|drawio)$/i)) return { source: "markdown", sure: true };
  if (html && has(/\.docx$/i)) return { source: "gdocs", sure: false };
  return { source: "markdown", sure: false };
}

/* ---------- A dropped file: which source ---------- */

export type FileInfo = { name: string; size: number };
export type Detection = { source: ImportSourceId; sure: boolean };
const ext = (name: string) => /\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() || "";

// `head`: the start of a single CSV or JSON file as text (Jira's columns,
// Trello's board); `zip`: a single ZIP's entries (readZipEntries). Null:
// not recognised (the person picks the source).
export function detectImport(files: readonly FileInfo[], options: { head?: string; zip?: readonly ZipEntryInfo[] | null } = {}): Detection | null {
  if (!files.length) return null;
  if (files.length > 1) {
    const kinds = new Set(files.map((f) => ext(f.name)));
    const only = (...allowed: string[]) => [...kinds].every((k) => allowed.includes(k));
    if (only("pdf")) return { source: "pdf", sure: true };
    if (only("md", "markdown", "txt", "html", "htm")) return { source: "files", sure: true };
    if (only("excalidraw", "drawio")) return { source: "whiteboard", sure: true };
    return null;
  }
  const [file] = files;
  const head = options.head || "";
  switch (ext(file.name)) {
    case "apkg":
    case "colpkg":
      return { source: "anki", sure: true };
    case "affine":
      return { source: "affine", sure: true };
    case "enex":
      return { source: "evernote", sure: true };
    case "docx":
    case "pages":
      return { source: "word", sure: true };
    case "pdf":
      return { source: "pdf", sure: true };
    case "xlsx":
    case "numbers":
      return { source: "csv", sure: true };
    case "csv":
      return isJiraCsv(head) ? { source: "tracker", sure: true } : { source: "csv", sure: true };
    case "json":
      return isTrelloJson(head) ? { source: "tracker", sure: true } : null;
    case "md":
    case "markdown":
    case "txt":
    case "html":
    case "htm":
      return { source: "files", sure: true };
    case "excalidraw":
    case "drawio":
      return { source: "whiteboard", sure: true };
    case "zip":
      return options.zip ? zipSource(options.zip.map((e) => e.name)) : { source: "markdown", sure: false };
    default:
      return null;
  }
}
// Jira's CSV export names its columns "Issue key", "Summary", "Issue Type" …
export const isJiraCsv = (head: string) => {
  const first = head.split(/\r?\n/, 1)[0] || "";
  return /(^|[,;\t"])Issue key([,;\t"]|$)/.test(first) && /(^|[,;\t"])Summary([,;\t"]|$)/.test(first);
};
// Trello's board export: an object with "cards" and "lists".
export const isTrelloJson = (head: string) => head.trimStart().startsWith("{") && /"cards"\s*:/.test(head) && /"lists"\s*:/.test(head);

/* ---------- What a Jira or Trello export holds ---------- */

export type TrackerSummary = { kind: "jira" | "trello"; name: string; records: number; lists?: number; comments: number } | null;
export function trackerSummary(fileName: string, text: string, parseCsv: (text: string) => { rows: Record<string, string>[]; columns: string[] }): TrackerSummary {
  if (/\.json$/i.test(fileName) || text.trimStart().startsWith("{")) {
    try {
      const board = JSON.parse(text) as { name?: string; cards?: { closed?: boolean }[]; lists?: unknown[]; actions?: { type?: string }[] };
      if (!Array.isArray(board.cards)) return null;
      return {
        kind: "trello",
        name: board.name || fileName.replace(/\.json$/i, ""),
        records: board.cards.length,
        lists: Array.isArray(board.lists) ? board.lists.length : 0,
        comments: (board.actions || []).filter((a) => a?.type === "commentCard").length,
      };
    } catch {
      return null;
    }
  }
  const { rows, columns } = parseCsv(text);
  if (!columns.length) return null;
  const commentColumns = columns.filter((c) => /^Comment/i.test(c));
  const comments = rows.reduce((n, row) => n + commentColumns.filter((c) => row[c]?.trim()).length, 0);
  return { kind: "jira", name: fileName.replace(/\.csv$/i, ""), records: rows.length, comments };
}

/* ---------- Files as pages, CSV as a database ---------- */

// page.import takes at most 2 MB of text per file.
export const PAGE_FILE_LIMIT = 2_000_000;
export const pageFormat = (name: string) => (/\.html?$/i.test(name) ? "html" : /\.(md|markdown)$/i.test(name) ? "markdown" : "text");
// The pages a new database from a sheet may go below: of the chosen space,
// not in the trash, no database and no template being written.
export type ParentPage = { space_id: string; kind?: string; deleted_at?: string | null; template_draft?: unknown };
export const parentPages = <T extends ParentPage>(pages: readonly T[], spaceId: string) =>
  pages.filter((p) => p.space_id === spaceId && p.kind !== "database" && !p.deleted_at && !p.template_draft);
export const pageTitle = (name: string) => name.replace(/\.[^.]+$/, "") || name;

// A CSV larger than one answer of POST /api/import/sheet-database (its
// rows or its bytes) goes to the new database's own import, in batches.
export const sheetInBatches = (file: FileInfo, rows: number | null) => /\.csv$/i.test(file.name) && (file.size > SHEET_PREVIEW_LIMIT || (rows ?? 0) > SHEET_MAX_ROWS);

/* ---------- The options of POST /api/import/source ---------- */

export type ImportOptions = {
  // Pages (folders as sub-pages) or one new database.
  mode: "pages" | "database";
  // AFFiNE (#167): documents with one backlink below the linking one.
  nestLinked: boolean;
  // Obsidian (#668, #672).
  dailyNotes: boolean;
  templates: boolean;
  embeds: boolean;
  // PDFs only recognised (#936).
  pdfAs: "file" | "notebook";
};
export const defaultImportOptions = (): ImportOptions => ({ mode: "pages", nestLinked: true, dailyNotes: true, templates: true, embeds: false, pdfAs: "file" });

// What the preview counted, as far as the options need it.
export type OptionCounts = { linkedBelow?: number; dailyNotes?: number; templateNotes?: number; noteEmbeds?: number; pdfAs?: "file" | "notebook" };
export type OptionKey = "mode" | "pdfAs" | "nestLinked" | "dailyNotes" | "templates" | "embeds";
// The options a source offers once its preview is there (none for the
// other routes: their importers have none).
export function shownOptions(source: ImportSourceId, preview: OptionCounts | null, options: ImportOptions): OptionKey[] {
  const def = importSource(source);
  if (def.route !== "source") return [];
  const keys: OptionKey[] = [];
  if (source !== "goodnotes" && !preview?.pdfAs) keys.push("mode");
  if (preview?.pdfAs) keys.push("pdfAs");
  if (options.mode === "pages" && preview?.linkedBelow) keys.push("nestLinked");
  if (options.mode === "pages" && preview?.dailyNotes) keys.push("dailyNotes");
  if (preview?.templateNotes) keys.push("templates");
  if (preview?.noteEmbeds) keys.push("embeds");
  return keys;
}

// The query of POST /api/import/source: the preview (dryRun) or the import
// (with the kept upload of the preview).
export function sourceQuery(input: { workspaceId: string; spaceId: string; source: ImportSourceId; name: string; options: ImportOptions; dryRun: boolean; upload?: string }) {
  const server = importSource(input.source).server || "auto";
  const { options } = input;
  const query = new URLSearchParams({ workspaceId: input.workspaceId, spaceId: input.spaceId, source: server, mode: input.source === "goodnotes" || options.pdfAs === "notebook" ? "pages" : options.mode, name: input.name });
  if (server === "auto") query.set("pdfAs", options.pdfAs);
  if (input.dryRun) query.set("dryRun", "1");
  else {
    if (!options.nestLinked) query.set("nestLinked", "0");
    if (!options.dailyNotes) query.set("dailyNotes", "0");
    if (!options.templates) query.set("templates", "0");
    if (options.embeds) query.set("embeds", "1");
  }
  if (input.upload) query.set("upload", input.upload);
  query.set("background", "1");
  return query;
}

// The file name several PDFs (or drawings) travel under as one ZIP.
export const bundleName = (source: ImportSourceId, files: readonly FileInfo[]) =>
  files.length === 1 && source !== "whiteboard" ? files[0].name : `${source === "whiteboard" ? "Whiteboards" : source === "goodnotes" ? "Notebooks" : "PDFs"}.zip`;
