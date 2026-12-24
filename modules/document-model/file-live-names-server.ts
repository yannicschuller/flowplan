// Live file names on the server (#1143, modules/files/file-live-names.ts): shared and
// published pages, exports and search show a block that names an uploaded
// file with the file's current name. Only files of the document's
// workspace that are not in the trash, and – where a person or a link
// reads – only those they may see; any other block keeps its stored text.
//
// Until a file is renamed there is nothing to do: only files with earlier
// names (files.former_names) are looked at, so a document whose files were
// never renamed comes back unchanged without being parsed.
import { createHash } from "node:crypto";
import { Node as PMNode } from "@tiptap/pm/model";
import { all, one } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { readableFile } from "@/modules/files/file-access";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { shieldsCover } from "@/modules/workspaces/page-locks";
import { htmlJson, jsonHtml } from "./document-server";
import { rewriteSchema } from "./document-rewrite";
import { fileIdsIn, formerNames, liveFileBlocks, type FileNames } from "@/modules/files/file-live-names";
import type { Identity } from "@/modules/shared/types";

// Files per lookup (the SQL IN list).
const CHUNK = 200;

// The names of the renamed files among `ids` (in the workspace, if given).
async function renamedFiles(ids: string[], workspaceId?: string) {
  const names = new Map<string, FileNames>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    for (const file of await all<{ id: string; name: string | null; former_names: string | null }>(
      `SELECT f.id,f.name,f.former_names FROM files f JOIN pages p ON p.id=f.page_id
        WHERE f.id IN (${part.map(() => "?").join(",")}) AND f.former_names IS NOT NULL AND f.deleted_at IS NULL${workspaceId ? " AND p.workspace_id=?" : ""}`,
      ...part,
      ...(workspaceId ? [workspaceId] : []),
    )) {
      const former = formerNames(file.former_names);
      if (file.name && former.length) names.set(file.id, { name: file.name, former });
    }
  }
  return names;
}

export type LiveNameOptions = {
  // The document's workspace: files of other workspaces keep their label.
  workspaceId?: string;
  // Whether the reader may see the file (its name); every file when absent.
  readable?: (fileId: string) => boolean | Promise<boolean>;
};

// The stored document HTML with the current names of renamed files in the
// blocks that show them under an earlier name.
export async function withLiveFileNames(html: string, options: LiveNameOptions): Promise<string> {
  if (!html || !html.includes("/api/files/")) return html;
  const names = await renamedFiles(fileIdsIn(html), options.workspaceId);
  if (options.readable)
    for (const id of names.keys()) {
      let allowed = false;
      try {
        allowed = await options.readable(id);
      } catch {}
      if (!allowed) names.delete(id);
    }
  if (!names.size) return html;
  const doc = PMNode.fromJSON(rewriteSchema(), htmlJson(html));
  const changed = liveFileBlocks(doc, (id) => names.get(id));
  return changed ? jsonHtml(changed.toJSON()) : html;
}

// The search index (modules/search/search-index.ts) is one for everyone, so it may
// only take a file's current name where no reader could be kept from it:
// not a file of a database (a record hidden from some people may hold it,
// modules/databases/row-files.ts) and not a file behind a lock the indexed page doesn't
// share (a journal PIN, a protected space). Those keep the stored text.
export function searchReadable(indexedPageId: string) {
  return async (fileId: string) => {
    const owner = await one<{ id: string; kind: string }>("SELECT p.id,p.kind FROM files f JOIN pages p ON p.id=f.page_id WHERE f.id=?", fileId);
    if (!owner || owner.kind === "database") return false;
    return await shieldsCover(owner.id, indexedPageId);
  };
}

// POST /api/file-names {ids}: the current and earlier names of the renamed
// files among `ids` that this person may read, for the editor
// (modules/files/ui/file-live-names.ts). Files never renamed, files they may not
// read, files in the trash and files of encrypted spaces (renaming is
// refused there) are left out: their blocks show what is stored. A file
// with another content than its first (a new version, #1659) is listed too,
// with `content`: a mark that changes with it, so an open page can load it
// again (nothing about the versions themselves).
export const FILE_NAMES_MAX = 200;
export async function fileNamesFor(user: Identity, ids: string[]) {
  const wanted = [...new Set(ids.map((x) => x.toLowerCase()))].slice(0, FILE_NAMES_MAX);
  const renamed = wanted.length
    ? await all<{ id: string; former_names: string | null; content_key: string | null }>(
        `SELECT id,former_names,content_key FROM files WHERE id IN (${wanted.map(() => "?").join(",")}) AND (former_names IS NOT NULL OR content_key IS NOT NULL) AND deleted_at IS NULL`,
        ...wanted,
      )
    : [];
  const files: { id: string; name: string; former: string[]; content?: string }[] = [];
  for (const row of renamed) {
    try {
      const file = await readableFile(user, row.id);
      if (!file.name) continue;
      if (file.page_id && (await isEncryptedPage(await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", file.page_id)))) continue;
      const former = formerNames(row.former_names);
      const content = row.content_key ? createHash("sha256").update(row.content_key).digest("hex").slice(0, 12) : null;
      if (former.length || content) files.push({ id: file.id, name: file.name, former, ...(!!content && { content }) });
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
    }
  }
  return { files };
}
