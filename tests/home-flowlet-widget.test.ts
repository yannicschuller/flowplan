// Flowlets as start page widgets (#1496): the layout keeps a "flowlet"
// widget (also when its Flowlet is gone), its state and bindings save on
// their own, a team default passes no state on; the start page offers the
// same Flowlets a page does; and the frame's host "the workspace" has no
// more rights than a page: membership to read, the editor role to approve,
// the reader's own rights on the records, never a page title.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";
import { createdResult } from "./helpers/created-result";

type Extra = Record<string, JsonValue | undefined>;

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-home-flowlet-"));
process.env.APP_URL = "https://app.example.org";
const { id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, database } = await import("../modules/api/api");
const { writeZip } = await import("../modules/import-export/archive");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const flowlets = await import("../modules/flowlets/flowlets");
const plugins = await import("../modules/marketplace/plugins");
const S = await import("../modules/shared/home-layout-schema");
const { homeLayout } = await import("../modules/home/home-layout");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
async function fails<T>(fn: () => T, status: number, message?: RegExp) {
  await assert.rejects(
    async () => fn(),
    (error: { status?: number; name?: string; message?: string }) =>
      (error.status === status || (status === 400 && error.name === "ZodError")) && (!message || message.test(error.message || "")),
  );
}
const owner = await person("hf-owner"),
  editor = await person("hf-editor"),
  viewer = await person("hf-viewer"),
  stranger = await person("hf-stranger");
const wid = await createWorkspace(owner.id, "Home Flowlets");
for (const [who, role] of [[editor, "editor"], [viewer, "viewer"]] as const) await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, role);
const otherWid = await createWorkspace(stranger.id, "Elsewhere");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const create = async (title: string, kind = "document") => createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind })).id;
const doc = await create("Seite mit Flowlet");
const db = await create("Aufgaben", "database");
const fields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "done", name: "Done", type: "checkbox" },
  { id: "due", name: "Due", type: "date" },
];
{
  const d = await database(db);
  await command(owner, { action: "database.update", pageId: db, version: d.version, fields, views: d.views });
}
await command(owner, { action: "row.create", pageId: db, cells: { title: "Open task", done: false } });
const rowPrivate = createdResult(await command(owner, { action: "row.create", pageId: db, cells: { title: "Owner only", done: false } })).id;
await command(owner, { action: "row.access", pageId: db, rowId: rowPrivate, access: "private", grants: [] });

const exampleDir = "examples/flowlet-tasks";
const exampleManifest = JSON.parse(readFileSync(join(exampleDir, "flowplan-plugin.json"), "utf8"));
const zip = async (patch: Extra = {}) => {
  const files = new Map(readdirSync(exampleDir).map((name) => [name, readFileSync(join(exampleDir, name))]));
  files.set("flowplan-plugin.json", Buffer.from(JSON.stringify({ ...exampleManifest, ...patch })));
  return await writeZip(files);
};
// The example with page.read and user.self, to see what the start page withholds.
const uploaded = await flowlets.uploadFlowlet(owner, { workspaceId: wid, zip: await zip({ grants: [...exampleManifest.grants, "page.read", "user.self"] }) });
const pluginId = uploaded.id;
const binding = { database: db, properties: { title: "title", done: "done", due: "due" } };
const values = z.looseObject({ title: z.string() });
const recordsResult = z.object({ records: z.array(z.object({ id: z.string(), values })).default([]), record: z.object({ values }).optional() });
const homeRecords = async (who: Identity, op: string, extra: Extra = {}, workspaceId = wid) =>
  recordsResult.parse(await flowlets.flowletRecords(who, { pluginId, workspaceId, source: "tasks", binding, op, ...extra }));
const flowletWidget = (config: { bindings?: string; data?: string } = {}) => S.makeWidget("flowlet", "fl", { pluginId, blockType: "tasks", label: "Task list", ...config });
const savedFlowlet = z.object({ data: z.string(), bindings: z.string(), pluginId: z.string() });
const layoutWith = (...widgets: ReturnType<typeof S.makeWidget>[]) => ({ ...S.defaultLayout(), widgets });

test("layout: a flowlet widget is kept, checked and repaired like any other", () => {
  const widget = flowletWidget({ bindings: JSON.stringify({ tasks: binding }), data: JSON.stringify({ sort: "due" }) });
  assert.equal(widget.size, "m");
  assert.deepEqual(widget.config, { pluginId, blockType: "tasks", label: "Task list", bindings: JSON.stringify({ tasks: binding }), data: '{"sort":"due"}' });
  // Saved and read back unchanged – also when the Flowlet does not exist (any more).
  const gone = S.makeWidget("flowlet", "gone", { pluginId: id(), blockType: "tasks", label: "Old" });
  const parsed = S.parseLayout(JSON.parse(JSON.stringify(layoutWith(widget, gone))));
  assert.deepEqual(parsed.widgets, [widget, gone]);
  assert.equal(S.saveSchema.safeParse({ workspaceId: wid, layout: layoutWith(widget, gone) }).success, true);
  // The strict check refuses what the editor never sends …
  const broken = (config: Extra) => S.saveSchema.safeParse({ workspaceId: wid, layout: { ...S.defaultLayout(), widgets: [{ ...widget, config: { ...widget.config, ...config } }] } }).success;
  assert.equal(broken({ pluginId: "not-a-uuid" }), false);
  assert.equal(broken({ blockType: "Tasks!" }), false);
  assert.equal(broken({ data: "{not json" }), false);
  assert.equal(broken({ data: JSON.stringify("x".repeat(S.MAX_FLOWLET_WIDGET_DATA)) }), false);
  assert.equal(broken({ bindings: JSON.stringify({ tasks: { database: "nope", properties: {} } }) }), false);
  assert.equal(broken({ bindings: { tasks: binding } }), false);
  // … and a stored layout loses only the broken settings, never the widget.
  const repaired = S.parseLayout({ version: 1, widgets: [{ id: "fl", kind: "flowlet", size: "s", config: { pluginId, blockType: "tasks", label: "Task list", data: "{not json", bindings: "x" } }] });
  assert.deepEqual(repaired.widgets[0], { id: "fl", kind: "flowlet", size: "s", config: { pluginId, blockType: "tasks", label: "Task list", bindings: "", data: "null" } });
});

test("layout: state and bindings save on their own, a team default passes no state on", async () => {
  await command(editor, { action: "home.save", workspaceId: wid, layout: layoutWith(flowletWidget(), S.makeWidget("notes", "pad")) });
  await command(editor, { action: "home.config", workspaceId: wid, widgetId: "fl", config: { data: '{"seen":3}' } });
  await command(editor, { action: "home.config", workspaceId: wid, widgetId: "fl", config: { bindings: JSON.stringify({ tasks: binding }) } });
  const config = savedFlowlet.parse((await homeLayout(editor, wid)).layout.widgets[0].config);
  // Bindings alone leave the state as it was.
  assert.equal(config.data, '{"seen":3}');
  assert.equal(config.bindings, JSON.stringify({ tasks: binding }));
  await fails(() => command(editor, { action: "home.config", workspaceId: wid, widgetId: "fl", config: { bindings: "{oops" } }), 400);
  // Only those keys, within the limits.
  await fails(() => command(editor, { action: "home.config", workspaceId: wid, widgetId: "fl", config: { pluginId: id() } }), 400);
  await fails(() => command(editor, { action: "home.config", workspaceId: wid, widgetId: "fl", config: { data: JSON.stringify("x".repeat(S.MAX_FLOWLET_WIDGET_DATA)) } }), 400);
  await fails(() => command(editor, { action: "home.config", workspaceId: wid, widgetId: "pad", config: { data: "1" } }), 404);
  // The owners' default for members: the Flowlet and its bindings, no state.
  await command(owner, { action: "home.default", workspaceId: wid, layout: layoutWith(flowletWidget({ bindings: JSON.stringify({ tasks: binding }), data: '{"mine":true}' })) });
  const team = savedFlowlet.parse((await homeLayout(viewer, wid)).layout.widgets[0].config);
  assert.equal(team.data, "null");
  assert.equal(team.pluginId, pluginId);
  assert.equal(team.bindings, JSON.stringify({ tasks: binding }));
  await command(owner, { action: "home.default", workspaceId: wid, layout: null });
});

test("availability: the start page offers what a page offers – members only, Flowlets only", async () => {
  const ids = async (who: Identity) => (await plugins.pluginsForHome(who, wid)).plugins.map((p) => p!.id);
  const onPage = (await plugins.pluginsForPage(viewer, doc)).plugins.filter((p) => p!.kind === "bundle").map((p) => p!.id);
  assert.deepEqual(await ids(viewer), [pluginId]);
  assert.deepEqual(await ids(viewer), onPage);
  // "Edit" in the widget's menu, for whom the page offers it too.
  const canEdit = async (who: Identity) => z.array(z.object({ canEdit: z.boolean().optional() })).parse((await plugins.pluginsForHome(who, wid)).plugins).map((p) => p.canEdit);
  assert.deepEqual([await canEdit(owner), await canEdit(viewer)], [[true], [false]]);
  await fails(() => plugins.pluginsForHome(stranger, wid), 403);
  // Switched off by the owners, blocked by an administrator, Flowlets off
  // for the instance: gone from the start page as from the page.
  await command(owner, { action: "plugin.update", pluginId, enabled: false });
  assert.deepEqual(await ids(owner), []);
  await command(owner, { action: "plugin.update", pluginId, enabled: true });
  await run("UPDATE plugins SET blocked=1 WHERE id=?", pluginId);
  assert.deepEqual(await ids(owner), []);
  await run("UPDATE plugins SET blocked=0 WHERE id=?", pluginId);
  await saveInstanceSettings({ flowlets: false });
  assert.deepEqual(await ids(owner), []);
  await saveInstanceSettings({ flowlets: true });
  assert.deepEqual(await ids(owner), [pluginId]);
});

test("the start page as host: approval by editors, records with the reader's rights, no page", async () => {
  // Nothing before the approval; viewers and strangers cannot approve.
  await fails(() => homeRecords(editor, "query"), 403, /Freigabe/);
  await fails(() => command(viewer, { action: "flowlet.approve", pluginId, hash: uploaded.hash, workspaceId: wid }), 403);
  await fails(() => command(stranger, { action: "flowlet.approve", pluginId, hash: uploaded.hash, workspaceId: otherWid }), 404);
  // Exactly one host.
  await fails(() => command(editor, { action: "flowlet.approve", pluginId, hash: uploaded.hash, workspaceId: wid, pageId: doc }), 400);
  await fails(() => command(editor, { action: "flowlet.approve", pluginId, hash: uploaded.hash }), 400);
  await command(editor, { action: "flowlet.approve", pluginId, hash: uploaded.hash, workspaceId: wid, optional: ["user.self"] });
  // The approval is the version's, wherever it was given: the page sees it too.
  assert.ok("records" in (await flowlets.flowletRecords(editor, { pluginId, pageId: doc, source: "tasks", binding, op: "query" })));
  // The reader's own rights: the private record stays the owner's.
  assert.deepEqual((await homeRecords(owner, "query")).records.length, 2);
  const theirs = await homeRecords(viewer, "query");
  assert.deepEqual(theirs.records.map((r) => r.values.title), ["Open task"]);
  // Viewers read only; editors write through the database's own checks.
  await fails(() => homeRecords(viewer, "create", { values: { title: "Nope", done: false } }), 403);
  assert.equal((await homeRecords(editor, "create", { values: { title: "From home", done: false } })).record!.values.title, "From home");
  // Another workspace's start page, or none of the person's: refused.
  await fails(() => homeRecords(stranger, "query", {}, otherWid), 404);
  await fails(() => homeRecords(stranger, "query"), 403);
  // No page on the start page, even with page.read: only the reader.
  const context = await flowlets.flowletContext(editor, { pluginId, workspaceId: wid });
  assert.deepEqual(context, { user: { id: editor.id, name: editor.name } });
  assert.deepEqual((await flowlets.flowletContext(editor, { pluginId, pageId: doc })).page, { id: doc, title: "Seite mit Flowlet" });
  await fails(() => flowlets.flowletContext(stranger, { pluginId, workspaceId: wid }), 403);
  // The bindings' choices: the databases the person may read.
  const options = await flowlets.bindingOptions(viewer, { workspaceId: wid });
  assert.deepEqual(z.object({ databases: z.array(z.object({ id: z.string() })) }).parse(options).databases.map((d) => d.id), [db]);
  const detail = z.object({ fields: z.array(z.object({ id: z.string() })) }).parse(await flowlets.bindingOptions(viewer, { workspaceId: wid, database: db }));
  assert.deepEqual(detail.fields.map((f) => f.id), ["title", "done", "due"]);
  await fails(() => flowlets.bindingOptions(stranger, { workspaceId: wid }), 403);
});
