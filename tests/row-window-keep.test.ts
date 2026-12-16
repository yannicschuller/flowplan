// A change shown before the server answered stays in a large database's
// window after the reload (modules/database-model/ui/page-rows.ts keepInWindow): the
// reload keeps the window's records until the view loads them anew, so the
// optimistic layer's records are kept in them instead of the old value
// showing for a moment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keepInWindow, withPageRows } from "../modules/database-model/ui/page-rows";
import type { Row } from "../modules/shared/types";

const row = (id: string, status: string): Row => ({ id, page_id: "db", position: 1, version: 1, created_at: "", updated_at: "", created_by: "", updated_by: "", cells: { status } });
const window = { viewId: "v", query: "A-100005", searchIn: "", all: false, total: 1, cursor: "7.p", spec: "s", version: 1 };
const setStatus =
  (status: string) =>
  <T extends { rows?: Row[] }>(data: T): T => ({ ...data, rows: (data.rows || []).map((r) => ({ ...r, cells: { ...r.cells, status } })) });

test("after the reload of a large database the change stays in the kept window", () => {
  const before = { page: { id: "db" }, rows: [row("r1", "Erledigt")], rowsCursor: "7.p", rowsPaged: { total: 65000 }, rowsWindow: window };
  // The reload after the command: new cursor, the window's records kept.
  const none: Row[] = [];
  const reloaded = withPageRows({ page: { id: "db" }, rows: none, rowsCursor: "8.p", rowsPaged: { total: 65000 } }, before);
  assert.equal(reloaded.rows[0]?.cells.status, "Erledigt");
  const kept = keepInWindow(reloaded, setStatus("Nicht begonnen"));
  assert.equal(kept.rows[0]?.cells.status, "Nicht begonnen");
  // Everything else is the reload's: the view still loads the window anew.
  assert.equal(kept.rowsCursor, "8.p");
  assert.ok("rowsWindow" in kept);
  assert.equal(kept.rowsWindow, window);
});

test("records of a small database come from the reload as they are", () => {
  const data = { page: { id: "db" }, rows: [row("r1", "Erledigt")], rowsCursor: "8.p" };
  assert.equal(keepInWindow(data, setStatus("Nicht begonnen")), data);
});

test("no window yet, or a layer that no longer fits: nothing changes", () => {
  const none: Row[] = [];
  const noWindow = { page: { id: "db" }, rows: none, rowsCursor: "8.p", rowsPaged: { total: 65000 } };
  assert.equal(keepInWindow(noWindow, setStatus("x")), noWindow);
  const data = { page: { id: "db" }, rows: [row("r1", "Erledigt")], rowsCursor: "8.p", rowsPaged: { total: 65000 }, rowsWindow: window };
  assert.equal(
    keepInWindow(data, () => {
      throw new Error("gone");
    }),
    data,
  );
});
