import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ai-creation-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.FLOWPLAN_AI;
const { enterContentLocale } = await import("../modules/platform/content-locale");
const { id, one, run } = await import("../modules/platform/db");
const { registerCommandRunner, registeredCommandRunner } = await import("../modules/platform/command-runner");
const { command } = await import("../modules/api/api");
const { createPage, createWorkspace } = await import("../modules/workspaces/seed");
const { runActions } = await import("../modules/ai/actions");
const { runPlan } = await import("../modules/ai/plan");

test("AI creation results without IDs", async (t) => {
  enterContentLocale("en");
  const user = { id: id(), name: "Ada", email: "ada@example.test", groups: [], isAdmin: true, disabled: 0, created_at: "" };
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", user.id, user.id, user.name, user.email);
  const workspaceId = await createWorkspace(user.id, "Team", false, false);
  const space = await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", workspaceId);
  assert.ok(space);
  const spaceId = space.id;
  const pageId = await createPage(workspaceId, spaceId, user.id, "Notes");
  const databaseId = await createPage(workspaceId, spaceId, user.id, "Tasks", "database");
  await command(user, { action: "admin.ai", settings: { enabled: true, provider: { kind: "ollama", baseUrl: "https://ai.example.test", model: "chat", embeddingModel: "" } } });

  const runner = registeredCommandRunner();
  t.after(() => registerCommandRunner(runner));
  const creations: string[] = [];
  registerCommandRunner(async (actor, body, withinTransaction) => {
    const result = await command(actor, body, withinTransaction);
    if (body.action !== "page.create" && body.action !== "row.create") return result;
    createdResult(result);
    creations.push(body.action);
    return body.title === "Independent" ? result : {};
  });

  const page = { tool: "create_page", spaceId, title: "Parent" };
  const record = { tool: "create_record", databaseId, cells: { title: "Task" } };

  await t.test("a failed plan step skips its dependents and lets independent steps run", async () => {
    const { results } = await runPlan(user, {
      workspaceId,
      steps: [
        { index: 0, step: { ...page, ref: "$parent" } },
        { index: 1, step: { ...page, parentId: "$parent", title: "Child" } },
        { index: 2, step: { ...record, ref: "$task" } },
        { index: 3, step: { tool: "insert_link", pageId, targetPageId: databaseId, targetRowId: "$task" } },
        { index: 4, step: { ...page, title: "Independent" } },
      ],
    });
    assert.deepEqual(results.slice(0, 4), [
      { index: 0, tool: page.tool, ok: false, error: "Ungültige Eingabe." },
      { index: 1, tool: page.tool, ok: false, skipped: true, error: "Ein Schritt, von dem dieser abhängt, wurde nicht ausgeführt." },
      { index: 2, tool: record.tool, ok: false, error: "Ungültige Eingabe." },
      { index: 3, tool: "insert_link", ok: false, skipped: true, error: "Ein Schritt, von dem dieser abhängt, wurde nicht ausgeführt." },
    ]);
    assert.deepEqual(creations, ["page.create", "row.create", "page.create"]);
    assert.equal(results[4].ok, true);
    assert.ok(results[4].pageId);
  });

  await t.test("actions report failure without offering undo", async () => {
    creations.length = 0;
    const actions = await runActions(user, { workspaceId, actions: [page, record] });
    assert.deepEqual(creations, ["page.create", "row.create"]);
    assert.deepEqual(actions.results, [
      { index: 0, tool: page.tool, ok: false, error: "Ungültige Eingabe." },
      { index: 1, tool: record.tool, ok: false, error: "Ungültige Eingabe." },
    ]);
  });
});
