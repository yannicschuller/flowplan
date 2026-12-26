import { all, sql } from "@/modules/platform/db";
import { isGuest, memberRole, pageRole, requireMember } from "@/modules/workspaces/permissions";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { fileContainers, hiddenFileIds } from "./file-containers";
import { usedFileIds } from "@/modules/workspaces/file-usage";
import { isPreviewableSheet } from "@/modules/files/sheet-files";
import type { Identity, Page } from "@/modules/shared/types";

// "model": 3D and CAD files (#384, modules/files/model-formats.ts), stored as model/*.
export type MediaKind = "all" | "image" | "video" | "audio" | "pdf" | "model" | "other";
export type MediaUsage = "all" | "unused";
export type MediaItem = {
  id: string;
  name: string;
  mime: string;
  size: number;
  created_at: string;
  url: string;
  pageId: string;
  pageTitle: string;
  // The page is a folder the file lies in (#1658, modules/folders/folders.ts).
  folder?: boolean;
  kind: Exclude<MediaKind, "all">;
  // Not referenced by any current content (modules/workspaces/file-usage.ts); never for
  // files of end-to-end encrypted spaces (their content is not readable).
  unused: boolean;
  // This person may move it to the trash (modules/files/file-trash.ts).
  canDelete: boolean;
  // Why not, so the card can say it instead of leaving the trash out (#911):
  // the page is locked, or this person may only read it.
  deleteBlocked?: "locked" | "read-only";
  // This person may rename it (#1138, modules/databases/file-rename-server.ts): the same
  // right as deleting, never in an end-to-end encrypted space.
  canRename?: boolean;
  // May get a new version (#1659, modules/file-versions/file-versions.ts; a file of a
  // recording or a comment is refused there).
  canVersion?: boolean;
  // A .csv, .xlsx or .numbers this person may make a database of, as in
  // its viewer (#796, modules/files/sheet-database-place.ts canMakeDatabase); only on
  // spreadsheets.
  asDatabase?: boolean;
  // A file uploaded into a chat conversation (#951, modules/chat/chat-files.ts): no
  // page (pageId and pageTitle empty) – the conversation and the message
  // that shows it. Never unused, never deleted here (it goes with its
  // message).
  chat?: { channelId: string; messageId: string; kind: "channel" | "direct"; name: string | null; general: boolean };
};
export const MEDIA_PAGE = 60;
export const kindOf = (mime: string): MediaItem["kind"] =>
  mime.startsWith("image/")
    ? "image"
    : mime.startsWith("video/")
      ? "video"
      : mime.startsWith("audio/")
        ? "audio"
        : mime === "application/pdf"
          ? "pdf"
          : mime.startsWith("model/")
            ? "model"
            : "other";
export const kindSql = {
  image: "f.mime LIKE 'image/%'",
  video: "f.mime LIKE 'video/%'",
  audio: "f.mime LIKE 'audio/%'",
  pdf: "f.mime='application/pdf'",
  model: "f.mime LIKE 'model/%'",
  other:
    "f.mime NOT LIKE 'image/%' AND f.mime NOT LIKE 'video/%' AND f.mime NOT LIKE 'audio/%' AND f.mime<>'application/pdf' AND f.mime NOT LIKE 'model/%'",
} satisfies Record<Exclude<MediaKind, "all">, string>;

// May this person delete files of the page (move them to the trash, restore
// or delete them for good)? The same right as editing the page, for full
// members only: guests, viewers and read-only tokens never; a locked page
// keeps its files. A folder (#1658) is there for its files: whoever may edit
// it may rename and delete them too, also a guest it was shared with.
export async function mayDeleteFiles(user: Identity, page: Page) {
  return !(await deleteBlockedFor(user, page));
}
// Why this person may not move the page's files to the trash, or null.
export async function deleteBlockedFor(user: Identity, page: Page): Promise<MediaItem["deleteBlocked"] | null> {
  if (page.locked) return "locked";
  return (await mayEditFiles(user, page)) ? null : "read-only";
}
async function mayEditFiles(user: Identity, page: Page) {
  if (page.deleted_at || user.apiScope === "read") return false;
  const member = await memberRole(user, page.workspace_id);
  if (!member || member === "viewer" || (page.kind !== "folder" && (await isGuest(user, page.workspace_id)))) return false;
  const role = await pageRole(user, page);
  return role === "editor" || role === "owner";
}

type FileFilter = { kind?: MediaKind; query?: string; pageId?: string };
type FileRow = Page & {
  file_id: string;
  file_name: string;
  mime: string | null;
  size: number;
  file_created: string;
  encrypted: number | null;
  sha256: string | null;
  in_folder: number;
};
// Every file of the workspace this person may see (readable page outside
// the trash, no journal behind a PIN, not of a hidden record, not in the
// trash), newest first. With `pageId` only the files of that page (the cover
// dialog's existing images, #396). One after the other, so that whoever has
// enough stops there and the rest is not checked.
async function* visibleFiles(user: Identity, workspaceId: string, options: FileFilter): AsyncGenerator<FileRow, void, undefined> {
  await requireMember(user, workspaceId);
  const kind = options.kind || "all",
    query = (options.query || "").trim().slice(0, 200),
    pageId = options.pageId || "";
  const rows = await all<FileRow>(
    `SELECT p.*,f.id file_id,f.name file_name,f.mime,f.size,f.created_at file_created,s.encrypted,f.sha256,f.in_folder
     FROM files f JOIN pages p ON p.id=f.page_id LEFT JOIN spaces s ON s.id=p.space_id
     WHERE p.workspace_id=? AND p.deleted_at IS NULL AND f.deleted_at IS NULL
     ${kind === "all" ? "" : `AND ${kindSql[kind]}`}
     ${pageId ? "AND p.id=?" : ""}
     ${query ? `AND ${sql.instr("lower(f.name)", "lower(?)")}>0` : ""}
     ORDER BY f.created_at DESC,f.seq DESC LIMIT 5000`,
    workspaceId,
    ...(pageId ? [pageId] : []),
    ...(query ? [query] : []),
  );
  const readable = new Map<string, boolean>(),
    hiddenFiles = new Map<string, Set<string>>(),
    locked = await lockedPageIds(user, workspaceId);
  for (const row of rows) {
    if (!readable.has(row.id)) readable.set(row.id, !locked.has(row.id) && !!(await pageRole(user, row)));
    if (!readable.get(row.id)) continue;
    if (!hiddenFiles.has(row.id)) hiddenFiles.set(row.id, await hiddenFileIds(user, row));
    if (hiddenFiles.get(row.id)!.has(row.file_id)) continue;
    yield row;
  }
}

// With what only the server needs: the page, the content hash (#947,
// modules/files/file-hashes.ts) and whether the space is end-to-end encrypted.
type Entry = MediaItem & { page: Page; sha256: string | null; encrypted: boolean };
// The files this person may see (visibleFiles) with whether each is used and
// may be deleted; usage is judged against the whole workspace, with `pageId` too.
export async function mediaEntries(user: Identity, workspaceId: string, options: FileFilter = {}): Promise<Entry[]> {
  const visible: FileRow[] = [];
  for await (const row of visibleFiles(user, workspaceId, options)) visible.push(row);
  const used = await usedFileIds(
    workspaceId,
    visible.filter((row) => !row.encrypted).map((row) => row.file_id),
  );
  const deletable = new Map<string, MediaItem["deleteBlocked"] | null>();
  const entries: Entry[] = [];
  for (const row of visible) {
    const { file_id, file_name, mime, size, file_created, encrypted, sha256, in_folder, ...page } = row;
    if (!deletable.has(page.id)) deletable.set(page.id, await deleteBlockedFor(user, page));
    const blocked = deletable.get(page.id);
    entries.push({
      id: file_id,
      name: file_name || "Datei",
      mime: mime || "application/octet-stream",
      size: Number(size || 0),
      created_at: file_created,
      url: `/api/files/${file_id}`,
      pageId: page.id,
      pageTitle: page.title,
      ...(!!in_folder && { folder: true }),
      kind: kindOf(mime || ""),
      unused: !encrypted && !used.has(file_id.toLowerCase()),
      canDelete: !blocked,
      ...(!!blocked && { deleteBlocked: blocked }),
      canRename: !blocked && !encrypted,
      canVersion: !blocked && !encrypted && page.kind !== "notebook",
      page,
      sha256: sha256 || null,
      encrypted: !!encrypted,
    });
  }
  return entries;
}

// The names of the newest files for the "@" menu: no videos or sound, and
// without what the whole workspace is read for (is a file used, has it a
// duplicate). So an item has no `unused`: never guess it here, files in use
// could end in the trash.
const MEDIA_NAMES = 8;
export async function mediaNames(user: Identity, workspaceId: string, options: FileFilter = {}) {
  const items: Pick<MediaItem, "id" | "name" | "url" | "kind" | "pageTitle">[] = [];
  for await (const row of visibleFiles(user, workspaceId, options)) {
    const kind = kindOf(row.mime || "");
    if (kind === "video" || kind === "audio") continue;
    items.push({ id: row.file_id, name: row.file_name || "Datei", url: `/api/files/${row.file_id}`, kind, pageTitle: row.title });
    if (items.length === MEDIA_NAMES) break;
  }
  return { items };
}

// Files of all pages the person can read in a workspace, newest first.
export async function mediaLibrary(
  user: Identity,
  workspaceId: string,
  options: { kind?: MediaKind; query?: string; pageId?: string; offset?: number; usage?: MediaUsage; chat?: boolean } = {},
) {
  const offset = Math.max(0, Math.floor(options.offset || 0));
  const entries = await mediaEntries(user, workspaceId, options);
  const unused = entries.filter((e) => e.unused);
  const pageItems: MediaItem[] = (options.usage === "unused" ? unused : entries).map(({ page: _page, sha256: _sha256, encrypted: _encrypted, ...item }) => item);
  // The media library itself (chat=1) also lists the files uploaded into
  // the conversations this person may read (#951) – never the pickers
  // that put a file on a page.
  const chatItems: MediaItem[] =
    options.chat && !options.pageId && options.usage !== "unused"
      ? (
          await fileContainers().chatMediaItems(user, workspaceId, { kindSql: options.kind && options.kind !== "all" ? kindSql[options.kind] : undefined, query: options.query })
        ).map((c) => ({
          id: c.id,
          name: c.name,
          mime: c.mime,
          size: c.size,
          created_at: c.created_at,
          url: c.url,
          pageId: "",
          pageTitle: "",
          kind: kindOf(c.mime),
          unused: false,
          canDelete: false,
          chat: { channelId: c.channelId, messageId: c.messageId, kind: c.kind, name: c.channelName, general: c.general },
        }))
      : [];
  const shown = chatItems.length ? [...pageItems, ...chatItems].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)) : pageItems;
  const items: MediaItem[] = shown.slice(offset, offset + MEDIA_PAGE);
  // Loaded here only: modules/import-export/sheet-database.ts reaches modules/api/api.ts, which needs
  // this file; its place leaf (modules/files/sheet-database-place.ts) does not.
  const sheets = items.filter((i) => !i.chat && isPreviewableSheet(i.name));
  if (sheets.length) {
    const { canMakeDatabase } = await import("@/modules/files/sheet-database-place");
    // The answer depends on the file's page only.
    const byPage = new Map<string, boolean>();
    for (const item of sheets) {
      if (!byPage.has(item.pageId))
        byPage.set(item.pageId, await canMakeDatabase(user, { id: item.id, page_id: item.pageId, name: item.name, mime: item.mime }));
      item.asDatabase = byPage.get(item.pageId);
    }
  }
  return {
    items,
    total: shown.length,
    bytes: shown.reduce((sum, i) => sum + i.size, 0),
    // Unused files under the same type and name filter, and those of them
    // this person may delete ("Delete all unused").
    unused: unused.length,
    unusedDeletable: unused.filter((e) => e.canDelete).length,
    // Files that look like duplicates under the same filter (#947): the
    // media library's hint "X Duplikate" (GET /api/media/duplicates lists them).
    duplicates: duplicateCount(entries),
  };
}

// Files beyond the first in groups of the same content hash or the same
// name and size, from what is known now (hashes still missing count by
// name and size only); end-to-end encrypted files never.
export function duplicateCount(entries: { id: string; name: string; size: number; sha256?: string | null; encrypted?: boolean }[]) {
  // Files joined by either key form one group (union–find); each group
  // counts all but one.
  const parent = new Map<string, string>();
  const root = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const first = new Map<string, string>();
  for (const e of entries) {
    if (e.encrypted) continue;
    parent.set(e.id, e.id);
    for (const key of [e.sha256 ? `h:${e.sha256}` : "", `n:${e.name.toLocaleLowerCase()}/${e.size}`]) {
      if (!key) continue;
      const seen = first.get(key);
      if (seen === undefined) first.set(key, e.id);
      else parent.set(root(e.id), root(seen));
    }
  }
  const groups = new Set<string>();
  for (const fid of parent.keys()) groups.add(root(fid));
  return parent.size - groups.size;
}
