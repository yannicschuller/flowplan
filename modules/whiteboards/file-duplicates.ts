// Duplicates in the media library (#947). Exact duplicates are files with
// the same content hash (files.sha256, modules/files/file-hashes.ts); "maybe the
// same" are files with the same name and size whose hashes differ or are
// not known yet – shown apart, never merged.
//
// "Zusammenführen" (files.merge) keeps one file of an exact group (the
// oldest, or the one chosen) and points every reference to the others at
// it – documents and record documents (as an edit, open editors follow),
// records (properties, icons, covers, texts), records in the trash,
// comments, whiteboards (also private mode), notebooks, page icons and
// covers, page properties, database settings, dashboards and the
// workspace's own settings (modules/workspaces/file-usage.ts finds them) – then moves the
// others to the file trash (modules/files/file-trash.ts), from where they can be
// restored. The kept file is linked to every page that showed one of the
// others (modules/files/file-links.ts), so whoever could see it there still can, and
// nobody else. Only for those who may edit every page involved (the pages
// the files belong to and the pages that use them; the workspace's own
// settings need its owner); otherwise the group says which pages block it.
//
// Annotations (ink on a PDF, file_ink) belong to the file and would go to
// the trash with it: of a group with one annotated file, that file stays
// (the default, and no other may be chosen); a group with two or more
// annotated files is never merged (`blocked: "annotations"`, also refused
// by files.merge) – a file can still be deleted by hand.
//
// Files of a folder (#1658) are the folder's content: none is ever merged
// away. One file in a folder is the file that stays; a group with two or
// more of them (or one and an annotated file elsewhere) is `blocked:
// "folders"`.
import * as Y from "yjs";
import { isCellText } from "@/modules/database-model/empty-value";
import { z } from "zod";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { all, audit, nowText, one, run, sql, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { fileInkTable } from "@/modules/platform/db-schema/file-ink";
import { filesTable } from "@/modules/platform/db-schema/files";
import { whiteboardPrivateTable } from "@/modules/platform/db-schema/whiteboard-private";
import { whiteboardPrivatePartsTable } from "@/modules/platform/db-schema/whiteboard-private-parts";
import { whiteboardsTable } from "@/modules/platform/db-schema/whiteboards";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { HttpError } from "@/modules/platform/http-error";
import { memberRole, pageRole, requireMember } from "@/modules/workspaces/permissions";
import { deleteBlockedFor, mediaEntries, type MediaItem, type MediaKind } from "@/modules/files/media-library";
import type { DuplicateGroup, MergeBlocker } from "@/modules/files/duplicate-types";
import { fileUses } from "@/modules/workspaces/file-usage";
import { hashPendingFiles } from "@/modules/files/file-hashes";
import { linkFile } from "@/modules/files/file-links";
import { moveFileToTrash } from "@/modules/files/file-trash";
import { rewriteDocument, rewriteReferences } from "@/modules/document-model/document-rewrite";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { inPinJournal, journalLocked, SHIELDED_FILE, shieldsCover } from "@/modules/page-locks/page-locks";
import { inkItemCount, parseInk } from "@/modules/shared/ink/model";
import type { Identity, Page } from "@/modules/shared/types";

const uuid = z.string().uuid();
export const MERGE_MAX = 100;

// Files with annotations: non-empty ink on the PDF (file_ink,
// modules/pdf/ink-store.ts – also the PDFs attached to a notebook, annotated in the
// same viewer). A notebook sheet's ink over an imported PDF page belongs to
// the sheet (page_ink), not to the file: it stays when the sheet's
// background is pointed at the kept file.
export async function annotatedFiles(ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = await orm.select({ file_id: fileInkTable.file_id, data: fileInkTable.data }).from(fileInkTable).where(inArray(fileInkTable.file_id, chunk));
    for (const row of rows) if (inkItemCount(parseInk(row.data)) > 0) out.add(row.file_id);
  }
  return out;
}

// Hashes missing files of the workspace first, for at most `budgetMs`
// (the background worker does the rest).
async function hashSome(workspaceId: string, budgetMs: number) {
  const start = Date.now();
  while (Date.now() - start < budgetMs && (await hashPendingFiles(10, workspaceId))) {}
}

const time = (item: MediaItem) => item.created_at || "";
const byAge = (a: MediaItem, b: MediaItem) => time(a).localeCompare(time(b));

// Exact duplicates and those that may be the same, among the files this
// person sees in the media library (same type and name filter), with
// whether they may merge each exact group.
export async function duplicateGroups(
  user: Identity,
  workspaceId: string,
  options: { kind?: MediaKind; query?: string; budgetMs?: number } = {},
) {
  await requireMember(user, workspaceId);
  await hashSome(workspaceId, options.budgetMs ?? 2000);
  const entries = (await mediaEntries(user, workspaceId, { kind: options.kind, query: options.query })).filter((e) => !e.encrypted);
  const byHash = Map.groupBy(entries, (e) => e.sha256 || "");
  const byName = Map.groupBy(entries, (e) => `${e.name.toLocaleLowerCase()}\u0000${e.size}`);
  const exactGroups = [...byHash].filter(([hash, list]) => hash && list.length > 1);
  // Same name and size, unless every one of them has the same known hash.
  const maybeGroups = [...byName.entries()].filter(
    ([, list]) => list.length > 1 && !(list[0].sha256 && list.every((e) => e.sha256 === list[0].sha256)),
  );
  const strip = (list: typeof entries): MediaItem[] =>
    // mediaEntries lists newest first (created_at, then the upload order
    // for files of the same second): reversed and sorted stably, the
    // oldest is first – not whichever random id sorts first.
    list.map(({ page: _page, sha256: _sha, encrypted: _enc, ...item }) => item).reverse().sort(byAge);
  const exactIds = exactGroups.flatMap(([, list]) => list.map((e) => e.id));
  const uses = await fileUses(workspaceId, exactIds);
  const annotated = await annotatedFiles(exactIds);
  const exact: DuplicateGroup[] = [];
  for (const [hash, list] of exactGroups) {
    const files = strip(list);
    const blockers = await mergeBlockers(user, workspaceId, files.map((f) => ({ id: f.id, page_id: f.pageId })), uses);
    const marked = files.filter((f) => annotated.has(f.id));
    // The files that may not go: annotated ones and those of folders.
    const fixed = files.filter((f) => f.folder || annotated.has(f.id));
    const group: DuplicateGroup = { key: hash, files, canMerge: !blockers.length, blockers, keepId: (fixed[0] || files[0]).id };
    if (marked.length) group.annotated = marked.map((f) => f.id);
    if (marked.length > 1) Object.assign(group, { canMerge: false, blocked: "annotations" }, await annotationPages(user, marked, uses));
    else if (fixed.length > 1) Object.assign(group, { canMerge: false, blocked: "folders" });
    exact.push(group);
  }
  const maybe: DuplicateGroup[] = maybeGroups.map(([key, list]) => ({ key, files: strip(list) }));
  // Newest groups first, as the library lists files.
  const newest = (g: DuplicateGroup) => g.files[g.files.length - 1].created_at || "";
  exact.sort((a, b) => newest(b).localeCompare(newest(a)));
  maybe.sort((a, b) => newest(b).localeCompare(newest(a)));
  return {
    exact,
    maybe,
    // Files beyond the first of each exact group: what merging would save.
    duplicates: exact.reduce((n, g) => n + g.files.length - 1, 0),
    bytes: exact.reduce((n, g) => n + (g.files.length - 1) * g.files[0].size, 0),
    maybeCount: maybe.reduce((n, g) => n + g.files.length - 1, 0),
  };
}

// The pages that show the annotated files: their own pages and the pages
// using them; named only where this person may read them.
async function annotationPages(user: Identity, files: MediaItem[], uses: Map<string, Set<string | null>>) {
  const ids = new Set<string>();
  for (const file of files) {
    ids.add(file.pageId);
    for (const pageId of uses.get(file.id.toLowerCase()) || []) if (pageId) ids.add(pageId);
  }
  const pages: { pageId: string; title: string }[] = [];
  let hidden = 0;
  for (const pageId of [...ids].sort()) {
    // Raw: read as a Page.
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
    if (!page) continue;
    if (await pageRole(user, page)) pages.push({ pageId: page.id, title: page.title });
    else hidden++;
  }
  pages.sort((a, b) => a.title.localeCompare(b.title));
  return { annotationPages: pages, annotationPagesHidden: hidden };
}

// What keeps this person from merging the files: every page involved (the
// files' own pages and every page using one of them) must be editable by
// them, the workspace's own settings need its owner.
async function mergeBlockers(
  user: Identity,
  workspaceId: string,
  files: { id: string; page_id: string }[],
  uses: Map<string, Set<string | null>>,
): Promise<MergeBlocker[]> {
  const pages = new Set<string>(),
    blockers: MergeBlocker[] = [];
  let settings = false;
  for (const file of files) {
    pages.add(file.page_id);
    for (const pageId of uses.get(file.id.toLowerCase()) || []) {
      if (pageId) pages.add(pageId);
      else settings = true;
    }
  }
  if (settings && (await memberRole(user, workspaceId)) !== "owner") blockers.push({ reason: "workspace" });
  let unreadable = 0;
  for (const pageId of [...pages].sort()) {
    // Raw: read as a Page.
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
    if (!page) continue;
    if (!(await pageRole(user, page))) {
      unreadable++;
      continue;
    }
    // A page in the trash may come back: it needs the same right, as if it
    // were not in the trash.
    // Behind a journal PIN or a protection the person has not opened
    // (#950): its content is not rewritten unseen.
    const blocked = (await journalLocked(user, page)) ? "locked" : await deleteBlockedFor(user, { ...page, deleted_at: null });
    if (blocked) blockers.push({ pageId: page.id, title: page.title, reason: blocked });
  }
  // Pages the person may not read are only counted, never named.
  for (let i = 0; i < unreadable; i++) blockers.push({ reason: "unreadable" });
  return blockers;
}

// Text columns that hold file references, per page (see modules/workspaces/file-usage.ts).
const PAGE_COLUMNS: [table: string, columns: string[], where: string][] = [
  ["pages", ["icon", "cover"], "id=?"],
  ["rows", ["cells", "icon", "cover", "content"], "page_id=?"],
  ["row_trash", ["payload"], "page_id=?"],
  ["comments", ["body", "rich_body"], "page_id=?"],
  ["inline_messages", ["body", "rich_body"], "thread_id IN (SELECT id FROM inline_threads WHERE page_id=?)"],
  ["notebook_sheets", ["background", "paper"], "page_id=?"],
  ["notebook_recordings", ["file_id"], "page_id=?"],
  ["notebooks", ["paper"], "page_id=?"],
  ["page_ink", ["data"], "page_id=?"],
  ["notebook_sheet_trash", ["sheet"], "page_id=?"],
  ["page_property_values", ["value"], "page_id=?"],
  ["databases", ["fields", "views"], "page_id=?"],
  ["dashboards", ["tiles"], "page_id=?"],
];
const WORKSPACE_COLUMNS: [table: string, column: string, where: string][] = [
  ["home_layouts", "layout", "workspace_id=?"],
  ["home_defaults", "layout", "workspace_id=?"],
  ["workspaces", "icon", "id=?"],
];

// Raw: the table and column are names from the lists above, and
// sql.instr is dialect SQL.
async function replaceIn(table: string, column: string, where: string, key: string, from: string, to: string) {
  try {
    await run(`UPDATE ${table} SET ${column}=REPLACE(${column},?,?) WHERE ${where} AND ${sql.instr(column, "?")}>0`, from, to, key, from);
  } catch (error) {
    // A table of an optional feature that is missing: nothing to change.
    const message = (z.util.isObject(error) || Array.isArray(error) || error instanceof Function) && "message" in error ? error.message : undefined;
    if (!/no such table|does not exist/i.test(String(message))) throw error;
  }
}

// A whiteboard's items: every string (also inside objects such as link
// cards and previews) with `from` gets `to`, as an edit open boards sync.
async function rewriteBoard(page: Page, from: string, to: string) {
  const [stored] = await orm.select({ state: whiteboardsTable.state }).from(whiteboardsTable).where(eq(whiteboardsTable.page_id, page.id)).for("update");
  if (!stored?.state) return;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, stored.state);
    const vector = Y.encodeStateVector(doc);
    doc.transact(() => {
      doc.getMap<Y.Map<unknown>>("items").forEach((map) => {
        if (!(map instanceof Y.Map)) return;
        const snapshot = [...map.entries()];
        for (const [key, value] of snapshot) {
          if (value instanceof Y.AbstractType || value === null || value === undefined) continue;
          const isText = isCellText(value);
          const text = isText ? value : JSON.stringify(value);
          if (!text.includes(from)) continue;
          const next = text.split(from).join(to);
          map.set(key, isText ? next : JSON.parse(next));
        }
      });
    });
    if (Y.encodeStateAsUpdate(doc, vector).length <= 2) return;
    const { whiteboardItems, whiteboardSummary, boardChanged } = await import("./whiteboard");
    await orm.update(whiteboardsTable).set({ state: Y.encodeStateAsUpdate(doc), updated_at: nowText() }).where(eq(whiteboardsTable.page_id, page.id));
    await orm.update(documentsTable).set({ html: whiteboardSummary(whiteboardItems(doc)) }).where(eq(documentsTable.page_id, page.id));
    boardChanged(page.id);
  } finally {
    doc.destroy();
  }
}

// Private parts of a whiteboard (private mode): ids are ASCII of the same
// length, so the bytes are swapped in place in the stored update.
async function rewritePrivateBoards(page: Page, from: string, to: string) {
  const x = whiteboardPrivatePartsTable,
    w = whiteboardPrivateTable;
  const parts = await orm
    .select({ session_id: x.session_id, user_id: x.user_id, state: x.state })
    .from(x)
    .innerJoin(w, eq(w.id, x.session_id))
    .where(and(eq(w.page_id, page.id), isNotNull(x.state)))
    .catch(() => []);
  const needle = Buffer.from(from, "latin1"),
    swap = Buffer.from(to, "latin1");
  for (const part of parts) {
    const bytes = Buffer.from(part.state!);
    let at = bytes.indexOf(needle);
    if (at < 0) continue;
    for (; at >= 0; at = bytes.indexOf(needle, at + swap.length)) swap.copy(bytes, at);
    await orm.update(x).set({ state: bytes }).where(and(eq(x.session_id, part.session_id), eq(x.user_id, part.user_id)));
  }
}

// Every reference to file `from` on the page becomes one to `to`. Returns
// what to run once the transaction committed (open editors).
// Raw here: the documents and record documents reads (sql.instr is dialect SQL).
export async function rewritePageFile(user: Identity, page: Page, from: string, to: string): Promise<(() => void)[]> {
  const after: (() => void)[] = [];
  const swap = (value: string) => (value.includes(from) ? value.split(from).join(to) : value);
  if (page.kind === "whiteboard") {
    await rewriteBoard(page, from, to);
    await rewritePrivateBoards(page, from, to);
  } else if (await one(`SELECT 1 FROM documents WHERE page_id=? AND ${sql.instr("html", "?")}>0`, page.id, from)) {
    const change = await rewriteDocument(page.id, null, user.id, (doc) => rewriteReferences(doc, swap), { touch: false });
    if (change) after.push(change.publish);
  }
  for (const doc of await all<{ row_id: string }>(
    `SELECT d.row_id FROM row_documents d JOIN rows r ON r.id=d.row_id WHERE r.page_id=? AND ${sql.instr("d.html", "?")}>0`,
    page.id,
    from,
  )) {
    const change = await rewriteDocument(page.id, doc.row_id, user.id, (d) => rewriteReferences(d, swap), { touch: false });
    if (change) after.push(change.publish);
  }
  for (const [table, columns, where] of PAGE_COLUMNS) for (const column of columns) await replaceIn(table, column, where, page.id, from, to);
  return after;
}

// files.merge: see above. `fileIds` is the whole group, `keepId` one of them.
export async function mergeFiles(user: Identity, input: Parameters<CommandRunner>[1]) {
  const ids = [...new Set(z.array(uuid).min(2).max(MERGE_MAX).parse(input.fileIds))];
  const requested = input.keepId === undefined || input.keepId === null ? null : uuid.parse(input.keepId);
  if (requested && !ids.includes(requested)) throw new HttpError(400, "Die Datei, die bleiben soll, gehört nicht zur Gruppe.");
  if (ids.length < 2) throw new HttpError(400, "Zum Zusammenführen braucht es mindestens zwei Dateien.");
  const f = filesTable;
  const files = await orm
    .select({ id: f.id, page_id: f.page_id, name: f.name, sha256: f.sha256, deleted_at: f.deleted_at, in_folder: f.in_folder })
    .from(f)
    .where(inArray(f.id, ids));
  if (files.length !== ids.length || files.some((f) => f.deleted_at)) throw new HttpError(404, "Datei fehlt.");
  // Each one readable by this person (as GET /api/files/<id>).
  const { readableFile } = await import("@/modules/files/file-access");
  for (const file of files) await readableFile(user, file.id);
  const owners = new Map<string, Page>();
  for (const file of files) {
    // Raw: read as a Page.
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id);
    if (!page) throw new HttpError(404, "Datei fehlt.");
    if (await isEncryptedPage(page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
    owners.set(file.id, page);
  }
  const workspaceId = owners.get(ids[0])!.workspace_id;
  if ([...owners.values()].some((p) => p.workspace_id !== workspaceId)) throw new HttpError(400, "Die Dateien gehören zu verschiedenen Arbeitsbereichen.");
  await requireMember(user, workspaceId, "editor");
  // The same bytes, known for sure.
  if (files.some((f) => f.sha256 === null)) {
    await hashPendingFiles(MERGE_MAX, workspaceId);
    for (const file of files) file.sha256 = (await orm.select({ sha256: f.sha256 }).from(f).where(eq(f.id, file.id)).limit(1))[0]?.sha256 ?? null;
  }
  const hash = files[0].sha256;
  if (!hash || files.some((f) => f.sha256 !== hash)) throw new HttpError(409, "Diese Dateien sind nicht gleich – nur gleiche Dateien lassen sich zusammenführen.");
  const publish: (() => void)[] = [];
  const result = await transaction(async () => {
    // Annotations go to the trash with their file: only the annotated file
    // may stay, and of two annotated files neither.
    const annotated = await annotatedFiles(ids);
    if (annotated.size > 1)
      throw new HttpError(409, "Mehrere dieser Dateien haben Anmerkungen – sie lassen sich nicht zusammenführen, sonst gingen Anmerkungen verloren.");
    // A folder's files stay where they are (#1658).
    const inFolders = files.filter((f) => f.in_folder).map((f) => f.id);
    if (new Set([...inFolders, ...annotated]).size > 1 && inFolders.length)
      throw new HttpError(409, "Dateien in Ordnern bleiben dort – sie lassen sich nicht mit anderen zusammenführen.");
    const keepId = requested ?? [...annotated][0] ?? inFolders[0] ?? ids[0];
    if (inFolders.length && keepId !== inFolders[0]) throw new HttpError(409, "Eine dieser Dateien liegt in einem Ordner – nur sie kann bleiben.");
    if (annotated.size && !annotated.has(keepId))
      throw new HttpError(409, "Eine dieser Dateien hat Anmerkungen – nur sie kann bleiben, sonst gingen ihre Anmerkungen verloren.");
    const others = ids.filter((fid) => fid !== keepId);
    const uses = await fileUses(workspaceId, ids);
    const blockers = await mergeBlockers(user, workspaceId, files.map(({ id }) => ({ id, page_id: owners.get(id)!.id })), uses);
    if (blockers.length) throw new HttpError(403, "Du darfst nicht alle Seiten bearbeiten, die diese Dateien verwenden.");
    const keeper = owners.get(keepId)!;
    // The kept file of a protected page or a PIN journal is not shown on
    // a page outside that lock (#950, modules/page-locks/page-locks.ts shieldsCover).
    for (const from of others)
      for (const pageId of uses.get(from.toLowerCase()) || [])
        // (null: the workspace's own settings, which everyone sees)
        if (pageId ? !(await shieldsCover(keeper.id, pageId)) : await inPinJournal(keeper))
          throw new HttpError(409, SHIELDED_FILE);
    const touched = new Set<string>();
    for (const from of others) {
      for (const pageId of uses.get(from.toLowerCase()) || []) {
        if (!pageId) {
          for (const [table, column, where] of WORKSPACE_COLUMNS) await replaceIn(table, column, where, workspaceId, from, keepId);
          continue;
        }
        // Raw: read as a Page.
        const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
        if (!page) continue;
        publish.push(...(await rewritePageFile(user, page, from, keepId)));
        touched.add(page.id);
      }
    }
    // Whoever saw one of the others on a page sees the kept one there.
    for (const pageId of touched) if (pageId !== keeper.id) await linkFile(keepId, pageId, user.id);
    for (const fid of others) {
      const file = files.find((f) => f.id === fid)!;
      await moveFileToTrash(user, { id: file.id, page_id: owners.get(file.id)!.id, name: file.name! });
    }
    await audit(user.id, "files.merged", keepId, `${others.length} files`);
    return { ok: true as const, kept: keepId, merged: others.length, pages: touched.size };
  }, user);
  for (const run of publish) run();
  return result;
}
