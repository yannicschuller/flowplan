// "Rückgängig" for duplicated records (modules/app-shell/undo.ts, rows.bulk
// "duplicate"): the copies the server answered with go to the trash, on the
// version they have after the reload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { undoFor, type UndoState } from "../modules/app-shell/undo";
import type { Page, Row } from "../modules/shared/types";

const page = { workspace_id: "w", icon: "", cover: "", created_by: "u", updated_at: "", locked: 0, public_token: null, full_width: 0, font: "",
  id: "db", parent_id: null, space_id: "s", title: "DB", kind: "database", deleted_at: null, position: 0 } as Page;
const row = (id: string, version = 1): Row => ({
  id, page_id: "db", cells: { title: id }, version, position: 0, created_at: "", updated_at: "", created_by: "u", updated_by: "u",
});
const workspace = { id: "w", name: "Workspace", icon: "", role: "owner" as const };
const state = (rows: Row[]): UndoState => ({
  boot: {
    pages: [page], workspace, workspaces: [workspace], favorites: [], members: [], notifications: [],
    user: { id: "u", name: "User", email: "u@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" },
    spaces: [{ id: "s", workspace_id: "w", name: "Space", icon: "", visibility: "team", owner_id: "u" }],
  },
  data: { page, database: { page_id: "db", version: 1, fields: [{ id: "title", name: "Name", type: "text" }], views: [] }, rows },
});

test("duplicated records go to the trash again", () => {
  const command = { action: "rows.bulk", pageId: "db", operation: "duplicate", rows: [{ id: "r1", version: 1 }, { id: "r2", version: 1 }] };
  // Without the server's ids there is nothing to take back.
  assert.equal(undoFor(command, state([row("r1"), row("r2")])), null);
  const plan = undoFor(command, state([row("r1"), row("r2")]), null, { count: 2, snapshotId: "s", ids: ["c1", "c2"] })!;
  assert.equal(plan.message, "2 Einträge dupliziert");
  // c1 was changed once after the reload; c2 is not loaded (a paged window).
  assert.deepEqual(plan.commands(state([row("r1"), row("r2"), row("c1", 2)])), [
    { action: "rows.bulk", pageId: "db", operation: "delete", rows: [{ id: "c1", version: 2 }, { id: "c2", version: 1 }] },
  ]);
  const one = undoFor({ ...command, rows: [{ id: "r1", version: 1 }] }, state([row("r1")]), null, { count: 1, snapshotId: "s", ids: ["c1"] })!;
  assert.equal(one.message, "1 Eintrag dupliziert");
});
