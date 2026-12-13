import { z } from "zod";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-checklist-concurrency-"));
const { id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { noteGettingStarted } = await import("../modules/onboarding/getting-started");

test("overlapping checklist events keep distinct completions and claim each item once", async () => {
  const userId = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", userId, userId, "Ada", "ada@example.test");
  const workspaceId = await createWorkspace(userId, "Ada");
  await run("INSERT INTO getting_started(user_id,workspace_id,started_at,done) VALUES(?,?,?,?)", userId, workspaceId, 1, '{"app":5}');
  const [page, task, ...imports] = await Promise.all([
    noteGettingStarted(userId, workspaceId, "page", 10),
    noteGettingStarted(userId, workspaceId, "task", 11),
    noteGettingStarted(userId, workspaceId, "import", 12),
    noteGettingStarted(userId, workspaceId, "import", 13),
  ]);
  assert.equal(page, true);
  assert.equal(task, true);
  assert.equal(imports.filter(Boolean).length, 1);
  const row = await one<{ done: string }>("SELECT done FROM getting_started WHERE user_id=? AND workspace_id=?", userId, workspaceId);
  assert.deepEqual(JSON.parse(row!.done), { app: 5, page: 10, task: 11, import: imports[0] ? 12 : 13 });
});

test("restarting a legacy checklist preserves its start, prior answers and first import timestamp", async () => {
  const { command } = await import("../modules/api/api");
  const userId = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", userId, userId, "Ben", "ben@example.test");
  const user = (await one<Identity>("SELECT * FROM users WHERE id=?", userId))!;
  const workspaceId = await createWorkspace(userId, "Ben");
  await run("INSERT INTO getting_started(user_id,workspace_id,started_at,hidden_at,goal,source,done) VALUES(?,?,?,?,?,?,?)",
    userId, workspaceId, 5, 8, "team", "notion", '{"page":6,"import":7}');
  const read = () => one<{ started_at: number; hidden_at: number | null; goal: string; source: string; done: string }>(
    "SELECT started_at,hidden_at,goal,source,done FROM getting_started WHERE user_id=? AND workspace_id=?", userId, workspaceId);
  await command(user, { action: "gettingStarted.start", workspaceId, imported: true });
  const restarted = (await read())!;
  assert.deepEqual({ ...restarted, done: JSON.parse(restarted.done) }, {
    started_at: 5, hidden_at: null, goal: "team", source: "notion", done: { page: 6, import: 7 },
  });
  await run("UPDATE getting_started SET done=? WHERE user_id=? AND workspace_id=?", "invalid legacy JSON", userId, workspaceId);
  await command(user, { action: "gettingStarted.start", workspaceId, imported: true });
  assert.equal(z.number().safeParse(JSON.parse((await read())!.done).import).success, true);
});
