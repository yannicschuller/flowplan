import { all } from "./db";
import { foldersWideFromAbove } from "./folder-width";
import type { Page } from "./types";

// The same for a shared folder: also through a folder above the shared one,
// so visitors see it as wide as in the app.
export async function folderWideFromAbove(page: Pick<Page, "id" | "parent_id" | "kind">): Promise<boolean> {
  if (page.kind !== "folder" || !page.parent_id) return false;
  const chain = await all<Page>(
    "WITH RECURSIVE up(id,parent_id,kind,full_width_below,depth) AS (SELECT id,parent_id,kind,full_width_below,0 FROM pages WHERE id=? UNION ALL SELECT p.id,p.parent_id,p.kind,p.full_width_below,u.depth+1 FROM pages p JOIN up u ON p.id=u.parent_id WHERE p.kind='folder' AND p.deleted_at IS NULL AND u.depth<100) SELECT id,parent_id,kind,full_width_below FROM up",
    page.id,
  );
  return foldersWideFromAbove(chain).has(page.id);
}
