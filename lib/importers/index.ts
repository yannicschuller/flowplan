// Imports from other tools: AFFiNE (workspace file .affine or snapshot ZIP),
// Anytype (the space export "Any-Block" as JSON, lib/importers/anytype.ts),
// Anki (.apkg/.colpkg as flashcard databases, lib/importers/anki.ts),
// Confluence (space export), Evernote (.enex), Google Docs (Takeout with
// .html or .docx), GoodNotes (PDF exports, several in a ZIP, as notebooks –
// lib/importers/goodnotes.ts; PDFs only recognised as such become file
// pages unless notebooks are asked for, #936), Microsoft Word (.docx, several in a ZIP; also
// Apple Pages .pages, #799) and
// Obsidian vaults. Older Word files (.doc), OneNote and GoodNotes' own
// format (.goodnotes) are refused with what to do instead
// (lib/importers/word.ts, lib/importers/goodnotes.ts). The file is
// read with the ZIP reader's limits, recognised (or taken as the source the
// person chose), turned into an import tree and then previewed or written.
// A large upload arrives as a file on disk (lib/importers/upload.ts): an
// AFFiNE workspace file is opened there in place, Obsidian and Confluence
// ZIPs (and Anytype exports) are read there with their attachments left in the file until they
// are written (#673); everything else is read into memory and therefore
// stays within the ZIP limit.
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { posix } from "node:path";
import { ARCHIVE_LIMIT, readZip, readZipFile } from "../archive";
import { HttpError } from "../auth";
import { jobProgress } from "../background-jobs";
import { parseConfluence, isConfluence } from "./confluence";
import { parseAffine, type AffineOptions } from "./affine";
import { isSnapshotZip, isSqlite, readAffineFile, readSnapshotZip } from "./affine-read";
import { parseEnex } from "./evernote";
import { isGoogleTakeout, parseGoogleDocs, resolveDocx } from "./google-docs";
import { isGoodNotesPackage, isPdf, isPdfArchive, parseGoodNotesUpload, refuseGoodNotes } from "./goodnotes";
import { isObsidianVault, parseObsidian, type ObsidianOptions } from "./obsidian";
import { isAnkiPackage } from "./anki-read";
import { isAnytypeExport, parseAnytype } from "./anytype";
import { isPagesPackage, isWordArchive, parseWord, refuseLegacyOffice } from "./word";
import { previewImport, requireSpace, writeImport, type ImportMode, type ImportPreview, type ImportResult } from "./write";
import { importFileSize, maxImportEntries, type ImportSource, type ImportTree } from "./types";
import { parseImportOffThread } from "./parse-transfer";
import { maxUploadMbFor } from "../user-limits";
import type { Identity } from "../types";
import type { PoolJobOptions } from "../worker-pool";

const importTitle = (name: string) => posix.basename(name.replaceAll("\\", "/")).replace(/\.(zip|enex|html?|docx|pages|affine|pdf)$/i, "") || "Import";
const isZip = (bytes: Buffer) => bytes[0] === 0x50 && bytes[1] === 0x4b;

// A single folder around everything is dropped.
function withoutTopFolder<T>(entries: Map<string, T>) {
  const names = [...entries.keys()];
  const tops = new Set(names.map((n) => n.split("/")[0]));
  if (tops.size === 1 && names.every((n) => n.includes("/"))) {
    const [top] = [...tops];
    return new Map([...entries].map(([n, d]) => [n.slice(top.length + 1), d]));
  }
  return entries;
}
// PDFs (GoodNotes, attachments) may be as large as the ZIP.
const LARGE_ENTRIES = /\.(pdf|goodnotes)$/i;
// The entries of a ZIP.
export async function zipEntries(bytes: Buffer, budget = { left: 512 * 1024 * 1024 }) {
  return withoutTopFolder(await readZip(bytes, { foreign: true, maxEntries: maxImportEntries(), budget, largeEntries: LARGE_ENTRIES }));
}
// A ZIP on disk (#673): text (notes, pages, settings) is read at once,
// within LAZY_ZIP_TEXT; pictures, PDFs and other attachments stay in the
// file until they are written (lib/archive.ts readZipFile). Obsidian and
// Confluence read their files so; the other sources need the bytes of
// their documents (Word, PDFs, ENEX) and read the upload into memory.
const TEXT_ENTRY = /\.(md|markdown|txt|json|canvas|base|html?|xml|enex|csv|css|ya?ml)$/i;
const DISK_SOURCES: ImportSource[] = ["obsidian", "confluence", "anytype"];
export async function zipFileEntries(path: string) {
  return withoutTopFolder(await readZipFile(path, { maxEntries: maxImportEntries(), eager: (name) => TEXT_ENTRY.test(name), largeEntries: LARGE_ENTRIES }));
}

export function detectSource(name: string, bytes: Buffer, entries?: Map<string, Buffer>): ImportSource | null {
  if (isSqlite(bytes)) return /\.(affine|db)$/i.test(name) || !entries ? "affine" : null;
  if (/\.enex$/i.test(name) || (!isZip(bytes) && /<en-export[\s>]/.test(bytes.subarray(0, 4096).toString("utf8")))) return "evernote";
  if (!entries) return /\.(docx|pages)$/i.test(name) ? "word" : /\.html?$/i.test(name) ? "gdocs" : isPdf(bytes) ? "goodnotes" : null;
  const names = [...entries.keys()];
  if (names.length && names.every((n) => /\.enex$/i.test(n))) return "evernote";
  if (names.includes("word/document.xml") || isPagesPackage(entries) || /\.pages$/i.test(name)) return "word";
  if (isAnkiPackage(entries)) return "anki";
  if (isSnapshotZip(entries)) return "affine";
  if (isAnytypeExport(entries)) return "anytype";
  if (isConfluence(entries)) return "confluence";
  if (isObsidianVault(entries)) return "obsidian";
  if (isWordArchive(entries)) return "word";
  if (isGoogleTakeout(entries)) return "gdocs";
  if (isPdfArchive(entries)) return "goodnotes";
  return null;
}

// The first bytes of a file on disk (enough to recognise SQLite).
function fileHead(path: string) {
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(100);
    return head.subarray(0, readSync(fd, head, 0, 100, 0));
  } finally {
    closeSync(fd);
  }
}
// Other files (and ZIPs of other sources) are read into memory.
export const MEMORY_IMPORT_LIMIT = ARCHIVE_LIMIT;

// How PDFs that were only recognised (not GoodNotes chosen) are imported
// (#936): as file pages (the default) or as notebooks.
export type PdfImport = "file" | "notebook";
// What the import preview switches, by source.
export type ParseOptions = AffineOptions & ObsidianOptions & { pdfAs?: PdfImport };

export async function parseImport(name: string, input: Buffer | { path: string }, chosen?: ImportSource | "auto", affine: ParseOptions = {}): Promise<ImportTree> {
  if (!Buffer.isBuffer(input)) {
    const head = fileHead(input.path);
    refuseLegacyOffice(name, head);
    refuseGoodNotes(name, head);
    // The workspace file stays on disk, however large it is.
    if (isSqlite(head) && (!chosen || chosen === "auto" || chosen === "affine")) {
      const ws = readAffineFile(input.path, importTitle(name));
      try {
        return parseAffine(ws, importTitle(name), affine);
      } catch (error) {
        ws.close?.();
        throw error;
      }
    }
    // Obsidian and Confluence ZIPs are read where they lie (#673).
    if (isZip(head) && (!chosen || chosen === "auto" || DISK_SOURCES.includes(chosen))) {
      const disk = await zipFileEntries(input.path);
      // Up to Obsidian the sources are told by names and text; what an
      // attachment holds only matters for later ones (Word), which are
      // recognised again in memory.
      const source =
        chosen && chosen !== "auto" ? chosen : detectSource(name, head, new Map([...disk].map(([n, d]) => [n, Buffer.isBuffer(d) ? d : Buffer.alloc(0)])));
      // The options as for a vault in memory (an upload on disk is the
      // usual case: the import assistant sends the raw body).
      if (source === "obsidian") return parseObsidian(disk, importTitle(name), { dailyNotes: affine.dailyNotes, templates: affine.templates, embeds: affine.embeds });
      if (source === "confluence") return parseConfluence(disk);
      if (source === "anytype") return parseAnytype(disk, importTitle(name), { nestLinked: affine.nestLinked });
    }
    if (statSync(input.path).size > MEMORY_IMPORT_LIMIT)
      throw new HttpError(
        413,
        "Exporte dürfen höchstens 100 MB groß sein; größer dürfen die AFFiNE-Arbeitsbereichsdatei (.affine) und ZIPs von Obsidian, Confluence und Anytype sein.",
      );
    input = readFileSync(input.path);
  }
  const bytes = input;
  refuseLegacyOffice(name, bytes);
  refuseGoodNotes(name, bytes);
  const budget = { left: 512 * 1024 * 1024 };
  const zipped = isZip(bytes);
  const entries = zipped ? await zipEntries(bytes, budget) : undefined;
  const source = chosen && chosen !== "auto" ? chosen : detectSource(name, bytes, entries);
  if (!source) throw new HttpError(400, "Das Format der Datei wurde nicht erkannt.");
  const title = importTitle(name);
  switch (source) {
    case "affine":
      // The workspace file (SQLite) or a snapshot ZIP ("Export → Snapshot").
      if (isSqlite(bytes)) return parseAffine(readAffineFile(bytes, title), title, affine);
      if (!entries || !isSnapshotZip(entries)) throw new HttpError(400, "Bitte die AFFiNE-Arbeitsbereichsdatei (.affine) oder einen Snapshot-Export (ZIP) hochladen.");
      return parseAffine(readSnapshotZip(entries, title), title, affine);
    case "evernote": {
      const files = entries
        ? [...entries].filter(([n]) => /\.enex$/i.test(n)).map(([n, data]) => ({ name: n, xml: data.toString("utf8") }))
        : [{ name, xml: bytes.toString("utf8") }];
      if (!files.length) throw new HttpError(400, "Keine Evernote-Datei (.enex) gefunden.");
      return parseEnex(files);
    }
    case "confluence":
      if (!entries) throw new HttpError(400, "Bitte den Confluence-Export als ZIP hochladen.");
      return parseConfluence(entries);
    case "anytype":
      if (!entries) throw new HttpError(400, "Bitte den Anytype-Export (Any-Block, JSON) als ZIP hochladen.");
      return parseAnytype(entries, title, { nestLinked: affine.nestLinked });
    case "obsidian":
      if (!entries) throw new HttpError(400, "Bitte den Obsidian-Tresor als ZIP hochladen.");
      return parseObsidian(entries, title, { dailyNotes: affine.dailyNotes, templates: affine.templates, embeds: affine.embeds });
    case "gdocs": {
      // A single document (Word file or HTML) or a Takeout archive.
      const docEntries =
        entries && !entries.has("word/document.xml") ? entries : new Map([[posix.basename(name) || "dokument.docx", bytes]]);
      return resolveDocx(parseGoogleDocs(docEntries, title), docEntries, budget);
    }
    case "goodnotes": {
      // A PDF, or a ZIP of PDFs: one notebook each when GoodNotes was
      // chosen. Only recognised (#936), the preview asks: file pages (the
      // default) or notebooks; GoodNotes' own package stays refused.
      if (chosen === "goodnotes" || (entries && isGoodNotesPackage(entries))) return parseGoodNotesUpload(name, bytes, entries, title);
      const as = affine.pdfAs === "notebook" ? "notebook" : "file";
      const tree = await parseGoodNotesUpload(name, bytes, entries, title, as);
      return { ...tree, pdfAs: as };
    }
    case "anki":
      // Anki packages have their own path (importFromSource → lib/importers/anki.ts).
      throw new HttpError(400, "Anki-Pakete bitte als .apkg- oder .colpkg-Datei importieren.");
    case "notion":
      // Notion comes through its API (lib/importers/notion-api.ts); its
      // export ZIP through the Markdown/Notion ZIP import (lib/zip-import.ts).
      throw new HttpError(400, "Notion-Exporte bitte über „Notion, AppFlowy oder Markdown-Export (ZIP)“ importieren oder Notion direkt über ein Integrations-Token verbinden.");
    case "bookstack":
      // BookStack comes through its API (lib/importers/bookstack-api.ts).
      throw new HttpError(400, "BookStack bitte direkt über die Adresse und ein API-Token importieren (Quelle „BookStack (API)“).");
    case "word": {
      // A single document or a ZIP of them (folders become parent pages);
      // a .docx is a ZIP itself.
      if (!entries) throw new HttpError(400, "Bitte eine Word-Datei (.docx) oder ein ZIP mit Word-Dateien hochladen.");
      const single = posix.basename(name.replaceAll("\\", "/")).replace(/\.zip$/i, "").replace(/\.(docx|pages)$/i, "") || "dokument";
      // A Pages document (#799) is a ZIP as well, also a package folder
      // the browser zipped (lib/pages-reader.ts finds it inside).
      const docEntries = entries.has("word/document.xml")
        ? new Map([[`${single}.docx`, bytes]])
        : isPagesPackage(entries) || /\.pages(?:\.zip)?$/i.test(name)
          ? new Map([[`${single}.pages`, bytes]])
          : entries;
      return resolveDocx(parseWord(docEntries, title), docEntries, budget);
    }
  }
}

// File pages (#936) take the largest file the person may upload, as a PDF
// dropped on the sidebar (lib/upload-request.ts): a larger PDF is skipped
// and named in the warnings.
export const pdfTooLarge = (name: string, mb: number) => `${name}: größer als die ${mb} MB, die du hochladen kannst – übersprungen.`;
async function withinUploadLimit(user: Identity, tree: ImportTree) {
  const mb = await maxUploadMbFor(user);
  const tooLarge = new Set([...tree.files.values()].filter((file) => importFileSize(file) > mb * 1024 * 1024).map((file) => file.key));
  if (!tooLarge.size) return;
  for (const key of tooLarge) {
    tree.warnings.push(pdfTooLarge(tree.files.get(key)!.name, mb));
    tree.files.delete(key);
  }
  const dropped = new Set(tree.pages.filter((p) => p.key.startsWith("file:") && tooLarge.has(p.key.slice(5))).map((p) => p.key));
  tree.pages = tree.pages.filter((p) => !dropped.has(p.key));
  // Folders left empty go as well.
  for (let changed = true; changed; ) {
    const parents = new Set(tree.pages.map((p) => p.parent));
    const before = tree.pages.length;
    tree.pages = tree.pages.filter((p) => !p.folder || parents.has(p.key));
    changed = tree.pages.length < before;
  }
}

type ImportOptions = {
  source?: ImportSource | "auto";
  mode?: ImportMode;
  dryRun?: boolean;
  // AFFiNE (#167): documents with exactly one document linking to them go
  // below it; on unless false (pages only – a database has no page tree).
  nestLinked?: boolean;
  // Obsidian: daily notes into the journal and the templates folder as
  // templates (#668; on unless false), embedded notes as content (#672; off
  // unless true).
  dailyNotes?: boolean;
  templates?: boolean;
  embeds?: boolean;
  // PDFs only recognised as GoodNotes exports (#936): file pages unless
  // "notebook".
  pdfAs?: PdfImport;
  // Anki (lib/importers/anki.ts): the mapping as JSON (lib/anki-mapping.ts)
  // and the time zone of the person for the learning state.
  anki?: unknown;
  zone?: string;
  // The worker queue (lib/worker-pool.ts, #504): whose job, and the
  // request's abort signal while it waits.
  job?: PoolJobOptions;
};
// The upload: its bytes, or (large files) its path on disk.
type ImportFile = { name: string; bytes: Buffer } | { name: string; path: string };
export async function importFromSource(user: Identity, workspaceId: string, spaceId: string, file: ImportFile, options: ImportOptions & { dryRun: true }): Promise<ImportPreview>;
export async function importFromSource(user: Identity, workspaceId: string, spaceId: string, file: ImportFile, options?: ImportOptions & { dryRun?: false }): Promise<ImportResult>;
export async function importFromSource(user: Identity, workspaceId: string, spaceId: string, file: ImportFile, options?: ImportOptions): Promise<ImportPreview | ImportResult>;
export async function importFromSource(
  user: Identity,
  workspaceId: string,
  spaceId: string,
  file: ImportFile,
  options: ImportOptions = {},
): Promise<ImportPreview | ImportResult> {
  // Rights first: reading a large archive costs time.
  await requireSpace(user, workspaceId, spaceId);
  // Anki packages: flashcard databases with a mapping of their own.
  if (options.source === "anki" || ((!options.source || options.source === "auto") && /\.(apkg|colpkg)$/i.test(file.name))) {
    const { importAnki } = await import("./anki");
    return await importAnki(user, workspaceId, spaceId, file, { dryRun: options.dryRun, anki: options.anki, zone: options.zone });
  }
  // Read in a worker thread (lib/importers/parse-transfer.ts).
  const tree = await parseImportOffThread(file.name, "bytes" in file ? file.bytes : { path: file.path }, options.source, {
    nestLinked: options.nestLinked !== false && options.mode !== "database",
    dailyNotes: options.dailyNotes !== false && options.mode !== "database",
    templates: options.templates !== false,
    embeds: options.embeds === true,
    pdfAs: options.pdfAs === "notebook" ? "notebook" : "file",
  }, options.job);
  try {
    if (tree.pdfAs === "file") await withinUploadLimit(user, tree);
    // Reading is about half of the work (Live Activity, lib/background-jobs.ts).
    await jobProgress(0.5);
    // A turn of the event loop between reading and writing (#163): the page
    // that waits for a background import sees the progress, and what the
    // reading held only for its own task can go.
    await new Promise((resolve) => setImmediate(resolve));
    return options.dryRun
      ? (await previewImport(user, workspaceId, spaceId, tree, options.mode))
      : (await writeImport(user, workspaceId, spaceId, tree, options.mode));
  } finally {
    tree.close?.();
  }
}
