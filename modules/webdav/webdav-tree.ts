// What a network drive shows (#1663): the spaces at the top, the folders
// (pages of the kind "folder", modules/folders/folders.ts) below them, their files in
// them. Rights, PINs and protection are asked with every request, exactly as
// the app asks them; what the person may not see is not there.
//
// - Encrypted spaces are left out: the server cannot read what is in them.
// - Other pages are not listed. A folder below a document (or below a folder
//   the person may not see) hangs at the nearest folder above it that is
//   there, else in the space.
// - Names: a file system wants every name once per folder and without
//   slashes, page titles do not. A second one gets a number, slashes become
//   "_"; for Windows also what it cannot write (zipSafeName). A name is found
//   again whatever its case and however its accents are composed.
//
// The folders of one space are read at once and the files of a folder with
// one query: nothing here asks once per file.
import { all, sql } from "@/modules/platform/db";
import { folderKey, zipSafeName } from "@/modules/folders/folder-paths";
import { splitFileName } from "@/modules/files/file-rename";
import { lockedPageIds } from "@/modules/workspaces/page-locks";
import { pageRole, spaceRole, workspaceRoles } from "@/modules/workspaces/permissions";
import type { Identity, Page, Role, Space } from "@/modules/shared/types";

export type DavSpace = { id: string; name: string; workspace: string; workspaceId: string; role: Role | null; row: Space };
export type DavFolder = Page & { parent: string | null; writable: boolean };
export type DavFolders = { byId: Map<string, DavFolder>; children: Map<string | null, DavFolder[]> };
export type DavFile = {
  id: string;
  page_id: string;
  name: string;
  mime: string;
  size: number;
  created_at: string;
  created_by: string | null;
  content_key: string | null;
  content_at: number | null;
  version: number;
  version_session: string | null;
};
export type DavName<T> = { name: string; item: T };
export type ShownNames = { files: DavName<DavFile>[]; folders: DavName<DavFolder>[] };

const SPACES = "s.deleted_at IS NULL AND COALESCE(s.encrypted,0)=0 AND COALESCE(s.encrypt_titles,0)=0";
// The spaces with their names at the top. `only`: those an app password
// opens – their names stay what they are among all of them.
export async function webdavSpaces(user: Identity, only: Set<string> | null = null): Promise<DavSpace[]> {
  const rows = await all<Space & { workspace_name: string; workspace_id: string }>(
    `SELECT s.*,w.name workspace_name FROM spaces s JOIN workspaces w ON w.id=s.workspace_id JOIN members m ON m.workspace_id=w.id AND m.user_id=? WHERE ${SPACES} ORDER BY w.created_at,w.id,s.position,s.seq`,
    user.id,
  );
  const out: DavSpace[] = [];
  const taken = new Set<string>();
  for (const row of rows) {
    const role = await spaceRole(user, row);
    const space: DavSpace = { id: row.id, name: "", workspace: row.workspace_name, workspaceId: row.workspace_id, role, row };
    // A space of others shows, as in the app, once something in it is shared.
    if (!role && !(await spaceFolders(user, space)).byId.size) continue;
    const plain = shownName(row.name, row.id);
    space.name = freeName(taken.has(folderKey(plain)) ? `${plain} (${shownName(row.workspace_name, row.workspace_id)})` : plain, taken);
    if (!only || only.has(row.id)) out.push(space);
  }
  return out;
}

const PAGES = "deleted_at IS NULL AND archived_at IS NULL AND template_draft IS NULL AND COALESCE(synced,0)=0";
export async function spaceFolders(user: Identity, space: Pick<DavSpace, "id" | "workspaceId">): Promise<DavFolders> {
  const rows = await all<Page>(`SELECT * FROM pages WHERE space_id=? AND kind='folder' AND parent_row_id IS NULL AND ${PAGES} ORDER BY position,id`, space.id);
  const out: DavFolders = { byId: new Map(), children: new Map() };
  if (!rows.length) return out;
  // The roles of all pages at once (modules/workspaces/permissions.ts).
  await workspaceRoles(user, space.workspaceId);
  const locked = await lockedPageIds(user, space.workspaceId);
  for (const row of rows) {
    if (locked.has(row.id)) continue;
    const role = await pageRole(user, row);
    if (role) out.byId.set(row.id, { ...row, parent: null, writable: (role === "editor" || role === "owner") && !row.locked });
  }
  // What lies between the folders, level by level.
  const above = new Map<string, string | null>(rows.map((r) => [r.id, r.parent_id ?? null]));
  const open = () => [...new Set([...above.values()].filter((p): p is string => !!p && !above.has(p)))];
  for (let missing = open(), depth = 0; missing.length && depth < 64; missing = open(), depth++) {
    for (const id of missing) above.set(id, null);
    for (const p of await all<{ id: string; parent_id: string | null }>(`SELECT id,parent_id FROM pages WHERE id IN ${sql.jsonValues()}`, JSON.stringify(missing))) above.set(p.id, p.parent_id);
  }
  for (const folder of out.byId.values()) {
    const seen = new Set([folder.id]);
    let parent = above.get(folder.id) ?? null;
    while (parent && !out.byId.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      parent = above.get(parent) ?? null;
    }
    folder.parent = parent && !seen.has(parent) ? parent : null;
    out.children.set(folder.parent, [...(out.children.get(folder.parent) || []), folder]);
  }
  return out;
}
// The folder and everything below it that a network drive shows.
export function subtree(folders: DavFolders, id: string): DavFolder[] {
  const out: DavFolder[] = [];
  const walk = (folder: DavFolder) => {
    out.push(folder);
    for (const child of folders.children.get(folder.id) || []) walk(child);
  };
  const top = folders.byId.get(id);
  if (top) walk(top);
  return out;
}

const FILE = "id,page_id,name,mime,size,created_at,created_by,content_key,content_at,version,version_session";
const numbers = (f: DavFile): DavFile => ({ ...f, name: f.name || "Datei", size: Number(f.size || 0), version: Number(f.version || 1), content_at: f.content_at === null ? null : Number(f.content_at) });
export const folderFilesOf = async (pageIds: string[]) =>
  (await all<DavFile>(`SELECT ${FILE} FROM files WHERE page_id IN ${sql.jsonValues()} AND in_folder=1 AND deleted_at IS NULL ORDER BY lower(name),id`, JSON.stringify(pageIds))).map(numbers);
export const fileNamed = async (pageId: string, name: string) =>
  (await all<DavFile>(`SELECT ${FILE} FROM files WHERE page_id=? AND in_folder=1 AND deleted_at IS NULL AND lower(name)=lower(?) ORDER BY id LIMIT 1`, pageId, name.normalize("NFC"))).map(numbers)[0];

// ---- Names ----

export const nameKey = folderKey;
export function shownName(title: string, fallback: string, windows = false): string {
  if (windows) return zipSafeName(title, fallback.slice(0, 8));
  const clean = title
    .toWellFormed()
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f/\\]/g, "_")
    .trim();
  return /^\.{0,2}$/.test(clean) ? fallback.slice(0, 8) : clean;
}
function freeName(name: string, taken: Set<string>, file = false) {
  const { base, extension } = file ? splitFileName(name) : { base: name, extension: "" };
  let free = name;
  for (let n = 2; taken.has(nameKey(free)); n++) free = `${base} (${n})${extension}`;
  taken.add(nameKey(free));
  return free;
}
// The entries of one folder as they are shown: files first, so a file keeps
// its name beside a folder of the same one.
export function namesOf(files: DavFile[], folders: DavFolder[], windows = false): ShownNames {
  const taken = new Set<string>();
  return {
    files: files.map((item) => ({ item, name: freeName(shownName(item.name, item.id, windows), taken, true) })),
    folders: folders.map((item) => ({ item, name: freeName(shownName(item.title, item.id, windows), taken) })),
  };
}
export const folderNamed = (names: DavName<DavFolder>[], name: string): DavFolder | undefined => names.find((n) => nameKey(n.name) === nameKey(name))?.item;
