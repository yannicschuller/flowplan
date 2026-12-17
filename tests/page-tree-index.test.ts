// The page tree's levels (modules/shared/page-tree-index.ts), shared by the
// sidebar (modules/app-shell/ui/shell-data/use-workspace-view.ts) and the
// navigation API (modules/api/navigation.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { pageTreeIndex, type TreePage } from "../modules/shared/page-tree-index";

const page = (id: string, more: Partial<TreePage> = {}): TreePage => ({ id, space_id: "s", parent_id: null, parent_row_id: null, deleted_at: null, template_draft: null, archived_at: null, ...more });
const ids = (index: Map<string, TreePage[]>) => Object.fromEntries([...index].map(([key, list]) => [key, list.map((p) => p.id)]));

test("levels by parent, record and space, in the order given", () => {
  const pages = [
    page("db"),
    page("a", { parent_id: "db" }),
    page("r1", { parent_id: "db", parent_row_id: "row1" }),
    page("r2", { parent_id: "db", parent_row_id: "hidden" }),
    page("b"),
    page("t", { space_id: "other" }),
  ];
  assert.deepEqual(ids(pageTreeIndex(pages, [{ pageId: "db", rowId: "row1" }])), {
    "space:s": ["db", "b"],
    db: ["a", "r2"],
    "row:db:row1": ["r1"],
    "space:other": ["t"],
  });
});

test("trash, template drafts and archived pages leave the tree; their children move to the space", () => {
  const pages = [
    page("gone", { deleted_at: "2026-01-01" }),
    page("draft", { template_draft: "x" }),
    page("old", { archived_at: "2026-01-01" }),
    page("c1", { parent_id: "gone" }),
    page("c2", { parent_id: "draft" }),
    page("c3", { parent_id: "old" }),
    page("c4", { parent_id: "unknown" }),
  ];
  assert.deepEqual(ids(pageTreeIndex(pages, undefined)), { "space:s": ["c1", "c2", "c3", "c4"] });
});
