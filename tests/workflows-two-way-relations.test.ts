// Workflow record nodes writing a two-way relation (#1342): a live run
// creates or updates a record whose relation property has a back relation,
// and the other database's record gets the link, written with the runner's
// rights (a runner who may not edit the other database is still refused).
// Relation values given as a list render their placeholders, in live and
// dry runs alike.
import { z } from "zod";
import type { JsonMembers } from "../modules/shared/json-value";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-relations-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { drainWorkflows } = await import("../modules/workflows/queue");
const { workflowGet } = await import("../modules/workflows/commands");
const { withReadMemo } = await import("../modules/platform/read-memo");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  editor = await user("editor");
const wid = await createWorkspace(owner.id, "Relations"),
  boot = await bootstrap(owner, wid);
const space = boot.spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const response = z.looseObject({ id: z.string().optional(), ok: z.boolean().optional(), runId: z.string().optional() });
const act = async (body: JsonMembers, who = owner) => response.parse(await command(who, body));
const get = async (path: string, who = owner) => {
  const url = new URL(`http://x/api/${path}`);
  const result = await withReadMemo(async () => await workflowGet(who, url.pathname.slice(5).split("/"), url));
  return z.object({ status: z.string(), timeline: z.array(z.object({ nodeId: z.string(), output: z.unknown() })) }).parse(result);
};
const makeDatabase = async (title: string, fields: Field[]) => {
  const pid = z.string().parse((await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title })).id);
  await act({ action: "database.update", pageId: pid, version: (await database(pid)).version, fields, views: (await database(pid)).views });
  return pid;
};
const clients = await makeDatabase("Clients", [{ id: "name", name: "Name", type: "text" }]);
const projects = await makeDatabase("Projects", [
  { id: "title", name: "Title", type: "text" },
  { id: "client", name: "Client", type: "relation", relationPage: clients },
]);
// The relation both ways: each client gets a "Projects" property.
{
  const db = await database(projects);
  await act({ action: "database.update", pageId: projects, version: db.version, fields: db.fields, views: db.views, relation: { fieldId: "client", enabled: true, name: "Projects", targetVersion: (await database(clients)).version } });
}
const inverse = (await database(clients)).fields.find((f) => f.type === "relation")!.id;
const cells = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const client = async (name: string) => z.string().parse((await act({ action: "row.create", pageId: clients, cells: { name } })).id);
const projectNamed = async (title: string) => await one<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=? AND cells LIKE ?", projects, `%"${title}"%`);

let seq = 0;
const nid = () => `n_r${String(++seq).padStart(5, "0")}`;
const node = (type: string, config: JsonMembers) => ({ id: nid(), type, typeVersion: 1, label: `${type.split(".").pop()} ${seq}`, note: "", position: { x: seq * 10, y: 0 }, disabled: false, config });
const chain = (...nodes: ReturnType<typeof node>[]) => ({
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ id: `e_${i + 1}`, from: { node: nodes[i].id, port: "out" }, to: { node: n.id, port: "in" } })),
});
async function workflow(title: string, graph: ReturnType<typeof chain>, who = owner, activate = true) {
  const pageId = z.string().parse((await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "workflow", title }, who)).id);
  await act({ action: "workflow.draft", pageId, graph }, who);
  if (activate) {
    const result = await act({ action: "workflow.activate", pageId }, who);
    assert.equal(result.ok, true, JSON.stringify(result.issues));
  }
  return pageId;
}
const runsOf = async (pageId: string) => await all<{ id: string; status: string; error: string | null }>("SELECT id,status,error FROM workflow_runs WHERE page_id=? ORDER BY created_at,seq", pageId);
const manual = () => node("trigger.manual", { inputs: [{ name: "Title", type: "text" }, { name: "Client", type: "text" }, { name: "Record", type: "text" }] });

test("a live run creates a record with a two-way relation; the other side gets the link (list of placeholders)", async () => {
  const trigger = manual();
  const create = node("action.record.create", { database: projects, values: { title: `{{${trigger.id}.inputs.Title}}`, client: [`{{${trigger.id}.inputs.Client}}`] } });
  const pageId = await workflow("Create linked", chain(trigger, create));
  const acme = await client("Acme");
  await act({ action: "workflow.run", pageId, inputs: { Title: "Website", Client: acme } });
  await drainWorkflows();
  const [r] = await runsOf(pageId);
  assert.equal(r.status, "succeeded", r.error ?? "");
  const made = await projectNamed("Website");
  assert.ok(made);
  assert.deepEqual(JSON.parse(made.cells).client, [acme]);
  assert.deepEqual((await cells(acme))[inverse], [made.id]);
  await act({ action: "workflow.pause", pageId });
});

test("a live run updates a record's two-way relation; the old link goes, the new one comes on the other side", async () => {
  const trigger = manual();
  const update = node("action.record.update", { record: `{{${trigger.id}.inputs.Record}}`, values: { client: `{{${trigger.id}.inputs.Client}}` } });
  const pageId = await workflow("Relink", chain(trigger, update));
  const first = await client("First"),
    second = await client("Second");
  const project = z.string().parse((await act({ action: "row.create", pageId: projects, cells: { title: "Shop", client: [first] } })).id);
  assert.deepEqual((await cells(first))[inverse], [project]);
  await act({ action: "workflow.run", pageId, inputs: { Record: project, Client: second } });
  await drainWorkflows();
  const [r] = await runsOf(pageId);
  assert.equal(r.status, "succeeded", r.error ?? "");
  assert.deepEqual((await cells(project)).client, [second]);
  assert.deepEqual((await cells(second))[inverse], [project]);
  assert.deepEqual((await cells(first))[inverse] ?? [], []);
  await act({ action: "workflow.pause", pageId });
});

test("a runner who may not edit the other database is refused; nothing is written", async () => {
  const trigger = manual();
  const create = node("action.record.create", { database: projects, values: { title: `{{${trigger.id}.inputs.Title}}`, client: [`{{${trigger.id}.inputs.Client}}`] } });
  const pageId = await workflow("Not mine", chain(trigger, create), editor);
  const other = await client("Other");
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'','viewer','page',?)", clients, editor.id, wid);
  try {
    await act({ action: "workflow.run", pageId, inputs: { Title: "Refused", Client: other } }, editor);
    await drainWorkflows();
    const [r] = await runsOf(pageId);
    assert.equal(r.status, "failed");
    assert.match(r.error ?? "", /Keine Berechtigung/);
    assert.equal(await projectNamed("Refused"), undefined);
    assert.deepEqual((await cells(other))[inverse] ?? [], []);
  } finally {
    await run("DELETE FROM grants WHERE resource_id=? AND user_id=?", clients, editor.id);
    await act({ action: "workflow.pause", pageId }, editor);
  }
});

test("a dry run renders placeholders inside a list of relation values, as the live run does", async () => {
  const trigger = node("trigger.record.created", { database: clients });
  const create = node("action.record.create", { database: projects, values: { title: "Onboarding", client: [`{{${trigger.id}.record.id}}`] } });
  const pageId = await workflow("Dry", chain(trigger, create), owner, false);
  const sample = await client("Sample");
  const dry = await act({ action: "workflow.test", pageId, mode: "dry", data: { kind: "record", rowId: sample } });
  assert.equal(dry.ok, true, JSON.stringify(dry));
  await drainWorkflows();
  const detail = await get(`workflow-runs/${dry.runId}`);
  const out = z.object({ wouldCreate: z.object({ cells: z.unknown() }) }).parse(detail.timeline.find((s) => s.nodeId === create.id)?.output);
  assert.deepEqual(out.wouldCreate.cells, { title: "Onboarding", client: [sample] });
  assert.equal(await projectNamed("Onboarding"), undefined);
  // A test run writes what the dry run showed; the other side gets the link.
  const live = await act({ action: "workflow.test", pageId, mode: "test", data: { kind: "record", rowId: sample } });
  await drainWorkflows();
  assert.equal((await get(`workflow-runs/${live.runId}`)).status, "succeeded");
  const made = await projectNamed("Onboarding");
  assert.ok(made);
  assert.deepEqual(JSON.parse(made.cells).client, [sample]);
  assert.deepEqual((await cells(sample))[inverse], [made.id]);
});
