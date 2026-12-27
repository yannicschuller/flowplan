// Folders (#1658) on a share link or a publication: read-only for everyone.
// Whoever opens the link sees the folder's files (name, size, date) and the
// link's pages below it, sorted and a window at a time, previews and
// downloads them – never uploads, renames or moves, also not with a link
// that lets guests edit (lib/publication.ts publicPage). Who uploaded or
// sent a file is not shown.
import { all, one } from "./db";
import { FOLDER_WINDOW, folderFiles, type FolderFile, type FolderSort } from "./folders";
import type { Page } from "./types";

export type PublicFolderFile = Omit<FolderFile, "createdBy" | "sentBy">;
export type PublicFolderState = { sort: Exclude<FolderSort, "person">; dir: "asc" | "desc"; view: "list" | "tiles"; part: number };

// The state in the page's address (?sort=, ?dir=, ?view=, ?part=).
export function publicFolderState(query: Record<string, string | string[] | undefined> = {}): PublicFolderState {
  const value = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : "");
  const sort = (["name", "date", "size", "kind"] as const).find((s) => s === value("sort")) ?? "name";
  const part = Math.floor(Number(value("part")));
  return { sort, dir: value("dir") === "desc" ? "desc" : "asc", view: value("view") === "tiles" ? "tiles" : "list", part: part > 1 && part < 100_000 ? part : 1 };
}
export function publicFolderQuery(state: PublicFolderState, changes: Partial<PublicFolderState> = {}): string {
  const next = { ...state, ...changes };
  const params = new URLSearchParams();
  if (next.sort !== "name") params.set("sort", next.sort);
  if (next.dir !== "asc") params.set("dir", next.dir);
  if (next.view !== "list") params.set("view", next.view);
  if (next.part > 1) params.set("part", String(next.part));
  // Not `size`: Safari knows it only since 17.
  const query = params.toString();
  return query && `?${query}`;
}

// `page`: checked by the caller (publicPage). Every address goes through the
// link, which checks each request (lib/publication.ts publicFile).
export async function publicFolder(token: string, page: Page, state: PublicFolderState) {
  const { files, total, bytes } = await folderFiles(page.id, { sort: state.sort, dir: state.dir, offset: (state.part - 1) * FOLDER_WINDOW });
  return {
    files: files.map(({ createdBy: _by, sentBy: _sent, ...file }): PublicFolderFile => ({ ...file, url: `/api/share/${encodeURIComponent(token)}/files/${file.id}` })),
    total,
    bytes,
    parts: Math.max(1, Math.ceil(total / FOLDER_WINDOW)),
  };
}

// Whether a page can be opened without an account: it, a page above it or
// its space is published, or a link includes it. For the question before a
// move (lib/folders.ts moveCheck).
export async function pageIsPublic(page: Pick<Page, "id" | "space_id">): Promise<boolean> {
  const tokens = await all<{ token: string }>(
    `WITH RECURSIVE up(id) AS (SELECT id FROM pages WHERE id=? UNION SELECT p.parent_id FROM pages p JOIN up u ON p.id=u.id WHERE p.parent_id IS NOT NULL)
     SELECT p.public_token token FROM pages p JOIN up u ON u.id=p.id WHERE p.public_token IS NOT NULL
     UNION SELECT s.token FROM share_links s JOIN up u ON u.id=s.root_id
     UNION SELECT p.public_token token FROM publications b JOIN pages p ON p.id=b.page_id WHERE b.space_id=? AND p.public_token IS NOT NULL`,
    page.id,
    page.space_id,
  );
  const { publicTree } = await import("./publication");
  for (const { token } of tokens) {
    try {
      if ((await publicTree(token)).pages.some((p) => p.id === page.id)) return true;
    } catch {
      // Ended or expired: opens nothing.
    }
  }
  return false;
}

// A file that lies in this folder (not in the trash).
export const inFolder = async (page: Pick<Page, "id">, fileId: string) =>
  !!(await one("SELECT 1 FROM files WHERE id=? AND page_id=? AND in_folder=1 AND deleted_at IS NULL", fileId, page.id));
