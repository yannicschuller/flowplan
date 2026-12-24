// Folders (#1658): pages of the kind "folder" that hold files. The files of
// a folder are ordinary files of the page (files.page_id) marked with
// files.in_folder; so the page's rights decide who sees, uploads, renames,
// moves and deletes them, and sharing, publishing, the trash, search and
// favourites work as for every page. A cover or a comment's attachment on
// a folder is a file of the page too, but not marked and not listed.
//
// Unlike the files of a document nothing refers to a folder's files, so
// lying in the folder counts as being used (modules/workspaces/file-usage.ts): no cleanup,
// "Alle unbenutzten löschen" or merging of duplicates takes them away.
//
// Names are unique within a folder (ignoring case): a second "Scan.pdf"
// becomes "Scan (2).pdf"; renaming to a taken name is refused. The address
// of a file (/api/files/<id>) never changes, whatever it is called and
// wherever it lies.
//
// Moving (file.move) needs the right to edit both folders – the person's
// own right, not one a running call gives –, both unlocked and neither
// end-to-end encrypted, in the same workspace. From then on the readers of
// the target folder may read the file and those of the old one no longer.
// Pages that show the file from the media library (file_links) keep showing
// it to their readers, as before the move: a move neither breaks them nor
// opens the file on a page where nobody put it. Two things do change, and
// file.moveCheck says so before: a page that only names the file's address
// without such a link shows it from now on to readers of the target folder
// only, and into a protected folder (password, journal PIN) a file goes
// behind that lock, also for pages outside that show it. A file never leaves
// such a lock.
import { z } from "zod";
import { all, audit, id, lockFor, nowText, one, run, sql, transaction } from "@/modules/platform/db";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { HttpError } from "@/modules/platform/http-error";
import { FILES_BULK_MAX } from "@/modules/shared/bulk-limits";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { linkFile, linkTarget, type LinkedFile } from "@/modules/files/file-links";
import { addFormerName } from "@/modules/files/file-live-names";
import { freeFileName } from "./folder-names";
import { pageIsPublic } from "./public-tree";
import { fileUses, pageUsesFile } from "@/modules/workspaces/file-usage";
import { journalLocked, requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { lockedPageIds, pageShielded, SHIELDED_FILE, shieldsCover } from "@/modules/workspaces/page-locks";
import { kindOf, kindSql, type MediaItem } from "@/modules/files/media-library";
import { recordPageEdit } from "@/modules/document-model/page-activity";
import { officeOffer } from "@/modules/office/office-server";
import { storeFolderCopy } from "@/modules/files/page-upload";
import { assertSharingRight, isGuest, pageRole, requirePage, workspaceRoles } from "@/modules/workspaces/permissions";
import { removeEntry } from "@/modules/platform/search-store";
import { localUpload } from "@/modules/platform/storage";
import { pagesChanged } from "@/modules/workspaces/workspace-live";
import { moduleOffIn, requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import type { Identity, Page, PageKind } from "@/modules/shared/types";

type CommandBody = Parameters<CommandRunner>[1];
const uuid = z.string().uuid();
export const FOLDER_WINDOW = 100;
export const FOLDER_SORTS = ["name", "date", "size", "kind", "person"] as const;
export type FolderSort = (typeof FOLDER_SORTS)[number];

export type FolderFile = {
  id: string;
  name: string;
  mime: string;
  size: number;
  url: string;
  kind: MediaItem["kind"];
  createdAt: string;
  createdBy: { id: string; name: string } | null;
  // Sent through a link to collect files (#1661, modules/collect/collect-links.ts): then
  // nobody here uploaded it. Who it was only for those who may edit the
  // folder; empty strings when it was not asked or is not kept any more.
  sentBy?: { name: string; email: string };
};
// `person` for all of those together.
export const SENT = "sent";
export type FolderPage = { id: string; title: string; icon: string; kind: PageKind; updatedAt: string; files?: number };
export type FolderListing = {
  pageId: string;
  // Pages directly below the folder that this person may read; only in the
  // first window, folders first.
  pages: FolderPage[];
  files: FolderFile[];
  // Files that match, and all of them together in bytes.
  total: number;
  bytes: number;
  offset: number;
  // Everyone who uploaded a file of the folder, for the filter.
  people: { id: string; name: string }[];
  // Some came through a link to collect files (?person=sent).
  sent?: boolean;
  canEdit: boolean;
  blocked?: "locked" | "read-only" | "off";
  // The office server opens files from here (#1664).
  office?: true;
};

export const NOT_A_FOLDER = "Diese Seite ist kein Ordner.";
export const NOT_IN_FOLDER = "Nur Dateien aus Ordnern lassen sich verschieben.";
export const OTHER_WORKSPACE = "Dateien lassen sich nur innerhalb des Arbeitsbereichs verschieben.";

const listInput = z.object({
  sort: z.enum(FOLDER_SORTS).default("name"),
  dir: z.enum(["asc", "desc"]).default("asc"),
  kind: z.enum(["all", "image", "video", "audio", "pdf", "model", "other"]).default("all"),
  person: z.string().max(100).default(""),
  q: z.string().max(200).default(""),
  offset: z.coerce.number().int().min(0).max(10_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(FOLDER_WINDOW),
});
export type FolderQuery = z.input<typeof listInput>;

// The columns of each order; every one but "person" has its index
// (files_folder_*, modules/platform/db.ts migrateFolders).
const orderBy = (sort: FolderSort, dir: "asc" | "desc") => {
  const d = dir === "desc" ? "DESC" : "ASC";
  return {
    name: `lower(f.name) ${d},f.id ${d}`,
    date: `f.created_at ${d},f.id ${d}`,
    size: `f.size ${d},f.id ${d}`,
    kind: `f.mime ${d},lower(f.name) ${d},f.id ${d}`,
    person: `lower(COALESCE(CASE WHEN c.id IS NULL THEN u.name ELSE v.name END,'')) ${d},lower(f.name) ${d},f.id ${d}`,
  }[sort];
};
const IN_FOLDER = "f.page_id=? AND f.in_folder=1 AND f.deleted_at IS NULL";

type FileRow = { id: string; name: string; mime: string; size: number; created_at: string; created_by: string | null; person: string | null; sent: string | null; sender: string | null; email: string | null };
const present = (f: FileRow, senders: boolean): FolderFile => ({
  id: f.id,
  name: f.name || "Datei",
  mime: f.mime || "application/octet-stream",
  size: Number(f.size || 0),
  url: `/api/files/${f.id}`,
  kind: kindOf(f.mime || ""),
  createdAt: f.created_at,
  createdBy: f.created_by && !f.sent ? { id: f.created_by, name: f.person || "" } : null,
  ...(f.sent ? { sentBy: { name: (senders && f.sender) || "", email: (senders && f.email) || "" } } : {}),
});

// One window of a folder's files, for anyone who has checked the page
// (the app and API below, a share link in modules/folders/folder-share.ts).
// `senders`: who sent a file through a link may be told.
// A replaced file (a new version, #1659) is again its uploader's.
const COLLECTED = "LEFT JOIN collect_files c ON c.file_id=f.id AND f.version=1 LEFT JOIN collect_visits v ON v.id=c.visit_id";
export async function folderFiles(pageId: string, query: FolderQuery = {}, senders = false) {
  const o = listInput.parse(query);
  const q = o.q.trim();
  const where = [IN_FOLDER, ...(o.kind === "all" ? [] : [`(${kindSql[o.kind]})`]), ...(o.person === SENT ? ["c.id IS NOT NULL"] : o.person ? ["f.created_by=? AND c.id IS NULL"] : []), ...(q ? [`${sql.instr("lower(f.name)", "lower(?)")}>0`] : [])].join(" AND ");
  const params = [pageId, ...(o.person && o.person !== SENT ? [o.person] : []), ...(q ? [q] : [])];
  const sum = await one<{ n: number; b: number | null }>(`SELECT COUNT(*) n,SUM(f.size) b FROM files f ${COLLECTED} WHERE ${where}`, ...params);
  const files = await all<FileRow>(
    `SELECT f.id,f.name,f.mime,f.size,f.created_at,f.created_by,u.name person,c.id sent,v.name sender,v.email FROM files f LEFT JOIN users u ON u.id=f.created_by ${COLLECTED}
     WHERE ${where} ORDER BY ${orderBy(o.sort, o.dir)} LIMIT ? OFFSET ?`,
    ...params,
    o.limit,
    o.offset,
  );
  return { files: files.map((f) => present(f, senders)), total: Number(sum?.n || 0), bytes: Number(sum?.b || 0), options: { ...o, q } };
}

export async function requireFolder(user: Identity, pageId: string, write = false) {
  const page = await requirePage(user, uuid.parse(pageId), write);
  if (page.kind !== "folder") throw new HttpError(400, NOT_A_FOLDER);
  await requireUnlocked(user, page);
  if (await isEncryptedPage(page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  return page;
}

// GET /api/pages/<id>/folder.
export async function listFolder(user: Identity, pageId: string, query: FolderQuery = {}): Promise<FolderListing> {
  const page = await requireFolder(user, pageId);
  const role = await pageRole(user, page);
  const { files, total, bytes, options } = await folderFiles(page.id, query, role === "editor" || role === "owner");
  const writes = (role === "editor" || role === "owner") && user.apiScope !== "read";
  const blocked = !writes ? ("read-only" as const) : page.locked ? ("locked" as const) : (await moduleOffIn("folders", page.workspace_id)) ? ("off" as const) : null;
  const people = await all<{ id: string; name: string }>(
    `SELECT u.id,u.name FROM users u WHERE u.id IN (SELECT DISTINCT f.created_by FROM files f ${COLLECTED} WHERE ${IN_FOLDER} AND c.id IS NULL) ORDER BY lower(u.name),u.id`,
    page.id,
  );
  const sent = !!(await one(`SELECT 1 FROM files f JOIN collect_files c ON c.file_id=f.id AND f.version=1 WHERE ${IN_FOLDER} LIMIT 1`, page.id));
  // A filter for files leaves the pages out; a search finds them by title.
  const pages = options.offset || options.kind !== "all" || options.person ? [] : await subPages(user, page, options);
  // The office server opens files from here (#1664, modules/office/office-sessions.ts).
  const office = !user.apiScope && !!(await officeOffer(300)) && !(await pageShielded(page.id));
  return { pageId: page.id, pages, files, total, bytes, offset: options.offset, people, ...(sent ? { sent } : {}), canEdit: !blocked, ...(!!blocked && { blocked }), ...(office ? { office: true } : {}) };
}

type SubPageRow = Page & { created_at?: string };
async function subPages(user: Identity, folder: Page, options: { sort: FolderSort; dir: "asc" | "desc"; q: string }): Promise<FolderPage[]> {
  const rows = await all<SubPageRow>(
    `SELECT * FROM pages WHERE parent_id=? AND parent_row_id IS NULL AND deleted_at IS NULL AND archived_at IS NULL AND template_draft IS NULL AND COALESCE(synced,0)=0 ORDER BY position,id LIMIT 2000`,
    folder.id,
  );
  if (!rows.length) return [];
  // The roles of all pages at once (modules/workspaces/permissions.ts), as the search.
  await workspaceRoles(user, folder.workspace_id);
  const guest = await isGuest(user, folder.workspace_id);
  const locked = await lockedPageIds(user, folder.workspace_id, { titles: !user.apiScope });
  const needle = options.q.toLocaleLowerCase();
  const out: SubPageRow[] = [];
  for (const row of rows) {
    if (needle && !row.title.toLocaleLowerCase().includes(needle)) continue;
    if (locked.has(row.id) || (guest && row.kind === "workflow") || !(await pageRole(user, row))) continue;
    out.push(row);
  }
  const counts = await fileCounts(out.filter((p) => p.kind === "folder").map((p) => p.id));
  const way = options.dir === "desc" ? -1 : 1;
  const byTitle = (a: Page, b: Page) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
  return out
    .sort((a, b) => {
      const folders = Number(b.kind === "folder") - Number(a.kind === "folder");
      if (folders) return folders;
      if (options.sort === "date") return way * (String(a.updated_at || "").localeCompare(String(b.updated_at || "")) || byTitle(a, b));
      return (options.sort === "name" ? way : 1) * byTitle(a, b);
    })
    .map((p) => ({ id: p.id, title: p.title, icon: p.icon, kind: p.kind, updatedAt: p.updated_at, ...(p.kind === "folder" && { files: counts.get(p.id) || 0 }) }));
}

// Changes with every change of the folder's files: the open views look at
// their window again (pages.updated_at alone counts whole seconds).
export async function folderRevision(page: Pick<Page, "id" | "updated_at">): Promise<string> {
  const r = await one<{ n: number; b: number | null; l: number | null; v: number | null }>(`SELECT COUNT(*) n,SUM(f.size) b,SUM(length(f.name)+COALESCE(length(f.cipher),0)) l,SUM(f.version) v FROM files f WHERE ${IN_FOLDER}`, page.id);
  return `${page.updated_at}/${Number(r?.n || 0)}/${Number(r?.b || 0)}/${Number(r?.l || 0)}/${Number(r?.v || 0)}`;
}

// How many files lie in each of these folders: one query.
export async function fileCounts(ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  return new Map(
    (await all<{ page_id: string; n: number }>(
      `SELECT f.page_id,COUNT(*) n FROM files f WHERE f.in_folder=1 AND f.deleted_at IS NULL AND f.page_id IN ${sql.jsonValues()} GROUP BY f.page_id`,
      JSON.stringify(ids),
    )).map((r) => [r.page_id, Number(r.n)]),
  );
}

// The name a file gets in the folder: its own, or with a number when a
// file there has it. Inside a transaction; the folder's names are checked
// and written in turn (lockFor).
export async function nameInFolder(pageId: string, name: string, except = ""): Promise<string> {
  await lockFor(`folder:${pageId}`);
  return await freeFileName(
    name,
    async (candidate) => !!(await one(`SELECT 1 FROM files f WHERE ${IN_FOLDER} AND lower(f.name)=lower(?) AND f.id<>? LIMIT 1`, pageId, candidate, except)),
  );
}

// A folder's content changed: its "changed" time (and with it the offline
// copy) and its followers. The live signal goes out after the commit.
export async function folderEdited(user: Identity, pageId: string) {
  await run("UPDATE pages SET updated_at=? WHERE id=? AND kind='folder'", nowText(), pageId);
  await recordPageEdit(user, pageId);
}

type MovingFile = LinkedFile & { in_folder: number; former_names: string | null; page: Page };
const fileIds = (value: CommandBody[string]) => {
  if (Array.isArray(value) && value.length > FILES_BULK_MAX) throw new HttpError(400, "Höchstens 500 Dateien auf einmal.");
  return [...new Set(z.array(uuid).min(1).max(FILES_BULK_MAX).parse(value))];
};

// The target folder of a move or copy: a folder this person may edit, not
// locked, behind no lock they have not opened, not encrypted.
async function targetFolder(user: Identity, pageId: CommandBody[string]) {
  const target = await linkTarget(user, pageId);
  if (target.kind !== "folder") throw new HttpError(400, "Dateien lassen sich nur in Ordner verschieben oder kopieren.");
  // Switched off (#386, #836): folders stay readable, nothing new goes in.
  await requireModuleIn("folders", target.workspace_id);
  return target;
}

// The files with their folders, all of them movable to `target` – or none.
async function movable(user: Identity, ids: string[], target: Page): Promise<MovingFile[]> {
  const files = new Map(
    (await all<Omit<MovingFile, "page">>(
      `SELECT id,page_id,name,mime,size,deleted_at,in_folder,former_names FROM files WHERE id IN ${sql.jsonValues()}${sql.forUpdate()}`,
      JSON.stringify(ids),
    )).map((f) => [f.id, f]),
  );
  const checked = new Map<string, Page>();
  const out: MovingFile[] = [];
  for (const fid of ids) {
    const file = files.get(fid);
    if (!file || file.deleted_at || !file.page_id) throw new HttpError(404, "Datei fehlt.");
    let page = checked.get(file.page_id);
    if (!page) {
      const owner = await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id);
      // Missing for whoever may not see it, as everywhere.
      if (!owner || owner.deleted_at || !(await pageRole(user, owner)) || (await journalLocked(user, owner))) throw new HttpError(404, "Datei fehlt.");
      if (owner.kind === "folder") {
        page = await requirePage(user, owner.id, true);
        if (page.locked) throw new HttpError(409, "Diese Seite ist gesperrt.");
        // Taking files away for good is not for a right that ends with a call.
        await assertSharingRight(user, page);
      } else page = owner;
      if (page.workspace_id !== target.workspace_id) throw new HttpError(409, OTHER_WORKSPACE);
      if (!(await shieldsCover(page.id, target.id))) throw new HttpError(409, SHIELDED_FILE);
      // Encrypted content stays in its space (#1662): the device moves it.
      if (await isEncryptedPage(page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
      checked.set(page.id, page);
    }
    // Files of documents, databases and boards stay where their content is.
    if (!file.in_folder) throw new HttpError(409, NOT_IN_FOLDER);
    out.push({ ...file, page });
  }
  return out;
}

// file.move: files of folders into another folder, all or none.
export async function moveFiles(user: Identity, input: CommandBody, after?: (() => void)[]) {
  const ids = fileIds(input.fileIds);
  const signal = new Set<string>();
  const result = await transaction(async () => {
    const target = await targetFolder(user, input.targetId);
    await assertSharingRight(user, target);
    const files = (await movable(user, ids, target)).filter((f) => f.page_id !== target.id);
    const moved: { id: string; name: string; url: string }[] = [];
    for (const file of files) {
      const name = await nameInFolder(target.id, file.name || "Datei");
      await run("UPDATE files SET page_id=?,name=?,former_names=? WHERE id=?", target.id, name, name === file.name ? file.former_names : addFormerName(file.former_names, file.name || "", name), file.id);
      // Its own page needs no link; the old folder keeps one only while it
      // still shows the file (as its cover or icon).
      await run("DELETE FROM file_links WHERE file_id=? AND page_id=?", file.id, target.id);
      if (await pageUsesFile(file.page.workspace_id, file.page.id, file.id)) await linkFile(file.id, file.page.id, user.id);
      // The search finds it at its new place only (the triggers of
      // modules/platform/db.ts see new and deleted files, not moved ones).
      await removeEntry(file.page.id, `f:${file.id}`);
      await run("INSERT INTO search_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", file.page.id, `f:${file.id}`);
      await run("INSERT INTO search_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", target.id, `f:${file.id}`);
      await audit(user.id, "file.moved", file.id, `${file.page.id} → ${target.id}`);
      signal.add(file.page.id);
      moved.push({ id: file.id, name, url: `/api/files/${file.id}` });
    }
    if (files.length) {
      signal.add(target.id);
      for (const pageId of signal) await folderEdited(user, pageId);
      // Pages that show one of them look again (its name may have changed).
      for (const l of await all<{ page_id: string }>(`SELECT DISTINCT page_id FROM file_links WHERE file_id IN ${sql.jsonValues()}`, JSON.stringify(files.map((f) => f.id)))) signal.add(l.page_id);
    }
    return { ok: true, targetId: target.id, files: moved };
  }, user);
  const tell = () => pagesChanged(signal);
  if (after) after.push(tell);
  else tell();
  return result;
}

export type MoveCheck = {
  targetId: string;
  files: number;
  // Files that get another name because the target has one of theirs.
  renamed: { id: string; from: string; to: string }[];
  // Pages that show one of the files: they go on showing it.
  keeps: { id: string; title: string }[];
  keepsHidden: number;
  // Pages where it is missing from now on for readers who may not read the
  // target folder.
  loses: { id: string; title: string }[];
  losesHidden: number;
  // The target is published or has a link: the files become public.
  public: boolean;
  // How many people of the workspace may read the files only afterwards or
  // no longer; null in very large workspaces.
  gain: number | null;
  lose: number | null;
};

// file.moveCheck: what the move changes, for the question before it.
// Changes nothing; refuses what the move would refuse.
export async function moveCheck(user: Identity, input: CommandBody): Promise<MoveCheck> {
  const target = await targetFolder(user, input.targetId);
  await assertSharingRight(user, target);
  const files = (await movable(user, fileIds(input.fileIds), target)).filter((f) => f.page_id !== target.id);
  const taken = new Set<string>();
  const renamed: MoveCheck["renamed"] = [];
  for (const file of files) {
    const name = await freeFileName(
      file.name || "Datei",
      async (candidate) =>
        taken.has(candidate.toLowerCase()) ||
        !!(await one(`SELECT 1 FROM files f WHERE ${IN_FOLDER} AND lower(f.name)=lower(?) LIMIT 1`, target.id, candidate)),
    );
    taken.add(name.toLowerCase());
    if (name !== file.name) renamed.push({ id: file.id, from: file.name, to: name });
  }
  const sources = new Map(files.map((f) => [f.page_id, f.page]));
  // Where the files are shown besides their folders.
  const shown = new Map<string, boolean>();
  if (files.length) {
    const uses = await fileUses(target.workspace_id, files.map((f) => f.id));
    const links = new Set(
      (await all<{ file_id: string; page_id: string }>(`SELECT file_id,page_id FROM file_links WHERE file_id IN ${sql.jsonValues()}`, JSON.stringify(files.map((f) => f.id)))).map((l) => `${l.file_id}/${l.page_id}`),
    );
    for (const file of files)
      for (const pageId of uses.get(file.id.toLowerCase()) || []) {
        if (!pageId || pageId === target.id || pageId === file.page_id) continue;
        const stays = links.has(`${file.id}/${pageId}`) && (await shieldsCover(target.id, pageId));
        shown.set(pageId, (shown.get(pageId) ?? true) && stays);
      }
  }
  const out: MoveCheck = { targetId: target.id, files: files.length, renamed, keeps: [], keepsHidden: 0, loses: [], losesHidden: 0, public: false, gain: 0, lose: 0 };
  for (const [pageId, stays] of shown) {
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
    if (!page || page.deleted_at) continue;
    // Pages this person may not read are counted, never named.
    const named = !!(await pageRole(user, page)) && !(await journalLocked(user, page));
    if (named) out[stays ? "keeps" : "loses"].push({ id: page.id, title: page.title });
    else out[stays ? "keepsHidden" : "losesHidden"]++;
  }
  const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title);
  out.keeps.sort(byTitle);
  out.loses.sort(byTitle);
  if (files.length) {
    out.public = await pageIsPublic(target);
    Object.assign(out, await audienceChange([...sources.values()], target));
  }
  return out;
}

// How many members read the target but not every source folder, and the
// other way round.
const AUDIENCE_MAX = 300;
async function audienceChange(sources: Page[], target: Page): Promise<{ gain: number | null; lose: number | null }> {
  const members = await all<Identity>("SELECT u.* FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.disabled=0 LIMIT ?", target.workspace_id, AUDIENCE_MAX + 1);
  if (members.length > AUDIENCE_MAX) return { gain: null, lose: null };
  let gain = 0,
    lose = 0;
  for (const member of members) {
    const there = !!(await pageRole(member, target));
    let every = true,
      some = false;
    for (const source of sources) {
      if (await pageRole(member, source)) some = true;
      else every = false;
    }
    if (there && !every) gain++;
    if (!there && some) lose++;
  }
  return { gain, lose };
}

// file.copy: copies of files this person may read into a folder they may
// edit – from another folder, a document or the media library. A copy is a
// file of its own (its own address, counted against the storage); notes
// written on a PDF stay with the original.
export async function copyFiles(user: Identity, input: CommandBody, after?: (() => void)[]) {
  const ids = fileIds(input.fileIds);
  const target = await targetFolder(user, input.targetId);
  const { readableFile } = await import("@/modules/files/file-access");
  const sources: { id: string; page_id: string | null }[] = [];
  for (const fid of ids) {
    const file = await readableFile(user, fid);
    const owner = file.page_id ? await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id) : undefined;
    if (!owner || file.deleted_at || owner.workspace_id !== target.workspace_id) throw new HttpError(404, "Datei fehlt.");
    if (await isEncryptedPage(owner)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
    if (!(await shieldsCover(owner.id, target.id))) throw new HttpError(409, SHIELDED_FILE);
    sources.push(file);
  }
  const copies: { id: string; name: string; url: string; from: string }[] = [];
  await transaction(async () => {
    // As they are now and until the copies are made: a new version or a move
    // since the check would give a copy another file's hash or rights.
    const now = new Map(
      (
        await all<{ id: string; page_id: string | null; name: string; mime: string; size: number; sha256: string | null }>(
          `SELECT id,page_id,name,mime,size,sha256 FROM files WHERE id IN ${sql.jsonValues()} AND deleted_at IS NULL ORDER BY id${sql.forUpdate()}`,
          JSON.stringify(sources.map((f) => f.id)),
        )
      ).map((f) => [f.id, f]),
    );
    for (const checked of sources) {
      const file = now.get(checked.id);
      if (!file || file.page_id !== checked.page_id) throw new HttpError(404, "Datei fehlt.");
      const fid = id();
      const from = await localUpload(file.id);
      if (!from) throw new HttpError(404, "Datei fehlt.");
      await storeFolderCopy(user, target, { id: fid, name: file.name || "Datei", mime: file.mime, size: Number(file.size || 0), sha256: file.sha256 || null, from });
      await run(
        "UPDATE files SET width=(SELECT o.width FROM files o WHERE o.id=?),height=(SELECT o.height FROM files o WHERE o.id=?),thumbhash=(SELECT o.thumbhash FROM files o WHERE o.id=?),source_sha256=(SELECT o.source_sha256 FROM files o WHERE o.id=?) WHERE id=?",
        file.id,
        file.id,
        file.id,
        file.id,
        fid,
      );
      const name = (await one<{ name: string }>("SELECT name FROM files WHERE id=?", fid))!.name;
      copies.push({ id: fid, name, url: `/api/files/${fid}`, from: file.id });
    }
  }, user);
  const tell = () => pagesChanged([target.id]);
  if (after) after.push(tell);
  else tell();
  return { ok: true, targetId: target.id, files: copies };
}
