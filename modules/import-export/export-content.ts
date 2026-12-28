// What the document exports (DOCX, batch PDF, EPUB) have in common: which
// pages a person may take along, the content of every page as the one
// sanitised HTML (modules/document-model/document-server.ts), and the files behind
// /api/files/<id> – with the same rights as the Markdown export
// (modules/import-export/markdown-export.ts): readable pages only, PIN-locked journals and
// hidden records stay out.
import { folderExportHtml } from "@/modules/folders/folder-export";
import { linksFromChips } from "@/modules/document-model/page-chip";
import { withLookups, type Awaitable } from "@/modules/shared/resolve-ahead";
import { readableDatabase } from "@/modules/database-model/visible-fields";
import { readFileSync, statSync } from "node:fs";
import { eq } from "drizzle-orm";
import { all, one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { filesTable } from "@/modules/platform/db-schema/files";
import { membersTable } from "@/modules/platform/db-schema/members";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { usersTable } from "@/modules/platform/db-schema/users";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage, pageRole, spaceRole } from "@/modules/workspaces/permissions";
import { lockedPageIds, requireUnlocked } from "@/modules/page-locks/page-locks";
import { exportedSubspaces } from "@/modules/workspaces/subspaces";
import { requirePlaintext, requirePlaintextSpace } from "@/modules/auth/e2ee-server";
import { database, rows } from "@/modules/databases/database-row";
import { orderRecordFields } from "@/modules/database-model/record-layout";
import { relatedData } from "@/modules/database-model/related-data";
import { computedCells } from "@/modules/database-model/database";
import { cellText } from "@/modules/shared/cell-text";
import { rollupNames } from "@/modules/database-model/cell-label";
import { isCellText } from "@/modules/database-model/empty-value";
import { sqlTimestampToIso } from "@/modules/shared/date-values";
import { visibleRows } from "@/modules/record-access/row-access";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { fileUrls } from "@/modules/database-model/file-cells";
import { cleanHtml, escaped, htmlJson } from "@/modules/document-model/document-server";
import { documentSchema } from "@/modules/document-model/document-schema";
import { whiteboardSnapshotItems } from "@/modules/whiteboards/whiteboard";
import { whiteboardSvg, prepareBoardSvg, type WhiteboardSvgContext } from "@/modules/whiteboards/whiteboard-svg";
import { ct } from "@/modules/platform/content-locale";
import { dashboardSummary } from "@/modules/document-model/dashboard-tiles";
import { readableRecords, inkPicture, notebookExportHtml, type InkPicture } from "@/modules/notebooks/ink-export";
import { markdownToHtml } from "./markdown-import";
import type { Identity, Page, Row, Field, Space } from "@/modules/shared/types";
import type { JsonValue } from "@/modules/shared/json-value";
import { filterAsync, mapAsync } from "@/modules/shared/each-async";
import { uploadSource } from "@/modules/platform/storage";
import { createHash, randomUUID } from "node:crypto";
import { isPlainView, splitViewSource, viewQuery, viewSource } from "@/modules/shared/image-view";
import { fileCredit } from "@/modules/files/file-credits";
import { imageFileId } from "@/modules/ui/page-appearance";
import type { CoverCredit } from "@/modules/ui/cover-credit";
import { exportPicture } from "@/modules/files/image-view-render";
import { expandQueryBlocks } from "@/modules/documents/query-block-export";
import { expandPageBlocks } from "@/modules/document-model/page-blocks-server";
import { expandPageEmbeds } from "@/modules/document-model/page-embed-export";
import { expandFlowletSnapshots } from "@/modules/flowlets/flowlet-snapshots";
import { metaFrontmatter } from "@/modules/documents/page-properties-server";
import { viewRowIds } from "@/modules/databases/view-rows";
import { PDF_MAX_RECORDS } from "@/modules/shared/print-options";
import { withLiveFileNames } from "@/modules/document-model/file-live-names-server";

export type ExportSelection = {
  pageId?: string;
  spaceId?: string;
  // Sub-pages of the page (a space always comes with everything).
  children?: boolean;
  // One record of a database instead of the whole database.
  rowId?: string;
  // Several records of a database, each a chapter of its own, in this
  // order (the server-side PDF, #1205): the given ones (a selection), or
  // those a view shows – its filters, sorts and search, on the server.
  rowIds?: string[];
  view?: { id: string; query?: string; searchIn?: string };
  // The tags and properties of document pages (and the cover of records),
  // for the formats that show them apart from the text (#1205).
  meta?: boolean;
  // How many pages one export may hold, and the format's name for the error.
  maxPages: number;
  format: string;
};
export type ExportPage = {
  page: Page;
  // A sub-space of the exported space (#1708) as a part of the document: a
  // heading above its pages, `page` stands in for it with the space's id.
  part?: boolean;
  // 0 for the root page or a top-level page of the space.
  depth: number;
  title: string;
  // The page's content as sanitised document HTML (databases as a table
  // with every record's document; whiteboards empty, see `svg`).
  html: string;
  // A whiteboard page as a picture; null when the board is empty.
  svg: string | null;
  // The cover image, as /api/files/<id>, when the person may see it.
  cover: string | null;
  // Who made a cover from the image library (#831, modules/ui/cover-credit.ts).
  coverCredit?: CoverCredit | null;
  // With `meta` (#1205): a record of a database (its id), the document
  // without the property table that `html` starts with, the properties as
  // name and text, and the page's tags.
  rowId?: string;
  body?: string;
  properties?: { name: string; value: string }[];
  tags?: string[];
  // With `meta`, a record's properties as data for PDF templates (#1206):
  // every readable property in the record page's order with its text and
  // its value (lib/pdf-template-data.ts), its running number and times.
  cells?: ExportCell[];
  number?: number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};
// A property as data: `value` is JSON – a number, text, ISO date, boolean,
// a list of options, people as names, related records as { id, title }
// as { id, title, database } (only those the person may read), files as
// { name, url }.
export type ExportCell = { id: string; name: string; type: string; text: string; value: unknown; isTitle?: boolean };
export type ExportFileInfo = { id: string; name: string; mime: string; ext: string };
export type ExportFile = ExportFileInfo & { bytes: Buffer };
export type ExportContent = {
  root: Page | null;
  space: Space | null;
  name: string;
  pages: ExportPage[];
  // The file behind /api/files/<id> (or such an address), null when the
  // person may not download it: `fileInfo` only checks, `file` also reads
  // it (once, kept for the export).
  fileInfo: (raw: string) => ExportFileInfo | null;
  file: (raw: string) => ExportFile | null;
  // A page the person may read, by its id or a #page= link; null otherwise.
  readable: (idOrUrl: string) => Page | null;
  // The link to a page in Flowplan.
  pageUrl: (id: string) => string;
  // A page's whiteboard picture, for embedded boards.
  boardSvg: (pageId: string) => string | null;
  // A drawing block of a document or a sheet of a notebook (modules/notebooks/ink-export.ts).
  ink: (pageId: string, attrs: { id?: unknown; height?: unknown; paper?: unknown }) => InkPicture | null;
};
// The lookups of an export as collectExportContent() answers them: from the
// database, so they may return a promise. The renderers (EPUB, PDF, Word)
// are synchronous: withExportLookups() gives them the answers.
type ExportLookups = Pick<ExportContent, "fileInfo" | "file" | "readable" | "boardSvg" | "ink">;
export type CollectedExport = Omit<ExportContent, keyof ExportLookups> & Awaitable<ExportLookups>;
export function withExportLookups<T>(content: CollectedExport, render: (content: ExportContent) => T): Promise<T> {
  const { fileInfo, file, readable, pageUrl, boardSvg, ink, ...data } = content;
  return withLookups(
    (pass) => ({
      fileInfo: pass.read(fileInfo), file: pass.read(file), readable: pass.read(readable),
      pageUrl: pass.sync(pageUrl), boardSvg: pass.read(boardSvg), ink: pass.read(ink),
    }),
    (lookups) => render({ ...data, ...lookups }),
  );
}
// Records chosen one by one or through a view (#1205).
export const MAX_CHOSEN_ROWS = PDF_MAX_RECORDS;
const MAX_FILE_BYTES = 25 * 1024 * 1024,
  MAX_TOTAL_BYTES = 100 * 1024 * 1024,
  MAX_ROWS = 5000;
export const recordWord = () => ct("Eintrag", "Record||database noun");
const unavailable = () => ct("Nicht verfügbar", "Not available");

const extensions = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
};
const isImageMime = (mime: string): mime is keyof typeof extensions => mime in extensions;
export const imageExtension = (mime: string) => isImageMime(mime) ? extensions[mime] : null;
export const fileId = (raw: string) => {
  const match = /^(?:https?:\/\/[^/]+)?\/api\/files\/([a-f0-9-]{36})(?:[?#].*)?$/i.exec(raw.trim());
  return match ? match[1] : null;
};

// Links an export keeps: web addresses, mail, and pages of Flowplan the
// person may read (as absolute addresses); files only when readable.
export function exportUrl(raw: string, readable: ExportContent["readable"], pageUrl: ExportContent["pageUrl"], file?: ExportContent["fileInfo"]) {
  const base = appUrl();
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  if (!["http:", "https:", "mailto:"].includes(url.protocol) || url.username || url.password) return null;
  if (url.origin === new URL(base).origin) {
    if (/^\/api\/files\/[a-f0-9-]{36}$/i.test(url.pathname)) return file && file(url.pathname) ? url.href : null;
    if (url.hash.startsWith("#page=")) {
      const id = new URLSearchParams(url.hash.slice(1)).get("page") || "";
      return readable(id) ? pageUrl(id) : null;
    }
  }
  return url.href;
}

// The sanitised HTML as a ProseMirror document, for the format walkers.
export function documentNode(html: string) {
  // Page link chips (#466) as the links they are.
  return linksFromChips(documentSchema().nodeFromJSON(htmlJson(cleanHtml(html) || "<p></p>")));
}

export async function collectExportContent(user: Identity, options: ExportSelection): Promise<CollectedExport> {
  return await transaction(async () => await collect(user, options));
}

async function collect(user: Identity, options: ExportSelection): Promise<CollectedExport> {
  let space: Space | null = null,
    root: Page | null = null;
  if (options.spaceId) {
    if (options.pageId || options.rowId) throw new HttpError(400, "Entweder eine Seite oder einen Bereich exportieren.");
    // Raw: the whole row as a Space (spaceRole(), and it goes to the exporters).
    space = await one<Space>("SELECT * FROM spaces WHERE id=? AND deleted_at IS NULL", options.spaceId) || null;
    if (!space) throw new HttpError(404, "Bereich nicht gefunden.");
    if (!(await spaceRole(user, space))) throw new HttpError(403, "Keine Berechtigung für diesen Bereich.");
    // Encrypted spaces leave only as the encrypted archive or decrypted in the browser.
    await requirePlaintextSpace(space);
  } else {
    if (!options.pageId) throw new HttpError(400, "Seite fehlt.");
    root = await requirePage(user, options.pageId);
    await requireUnlocked(user, root);
    await requirePlaintext(root);
  }
  if (options.rowId && (root?.kind !== "database" || options.children))
    throw new HttpError(400, "Nur ein Eintrag einer Datenbank.");
  if ((options.rowIds || options.view) && (root?.kind !== "database" || options.children || options.rowId))
    throw new HttpError(400, "Nur Einträge einer Datenbank.");
  // The records of a view, in its order, as this person sees them.
  const chosenRows = options.view ? await viewRowIds(user, root!.id, options.view.id, options.view.query, options.view.searchIn) : options.rowIds;
  if (chosenRows && chosenRows.length > MAX_CHOSEN_ROWS)
    throw new HttpError(413, `Bitte höchstens ${MAX_CHOSEN_ROWS.toLocaleString("de-DE")} Einträge je ${options.format}-Export auswählen.`);
  const workspaceId = space ? space.workspace_id : root!.workspace_id;
  const locked = await lockedPageIds(user, workspaceId);
  // A page of another workspace (an embedded board, a linked page) is
  // checked against the locks of its own workspace: its protected pages,
  // PIN journals and encrypted spaces stay out of this export too.
  const lockSets = new Map<string, Promise<Set<string>>>([[workspaceId, Promise.resolve(locked)]]);
  const isLocked = async (page: Pick<Page, "id" | "workspace_id">) => {
    if (!lockSets.has(page.workspace_id)) lockSets.set(page.workspace_id, lockedPageIds(user, page.workspace_id));
    return (await lockSets.get(page.workspace_id)!).has(page.id);
  };
  // Raw: whole rows as Pages (pageRole(), and they go to the exporters).
  const visible = await filterAsync(await all<Page>(
    "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND synced=0 ORDER BY position,id",
    workspaceId,
  ), async (page) => !locked.has(page.id) && await pageRole(user, page));
  // Depth first, in the order of the page tree.
  type Chosen = { page: Page; depth: number; part?: boolean; encrypted?: boolean };
  let selected: Chosen[] = [];
  // The sub-spaces that come along, each checked on its own.
  const subspaces = space ? await exportedSubspaces(user, space) : [];
  const seen = new Set<string>();
  const walk = (page: Page, depth: number) => {
    if (seen.has(page.id)) return;
    seen.add(page.id);
    selected.push({ page, depth });
    if (seen.size > options.maxPages)
      throw new HttpError(
        413,
        subspaces.length
          ? `Der Bereich hat mit seinen Unterbereichen mehr als ${options.maxPages} Seiten, zu viele für einen ${options.format}-Export. Bitte exportiere die Unterbereiche einzeln oder den Bereich als Markdown.`
          : `Bitte höchstens ${options.maxPages} Seiten je ${options.format}-Export auswählen.`,
      );
    if (options.children || space)
      for (const child of visible) if (child.parent_id === page.id) walk(child, depth + 1);
  };
  // As in the sidebar: a space's own pages, then its sub-spaces with theirs
  // one level deeper. A sub-space without anything to read is left out.
  const walkSpace = (spaceId: string, depth: number) => {
    for (const page of visible) if (page.space_id === spaceId && !page.parent_id) walk(page, depth);
    for (const { space: sub, parentId, encrypted } of subspaces) {
      if (parentId !== spaceId) continue;
      const before = selected;
      selected = [];
      if (!encrypted) walkSpace(sub.id, depth + 1);
      if (selected.length || encrypted) before.push({ page: partPage(sub), depth, part: true, encrypted }, ...selected);
      selected = before;
    }
  };
  if (space) walkSpace(space.id, 0);
  else walk(root!, 0);
  const pageCache = new Map<string, Page | null>();
  const readable = async (idOrUrl: string) => {
    let id = idOrUrl;
    if (!/^[a-f0-9-]{36}$/i.test(id)) {
      try {
        const url = new URL(idOrUrl, appUrl());
        // Only Flowplan's own page links, not a #page= on another site.
        id =
          url.origin === new URL(appUrl()).origin && url.hash.startsWith("#page=")
            ? new URLSearchParams(url.hash.slice(1)).get("page") || ""
            : "";
      } catch {
        id = "";
      }
    }
    if (!id) return null;
    if (!pageCache.has(id)) {
      let page: Page | null = null;
      try {
        page = await requirePage(user, id);
        if (await isLocked(page)) page = null;
      } catch {}
      pageCache.set(id, page);
    }
    return pageCache.get(id)!;
  };
  const pageUrl = (id: string) => `${appUrl().replace(/\/$/, "")}/#page=${id}`;
  // A file comes along only if the person could download it: its page is
  // readable and unlocked, and it does not belong to a private record.
  const hiddenFiles = new Map<string, Set<string>>();
  const infos = new Map<string, Promise<ExportFileInfo | null>>();
  const files = new Map<string, ExportFile | null>();
  let total = 0;
  // Once per file, also when asked for it several times at once.
  const fileInfo = async (raw: string) => {
    const id = fileId(raw);
    if (!id) return null;
    if (!infos.has(id)) infos.set(id, lookUpFile(id));
    return await infos.get(id)!;
  };
  const lookUpFile = async (id: string): Promise<ExportFileInfo | null> => {
    const f = filesTable;
    const [row] = await orm.select({ id: f.id, page_id: f.page_id, name: f.name, mime: f.mime }).from(f).where(eq(f.id, id)).limit(1);
    const owner = row?.page_id ? await readable(row.page_id) : null;
    if (!row || !owner) return null;
    try {
      await requireUnlocked(user, owner);
    } catch {
      return null;
    }
    if (!hiddenFiles.has(owner.id)) hiddenFiles.set(owner.id, await hiddenFileIds(user, owner));
    if (hiddenFiles.get(owner.id)!.has(row.id)) return null;
    const mime = String(row.mime || "application/octet-stream");
    return { id: row.id, name: row.name ?? row.id, mime, ext: imageExtension(mime) || "bin" };
  };
  // A picture as shown (#804): cropped and turned as its address says, or
  // upright when only its EXIF orientation turns it – drawn once per
  // export, the stored file stays as it is (modules/files/image-view-render.ts).
  // The renderers ask for several addresses of one file at once (a cover
  // and a picture with different views): each file is read once.
  const drawn = new Map<string, Promise<ExportFile | null>>();
  const reading = new Map<string, Promise<ExportFile | null>>();
  const file = async (raw: string): Promise<ExportFile | null> => {
    const id = fileId(raw);
    if (!id) return null;
    if (!reading.has(id)) reading.set(id, storedFile(raw));
    const original = await reading.get(id)!;
    if (!original || !imageExtension(original.mime)) return original;
    const view = splitViewSource(raw).view;
    const key = `${original.id}?${viewQuery(view)}`;
    if (!drawn.has(key))
      drawn.set(
        key,
        exportPicture(original.bytes, original.mime, view).then((picture) => {
          if (!picture) return original;
          const suffix = isPlainView(view) ? "" : `-${createHash("sha256").update(viewQuery(view)).digest("hex").slice(0, 8)}`;
          const ext = imageExtension(picture.mime)!;
          return { id: `${original.id}${suffix}`, name: original.name.replace(/\.[a-z0-9]{2,5}$/i, "") + (suffix ? "-view" : "") + `.${ext}`, mime: picture.mime, ext, bytes: picture.bytes };
        }),
      );
    return await drawn.get(key)!;
  };
  const storedFile = async (raw: string) => {
    const info = await fileInfo(raw);
    if (!info) return null;
    if (files.has(info.id)) return files.get(info.id)!;
    files.set(info.id, null);
    const source = (await uploadSource(info.id));
    let size: number;
    try {
      const stat = statSync(source);
      if (!stat.isFile()) throw Error();
      size = stat.size;
    } catch {
      throw new HttpError(409, "Eine referenzierte Datei fehlt. Bitte den Anhang prüfen und den Export erneut starten.");
    }
    if (size > MAX_FILE_BYTES) return null;
    total += size;
    if (total > MAX_TOTAL_BYTES) throw new HttpError(413, "Anhänge überschreiten 100 MB.");
    const result: ExportFile = { ...info, bytes: readFileSync(source) };
    files.set(info.id, result);
    return result;
  };
  // A picture of a Flowlet's still picture: a file only this export knows.
  const snapshotFile = (bytes: Buffer, mime: string) => {
    total += bytes.length;
    if (total > MAX_TOTAL_BYTES) throw new HttpError(413, "Anhänge überschreiten 100 MB.");
    const id = randomUUID(),
      ext = imageExtension(mime)!;
    const info = { id, name: `flowlet-${id.slice(0, 8)}.${ext}`, mime, ext };
    infos.set(id, Promise.resolve(info));
    files.set(id, { ...info, bytes });
    return `/api/files/${id}`;
  };
  const boards = new Map<string, string | null>();
  const boardSvg = async (pageId: string) => {
    const page = await readable(pageId);
    if (!page || page.kind !== "whiteboard") return null;
    if (!boards.has(page.id)) {
      const items = await whiteboardSnapshotItems(page);
      boards.set(
        page.id,
        await withLookups<WhiteboardSvgContext, ReturnType<typeof whiteboardSvg>>(
          prepareBoardSvg({
            // Pictures on the board go along as data: the SVG is one file.
            image: async (src) => {
              const picture = await file(src);
              return picture && imageExtension(picture.mime)
                ? `data:${picture.mime};base64,${picture.bytes.toString("base64")}`
                : /^https?:\/\//.test(src)
                  ? src
                  : null;
            },
            page: async (id) => {
              const target = await readable(id);
              return target ? { title: target.title, kind: target.kind, icon: target.icon } : null;
            },
            record: async (databaseId, rowId) => {
              const db = await readable(databaseId);
              if (!db || db.kind !== "database") return null;
              const row = (await visibleRows(user, db, await rows(db.id))).find((r) => r.id === rowId);
              if (!row) return null;
              const fields = (await database(db.id)).fields;
              return { title: cellText(row.cells[fields[0]?.id || "title"]) || recordWord(), database: db.title, icon: row.icon };
            },
            label: ct,
          }),
          (lookups) => whiteboardSvg(items, lookups, page.title),
        ),
      );
    }
    return boards.get(page.id)!;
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
  let rowCount = 0;
  const queryMemo = new Map();
  // Live embeds (#809) as the embedded content at export time, then query
  // blocks (#808) as their results.
  const embedMemo = new Map();
  // Blocks that name a renamed file show its current name (#1143), for the
  // files this person may take along.
  // Flowlets as their still pictures (#1318), whose images join the export
  // as files of its own.
  const still = async (host: Page, html: string, rowId?: string) => await expandFlowletSnapshots(html, { page: host, rowId }, snapshotFile);
  const embedded = async (pageId: string, html: string) => {
    const source = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
    return source ? await still(source, html) : html;
  };
  const expand = async (host: Page, html: string, rowId?: string) =>
    await withLiveFileNames(await expandQueryBlocks(user, host, await expandPageEmbeds(user, host.id, await still(host, html, rowId), embedMemo, [host.id], embedded), queryMemo), {
      workspaceId,
      readable: async (id) => !!(await fileInfo(`/api/files/${id}`)),
    });
  let name = space ? space.name : root!.title;
  // Tags and properties of a document page (#1205), as text.
  const pageMeta = async (page: Page) => {
    if (!options.meta) return {};
    const front = await metaFrontmatter(page.id, (uid) => members.get(uid));
    const tags = Array.isArray(front.tags) ? front.tags.map(String) : [];
    const properties = Object.entries(front)
      .filter(([key]) => key !== "tags")
      .map(([key, value]) => ({ name: key, value: Array.isArray(value) ? value.join(", ") : value === true ? ct("Ja", "Yes") : value === false ? ct("Nein", "No") : String(value) }));
    return { tags, properties };
  };
  const pages = (await mapAsync(selected, async ({ page, depth, part, encrypted }): Promise<ExportPage | ExportPage[]> => {
    if (part)
      return {
        page,
        depth,
        part,
        title: page.title,
        html: encrypted ? `<p><em>${escaped(ct("Dieser Unterbereich ist Ende-zu-Ende verschlüsselt und nicht in diesem Export.", "This sub-space is end-to-end encrypted and not in this export."))}</em></p>` : "",
        svg: null,
        cover: null,
      };
    // A cropped or turned cover (#804) as the address the server draws.
    const cover = page.cover.startsWith("/api/files/") && await fileInfo(page.cover) ? viewSource(page.cover, splitViewSource(page.cover).view, "?") : null;
    if (page.kind === "whiteboard") return { page, depth, title: page.title, html: "", svg: await boardSvg(page.id), cover };
    if (page.kind === "dashboard")
      return {
        page,
        depth,
        title: page.title,
        html: (await dashboardSummary(user, page))
          .map((t) => `<h2>${escaped(t.title)}</h2>` + (t.text ? markdownToHtml(t.text) : `<p><em>${escaped(t.source ? `${t.kind} · ${t.source}` : t.kind)}</em></p>`))
          .join(""),
        svg: null,
        cover,
      };
    // A folder (#1658): its files as links.
    if (page.kind === "folder") return { page, depth, title: page.title, html: await folderExportHtml(page.id, ct("Dieser Ordner ist leer.", "This folder is empty.")), svg: null, cover };
    // A notebook: its sheets as pictures (drawing blocks the exporters draw).
    if (page.kind === "notebook") return { page, depth, title: page.title, html: await notebookExportHtml(page), svg: null, cover };
    // Query blocks (#808) as their results for this person, at export time.
    if (page.kind === "document" || page.kind === "journal" || page.kind === "workflow")
      return { page, depth, title: page.title, html: await expandPageBlocks(user, page, await expand(page, (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, page.id)).limit(1))[0]?.html || "")), svg: null, cover, ...(await pageMeta(page)) };
    // A database: its records as a table, then every record's document.
    // Properties hidden from this person are left out (modules/record-access/field-access.ts).
    const schema = await readableDatabase(user, page, await database(page.id)),
      fields = schema.fields,
      related = await relatedData(user, page),
      readableRecords = await visibleRows(user, page, await rows(page.id));
    // Only the chosen records, in the chosen order; records the person
    // may not see are left out (also when named).
    const byId = new Map(readableRecords.map((row) => [row.id, row]));
    const visibleRecords = options.rowId
      ? readableRecords.filter((row) => row.id === options.rowId)
      : chosenRows && page.id === root?.id
        ? [...new Set(chosenRows)].flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
        : readableRecords;
    if (options.rowId && !visibleRecords.length) throw new HttpError(404, "Datensatz fehlt.");
    rowCount += visibleRecords.length;
    if (rowCount > MAX_ROWS) throw new HttpError(413, `Bitte höchstens ${MAX_ROWS.toLocaleString("de-DE")} Datensätze je ${options.format}-Export auswählen.`);
    const records = await mapAsync(visibleRecords, async (row) => {
      const computed = computedCells(row, fields, related.related, related.relatedSchemas);
      const title = cellText(computed[fields[0].id]) || recordWord();
      const values = await mapAsync(fields, async (field) => await propertyText(computed[field.id], field, related, members, fields));
      const data = options.meta ? await mapAsync(fields, async (field, index) => ({ id: field.id, name: field.name, type: field.type, text: values[index], value: await propertyValue(computed[field.id], field, related, members), isTitle: index === 0 })) : [];
      const content =
        (await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, row.id)).limit(1))[0]?.html ?? row.content ?? "";
      const body = content.trimStart().startsWith("<") ? await expandPageBlocks(user, page, await expand(page, content, row.id)) : content ? `<p>${escaped(content)}</p>` : "";
      return { row, title, values, data, body };
    });
    const cell = (text: string) => escaped(text).replace(/\n/g, "<br>");
    let html = "";
    // A record as a page: its properties as a table, then its document.
    const recordPage = async (record: (typeof records)[number]): Promise<ExportPage> => {
      // The properties in the record page's order (#305).
      const listed = orderRecordFields(fields.map((field, index) => ({ id: field.id, name: field.name, value: record.values[index] })), schema.recordLayout?.order);
      const html =
        `<table><tr><th>${escaped(ct("Eigenschaft", "Property"))}</th><th>${escaped(ct("Wert", "Value"))}</th></tr>` +
        listed.map((field) => `<tr><td>${cell(field.name)}</td><td>${cell(field.value)}</td></tr>`).join("") +
        `</table>` +
        record.body;
      if (!options.meta) return { page, depth, title: record.title, html, svg: null, cover };
      // The record's own cover (#1205), when the person may see the file.
      const own = String(record.row.cover || "");
      const rowCover = own.startsWith("/api/files/") && (await fileInfo(own)) ? viewSource(own, splitViewSource(own).view, "?") : null;
      return {
        page,
        depth,
        title: record.title,
        html,
        svg: null,
        cover: rowCover,
        rowId: record.row.id,
        body: record.body,
        properties: listed.filter((field) => field.id !== fields[0]?.id).map((field) => ({ name: field.name, value: field.value })),
        cells: listed.map((field) => record.data.find((cell) => cell.id === field.id)!).filter(Boolean),
        number: record.row.number ?? null,
        createdAt: sqlTimestampToIso(record.row.created_at),
        updatedAt: sqlTimestampToIso(record.row.updated_at),
      };
    };
    if (options.rowId) {
      name = records[0].title;
      return await recordPage(records[0]);
    }
    if (chosenRows && page.id === root?.id) return await mapAsync(records, recordPage);
    html =
      `<table><tr>${fields.map((field) => `<th>${cell(field.name)}</th>`).join("")}</tr>` +
      records.map((record) => `<tr>${record.values.map((value) => `<td>${cell(value)}</td>`).join("")}</tr>`).join("") +
      `</table>`;
    for (const record of records) if (record.body) html += `<h2>${escaped(record.title)}</h2>${record.body}`;
    return { page, depth, title: page.title, html, svg: null, cover };
  })).flat();
  // Covers from the image library (#831) keep their attribution.
  for (const entry of pages) if (entry.cover) entry.coverCredit = await fileCredit(imageFileId(entry.rowId ? entry.cover : entry.page.cover));
  const ink = async (pageId: string, attrs: { id?: unknown; height?: unknown; paper?: unknown }) => {
    const page = await readable(pageId);
    return page && !(await isLocked(page)) ? (await inkPicture(page, attrs, page.kind === "database" ? readableRecords(user, page) : {})) : null;
  };
  return { root, space, name, pages, fileInfo, file, readable, pageUrl, boardSvg, ink };
}

// A sub-space as the heading of its part: an empty document with its name.
const partPage = (space: Space): Page => ({
  id: space.id,
  workspace_id: space.workspace_id,
  space_id: space.id,
  parent_id: null,
  title: space.name,
  icon: space.icon,
  cover: "",
  kind: "document",
  position: 0,
  deleted_at: null,
  created_by: space.owner_id,
  updated_at: "",
  locked: 0,
  public_token: null,
  full_width: 0,
  font: "",
});

// A property as data (#1206): what propertyText() shows, as JSON values.
async function propertyValue(
  value: Row["cells"][string],
  field: Field,
  data: { related: Record<string, Row[]>; relatedSchemas: Record<string, Field[]> },
  members: Map<string, string>,
): Promise<JsonValue> {
  const values = Array.isArray(value) ? value : value === null || value === undefined || value === "" ? [] : [value];
  if (value === "#ACCESS") return null;
  if (field.type === "relation") {
    const target = field.relationPage || "",
      available = data.related[target],
      titleField = data.relatedSchemas[target]?.[0]?.id || "title";
    if (!available) return [];
    return values
      .map((id) => available.find((row) => row.id === String(id)))
      .filter((row): row is Row => !!row)
      .map((row) => ({ id: row.id, title: cellText(row.cells[titleField]) || recordWord(), database: target }));
  }
  if (["person", "created_by", "updated_by"].includes(field.type)) return values.map((id) => members.get(String(id))).filter((name): name is string => !!name);
  if (field.type === "files")
    return await mapAsync(fileUrls(value), async (raw) => {
      const id = fileId(raw);
      const file = id ? (await orm.select({ name: filesTable.name }).from(filesTable).where(eq(filesTable.id, id)).limit(1))[0] : null;
      return { name: id ? file?.name || "" : raw, url: raw };
    });
  if (field.type === "checkbox") return !!value;
  if (field.type === "created_at" || field.type === "updated_at") return isCellText(value) ? sqlTimestampToIso(value) : null;
  if (field.type === "multiselect") return values.map(String);
  if (field.type === "checklist") return values.map((item) => ({ text: String(item?.text || ""), done: !!item?.done }));
  if (value === undefined) return null;
  // Numbers, texts, dates, selects, formulas and rollups as computed – only
  // plain JSON.
  return JSON.parse(JSON.stringify(value ?? null));
}

// A property as plain text, like the Markdown export shows it.
async function propertyText(
  value: Row["cells"][string],
  field: Field,
  data: { related: Record<string, Row[]>; relatedSchemas: Record<string, Field[]> },
  members: Map<string, string>,
  fields: Field[] = [],
) {
  const names = rollupNames(field, value, { fields, related: data.related, schemas: data.relatedSchemas, members: [...members].map(([id, name]) => ({ id, name })), t: ct });
  if (names !== null) return names;
  const values = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
  if (field.type === "relation") {
    const target = field.relationPage || "",
      available = data.related[target],
      titleField = data.relatedSchemas[target]?.[0]?.id || "title";
    if (!available) return unavailable();
    return values
      .map((id) => available.find((row) => row.id === String(id)))
      .filter((row): row is Row => !!row)
      .map((row) => cellText(row.cells[titleField]) || recordWord())
      .join(", ");
  }
  if (["person", "created_by", "updated_by"].includes(field.type)) return values.map((id) => members.get(String(id)) || unavailable()).join(", ");
  if (field.type === "files")
    return (await mapAsync(fileUrls(value), async (raw) => {
        const id = fileId(raw);
        const file = id ? (await orm.select({ name: filesTable.name }).from(filesTable).where(eq(filesTable.id, id)).limit(1))[0] : null;
        return id ? file?.name || ct("Datei nicht verfügbar", "File not available") : raw;
      }))
      .join(", ");
  if (field.type === "checkbox") return value ? ct("Ja", "Yes") : ct("Nein", "No");
  // Created and edited time as ISO 8601 instants, like dates with time.
  if (field.type === "created_at" || field.type === "updated_at") return cellText(sqlTimestampToIso(value));
  if (field.type === "checklist")
    return values.map((item) => `${item?.done ? "☑" : "☐"} ${item?.text || ""}`).join("\n");
  if (value === "#ACCESS") return unavailable();
  return cellText(value);
}
