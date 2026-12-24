// Which uploads are still used (#164): a file counts as used while its id
// appears anywhere in the current content of its workspace – documents and
// synced blocks, records (properties, icons, covers, texts, record
// documents), records in the trash, comments and text comments, whiteboards
// (also private mode), notebook backgrounds, recordings, own paper templates
// and pictures on sheets, page icons and covers, page
// properties, database settings, dashboards and start pages. Any form counts:
// /api/files/<id>, a share link's /api/share/<token>/files/<id>, an absolute
// address, or a bare id ({"file":"<id>"} of a notebook sheet). A file in a folder
// (#1658) is used by lying there. Version
// history does not count: restoring a version whose file was deleted shows
// the image as missing. Pages in the trash still count (they may come back).
import { and, eq, isNotNull } from "drizzle-orm";
import { all } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

// Text sources per workspace (one parameter: the workspace id), each with
// the page the text belongs to (`p`; NULL for the workspace's own settings).
// Raw, like STATE_SOURCES: a union of reads over many tables, some of
// optional features, scoped to a page by wrapping the SQL.
const TEXT_SOURCES = [
  "SELECT id p,COALESCE(icon,'')||' '||COALESCE(cover,'') t FROM pages WHERE workspace_id=?",
  "SELECT d.page_id p,d.html t FROM documents d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=?",
  "SELECT r.page_id p,r.cells||' '||COALESCE(r.icon,'')||' '||COALESCE(r.cover,'')||' '||COALESCE(r.content,'') t FROM rows r JOIN pages p ON p.id=r.page_id WHERE p.workspace_id=?",
  "SELECT r.page_id p,d.html t FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id WHERE p.workspace_id=?",
  "SELECT page_id p,payload t FROM row_trash WHERE workspace_id=?",
  // Comments' attachments sit in their formatted content (#450).
  "SELECT c.page_id p,c.body||' '||COALESCE(c.rich_body,'') t FROM comments c JOIN pages p ON p.id=c.page_id WHERE p.workspace_id=?",
  "SELECT h.page_id p,m.body||' '||COALESCE(m.rich_body,'') t FROM inline_messages m JOIN inline_threads h ON h.id=m.thread_id JOIN pages p ON p.id=h.page_id WHERE p.workspace_id=? AND m.deleted=0",
  "SELECT s.page_id p,s.background t FROM notebook_sheets s JOIN pages p ON p.id=s.page_id WHERE p.workspace_id=? AND s.background IS NOT NULL",
  "SELECT r.page_id p,r.file_id t FROM notebook_recordings r JOIN pages p ON p.id=r.page_id WHERE p.workspace_id=?",
  // Own paper templates of notebooks and sheets, pictures on sheets.
  "SELECT n.page_id p,n.paper t FROM notebooks n JOIN pages p ON p.id=n.page_id WHERE p.workspace_id=?",
  "SELECT s.page_id p,s.paper t FROM notebook_sheets s JOIN pages p ON p.id=s.page_id WHERE p.workspace_id=?",
  `SELECT i.page_id p,i.data t FROM page_ink i JOIN pages p ON p.id=i.page_id WHERE p.workspace_id=? AND i.data LIKE '%"image"%'`,
  // Deleted sheets that may come back (modules/notebooks/notebook-organize.ts).
  "SELECT s.page_id p,s.sheet t FROM notebook_sheet_trash s JOIN pages p ON p.id=s.page_id WHERE p.workspace_id=?",
  "SELECT v.page_id p,v.value t FROM page_property_values v JOIN pages p ON p.id=v.page_id WHERE p.workspace_id=?",
  "SELECT d.page_id p,d.fields||' '||d.views t FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=?",
  "SELECT x.page_id p,x.tiles t FROM dashboards x JOIN pages p ON p.id=x.page_id WHERE p.workspace_id=?",
  // Files in a folder (#1658, modules/folders/folders.ts): lying there is their use,
  // no text names them.
  "SELECT f.page_id p,f.id t FROM files f JOIN pages p ON p.id=f.page_id WHERE p.workspace_id=? AND f.in_folder=1",
  "SELECT NULL p,layout t FROM home_layouts WHERE workspace_id=?",
  "SELECT NULL p,layout t FROM home_defaults WHERE workspace_id=?",
  "SELECT NULL p,icon t FROM workspaces WHERE id=?",
];
// Yjs states: strings sit in them as UTF-8, ids are ASCII.
const STATE_SOURCES = [
  "SELECT w.page_id p,w.state s FROM whiteboards w JOIN pages p ON p.id=w.page_id WHERE p.workspace_id=?",
  "SELECT w.page_id p,x.state s FROM whiteboard_private_parts x JOIN whiteboard_private w ON w.id=x.session_id JOIN pages p ON p.id=w.page_id WHERE p.workspace_id=? AND x.state IS NOT NULL",
];

// Every use of one of `wanted` in the workspace's content: the file id and
// the page it is used on (null: the workspace's own settings). `enough`
// ends the scan early. One pass over the workspace, however many files.
// With `pageId` only the uses on that page (modules/files/file-links.ts).
async function scanUses(
  workspaceId: string,
  wanted: Set<string>,
  use: (fileId: string, pageId: string | null) => void,
  enough: () => boolean,
  pageId?: string,
) {
  const scoped = (sql: string) => (pageId ? `SELECT * FROM (${sql}) x WHERE x.p=?` : sql);
  const params = pageId ? [workspaceId, pageId] : [workspaceId];
  const scan = (text: string | null | undefined, pageId: string | null) => {
    if (!text) return;
    for (const match of text.matchAll(UUID)) {
      const fid = match[0].toLowerCase();
      if (wanted.has(fid)) use(fid, pageId);
    }
  };
  for (const sql of TEXT_SOURCES) {
    if (enough()) return;
    if (pageId && sql.startsWith("SELECT NULL p")) continue;
    let rows: { p: string | null; t: string | null }[] = [];
    try {
      rows = await all<{ p: string | null; t: string | null }>(scoped(sql), ...params);
    } catch {
      // A table of an optional feature that is missing: nothing to read.
      continue;
    }
    for (const row of rows) scan(row.t, row.p);
  }
  for (const sql of STATE_SOURCES) {
    if (enough()) return;
    let rows: { p: string | null; s: Uint8Array | null }[] = [];
    try {
      rows = await all<{ p: string | null; s: Uint8Array | null }>(scoped(sql), ...params);
    } catch {
      continue;
    }
    for (const row of rows) if (row.s) scan(Buffer.from(row.s).toString("latin1"), row.p);
  }
}

// The ids among `candidates` that the workspace's content refers to.
export async function usedFileIds(workspaceId: string, candidates: Iterable<string>): Promise<Set<string>> {
  const wanted = new Set([...candidates].map((c) => c.toLowerCase()));
  const used = new Set<string>();
  if (!wanted.size) return used;
  await scanUses(workspaceId, wanted, (fid) => used.add(fid), () => used.size === wanted.size);
  return used;
}

// Pages being deleted for good (#944): which of their files other pages
// still use, and the page each should belong to from now on – one that is
// not in the trash when there is one (a page in the trash still counts, it
// may come back). Uses on the pages in `leaving` and in the workspace's
// own settings do not count. Keys are the ids as given.
export async function fileHeirs(workspaceId: string, candidates: Iterable<string>, leaving: Set<string>): Promise<Map<string, string>> {
  const given = new Map([...candidates].map((c) => [c.toLowerCase(), c]));
  const users = new Map<string, Set<string>>();
  if (!given.size) return new Map();
  await scanUses(
    workspaceId,
    new Set(given.keys()),
    (fid, pageId) => {
      if (!pageId || leaving.has(pageId)) return;
      const set = users.get(fid) || new Set<string>();
      set.add(pageId);
      users.set(fid, set);
    },
    () => false,
  );
  const heirs = new Map<string, string>();
  if (!users.size) return heirs;
  const trashed = new Set(
    (await orm.select({ id: pagesTable.id }).from(pagesTable).where(and(eq(pagesTable.workspace_id, workspaceId), isNotNull(pagesTable.deleted_at)))).map((p) => p.id),
  );
  for (const [fid, pages] of users) {
    const sorted = [...pages].sort();
    heirs.set(given.get(fid)!, sorted.find((p) => !trashed.has(p)) || sorted[0]);
  }
  return heirs;
}

// Whether the page's current content refers to the file (any form, as
// above). One pass over that page only.
export async function pageUsesFile(workspaceId: string, pageId: string, fileId: string): Promise<boolean> {
  let found = false;
  await scanUses(workspaceId, new Set([fileId.toLowerCase()]), () => (found = true), () => found, pageId);
  return found;
}

// Every page that uses one of the files (null: the workspace's own
// settings), by lower-case file id. For merging duplicates (#947).
export async function fileUses(workspaceId: string, candidates: Iterable<string>): Promise<Map<string, Set<string | null>>> {
  const wanted = new Set([...candidates].map((c) => c.toLowerCase()));
  const uses = new Map<string, Set<string | null>>();
  if (!wanted.size) return uses;
  await scanUses(
    workspaceId,
    wanted,
    (fid, pageId) => {
      const set = uses.get(fid) || new Set<string | null>();
      set.add(pageId);
      uses.set(fid, set);
    },
    () => false,
  );
  return uses;
}
