import { escapeInline, isFormattedText } from "./inline-markdown";
import { spacePageModeOf } from "./page-mode";
import { OVERVIEWS, SUBSPACE_DEPTH } from "./subspace-tree";
import { exportNavigation, importNavigation } from "./workspace-navigation-server";
import { IN_MEMORY_FILE_MB } from "./upload-limit";
import { exportLook, FONT_LIMITS, importLook, storedTheme } from "./workspace-fonts";
import { importLinkRules, workspaceLinkRules } from "./auto-link-rules";
import { chatArchive } from "./chat";
import { importPrintPresets, workspacePrintPresets } from "./print-settings";
import { importWorkflow, workflowArchive, workflowArchiveSchema } from "./workflows/archive";
import { reconcileTagFields } from "./tag-fields";
import { copyDashboard, dashboardTiles, shownTiles } from "./dashboard";
import { importNotebook, notebookArchive, notebookArchiveSchema } from "./notebook";
import { restoreRecordings } from "./notebook-audio";
import { pageInkDocs, writeSurface, inkBlockIds } from "./page-ink-store";
import { emptyInk, hasInk, parseInk, serializeInk } from "./ink/model";
import { aliasList, pageAliases, storedAliases } from "./aliases";
import { MAX_TILES, parseTiles } from "./dashboard-schema";
import { whiteboardArchive, writeWhiteboard } from "./whiteboard";
import { parseRecordLayout, recordLayoutSchema } from "./record-layout";
import { hiddenRowIds, visibleRows } from "./row-access";
import { visibleFields } from "./field-access";
import { readableTemplateCells } from "./row-documents";
import { hiddenFileIds } from "./row-files";
import { lockedPageIds } from "./journal-extras";
import { parseRecurrence, parseRepeat } from "./recurrence";
import { quotaCheckpoint } from "./instance-ops";
import { enforceUserStorage, maxUploadMbFor } from "./user-limits";
import { jobProgress, jobStopPoint, jobWrites } from "./background-jobs";
import { instanceSettings } from "./instance-settings";
import { mapFileCell } from "./file-cells";
import { spaceColorSchema } from "./space-appearance";
import { MAX_WORKSPACE_IMAGE, workspaceImage } from "./workspace-icon";
import {
  archivedThreadsSchema,
  exportInlineComments,
  importInlineComments,
} from "./inline-comment-archive";
import { richCommentSchema } from "./comment-content";
import { importedContent } from "./comment-extras";
import {
  appearanceSchema,
  coverSchema,
  pageIconSchema,
} from "./page-appearance";
import { validateCover, validateIcon } from "./page-covers";
import { remapViewReferences } from "./view-references";
import { copiedRequiredRules } from "./field-required";
import { copiedPickerFilter } from "./relation-default-filter";
import { readablePickerFilters } from "./relation-default-filter-server";
import { remapLinkedAttributes } from "./linked-view-references";
import { remapRecordValue } from "./record-value-node";
import {
  savedRowTemplateSchema,
  savedDatabaseTemplateSchema,
} from "./page-templates";
import {
  relationPairSchema,
  relationPairs,
  insertRelationPair,
  validateRelationGraph,
} from "./relation-sync";
import { exportTabSets, importTabSets } from "./tab-sets-server";
import { formConfigSchema } from "./form-settings";
import { indexPageTasks } from "./doc-tasks";
import {
  databaseExtrasShape,
  exportDatabaseExtras,
  exportFileInk,
  exportHomeLayout,
  exportPageExtras,
  fileInkSchema,
  importDatabaseHistory,
  importDatabaseSettings,
  importFileInk,
  importHomeLayout,
  importPageExtras,
  pageExtrasShape,
  remapBlockAttributes,
  rowAccessSchema,
} from "./archive-extras";
import { fromBuffer, open as openZip, type Entry } from "yauzl";
import { zipEntryName } from "./zip-names";
import { openForZip, zipOf } from "./zip-parts";
import { lazyZipEntry, readZipEntrySync, type ZipData, type ZipEntryRef } from "./zip-file";
import { zipEntryMethod, zipEntryMismatch, zipError } from "./zip-errors";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import {
  closeSync,
  createWriteStream,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  unlinkSync,
  rmSync,
} from "node:fs";
import { writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { z } from "zod";
import { all, one, run, id, nowText, transaction, audit, sql } from "./db";
import { SPACE_ORDER } from "./space-order";
import { requireMember, pageRole, spaceRole, isGuest } from "./permissions";
import { canSeeScopedTemplate } from "./meta-scope-server";
import { applyPortableMeta, canManageTaxonomy, importTaxonomy, movedLinks, portableLinkConfig, portableMeta, portableMetaSchema, workspaceProperties, workspaceTags } from "./page-properties-server";
import { isLinkProperty, PAGE_PROPERTY_TYPES } from "./page-properties";
import { HttpError } from "./auth";
import { field, view } from "./database-schema";
import { cleanHtml, htmlState, storedDocument, type StoredHtml } from "./document-server";
import { packVersion, versionHtml } from "./version-payload";
import type { Identity, Page, Field, Space } from "./types";
import { MANIFEST_LIMIT, MANIFEST_TOO_LARGE, MAX_ARCHIVE_ROWS } from "./archive-limits";
import { filterAsync, flatMapAsync, mapAsync } from "./each-async";
import { openUpload, publishUpload, uploadSource, withUploadFile } from "./storage";
import { sha256File } from "./file-hashes";
import { storeFile } from "./move-file";
import { offThread, type PoolJobOptions } from "./worker-pool";
import { exportStep } from "./export-steps";
import { preparedDocument } from "./document-import";
import { stripLocation, stripLocationFile } from "./upload-safety";
import { withOptionColors } from "./option-colors";
import { FORMER_NAMES_MAX, formerNames } from "./file-live-names";
import { labelsFor } from "./link-labels-server";

export const ARCHIVE_LIMIT = 100 * 1024 * 1024;
// Workspace archives stream files from and to disk, so they may be large.
export const LARGE_ARCHIVE_LIMIT = 2 * 1024 * 1024 * 1024;
const EXPANDED_LIMIT = 4 * 1024 * 1024 * 1024,
  MAX_ARCHIVE_FILES = 20000;
// Records per database (lib/archive-limits.ts), pages per archive and
// comments per page (a database's record comments belong to its page): far
// beyond real workspaces. What bounds an archive is its size – MANIFEST_LIMIT
// (lib/archive-limits.ts, 64 MB) for flowplan.json, EXPANDED_LIMIT for all
// of it.
export { MAX_ARCHIVE_ROWS };
const MAX_ARCHIVE_PAGES = 50_000;
// A file inside an archive: in memory, or on disk with its checksum.
export type Spooled = { path: string; size: number; sha256: string };
export type ArchiveEntry = Buffer | Spooled;
const entrySize = (e: ArchiveEntry) => (Buffer.isBuffer(e) ? e.length : e.size);
const entryHash = (e: ArchiveEntry) =>
  Buffer.isBuffer(e) ? createHash("sha256").update(e).digest("hex") : e.sha256;
const entryBytes = (e: ArchiveEntry) =>
  Buffer.isBuffer(e) ? e : readFileSync(e.path);
// Per file inside an archive: at least 10 MB, otherwise the upload limit –
// at most 1 GB, the entries are read into memory (IN_MEMORY_FILE_MB).
async function archiveFileLimit() {
  return Math.max(10, Math.min(IN_MEMORY_FILE_MB, (await instanceSettings()).maxUploadMb)) * 1024 * 1024;
}
const str = z.string().max(500),
  // Workspace and space symbols: short text, or an inline image (#251).
  symbol = z.string().max(MAX_WORKSPACE_IMAGE).refine((icon) => icon.length <= 500 || workspaceImage(icon)),
  uid = z.string().uuid(),
  html = z.string().max(2_000_000);
const cells = z.record(z.string().max(500), z.unknown());
const snapshot = z.object({
  appearance: appearanceSchema.nullable().optional(),
  // Database versions hold all records; flowplan.json's size bounds them.
  html: z.string().max(MANIFEST_LIMIT),
  title: z.string().max(500).default(""),
  created_at: str,
});
const rowSchema = z.object({
  id: uid,
  cells,
  content: html.default(""),
  position: z.number().finite().default(0),
  icon: pageIconSchema.default(""),
  cover: coverSchema.default(""),
  recurrence: z
    .string()
    .max(500)
    .default("")
    .refine((v) => !v || !!parseRecurrence(v), "Ungültige Wiederholung."),
  // Repeating record (lib/repeat-records.ts).
  repeat: z
    .string()
    .max(500)
    .default("")
    .refine((v) => !v || !!parseRepeat(v), "Ungültige Wiederholung."),
  // Who may see the record (lib/row-access.ts); grants stay behind.
  access: rowAccessSchema,
  created_at: str,
  updated_at: str,
  snapshots: z
    .array(snapshot.omit({ title: true }))
    .max(1000)
    .default([]),
  // Handwriting of the drawing blocks in its document (#812): block id → ink.
  inkBlocks: z.record(z.string().regex(/^[\w-]{1,40}$/), z.object({ ink: z.string().max(6_500_000), recognized: z.string().max(10000).optional() })).optional(),
});
const databaseSchema = z.object({
  fields: z.array(field).min(1).max(80),
  views: z.array(view).min(1).max(30),
  recordLayout: recordLayoutSchema.optional(),
  rows: z.array(rowSchema).max(MAX_ARCHIVE_ROWS),
  templates: z
    .array(
      z.object({
        // Referred to by scheduled automations (lib/archive-extras.ts).
        id: z.string().max(100).optional(),
        name: str,
        cells,
        html,
        is_default: z.number().int().min(0).max(1),
      }),
    )
    .max(500)
    .default([]),
  ...databaseExtrasShape,
});
// The handwriting of a document's drawing blocks still in it.
async function inkBlocksArchive(pageId: string) {
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))?.html || "";
  const blocks = new Set(inkBlockIds(html));
  const inkBlocks: Record<string, { ink: string; recognized?: string }> = {};
  for (const [surface, ink] of await pageInkDocs(pageId))
    if (blocks.has(surface) && hasInk(ink.doc)) inkBlocks[surface] = { ink: serializeInk(ink.doc), ...(ink.recognized ? { recognized: ink.recognized } : {}) };
  return Object.keys(inkBlocks).length ? { inkBlocks } : {};
}
// The handwriting of a record's drawing blocks (#812).
async function recordInkArchive(pageId: string, rowId: string) {
  const inkBlocks: Record<string, { ink: string; recognized?: string }> = {};
  for (const [surface, ink] of await pageInkDocs(pageId, rowId))
    if (hasInk(ink.doc)) inkBlocks[surface] = { ink: serializeInk(ink.doc), ...(ink.recognized ? { recognized: ink.recognized } : {}) };
  return Object.keys(inkBlocks).length ? { inkBlocks } : {};
}
export const archiveSchema = z.object({
  format: z.literal("flowplan-2"),
  // Text properties hold inline Markdown (#126). Archives from before carry
  // plain text, escaped on import so it shows as written.
  formattedText: z.boolean().optional(),
  relationPairs: z.array(relationPairSchema).max(20000).default([]),
  exportedAt: str,
  // Who exported: their assignments and mentions become the importer's.
  exportedBy: uid.optional(),
  workspace: z.object({ name: str, icon: symbol }),
  favorites: z.array(uid).max(500).default([]),
  // Journals with a "Heute" favourite of the exporter (#537).
  todayFavorites: z.array(uid).max(500).default([]),
  // The workspace's tags and property definitions (#70), also those no
  // exported page uses.
  pageTaxonomy: z
    .object({
      // `spaceId`: the exported space a space's own tag or definition
      // belongs to (#136); without it the whole workspace's.
      // `icon` and `autoColor` (#948): the tag's icon and whether its colour
      // was automatic; archives from before have neither.
      tags: z
        .array(z.object({ name: z.string().max(1000), color: z.string().max(100).optional(), icon: z.string().max(100).optional(), autoColor: z.boolean().optional(), spaceId: uid.optional() }))
        .max(2000)
        .default([]),
      properties: z
        .array(z.object({ name: z.string().max(1000), type: z.enum(PAGE_PROPERTY_TYPES), options: z.array(z.string().max(1000)).max(500).optional(), ...portableLinkConfig, spaceId: uid.optional() }))
        .max(500)
        .default([]),
    })
    .optional(),
  // The exporter's start page of the workspace (lib/home-layout-schema.ts).
  home: z.unknown().optional(),
  // The exporter's tab sets (#1961, lib/tab-sets-server.ts).
  tabSets: z.unknown().optional(),
  // The workspace's look (#196, lib/workspace-fonts.ts): its theme and the
  // faces its owners uploaded (fonts/<id>). Taken over on import by an owner
  // into a workspace with Flowplan's own look. Checked there like the
  // settings (theme, font type, size, count, quota): what does not pass is
  // left out and counted, so the limits here only bound the archive.
  look: z
    .object({
      theme: z.unknown(),
      fonts: z
        .array(z.object({ id: uid, name: z.string().max(200), size: z.number().int().min(0), sha256: z.string().regex(/^[a-f0-9]{64}$/) }))
        .max(MAX_ARCHIVE_FILES)
        .default([]),
    })
    .optional(),
  // The workspace's automatic link rules (#202, lib/auto-link-rules.ts),
  // checked rule by rule on import (importLinkRules). Archives from before
  // have none; an older Flowplan ignores the key (zod strips it).
  linkRules: z.unknown().optional(),
  // The workspace's print presets (#215, lib/print-settings.ts), checked
  // preset by preset on import (importPrintPresets).
  printPresets: z.unknown().optional(),
  // The workspace as a library and its hidden places (#564,
  // lib/workspace-navigation-server.ts): taken over by an owner into a
  // workspace that has none yet.
  navigation: z.unknown().optional(),
  // The chat (#951, lib/chat.ts chatArchive): exported, not imported.
  chat: z.unknown().optional(),
  templates: z
    .array(
      z.object({
        name: str,
        kind: z.enum(["document", "database", "notebook"]),
        payload: z.string().max(20_000_000),
        deleted_at: str.nullable().optional(),
        files: z
          .array(
            z.object({
              id: uid,
              original_id: uid,
              name: str,
              mime: str,
              size: z
                .number()
                .int()
                .min(0)
                .max(10 * 1024 * 1024),
              sha256: z.string().regex(/^[a-f0-9]{64}$/),
            }),
          )
          .max(200)
          .default([]),
      }),
    )
    .max(500)
    .default([]),
  spaces: z
    .array(
      z.object({
        id: uid,
        name: str,
        icon: symbol,
        icon_color: spaceColorSchema.default("none"),
        // Shown as a library (#329); archives from before have none.
        library: z.boolean().optional(),
        visibility: z.enum(["team", "private"]),
        // Archives from before schema 67 have none: their list order counts.
        position: z.number().finite().optional(),
        // A sub-space (#818): the space it sits in, when that is in the
        // archive too; its description and overview. Archives before have none.
        parent_id: uid.nullable().optional(),
        description: z.string().max(2000).optional(),
        overview: z.enum(OVERVIEWS).optional(),
        // How its pages open (#938, lib/page-mode.ts); archives before have none.
        page_mode: z.enum(["read", "edit"]).optional(),
      }),
    )
    .max(500),
  pages: z
    .array(
      z.object({
        id: uid,
        space_id: uid,
        parent_id: uid.nullable(),
        // Below a record of the parent database (#231); archives before it have none.
        parent_row_id: uid.nullable().optional(),
        title: str,
        icon: pageIconSchema,
        cover: coverSchema,
        cover_position: z.number().finite().min(0).max(100).default(50),
        kind: z.enum(["document", "database", "whiteboard", "journal", "dashboard", "notebook", "workflow", "folder"]),
        // Workflow pages (#168): the draft and the activated versions –
        // no runs, no secrets (lib/workflows/archive.ts).
        workflow: workflowArchiveSchema.optional(),
        journal_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
        position: z.number().finite(),
        deleted_at: str.nullable(),
        updated_at: str,
        // Review date and interval (lib/page-review.ts); owners are people
        // of the old workspace and are not carried over.
        review_at: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
        review_every_days: z.number().int().min(1).max(3650).nullable().optional(),
        // Archived (#806, lib/page-archive.ts): when, so a restore keeps the
        // page in the archive (who archived it belongs to the old workspace).
        archived_at: str.nullable().optional(),
        // Other names of the page (lib/aliases.ts).
        aliases: z.array(z.string().max(1000)).max(100).optional(),
        // Tags and property values by name (lib/page-properties-server.ts).
        meta: portableMetaSchema,
        locked: z.number().int().min(0).max(1),
        full_width: z.number().int().min(0).max(1),
        // Folders: also for the folders below (#1899); left out when off.
        full_width_below: z.number().int().min(0).max(1).optional(),
        // Numbered captions (#84); left out when off.
        caption_numbers: z.number().int().min(0).max(1).optional(),
        font: z.enum(["sans", "serif", "mono"]),
        html: html.optional(),
        // Whiteboards: the Yjs state, base64.
        whiteboard: z
          .string()
          .max(20_000_000)
          .regex(/^[A-Za-z0-9+/]*={0,2}$/)
          .optional(),
        database: databaseSchema.optional(),
        // Dashboards: their tiles (checked again on import).
        dashboard: z.array(z.unknown()).max(MAX_TILES).optional(),
        // Notebooks: paper and sheets with their ink (lib/notebook.ts).
        notebook: notebookArchiveSchema.optional(),
        // Handwriting of drawing blocks in documents: block id → stored ink.
        inkBlocks: z.record(z.string().regex(/^[\w-]{1,40}$/), z.object({ ink: z.string().max(6_500_000), recognized: z.string().max(10000).optional() })).optional(),
        form: z
          .object({
            internal: z.number().int().min(0).max(1),
            anonymous: z.number().int().min(0).max(1),
            config: formConfigSchema.optional(),
          })
          .nullable()
          .optional(),
        ...pageExtrasShape,
        snapshots: z.array(snapshot).max(1000).default([]),
        inlineThreads: archivedThreadsSchema.default([]),
        comments: z
          .array(
            z.object({
              row_id: uid.nullable(),
              author: str,
              body: z.string().max(20000),
              // Formatted comments (#450): attachments, page mentions.
              content: richCommentSchema.nullable().optional(),
              resolved: z.number().int().min(0).max(1),
              created_at: str,
            }),
          )
          .max(MAX_ARCHIVE_ROWS)
          .default([]),
      }),
    )
    .max(MAX_ARCHIVE_PAGES),
  files: z
    .array(
      z.object({
        id: uid,
        page_id: uid,
        name: str,
        mime: str,
        size: z
          .number()
          .int()
          .min(0)
          .max(1024 * 1024 * 1024),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
        // Handwriting and highlights on a PDF (lib/ink-store.ts).
        ink: fileInkSchema.optional(),
        // The names it had before a rename (#1143, lib/file-live-names.ts).
        former_names: z.array(z.string().max(1000)).max(FORMER_NAMES_MAX).optional(),
        // Lies in the folder page_id (#1658), and since when.
        in_folder: z.literal(1).optional(),
        created_at: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/).optional(),
        // Sent through a link to collect files (#1661): by whom, when and
        // under which name.
        collected: z.object({ visit: z.string().max(100), name: z.string().max(120), email: z.string().max(254), file: z.string().max(1000), at: z.number().int().min(0) }).optional(),
      }),
    )
    .max(MAX_ARCHIVE_FILES),
});
// A version as stored: a database's compressed or not (schema 195,
// lib/version-payload.ts); in the archive always plain.
type StoredVersion = { html: string | null; html_gzip: Uint8Array | null; title: string | null; created_at: string; appearance: string | null };
type ArchivedVersion = { html: string; title: string; created_at: string; appearance: unknown };
type VersionSize = { id: string; page_id: string; bytes: number; created_at: string };
const archivedVersion = ({ html_gzip, ...s }: StoredVersion): ArchivedVersion => ({
  ...s,
  html: versionHtml({ html: s.html, html_gzip }),
  title: s.title || "",
  appearance: s.appearance ? JSON.parse(String(s.appearance)) : null,
});
// Each version of a database holds all its records – a database with tens of
// thousands of records and months of daily versions would not fit any
// archive. Versions go in newest first (across all databases) while
// flowplan.json stays within MANIFEST_LIMIT; older ones stay behind, the
// current records always go. Only the chosen versions are read.
async function addDatabaseVersions(
  user: Identity,
  manifest: { pages: { id: string; snapshots: ArchivedVersion[] }[] },
  versions: VersionSize[],
) {
  if (!versions.length) return;
  const byId = new Map(manifest.pages.map((p) => [p.id, p]));
  // Room left in flowplan.json, with a margin.
  let room = MANIFEST_LIMIT - Buffer.byteLength(JSON.stringify(manifest)) - 1024 * 1024;
  for (const v of [...versions].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    if (v.bytes + 1024 > room) continue;
    const stored = await one<StoredVersion>("SELECT html,html_gzip,title,created_at,appearance FROM snapshots WHERE id=?", v.id);
    if (!stored) continue;
    const version = archivedVersion(stored);
    // Picker filters (#1709) as in the current schema: only what they see.
    if (version.html.includes('"pickerFilter"') || version.html.includes('"pickerSort"')) {
      const payload = JSON.parse(version.html) as { database?: { fields?: Field[] } };
      if (payload.database?.fields) payload.database.fields = await readablePickerFilters(user, payload.database.fields);
      version.html = JSON.stringify(payload);
    }
    const cost = Buffer.byteLength(JSON.stringify(version)) + 16;
    if (cost > room) continue;
    room -= cost;
    byId.get(v.page_id)!.snapshots.push(version);
  }
  for (const p of manifest.pages) p.snapshots.sort((a, b) => a.created_at.localeCompare(b.created_at));
}
function digest(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}
async function snapshotFor(user: Identity, wid: string) {
  await requireMember(user, wid);
  // Readable pages; journals behind a PIN stay out until unlocked.
  const locked = await lockedPageIds(user, wid);
  const pages = await filterAsync(await all<Page>(
    "SELECT * FROM pages WHERE workspace_id=? ORDER BY position",
    wid,
  ), async (p) => !locked.has(p.id) && await pageRole(user, p));
  // Records hidden from this person (private records), and files only they use.
  const hiddenRows = new Map(await mapAsync(pages, async (p) => [p.id, p.kind === "database" ? (await hiddenRowIds(user, p)) : new Set<string>()]));
  const hiddenFiles = new Set(await flatMapAsync(pages, async (p) => [...await hiddenFileIds(user, p)]));
  const shown = (pageId: string, rowId: string | null | undefined) => !rowId || !hiddenRows.get(pageId)?.has(rowId);
  const pageIds = new Set(pages.map((p) => p.id));
  const spaceIds = new Set(pages.map((p) => p.space_id));
  const shownSpaces = await filterAsync(await all<Space & { position: number | null }>(`SELECT * FROM spaces WHERE workspace_id=? ORDER BY ${SPACE_ORDER}`, wid), async (s) => await spaceRole(user, s) || spaceIds.has(s.id));
  const binaries = new Map<string, ArchiveEntry>();
  let bytes = 0;
  // Space-scoped tags and definitions (#136) only of spaces the person may
  // open – as in the tag picker; templates as in the gallery
  // (canSeeScopedTemplate()).
  const owner = await canManageTaxonomy(user, wid);
  const spaceVisible = new Map<string, boolean>();
  const canOpenSpace = async (spaceId: string | null | undefined) => {
    if (!spaceId || owner) return true;
    if (!spaceVisible.has(spaceId)) {
      const space = await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);
      spaceVisible.set(spaceId, !!space && !space.deleted_at && !!(await spaceRole(user, space)));
    }
    return spaceVisible.get(spaceId)!;
  };
  const databaseVersions: VersionSize[] = [];
  const laterVersions = async (p: Page): Promise<ArchivedVersion[]> => {
    if ((await pageRole(user, p)) === "owner")
      databaseVersions.push(
        ...await all<VersionSize>(`SELECT id,page_id,COALESCE(html_bytes,${sql.byteLength("html")}) bytes,created_at FROM snapshots WHERE page_id=?`, p.id),
      );
    return [];
  };
  const manifest = {
    format: "flowplan-2",
    formattedText: true,
    relationPairs: (await relationPairs()).filter(
      (p) => pageIds.has(p.left_page) && pageIds.has(p.right_page),
    ),
    exportedAt: new Date().toISOString(),
    exportedBy: user.id,
    workspace: await one("SELECT name,icon FROM workspaces WHERE id=?", wid),
    // Guests export only what their pages carry.
    ...((await isGuest(user, wid))
      ? {}
      : {
          pageTaxonomy: {
            // With the icon and whether the colour is automatic (#948).
            tags: await (async () => {
              const auto = new Set((await all<{ id: string }>("SELECT id FROM page_tags WHERE workspace_id=? AND color_auto=1", wid)).map((r) => r.id));
              return (await filterAsync(await workspaceTags(wid), async (t) => await canOpenSpace(t.spaceId))).map((t) => ({
                name: t.name,
                color: t.color,
                autoColor: auto.has(t.id),
                ...(t.icon ? { icon: t.icon } : {}),
                ...(t.spaceId ? { spaceId: t.spaceId } : {}),
              }));
            })(),
            properties: await (async () => {
              const all = await workspaceProperties(wid);
              const relationNames = new Map(all.map((d) => [d.id, d.name]));
              return (await filterAsync(all, async (d) => await canOpenSpace(d.spaceId))).map((d) => ({ name: d.name, type: d.type, ...(d.options.length ? { options: d.options } : {}), ...(d.type === "relation" ? { relationPage: d.relationPage, ...(d.showWithSubPages ? { showWithSubPages: true } : {}) } : {}), ...(d.type === "rollup" ? { relation: relationNames.get(d.relationField ?? ""), rollupField: d.rollupField, aggregate: d.aggregate } : {}), ...(d.spaceId ? { spaceId: d.spaceId } : {}) }));
            })(),
          },
        }),
    ...(await exportHomeLayout(user.id, wid)),
    ...(await exportTabSets(user, wid, pages)),
    // The look, for members (guests export only what their pages carry).
    ...((await isGuest(user, wid))
      ? {}
      : await (async () => {
          const look = await exportLook(wid);
          if (!look.theme && !look.fonts.length) return {};
          return {
            look: {
              theme: look.theme,
              fonts: look.fonts.map((f) => {
                bytes += f.data.length;
                binaries.set(`fonts/${f.id}`, f.data);
                return { id: f.id, name: f.name, size: f.data.length, sha256: digest(f.data) };
              }),
            },
          };
        })()),
    // The automatic link rules, for members (#202).
    ...((await isGuest(user, wid))
      ? {}
      : await (async () => {
          const rules = await workspaceLinkRules(wid);
          return rules.length ? { linkRules: rules } : {};
        })()),
    // The print presets, for members (#215).
    ...((await isGuest(user, wid))
      ? {}
      : await (async () => {
          const print = await workspacePrintPresets(wid);
          return print.presets.length ? { printPresets: print } : {};
        })()),
    // The workspace as a library (#564), for members.
    ...((await isGuest(user, wid)) ? {} : await exportNavigation(wid)),
    // The chat channels the exporter may read, with their messages (#951,
    // lib/chat.ts): members only, no direct conversations, nothing of
    // encrypted spaces. Kept for reading; an import leaves it out.
    // Files uploaded into those channels go along as chat-files/<id>.
    ...(await (async () => {
      const chat = await chatArchive(user, wid);
      if (!chat) return {};
      for (const channel of chat.channels)
        for (const message of channel.messages)
          for (const f of message.files ?? []) {
            const path = await uploadSource(f.id);
            let size: number;
            try {
              size = statSync(path).size;
            } catch {
              throw new HttpError(409, `Datei „${f.name}“ fehlt auf dem Server. Sicherung abgebrochen.`);
            }
            bytes += size;
            if (bytes > EXPANDED_LIMIT) throw new HttpError(413, "Dateien überschreiten 4 GB pro Inhaltsarchiv.");
            // flowplan.json names no checksum of these.
            binaries.set(`chat-files/${f.id}`, { path, size, sha256: "" } satisfies Spooled);
          }
      return { chat };
    })()),
    favorites: (await all<{ page_id: string }>(
      "SELECT page_id FROM favorites WHERE user_id=?",
      user.id,
    ))
      .filter((f) => pageIds.has(f.page_id))
      .map((f) => f.page_id),
    todayFavorites: (await all<{ page_id: string }>(
      "SELECT page_id FROM today_favorites WHERE user_id=? ORDER BY created_at,page_id",
      user.id,
    ))
      .filter((f) => pageIds.has(f.page_id))
      .map((f) => f.page_id),
    templates: await mapAsync(await filterAsync(await all<{
      id: string;
      name: string;
      kind: string;
      payload: string;
      deleted_at: string | null;
      space_id: string | null;
      created_by: string | null;
    }>(
      // Templates of kinds an archive carries (not whiteboards or dashboards).
      "SELECT id,name,kind,payload,deleted_at,space_id,created_by FROM templates WHERE workspace_id=? AND kind IN ('document','database','notebook') AND ((visibility='workspace' AND ?=0) OR created_by=?)",
      wid,
      (await isGuest(user, wid)) ? 1 : 0,
      user.id,
    ), async (t) => t.created_by === user.id || await canSeeScopedTemplate(user, { workspace_id: wid, space_id: t.space_id })), async ({ space_id: _space, created_by: _by, ...t }) => ({
      ...t,
      files: (await all<{
        id: string;
        original_id: string;
        name: string;
        mime: string;
        data: Uint8Array;
      }>("SELECT * FROM template_files WHERE template_id=?", t.id)).map((f) => {
        const data = Buffer.from(f.data);
        bytes += data.length;
        if (bytes > EXPANDED_LIMIT)
          throw new HttpError(
            413,
            "Dateien überschreiten 250 MB pro Inhaltsarchiv.",
          );
        binaries.set(`template-files/${f.id}`, data);
        return {
          id: f.id,
          original_id: f.original_id,
          name: f.name,
          mime: f.mime,
          size: data.length,
          sha256: digest(data),
        };
      }),
    })),
    // In the workspace's order; `position` keeps it on import.
    spaces: await (async () => {
      const kept = new Set(shownSpaces.map((s) => s.id));
      return shownSpaces.map((s, i) => ({
        id: s.id,
        name: s.name,
        icon: s.icon,
        icon_color: s.icon_color || "none",
        ...(s.library ? { library: true } : {}),
        visibility: s.visibility,
        position: i + 1,
        // Sub-spaces (#818): the parent only when it is in the archive too.
        ...(s.parent_id && kept.has(s.parent_id) ? { parent_id: s.parent_id } : {}),
        ...(s.description ? { description: s.description } : {}),
        ...(s.overview && s.overview !== "wiki" && s.overview !== "page" ? { overview: s.overview as "cards" | "list" } : {}),
        ...(spacePageModeOf(s.page_mode) ? { page_mode: spacePageModeOf(s.page_mode)! } : {}),
      }));
    })(),
    pages: await mapAsync(pages, async (p, at) => {
      await exportStep(at + 1, pages.length);
      const db =
        p.kind === "database"
          ? (await one<{ fields: string; views: string; record_layout: string }>(
              "SELECT fields,views,record_layout FROM databases WHERE page_id=?",
              p.id,
            ))
          : null;
      return {
        id: p.id,
        space_id: p.space_id,
        parent_id: p.parent_id && pageIds.has(p.parent_id) ? p.parent_id : null,
        ...(p.parent_row_id && p.parent_id && pageIds.has(p.parent_id) ? { parent_row_id: p.parent_row_id } : {}),
        title: p.title,
        icon: p.icon,
        cover: p.cover,
        cover_position: p.cover_position ?? 50,
        kind: p.kind,
        journal_date: p.journal_date ?? null,
        ...(await exportPageExtras(p)),
        position: p.position,
        deleted_at: p.deleted_at,
        updated_at: p.updated_at,
        review_at: p.review_at ?? null,
        review_every_days: p.review_every_days ?? null,
        ...(p.archived_at ? { archived_at: p.archived_at } : {}),
        ...(pageAliases(p).length ? { aliases: pageAliases(p) } : {}),
        ...((await portableMeta(p.id)) ? { meta: await portableMeta(p.id) } : {}),
        locked: p.locked,
        full_width: p.full_width,
        ...(p.full_width_below ? { full_width_below: 1 } : {}),
        ...(p.caption_numbers ? { caption_numbers: 1 } : {}),
        font: p.font,
        form: await (async () => {
          const form = await one<{
            internal: number;
            anonymous: number;
            config: string;
          }>(
            "SELECT internal,anonymous,config FROM forms WHERE page_id=?",
            p.id,
          );
          return form
            ? {
                ...form,
                config: formConfigSchema.parse(JSON.parse(form.config)),
              }
            : null;
        })(),
        ...(db
          ? {
              database: {
                // Without the properties hidden from this person.
                fields: await visibleFields(user, p, JSON.parse(db.fields)),
                views: JSON.parse(db.views),
                recordLayout: parseRecordLayout(db.record_layout),
                rows: await mapAsync(await visibleRows(
                  user,
                  p,
                  await all<{
                    id: string;
                    cells: string;
                    content: string;
                    position: number;
                    created_at: string;
                    updated_at: string;
                    access: string;
                    created_by: string;
                  }>(
                    "SELECT id,cells,content,position,icon,cover,recurrence,repeat,created_at,updated_at,access,created_by FROM rows WHERE page_id=? ORDER BY position",
                    p.id,
                  ),
                ), 
                  async ({
                    created_by: _by,
                    role: _role,
                    ...r
                  }) => ({
                    ...r,
                    cells: JSON.parse(r.cells),
                    snapshots: await all(
                      "SELECT html,created_at FROM row_snapshots WHERE row_id=? ORDER BY created_at,seq",
                      r.id,
                    ),
                    ...(await recordInkArchive(p.id, r.id)),
                  }),
                ),
                templates: await mapAsync(await all<{
                  id: string;
                  name: string;
                  cells: string;
                  html: string;
                  is_default: number;
                }>(
                  "SELECT id,name,cells,html,is_default FROM row_templates WHERE page_id=?",
                  p.id,
                  // Without the values of properties hidden from this person.
                ), async (t) => ({ ...t, cells: await readableTemplateCells(user, p, t.cells) })),
                ...(await exportDatabaseExtras(p.id, new Set((await visibleRows(user, p, await all<{ id: string; access: string; created_by: string }>("SELECT id,access,created_by FROM rows WHERE page_id=?", p.id))).map((r) => r.id)), new Set(shownSpaces.map((s) => s.id)))),
              },
            }
          : {
              html: await labelsFor(user, String((await one("SELECT html FROM documents WHERE page_id=?", p.id))?.html || "")),
              ...(p.kind === "whiteboard"
                ? { whiteboard: await whiteboardArchive(p) }
                : {}),
              ...(p.kind === "dashboard" ? { dashboard: (await shownTiles(user, await dashboardTiles(p.id))).tiles } : {}),
              ...(p.kind === "notebook" ? { notebook: await notebookArchive(p.id) } : {}),
              ...(p.kind === "workflow" ? { workflow: await workflowArchive(p.id) } : {}),
              ...(p.kind === "document" || p.kind === "journal" ? (await inkBlocksArchive(p.id)) : {}),
            }),
        // Versions of a database hold all its records: only for those who
        // see every record anyway, and added below as far as they fit.
        snapshots: p.kind === "database"
          ? (await laterVersions(p))
          : (await all<StoredVersion>(
              "SELECT html,html_gzip,title,created_at,appearance FROM snapshots WHERE page_id=? ORDER BY created_at,seq",
              p.id,
            )).map(archivedVersion),
        inlineThreads: (await exportInlineComments(p.id)).filter((t) => shown(p.id, t.row_id)),
        comments: (await all<{ row_id: string | null; rich_body: string | null }>(
          `SELECT c.row_id,COALESCE(u.name,'Unbekannt') author,c.body,c.rich_body,c.resolved,c.created_at FROM comments c LEFT JOIN users u ON u.id=c.author_id WHERE c.page_id=?
           UNION ALL SELECT row_id,name || ' (Gast)' author,body,NULL rich_body,resolved,created_at FROM shared_comments WHERE page_id=? ORDER BY created_at`,
          p.id,
          p.id,
        ))
          .filter((c) => shown(p.id, c.row_id))
          .map(({ rich_body, ...c }) => (rich_body ? { ...c, content: richCommentSchema.parse(JSON.parse(rich_body)) } : c)),
      };
    }),
    files: await flatMapAsync(pages, async (p) =>
      await mapAsync((await all<{
        id: string;
        page_id: string;
        name: string;
        mime: string;
        size: number;
        former_names: string | null;
        in_folder: number;
        created_at: string;
      }>(
        "SELECT id,page_id,name,mime,size,former_names,in_folder,created_at FROM files WHERE page_id=?",
        p.id,
      )).filter((f) => !hiddenFiles.has(f.id)), async (f) => {
        const path = (await uploadSource(f.id));
        let size: number;
        try {
          size = statSync(path).size;
        } catch {
          throw new HttpError(
            409,
            `Datei „${f.name}“ fehlt auf dem Server. Sicherung abgebrochen.`,
          );
        }
        bytes += size;
        if (bytes > EXPANDED_LIMIT)
          throw new HttpError(
            413,
            "Dateien überschreiten 4 GB pro Inhaltsarchiv.",
          );
        // Files are streamed into the ZIP; their checksum follows after the
        // transaction (archiveHere).
        binaries.set(`files/${f.id}`, { path, size, sha256: "" } satisfies Spooled);
        const { former_names, in_folder, created_at, ...file } = f;
        const former = formerNames(former_names);
        // Only for those who see it in the folder too.
        const sender = await one<{ visit: string; name: string; email: string; file: string; at: number }>("SELECT v.id visit,v.name,v.email,c.name file,c.at FROM collect_files c JOIN collect_visits v ON v.id=c.visit_id WHERE c.file_id=?", f.id);
        const collected = sender && ["editor", "owner"].includes((await pageRole(user, p)) ?? "") ? sender : null;
        return { ...file, size, sha256: NO_CHECKSUM, ...(in_folder ? { in_folder: 1 as const, created_at: created_at.slice(0, 19) } : {}), ...(former.length ? { former_names: former } : {}), ...(collected ? { collected: { ...collected, at: Number(collected.at) } } : {}), ...(await exportFileInk(f.id)) };
      }),
    ),
  };
  if (binaries.size > MAX_ARCHIVE_FILES)
    throw new HttpError(413, "Höchstens 20.000 Dateien pro Inhaltsarchiv.");
  await addDatabaseVersions(user, manifest, databaseVersions);
  return { manifest, binaries, bytes };
}
// As long as a checksum, for the size flowplan.json will have.
const NO_CHECKSUM = "0".repeat(64);
// The archive's entries: read in one transaction, then the files' checksums.
export async function archiveHere(user: Identity, wid: string) {
  const { manifest, binaries, bytes } = await transaction(async () => await snapshotFor(user, wid));
  for (const file of manifest.files) {
    const entry = binaries.get(`files/${file.id}`) as Spooled;
    const sha256 = await withUploadFile(basename(entry.path), sha256File).catch(() => null);
    if (!sha256) throw new HttpError(409, `Datei „${file.name}“ fehlt auf dem Server. Sicherung abgebrochen.`);
    entry.sha256 = file.sha256 = sha256;
  }
  const validated = archiveSchema.parse(manifest);
  const encoded = Buffer.from(JSON.stringify(validated));
  if (encoded.length > MANIFEST_LIMIT) throw new HttpError(413, MANIFEST_TOO_LARGE);
  if (encoded.length + bytes > EXPANDED_LIMIT)
    throw new HttpError(413, "Inhaltsarchiv zu groß.");
  binaries.set("flowplan.json", encoded);
  return binaries;
}
// In a worker thread like the other exports: a large workspace takes one
// query per page and record, and every file is read for its checksum. The
// limit only ends work that hangs.
const archiveEntries = async (user: Identity, wid: string, job: PoolJobOptions) =>
  await offThread("export.archive", [user, wid], () => archiveHere(user, wid), { ...job, timeoutMs: 60 * 60_000 });
// A file that left the local cache meanwhile (S3_LOCAL_CACHE) comes from the
// bucket. One deleted since the export began ends it with an error: the
// import wants every file flowplan.json names.
const openEntry = async (path: string) => (await openUpload(basename(path)))?.fd ?? openForZip(path);
const zipFile = (entries: Map<string, ArchiveEntry>) =>
  zipOf([...entries].map(([name, entry]) => (Buffer.isBuffer(entry) ? { name, bytes: entry } : { name, open: () => openEntry(entry.path) })));
export async function writeZip(entries: Map<string, ArchiveEntry>) {
  const zip = zipFile(entries);
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    zip.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > ARCHIVE_LIMIT) return void zip.destroy(new HttpError(413, "ZIP überschreitet 100 MB."));
      chunks.push(chunk);
    });
    zip.once("error", reject);
    zip.once("end", () => resolve(Buffer.concat(chunks)));
  });
}
// The workspace part of the JSON export (GET /api/export, "flowplan-1"):
// name, icon, look (#196; uploaded faces only in the ZIP archive) and link
// rules (#202) – what every member and guest sees anyway. Imported by the
// workspace.import command (lib/api.ts).
export async function jsonExportWorkspace(wid: string) {
  return {
    ...(await one<{ name: string; icon: string }>("SELECT name,icon FROM workspaces WHERE id=?", wid)),
    theme: await storedTheme(wid),
    linkRules: await workspaceLinkRules(wid),
    printPresets: await workspacePrintPresets(wid),
    ...(await exportNavigation(wid)),
  };
}
// Streams a workspace archive without holding its files in memory.
export async function exportArchiveStream(user: Identity, wid: string, job: PoolJobOptions = {}) {
  const entries = await archiveEntries(user, wid, job);
  await audit(user.id, "workspace.archive.export", wid);
  return zipFile(entries);
}
export async function exportArchive(user: Identity, wid: string) {
  const entries = await archiveEntries(user, wid, {});
  const bytes = await writeZip(entries);
  await audit(user.id, "workspace.archive.export", wid);
  return bytes;
}
// Foreign exports (Notion, AppFlowy, Markdown) use arbitrary names; they only
// skip folders and macOS metadata instead of rejecting unknown entries.
// Foreign ZIPs (imports, Git) are unpacked in memory: they get a smaller
// budget than Flowplan's own archives, shared across nested ZIPs through
// `budget`, and entries that unpack hundreds of times larger than they are
// (zip bombs) are refused.
// A foreign entry may be as large as an upload (archiveFileLimit, at least
// 10 MB); nested ZIPs (Notion's "Export-…-Part-1.zip") and entries matching
// `largeEntries` (PDFs of an import) as large as a ZIP itself – the budget
// bounds them all together.
// `own` (foreign only): a ZIP Flowplan just wrote itself (the Markdown export
// the Git syncs unpack): entries up to `own.entryBytes`, no zip-bomb check.
export type ZipOptions = {
  foreign?: boolean;
  maxEntries?: number;
  budget?: { left: number };
  largeEntries?: RegExp;
  own?: { entryBytes: number };
};
const FOREIGN_LIMIT = 512 * 1024 * 1024,
  MAX_RATIO = 200;
// Whether a file starts like a ZIP ("PK"): else it is no ZIP at all rather
// than one whose end is missing.
const isZipStart = (head: Uint8Array) => head[0] === 0x50 && head[1] === 0x4b;
function fileHead(path: string) {
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(4);
    readSync(fd, head, 0, 4, 0);
    return head;
  } finally {
    closeSync(fd);
  }
}
export async function readZip(
  bytes: Buffer,
  options: ZipOptions = {},
): Promise<Map<string, Buffer>> {
  if (bytes.length > ARCHIVE_LIMIT)
    throw new HttpError(413, "ZIP darf maximal 100 MB groß sein.");
  const perFile = options.foreign ? options.own?.entryBytes ?? (await archiveFileLimit()) : 10 * 1024 * 1024;
  // Backslashes as folder separators only in ZIPs of other programs
  // (lib/zip-names.ts, #1088).
  return new Promise((resolve, reject) =>
    fromBuffer(
      bytes,
      { lazyEntries: true, validateEntrySizes: true, strictFileNames: !options.foreign },
      (error, zip) => {
        if (error) {
          reject(zipError(error, undefined, isZipStart(bytes)));
          return;
        }
        let total = 0,
          count = 0,
          failed = false,
          current: string | undefined;
        const budget = options.budget ?? { left: options.foreign ? FOREIGN_LIMIT : EXPANDED_LIMIT };
        const result = new Map<string, Buffer>();
        // What went wrong, in words (lib/zip-errors.ts).
        const fail = (e: unknown) => {
          if (failed) return;
          failed = true;
          zip.close();
          reject(zipError(e, current));
        };
        zip.on("error", fail);
        zip.on("end", () => {
          if (!failed) resolve(result);
        });
        zip.on("entry", (entry: Entry) => {
          if (failed) return;
          // UTF-8 without bit 11 (macOS) and NFC, checked again (#556).
          let name: string;
          try {
            name = zipEntryName(entry);
          } catch (error) {
            fail(error);
            return;
          }
          current = name;
          if (
            options.foreign &&
            (name.endsWith("/") ||
              /(^|\/)(__MACOSX|\.DS_Store)(\/|$)/.test(name))
          ) {
            zip.readEntry();
            return;
          }
          count++;
          if (
            count > (options.maxEntries ?? 2001) ||
            entry.isEncrypted() ||
            result.has(name) ||
            (!options.foreign &&
              !/^flowplan\.json$|^(?:files|template-files|fonts|chat-files)\/[a-f0-9-]{36}$/.test(
                name,
              ))
          ) {
            fail(
              new HttpError(
                400,
                "ZIP enthält unbekannte, doppelte oder verschlüsselte Einträge.",
              ),
            );
            return;
          }
          const max =
            name === "flowplan.json"
              ? MANIFEST_LIMIT
              : options.foreign && !options.own && (/\.zip$/i.test(name) || options.largeEntries?.test(name))
                ? Math.max(ARCHIVE_LIMIT, perFile)
                : perFile;
          if (!options.foreign && name === "flowplan.json" && entry.uncompressedSize > MANIFEST_LIMIT) {
            fail(new HttpError(413, MANIFEST_TOO_LARGE));
            return;
          }
          if (
            entry.uncompressedSize > max ||
            total + entry.uncompressedSize > EXPANDED_LIMIT ||
            entry.uncompressedSize > budget.left ||
            (options.foreign && !options.own && entry.uncompressedSize > 1024 * 1024 && entry.uncompressedSize > entry.compressedSize * MAX_RATIO)
          ) {
            fail(
              new HttpError(
                413,
                "Entpacktes Archiv überschreitet das Größenlimit.",
              ),
            );
            return;
          }
          zip.openReadStream(entry, (err, stream) => {
            if (err) {
              fail(err);
              return;
            }
            let size = 0,
              sum = 0;
            const chunks: Buffer[] = [];
            stream.on("error", fail);
            stream.on("data", (chunk: Buffer) => {
              size += chunk.length;
              total += chunk.length;
              budget.left -= chunk.length;
              sum = crc32(chunk, sum);
              if (size > max || total > EXPANDED_LIMIT || budget.left < 0) {
                stream.destroy();
                fail(
                  new HttpError(
                    413,
                    "Entpacktes Archiv überschreitet das Größenlimit.",
                  ),
                );
                return;
              }
              chunks.push(chunk);
            });
            stream.once("end", () => {
              if (failed) return;
              // yauzl checks the sizes, not the checksum (#1088).
              if (sum >>> 0 !== entry.crc32 >>> 0) return fail(new HttpError(400, zipEntryMismatch(name)));
              result.set(name, Buffer.concat(chunks));
              zip.readEntry();
            });
          });
        });
        zip.readEntry();
      },
    ),
  );
}
// How far a restore is when the archive is read, its pages are prepared and
// its files are in place; the transaction is the rest (lib/background-jobs.ts).
const READ_SHARE = 0.1,
  PREPARED_SHARE = 0.7,
  PLACED_SHARE = 0.85;
// Reads a workspace archive from disk: the manifest into memory, files into
// the spool folder while their size and checksum are computed.
export async function readArchiveFile(
  path: string,
  spoolDir: string,
): Promise<Map<string, ArchiveEntry>> {
  if (statSync(path).size > LARGE_ARCHIVE_LIMIT)
    throw new HttpError(413, "ZIP darf maximal 2 GB groß sein.");
  mkdirSync(spoolDir, { recursive: true });
  const perFile = await archiveFileLimit();
  return new Promise((finish, reject) =>
    openZip(
      path,
      { lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
      (error, zip) => {
        if (error) {
          reject(zipError(error, undefined, isZipStart(fileHead(path))));
          return;
        }
        let total = 0,
          count = 0,
          failed = false,
          current: string | undefined;
        const result = new Map<string, ArchiveEntry>();
        const fail = (e: unknown) => {
          if (failed) return;
          failed = true;
          zip.close();
          reject(zipError(e, current));
        };
        const next = async () => {
          try {
            await jobStopPoint();
            await jobProgress((READ_SHARE * count) / zip.entryCount);
          } catch (e) {
            return fail(e);
          }
          zip.readEntry();
        };
        const tooLarge = () =>
          fail(
            new HttpError(
              413,
              "Entpacktes Archiv überschreitet das Größenlimit.",
            ),
          );
        zip.on("error", fail);
        zip.on("end", () => {
          if (!failed) finish(result);
        });
        zip.on("entry", (entry: Entry) => {
          if (failed) return;
          count++;
          current = entry.fileName;
          if (
            count > MAX_ARCHIVE_FILES + 1 ||
            entry.isEncrypted() ||
            result.has(entry.fileName) ||
            !/^flowplan\.json$|^(?:files|template-files|fonts|chat-files)\/[a-f0-9-]{36}$/.test(
              entry.fileName,
            )
          ) {
            fail(
              new HttpError(
                400,
                "ZIP enthält unbekannte, doppelte oder verschlüsselte Einträge.",
              ),
            );
            return;
          }
          const manifest = entry.fileName === "flowplan.json";
          const max = manifest ? MANIFEST_LIMIT : perFile;
          if (manifest && entry.uncompressedSize > MANIFEST_LIMIT) return fail(new HttpError(413, MANIFEST_TOO_LARGE));
          if (
            entry.uncompressedSize > max ||
            total + entry.uncompressedSize > EXPANDED_LIMIT
          )
            return tooLarge();
          zip.openReadStream(entry, (err, stream) => {
            if (err) return fail(err);
            let size = 0;
            const hash = createHash("sha256"),
              chunks: Buffer[] = [],
              target = resolve(spoolDir, String(count)),
              out = manifest
                ? null
                : createWriteStream(target, { flags: "wx" });
            stream.on("error", fail);
            out?.on("error", fail);
            stream.on("data", (chunk: Buffer) => {
              size += chunk.length;
              total += chunk.length;
              if (size > max || total > EXPANDED_LIMIT) {
                stream.destroy();
                return tooLarge();
              }
              if (manifest) chunks.push(chunk);
              else hash.update(chunk);
            });
            if (out) stream.pipe(out);
            const done = () => {
              if (failed) return;
              result.set(
                entry.fileName,
                manifest
                  ? Buffer.concat(chunks)
                  : { path: target, size, sha256: hash.digest("hex") },
              );
              void next();
            };
            if (out) out.once("finish", done);
            else stream.once("end", done);
          });
        });
        zip.readEntry();
      },
    ),
  );
}
// ZIP imports from other tools read from disk (#673): an Obsidian vault
// with its PDFs, pictures and videos is easily larger than readZip's
// 100 MB. The central directory is read from the file; the entries that
// `eager` names (notes and other text, small) are read at once within
// `textBytes`, every other entry stays where it is and is inflated only
// when its `read` is called (one entry in memory at a time). The checks
// are readZip's: entry count, encrypted and duplicate entries, names
// (lib/zip-names.ts), each entry's size, the compression ratio – plus a
// total for everything unpacked: LAZY_ZIP_TOTAL, or twice the ZIP when
// that is more (an instance that allows larger imports,
// FLOWPLAN_IMPORT_MAX_MB, lib/importers/upload.ts). Lazy entries are read
// through lib/zip-file.ts.
export const LAZY_ZIP_TOTAL = 2 * 1024 * 1024 * 1024;
export const LAZY_ZIP_TEXT = 512 * 1024 * 1024;
export type ZipFileOptions = {
  maxEntries: number;
  // Entries read at once (text); all others stay lazy.
  eager: (name: string) => boolean;
  // As readZip's: entries that may be as large as a ZIP itself.
  largeEntries?: RegExp;
  textBytes?: number;
  totalBytes?: number;
};
export async function readZipFile(path: string, options: ZipFileOptions): Promise<Map<string, ZipData>> {
  const perFile = await archiveFileLimit();
  const totalLimit = options.totalBytes ?? Math.max(LAZY_ZIP_TOTAL, 2 * statSync(path).size);
  let textLeft = options.textBytes ?? LAZY_ZIP_TEXT;
  const refs = await new Promise<Map<string, ZipEntryRef>>((finish, reject) =>
    // Backslashes as folder separators (lib/zip-names.ts, #1088); what went
    // wrong in words (lib/zip-errors.ts).
    openZip(path, { lazyEntries: true, validateEntrySizes: true, strictFileNames: false, autoClose: true }, (error, zip) => {
      if (error) return reject(zipError(error, undefined, isZipStart(fileHead(path))));
      let total = 0,
        count = 0,
        failed = false;
      const result = new Map<string, ZipEntryRef>();
      const fail = (e: unknown) => {
        if (failed) return;
        failed = true;
        zip.close();
        reject(zipError(e));
      };
      zip.on("error", fail);
      zip.on("end", () => {
        if (!failed) finish(result);
      });
      zip.on("entry", (entry: Entry) => {
        if (failed) return;
        let name: string;
        try {
          name = zipEntryName(entry);
        } catch (error) {
          return fail(error);
        }
        if (name.endsWith("/") || /(^|\/)(__MACOSX|\.DS_Store)(\/|$)/.test(name)) return zip.readEntry();
        count++;
        if (count > options.maxEntries || entry.isEncrypted() || result.has(name))
          return fail(new HttpError(400, "ZIP enthält unbekannte, doppelte oder verschlüsselte Einträge."));
        if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) return fail(new HttpError(400, zipEntryMethod(name, entry.compressionMethod)));
        if (entry.compressionMethod === 0 && entry.compressedSize !== entry.uncompressedSize) return fail(new HttpError(400, zipEntryMismatch(name)));
        const size = entry.uncompressedSize;
        const max = /\.zip$/i.test(name) || options.largeEntries?.test(name) ? Math.max(ARCHIVE_LIMIT, perFile) : perFile;
        total += size;
        if (options.eager(name)) textLeft -= size;
        if (size > max || total > totalLimit || textLeft < 0 || (size > 1024 * 1024 && size > entry.compressedSize * MAX_RATIO))
          return fail(new HttpError(413, "Entpacktes Archiv überschreitet das Größenlimit."));
        result.set(name, { path, name, offset: entry.relativeOffsetOfLocalHeader, compressedSize: entry.compressedSize, size, method: entry.compressionMethod, crc: entry.crc32 });
        zip.readEntry();
      });
      zip.readEntry();
    }),
  );
  const entries = new Map<string, ZipData>();
  for (const [name, ref] of refs) entries.set(name, options.eager(name) ? readZipEntrySync(ref) : lazyZipEntry(ref));
  return entries;
}
function validateArchive(input: unknown, files: Map<string, ArchiveEntry>) {
  const data = archiveSchema.parse(input),
    seen = new Set<string>(),
    pages = new Map(data.pages.map((p) => [p.id, p]));
  const check = (key: string) => {
    if (seen.has(key))
      throw new HttpError(400, "Doppelte Objekt-ID im Archiv.");
    seen.add(key);
  };
  for (const s of data.spaces) check(s.id);
  const spaces = new Set(data.spaces.map((s) => s.id));
  for (const p of data.pages) {
    check(p.id);
    if (!spaces.has(p.space_id))
      throw new HttpError(400, "Bereich fehlt im Archiv.");
    if (
      (p.kind === "database") !== !!p.database ||
      ((p.kind === "document" || p.kind === "journal" || p.kind === "dashboard" || p.kind === "notebook" || p.kind === "folder") &&
        p.html === undefined) ||
      (p.kind === "notebook" && !p.notebook) ||
      (p.kind === "workflow" && !p.workflow) ||
      (p.kind === "whiteboard" && p.whiteboard === undefined)
    )
      throw new HttpError(400, "Seiteninhalt passt nicht zum Seitentyp.");
    const ancestors = new Set([p.id]);
    let parent = p.parent_id;
    while (parent) {
      const item = pages.get(parent);
      if (!item || item.space_id !== p.space_id || ancestors.has(parent))
        throw new HttpError(400, "Ungültiger Seitenbaum im Archiv.");
      ancestors.add(parent);
      parent = item.parent_id;
    }
    if (p.database) {
      const fieldIds = new Set<string>();
      for (const f of p.database.fields) {
        if (fieldIds.has(f.id))
          throw new HttpError(400, "Doppelte Eigenschaft.");
        fieldIds.add(f.id);
      }
      for (const r of p.database.rows) check(r.id);
      const rowIds = new Set(p.database.rows.map((r) => r.id));
      for (const c of p.comments)
        if (c.row_id && !rowIds.has(c.row_id))
          throw new HttpError(400, "Kommentar verweist auf fremden Eintrag.");
      for (const t of p.inlineThreads)
        if (!t.row_id || !rowIds.has(t.row_id))
          throw new HttpError(
            400,
            "Textkommentar verweist auf fremden Eintrag.",
          );
    } else if (
      p.comments.some((c) => c.row_id) ||
      p.inlineThreads.some((t) => t.row_id)
    )
      throw new HttpError(400, "Ungültiger Eintragskommentar.");
  }
  for (const pair of data.relationPairs) check(pair.id);
  validateRelationGraph(
    data.relationPairs,
    new Map(
      data.pages.flatMap((p) =>
        p.database ? [[p.id, p.database] as const] : [],
      ),
    ),
  );
  for (const f of data.files) {
    check(f.id);
    const bytes = files.get(`files/${f.id}`);
    if (
      !pages.has(f.page_id) ||
      !bytes ||
      entrySize(bytes) !== f.size ||
      entryHash(bytes) !== f.sha256
    )
      throw new HttpError(400, "Datei fehlt oder Prüfsumme stimmt nicht.");
  }
  let templateFileCount = 0;
  for (const template of data.templates) {
    const originals = new Set<string>();
    for (const f of template.files) {
      check(f.id);
      if (originals.has(f.original_id))
        throw new HttpError(400, "Doppelter Vorlagenanhang.");
      originals.add(f.original_id);
      const bytes = files.get(`template-files/${f.id}`);
      if (
        !bytes ||
        entrySize(bytes) !== f.size ||
        entryHash(bytes) !== f.sha256
      )
        throw new HttpError(
          400,
          "Vorlagenanhang fehlt oder Prüfsumme stimmt nicht.",
        );
      templateFileCount++;
    }
  }
  for (const f of data.look?.fonts ?? []) {
    check(f.id);
    const bytes = files.get(`fonts/${f.id}`);
    if (!bytes || entrySize(bytes) !== f.size || entryHash(bytes) !== f.sha256)
      throw new HttpError(400, "Datei fehlt oder Prüfsumme stimmt nicht.");
  }
  // Files of the chat (#951, chat-files/<id>): kept for reading like the
  // chat itself, never imported – only those the chat names count.
  const chatFiles = new Set(
    ((data.chat as { channels?: { messages?: { files?: { id?: unknown }[] }[] }[] } | undefined)?.channels ?? []).flatMap((c) =>
      (Array.isArray(c?.messages) ? c.messages : []).flatMap((m) => (Array.isArray(m?.files) ? m.files : []).map((f) => `chat-files/${String(f?.id)}`)),
    ),
  );
  const chatFileCount = [...files.keys()].filter((name) => name.startsWith("chat-files/") && chatFiles.has(name)).length;
  if (files.size !== data.files.length + templateFileCount + (data.look?.fonts.length ?? 0) + chatFileCount + 1)
    throw new HttpError(400, "Archiv enthält nicht zugeordnete Dateien.");
  return data;
}
// `source` is the archive in memory or, for large archives, a file on disk.
export async function importArchive(
  user: Identity,
  wid: string,
  source: Buffer | string,
) {
  await requireMember(user, wid, "editor");
  const spool = resolve(
    process.env.FLOWPLAN_DATA_DIR || "./data",
    "tmp",
    `archive-${id()}`,
  );
  try {
    return await importEntries(
      user,
      wid,
      Buffer.isBuffer(source)
        ? await readZip(source)
        : await readArchiveFile(source, spool),
    );
  } finally {
    rmSync(spool, { recursive: true, force: true });
  }
}
// The stored form of the archive's documents and their versions, by the page
// or version it belongs to: milliseconds each, which add up to minutes for a
// large archive. Other requests get their turn after each one. Kept in
// memory until the transaction: about as much again as flowplan.json
// (MANIFEST_LIMIT).
async function preparedDocuments(pages: z.infer<typeof archiveSchema>["pages"], rewriteHtml: (html: string) => string) {
  const prepared = new Map<object, StoredHtml>();
  for (const [done, p] of pages.entries()) {
    if (p.kind === "database" || p.kind === "whiteboard") continue;
    await jobStopPoint();
    await jobProgress(READ_SHARE + ((PREPARED_SHARE - READ_SHARE) * done) / pages.length, { phase: "prepare", done, total: pages.length });
    for (const source of [p, ...(p.kind === "document" || p.kind === "journal" ? p.snapshots : [])]) {
      const html = rewriteHtml(source.html!);
      const stored = await preparedDocument(cleanHtml(html));
      // A version keeps the text it came with.
      prepared.set(source, source === p ? stored : { html, state: stored.state });
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  return prepared;
}
async function importEntries(
  user: Identity,
  wid: string,
  entries: Map<string, ArchiveEntry>,
) {
  let raw: unknown;
  try {
    const manifest = entries.get("flowplan.json");
    raw = JSON.parse(
      Buffer.isBuffer(manifest) ? manifest.toString("utf8") : "",
    );
  } catch {
    throw new HttpError(400, "flowplan.json fehlt oder ist beschädigt.");
  }
  const data = validateArchive(raw, entries),
    written: string[] = [];
  // The importer's limits, as for an upload (lib/upload-request.ts): no
  // file larger than they may upload (administrators restore backups
  // under the instance's own limits), and the files – those kept with
  // templates too – and faces count against their storage.
  if (!user.isAdmin) {
    const maxMb = await maxUploadMbFor(user);
    if (data.files.some((f) => f.size > maxMb * 1024 * 1024)) throw (await import("./upload-request")).uploadTooLarge(maxMb, user);
  }
  const importedBytes =
    data.files.reduce((sum, f) => sum + f.size, 0) + data.templates.reduce((sum, t) => sum + t.files.reduce((n, f) => n + f.size, 0), 0) + (data.look?.fonts ?? []).reduce((sum, f) => sum + (f.size <= FONT_LIMITS.bytes ? f.size : 0), 0);
  // Photos and films lose their location, as in every upload: files of
  // before that, or added to the archive by another program.
  const strip = async (key: string, f: { mime: string; size: number }) => {
    const entry = entries.get(key)!;
    if (Buffer.isBuffer(entry)) {
      const data = stripLocation(entry, f.mime);
      entries.set(key, data);
      f.size = data.length;
    } else if (await stripLocationFile(entry.path, f.mime)) f.size = entry.size = statSync(entry.path).size;
  };
  for (const f of data.files) {
    await jobStopPoint();
    await strip(`files/${f.id}`, f);
  }
  for (const f of data.templates.flatMap((template) => template.files)) await strip(`template-files/${f.id}`, f);
  try {
    const pageMap = new Map(data.pages.map((p) => [p.id, id()])),
      rowMap = new Map(
        data.pages.flatMap(
          // Views name record templates too (#2004).
          (p) => [...(p.database?.rows || []), ...(p.database?.templates || [])].flatMap((r) => (r.id ? [[r.id, id()] as const] : [])),
        ),
      ),
      fileMap = new Map(data.files.map((f) => [f.id, id()])),
      spaceMap = new Map(data.spaces.map((s) => [s.id, id()]));
    const pairIds = new Map<string, string>();
    const remapPairs = (input: unknown) =>
      z
        .array(relationPairSchema)
        .max(20000)
        .parse(input)
        .filter((p) => pageMap.has(p.left_page) && pageMap.has(p.right_page))
        .map((p) => {
          if (!pairIds.has(p.id)) pairIds.set(p.id, id());
          return {
            ...p,
            id: pairIds.get(p.id)!,
            left_page: pageMap.get(p.left_page)!,
            right_page: pageMap.get(p.right_page)!,
          };
        });
    for (const p of data.pages)
      if (p.kind === "database")
        for (const snapshot of p.snapshots) {
          let payload;
          try {
            payload = z
              .object({
                database: z.object({
                  fields: z.array(field),
                  views: z.array(view),
                }),
                rows: z
                  .array(
                    z.object({
                      id: uid,
                      cells,
                      position: z.number().finite().default(0),
                      content: html.optional(),
                    }),
                  )
                  .max(MAX_ARCHIVE_ROWS),
              })
              .parse(JSON.parse(snapshot.html));
          } catch {
            throw new HttpError(400, "Ungültige Datenbankversion im Archiv.");
          }
          for (const row of payload.rows)
            if (!rowMap.has(row.id)) rowMap.set(row.id, id());
        }
    const members = new Set(
      (await all<{ user_id: string }>(
        "SELECT user_id FROM members WHERE workspace_id=?",
        wid,
      )).map((m) => m.user_id),
    );
    // An archive from elsewhere: the exporter's own references (their
    // assignments, mentions) become the importer's. Within the same
    // workspace they stay with the exporter.
    const foreign = data.exportedBy && !members.has(data.exportedBy) ? data.exportedBy : null;
    if (foreign) members.add(foreign);
    const person = (value: string) => (value === foreign ? user.id : value);
    let omittedRelations = 0;
    const rewriteUrl = (value: string) =>
      value
        .replace(/(\/api\/files\/)([\w-]+)/g, (match, prefix, fid) =>
          fileMap.has(fid) ? prefix + fileMap.get(fid) : match,
        )
        .replace(/(\/?#page=)([\w-]+)/g, (match, prefix, pid) =>
          pageMap.has(pid) ? prefix + pageMap.get(pid) : match,
        )
        // Links to a record: "#page=…&row=…".
        .replace(/(#page=[\w-]+&(?:amp;)?row=)([\w-]+)/g, (match, prefix, rid) =>
          rowMap.has(rid) ? prefix + rowMap.get(rid) : match,
        );
    const rewriteHtml = (value: string) =>
      cleanHtml(value, (tagName, attribs) => {
        const attrs = remapLinkedAttributes(
          { ...attribs },
          pageMap,
          rowMap,
          (source) => data.pages.find((p) => p.id === source)?.database,
        );
        for (const key of ["href", "src", "data-pdf", "data-model"])
          if (attrs[key]) attrs[key] = rewriteUrl(attrs[key]);
        remapBlockAttributes(attrs, pageMap, spaceMap);
        remapRecordValue(attrs, pageMap, rowMap);
        if (attrs["data-mention"] && !members.has(attrs["data-mention"]))
          delete attrs["data-mention"];
        else if (attrs["data-mention"]) attrs["data-mention"] = person(attrs["data-mention"]);
        return { tagName, attribs: attrs };
      });
    const rewriteFields = (fields: Field[]) =>
      copiedRequiredRules(fields.map((f) => (f.relationPage ? copiedPickerFilter({ ...f, relationPage: pageMap.get(f.relationPage) }, rowMap) : f)), rowMap);
    const rewriteCells = (values: Record<string, unknown>, fields: Field[]) =>
      Object.fromEntries(
        Object.entries(values).map(([key, value]) => {
          const f = fields.find((f) => f.id === key);
          if (f?.type === "relation") {
            const ids = Array.isArray(value)
              ? value
              : typeof value === "string"
                ? [value]
                : [];
            const mapped = ids
              .map((v) => rowMap.get(String(v)))
              .filter(Boolean);
            omittedRelations += ids.length - mapped.length;
            return [key, mapped];
          }
          // Several people (#535): each one that is a member.
          if (f?.type === "person" && Array.isArray(value))
            return [key, value.filter((v): v is string => typeof v === "string" && members.has(v)).map((v) => person(v))];
          if (f?.type === "person")
            return [
              key,
              typeof value === "string" && members.has(value) ? person(value) : "",
            ];
          if (f?.type === "files")
            return [key, mapFileCell(value, rewriteUrl)];
          if (!data.formattedText && typeof value === "string" && isFormattedText(f, fields))
            return [key, escapeInline(value)];
          return [key, value];
        }),
      );
    // What takes long goes before the transaction, which holds up everybody's
    // requests on SQLite: the documents get their editor state and, right
    // before it, the files their place (moved from the unpacked archive).
    await transaction(async () => await enforceUserStorage(user, importedBytes));
    const prepared = await preparedDocuments(data.pages, rewriteHtml);
    // As a background job (lib/background-jobs.ts): from here on it writes,
    // so it can no longer be cancelled.
    await jobWrites();
    const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
    mkdirSync(dir, { recursive: true });
    for (const [done, f] of data.files.entries()) {
      await jobProgress(PREPARED_SHARE + ((PLACED_SHARE - PREPARED_SHARE) * done) / data.files.length, { phase: "files", done, total: data.files.length });
      const path = resolve(dir, fileMap.get(f.id)!);
      const entry = entries.get(`files/${f.id}`)!;
      written.push(path);
      if (Buffer.isBuffer(entry)) await writeFile(path, entry, { flag: "wx" });
      else await storeFile(entry.path, path);
    }
    // The transaction counts its pages on PostgreSQL only (jobProgress).
    const saving = (done: number) => jobProgress(PLACED_SHARE + ((1 - PLACED_SHARE) * done) / Math.max(1, data.pages.length), { phase: "write", done, total: Math.max(1, data.pages.length) });
    await saving(0);
    return await transaction(async () => {
      await requireMember(user, wid, "editor");
      const quota = await quotaCheckpoint(wid);
      await enforceUserStorage(user, importedBytes);
      for (const f of data.files) await publishUpload(fileMap.get(f.id)!);
      // Imported spaces go to the end of the workspace in the archive's
      // order (lib/space-order.ts; the insert trigger places each last).
      const spacesInOrder = data.spaces.every((s) => s.position !== undefined)
        ? [...data.spaces].sort((a, b) => a.position! - b.position!)
        : data.spaces;
      // Sub-spaces (#818) in their parent when it is in the archive, parents
      // first and at most SUBSPACE_DEPTH deep; otherwise at the top level.
      const archived = new Map(data.spaces.map((s) => [s.id, s]));
      const levelOf = (s: (typeof data.spaces)[number]) => {
        let level = 0;
        for (let p = s.parent_id ? archived.get(s.parent_id) : undefined; p && level <= SUBSPACE_DEPTH; p = p.parent_id ? archived.get(p.parent_id) : undefined) level++;
        return level;
      };
      for (const s of [...spacesInOrder].sort((a, b) => levelOf(a) - levelOf(b)))
        await run(
          "INSERT INTO spaces(id,workspace_id,name,icon,visibility,owner_id,icon_color,library,parent_id,description,overview,page_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
          spaceMap.get(s.id)!,
          wid,
          `${s.name} (Import)`,
          s.icon,
          "private",
          user.id,
          s.icon_color,
          s.library ? 1 : 0,
          s.parent_id && archived.has(s.parent_id) && levelOf(s) <= SUBSPACE_DEPTH ? spaceMap.get(s.parent_id)! : null,
          s.description ?? "",
          s.overview ?? "wiki",
          // How its pages open (#938, lib/page-mode.ts).
          spacePageModeOf(s.page_mode),
        );
      for (const p of data.pages)
        await run(
          "INSERT INTO pages(id,workspace_id,space_id,title,icon,cover,cover_position,kind,position,deleted_at,created_by,updated_at,locked,full_width,font,journal_date) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          pageMap.get(p.id)!,
          wid,
          spaceMap.get(p.space_id)!,
          p.title,
          rewriteUrl(p.icon),
          rewriteUrl(p.cover),
          p.cover_position,
          p.kind,
          p.position,
          p.deleted_at,
          user.id,
          p.updated_at,
          p.locked,
          p.full_width,
          p.font,
          p.journal_date ?? null,
        );
      for (const p of data.pages) {
        if (p.caption_numbers) await run("UPDATE pages SET caption_numbers=1 WHERE id=?", pageMap.get(p.id)!);
        if (p.full_width_below) await run("UPDATE pages SET full_width_below=1 WHERE id=?", pageMap.get(p.id)!);
      }
      // Tags and property definitions (#70): definitions only by workspace
      // owners, tags by members who may create them.
      const manageTaxonomy = await canManageTaxonomy(user, wid);
      // Relations of pages (#1972) point to the databases and records as
      // they were made here.
      const linksHere = <P extends Parameters<typeof movedLinks>[0][number]>(properties: P[], count = false) =>
        movedLinks(properties, (pid) => pageMap.get(pid), (rid) => rowMap.get(rid), count ? (n) => (omittedRelations += n) : undefined);
      await importTaxonomy(user, wid, data.pageTaxonomy && { ...data.pageTaxonomy, properties: linksHere(data.pageTaxonomy.properties) }, manageTaxonomy, spaceMap);
      for (const [done, p] of data.pages.entries()) {
        await saving(done);
        const pid = pageMap.get(p.id)!;
        if (p.review_at || p.review_every_days)
          await run("UPDATE pages SET review_at=?,review_every_days=? WHERE id=?", p.review_at ?? null, p.review_every_days ?? null, pid);
        if (p.archived_at) await run("UPDATE pages SET archived_at=? WHERE id=?", p.archived_at, pid);
        if (p.aliases?.length) await run("UPDATE pages SET aliases=? WHERE id=?", storedAliases(aliasList(p.aliases)), pid);
        await applyPortableMeta(user, { id: pid, workspace_id: wid, space_id: spaceMap.get(p.space_id)! }, p.meta && { ...p.meta, properties: p.meta.properties?.filter((x) => !isLinkProperty(x.type)) }, { createDefinitions: manageTaxonomy, definitionsScope: "marked" });
        if (p.form && p.kind === "database")
          await run(
            "INSERT INTO forms(page_id,token,enabled,internal,anonymous,config) VALUES(?,?,0,?,?,?)",
            pid,
            id(),
            p.form.internal,
            p.form.anonymous,
            JSON.stringify(p.form.config || formConfigSchema.parse({})),
          );
        if (p.parent_id)
          await run(
            "UPDATE pages SET parent_id=?,parent_row_id=? WHERE id=?",
            pageMap.get(p.parent_id)!,
            // The record it sits under, if the archive brought it.
            (p.parent_row_id &&
              data.pages.find((x) => x.id === p.parent_id)?.database?.rows.some((r) => r.id === p.parent_row_id) &&
              rowMap.get(p.parent_row_id)) ||
              null,
            pid,
          );
        if (p.database) {
          const d = p.database;
          await run(
            "INSERT INTO databases(page_id,fields,views,record_layout) VALUES(?,?,?,?)",
            pid,
            // Options of archives from before #868 get their colours (lib/option-colors.ts).
            JSON.stringify(withOptionColors(rewriteFields(d.fields))),
            JSON.stringify(
              remapViewReferences(d.views, d.fields, rowMap, d.rows),
            ),
            JSON.stringify(d.recordLayout || {}),
          );
          // A record's editable document (row_documents) is made from its
          // content when it is first opened (lib/row-documents.ts), as for
          // records created in the app. Only records with text comments need
          // it now, for their anchors: converting HTML to a Yjs state takes
          // milliseconds and memory per record, too much for a database with
          // many thousand records in one transaction.
          const threadRows = new Set(p.inlineThreads.map((t) => t.row_id));
          for (const r of d.rows) {
            const rid = rowMap.get(r.id)!,
              content = rewriteHtml(r.content);
            await run(
              "INSERT INTO rows(id,page_id,cells,position,created_at,updated_at,created_by,updated_by,content,icon,cover,recurrence,repeat,access) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
              rid,
              pid,
              JSON.stringify(rewriteCells(r.cells, d.fields)),
              r.position,
              r.created_at,
              r.updated_at,
              user.id,
              user.id,
              content,
              rewriteUrl(r.icon),
              rewriteUrl(r.cover),
              r.recurrence,
              r.repeat,
              r.access,
            );
            if (threadRows.has(r.id)) {
              const document = storedDocument(content);
              await run(
                "INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)",
                rid,
                document.state,
                document.html,
                id(),
              );
            }
            for (const [block, entry] of Object.entries(r.inkBlocks || {})) {
              const items = Object.values(parseInk(entry.ink).pages)[0] || [];
              if (items.length) await writeSurface(pid, block, { ...emptyInk(), pages: { [block]: items } }, entry.recognized || "", user.id, Date.now(), rid);
            }
            for (const snap of r.snapshots) {
              const html = rewriteHtml(snap.html);
              await run(
                // Restored history is kept like manually saved versions.
                "INSERT INTO row_snapshots(id,row_id,state,html,created_by,created_at,kind) VALUES(?,?,?,?,?,?,'manual')",
                id(),
                rid,
                htmlState(html),
                html,
                user.id,
                snap.created_at,
              );
            }
          }
          const templateIds = new Map<string, string>();
          for (const t of d.templates) {
            const tid = (t.id && rowMap.get(t.id)) || id();
            if (t.id) templateIds.set(t.id, tid);
            await run(
              "INSERT INTO row_templates(id,page_id,name,cells,html,is_default,created_by) VALUES(?,?,?,?,?,?,?)",
              tid,
              pid,
              t.name,
              JSON.stringify(rewriteCells(t.cells, d.fields)),
              rewriteHtml(t.html),
              t.is_default,
              user.id,
            );
          }
          await importDatabaseSettings(pid, d.settings, { user: user.id, fields: d.fields, members, templates: templateIds, person, pages: pageMap, spaces: spaceMap });
          await importDatabaseHistory(pid, d, { user: user.id, rows: rowMap, fields: d.fields });
          // Tag-backed properties use this workspace's tags (#79).
          await reconcileTagFields(user, pid);
        } else if (p.kind === "whiteboard") {
          await writeWhiteboard(
            pid,
            Buffer.from(p.whiteboard!, "base64"),
            pageMap,
            rewriteUrl,
            rowMap,
          );
        } else {
          const stored = prepared.get(p)!;
          await run(
            "INSERT INTO documents(page_id,state,html,generation) VALUES(?,?,?,?)",
            pid,
            stored.state,
            stored.html,
            id(),
          );
          // Tasks in the text show up in "My tasks" right away.
          if ((p.kind === "document" || p.kind === "journal") && !p.deleted_at && stored.html.includes('data-type="taskItem"')) await indexPageTasks(pid, false);
          if (p.kind === "dashboard")
            await copyDashboard(parseTiles(JSON.stringify(p.dashboard || [])), pid, pageMap);
          if (p.kind === "notebook") await importNotebook(pid, p.notebook!, fileMap, user.id);
          if (p.kind === "workflow") await importWorkflow(pid, wid, p.workflow!, user.id, pageMap);
          for (const [block, entry] of Object.entries(p.inkBlocks || {})) {
            const items = Object.values(parseInk(entry.ink).pages)[0] || [];
            if (items.length) await writeSurface(pid, block, { ...emptyInk(), pages: { [block]: items } }, entry.recognized || "", user.id);
          }
        }
        await importPageExtras(pid, p, rewriteHtml);
        // Attachments refer to the imported files (#450); others are left out.
        const mapSrc = (src: string) => {
          const next = rewriteUrl(src);
          return next === src ? null : next;
        };
        await importInlineComments(pid, p.inlineThreads, rowMap, user.id, mapSrc);
        for (const c of p.comments) {
          const content = c.content
            ? await importedContent(
                { ...c.content, content: [{ type: "paragraph", content: [{ type: "text", text: `Import · ${c.author}:` }] }, ...(c.content.content || [])] },
                mapSrc,
                (pageId, rowId) =>
                  pageMap.has(pageId) && (!rowId || rowMap.has(rowId))
                    ? { pageId: pageMap.get(pageId)!, ...(rowId ? { rowId: rowMap.get(rowId)! } : {}) }
                    : null,
              )
            : null;
          await run(
            "INSERT INTO comments(id,page_id,row_id,author_id,body,resolved,created_at,rich_body) VALUES(?,?,?,?,?,?,?,?)",
            id(),
            pid,
            c.row_id ? rowMap.get(c.row_id)! : null,
            user.id,
            `Import · ${c.author}:\n${c.body}`,
            c.resolved,
            c.created_at,
            content ? JSON.stringify(richCommentSchema.parse(content)) : null,
          );
        }
        // Database snapshots use JSON payloads; remap their rows separately from current records.
        // Board versions hold only a text summary in archives.
        for (const snap of p.kind === "whiteboard" || p.kind === "dashboard" || p.kind === "notebook" || p.kind === "workflow" || p.kind === "folder" ? [] : p.snapshots) {
          let html = snap.html,
            state: Uint8Array | null = null;
          if (p.kind === "document" || p.kind === "journal") {
            ({ html, state } = prepared.get(snap)!);
          } else {
            try {
              const payload = JSON.parse(html);
              const fields = z.array(field).parse(payload.database.fields);
              payload.database.fields = rewriteFields(fields);
              payload.database.page_id = pid;
              payload.database.views = remapViewReferences(
                z.array(view).parse(payload.database.views),
                fields,
                rowMap,
                payload.rows,
              );
              const snapshotRowMap = new Map<string, string>(
                payload.rows.map((r: { id: string }) => [
                  r.id,
                  rowMap.get(r.id) || id(),
                ]),
              );
              if (payload.inlineThreads)
                payload.inlineThreads = archivedThreadsSchema
                  .parse(payload.inlineThreads)
                  .map((t) => {
                    if (!t.row_id || !snapshotRowMap.has(t.row_id))
                      throw new HttpError(
                        400,
                        "Textkommentar verweist auf fremden Eintrag.",
                      );
                    return { ...t, row_id: snapshotRowMap.get(t.row_id)! };
                  });
              payload.rows = payload.rows.map(
                (r: {
                  id: string;
                  cells: Record<string, unknown>;
                  content?: string;
                }) => ({
                  ...r,
                  id: snapshotRowMap.get(r.id)!,
                  page_id: pid,
                  cells: rewriteCells(r.cells, fields),
                  content: rewriteHtml(r.content || ""),
                }),
              );
              if (payload.relationPairs !== undefined)
                payload.relationPairs = remapPairs(payload.relationPairs);
              if (payload.rowTemplates)
                payload.rowTemplates = z
                  .array(savedRowTemplateSchema)
                  .max(500)
                  .parse(payload.rowTemplates)
                  .map((t) => ({
                    ...t,
                    id: t.id && rowMap.get(t.id),
                    cells: rewriteCells(t.cells, fields),
                    html: rewriteHtml(t.html),
                  }));
              if (payload.formConfig)
                payload.formConfig = formConfigSchema.parse(payload.formConfig);
              // Settings kept in a version name another workspace's people
              // and templates: an imported version leaves them as they are.
              delete payload.settings;
              delete payload.issueSyncStatus;
              if (Array.isArray(payload.comments))
                payload.comments = payload.comments.map(
                  (c: Record<string, unknown>) => ({
                    id: id(),
                    page_id: pid,
                    row_id:
                      typeof c.row_id === "string"
                        ? rowMap.get(c.row_id) || null
                        : null,
                    author_id: user.id,
                    body: `Import (Versionsstand):\n${z.string().max(20000).parse(c.body)}`,
                    resolved: c.resolved === 1 ? 1 : 0,
                    created_at: z.string().max(500).parse(c.created_at),
                  }),
                );
              html = JSON.stringify(payload);
            } catch {
              throw new HttpError(400, "Ungültige Datenbankversion im Archiv.");
            }
          }
          const snapshotId = id();
          // A database's version is stored compressed (schema 195,
          // lib/version-payload.ts).
          const packed = p.kind === "document" || p.kind === "journal" ? null : await packVersion(html);
          await run(
            "INSERT INTO snapshots(id,page_id,state,html,html_gzip,html_bytes,title,created_by,created_at,appearance,kind) VALUES(?,?,?,?,?,?,?,?,?,?,'manual')",
            snapshotId,
            pid,
            state,
            packed ? null : html,
            packed?.html_gzip ?? null,
            packed?.html_bytes ?? null,
            snap.title,
            user.id,
            snap.created_at,
            snap.appearance
              ? JSON.stringify({
                  ...snap.appearance,
                  cover: rewriteUrl(snap.appearance.cover),
                })
              : null,
          );
          // Old archives did not record historical covers; do not infer one from today's page.
          if (!snap.appearance)
            await run("UPDATE snapshots SET appearance=NULL WHERE id=?", snapshotId);
        }
      }
      for (const f of data.files)
        await run(
          "INSERT INTO files(id,page_id,name,mime,size,created_by,former_names,in_folder,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
          fileMap.get(f.id)!,
          pageMap.get(f.page_id)!,
          f.name,
          f.mime,
          f.size,
          user.id,
          f.former_names?.length ? JSON.stringify(f.former_names) : null,
          f.in_folder && data.pages.find((p) => p.id === f.page_id)?.kind === "folder" ? 1 : 0,
          f.created_at ?? nowText(),
        );
      // Who sent the collected ones, a visit each. Nobody can go on with it:
      // it has no link and no key.
      const visits = new Map<string, string>();
      for (const f of data.files) {
        if (!f.collected) continue;
        const known = visits.get(f.collected.visit);
        const visit = known ?? id();
        if (!known) {
          visits.set(f.collected.visit, visit);
          await run("INSERT INTO collect_visits(id,link_id,key_hash,name,email,created_at,last_at,done_at) VALUES(?,NULL,'-',?,?,?,?,?)", visit, f.collected.name, f.collected.email, f.collected.at, f.collected.at, f.collected.at);
        }
        await run("INSERT INTO collect_files(id,visit_id,file_id,name,size,at) VALUES(?,?,?,?,?,?)", id(), visit, fileMap.get(f.id)!, f.collected.file, f.size, f.collected.at);
        await run("UPDATE collect_visits SET files=files+1,told=told+1,bytes=bytes+?,last_at=CASE WHEN last_at<? THEN ? ELSE last_at END WHERE id=?", f.size, f.collected.at, f.collected.at, visit);
      }
      for (const f of data.files) await importFileInk(fileMap.get(f.id)!, f.ink, user.id);
      // Notebook recordings once their files are there (lib/notebook-audio.ts).
      for (const p of data.pages) if (p.kind === "notebook" && p.notebook?.recordings) await restoreRecordings(pageMap.get(p.id)!, p.notebook.recordings, fileMap, user.id);
      for (const p of data.pages) {
        await validateCover(pageMap.get(p.id)!, rewriteUrl(p.cover));
        await validateIcon(pageMap.get(p.id)!, rewriteUrl(p.icon));
        // Record images must be files of their own database page.
        for (const r of p.database?.rows || []) {
          await validateIcon(pageMap.get(p.id)!, rewriteUrl(r.icon));
          await validateCover(pageMap.get(p.id)!, rewriteUrl(r.cover));
        }
        for (const snap of p.snapshots)
          if (snap.appearance)
            await validateCover(
              pageMap.get(p.id)!,
              rewriteUrl(snap.appearance.cover),
            );
      }
      for (const favorite of data.favorites)
        if (pageMap.has(favorite))
          await run(
            "INSERT INTO favorites(user_id,page_id) VALUES(?,?)",
            user.id,
            pageMap.get(favorite)!,
          );
      for (const favorite of data.todayFavorites)
        if (pageMap.has(favorite) && data.pages.find((p) => p.id === favorite)?.kind === "journal")
          await run(
            "INSERT INTO today_favorites(user_id,page_id,created_at) VALUES(?,?,?) ON CONFLICT DO NOTHING",
            user.id,
            pageMap.get(favorite)!,
            Date.now(),
          );
      for (const template of data.templates) {
        let payload;
        try {
          payload = JSON.parse(template.payload);
          const appearance = payload.appearance
            ? appearanceSchema.parse(payload.appearance)
            : undefined;
          const rewrittenAppearance = appearance
            ? { ...appearance, cover: rewriteUrl(appearance.cover) }
            : undefined;
          if (template.kind === "document")
            payload = {
              appearance: rewrittenAppearance,
              html: rewriteHtml(z.string().max(2_000_000).parse(payload.html)),
            };
          else if (template.kind === "notebook")
            payload = { appearance: rewrittenAppearance, html: "", notebook: notebookArchiveSchema.parse(payload.notebook) };
          else {
            const parsed = savedDatabaseTemplateSchema.parse(payload);
            const fields = parsed.database.fields;
            validateRelationGraph(
              parsed.relationPairs,
              new Map(
                parsed.database.page_id
                  ? [[parsed.database.page_id, { fields, rows: parsed.rows }]]
                  : [],
              ),
            );
            for (const row of parsed.rows)
              if (!rowMap.has(row.id)) rowMap.set(row.id, id());
            for (const t of parsed.rowTemplates || [])
              if (t.id && !rowMap.has(t.id)) rowMap.set(t.id, id());
            // A template can survive its source page. Keep a virtual source ID
            // so self-relations can still be rebound when it is applied later.
            const sourcePage = parsed.database.page_id;
            const templatePage = sourcePage
              ? pageMap.get(sourcePage) || id()
              : undefined;
            const templateHtml = (value: string) =>
              cleanHtml(rewriteHtml(value), (tagName, attribs) => ({
                tagName,
                attribs:
                  sourcePage && attribs.href === `/#page=${sourcePage}`
                    ? { ...attribs, href: `/#page=${templatePage}` }
                    : attribs,
              }));
            payload = {
              appearance: rewrittenAppearance,
              database: {
                page_id: templatePage,
                // Conditions of "Pflichtfeld" (#1953) after the relations to
                // the template itself are bound again.
                fields: copiedRequiredRules(
                  fields.map((f) =>
                    f.relationPage && f.relationPage === sourcePage
                      ? copiedPickerFilter({ ...f, relationPage: templatePage }, rowMap)
                      : f.relationPage
                        ? copiedPickerFilter({ ...f, relationPage: pageMap.get(f.relationPage) }, rowMap)
                        : f,
                  ),
                  rowMap,
                ),
                views: remapViewReferences(
                  parsed.database.views,
                  fields,
                  rowMap,
                  parsed.rows,
                ),
              },
              rows: parsed.rows.map((row) => ({
                ...row,
                id: rowMap.get(row.id),
                cells: rewriteCells(row.cells, fields),
                content: templateHtml(row.content),
              })),
              rowTemplates: parsed.rowTemplates?.map((t) => ({
                ...t,
                id: t.id && rowMap.get(t.id),
                cells: rewriteCells(t.cells, fields),
                html: templateHtml(t.html),
              })),
              relationPairs: parsed.relationPairs.map((p) => ({
                ...p,
                id: id(),
                left_page: templatePage!,
                right_page: templatePage!,
              })),
              formConfig: parsed.formConfig,
            };
          }
        } catch {
          throw new HttpError(400, "Ungültige Seitenvorlage im Archiv.");
        }
        const templateId = id();
        await run(
          "INSERT INTO templates(id,workspace_id,name,kind,payload,created_by,visibility,deleted_at) VALUES(?,?,?,?,?,?,'private',?)",
          templateId,
          wid,
          template.name,
          template.kind,
          JSON.stringify(payload),
          user.id,
          template.deleted_at || null,
        );
        for (const f of template.files)
          await run(
            "INSERT INTO template_files(id,template_id,original_id,name,mime,data) VALUES(?,?,?,?,?,?)",
            id(),
            templateId,
            fileMap.get(f.original_id) || f.original_id,
            f.name,
            f.mime,
            entryBytes(entries.get(`template-files/${f.id}`)!),
          );
      }
      // The relations of pages now that the records are there (#1972).
      for (const p of data.pages) {
        const links = linksHere((p.meta?.properties ?? []).filter((x) => isLinkProperty(x.type)), true);
        if (links.length)
          await applyPortableMeta(user, { id: pageMap.get(p.id)!, workspace_id: wid, space_id: spaceMap.get(p.space_id)! }, { properties: links }, { createDefinitions: manageTaxonomy, definitionsScope: "marked" });
      }
      for (const pair of remapPairs(data.relationPairs))
        await insertRelationPair(pair);
      await importHomeLayout(user.id, wid, data.home, { pages: pageMap, rows: rowMap, spaces: spaceMap, rewriteUrl });
      await importTabSets(user.id, wid, data.tabSets, [pageMap, rowMap, spaceMap]);
      // The workspace's look, when an owner imports into a workspace that
      // has none yet (lib/workspace-fonts.ts importLook), and its link
      // rules, added to the workspace's own (lib/auto-link-rules.ts).
      // Invalid ones are left out and counted for the report.
      const omittedSettings = { linkRules: 0, fonts: 0, theme: 0, printPresets: 0 };
      if (data.look) {
        const look = await importLook(user, wid, {
          theme: data.look.theme,
          // Faces larger than allowed are not even read.
          fonts: data.look.fonts.map((f) => ({ id: f.id, name: f.name, data: f.size <= FONT_LIMITS.bytes ? entryBytes(entries.get(`fonts/${f.id}`)!) : null })),
        });
        omittedSettings.fonts = look.droppedFonts;
        omittedSettings.theme = look.droppedTheme ? 1 : 0;
      }
      omittedSettings.linkRules = (await importLinkRules(user, wid, data.linkRules)).dropped;
      omittedSettings.printPresets = (await importPrintPresets(user, wid, data.printPresets)).dropped;
      await importNavigation(user, wid, data.navigation);
      await audit(
        user.id,
        "workspace.archive.import",
        wid,
        `${data.pages.length} Seiten, ${data.files.length} Dateien`,
      );
      await quota();
      return {
        pages: data.pages.length,
        files: data.files.length,
        spaces: [...spaceMap.values()],
        pageIds: Object.fromEntries(pageMap),
        omittedRelations,
        omittedSettings,
      };
    }, user);
  } catch (error) {
    for (const path of written)
      try {
        unlinkSync(path);
      } catch {}
    throw error;
  }
}
