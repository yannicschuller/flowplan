import type { JsonValue } from "@/modules/shared/json-value";
import { escapeInline, isFormattedText } from "@/modules/shared/inline-markdown";
import { spacePageModeOf } from "@/modules/shared/page-mode";
import { OVERVIEWS, SUBSPACE_DEPTH } from "@/modules/workspaces/subspace-tree";
import { exportNavigation, importNavigation } from "@/modules/workspaces/workspace-navigation-server";
import { exportLook, FONT_LIMITS, importLook, storedTheme } from "@/modules/appearance/workspace-fonts";
import { importLinkRules, linkRulesImport, workspaceLinkRules } from "@/modules/editor-kit/auto-link-rules";
import { registeredChatArchive } from "./archive-chat";
import { importPrintPresets, workspacePrintPresets } from "./print-settings";
import { importWorkflow, workflowArchive, workflowArchiveSchema } from "@/modules/workflows/archive";
import { reconcileTagFields } from "@/modules/databases/tag-fields";
import { copyDashboard, dashboardTiles, shownTiles } from "@/modules/document-model/dashboard-tiles";
import { importNotebook, notebookArchive, notebookArchiveSchema } from "@/modules/notebooks/notebook";
import { restoreRecordings } from "@/modules/notebooks/notebook-audio";
import { pageInkDocs, writeSurface, inkBlockIds } from "@/modules/notebooks/page-ink-store";
import { emptyInk, hasInk, parseInk, serializeInk } from "@/modules/shared/ink/model";
import { aliasList, pageAliases, storedAliases } from "@/modules/shared/aliases";
import { MAX_TILES, parseTiles } from "@/modules/document-model/dashboard-schema";
import { whiteboardData, writeWhiteboard } from "@/modules/whiteboards/whiteboard";
import { parseRecordLayout, recordLayoutSchema } from "@/modules/database-model/record-layout";
import { hiddenRowIds, visibleRows } from "@/modules/record-access/row-access";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { readableTemplateCells } from "@/modules/record-access/template-cells";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { parseRecurrence, parseRepeat } from "@/modules/shared/recurrence";
import { quotaCheckpoint } from "@/modules/instance/workspace-quota";
import { enforceUserStorage, maxUploadMbFor } from "@/modules/admin/user-limits";
import { mapFileCell } from "@/modules/database-model/file-cells";
import { spaceColorSchema } from "@/modules/workspaces/space-appearance";
import { MAX_WORKSPACE_IMAGE, workspaceImage } from "@/modules/workspaces/workspace-icon";
import {
  archivedThreadsSchema,
  exportInlineComments,
  importInlineComments,
} from "@/modules/document-model/inline-comment-archive";
import { richCommentSchema } from "@/modules/document-model/comment-content";
import { importedContent } from "@/modules/document-model/comment-extras";
import {
  appearanceSchema,
  coverSchema,
  pageIconSchema,
} from "@/modules/ui/page-appearance";
import { validateCover, validateIcon } from "@/modules/document-model/page-covers";
import { remapViewReferences } from "@/modules/database-model/view-references";
import { copiedPickerFilter } from "@/modules/database-model/relation-default-filter";
import { readablePickerFilters } from "@/modules/database-model/relation-default-filter-server";
import { remapLinkedAttributes } from "@/modules/databases/linked-view-references";
import {
  savedRowTemplateSchema,
  savedDatabaseTemplateSchema,
} from "@/modules/databases/saved-database-template";
import {
  relationPairSchema,
  relationPairs,
  insertRelationPair,
  validateRelationGraph,
} from "@/modules/database-model/relation-sync";
import { formConfigSchema } from "@/modules/database-model/form-settings";
import { indexPageTasks } from "@/modules/tasks/doc-tasks";
import {
  databaseExtras,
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
  pageExtras,
  remapBlockAttributes,
  rowAccessSchema,
} from "./archive-extras";
import { open as openZip, type Entry } from "yauzl";
import { zipEntryName } from "@/modules/platform/zip-names";
import { archiveFileLimit, isZipStart, MAX_RATIO, readZip } from "@/modules/instance/read-zip";
export { readZip, type ZipOptions } from "@/modules/instance/read-zip";
import { Readable } from "node:stream";
import { lazyZipEntry, readZipEntrySync, type ZipData, type ZipEntryRef } from "./zip-file";
import { zipEntryMethod, zipEntryMismatch, zipError } from "./zip-errors";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  copyFileSync,
  createWriteStream,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  unlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { MAX_TEMPLATE_PAYLOAD } from "@/modules/shared/template-rules";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { all, one, run, id, nowText, transaction, audit, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { favoritesTable } from "@/modules/platform/db-schema/favorites";
import { filesTable } from "@/modules/platform/db-schema/files";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pageTagsTable } from "@/modules/platform/db-schema/page-tags";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowSnapshotsTable } from "@/modules/platform/db-schema/row-snapshots";
import { rowTemplatesTable } from "@/modules/platform/db-schema/row-templates";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { templateFilesTable } from "@/modules/platform/db-schema/template-files";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { todayFavoritesTable } from "@/modules/platform/db-schema/today-favorites";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { SPACE_ORDER } from "@/modules/workspaces/space-order";
import { requireMember, pageRole, spaceRole, isGuest } from "@/modules/workspaces/permissions";
import { applyPortableMeta, canManageTaxonomy, importTaxonomy, portableMeta, portableMetaSchema, workspaceProperties, workspaceTags } from "@/modules/documents/page-properties-server";
import { PAGE_PROPERTY_TYPES } from "@/modules/document-model/page-properties";
import { HttpError } from "@/modules/platform/http-error";
import { ARCHIVE_LIMIT, EXPANDED_LIMIT, MANIFEST_LIMIT, MANIFEST_TOO_LARGE, writeZip, zipFile, type ArchiveEntry, type Spooled } from "@/modules/platform/zip-write";
export { ARCHIVE_LIMIT, writeZip, type ArchiveEntry, type Spooled };
import { field, view } from "@/modules/databases/database-schema";
import { cleanHtml, htmlState, storedDocument } from "@/modules/document-model/document-server";
import { packVersion, versionHtml } from "@/modules/document-model/version-payload";
import type { Identity, Page, Field, Space } from "@/modules/shared/types";
import { MAX_ARCHIVE_ROWS } from "./archive-limits";
import { filterAsync, flatMapAsync, mapAsync } from "@/modules/shared/each-async";
import { publishUpload, uploadSource } from "@/modules/platform/storage";
import { withOptionColors } from "@/modules/database-model/option-colors";
import { FORMER_NAMES_MAX, formerNames } from "@/modules/files/file-live-names";

// Workspace archives stream files from and to disk, so they may be large.
export const LARGE_ARCHIVE_LIMIT = 2 * 1024 * 1024 * 1024;
const MAX_ARCHIVE_FILES = 20000;
// Records per database (modules/import-export/archive-limits.ts), pages per archive and
// comments per page (a database's record comments belong to its page): far
// beyond real workspaces. What bounds an archive is its size – MANIFEST_LIMIT
// (modules/platform/zip-write.ts, 64 MB) for flowplan.json, EXPANDED_LIMIT for all
// of it.
export { MAX_ARCHIVE_ROWS };
const MAX_ARCHIVE_PAGES = 50_000;
const entrySize = (e: ArchiveEntry) => (Buffer.isBuffer(e) ? e.length : e.size);
function fileDigest(path: string) {
  const hash = createHash("sha256"),
    fd = openSync(path, "r"),
    chunk = Buffer.alloc(1024 * 1024);
  try {
    for (let n; (n = readSync(fd, chunk, 0, chunk.length, null)) > 0;)
      hash.update(chunk.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}
const entryHash = (e: ArchiveEntry) =>
  Buffer.isBuffer(e) ? createHash("sha256").update(e).digest("hex") : e.sha256;
const entryBytes = (e: ArchiveEntry) =>
  Buffer.isBuffer(e) ? e : readFileSync(e.path);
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
  // Repeating record (modules/database-model/repeat-records.ts).
  repeat: z
    .string()
    .max(500)
    .default("")
    .refine((v) => !v || !!parseRepeat(v), "Ungültige Wiederholung."),
  // Who may see the record (modules/record-access/row-access.ts); grants stay behind.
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
        // Referred to by scheduled automations (modules/import-export/archive-extras.ts).
        id: z.string().max(100).optional(),
        name: str,
        cells,
        html,
        is_default: z.number().int().min(0).max(1),
      }),
    )
    .max(500)
    .default([]),
  ...databaseExtras,
});
// The handwriting of a document's drawing blocks still in it.
async function inkBlocksArchive(pageId: string) {
  const html = (await documentHtml(pageId))?.html || "";
  const blocks = new Set(inkBlockIds(html));
  const inkBlocks: Record<string, { ink: string; recognized?: string }> = {};
  for (const [surface, ink] of await pageInkDocs(pageId))
    if (blocks.has(surface) && hasInk(ink.doc)) inkBlocks[surface] = { ink: serializeInk(ink.doc), ...(!!ink.recognized && { recognized: ink.recognized }) };
  return Object.keys(inkBlocks).length ? { inkBlocks } : {};
}
// The handwriting of a record's drawing blocks (#812).
async function recordInkArchive(pageId: string, rowId: string) {
  const inkBlocks: Record<string, { ink: string; recognized?: string }> = {};
  for (const [surface, ink] of await pageInkDocs(pageId, rowId))
    if (hasInk(ink.doc)) inkBlocks[surface] = { ink: serializeInk(ink.doc), ...(!!ink.recognized && { recognized: ink.recognized }) };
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
        .array(z.object({ name: z.string().max(1000), type: z.enum(PAGE_PROPERTY_TYPES), options: z.array(z.string().max(1000)).max(500).optional(), spaceId: uid.optional() }))
        .max(500)
        .default([]),
    })
    .optional(),
  // The exporter's start page of the workspace (modules/shared/home-layout-schema.ts).
  home: z.custom<JsonValue>().optional(),
  // The workspace's look (#196, modules/appearance/workspace-fonts.ts): its theme and the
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
  // The workspace's automatic link rules (#202, modules/editor-kit/auto-link-rules.ts),
  // checked rule by rule on import (importLinkRules). Archives from before
  // have none; an older Flowplan ignores the key (zod strips it).
  linkRules: linkRulesImport,
  // The workspace's print presets (#215, modules/import-export/print-settings.ts), checked
  // preset by preset on import (importPrintPresets).
  printPresets: z.unknown().optional(),
  // The workspace as a library and its hidden places (#564,
  // modules/workspaces/workspace-navigation-server.ts): taken over by an owner into a
  // workspace that has none yet.
  navigation: z.unknown().optional(),
  // The chat (#951, modules/chat/chat-archive.ts chatArchive): exported, not imported.
  chat: z.unknown().optional(),
  templates: z
    .array(
      z.object({
        name: str,
        kind: z.enum(["document", "database", "notebook"]),
        payload: z.string().max(MAX_TEMPLATE_PAYLOAD),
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
        // How its pages open (#938, modules/shared/page-mode.ts); archives before have none.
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
        // no runs, no secrets (modules/workflows/archive.ts).
        workflow: workflowArchiveSchema.optional(),
        journal_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
        position: z.number().finite(),
        deleted_at: str.nullable(),
        updated_at: str,
        // Review date and interval (modules/documents/page-review.ts); owners are people
        // of the old workspace and are not carried over.
        review_at: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable()
          .optional(),
        review_every_days: z.number().int().min(1).max(3650).nullable().optional(),
        // Archived (#806, modules/document-model/page-archive.ts): when, so a restore keeps the
        // page in the archive (who archived it belongs to the old workspace).
        archived_at: str.nullable().optional(),
        // Other names of the page (modules/shared/aliases.ts).
        aliases: z.array(z.string().max(1000)).max(100).optional(),
        // Tags and property values by name (modules/documents/page-properties-server.ts).
        meta: portableMetaSchema,
        locked: z.number().int().min(0).max(1),
        full_width: z.number().int().min(0).max(1),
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
        // Notebooks: paper and sheets with their ink (modules/notebooks/notebook.ts).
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
        ...pageExtras,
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
        // Handwriting and highlights on a PDF (modules/pdf/ink-store.ts).
        ink: fileInkSchema.optional(),
        // The names it had before a rename (#1143, modules/files/file-live-names.ts).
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
// modules/document-model/version-payload.ts); in the archive always plain.
type StoredVersion = { html: string | null; html_gzip: Uint8Array | null; title: string | null; created_at: string | null; appearance: string | null };
type ArchivedVersion = { html: string; title: string; created_at: string | null; appearance: unknown };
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
    const s = snapshotsTable;
    const [stored] = await orm.select({ html: s.html, html_gzip: s.html_gzip, title: s.title, created_at: s.created_at, appearance: s.appearance }).from(s).where(eq(s.id, v.id)).limit(1);
    if (!stored) continue;
    const version = archivedVersion(stored);
    // Picker filters (#1709) as in the current schema: only what they see.
    if (version.html.includes('"pickerFilter"')) {
      const payload: { database?: { fields?: Field[] } } = JSON.parse(version.html);
      if (payload.database?.fields) payload.database.fields = await readablePickerFilters(user, payload.database.fields);
      version.html = JSON.stringify(payload);
    }
    const cost = Buffer.byteLength(JSON.stringify(version)) + 16;
    if (cost > room) continue;
    room -= cost;
    byId.get(v.page_id)!.snapshots.push(version);
  }
  for (const p of manifest.pages)
    p.snapshots.sort((a, b) => {
      if (a.created_at === null) throw new TypeError("Missing snapshot date");
      return a.created_at.localeCompare(String(b.created_at));
    });
}
// A document's HTML.
async function documentHtml(pageId: string) {
  return (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, pageId)).limit(1))[0];
}
async function workspaceNameIcon(wid: string) {
  return (await orm.select({ name: workspacesTable.name, icon: workspacesTable.icon }).from(workspacesTable).where(eq(workspacesTable.id, wid)).limit(1))[0];
}
// Templates of kinds an archive carries (not whiteboards or dashboards):
// the workspace's shared ones (not for guests) and the person's own.
async function archivedTemplates(wid: string, userId: string, guest: boolean) {
  const t = templatesTable;
  const own = eq(t.created_by, userId);
  return await orm
    .select({ id: t.id, name: t.name, kind: t.kind, payload: t.payload, deleted_at: t.deleted_at, space_id: t.space_id, created_by: t.created_by })
    .from(t)
    .where(and(eq(t.workspace_id, wid), inArray(t.kind, ["document", "database", "notebook"]), guest ? own : or(eq(t.visibility, "workspace"), own)));
}
const updatePage = (pageId: string, values: Partial<typeof pagesTable.$inferInsert>) => orm.update(pagesTable).set(values).where(eq(pagesTable.id, pageId));
function digest(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}
async function snapshotFor(user: Identity, wid: string) {
  await requireMember(user, wid);
  // Readable pages; journals behind a PIN stay out until unlocked.
  const locked = await lockedPageIds(user, wid);
  // Raw: whole rows as Pages (pageRole(), and their columns go into the archive).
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
  const binaries = new Map<string, ArchiveEntry>();
  let bytes = 0;
  // Space-scoped tags, definitions and templates (#136) only of spaces the
  // person may open – as in the tag picker and the template gallery.
  const owner = await canManageTaxonomy(user, wid);
  const spaceVisible = new Map<string, boolean>();
  const canOpenSpace = async (spaceId: string | null | undefined) => {
    if (!spaceId || owner) return true;
    if (!spaceVisible.has(spaceId)) {
      // Raw: the whole row as a Space for spaceRole().
      const space = await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);
      spaceVisible.set(spaceId, !!space && !space.deleted_at && !!(await spaceRole(user, space)));
    }
    return spaceVisible.get(spaceId)!;
  };
  const databaseVersions: VersionSize[] = [];
  const laterVersions = async (p: Page): Promise<ArchivedVersion[]> => {
    if ((await pageRole(user, p)) === "owner")
      databaseVersions.push(
        // Raw: sql.byteLength() is a dialect helper of the raw layer.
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
    workspace: await workspaceNameIcon(wid),
    // Guests export only what their pages carry.
    ...(!(await isGuest(user, wid)) && {
      pageTaxonomy: {
        // With the icon and whether the colour is automatic (#948).
        tags: await (async () => {
          const auto = new Set(
            (await orm.select({ id: pageTagsTable.id }).from(pageTagsTable).where(and(eq(pageTagsTable.workspace_id, wid), eq(pageTagsTable.color_auto, 1)))).map((r) => r.id),
          );
          return (await filterAsync(await workspaceTags(wid), async (t) => await canOpenSpace(t.spaceId))).map((t) => ({
            name: t.name,
            color: t.color,
            autoColor: auto.has(t.id),
            ...(!!t.icon && { icon: t.icon }),
            ...(!!t.spaceId && { spaceId: t.spaceId }),
          }));
        })(),
        properties: (await filterAsync(await workspaceProperties(wid), async (d) => await canOpenSpace(d.spaceId))).map((d) => ({ name: d.name, type: d.type, ...(!!d.options.length && { options: d.options }), ...(!!d.spaceId && { spaceId: d.spaceId }) })),
      },
    }),
    ...(await exportHomeLayout(user.id, wid)),
    // The look, for members (guests export only what their pages carry).
    ...(await (async () => {
      if (await isGuest(user, wid)) return {};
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
    ...(await (async () => {
      if (!(await isGuest(user, wid))) {
        const rules = await workspaceLinkRules(wid);
        if (rules.length) return { linkRules: rules };
      }
      return {};
    })()),
    // The print presets, for members (#215).
    ...(await (async () => {
      if (!(await isGuest(user, wid))) {
        const print = await workspacePrintPresets(wid);
        if (print.presets.length) return { printPresets: print };
      }
      return {};
    })()),
    // The workspace as a library (#564), for members.
    ...(await (async () => {
      if (await isGuest(user, wid)) return {};
      return exportNavigation(wid);
    })()),
    // The chat channels the exporter may read, with their messages (#951,
    // modules/chat/chat-archive.ts): members only, no direct conversations, nothing of
    // encrypted spaces. Kept for reading; an import leaves it out.
    // Files uploaded into those channels go along as chat-files/<id>.
    ...(await (async () => {
      const chat = await registeredChatArchive()(user, wid);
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
            binaries.set(`chat-files/${f.id}`, { path, size, sha256: fileDigest(path) } satisfies Spooled);
          }
      return { chat };
    })()),
    favorites: (await orm.select({ page_id: favoritesTable.page_id }).from(favoritesTable).where(eq(favoritesTable.user_id, user.id)))
      .filter((f) => pageIds.has(f.page_id))
      .map((f) => f.page_id),
    todayFavorites: (
      await orm
        .select({ page_id: todayFavoritesTable.page_id })
        .from(todayFavoritesTable)
        .where(eq(todayFavoritesTable.user_id, user.id))
        .orderBy(asc(todayFavoritesTable.created_at), asc(todayFavoritesTable.page_id))
    )
      .filter((f) => pageIds.has(f.page_id))
      .map((f) => f.page_id),
    templates: await mapAsync(await filterAsync(await archivedTemplates(wid, user.id, await isGuest(user, wid)), async (t) => t.created_by === user.id || await canOpenSpace(t.space_id)), async ({ space_id: _space, created_by: _by, ...t }) => ({
      ...t,
      // The columns the archive takes (the row is not copied whole).
      files: (
        await orm
          .select({
            id: templateFilesTable.id,
            original_id: templateFilesTable.original_id,
            name: templateFilesTable.name,
            mime: templateFilesTable.mime,
            data: templateFilesTable.data,
          })
          .from(templateFilesTable)
          .where(eq(templateFilesTable.template_id, t.id))
      ).map((f) => {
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
      // Raw: whole rows as Spaces for spaceRole(), in SPACE_ORDER (a raw fragment).
      const shown = await filterAsync(await all<Space & { position: number | null }>(`SELECT * FROM spaces WHERE workspace_id=? ORDER BY ${SPACE_ORDER}`, wid), async (s) => await spaceRole(user, s) || spaceIds.has(s.id));
      const kept = new Set(shown.map((s) => s.id));
      return shown.map((s, i) => ({
        id: s.id,
        name: s.name,
        icon: s.icon,
        icon_color: s.icon_color || "none",
        ...(!!s.library && { library: true }),
        visibility: s.visibility,
        position: i + 1,
        // Sub-spaces (#818): the parent only when it is in the archive too.
        ...(!!s.parent_id && kept.has(s.parent_id) && { parent_id: s.parent_id }),
        ...(!!s.description && { description: s.description }),
        ...(!!s.overview && s.overview !== "wiki" && s.overview !== "page" && { overview: s.overview }),
        ...(!!spacePageModeOf(s.page_mode) && { page_mode: spacePageModeOf(s.page_mode)! }),
      }));
    })(),
    pages: await mapAsync(pages, async (p) => {
      const db =
        p.kind === "database"
          ? (
              await orm
                .select({ fields: databasesTable.fields, views: databasesTable.views, record_layout: databasesTable.record_layout })
                .from(databasesTable)
                .where(eq(databasesTable.page_id, p.id))
                .limit(1)
            )[0]
          : null;
      return {
        id: p.id,
        space_id: p.space_id,
        parent_id: p.parent_id && pageIds.has(p.parent_id) ? p.parent_id : null,
        ...(!!p.parent_row_id && !!p.parent_id && pageIds.has(p.parent_id) && { parent_row_id: p.parent_row_id }),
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
        ...(!!p.archived_at && { archived_at: p.archived_at }),
        ...(!!pageAliases(p).length && { aliases: pageAliases(p) }),
        ...(!!(await portableMeta(p.id)) && { meta: await portableMeta(p.id) }),
        locked: p.locked,
        full_width: p.full_width,
        ...(!!p.caption_numbers && { caption_numbers: 1 }),
        font: p.font,
        form: await (async () => {
          const [form] = await orm
            .select({ internal: formsTable.internal, anonymous: formsTable.anonymous, config: formsTable.config })
            .from(formsTable)
            .where(eq(formsTable.page_id, p.id))
            .limit(1);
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
                  await orm
                    .select({
                      id: rowsTable.id,
                      cells: rowsTable.cells,
                      content: rowsTable.content,
                      position: rowsTable.position,
                      icon: rowsTable.icon,
                      cover: rowsTable.cover,
                      recurrence: rowsTable.recurrence,
                      repeat: rowsTable.repeat,
                      created_at: rowsTable.created_at,
                      updated_at: rowsTable.updated_at,
                      access: rowsTable.access,
                      created_by: rowsTable.created_by,
                    })
                    .from(rowsTable)
                    .where(eq(rowsTable.page_id, p.id))
                    .orderBy(asc(rowsTable.position)),
                ), 
                  async ({
                    created_by: _by,
                    role: _role,
                    ...r
                  }) => ({
                    ...r,
                    cells: JSON.parse(r.cells),
                    snapshots: await orm
                      .select({ html: rowSnapshotsTable.html, created_at: rowSnapshotsTable.created_at })
                      .from(rowSnapshotsTable)
                      .where(eq(rowSnapshotsTable.row_id, r.id))
                      .orderBy(asc(rowSnapshotsTable.created_at), asc(rowSnapshotsTable.seq)),
                    ...(await recordInkArchive(p.id, r.id)),
                  }),
                ),
                templates: await mapAsync(await orm
                  .select({ id: rowTemplatesTable.id, name: rowTemplatesTable.name, cells: rowTemplatesTable.cells, html: rowTemplatesTable.html, is_default: rowTemplatesTable.is_default })
                  .from(rowTemplatesTable)
                  .where(eq(rowTemplatesTable.page_id, p.id)),
                  // Without the values of properties hidden from this person.
                  async (t) => ({ ...t, cells: await readableTemplateCells(user, p, t.cells) })),
                ...(await exportDatabaseExtras(
                  p.id,
                  new Set(
                    (
                      await visibleRows(
                        user,
                        p,
                        await orm
                          .select({ id: rowsTable.id, access: rowsTable.access, created_by: rowsTable.created_by })
                          .from(rowsTable)
                          .where(eq(rowsTable.page_id, p.id)),
                      )
                    ).map((r) => r.id),
                  ),
                )),
              },
            }
          : {
              html:
                (await documentHtml(p.id))?.html ||
                "",
              ...(p.kind === "whiteboard" && { whiteboard: (await whiteboardData(p)).state }),
              ...(p.kind === "dashboard" && { dashboard: (await shownTiles(user, await dashboardTiles(p.id))).tiles }),
              ...(p.kind === "notebook" && { notebook: await notebookArchive(p.id) }),
              ...(p.kind === "workflow" && { workflow: await workflowArchive(p.id) }),
              ...(await (async () => {
                if (p.kind === "document" || p.kind === "journal") return inkBlocksArchive(p.id);
                return {};
              })()),
            }),
        // Versions of a database hold all its records: only for those who
        // see every record anyway, and added below as far as they fit.
        snapshots: p.kind === "database"
          ? (await laterVersions(p))
          : (await orm
              .select({ html: snapshotsTable.html, html_gzip: snapshotsTable.html_gzip, title: snapshotsTable.title, created_at: snapshotsTable.created_at, appearance: snapshotsTable.appearance })
              .from(snapshotsTable)
              .where(eq(snapshotsTable.page_id, p.id))
              .orderBy(asc(snapshotsTable.created_at), asc(snapshotsTable.seq))).map(archivedVersion),
        inlineThreads: (await exportInlineComments(p.id)).filter((t) => shown(p.id, t.row_id)),
        // Raw: UNION ALL with the guests' comments.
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
      await mapAsync((await orm
        .select({ id: filesTable.id, page_id: filesTable.page_id, name: filesTable.name, mime: filesTable.mime, size: filesTable.size, former_names: filesTable.former_names, in_folder: filesTable.in_folder, created_at: filesTable.created_at })
        .from(filesTable)
        .where(eq(filesTable.page_id, p.id))).filter((f) => !hiddenFiles.has(f.id)), async (f) => {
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
        // Files are streamed into the ZIP; only their checksum is computed here.
        const data: Spooled = { path, size, sha256: fileDigest(path) };
        binaries.set(`files/${f.id}`, data);
        const { former_names, in_folder, created_at, ...file } = f;
        const former = formerNames(former_names);
        // Only for those who see it in the folder too.
        const sender = await one<{ visit: string; name: string; email: string; file: string; at: number }>("SELECT v.id visit,v.name,v.email,c.name file,c.at FROM collect_files c JOIN collect_visits v ON v.id=c.visit_id WHERE c.file_id=?", f.id);
        const collected = sender && ["editor", "owner"].includes((await pageRole(user, p)) ?? "") ? sender : null;
        return { ...file, size: data.size, sha256: data.sha256, ...(!!in_folder && { in_folder: 1 as const, ...(!!created_at && { created_at: created_at.slice(0, 19) }) }), ...(former.length > 0 && { former_names: former }), ...(!!collected && { collected: { ...collected, at: Number(collected.at) } }), ...(await exportFileInk(f.id)) };
      }),
    ),
  };
  if (binaries.size > MAX_ARCHIVE_FILES)
    throw new HttpError(413, "Höchstens 20.000 Dateien pro Inhaltsarchiv.");
  await addDatabaseVersions(user, manifest, databaseVersions);
  const validated = archiveSchema.parse(manifest);
  const encoded = Buffer.from(JSON.stringify(validated));
  if (encoded.length > MANIFEST_LIMIT) throw new HttpError(413, MANIFEST_TOO_LARGE);
  if (encoded.length + bytes > EXPANDED_LIMIT)
    throw new HttpError(413, "Inhaltsarchiv zu groß.");
  binaries.set("flowplan.json", encoded);
  return binaries;
}
// The workspace part of the JSON export (GET /api/export, "flowplan-1"):
// name, icon, look (#196; uploaded faces only in the ZIP archive) and link
// rules (#202) – what every member and guest sees anyway. Imported by the
// workspace.import command (modules/api/api.ts).
export async function jsonExportWorkspace(wid: string) {
  return {
    ...(await workspaceNameIcon(wid)),
    theme: await storedTheme(wid),
    linkRules: await workspaceLinkRules(wid),
    printPresets: await workspacePrintPresets(wid),
    ...(await exportNavigation(wid)),
  };
}
// Streams a workspace archive without holding its files in memory.
export async function exportArchiveStream(user: Identity, wid: string) {
  const entries = await transaction(async () => await snapshotFor(user, wid));
  await audit(user.id, "workspace.archive.export", wid);
  const { outputStream } = zipFile(entries);
  if (!(outputStream instanceof Readable)) throw new TypeError("Expected a readable ZIP stream");
  return outputStream;
}
export async function exportArchive(user: Identity, wid: string) {
  const entries = await transaction(async () => await snapshotFor(user, wid));
  const bytes = await writeZip(entries);
  await audit(user.id, "workspace.archive.export", wid);
  return bytes;
}
function fileHead(path: string) {
  try {
    const fd = openSync(path, "r");
    try {
      const head = Buffer.alloc(4);
      readSync(fd, head, 0, 4, 0);
      return head;
    } finally {
      closeSync(fd);
    }
  } catch {
    // The file may be gone by the time yauzl reports the open error.
    // Keep the original rejection instead of throwing from its callback.
    return Buffer.alloc(0);
  }
}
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
        const fail = (e: Parameters<typeof zipError>[0]) => {
          if (failed) return;
          failed = true;
          zip.close();
          reject(zipError(e, current));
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
              zip.readEntry();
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
// (modules/platform/zip-names.ts), each entry's size, the compression ratio – plus a
// total for everything unpacked: LAZY_ZIP_TOTAL, or twice the ZIP when
// that is more (an instance that allows larger imports,
// FLOWPLAN_IMPORT_MAX_MB, modules/import-export/importers/upload.ts). Lazy entries are read
// through modules/import-export/zip-file.ts.
export const LAZY_ZIP_TOTAL = 2 * 1024 * 1024 * 1024;
export const LAZY_ZIP_TEXT = 512 * 1024 * 1024;
export type ZipFileOptions = {
  maxEntries: number;
  // Entries read at once (text); all others stay lazy.
  eager: (name: string) => boolean;
  // As readZip's: entries that may be as large as a ZIP itself.
  largeEntries?: RegExp;
  // The largest a nested ZIP may be (Notion's part ZIPs of a large export,
  // many GB each): instead of 100 MB or the largest upload. Still within
  // the total and the compression ratio.
  nestedZipBytes?: number;
  // The largest an entry not read at once may be, when the caller only
  // streams such entries (modules/import-export/zip-file.ts extractZipEntry): instead
  // of the in-memory limit.
  lazyEntryBytes?: number;
  textBytes?: number;
  totalBytes?: number;
};
export async function readZipFile(path: string, options: ZipFileOptions): Promise<Map<string, ZipData>> {
  const perFile = await archiveFileLimit();
  const totalLimit = options.totalBytes ?? Math.max(LAZY_ZIP_TOTAL, 2 * statSync(path).size);
  let textLeft = options.textBytes ?? LAZY_ZIP_TEXT;
  const refs = await new Promise<Map<string, ZipEntryRef>>((finish, reject) =>
    // Backslashes as folder separators (modules/platform/zip-names.ts, #1088); what went
    // wrong in words (modules/import-export/zip-errors.ts).
    openZip(path, { lazyEntries: true, validateEntrySizes: true, strictFileNames: false, autoClose: true }, (error, zip) => {
      if (error) return reject(zipError(error, undefined, isZipStart(fileHead(path))));
      let total = 0,
        count = 0,
        failed = false;
      const result = new Map<string, ZipEntryRef>();
      const rawNames = new Map<string, string>();
      const fail = (e: Parameters<typeof zipError>[0]) => {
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
        // Notion's large exports repeat some entries byte for byte, under the
        // same name as written: read once.
        const first = result.get(name);
        if (first && rawNames.get(name) === entry.fileName && first.size === entry.uncompressedSize && first.crc >>> 0 === entry.crc32 >>> 0 && count <= options.maxEntries)
          return zip.readEntry();
        if (count > options.maxEntries || entry.isEncrypted() || result.has(name))
          return fail(new HttpError(400, "ZIP enthält unbekannte, doppelte oder verschlüsselte Einträge."));
        if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) return fail(new HttpError(400, zipEntryMethod(name, entry.compressionMethod)));
        if (entry.compressionMethod === 0 && entry.compressedSize !== entry.uncompressedSize) return fail(new HttpError(400, zipEntryMismatch(name)));
        const size = entry.uncompressedSize;
        const max = /\.zip$/i.test(name)
          ? Math.max(ARCHIVE_LIMIT, perFile, options.nestedZipBytes ?? 0)
          : options.largeEntries?.test(name)
            ? Math.max(ARCHIVE_LIMIT, perFile)
            : options.eager(name)
              ? perFile
              : Math.max(perFile, options.lazyEntryBytes ?? 0);
        total += size;
        if (options.eager(name)) textLeft -= size;
        if (size > max || total > totalLimit || textLeft < 0 || (size > 1024 * 1024 && size > entry.compressedSize * MAX_RATIO))
          return fail(new HttpError(413, "Entpacktes Archiv überschreitet das Größenlimit."));
        rawNames.set(name, entry.fileName);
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
function validateArchive(input: Parameters<typeof archiveSchema.parse>[0], files: Map<string, ArchiveEntry>) {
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
          throw new HttpError(400, "Kommentar verweist auf fremden Datensatz.");
      for (const t of p.inlineThreads)
        if (!t.row_id || !rowIds.has(t.row_id))
          throw new HttpError(
            400,
            "Textkommentar verweist auf fremden Datensatz.",
          );
    } else if (
      p.comments.some((c) => c.row_id) ||
      p.inlineThreads.some((t) => t.row_id)
    )
      throw new HttpError(400, "Ungültiger Datensatzkommentar.");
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
  const channels = z.util.isObject(data.chat) ? data.chat.channels ?? [] : [];
  if (!Array.isArray(channels)) throw new TypeError("Invalid archive chat channels");
  const chatFiles = new Set(
    channels.flatMap((c) => {
      if (!z.util.isObject(c) || !Array.isArray(c.messages)) return [];
      return c.messages.flatMap((m) => {
        if (!z.util.isObject(m) || !Array.isArray(m.files)) return [];
        return m.files.map((f) => `chat-files/${String(z.util.isObject(f) ? f.id : undefined)}`);
      });
    }),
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
  // The importer's limits, as for an upload (modules/databases/upload-request.ts): no
  // file larger than they may upload (administrators restore backups
  // under the instance's own limits), and the files – those kept with
  // templates too – and faces count against their storage.
  if (!user.isAdmin) {
    const maxMb = await maxUploadMbFor(user);
    if (data.files.some((f) => f.size > maxMb * 1024 * 1024)) throw (await import("@/modules/databases/upload-request")).uploadTooLarge(maxMb, user);
  }
  const importedBytes =
    data.files.reduce((sum, f) => sum + f.size, 0) + data.templates.reduce((sum, t) => sum + t.files.reduce((n, f) => n + f.size, 0), 0) + (data.look?.fonts ?? []).reduce((sum, f) => sum + (f.size <= FONT_LIMITS.bytes ? f.size : 0), 0);
  try {
    return await transaction(async () => {
      await requireMember(user, wid, "editor");
      const quota = await quotaCheckpoint(wid);
      await enforceUserStorage(user, importedBytes);
      const pageMap = new Map(data.pages.map((p) => [p.id, id()])),
        rowMap = new Map(
          data.pages.flatMap(
            (p) => p.database?.rows.map((r) => [r.id, id()] as const) || [],
          ),
        ),
        fileMap = new Map(data.files.map((f) => [f.id, id()])),
        spaceMap = new Map(data.spaces.map((s) => [s.id, id()]));
      const pairIds = new Map<string, string>();
      const remapPairs = (input: typeof data.relationPairs) =>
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
        (await orm.select({ user_id: membersTable.user_id }).from(membersTable).where(eq(membersTable.workspace_id, wid))).map((m) => m.user_id),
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
          remapBlockAttributes(attrs, pageMap);
          if (attrs["data-mention"] && !members.has(attrs["data-mention"]))
            delete attrs["data-mention"];
          else if (attrs["data-mention"]) attrs["data-mention"] = person(attrs["data-mention"]);
          return { tagName, attribs: attrs };
        });
      const rewriteFields = (fields: Field[]) =>
        fields.map((f) => (f.relationPage ? copiedPickerFilter({ ...f, relationPage: pageMap.get(f.relationPage) }, rowMap) : f));
      const isText = (value: z.infer<typeof cells>[string]): value is string => z.util.getParsedType(value) === "string";
      const rewriteCells = (values: z.infer<typeof cells>, fields: Field[]) =>
        Object.fromEntries(
          Object.entries(values).map(([key, value]) => {
            const f = fields.find((f) => f.id === key);
            if (f?.type === "relation") {
              const ids = Array.isArray(value)
                ? value
                : isText(value)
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
              return [key, value.filter((v): v is string => isText(v) && members.has(v)).map((v) => person(v))];
            if (f?.type === "person")
              return [
                key,
                isText(value) && members.has(value) ? person(value) : "",
              ];
            if (f?.type === "files")
              return [key, mapFileCell(value, rewriteUrl)];
            if (!data.formattedText && isText(value) && isFormattedText(f, fields))
              return [key, escapeInline(value)];
            return [key, value];
          }),
        );
      const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
      mkdirSync(dir, { recursive: true });
      for (const f of data.files) {
        const path = resolve(dir, fileMap.get(f.id)!);
        const entry = entries.get(`files/${f.id}`)!;
        if (Buffer.isBuffer(entry)) writeFileSync(path, entry, { flag: "wx" });
        else copyFileSync(entry.path, path, fsConstants.COPYFILE_EXCL);
        written.push(path);
        await publishUpload(fileMap.get(f.id)!);
      }
      // Imported spaces go to the end of the workspace in the archive's
      // order (modules/workspaces/space-order.ts; the insert trigger places each last).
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
        await orm.insert(spacesTable).values({
          id: spaceMap.get(s.id)!,
          workspace_id: wid,
          name: `${s.name} (Import)`,
          icon: s.icon,
          visibility: "private",
          owner_id: user.id,
          icon_color: s.icon_color,
          library: s.library ? 1 : 0,
          parent_id: s.parent_id && archived.has(s.parent_id) && levelOf(s) <= SUBSPACE_DEPTH ? spaceMap.get(s.parent_id)! : null,
          description: s.description ?? "",
          overview: s.overview ?? "wiki",
          // How its pages open (#938, modules/shared/page-mode.ts).
          page_mode: spacePageModeOf(s.page_mode),
        });
      for (const p of data.pages)
        await orm.insert(pagesTable).values({
          id: pageMap.get(p.id)!,
          workspace_id: wid,
          space_id: spaceMap.get(p.space_id)!,
          title: p.title,
          icon: rewriteUrl(p.icon),
          cover: rewriteUrl(p.cover),
          cover_position: p.cover_position,
          kind: p.kind,
          position: p.position,
          deleted_at: p.deleted_at,
          created_by: user.id,
          updated_at: p.updated_at,
          locked: p.locked,
          full_width: p.full_width,
          font: p.font,
          journal_date: p.journal_date ?? null,
        });
      for (const p of data.pages) if (p.caption_numbers) await updatePage(pageMap.get(p.id)!, { caption_numbers: 1 });
      // Tags and property definitions (#70): definitions only by workspace
      // owners, tags by members who may create them.
      const manageTaxonomy = await canManageTaxonomy(user, wid);
      await importTaxonomy(user, wid, data.pageTaxonomy, manageTaxonomy, spaceMap);
      for (const p of data.pages) {
        const pid = pageMap.get(p.id)!;
        if (p.review_at || p.review_every_days)
          await updatePage(pid, { review_at: p.review_at ?? null, review_every_days: p.review_every_days ?? null });
        if (p.archived_at) await updatePage(pid, { archived_at: p.archived_at });
        if (p.aliases?.length) await updatePage(pid, { aliases: storedAliases(aliasList(p.aliases)) });
        await applyPortableMeta(user, { id: pid, workspace_id: wid, space_id: spaceMap.get(p.space_id)! }, p.meta, { createDefinitions: manageTaxonomy, definitionsScope: "marked" });
        if (p.form && p.kind === "database")
          await orm.insert(formsTable).values({
            page_id: pid,
            token: id(),
            enabled: 0,
            internal: p.form.internal,
            anonymous: p.form.anonymous,
            config: JSON.stringify(p.form.config || formConfigSchema.parse({})),
          });
        if (p.parent_id)
          await updatePage(pid, {
            parent_id: pageMap.get(p.parent_id)!,
            // The record it sits under, if the archive brought it.
            parent_row_id:
              (p.parent_row_id &&
                data.pages.find((x) => x.id === p.parent_id)?.database?.rows.some((r) => r.id === p.parent_row_id) &&
                rowMap.get(p.parent_row_id)) ||
              null,
          });
        if (p.database) {
          const d = p.database;
          await orm.insert(databasesTable).values({
            page_id: pid,
            // Options of archives from before #868 get their colours (modules/database-model/option-colors.ts).
            fields: JSON.stringify(withOptionColors(rewriteFields(d.fields))),
            views: JSON.stringify(remapViewReferences(d.views, d.fields, rowMap, d.rows)),
            record_layout: JSON.stringify(d.recordLayout || {}),
          });
          // A record's editable document (row_documents) is made from its
          // content when it is first opened (modules/document-model/row-document.ts), as for
          // records created in the app. Only records with text comments need
          // it now, for their anchors: converting HTML to a Yjs state takes
          // milliseconds and memory per record, too much for a database with
          // many thousand records in one transaction.
          const threadRows = new Set(p.inlineThreads.map((t) => t.row_id));
          for (const r of d.rows) {
            const rid = rowMap.get(r.id)!,
              content = rewriteHtml(r.content);
            await orm.insert(rowsTable).values({
              id: rid,
              page_id: pid,
              cells: JSON.stringify(rewriteCells(r.cells, d.fields)),
              position: r.position,
              created_at: r.created_at,
              updated_at: r.updated_at,
              created_by: user.id,
              updated_by: user.id,
              content,
              icon: rewriteUrl(r.icon),
              cover: rewriteUrl(r.cover),
              recurrence: r.recurrence,
              repeat: r.repeat,
              access: r.access,
            });
            if (threadRows.has(r.id)) await orm.insert(rowDocumentsTable).values({ row_id: rid, ...storedDocument(content), generation: id() });
            for (const [block, entry] of Object.entries(r.inkBlocks || {})) {
              const items = Object.values(parseInk(entry.ink).pages)[0] || [];
              if (items.length) await writeSurface(pid, block, { ...emptyInk(), pages: { [block]: items } }, entry.recognized || "", user.id, Date.now(), rid);
            }
            for (const snap of r.snapshots) {
              const html = rewriteHtml(snap.html);
              // Restored history is kept like manually saved versions.
              await orm
                .insert(rowSnapshotsTable)
                .values({ id: id(), row_id: rid, state: htmlState(html), html, created_by: user.id, created_at: snap.created_at, kind: "manual" });
            }
          }
          const templateIds = new Map<string, string>();
          for (const t of d.templates) {
            const tid = id();
            if (t.id) templateIds.set(t.id, tid);
            await orm.insert(rowTemplatesTable).values({
              id: tid,
              page_id: pid,
              name: t.name,
              cells: JSON.stringify(rewriteCells(t.cells, d.fields)),
              html: rewriteHtml(t.html),
              is_default: t.is_default,
              created_by: user.id,
            });
          }
          await importDatabaseSettings(pid, d.settings, { user: user.id, fields: d.fields, members, templates: templateIds, person, pages: pageMap });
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
          const stored = storedDocument(rewriteHtml(p.html!));
          await orm.insert(documentsTable).values({ page_id: pid, ...stored, generation: id() });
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
                    ? { pageId: pageMap.get(pageId)!, ...(!!rowId && { rowId: rowMap.get(rowId)! }) }
                    : null,
              )
            : null;
          await orm.insert(commentsTable).values({
            id: id(),
            page_id: pid,
            row_id: c.row_id ? rowMap.get(c.row_id)! : null,
            author_id: user.id,
            body: `Import · ${c.author}:\n${c.body}`,
            resolved: c.resolved,
            created_at: c.created_at,
            rich_body: content ? JSON.stringify(richCommentSchema.parse(content)) : null,
          });
        }
        // Database snapshots use JSON payloads; remap their rows separately from current records.
        // Board versions hold only a text summary in archives.
        for (const snap of p.kind === "whiteboard" || p.kind === "dashboard" || p.kind === "notebook" || p.kind === "workflow" || p.kind === "folder" ? [] : p.snapshots) {
          let html = snap.html,
            state: Uint8Array | null = null;
          if (p.kind === "document" || p.kind === "journal") {
            html = rewriteHtml(html);
            state = htmlState(html);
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
                        "Textkommentar verweist auf fremden Datensatz.",
                      );
                    return { ...t, row_id: snapshotRowMap.get(t.row_id)! };
                  });
              payload.rows = payload.rows.map(
                (r: {
                  id: string;
                  cells: z.infer<typeof cells>;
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
                  (c: { row_id?: unknown; body?: unknown; resolved?: unknown; created_at?: unknown }) => ({
                    id: id(),
                    page_id: pid,
                    row_id:
                      isText(c.row_id)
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
          // modules/document-model/version-payload.ts).
          const packed = p.kind === "document" || p.kind === "journal" ? null : await packVersion(html);
          await orm.insert(snapshotsTable).values({
            id: snapshotId,
            page_id: pid,
            state,
            html: packed ? null : html,
            html_gzip: packed?.html_gzip ?? null,
            html_bytes: packed?.html_bytes ?? null,
            title: snap.title,
            created_by: user.id,
            created_at: snap.created_at,
            appearance: snap.appearance ? JSON.stringify({ ...snap.appearance, cover: rewriteUrl(snap.appearance.cover) }) : null,
            kind: "manual",
          });
          // Old archives did not record historical covers; do not infer one from today's page.
          if (!snap.appearance) await orm.update(snapshotsTable).set({ appearance: null }).where(eq(snapshotsTable.id, snapshotId));
        }
      }
      for (const f of data.files)
        await orm.insert(filesTable).values({
          id: fileMap.get(f.id)!,
          page_id: pageMap.get(f.page_id)!,
          name: f.name,
          mime: f.mime,
          size: f.size,
          created_by: user.id,
          former_names: f.former_names?.length ? JSON.stringify(f.former_names) : null,
          in_folder: f.in_folder && data.pages.find((p) => p.id === f.page_id)?.kind === "folder" ? 1 : 0,
          created_at: f.created_at ?? nowText(),
        });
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
      // Notebook recordings once their files are there (modules/notebooks/notebook-audio.ts).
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
          await orm.insert(favoritesTable).values({ user_id: user.id, page_id: pageMap.get(favorite)! });
      for (const favorite of data.todayFavorites)
        if (pageMap.has(favorite) && data.pages.find((p) => p.id === favorite)?.kind === "journal")
          await orm.insert(todayFavoritesTable).values({ user_id: user.id, page_id: pageMap.get(favorite)!, created_at: Date.now() }).onConflictDoNothing();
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
                fields: rewriteFields(fields).map((f, i) =>
                  fields[i].relationPage === sourcePage && sourcePage
                    ? copiedPickerFilter({ ...fields[i], relationPage: templatePage }, rowMap)
                    : f,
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
        await orm.insert(templatesTable).values({
          id: templateId,
          workspace_id: wid,
          name: template.name,
          kind: template.kind,
          payload: JSON.stringify(payload),
          created_by: user.id,
          visibility: "private",
          deleted_at: template.deleted_at || null,
        });
        for (const f of template.files)
          await orm.insert(templateFilesTable).values({
            id: id(),
            template_id: templateId,
            original_id: fileMap.get(f.original_id) || f.original_id,
            name: f.name,
            mime: f.mime,
            data: entryBytes(entries.get(`template-files/${f.id}`)!),
          });
      }
      for (const pair of remapPairs(data.relationPairs))
        await insertRelationPair(pair);
      await importHomeLayout(user.id, wid, data.home, { pages: pageMap, rows: rowMap, spaces: spaceMap, rewriteUrl });
      // The workspace's look, when an owner imports into a workspace that
      // has none yet (modules/appearance/workspace-fonts.ts importLook), and its link
      // rules, added to the workspace's own (modules/editor-kit/auto-link-rules.ts).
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
