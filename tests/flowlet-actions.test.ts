// What a Flowlet does outside its frame (#1318, modules/flowlets/flowlet-actions.ts):
// declared actions, run by the workflow step "Flowlet action" as the
// workflow's runner and by the MCP tool as the token's person, and events
// that start workflows. Mostly the refusals: no approved grant, a blocked
// or switched-off Flowlet, viewers, guests, read tokens, the demo, hidden
// properties and records, encrypted spaces, another workspace, values the
// manifest does not declare, too many events – and no endless loop.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActionInput } from "../modules/flowlets/flowlet-actions";
import type { Field, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { mcpClient, type McpArguments } from "./helpers/mcp-response";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-flowlet-actions-"));
process.env.APP_URL = "https://flow.example.org";
const { run, one, all, id } = await import("../modules/platform/db");
const { writeZip } = await import("../modules/import-export/archive");
const { createWorkspace } = await import("../modules/workspaces/seed");
const flowlets = await import("../modules/flowlets/flowlets");
const { runFlowletAction, flowletPowers } = await import("../modules/flowlets/flowlet-actions");
const { emitFlowletEvent, EVENTS_PER_MINUTE } = await import("../modules/workflows/flowlet-events");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { drainWorkflows } = await import("../modules/workflows/queue");
const { exportWorkflow } = await import("../modules/workflows/portable");
const S = await import("./helpers/workflow-setup");
const { act, owner, editor, viewer, guest, node, chain, workflow, runsOf, stepsOf, outputOf, manual, makeDatabase, cells, wid, space } = S;

async function fails<T>(fn: () => T, status: number, message?: RegExp) {
  await assert.rejects(
    async () => fn(),
    (e: { status?: number; name?: string; message?: string }) => (e.status === status || (status === 400 && e.name === "ZodError")) && (!message || message.test(e.message || "")),
  );
}
const manifest = {
  manifestVersion: 2,
  name: "Bestellungen",
  version: "1.0.0",
  blocks: [{ type: "orders", label: "Orders" }],
  dataSources: {
    orders: { name: "Orders", properties: { title: { name: "Title", type: "text", required: true }, status: { name: "Status", type: "select" }, n: { name: "Count", type: "number" }, owner: { name: "Owner", type: "person" }, secret: { name: "Secret", type: "text" } } },
  },
  grants: ["records.read", "records.create", "records.update", "workflow.trigger"],
  actions: {
    add: { name: "Add order", source: "orders", op: "create", inputs: { title: { name: "Title", type: "text", required: true }, n: { name: "Count", type: "number" } }, values: { title: { input: "title" }, n: { input: "n" }, status: { value: "Open" } } },
    finish: { name: "Finish order", source: "orders", op: "update", values: { status: { value: "Done" } } },
    leak: { name: "Write secret", source: "orders", op: "update", inputs: { text: { name: "Text", type: "text", required: true } }, values: { secret: { input: "text" } } },
  },
  events: {
    ordered: { name: "Ordered", values: { title: { name: "Title", type: "text", required: true }, n: { name: "Count", type: "number" }, who: { name: "Who", type: "person" }, record: { name: "Record", type: "text" } } },
  },
};
type Patch = z.core.$loose["in"];
const bundle = async (patch: Patch = {}) =>
  await writeZip(new Map([["flowplan-plugin.json", Buffer.from(JSON.stringify({ ...manifest, ...patch }))], ["index.html", Buffer.from("<!doctype html>")]]));
const uploaded = z.object({ id: z.string(), hash: z.string() });
const actionStep = z.object({ nodes: z.array(z.looseObject({ type: z.string(), config: z.record(z.string(), z.unknown()) })) });
const upload = async (patch: Patch = {}, workspaceId = wid) => uploaded.parse(await flowlets.uploadFlowlet(owner, { workspaceId, zip: await bundle(patch) }));
const approve = async (f: { id: string; hash: string }) => await flowlets.approveFlowlet(owner, { pluginId: f.id, hash: f.hash, workspaceId: wid });

const fields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
  { id: "n", name: "Count", type: "number" },
  { id: "owner", name: "Owner", type: "person" },
  { id: "secret", name: "Secret", type: "text", access: { read: "owners", write: "owners" } },
];
const db = await makeDatabase("Bestellungen", fields);
const doc = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Seite" })).id;
const flowlet = await upload();
const properties = { title: "title", status: "status", n: "n", owner: "owner", secret: "secret" };
const binding = { database: db, properties };
const base = { workspaceId: wid, flowletId: flowlet.id, binding };
const add = async (who: Identity = editor, more: Partial<ActionInput> = {}) => await runFlowletAction(who, { ...base, action: "add", inputs: { title: "Papier", n: 3 }, ...more });
const newRow = async (c: Patch, who = owner) => createdResult(await act({ action: "row.create", pageId: db, cells: c }, who)).id;
const count = async () => (await one<{ n: number }>("SELECT count(*) n FROM rows WHERE page_id=?", db))!.n;

test("nothing runs before the grants are approved", async () => {
  await fails(() => add(), 403, /Freigabe/);
  await fails(() => emitFlowletEvent(editor, { pluginId: flowlet.id, pageId: doc, event: "ordered", values: { title: "x" } }), 403, /Freigabe/);
  assert.equal((await flowletPowers(editor, wid))[0].approved, null);
  await approve(flowlet);
  assert.ok((await flowletPowers(editor, wid))[0].approved!.includes("workflow.trigger"));
});

test("an action creates and updates one record, with fixed values and inputs", async () => {
  const made = await add();
  const c = await cells(made.recordId!);
  assert.equal(c.title, "Papier");
  assert.equal(c.status, "Open");
  assert.equal(c.n, 3);
  await runFlowletAction(editor, { ...base, action: "finish", recordId: made.recordId! });
  assert.equal((await cells(made.recordId!)).status, "Done");
  // An optional input left out leaves its property alone.
  assert.equal((await cells((await add(editor, { inputs: { title: "Ohne Anzahl" } })).recordId!)).n ?? null, null);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='flowlet.action' AND resource_id=?", flowlet.id));
});

test("inputs are checked against the manifest", async () => {
  const before = await count();
  await fails(() => add(editor, { inputs: {} }), 400, /fehlt/);
  await fails(() => add(editor, { inputs: { title: "x", n: "3" } }), 400, /Typ number/);
  await fails(() => add(editor, { inputs: { title: "x", status: "Done" } }), 400, /Unbekannter Wert/);
  for (const action of ["nope", "constructor", "__proto__", "toString"]) await fails(() => add(editor, { action }), 404);
  await fails(() => runFlowletAction(editor, { ...base, action: "finish" }), 400, /Datensatz fehlt/);
  // A property the action writes is not mapped.
  await fails(() => add(editor, { binding: { database: db, properties: { title: "title" } } }), 400);
  // A type that does not fit.
  await fails(() => add(editor, { binding: { database: db, properties: { ...properties, title: "n" } } }), 400);
  assert.equal(await count(), before);
});

test("only with the person's own rights: viewer, guest, stranger, read token, demo", async () => {
  const before = await count();
  await fails(() => add(viewer), 403);
  await fails(() => add(guest), 403);
  await fails(() => add({ ...editor, apiScope: "read" }), 403, /nur lesen/);
  await fails(() => add({ ...editor, apiScope: "clipper" }), 403);
  await fails(() => add({ ...editor, demo: true }), 403, /Demo/);
  const stranger = await S.user("stranger");
  await assert.rejects(() => add(stranger));
  await assert.rejects(() => flowletPowers(stranger, wid));
  await fails(() => flowletPowers(guest, wid), 403);
  assert.equal(await count(), before);
});

test("a hidden property and a hidden record stay out of reach", async () => {
  const row = await newRow({ title: "Geheim", secret: "alt" });
  await fails(() => runFlowletAction(editor, { ...base, action: "leak", recordId: row, inputs: { text: "neu" } }), 400);
  assert.equal((await cells(row)).secret, "alt");
  await act({ action: "row.access", pageId: db, rowId: row, access: "private", grants: [] });
  await fails(() => runFlowletAction(editor, { ...base, action: "finish", recordId: row }), 404);
  assert.notEqual((await cells(row)).status, "Done");
  // The answer never carries the hidden property.
  const made = await add();
  assert.equal("secret" in (made.record?.values ?? {}), false);
});

test("another workspace, a blocked, switched-off or withdrawn Flowlet, an encrypted space", async () => {
  const other = await createWorkspace(owner.id, "Andere");
  const foreign = await upload({ name: "Fremd" }, other);
  await fails(() => runFlowletAction(owner, { ...base, flowletId: foreign.id, action: "add", inputs: { title: "x" } }), 404);
  await fails(() => runFlowletAction(owner, { ...base, workspaceId: other, action: "add", inputs: { title: "x" } }), 404);
  const otherSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", other))!.id;
  const otherDb = createdResult(await act({ action: "page.create", workspaceId: other, spaceId: otherSpace, kind: "database", title: "Fremde DB" })).id;
  await fails(() => add(owner, { binding: { database: otherDb, properties } }), 404);
  for (const [off, on] of [["blocked=1", "blocked=0"], ["enabled=0", "enabled=1"]]) {
    await run(`UPDATE plugins SET ${off} WHERE id=?`, flowlet.id);
    await fails(() => add(), 404);
    await fails(() => emitFlowletEvent(editor, { pluginId: flowlet.id, pageId: doc, event: "ordered", values: { title: "x" } }), 404);
    assert.equal((await flowletPowers(editor, wid)).length, 0);
    await run(`UPDATE plugins SET ${on} WHERE id=?`, flowlet.id);
  }
  // Switched off for the workspace.
  await run("UPDATE workspaces SET modules_off='[\"marketplace\"]' WHERE id=?", wid);
  await assert.rejects(() => add());
  await assert.rejects(() => emitFlowletEvent(editor, { pluginId: flowlet.id, pageId: doc, event: "ordered", values: { title: "x" } }));
  await run("UPDATE workspaces SET modules_off=NULL WHERE id=?", wid);
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", space);
  try {
    await fails(() => add(), 409);
    await fails(() => emitFlowletEvent(editor, { pluginId: flowlet.id, pageId: doc, event: "ordered", values: { title: "x" } }), 409);
  } finally {
    await run("UPDATE spaces SET encrypted=0 WHERE id=?", space);
  }
  await add();
});

test("the grant of the action's kind is needed, not only an approval", async () => {
  // An approval that covers less than the manifest asks for.
  const grants = (await one<{ grants: string }>("SELECT grants FROM plugin_consents WHERE plugin_id=?", flowlet.id))!.grants;
  await run("UPDATE plugin_consents SET grants=? WHERE plugin_id=?", JSON.stringify(["records.read"]), flowlet.id);
  await fails(() => add(), 403);
  await fails(() => emitFlowletEvent(editor, { pluginId: flowlet.id, pageId: doc, event: "ordered", values: { title: "x" } }), 403);
  await run("UPDATE plugin_consents SET grants=? WHERE plugin_id=?", grants, flowlet.id);
});

// ---- Workflow step ----

const step = (config: Patch) => node("action.flowlet.run", { flowlet: flowlet.id, database: db, properties, ...config }, "Aktion");
const last = async (pageId: string) => (await runsOf(pageId)).at(-1)!;

test("the workflow step runs an action as the workflow's person; a dry run writes nothing", async () => {
  const t = node("trigger.manual", { inputs: [{ name: "titel", type: "text", required: true }, { name: "zahl", type: "text", required: false }] }, "Start");
  const s = step({ action: "add", inputs: { title: `Neu: {{${t.id}.inputs.titel}}`, n: `{{${t.id}.inputs.zahl}}` } });
  const { pageId } = await workflow("Aktion", chain(t, s), editor);
  await manual(pageId, { titel: "Stifte", zahl: "7" }, editor);
  await drainWorkflows();
  const r = await last(pageId);
  assert.equal(r.status, "succeeded", r.error || "");
  const out = await outputOf(r.id, s.id);
  const c = await cells(out.record.id);
  assert.equal(c.title, "Neu: Stifte");
  assert.equal(c.n, 7);
  assert.equal((await one<{ created_by: string }>("SELECT created_by FROM rows WHERE id=?", out.record.id))!.created_by, editor.id);
  const before = await count();
  await act({ action: "workflow.test", pageId, mode: "dry", data: { kind: "custom", output: { inputs: { titel: "Probe" } } } }, editor);
  await drainWorkflows();
  const dry = await last(pageId);
  assert.equal(dry.mode, "dry");
  assert.equal(dry.status, "succeeded", dry.error || "");
  assert.equal((await outputOf(dry.id, s.id)).wouldCreate.cells.title, "Neu: Probe");
  assert.equal(await count(), before);
  // A value that does not fit fails the step, nothing is written.
  await manual(pageId, { titel: "x", zahl: "viele" }, editor);
  await drainWorkflows();
  assert.equal((await last(pageId)).status, "failed");
  assert.equal(await count(), before);
});

test("the step fails when the Flowlet is blocked or the runner lost the right", async () => {
  const t = node("trigger.manual", { inputs: [] }, "Start");
  const { pageId } = await workflow("Gesperrt", chain(t, step({ action: "add", inputs: { title: "x" } })), editor);
  const before = await count();
  await run("UPDATE plugins SET blocked=1 WHERE id=?", flowlet.id);
  await manual(pageId, {}, editor);
  await drainWorkflows();
  assert.equal((await last(pageId)).status, "failed");
  await run("UPDATE plugins SET blocked=0 WHERE id=?", flowlet.id);
  assert.equal(await count(), before);
});

test("the editor's check names what is missing", async () => {
  const codes = async (nodes: ReturnType<typeof node>[]) => (await workflow("Prüfung", chain(...nodes), owner, false)).issues.map((i) => i.code);
  const t = node("trigger.manual", { inputs: [] }, "Start");
  assert.ok((await codes([t, step({ flowlet: "", action: "" })])).includes("unknown_flowlet"));
  assert.ok((await codes([t, step({ action: "weg" })])).includes("unknown_flowlet_action"));
  assert.ok((await codes([t, step({ action: "add" })])).includes("flowlet_input"));
  assert.ok((await codes([t, step({ action: "add", inputs: { title: "x" }, properties: { title: "title" } })])).includes("flowlet_mapping"));
  assert.ok((await codes([t, step({ action: "finish" })])).includes("no_record_trigger"));
  assert.ok((await codes([node("trigger.flowlet.event", { flowlet: flowlet.id, event: "weg" }), step({ action: "add", inputs: { title: "x" } })])).includes("unknown_flowlet_event"));
  const waiting = await upload({ name: "Wartet" });
  assert.ok((await codes([t, step({ flowlet: waiting.id, action: "add", inputs: { title: "x" } })])).includes("flowlet_not_approved"));
});

test("a workflow file names its Flowlet; imported elsewhere it is left to choose again", async () => {
  const t = node("trigger.manual", { inputs: [] }, "Start");
  const { pageId } = await workflow("Datei", chain(t, step({ action: "add", inputs: { title: "x" } })), owner, false);
  const file = await exportWorkflow(owner, pageId);
  assert.deepEqual(file.references[flowlet.id], { kind: "flowlet", title: "Bestellungen" });
  const target = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "workflow", title: "Kopie" })).id;
  await act({ action: "workflow.import", pageId: target, data: file });
  const copy = actionStep.parse((await exportWorkflow(owner, target)).graph).nodes.find((n) => n.type === "action.flowlet.run")!;
  assert.equal(copy.config.flowlet, flowlet.id);
  assert.deepEqual(copy.config.properties, properties);
  const other = await createWorkspace(owner.id, "Import");
  const otherSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", other))!.id;
  const away = createdResult(await act({ action: "page.create", workspaceId: other, spaceId: otherSpace, kind: "workflow", title: "Fremd" })).id;
  const result = await act({ action: "workflow.import", pageId: away, data: file });
  assert.ok(result.unresolved.some((u: { kind: string }) => u.kind === "flowlet"));
  const moved = actionStep.parse((await exportWorkflow(owner, away)).graph).nodes.find((n) => n.type === "action.flowlet.run")!;
  assert.ok(!moved.config.flowlet);
});

// ---- Events ----

const emit = async (values: Patch = { title: "Papier" }, who: Identity = editor, more: Patch = { pageId: doc }) => await emitFlowletEvent(who, { pluginId: flowlet.id, event: "ordered", values, ...more });
// The minute's budget of the tests before does not count here.
const freshPage = async () => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Frisch" })).id;

test("an event starts the workflows that wait for it, with its values as data from outside", async () => {
  const pageId = await freshPage();
  const t = node("trigger.flowlet.event", { flowlet: flowlet.id, event: "ordered" }, "Ereignis");
  const s = step({ action: "add", inputs: { title: `{{${t.id}.values.title}}`, n: `{{${t.id}.values.n}}` } });
  const w = await workflow("Bei Bestellung", chain(t, s));
  assert.deepEqual(await emit({ title: "Ordner", n: 2, who: viewer.id }, editor, { pageId }), { ok: true });
  await drainWorkflows();
  const [r] = await runsOf(w.pageId);
  assert.equal(r.status, "succeeded", r.error || "");
  const out = await outputOf(r.id, s.id);
  assert.equal((await cells(out.record.id)).title, "Ordner");
  // As the workflow's person, not as who caused the event.
  assert.equal((await one<{ created_by: string }>("SELECT created_by FROM rows WHERE id=?", out.record.id))!.created_by, owner.id);
  assert.equal((await outputOf(r.id, t.id)).page.id, pageId);
  // From the start page too.
  await emit({ title: "Start" }, editor, { workspaceId: wid });
  await drainWorkflows();
  assert.equal((await runsOf(w.pageId)).length, 2);
  await act({ action: "workflow.pause", pageId: w.pageId });
  // The values may not choose which record an update changes.
  const u = await workflow("Ziel aus Ereignis", chain(t, step({ action: "finish", record: `{{${t.id}.values.record}}` })), owner, false);
  assert.ok(u.issues.some((i) => /untrusted|unsafe|recipient|target/.test(i.code)), JSON.stringify(u.issues));
});

test("events: only declared ones and values, only where the person may edit", async () => {
  const pageId = await freshPage();
  const at = { pageId };
  await fails(() => emit({ title: "x" }, editor, { ...at, event: "constructor" }), 400);
  await fails(() => emit({ title: "x" }, editor, { ...at, event: "nope" }), 400);
  await fails(() => emit({}, editor, at), 400);
  await fails(() => emit({ title: 1 }, editor, at), 400);
  await fails(() => emit({ title: "x", more: "y" }, editor, at), 400);
  await fails(() => emit({ title: "x", who: id() }, editor, at), 400, /kein Mitglied/);
  await fails(() => emit({ title: "x".repeat(501) }, editor, at), 400);
  await fails(() => emit({ title: "x" }, viewer, at), 403);
  await fails(() => emit({ title: "x" }, viewer, { workspaceId: wid }), 403);
  await fails(() => emit({ title: "x" }, guest, at), 403);
  await fails(() => emit({ title: "x" }, { ...editor, demo: true }, at), 403);
  await assert.rejects(() => emit({ title: "x" }, editor, { pageId: id() }));
  await assert.rejects(() => emit({ title: "x" }, editor, {}));
  const other = await createWorkspace(editor.id, "Eigene");
  await fails(() => emit({ title: "x" }, editor, { workspaceId: other }), 404);
});

test("ten events a minute per person and page, then 429", async () => {
  const pageId = await freshPage();
  for (let i = 0; i < EVENTS_PER_MINUTE; i++) await emit({ title: `e${i}` }, editor, { pageId });
  await fails(() => emit({ title: "zu viel" }, editor, { pageId }), 429);
  await emit({ title: "andere Seite" }, editor, { pageId: await freshPage() });
});

test("no endless loop: the record an event's workflow writes does not start it again", async () => {
  const pageId = await freshPage();
  const byRecord = node("trigger.record.created", { database: db, includeForm: true }, "Neu");
  const event = node("trigger.flowlet.event", { flowlet: flowlet.id, event: "ordered" }, "Ereignis");
  const s = step({ action: "add", inputs: { title: "Kette" } });
  const graph = { nodes: [byRecord, event, s], edges: [S.edge(byRecord, s), S.edge(event, s)] };
  const w = await workflow("Schleife", graph);
  const before = await count();
  await emit({ title: "los" }, editor, { pageId });
  for (let i = 0; i < 10; i++) await drainWorkflows();
  assert.equal((await runsOf(w.pageId)).length, 1);
  assert.equal(await count(), before + 1);
  await act({ action: "workflow.pause", pageId: w.pageId });
  // Allowed to react to itself: the cascade depth ends it.
  const again = await workflow("Selbst", { ...graph, settings: { triggerOnOwnChanges: true } });
  await emit({ title: "los" }, editor, { pageId });
  for (let i = 0; i < 12; i++) await drainWorkflows();
  await act({ action: "workflow.pause", pageId: again.pageId });
  const depth = (await all<{ depth: number }>("SELECT depth FROM workflow_runs WHERE page_id=?", again.pageId)).map((r) => r.depth);
  assert.equal(Math.max(...depth), 5);
  assert.ok((await stepsOf((await last(w.pageId)).id)).length >= 1);
});

// ---- MCP ----

test("MCP: lists the actions and runs one with a write token only", async () => {
  const client = mcpClient(handleMcpMessage);
  const mcp = async (user: Identity, name: string, args: McpArguments) => (await client.call(user, name, args)).result;
  const reader: Identity = { ...editor, apiScope: "read" },
    writer: Identity = { ...editor, apiScope: "write" };
  const list = await mcp(reader, "list_flowlet_actions", { workspaceId: wid });
  assert.match(list.content[0].text, /Add order/);
  const args = { workspaceId: wid, flowletId: flowlet.id, action: "add", databaseId: db, properties, inputs: { title: "Über MCP" } };
  const before = await count();
  assert.equal((await mcp(reader, "run_flowlet_action", args)).isError, true);
  assert.equal((await mcp({ ...viewer, apiScope: "write" }, "run_flowlet_action", args)).isError, true);
  assert.equal((await mcp({ ...guest, apiScope: "write" }, "run_flowlet_action", args)).isError, true);
  assert.equal(await count(), before);
  const done = await mcp(writer, "run_flowlet_action", args);
  assert.ok(!done.isError, JSON.stringify(done));
  assert.equal(await count(), before + 1);
  await run("UPDATE workspaces SET modules_off='[\"marketplace\"]' WHERE id=?", wid);
  assert.equal((await mcp(writer, "run_flowlet_action", args)).isError, true);
  await run("UPDATE workspaces SET modules_off=NULL WHERE id=?", wid);
});
