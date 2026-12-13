import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CommandRunner } from "../modules/platform/command-runner";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-batch-recurring-"));
const { id, run, transaction } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { runTasksBatch } = await import("../modules/api/my-tasks-batch");
const { myTasks } = await import("../modules/tasks/doc-tasks");

test("batch completion uses the caller's day for repeats and dispatches inside the transaction", async () => {
  const user = { id: id(), name: "Anna", email: "anna@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", user.id, user.id, user.name, user.email);
  const workspaceId = await createWorkspace(user.id, "Team");
  await command(user, { action: "task.add", workspaceId, text: "Water plants", today: "2032-02-01" });
  const task = (await myTasks(user, workspaceId)).find((item) => item.text === "Water plants");
  assert.ok(task);
  const where = { pageId: task.pageId, index: task.index, text: task.text };
  await command(user, { action: "task.update", ...where, due: "2032-02-01", repeat: "daily/2/done" });

  const today = "2032-02-28";
  const calls: Parameters<CommandRunner>[] = [];
  const batch = { items: [{ kind: "task", ...where }], op: { kind: "done", today } };
  const result = await transaction(() => runTasksBatch(user, batch, (...args) => {
    calls.push(args);
    return command(...args);
  }), user);

  assert.equal(result.done, 1);
  const open = (await myTasks(user, workspaceId)).filter((item) => item.pageId === task.pageId);
  assert.deepEqual(
    { due: open.map((item) => item.due), calls },
    { due: ["2032-03-01"], calls: [[user, { action: "task.update", ...where, rowId: null, checked: true, today }, true]] },
  );
});
