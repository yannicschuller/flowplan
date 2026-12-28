import { expandQueryBlocks } from "@/modules/documents/query-block-export";
import { exportedFiles, sizeText } from "@/modules/folders/folder-export";
import { expandFlowletSnapshots } from "@/modules/flowlets/flowlet-snapshots";
import { expandPageBlocks } from "@/modules/document-model/page-blocks-server";
import { pageFileIds, serverImageLoader } from "@/modules/notebooks/notebook-library";
import { withLookups, type Awaitable } from "@/modules/shared/resolve-ahead";
import { workflowExportGraph } from "@/modules/workflows/archive";
import { isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { readableDatabase } from "@/modules/database-model/visible-fields";
import { visibleRows } from "@/modules/record-access/row-access";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { fileUrls } from "@/modules/database-model/file-cells";
import { computedTypes } from "@/modules/database-model/field-computed";
import { registerMarkdownExportPort } from "@/modules/platform/markdown-export-port";
import { readFileSync, statSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { sanitizeDrawioSvg } from "@/modules/document-model/drawio-svg";
import { drawioSvgFile } from "@/modules/document-model/drawio";
import { posix } from "node:path";
import { z } from "zod";
import { and, asc, desc, eq, isNotNull, isNull, ne } from "drizzle-orm";
import { all, one, transaction, audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { filesTable } from "@/modules/platform/db-schema/files";
import { inlineMessagesTable } from "@/modules/platform/db-schema/inline-messages";
import { inlineThreadsTable } from "@/modules/platform/db-schema/inline-threads";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pluginsTable } from "@/modules/platform/db-schema/plugins";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowSnapshotsTable } from "@/modules/platform/db-schema/row-snapshots";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { usersTable } from "@/modules/platform/db-schema/users";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, requirePage, pageRole, spaceRole } from "@/modules/workspaces/permissions";
import { journalDayTitlePattern } from "@/modules/journal/journal-extras";
import { inPinJournal, lockedPageIds, pinJournalPageIds, requireUnlocked } from "@/modules/page-locks/page-locks";
import { requirePlaintext, requirePlaintextSpace } from "@/modules/auth/e2ee-server";
import { encryptedPageIds } from "@/modules/workspaces/e2ee-encrypted";
import { database, rows } from "@/modules/databases/database-row";
import { relatedData } from "@/modules/database-model/related-data";
import { computedCells } from "@/modules/database-model/database";
import { cellText } from "@/modules/shared/cell-text";
import { rollupNames } from "@/modules/database-model/cell-label";
import { formulaHref } from "@/modules/database-model/cell-links";
import { sqlTimestampToIso } from "@/modules/shared/date-values";
// Created and edited time (SQLite text, UTC) export as ISO 8601 instants.
const timestampTypes = new Set<string>(["created_at", "updated_at"]);
import { readZip, writeZip } from "./archive";
import {
  htmlToMarkdown,
  markdownText,
  markdownLink,
  markdownUrl,
  prepareMarkdown,
  type MarkdownContext,
} from "./markdown";
import { exportName } from "@/modules/shared/export-name";
// The lookups of the Markdown conversion as this export answers them:
// from the database, so they may return a promise (withLookups in render()).
type AsyncMarkdownContext = Awaitable<MarkdownContext>;
// The record window (options.recordWindow) of an exported database, once applied.
type RecordWindowHolder = { records: { total: number; offset: number; count: number } | null };
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { dayTitle as localDayTitle, dayTitleFormatOf } from "@/modules/journal/journal-title";
import { dashboardSummary } from "@/modules/document-model/dashboard-tiles";
import { readableRecords, inkPicture } from "@/modules/notebooks/ink-export";
import { notebookPaper, notebookSheets, notebookText } from "@/modules/notebooks/notebook";
import { notebookRecordings } from "@/modules/notebooks/notebook-audio";
import { formatClock } from "@/modules/notebooks/ink/audio-sync";
import { pageInkDocs } from "@/modules/notebooks/page-ink-store";
import { emptyInk } from "@/modules/shared/ink/model";
import { notebookPdf, notebookPdfSheets } from "@/modules/notebooks/ink/notebook-pdf";
import { commentText, type CommentNode } from "@/modules/document-model/comment-content";
import { exportedSubspaces, type ExportedSubspace } from "@/modules/workspaces/subspaces";
import { parseSubspaceHash } from "@/modules/workspaces/subspace-tree";
import { toFrontmatter, type Frontmatter, type FrontmatterValue } from "./frontmatter";
import { aliasList, pageAliases } from "@/modules/shared/aliases";
import { metaFrontmatter } from "@/modules/documents/page-properties-server";
import { whiteboardSnapshotItems } from "@/modules/whiteboards/whiteboard";
import { whiteboardSvg, prepareBoardSvg, type WhiteboardSvgContext } from "@/modules/whiteboards/whiteboard-svg";
import { racksMarkdown } from "@/modules/whiteboards/whiteboard-rack";
import type { Identity, Page, Row, Field, Space } from "@/modules/shared/types";
import { linkedBlockIds } from "@/modules/documents/block-links";
import { MAX_ARCHIVE_ROWS } from "./archive-limits";
import { filterAsync, flatMapAsync, mapAsync } from "@/modules/shared/each-async";
import { uploadSource } from "@/modules/platform/storage";
import { offThread, type PoolJobOptions } from "@/modules/platform/worker-pool";
import { splitViewSource, viewFromParams, viewQuery, viewSource } from "@/modules/shared/image-view";
import { drawImageView, viewableMime } from "@/modules/files/image-view-render";
import { withLiveFileNames } from "@/modules/document-model/file-live-names-server";
export type MarkdownExportOptions = {
  // One page (with its sub-pages) or a whole space: every top-level page
  // in a folder of its own, named like the scheduled export
  // (<title>-<id8>/), so both unpack into the same layout.
  pageId?: string;
  spaceId?: string;
  // The space's sub-spaces the person may read come along (#1708), each as a
  // folder of its own (<name>-<id8>/) below its parent's, with an index.md.
  // false: only the space's own pages (a Git export set up before 0.17.0,
  // modules/import-export/space-git-export.ts).
  subspaces?: boolean;
  format: "markdown" | "zip";
  includeSubpages: boolean;
  // One record of the database instead of the whole database.
  rowId?: string;
  // ZIP only: comments (<file>.comments.md) and earlier versions
  // (<file>.versions/<date>.md) of every page and record.
  history?: boolean;
  // For a prompt (modules/ai/content.ts): no values from other databases –
  // relations, rollups and formulas may show data the AI may not read.
  forAi?: boolean;
  // The emergency access of a trusted contact (#281, modules/auth/emergency-access.ts):
  // exported as the holder, but only from these spaces (pages, links,
  // embeds, attachments), every journal with a PIN left out whether or not
  // the holder entered it lately, no values from other databases (as for
  // the AI) and no entry of the holder's in the activity log (the contact's
  // own is written by the caller).
  emergency?: { spaceIds: string[] };
  // Query blocks (#808) as their current results for this person, a plain
  // list or table (the download; backups and Git syncs keep the block).
  queryResults?: boolean;
  // The table of contents, sub-page and "recently updated" blocks (#807)
  // as static lists for this person (the download; backups and Git syncs
  // keep a note, their lists would change with every edit elsewhere).
  pageBlocks?: boolean;
  // Flowplan's own blocks (mentions, badges, link cards, columns, embeds …)
  // in the lossless directive syntax of modules/import-export/markdown-directives.ts (#920):
  // what MCP's read_page gives, so a round trip keeps them. The download
  // keeps the human-friendly forms.
  directives?: boolean;
  // Only these records of the database (MCP read_page, by position after
  // the person's visibility): the table and the records' texts of a large
  // database are read in parts; the answer says how many there are.
  recordWindow?: { offset: number; limit: number };
};
const unavailable = () => ct("Nicht verfügbar", "Not available"),
  recordWord = () => ct("Eintrag", "Record||database noun");
// Values the database computes (modules/database-model/field-computed.ts); exported, but not read back on import.
export { computedTypes };
// What bounds a Markdown export is its size, not a count a large database
// reaches: the scheduled backup export (modules/admin/scheduled-markdown-export.ts)
// takes whole databases, and it used to fail above 5,000 records. The text
// cap stays below the content cap, and both below what the ZIP (100 MB,
// modules/import-export/archive.ts) holds once Markdown is compressed.
const MAX_BYTES = 250 * 1024 * 1024,
  MAX_TEXT = 200 * 1024 * 1024,
  // The files of folders (#1658) hardly compress: they stay well below the
  // ZIP's 100 MB and leave room for the pages' own attachments, so a large
  // folder does not fail the export.
  FOLDER_BYTES = 60 * 1024 * 1024;
// Pages of one export: of a page with its sub-pages or of a space, and of a
// space together with its sub-spaces.
const MAX_PAGES = 500,
  MAX_TREE_PAGES = 2000;
export const MAX_MARKDOWN_EXPORT_RECORDS = MAX_ARCHIVE_ROWS,
  // Every record brings its file and, with the history, its comments and
  // versions; the Git export reads the same ZIP back (modules/import-export/git-export.ts).
  MAX_MARKDOWN_EXPORT_ENTRIES = 1_000_000;
// Unpacks a ZIP exportMarkdown made (the Git syncs, modules/import-export/git-export.ts and
// modules/import-export/space-git-export.ts) within the export's own limits, not those of a
// foreign import: an attachment above 10 MB used to fail the sync.
export const readMarkdownExport = (bytes: Buffer) =>
  readZip(bytes, { foreign: true, maxEntries: MAX_MARKDOWN_EXPORT_ENTRIES, own: { entryBytes: MAX_BYTES } });
// The folder of a top-level page in a space export and in the scheduled
// export (modules/admin/scheduled-markdown-export.ts).
export const exportFolder = (page: { id: string; title: string }) => `${exportName(page.title).slice(0, 60)}-${page.id.slice(0, 8)}`;
// Journal days sort by their path (#49): <journal folder>/2026/10/2026-10-27.md,
// the journal's folder being the one of its index.md or, for a journal
// below another page, pages/<title>-<id>/ next to its file. Only days of
// a journal that is exported too; anything else keeps its usual place.
export const DAY_PATH = /(?:^|\/)(\d{4})\/(\d{2})\/(\d{4})-(\d{2})-(\d{2})\.md$/;
const isExportedDay = (path: string) => {
  const match = DAY_PATH.exec(path);
  return !!match && match[1] === match[3] && match[2] === match[4];
};
export function journalFolderOf(journalPath: string) {
  return journalPath.endsWith("index.md") ? journalPath.slice(0, -"index.md".length) : `${journalPath.replace(/\.md$/, "")}/`;
}
function journalDayPath(page: Page, parentPath: string | undefined, selected: Page[]) {
  const date = page.journal_date;
  if (!date || !parentPath || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const journal = selected.find((p) => p.id === page.parent_id);
  if (journal?.kind !== "journal") return null;
  // Two days of one date (should not happen): the second keeps its own path.
  const path = `${journalFolderOf(parentPath)}${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`;
  return selected.some((other) => other !== page && other.parent_id === page.parent_id && other.journal_date === date && selected.indexOf(other) < selected.indexOf(page)) ? null : path;
}

// A record's content document (row_documents).
async function recordDocument(rowId: string) {
  return (await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, rowId)).limit(1))[0];
}

async function collect(user: Identity, options: MarkdownExportOptions) {
  const zip = options.format === "zip";
  let space: Space | null = null,
    root: Page | null = null;
  if (options.spaceId) {
    if (options.pageId || options.rowId) throw new HttpError(400, "Entweder eine Seite oder einen Bereich exportieren.");
    if (!zip) throw new HttpError(400, "Ein Bereich lässt sich nur als ZIP exportieren.");
    // Raw: the whole row as a Space (spaceRole(), and it names the export).
    space = await one<Space>("SELECT * FROM spaces WHERE id=? AND deleted_at IS NULL", options.spaceId) || null;
    if (!space) throw new HttpError(404, "Bereich nicht gefunden.");
    if (!(await spaceRole(user, space))) throw new HttpError(403, "Keine Berechtigung für diesen Bereich.");
    // Encrypted spaces leave only as the encrypted archive or decrypted in the browser.
    await requirePlaintextSpace(space);
  } else {
    if (!options.pageId) throw new HttpError(400, "Seite fehlt.");
    root = await requirePage(user, options.pageId);
    if (options.emergency) {
      if (await inPinJournal(root)) throw new HttpError(423, "Dieses Journal ist gesperrt.");
    } else await requireUnlocked(user, root);
    await requirePlaintext(root);
  }
  const workspaceId = space ? space.workspace_id : root!.workspace_id;
  // Internal notes of a ticket import (#1285) are not for guests.
  const guestExport = !options.emergency && (await isGuest(user, workspaceId));
  const scope = options.emergency ? new Set(options.emergency.spaceIds) : null;
  if (scope && !scope.has(space ? space.id : root!.space_id)) throw new HttpError(403, "Keine Berechtigung für diese Seite.");
  const locked = scope
    ? new Set([...(await pinJournalPageIds(workspaceId)), ...(await encryptedPageIds(workspaceId))])
    : await lockedPageIds(user, workspaceId);
  // A page of another workspace (an embedded board, a linked database) is
  // checked against the locks of its own workspace: its protected pages,
  // PIN journals and encrypted spaces stay out of this export too.
  const lockSets = new Map<string, Promise<Set<string>>>([[workspaceId, Promise.resolve(locked)]]);
  const isLocked = async (page: Pick<Page, "id" | "workspace_id">) => {
    if (!lockSets.has(page.workspace_id)) lockSets.set(page.workspace_id, lockedPageIds(user, page.workspace_id));
    return (await lockSets.get(page.workspace_id)!).has(page.id);
  };
  if (!zip && options.includeSubpages)
    throw new HttpError(400, "Unterseiten sind nur im ZIP-Export verfügbar.");
  if (options.rowId && (root?.kind !== "database" || options.includeSubpages))
    throw new HttpError(400, "Nur ein Eintrag einer Datenbank.");
  // Raw: whole rows as Pages for pageRole() and the export.
  const visible = await filterAsync(await all<Page>(
    "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL ORDER BY position,id",
    workspaceId,
  ), async (page) => !locked.has(page.id) && (!scope || scope.has(page.space_id)) && await pageRole(user, page));
  // The sub-spaces that come along, each checked on its own. The emergency
  // access stays with its approved spaces, which never are sub-spaces.
  const subspaces = space && options.subspaces !== false && !options.emergency ? await exportedSubspaces(user, space) : [];
  const included = subspaces.filter((s) => !s.encrypted);
  // Top-level pages: the one page, or all the person may read in the space
  // (and in its sub-spaces).
  const rootsOf = (spaceId: string) => visible.filter((page) => page.space_id === spaceId && !page.parent_id);
  const roots = space ? [space, ...included.map((s) => s.space)].flatMap((s) => rootsOf(s.id)) : [root!];
  const selected: Page[] = [...roots],
    seen = new Set(roots.map((page) => page.id)),
    rootOf = new Map(roots.map((page) => [page.id, page]));
  if (options.includeSubpages || space)
    for (let index = 0; index < selected.length; index++) {
      for (const page of visible.filter(
        (page) => page.parent_id === selected[index].id,
      ))
        if (!seen.has(page.id)) {
          seen.add(page.id);
          selected.push(page);
          rootOf.set(page.id, rootOf.get(selected[index].id)!);
        }
      if (selected.length > MAX_TREE_PAGES && included.length)
        throw new HttpError(413, `Der Bereich hat mit seinen Unterbereichen mehr als ${MAX_TREE_PAGES} Seiten. Bitte exportiere die Unterbereiche einzeln.`);
      if (selected.length > MAX_PAGES && !included.length) throw tooManyPages();
    }
  if (included.length) {
    const counts = new Map<string, number>();
    for (const page of selected) counts.set(page.space_id, (counts.get(page.space_id) || 0) + 1);
    if ([...counts.values()].some((count) => count > MAX_PAGES)) throw tooManyPages();
  }
  // Every sub-space has a folder below its parent's, next to the folders of
  // the parent's pages. "": the exported space itself.
  const spaceDirs = new Map<string, string>(space ? [[space.id, ""]] : []);
  const taken = new Set(space ? rootsOf(space.id).map((page) => `${exportFolder(page)}/`.toLowerCase()) : []);
  for (const { space: s, parentId } of included) {
    const above = spaceDirs.get(parentId)!;
    let dir = `${above}${exportFolder({ id: s.id, title: s.name })}/`;
    for (let n = 2; taken.has(dir.toLowerCase()); n++) dir = `${above}${exportName(s.name).slice(0, 56)}-${n}-${s.id.slice(0, 8)}/`;
    taken.add(dir.toLowerCase());
    for (const page of rootsOf(s.id)) taken.add(`${dir}${exportFolder(page)}/`.toLowerCase());
    spaceDirs.set(s.id, dir);
  }
  // In a space export everything of a top-level page goes below its folder.
  const folders = new Map(roots.map((page) => [page.id, space ? `${spaceDirs.get(page.space_id)!}${exportFolder(page)}/` : ""]));
  const folderNames = new Set(folders.values());
  const prefix = (pageId: string) => folders.get(rootOf.get(pageId)!.id)!;
  // The folder of the top-level page a file of the export belongs to.
  const prefixOfPath = (path: string) => {
    for (let at = space ? path.lastIndexOf("/") : -1; at > 0; at = path.lastIndexOf("/", at - 1)) if (folderNames.has(path.slice(0, at + 1))) return path.slice(0, at + 1);
    return "";
  };
  const paths = new Map<string, string>();
  for (const page of selected) {
    const parentPath = page.parent_id ? paths.get(page.parent_id) : undefined;
    const day = journalDayPath(page, parentPath, selected);
    paths.set(
      page.id,
      day ??
        prefix(page.id) +
          (rootOf.get(page.id)!.id === page.id
            ? "index.md"
            : `pages/${exportName(page.title)}-${page.id}.md`),
    );
  }
  const entries = new Map<string, Buffer>();
  const pending: { path: string; build: () => Promise<Uint8Array> }[] = [];
  // Cropped or turned pictures (#804) already planned.
  const drawnPaths = new Set<string>();
  let total = 0,
    textBytes = 0;
  const add = (path: string, data: Buffer, text = false) => {
    if (entries.has(path)) return;
    total += data.length;
    if (text) textBytes += data.length;
    if (total > MAX_BYTES || textBytes > MAX_TEXT || entries.size >= MAX_MARKDOWN_EXPORT_ENTRIES)
      throw new HttpError(
        413,
        "Markdown-Export zu groß (maximal 250 MB, davon 200 MB Text).",
      );
    entries.set(path, data);
  };
  const pageCache = new Map<string, Page | null>();
  const readable = async (id: string) => {
    if (!pageCache.has(id)) {
      let page: Page | null = null;
      try {
        page = await requirePage(user, id);
      } catch {}
      if (page && scope && (!scope.has(page.space_id) || locked.has(page.id))) page = null;
      pageCache.set(id, page);
    }
    return pageCache.get(id)!;
  };
  const members = new Map(
    (
      await orm
        .select({ id: usersTable.id, name: usersTable.name })
        .from(usersTable)
        .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
        .where(eq(membersTable.workspace_id, workspaceId))
    ).map((member) => [member.id, member.name]),
  );
  // For the AI and the emergency access no values from other databases:
  // only the database's own records (subtask progress), never another
  // database's – it may lie outside the scope (see `options`).
  const relatedFor = async (page: Page) => {
    const data = await relatedData(user, page);
    if (!options.forAi && !options.emergency) return data;
    const own = <T,>(map: Record<string, T>): Record<string, T> => (page.id in map ? { [page.id]: map[page.id] } : {});
    return { related: own(data.related), relatedSchemas: own(data.relatedSchemas) };
  };
  // The record window (options.recordWindow) of the exported database.
  const recordWindow: RecordWindowHolder = { records: null };
  const windowed = (page: Page, list: Row[]) => {
    if (!options.recordWindow || page.id !== root?.id) return list;
    const { offset, limit } = options.recordWindow;
    const part = list.slice(offset, offset + limit);
    recordWindow.records = { total: list.length, offset, count: part.length };
    return part;
  };
  const dbs = new Map(
    await mapAsync(selected
      .filter((page) => page.kind === "database"), async (page) => [
        page.id,
        {
          // Properties hidden from this person are left out (modules/record-access/field-access.ts).
          schema: await readableDatabase(user, page, await database(page.id)),
          rows: windowed(page, (await visibleRows(user, page, await rows(page.id))).filter((row) => !options.rowId || row.id === options.rowId)),
          ...(await relatedFor(page)),
        },
      ]),
  );
  if (options.rowId && !dbs.get(root!.id)?.rows.length) throw new HttpError(404, "Datensatz fehlt.");
  let rowCount = 0;
  const rowPaths = new Map<string, string>();
  for (const [pageId, data] of dbs)
    for (const row of data.rows) {
      if (++rowCount > MAX_MARKDOWN_EXPORT_RECORDS)
        throw new HttpError(
          413,
          `Bitte höchstens ${MAX_MARKDOWN_EXPORT_RECORDS.toLocaleString("de-DE")} Datensätze je Markdown-Export auswählen.`,
        );
      rowPaths.set(
        row.id,
        options.rowId ? "index.md" : `${prefix(pageId)}records/${pageId}/${exportName(cellText(row.cells[data.schema.fields[0].id]) || recordWord())}-${row.id}.md`,
      );
    }
  const relative = (from: string, to: string) =>
    posix.relative(posix.dirname(from), to) || posix.basename(to);
  const pageUrl = (id: string, from: string) =>
    zip && paths.has(id)
      ? relative(from, paths.get(id)!)
      : `${appUrl().replace(/\/$/, "")}/#page=${id}`;
  // A file comes along only if the person could download it: its page is
  // readable and unlocked, and it does not belong to a private record.
  const hiddenFiles = new Map<string, Set<string>>();
  const fileInfo = async (id: string) => {
    if (!/^[a-f0-9-]{36}$/i.test(id)) return null;
    const [file] = await orm
      .select({ id: filesTable.id, page_id: filesTable.page_id, name: filesTable.name })
      .from(filesTable)
      .where(eq(filesTable.id, id))
      .limit(1);
    if (!file?.page_id) return null;
    const owner = await readable(file.page_id);
    if (!owner || (await isLocked(owner))) return null;
    try {
      await requireUnlocked(user, owner);
    } catch {
      return null;
    }
    if (!hiddenFiles.has(owner.id)) hiddenFiles.set(owner.id, await hiddenFileIds(user, owner));
    return hiddenFiles.get(owner.id)!.has(file.id) ? null : file;
  };
  // Pictures of Flowlets' still pictures, by an address only this export knows.
  const snapshotPictures = new Map<string, { name: string; bytes: Buffer }>();
  const snapshotPicture = (bytes: Buffer, mime: string) => {
    if (!zip) return null;
    const id = randomUUID();
    snapshotPictures.set(id, { name: `flowlet-${id.slice(0, 8)}.${mime === "image/jpeg" ? "jpg" : mime.slice("image/".length)}`, bytes });
    return `/api/files/${id}`;
  };
  // Drawing blocks of a page: their picture as SVG next to the attachments
  // (ZIP), and their text.
  const inkImage = async (page: Page, from: string, attrs: Parameters<NonNullable<MarkdownContext["ink"]>>[0]) => {
    if (await isLocked(page)) return null;
    const picture = await inkPicture(page, attrs, page.kind === "database" ? readableRecords(user, page) : {});
    if (!picture) return null;
    let image: string | null = null;
    if (zip && picture.svg) {
      const path = `${prefixOfPath(from)}assets/${exportName(page.title)}-${page.id}-${String(attrs.id)}.svg`;
      add(path, Buffer.from(picture.svg), true);
      image = relative(from, path);
    }
    return { image, text: picture.text };
  };
  // draw.io diagrams (ZIP): a .drawio.svg next to the attachments – the
  // picture with the diagram inside, which draw.io opens again.
  const drawioImage = (from: string, owner: string, title: string, attrs: Parameters<NonNullable<MarkdownContext["drawio"]>>[0]) => {
    const svg = sanitizeDrawioSvg(String(attrs.svg || ""));
    if (!zip || !svg) return null;
    const file = drawioSvgFile(svg, String(attrs.xml || ""));
    if (!file) return null;
    const hash = createHash("sha256").update(file).digest("hex").slice(0, 12);
    const path = `${prefixOfPath(from)}assets/${exportName(title)}-${owner}-${hash}.drawio.svg`;
    add(path, Buffer.from(file), true);
    return relative(from, path);
  };
  // Blocks other texts link to keep their id as a marker ("^id", #88).
  let linkedBlocks: Awaited<ReturnType<typeof linkedBlockIds>> | null = null;
  const linked = async (owner: string, blockId: string) => !!(linkedBlocks ??= (await linkedBlockIds(workspaceId))).get(owner)?.has(blockId);
  function context(from: string, page?: Page, record?: string): AsyncMarkdownContext {
    const owner = record || page?.id;
    return {
      ...(!!page && { ink: async (attrs) => await inkImage(page, from, attrs) }),
      ...(!!owner && { drawio: (attrs) => drawioImage(from, owner, page?.title || recordWord(), attrs) }),
      ...(!!owner && { blockIds: async (blockId: string) => await linked(owner, blockId) }),
      async url(raw) {
        let url: URL;
        try {
          url = new URL(raw, appUrl());
        } catch {
          return null;
        }
        if (
          !["http:", "https:", "mailto:"].includes(url.protocol) ||
          url.username ||
          url.password
        )
          return null;
        if (url.origin === new URL(appUrl()).origin) {
          const fileMatch = /^\/api\/files\/([^/]+)$/.exec(url.pathname);
          if (fileMatch) {
            const still = snapshotPictures.get(fileMatch[1]);
            if (still) {
              const path = `${prefixOfPath(from)}assets/${still.name}`;
              add(path, still.bytes);
              return relative(from, path);
            }
            const file = await fileInfo(fileMatch[1]);
            if (!file) return null;
            // A cropped or turned picture (#804): as shown, drawn for the
            // export (the original file stays as it is).
            const view = viewFromParams(url.searchParams);
            const query = viewQuery(view);
            if (!zip)
              return `${appUrl().replace(/\/$/, "")}/api/files/${file.id}${query ? `?${query}` : ""}`;
            if (file.name === null) throw new TypeError("Eine referenzierte Datei hat keinen Namen.");
            const mime = query
              ? (await orm.select({ mime: filesTable.mime }).from(filesTable).where(eq(filesTable.id, file.id)).limit(1))[0]?.mime || ""
              : "";
            if (query && viewableMime(mime)) {
              // Drawn after the transaction (sharp works in the background),
              // with the notebooks.
              const tag = createHash("sha256").update(query).digest("hex").slice(0, 8);
              const path = `${prefixOfPath(from)}assets/${file.id}-${tag}-${exportName(file.name.replace(/\.[a-z0-9]{2,5}$/i, ""))}.${mime === "image/jpeg" ? "jpg" : "png"}`;
              if (!drawnPaths.has(path)) {
                drawnPaths.add(path);
                const source = await uploadSource(file.id);
                pending.push({
                  path,
                  build: async () => {
                    const original = readFileSync(source);
                    return (await drawImageView(original, mime, view))?.bytes ?? original;
                  },
                });
              }
              return relative(from, path);
            }
            const path = `${prefixOfPath(from)}assets/${file.id}-${exportName(file.name)}`;
            if (!entries.has(path)) {
              const source = (await uploadSource(file.id));
              let size: number;
              try {
                const stat = statSync(source);
                if (!stat.isFile()) throw Error();
                size = stat.size;
              } catch {
                throw new HttpError(
                  409,
                  "Eine referenzierte Datei fehlt. Bitte den Anhang prüfen und den Export erneut starten.",
                );
              }
              if (total + size > MAX_BYTES)
                throw new HttpError(413, "Anhänge überschreiten 250 MB.");
              add(path, readFileSync(source));
            }
            return relative(from, path);
          }
          if (url.hash.startsWith("#page=")) {
            const params = new URLSearchParams(url.hash.slice(1));
            const id = params.get("page") || "",
              row = params.get("row"),
              block = params.get("block");
            if (!(await readable(id))) return null;
            // A block link (#88): the file with the block's marker as
            // anchor ("other.md#^id", as Obsidian links blocks), or the
            // address in Flowplan.
            if (block && /^[\w-]{1,64}$/.test(block)) {
              if (!zip) return `${appUrl().replace(/\/$/, "")}/${url.hash}`;
              if (row && rowPaths.has(row)) return `${relative(from, rowPaths.get(row)!)}#^${block}`;
              if (!row && paths.has(id)) return `${pageUrl(id, from)}#^${block}`;
              return `${appUrl().replace(/\/$/, "")}/${url.hash}`;
            }
            // A record link (`&row=`, #919) points to the record's file in
            // the ZIP; outside a ZIP – read_page, the Markdown download – the
            // address keeps its record, view and other parts, so a text read
            // and written back still links to the record.
            if (zip && row && rowPaths.has(row)) return relative(from, rowPaths.get(row)!);
            if (zip && paths.has(id)) return pageUrl(id, from);
            return `${appUrl().replace(/\/$/, "")}/${url.hash}`;
          }
          // The overview of a sub-space in this export: its index.
          const subspace = parseSubspaceHash(url.hash);
          if (subspace && spaceDirs.get(subspace)) return relative(from, `${spaceDirs.get(subspace)}index.md`);
        }
        return url.href;
      },
      // A live embed (#809): the page's name as Obsidian links it – its file
      // in the ZIP (without ".md"), else its title.
      async embed(pageId) {
        const page = await readable(pageId);
        if (!page) return null;
        const path = zip ? paths.get(page.id) : undefined;
        return { title: path ? posix.basename(path).replace(/\.md$/i, "") : page.title };
      },
      async linked(source) {
        const page = await readable(source);
        return page && page.kind === "database"
          ? { title: page.title, url: pageUrl(page.id, from) }
          : null;
      },
      async plugin(pluginId) {
        // Only the exporting person's own workspaces name their plugins.
        const p = pluginsTable;
        const [row] = await orm
          .select({ url: p.url, manifest: p.manifest, workspace_id: p.workspace_id })
          .from(p)
          .innerJoin(membersTable, and(eq(membersTable.workspace_id, p.workspace_id), eq(membersTable.user_id, user.id)))
          .where(eq(p.id, pluginId))
          .limit(1);
        if (!row) return null;
        try {
          // A Flowlet (#1318) has no address of its own ("flowlet:<id>").
          return { name: String(JSON.parse(row.manifest).name || ""), url: row.url.startsWith("https://") ? row.url.replace(/flowplan-plugin\.json$/, "") : "" };
        } catch {
          return null;
        }
      },
      async whiteboard(pageId) {
        const page = await readable(pageId);
        if (!page || page.kind !== "whiteboard" || (await isLocked(page))) return null;
        const image = zip ? (await boardImage(page, prefixOfPath(from))) : null;
        return {
          title: page.title,
          image: image ? relative(from, image) : null,
          url: `${appUrl().replace(/\/$/, "")}/#page=${page.id}`,
        };
      },
    };
  }
  // Whiteboards as SVG next to the attachments (#34), once per folder; null
  // for an empty board.
  const boards = new Map<string, string | null>();
  async function boardImage(page: Page, folder: string) {
    const path = `${folder}assets/${exportName(page.title)}-${page.id}.svg`;
    if (boards.has(path)) return boards.get(path)!;
    const images = context(path);
    const items = await whiteboardSnapshotItems(page);
    const svg = await withLookups<WhiteboardSvgContext, ReturnType<typeof whiteboardSvg>>(
      prepareBoardSvg({
        image: (src) => images.url(src),
        page: async (id) => {
          const target = await readable(id);
          return target && !(await isLocked(target)) ? { title: target.title, kind: target.kind, icon: target.icon } : null;
        },
        record: async (databaseId, rowId) => {
          const db = await readable(databaseId);
          if (!db || db.kind !== "database" || (await isLocked(db))) return null;
          const row = (await visibleRows(user, db, await rows(db.id))).find((r) => r.id === rowId);
          if (!row) return null;
          const fields = (await database(db.id)).fields;
          return { title: cellText(row.cells[fields[0]?.id || "title"]) || recordWord(), database: db.title, icon: row.icon };
        },
        label: ct,
      }),
      (lookups) => whiteboardSvg(items, lookups, page.title),
    );
    boards.set(path, svg ? path : null);
    if (svg) add(path, Buffer.from(svg), true);
    return svg ? path : null;
  }
  // The context's lookups await the database; the conversion is synchronous.
  // `host`: the page the HTML belongs to (a record's: its database), whose
  // query blocks become their results when the options ask for it.
  const queryMemo = new Map();
  async function render(html: string, ctx: AsyncMarkdownContext, host?: Page, rowId?: string) {
    // Flowlets as their still pictures (#1318), in the download as the
    // query blocks; a picture in one only next to a ZIP's texts.
    if (host && options.queryResults) html = await expandFlowletSnapshots(html, { page: host, rowId }, snapshotPicture);
    if (host && options.queryResults) html = await expandQueryBlocks(user, host, html, queryMemo);
    if (host && options.pageBlocks) html = await expandPageBlocks(user, host, html);
    // Blocks that name a renamed file show its current name (#1143), for
    // the files this person may take along.
    html = await withLiveFileNames(html, { workspaceId, readable: async (id) => !!(await fileInfo(id)) });
    try {
      return await withLookups<MarkdownContext, string>(prepareMarkdown(ctx), (lookups) => htmlToMarkdown(html, lookups, { directives: options.directives }));
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith("Markdown-Tabelle")
      )
        throw new HttpError(413, error.message);
      throw error;
    }
  }
  async function property(
    computed: ReturnType<typeof computedCells>,
    field: Field,
    data: NonNullable<Awaited<ReturnType<typeof dbs.get>>>,
    from: string,
  ): Promise<{ plain: string; md: string; numeric: boolean }> {
    const value = computed[field.id];
    const ctx = context(from),
      values = Array.isArray(value)
        ? value
        : value === null || value === undefined
          ? []
          : [value];
    // As in the frontmatter: relations, rollups and formulas may show data
    // from outside what the AI or the trusted contact may read.
    if ((options.forAi || options.emergency) && ["relation", "rollup", "formula"].includes(field.type))
      return { plain: unavailable(), md: unavailable(), numeric: false };
    if (field.type === "relation") {
      const target = field.relationPage || "",
        available = data.related[target],
        targetFields = data.relatedSchemas[target];
      if (!available)
        return {
          plain: unavailable(),
          md: unavailable(),
          numeric: false,
        };
      const parts = values
        .map((id) => available.find((row) => row.id === String(id)))
        .filter((row): row is Row => !!row);
      const names = parts.map(
        (row) =>
          cellText(row.cells[targetFields?.[0]?.id || "title"]) || recordWord(),
      );
      return {
        plain: names.join(", "),
        md: parts
          .map((row, index) =>
            markdownLink(
              names[index],
              zip && rowPaths.has(row.id)
                ? relative(from, rowPaths.get(row.id)!)
                : zip && paths.has(target)
                  ? pageUrl(target, from)
                  // The linked record itself (#919), not only its database.
                  : `${appUrl().replace(/\/$/, "")}/#page=${target}&row=${row.id}`,
            ),
          )
          .join(", "),
        numeric: false,
      };
    }
    if (["person", "created_by", "updated_by"].includes(field.type)) {
      const text = values
        .map((id) => members.get(String(id)) || unavailable())
        .join(", ");
      return { plain: text, md: markdownText(text), numeric: false };
    }
    if (field.type === "files") {
      const entries = await mapAsync(fileUrls(value), async (raw) => {
        const url = await ctx.url(raw),
          id = /\/api\/files\/([a-f0-9-]{36})/i.exec(raw)?.[1],
          name = id ? (await fileInfo(id))?.name || ct("Datei nicht verfügbar", "File not available") : ct("Datei", "File");
        return {
          plain: id ? name : raw,
          md: url ? markdownLink(name, url) : markdownText(id ? name : raw),
        };
      });
      return {
        plain: entries.map((e) => e.plain).join(", "),
        md: entries.map((e) => e.md).join(", "),
        numeric: false,
      };
    }
    // Formatted text (#126) is inline Markdown already; the CSV gets plain text.
    if (isFormattedText(field, data.schema.fields)) {
      const md = cellText(value);
      // "|" would end the table cell.
      return { plain: toPlain(md), md: md.replace(/\|/g, "\\|"), numeric: false };
    }
    const names = rollupNames(field, value, { fields: data.schema.fields, related: data.related, schemas: data.relatedSchemas, members: [...members].map(([id, name]) => ({ id, name })), t: ct });
    const plain =
      names !== null
        ? names
        : field.type === "checkbox"
        ? value
          ? ct("Ja", "Yes")
          : ct("Nein", "No")
        : value === "#ACCESS"
          ? unavailable()
          : // Created and edited time as ISO 8601 instants, like dates with time.
            cellText(timestampTypes.has(field.type) ? sqlTimestampToIso(value) : value);
    const url =
      field.type === "url" && plain
        ? await ctx.url(plain)
        : field.type === "email" && plain
          ? await ctx.url(`mailto:${plain}`)
          : // A formula with the format "Link" (#1047), like a URL property.
            formulaHref(field, value)
            ? await ctx.url(formulaHref(field, value)!)
            : null;
    return {
      plain,
      md: url ? markdownLink(plain, url) : markdownText(plain),
      numeric: Number.isFinite(value),
    };
  }
  const tableCell = (text: string) => text.replace(/\r?\n/g, "<br>");
  // Comments and versions of a page or record, next to its file.
  const commentBody = (body: string) => {
    try {
      const parsed: CommentNode | z.JSONType[] | string | number | boolean | null = JSON.parse(body);
      if (Array.isArray(parsed)) return "";
      if (z.util.isObject(parsed)) return commentText(parsed);
    } catch {}
    return body;
  };
  async function history(path: string, pageId: string, rowId: string | null, title: string) {
    if (!zip || !options.history) return;
    const base = path.replace(/\.md$/, "");
    // Attachments (#450) by name: "📎 plan.pdf, photo.jpg".
    const files = (rich: string | null) => {
      try {
        if (!rich) return "";
        const content: z.JSONType = JSON.parse(rich);
        if (!z.util.isObject(content) || !z.util.isObject(content.attrs)) return "";
        const attachments = content.attrs.attachments;
        if (!Array.isArray(attachments) || attachments.includes(null)) return "";
        const names = attachments.map((a) => z.util.isObject(a) ? String(a.name || "") : "");
        return names.length ? `📎 ${names.join(", ")}` : "";
      } catch {
        return "";
      }
    };
    const c = commentsTable;
    const comments = await orm
      .select({ name: usersTable.name, body: c.body, rich_body: c.rich_body, resolved: c.resolved, created_at: c.created_at, removed_by: c.removed_by })
      .from(c)
      .leftJoin(usersTable, eq(usersTable.id, c.author_id))
      .where(and(eq(c.page_id, pageId), rowId ? eq(c.row_id, rowId) : isNull(c.row_id), guestExport ? isNull(c.internal) : undefined))
      .orderBy(asc(c.created_at));
    const t = inlineThreadsTable;
    const threads = await orm
      .select({ id: t.id, anchor: t.anchor, resolved: t.resolved })
      .from(t)
      .where(and(eq(t.page_id, pageId), rowId ? eq(t.row_id, rowId) : isNull(t.row_id)))
      .orderBy(asc(t.created_at));
    const when = (at: string | null) => {
      if (at === null) throw new Error("Zeitstempel des Kommentars fehlt.");
      return at.replace("T", " ").slice(0, 16);
    };
    let text = "";
    for (const c of comments)
      text += `## ${markdownText(c.name || ct("Unbekannt", "Unknown"))} · ${when(c.created_at)}${c.resolved ? ` · ${ct("erledigt", "resolved")}` : ""}\n\n${c.removed_by !== null ? `_${markdownText(ct(`Kommentar entfernt von ${c.removed_by}`, `Comment removed by ${c.removed_by}`))}_` : [markdownText(commentBody(c.body)), markdownText(files(c.rich_body))].filter(Boolean).join("\n\n")}\n\n`;
    for (const thread of threads) {
      let quote = "";
      try {
        quote = String(JSON.parse(thread.anchor).quote || "");
      } catch {}
      text += `## ${ct("Zur Textstelle", "On the passage")}${thread.resolved ? ` · ${ct("erledigt", "resolved")}` : ""}\n\n${quote ? `> ${markdownText(quote).replace(/\n/g, "\n> ")}\n\n` : ""}`;
      const im = inlineMessagesTable;
      for (const m of await orm
        .select({ author_name: im.author_name, body: im.body, rich_body: im.rich_body, created_at: im.created_at })
        .from(im)
        .where(and(eq(im.thread_id, thread.id), eq(im.deleted, 0)))
        .orderBy(asc(im.created_at), asc(im.seq)))
        text += `- **${markdownText(m.author_name)}** · ${when(m.created_at)}: ${[markdownText(commentBody(m.body)).replace(/\n/g, " "), markdownText(files(m.rich_body))].filter(Boolean).join(" ")}\n`;
      text += "\n";
    }
    if (text) add(`${base}.comments.md`, Buffer.from(`# ${ct("Kommentare", "Comments")} – ${markdownText(title)}\n\n${text.trimEnd()}\n`), true);
    const rs = rowSnapshotsTable,
      s = snapshotsTable;
    const versions = rowId
      ? await orm
          .select({ id: rs.id, html: rs.html, created_at: rs.created_at })
          .from(rs)
          .where(eq(rs.row_id, rowId))
          .orderBy(desc(rs.created_at), desc(rs.seq))
          .limit(50)
      : await orm
          .select({ id: s.id, html: s.html, created_at: s.created_at })
          .from(s)
          .where(and(eq(s.page_id, pageId), isNotNull(s.html), ne(s.html, "")))
          .orderBy(desc(s.created_at), desc(s.seq))
          .limit(50);
    for (const version of versions) {
      if (version.created_at === null || version.html === null) throw new Error("Unvollständige Version.");
      const versionPath = `${base}.versions/${version.created_at.replace(/[: T]/g, "-").slice(0, 19)}-${version.id.slice(0, 8)}.md`;
      add(versionPath, Buffer.from(`# ${markdownText(title)} (${when(version.created_at)})\n\n${await render(version.html, context(versionPath))}`), true);
    }
  }
  // Record properties as YAML frontmatter, readable by Obsidian and other
  // tools. Computed values (formulas, rollups, timestamps …) go below
  // "flowplan:" so an import does not take them for properties.
  async function frontmatter(
    row: Row,
    computed: ReturnType<typeof computedCells>,
    fields: Field[],
    data: NonNullable<Awaited<ReturnType<typeof dbs.get>>>,
    from: string,
  ): Promise<Frontmatter> {
    const result: Frontmatter = { title: cellText(computed[fields[0].id]) || recordWord() };
    const flowplan: Frontmatter = { id: row.id };
    for (const field of fields.slice(1)) {
      const value = computed[field.id];
      const list: unknown[] = Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value];
      let out: FrontmatterValue;
      if (value === "#ACCESS") continue;
      if ((options.forAi || options.emergency) && ["relation", "rollup", "formula"].includes(field.type)) continue;
      if (field.type === "checkbox") out = !!value;
      else if (field.type === "number") out = Number.isFinite(value) ? Number(value) : null;
      else if (field.type === "multiselect") out = list.map(String);
      else if (field.type === "aliases") {
        // Obsidian's key, so a round trip keeps them.
        const aliases = aliasList(value);
        if (aliases.length && !("aliases" in result)) result.aliases = aliases;
        continue;
      }
      else if (field.type === "checklist")
        out = list.map((item) => z.util.isObject(item) ? `[${item.done ? "x" : " "}] ${String(item.text || "")}` : "[ ] ");
      else if (field.type === "relation") {
        const available = data.related[field.relationPage || ""],
          titleField = data.relatedSchemas[field.relationPage || ""]?.[0]?.id || "title";
        if (!available) continue;
        out = list
          .map((rid) => available.find((r) => r.id === String(rid)))
          .filter((r): r is Row => !!r)
          .map((r) => cellText(r.cells[titleField]) || recordWord());
      } else if (field.type === "person") {
        const names = list.map((uid) => members.get(String(uid)) || unavailable());
        out = names.length === 1 ? names[0] : names;
      } else if (field.type === "files") out = (await mapAsync(fileUrls(value), async (raw) => await context(from).url(raw) || "")).filter(Boolean);
      else out = cellText(timestampTypes.has(field.type) ? sqlTimestampToIso(value) : value) || null;
      if (out === null || (Array.isArray(out) && !out.length)) continue;
      if (computedTypes.includes(field.type)) flowplan[field.name] = out;
      else result[field.name in result ? `${field.name} (${field.id})` : field.name] = out;
    }
    result.flowplan = flowplan;
    return result;
  }
  // The custom day title pattern of each journal exported (#571), read once.
  const patterns = new Map<string, Promise<string>>();
  const dayTitlePattern = (journalId: string) => {
    if (!patterns.has(journalId)) patterns.set(journalId, journalDayTitlePattern(journalId));
    return patterns.get(journalId)!;
  };
  for (const page of selected) {
    const path = paths.get(page.id)!,
      ctx = context(path, page);
    // Pages have frontmatter for their aliases, tags and properties (as
    // Obsidian reads them); journal days also name their page and date, so
    // an import finds them.
    const aliases = pageAliases(page);
    const day = isExportedDay(path) ? page.journal_date! : null;
    const front: Frontmatter = {
      ...(!!aliases.length && { aliases }),
      // Tags and property values (#70), read back by the import.
      ...(await metaFrontmatter(page.id, (uid) => members.get(uid))),
      // A day's page and date; numbered captions (#84); archived pages
      // (#806) are exported like the others, marked with the day.
      ...(!!(day || page.caption_numbers || page.archived_at) && {
        flowplan: {
          ...(!!day && { id: page.id, date: day }),
          ...(!!page.caption_numbers && { captions: "numbered" }),
          ...(!!page.archived_at && { archived: page.archived_at.slice(0, 10) }),
        },
      }),
    };
    // A day's own title in the language of the export (it was named in the
    // language of whoever opened it first), in the form it was made in
    // ("Titel des Tages", #560, #571), unless somebody renamed it. A title
    // that is the ISO date has no language.
    const pattern = day && page.parent_id ? await dayTitlePattern(page.parent_id) : "";
    const form = day && page.title !== day ? dayTitleFormatOf(page.title, day, pattern) : null;
    const heading = day && form ? localDayTitle(day, contentLocale(), form, pattern) : page.title;
    let markdown = (Object.keys(front).length ? toFrontmatter(front) + "\n" : "") + `# ${markdownText(heading)}\n\n`;
    if (page.cover.startsWith("/api/files/")) {
      // Cropped or turned (#804): drawn as shown.
      const cover = await ctx.url(viewSource(page.cover, splitViewSource(page.cover).view, "?"));
      if (cover) markdown += `![Cover](<${markdownUrl(cover)}>)\n\n`;
    }
    if (page.kind === "document") await history(path, page.id, null, page.title);
    if (page.kind === "whiteboard") {
      const image = zip ? (await boardImage(page, prefix(page.id))) : null;
      markdown += image
        ? `![${markdownText(page.title || "Whiteboard")}](<${markdownUrl(relative(path, image))}>)\n`
        : zip
          ? ct("*Dieses Whiteboard ist leer.*", "*This whiteboard is empty.*") + "\n"
          : markdownLink(ct("Whiteboard in K-Note öffnen", "Open the whiteboard in K-Note"), `${appUrl().replace(/\/$/, "")}/#page=${page.id}`) + "\n";
      // Racks on the board (#90): devices, port assignments and the cable list.
      if (!locked.has(page.id)) {
        const racks = racksMarkdown((await whiteboardSnapshotItems(page)).filter((i) => !i.covered), ct, markdownText);
        if (racks) markdown += `\n## ${markdownText(ct("Racks und Verkabelung", "Racks and cabling"))}\n\n${racks}`;
      }
    } else if (page.kind === "notebook") {
      // A short stub: the notebook itself as a PDF next to it (ZIP), and the
      // text typed or recognised on its sheets.
      const sheets = await notebookSheets(page.id);
      markdown += `*${markdownText(sheets.length === 1 ? ct("Notizbuch mit einem Blatt", "Notebook with one sheet") : ct(`Notizbuch mit ${sheets.length} Blättern`, `Notebook with ${sheets.length} sheets`))}*\n\n`;
      if (zip && !locked.has(page.id)) {
        const pdfPath = `${prefix(page.id)}assets/${exportName(page.title)}-${page.id}.pdf`;
        const defaults = await notebookPaper(page.id);
        const inks = await pageInkDocs(page.id);
        const pdfSheets = notebookPdfSheets(
          defaults,
          sheets.map((sheet) => ({ ...sheet, ink: inks.get(sheet.id)?.doc ?? emptyInk() })),
        );
        // Background PDFs only when the person could download them.
        const files = new Set(await flatMapAsync(sheets, async (sheet) => (sheet.background && await fileInfo(sheet.background.file) ? [sheet.background.file] : [])));
        const pageFiles = await pageFileIds(page.id);
        // Own paper templates that are PDF pages load like backgrounds.
        for (const sheet of pdfSheets) if (sheet.paper?.image?.kind === "pdf" && sheet.paper.image.file && pageFiles.has(sheet.paper.image.file)) files.add(sheet.paper.image.file);
        pending.push({
          path: pdfPath,
          build: () =>
            notebookPdf(
              pdfSheets,
              async (file) => {
                if (!files.has(file)) return null;
                try {
                  return readFileSync((await uploadSource(file)));
                } catch {
                  return null;
                }
              },
              // Pictures on sheets and own paper: the page's PNG and JPEG files.
              { title: page.title, loadImage: serverImageLoader(pageFiles) },
            ),
        });
        markdown += markdownLink(ct("Notizbuch als PDF", "Notebook as PDF"), relative(path, pdfPath)) + "\n\n";
      } else markdown += markdownLink(ct("Notizbuch in K-Note öffnen", "Open the notebook in K-Note"), `${appUrl().replace(/\/$/, "")}/#page=${page.id}`) + "\n\n";
      for (const text of locked.has(page.id) ? [] : (await notebookText(page.id))) markdown += `${markdownText(text)}\n\n`;
      // Audio recordings (modules/notebooks/notebook-audio.ts): next to it in a ZIP, linked otherwise.
      const recordings = locked.has(page.id) ? [] : await notebookRecordings(page.id);
      if (recordings.length) {
        markdown += `## ${markdownText(ct("Aufnahmen", "Recordings"))}\n\n`;
        for (const r of recordings) {
          const link = await ctx.url(`/api/files/${r.fileId}`);
          const label = `${r.name} (${formatClock(r.durationMs)})`;
          markdown += `- ${link ? markdownLink(label, link) : markdownText(label)}\n`;
        }
        markdown += "\n";
      }
    } else if (page.kind === "folder") {
      // Folders (#1658): their files next to it in a ZIP while they fit, the
      // others – and without a ZIP all of them – linked in Flowplan.
      const files = await exportedFiles(page.id);
      let left = 0;
      for (const f of files) {
        const fits = zip && total + f.size <= FOLDER_BYTES;
        const link = fits ? await ctx.url(`/api/files/${f.id}`) : `${appUrl().replace(/\/$/, "")}/api/files/${f.id}`;
        if (zip && !fits) left++;
        markdown += `- ${link ? markdownLink(f.name, link) : markdownText(f.name)} (${sizeText(f.size)})\n`;
      }
      if (!files.length) markdown += `*${markdownText(ct("Dieser Ordner ist leer.", "This folder is empty."))}*\n`;
      if (left)
        markdown += `\n*${markdownText(ct("Nicht alle Dateien passen in diesen Export. Die übrigen sind in K-Note verlinkt.", "Not all files fit into this export. The others are linked in K-Note."))}*\n`;
      markdown += "\n";
    } else if (page.kind === "workflow") {
      // Workflows (#168): the nodes as a list; in a ZIP the draft as
      // .flowplan-workflow.json next to it (no runs, no secrets).
      const graph = await workflowExportGraph(page);
      markdown += `*${markdownText(ct("Workflow", "Workflow"))}*\n\n`;
      for (const n of graph.nodes) markdown += `- ${markdownText(n.label)}${n.note ? ` – ${markdownText(n.note)}` : ""}\n`;
      if (graph.nodes.length) markdown += "\n";
      if (zip) {
        const jsonPath = `${prefix(page.id)}assets/${exportName(page.title)}-${page.id}.flowplan-workflow.json`;
        pending.push({ path: jsonPath, build: async () => new TextEncoder().encode(JSON.stringify(graph, null, 2)) });
        markdown += markdownLink(ct("Workflow als JSON", "Workflow as JSON"), relative(path, jsonPath)) + "\n\n";
      }
    } else if (page.kind === "dashboard") {
      // A text summary: the data of the tiles depends on who looks.
      for (const tile of await dashboardSummary(user, page)) {
        markdown += `## ${markdownText(tile.title)}\n\n`;
        if (tile.text) markdown += `${tile.text.trim()}\n\n`;
        else markdown += `*${markdownText(tile.source ? `${tile.kind} · ${tile.source}` : tile.kind)}*\n\n`;
      }
    } else if (page.kind === "document" || page.kind === "journal")
      markdown += (await render(
        (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, page.id)).limit(1))[0]?.html || "",
        ctx,
        page,
      ));
    else {
      const data = dbs.get(page.id)!,
        fields = data.schema.fields;
      const values = await mapAsync(data.rows, async (row) => {
        const computed = computedCells(
          row,
          fields,
          data.related,
          data.relatedSchemas,
        );
        return await mapAsync(fields, async (field) =>
          await property(computed, field, data, path),
        );
      });
      markdown +=
        "| " +
        fields.map((field) => tableCell(markdownText(field.name))).join(" | ") +
        " |\n| " +
        fields.map(() => "---").join(" | ") +
        " |\n";
      data.rows.forEach((row, index) => {
        const cells = values[index].map((v) => tableCell(v.md));
        const rowUrl = zip
          ? relative(path, rowPaths.get(row.id)!)
          : `#record-${row.id}`;
        cells[0] = tableCell(
          markdownLink(values[index][0]?.plain || recordWord(), rowUrl),
        );
        markdown += "| " + cells.join(" | ") + " |\n";
      });
      const needsApostrophe = (value: string) => {
        if (/^[\t\r\n]/.test(value)) return true;
        let start = 0;
        while (value.charCodeAt(start) <= 32) start++;
        return /[=+\-@]/.test(value.charAt(start));
      };
      const csv = (value: string, numeric = false) =>
        '"' +
        (!numeric && needsApostrophe(value) ? "'" : "") +
        value.replaceAll('"', '""') +
        '"';
      if (zip && !options.rowId)
        add(
          `${prefix(page.id)}tables/${page.id}.csv`,
          Buffer.from(
            "\uFEFF" +
              [
                fields.map((field) => csv(field.name)).join(","),
                ...values.map((row) =>
                  row.map((v) => csv(v.plain, v.numeric)).join(","),
                ),
              ].join("\r\n") +
              "\r\n",
          ),
          true,
        );
      for (const row of data.rows) {
        const recordPath = zip ? rowPaths.get(row.id)! : path,
          recordContext = context(recordPath, undefined, row.id),
          computed = computedCells(
            row,
            fields,
            data.related,
            data.relatedSchemas,
          );
        const title = cellText(computed[fields[0].id]) || recordWord();
        // A single record is its own file, with frontmatter in both formats.
        if (options.rowId) {
          const content =
            (await recordDocument(row.id))?.html ?? row.content ?? "";
          add(
            "index.md",
            Buffer.from(
              toFrontmatter(await frontmatter(row, computed, fields, data, recordPath)) +
                "\n# " +
                markdownText(title) +
                "\n\n" +
                (content.trimStart().startsWith("<") ? (await render(content, recordContext, page, row.id)) : markdownText(content) + "\n"),
            ),
            true,
          );
          continue;
        }
        let document = zip
          ? toFrontmatter(await frontmatter(row, computed, fields, data, recordPath)) + "\n# " + markdownText(title) + "\n\n"
          : `<a id="record-${row.id}"></a>\n\n## ` + markdownText(title) + "\n\n";
        // In one Markdown file the records follow each other, with a table.
        if (!zip)
          document +=
            `| ${ct("Eigenschaft", "Property")} | ${ct("Wert", "Value")} |\n| --- | --- |\n` +
            (await mapAsync(fields, 
                async (field) =>
                  `| ${tableCell(markdownText(field.name))} | ${tableCell((await property(computed, field, data, recordPath)).md)} |`,
              ))
              .join("\n") +
            "\n\n";
        const content =
          (await recordDocument(row.id))?.html ??
          row.content ??
          "";
        document += content.trimStart().startsWith("<")
          ? (await render(content, recordContext, page, row.id))
          : markdownText(content) + "\n";
        // The record's own sub-pages (#231).
        const subPages = visible.filter((child) => child.parent_id === page.id && child.parent_row_id === row.id && !(options.directives && child.synced));
        if (subPages.length)
          document +=
            `\n\n${zip ? "##" : "###"} ${ct("Unterseiten", "Sub-pages")}\n\n` +
            subPages.map((child) => "- " + markdownLink(child.title, pageUrl(child.id, recordPath))).join("\n") +
            "\n";
        if (zip) {
          add(recordPath, Buffer.from(document), true);
          await history(recordPath, page.id, row.id, title);
        }
        else markdown += "\n\n" + document;
      }
    }
    // Pages below a record are listed with their record. The content of a
    // synced block is no sub-page (not in the page tree); with directives
    // (MCP) its ::synced{id=…} names it, and listed it would be written
    // back into the text (#920).
    const children = visible.filter((child) => child.parent_id === page.id && !child.parent_row_id && !(options.directives && child.synced));
    if (children.length)
      markdown +=
        `\n\n## ${ct("Unterseiten", "Sub-pages")}\n\n` +
        children
          .map(
            (child) =>
              "- " + markdownLink(child.title, pageUrl(child.id, path)),
          )
          .join("\n") +
        "\n";
    add(path, Buffer.from(markdown.trimEnd() + "\n"), true);
  }
  // The space's own index: its top-level pages and its sub-spaces. The one
  // of a sub-space names it in its frontmatter, so an import tells it from a
  // page (modules/import-export/zip-import.ts).
  const spaceIndex = (s: Space) => {
    const path = `${spaceDirs.get(s.id)!}index.md`;
    const pages = rootsOf(s.id);
    const below = subspaces.filter((child) => child.parentId === s.id);
    const parts: string[] = [];
    if (pages.length) parts.push(pages.map((page) => "- " + markdownLink(page.title || ct("Ohne Titel", "Untitled"), relative(path, paths.get(page.id)!))).join("\n") + "\n");
    else if (!below.length) parts.push(ct("Dieser Bereich enthält keine Seiten, die du lesen darfst.", "This space has no pages you may read.") + "\n");
    if (below.length)
      parts.push(
        `## ${ct("Unterbereiche", "Sub-spaces")}\n\n` +
          below
            .map((child) =>
              child.encrypted
                ? `- ${markdownText(child.space.name)} – *${ct("Ende-zu-Ende verschlüsselt, nicht in diesem Export", "end-to-end encrypted, not in this export")}*\n`
                : `- ${markdownLink(child.space.name, relative(path, `${spaceDirs.get(child.space.id)!}index.md`))}\n`,
            )
            .join(""),
      );
    add(path, Buffer.from((s.id === space!.id ? "" : toFrontmatter({ flowplan: { space: s.id } }) + "\n") + `# ${markdownText(s.name)}\n\n` + parts.join("\n")), true);
  };
  if (space) for (const s of [space, ...included.map((child) => child.space)]) spaceIndex(s);
  const record = options.rowId ? dbs.get(root!.id)!.rows[0] : null;
  const name = record ? cellText(record.cells[dbs.get(root!.id)!.schema.fields[0].id]) || recordWord() : space ? space.name : root!.title;
  return { entries, root, space, subspaces, name, pending, archived: selected.some((page) => !!page.archived_at), records: recordWindow.records };
}
// In a worker thread (modules/platform/worker-pool.ts): converting every page's HTML
// held the request thread for seconds (a space of 120 pages: 16 s). There
// the transaction is a read snapshot of its own connection, which keeps
// nobody else from the database meanwhile.
const tooManyPages = () => new HttpError(413, "Bitte höchstens 500 Seiten je Markdown-Export auswählen.");
export async function exportMarkdown(user: Identity, options: MarkdownExportOptions, job: PoolJobOptions = {}) {
  return await offThread("export.markdown", [user, options], () => markdownHere(user, options), job);
}
// What the README of a space export says about its sub-spaces (#1708).
function subspaceNote(subspaces: ExportedSubspace[]) {
  if (!subspaces.length) return "";
  return (
    ct(
      "Jeder Unterbereich, den du lesen darfst, liegt in einem Ordner (<Name>-<Kennung>/) im Ordner seines übergeordneten Bereichs, mit einer eigenen index.md und demselben Aufbau.\n\n",
      "Every sub-space you may read is in a folder (<name>-<id>/), inside the folder of the space it sits in, with an index.md of its own and the same layout.\n\n",
    ) +
    (subspaces.some((s) => s.encrypted)
      ? ct(
          "Ende-zu-Ende verschlüsselte Unterbereiche sind nicht enthalten; index.md nennt sie.\n\n",
          "End-to-end encrypted sub-spaces are not included; index.md names them.\n\n",
        )
      : "")
  );
}
// One Markdown file; a database's records in parts say which part.
type MarkdownFile = { bytes: Buffer; name: string; mime: string; records?: { total: number; offset: number; count: number } };
async function markdownHere(
  user: Identity,
  options: MarkdownExportOptions,
) {
  const { entries, root, space, subspaces, name, pending, archived, records } = await transaction(async () => await collect(user, options));
  // Notebooks as PDF (built outside the transaction).
  if (options.format !== "markdown")
    for (const item of pending) {
      const bytes = Buffer.from(await item.build());
      const size = [...entries.values()].reduce((sum, b) => sum + b.length, 0);
      if (size + bytes.length > MAX_BYTES) throw new HttpError(413, "Markdown-Export zu groß (maximal 250 MB, davon 200 MB Text).");
      entries.set(item.path, bytes);
    }
  if (options.format === "markdown") {
    const file: MarkdownFile = {
      bytes: entries.get("index.md")!,
      name: `${exportName(name)}.md`,
      mime: "text/markdown; charset=utf-8",
    };
    if (records) file.records = records;
    return file;
  }
  const spaceNote = space
    ? subspaceNote(subspaces) +
      ct(
        "Jede Seite der obersten Ebene dieses Bereichs liegt mit allem, was darunter hängt, in einem eigenen Ordner (<Titel>-<Kennung>/); index.md listet sie auf. Innerhalb jedes Ordners gilt:\n\n",
        "Every top-level page of this space is in a folder of its own (<title>-<id>/) with everything below it; index.md lists them. Inside each folder:\n\n",
      )
    : "";
  const historyNote = options.history
    ? ct(
        "Kommentare stehen in <Datei>.comments.md, frühere Versionen unter <Datei>.versions/. Berechtigungen und Ansichtsdefinitionen sind nicht enthalten.\n",
        "Comments are in <file>.comments.md, earlier versions in <file>.versions/. Permissions and view definitions are not included.\n",
      )
    : ct(
        "Kommentare, Versionsverläufe, Berechtigungen und Ansichtsdefinitionen sind nicht enthalten.\n",
        "Comments, version histories, permissions and view definitions are not included.\n",
      );
  entries.set(
    "README.txt",
    Buffer.from(
      ct("K-Note Markdown-Export\n\n", "K-Note Markdown export\n\n") +
        spaceNote +
        ct(
          "Öffne index.md. Unterseiten liegen unter pages/, die Tage eines Journals in seinem Ordner unter <Jahr>/<Monat>/<Datum>.md, Datensatzdokumente unter records/, Tabellen zusätzlich als CSV unter tables/ und lokale Anhänge unter assets/ – dort liegen auch Whiteboards als SVG-Bild. Links innerhalb dieses Exports sind relativ. Andere Seitenlinks benötigen weiterhin eine Anmeldung bei K-Note. Externe Medien werden als Links exportiert und nicht heruntergeladen.\n\nJeder Datensatz unter records/ beginnt mit seinen Eigenschaften als YAML-Frontmatter (wie in Obsidian); berechnete Werte wie Formeln und Zeitstempel stehen unter \"flowplan:\". Eine Datenbank liest solche Dateien über „Markdown importieren“ wieder ein.\n\nDie Datenbankausgabe enthält alle Datensätze und Eigenschaften, unabhängig von Ansichtfiltern. Markdown stellt Spalten nacheinander dar und normalisiert verbundene Tabellenzellen. Formeln verwenden math-Codezäune, Diagramme mermaid-Codezäune. Textwerte in CSV, die wie Tabellenkalkulationsformeln beginnen, erhalten ein führendes Apostroph.\n\nDies ist ein portables Inhaltsformat, kein K-Note-Wiederherstellungsarchiv. ",
          "Open index.md. Sub-pages are in pages/, the days of a journal in its folder under <year>/<month>/<date>.md, record documents in records/, tables also as CSV in tables/ and local attachments in assets/ – where whiteboards are too, as SVG images. Links within this export are relative. Other page links still need a K-Note sign-in. External media are exported as links and not downloaded.\n\nEvery record in records/ starts with its properties as YAML frontmatter (as in Obsidian); computed values such as formulas and timestamps are below \"flowplan:\". A database reads such files back with \"Import Markdown\".\n\nThe database output contains all records and properties, regardless of view filters. Markdown shows columns one after another and normalises merged table cells. Formulas use math code fences, diagrams mermaid code fences. Text values in CSV that start like spreadsheet formulas get a leading apostrophe.\n\nThis is a portable content format, not a K-Note restore archive. ",
        ) +
        // Archived pages (#806) come along, marked.
        (archived
          ? ct(
              "Archivierte Seiten sind enthalten; ihr Frontmatter nennt den Tag unter „flowplan: archived:“. ",
              "Archived pages are included; their frontmatter gives the day under \"flowplan: archived:\". ",
            )
          : "") +
        historyNote,
    ),
  );
  const bytes = await writeZip(entries);
  if (options.emergency) {
    // Logged by modules/auth/emergency-access.ts as the contact's export.
  } else if (space) await audit(user.id, "space.markdown.export", space.id);
  else await audit(user.id, "page.markdown.export", root!.id);
  return {
    bytes,
    name: `${exportName(name)}.zip`,
    mime: "application/zip",
  };
}

// The ai module reaches exportMarkdown through the platform slot (modules/platform/markdown-export-port.ts).
declare module "@/modules/platform/markdown-export-port" {
  interface MarkdownExportPort {
    exportMarkdown: typeof import("@/modules/import-export/markdown-export").exportMarkdown;
  }
}
registerMarkdownExportPort("exportMarkdown", exportMarkdown);
