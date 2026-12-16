import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-activity-future-"));
await import("../modules/api/data-steps");
const { one, run, id } = await import("../modules/platform/db");
const { createPage, createWorkspace } = await import("../modules/workspaces/seed");
const { drainRowActivity } = await import("../modules/databases/row-activity");

test("unknown stored field and activity kinds allow subsequent notes to drain", async () => {
  const user = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", user, user, "Ada", "ada@example.test");
  const workspace = await createWorkspace(user, "Team", false, false);
  const space = await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", workspace);
  assert.ok(space);
  const page = await createPage(workspace, space.id, user, "Tasks", "database");
  const field = { id: "future", name: "Future", type: "future-field" };
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([field]), page);
  const row = id();
  const via = JSON.stringify({ k: "future-source" });
  for (const [at, value] of ["first", "second"].entries()) {
    await run("INSERT INTO row_activity_queue(row_id,page_id,old_cells,new_cells,via,at) VALUES(?,?,?,?,?,?)",
      row, page, "{}", JSON.stringify({ future: value }), at === 0 ? via : null, at);
  }
  await drainRowActivity(1);
  const first = await one<{ via: string }>("SELECT via FROM row_activity WHERE row_id=? AND at=0", row);
  assert.equal(first?.via, via);
  const second = await one<{ new_value: string }>("SELECT new_value FROM row_activity WHERE row_id=? AND at=1", row);
  assert.equal(second?.new_value, JSON.stringify("second"));
});
