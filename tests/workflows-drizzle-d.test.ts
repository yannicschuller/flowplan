// Pins behaviour of workflow checks whose SQL moved to the query builder
// (modules/workflows/validate.ts): approvers must be members and never
// guests of the workspace; people of a task or notification must be
// members (guests count); a record template must belong to the database.
import { z } from "zod";
import type { WorkflowNode } from "../modules/workflows/node-schema";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-workflow-drizzle-d-"));
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("Olga"),
  editor = await user("Emil"),
  guest = await user("Gina"),
  outsider = await user("Otto");
const wid = await createWorkspace(owner.id, "Flows");
const space = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
const act = async <Input extends { action: string }>(body: Input, who = owner): Promise<any> => await command(who, body);
let seq = 0;
const nid = () => `n_k${String(++seq).padStart(5, "0")}`;
const node = (type: string, config: WorkflowNode["config"]) => ({ id: nid(), type, typeVersion: 1, label: `Schritt ${seq}`, note: "", position: { x: seq * 10, y: 0 }, disabled: false, config });
const chain = (...nodes: ReturnType<typeof node>[]) => ({
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ id: `e_${i + 1}`, from: { node: nodes[i].id, port: "out" }, to: { node: n.id, port: "in" } })),
});
const manual = () => node("trigger.manual", { inputs: [] });
function checkIssues(value: Awaited<ReturnType<typeof command>>): asserts value is { code: string }[] {
  z.array(z.object({ code: z.string() })).parse(value);
}
async function issuesOf(title: string, ...nodes: ReturnType<typeof node>[]) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "workflow", title })).id;
  const saved = await act({ action: "workflow.draft", pageId, graph: chain(manual(), ...nodes) });
  const issues: unknown = saved.issues;
  checkIssues(issues);
  return issues.map((i) => i.code);
}

test("approvers: members only, never a guest of the workspace", async () => {
  assert.ok(!(await issuesOf("Mitglied", node("logic.approval", { approvers: [editor.id], message: "ok?" }))).includes("unknown_person"));
  assert.ok((await issuesOf("Gast", node("logic.approval", { approvers: [guest.id], message: "ok?" }))).includes("unknown_person"));
  assert.ok((await issuesOf("Fremd", node("logic.approval", { approvers: [outsider.id], message: "ok?" }))).includes("unknown_person"));
});

test("notification recipients: any member (a guest too), nobody outside", async () => {
  assert.ok(!(await issuesOf("Gast als Empfänger", node("notify.person", { to: [guest.id], message: "Hallo" }))).includes("unknown_person"));
  assert.ok((await issuesOf("Fremder Empfänger", node("notify.person", { to: [outsider.id], message: "Hallo" }))).includes("unknown_person"));
});

test("a record template must belong to the database", async () => {
  const db = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Aufgaben" })).id;
  const other = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Andere" })).id;
  const template = id();
  await run("INSERT INTO row_templates(id,page_id,name,cells,html) VALUES(?,?,?,?,?)", template, other, "Vorlage", "{}", "");
  const wrong = await issuesOf("Fremde Vorlage", node("action.record.create", { database: db, values: {}, template }));
  assert.ok(wrong.includes("unknown_template"));
  const right = await issuesOf("Eigene Vorlage", node("action.record.create", { database: other, values: {}, template }));
  assert.ok(!right.includes("unknown_template"));
});
