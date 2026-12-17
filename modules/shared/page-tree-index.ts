import type { Page } from "./types";

// What the tree needs of a page: the browser passes its decrypted pages,
// the server the stored ones (modules/api/navigation.ts).
export type TreePage = Pick<Page, "id" | "space_id" | "parent_id" | "parent_row_id" | "deleted_at" | "template_draft" | "archived_at">;
export type TreeRecord = { pageId: string; rowId: string };

// The page tree's levels in one pass: sub-pages per parent ("<page id>"),
// pages below a readable record ("row:<database>:<record>", #231), top-level
// pages per space ("space:<id>"), each in the order given. Pages in the
// trash, drafts of saved templates (#461) and archived pages (#806) leave
// the tree; a page whose parent is not in it sits at its space's top level,
// one below a record the person may not see sits below the database.
export function pageTreeIndex<P extends TreePage>(pages: readonly P[], recordParents: readonly TreeRecord[] | undefined): Map<string, P[]> {
  const treePages = pages.filter((p) => !p.deleted_at && !p.template_draft && !p.archived_at);
  const ids = new Set(treePages.map((p) => p.id));
  const records = new Set((recordParents || []).map((r) => `${r.pageId}:${r.rowId}`));
  const index = new Map<string, P[]>();
  for (const p of treePages) {
    const key = treeKey(p, ids, records);
    const list = index.get(key);
    if (list) list.push(p);
    else index.set(key, [p]);
  }
  return index;
}

function treeKey(p: TreePage, ids: ReadonlySet<string>, records: ReadonlySet<string>) {
  if (!p.parent_id || !ids.has(p.parent_id)) return `space:${p.space_id}`;
  return p.parent_row_id && records.has(`${p.parent_id}:${p.parent_row_id}`) ? `row:${p.parent_id}:${p.parent_row_id}` : p.parent_id;
}
