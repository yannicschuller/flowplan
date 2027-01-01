// Workflows (#168, docs/specs/workflows.md): the page kind, the draft,
// activating and pausing, runs through the outbox and the queue, the
// immediate part, the issue's example ("new sub-page → link on the
// overview"), rules opened in the canvas and replaced on activation, test
// and dry runs, who sees run contents, the runner losing rights, the trash,
// limits, schedules, and that nothing happens (≤ 1 index lookup per event)
// while no workflow is active. On SQLite and PostgreSQL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-workflows-"));
const { id, run, one, all, transaction } = await import("../lib/db");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { drainWorkflows, claimSteps, sweepLeases } = await import("../lib/workflows/queue");
const { executeStep } = await import("../lib/workflows/engine");
const { workflowGet } = await import("../lib/workflows/commands");
const { triggerLookups } = await import("../lib/workflows/events");
const { processWorkflowSchedules } = await import("../lib/workflows/schedules");
const { workflowRetention } = await import("../lib/workflows/retention");
const { withReadMemo } = await import("../lib/read-memo");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  editor = await user("editor"),
  viewer = await user("viewer"),
  guest = await user("guest");
const wid = await createWorkspace(owner.id, "Flows"),
  boot = await bootstrap(owner, wid);
const space = boot.spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
const act = async (body: Record<string, unknown>, who = owner): Promise<any> => await command(who, body);
const get = async (path: string, who = owner) => {
  const url = new URL(`http://x/api/${path}`);
  return (await withReadMemo(async () => await workflowGet(who, url.pathname.slice(5).split("/"), url))) as any;
};

const fields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Doing", "Done"] },
  { id: "closed", name: "Closed on", type: "date" },
  { id: "due", name: "Due", type: "date" },
  { id: "owner", name: "Owner", type: "person" },
  { id: "n", name: "Count", type: "number" },
];
const dbId = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Tickets" })).id as string;
await act({ action: "database.update", pageId: dbId, version: (await database(dbId)).version, fields, views: (await database(dbId)).views });
const cells = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const version = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;
const update = async (rid: string, patch: Record<string, unknown>, who = owner) => await act({ action: "row.update", pageId: dbId, rowId: rid, version: await version(rid), cells: patch }, who);

let seq = 0;
const nid = () => `n_t${String(++seq).padStart(5, "0")}`;
const node = (type: string, config: Record<string, unknown>, label?: string) => ({ id: nid(), type, typeVersion: 1, label: label || `${type.split(".").pop()} ${seq}`, note: "", position: { x: seq * 10, y: 0 }, disabled: false, config });
const chain = (...nodes: ReturnType<typeof node>[]) => ({
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ id: `e_${i + 1}`, from: { node: nodes[i].id, port: (nodes[i] as { port?: string }).port || "out" }, to: { node: n.id, port: "in" } })),
});
async function workflow(title: string, graph: Record<string, unknown>, who = owner, activate = true) {
  const pageId = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "workflow", title }, who)).id as string;
  const saved = await act({ action: "workflow.draft", pageId, graph }, who);
  if (activate) {
    const result = await act({ action: "workflow.activate", pageId }, who);
    assert.equal(result.ok, true, JSON.stringify(result.issues));
  }
  return { pageId, issues: saved.issues };
}
const runsOf = async (pageId: string) => await all<{ id: string; status: string; error: string | null; mode: string }>("SELECT id,status,error,mode FROM workflow_runs WHERE page_id=? ORDER BY created_at,seq", pageId);

test("the page kind: created with a workflow and a draft; guests get 404, readers no draft", async () => {
  const { pageId } = await workflow("Empty", { nodes: [], edges: [] }, owner, false);
  assert.equal((await one<{ kind: string; icon: string }>("SELECT kind,icon FROM pages WHERE id=?", pageId))!.kind, "workflow");
  assert.equal((await one<{ status: string }>("SELECT status FROM workflows WHERE page_id=?", pageId))!.status, "draft");
  const state = await get(`workflows/${pageId}`);
  assert.equal(state.status, "draft");
  assert.equal(state.canEdit, true);
  assert.ok(state.draft.issues.some((i: { code: string }) => i.code === "no_trigger"));
  const read = await get(`workflows/${pageId}`, viewer);
  assert.equal(read.canEdit, false);
  assert.equal(read.draft, null);
  // Guests: not even with a grant.
  await run("INSERT INTO grants(resource_id,user_id,role) VALUES(?,?,?)", pageId, guest.id, "editor").catch(() => {});
  await assert.rejects(get(`workflows/${pageId}`, guest), /nicht gefunden/);
  await assert.rejects(act({ action: "workflow.draft", pageId, graph: { nodes: [], edges: [] } }, viewer), /Keine Berechtigung/);
  await assert.rejects(act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "workflow", title: "x" }, guest));
  // Activating a graph with errors does nothing and says why.
  const refused = await act({ action: "workflow.activate", pageId });
  assert.equal(refused.ok, false);
  assert.equal((await one<{ status: string }>("SELECT status FROM workflows WHERE page_id=?", pageId))!.status, "draft");
  // The catalogue.
  assert.ok((await get("workflows/catalog")).nodes.length >= 25);
});

test("the issue's example: a new sub-page is linked on the overview, never twice", async () => {
  const overview = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Docker Compose Sammlung" })).id as string;
  const trigger = node("trigger.page.created", { scope: { kind: "below", pageId: overview, depth: "children" }, kinds: ["document"] }, "Neue Compose-Seite");
  const append = node(
    "action.page.append",
    { page: `{{${trigger.id}.page.parent}}`, where: { kind: "end" }, blocks: [{ type: "bullet", text: `{{${trigger.id}.page.link}} – <b>neu</b>` }], noDuplicate: true },
    "Auf Übersicht eintragen",
  );
  const { pageId } = await workflow("Compose verlinken", chain(trigger, append));
  const child = (await act({ action: "page.create", workspaceId: wid, spaceId: space, parentId: overview, title: "Traefik" }, editor)).id as string;
  // Another page elsewhere does not count.
  await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Elsewhere" });
  await drainWorkflows();
  const runs = await runsOf(pageId);
  assert.deepEqual(runs.map((r) => r.status), ["succeeded"], JSON.stringify(runs));
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", overview))!.html;
  assert.match(html, new RegExp(`href="/#page=${child}"[^>]*>Traefik</a>`));
  // The value stays text: no markup from a value.
  assert.match(html, /&lt;b&gt;neu&lt;\/b&gt;/);
  // A second event for the same page appends nothing (“not twice”).
  const detail = await get(`workflow-runs/${runs[0].id}`);
  assert.equal(detail.contentsVisible, true);
  const appendStep = detail.timeline.find((s: { nodeId: string }) => s.nodeId === append.id);
  assert.equal(appendStep.output.appended, 1);
  await act({ action: "workflow.test", pageId, mode: "test", data: { kind: "page", pageId: child } }, owner);
  await drainWorkflows();
  const again = (await runsOf(pageId)).at(-1)!;
  assert.equal(again.mode, "test");
  const second = await get(`workflow-runs/${again.id}`);
  assert.equal(second.timeline.find((s: { nodeId: string }) => s.nodeId === append.id).output.appended, 0);
  assert.equal(((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", overview))!.html.match(/#page=/g) || []).length, 1);
  // Others see the run, not its contents (§9.3).
  const asEditor = await get(`workflow-runs/${runs[0].id}`, editor);
  assert.equal(asEditor.contentsVisible, false);
  assert.ok(asEditor.timeline.every((s: { output: unknown }) => s.output === null));
  assert.equal((await get(`workflows/${pageId}/runs`, viewer)).runs.length, 2);
  await act({ action: "workflow.pause", pageId });
});

test("an immediate part runs in the write; the rest is queued; own changes do not loop", async () => {
  const trigger = node("trigger.record.changed", { database: dbId, fields: ["status"], to: "Done" });
  const set = node("action.record.update", { values: { closed: "{{$today}}", n: `{{${trigger.id}.record.fields.n | default: 0}}` } });
  const notify = node("notify.person", { to: ["@creator"], title: "Erledigt", message: `{{${trigger.id}.record.title}} ist fertig`, channels: ["inbox"] });
  // Queued: a record in the same database – its "created" event does not
  // trigger this workflow again (own changes), and the immediate part's
  // update triggers nothing.
  const create = node("action.record.create", { database: dbId, values: { title: `Follow-up of {{${trigger.id}.record.title}}`, status: "Open" } });
  const { pageId } = await workflow("Close", chain(trigger, set, notify, create));
  assert.equal((await one<{ inline: number }>("SELECT inline FROM workflow_triggers WHERE page_id=?", pageId))!.inline, 1);
  const rid = (await act({ action: "row.create", pageId: dbId, cells: { title: "Bug", status: "Open", n: 2 } }, editor)).id;
  await update(rid, { status: "Done" });
  // Right away, before any worker ran.
  const now = await cells(rid);
  assert.equal(now.closed, new Date().toISOString().slice(0, 10));
  assert.equal(now.n, 2);
  const note = await one<{ body: string; kind: string; row_id: string }>("SELECT body,kind,row_id FROM notifications WHERE user_id=? AND kind='workflow'", editor.id);
  assert.deepEqual({ ...note }, { body: "Erledigt – Bug ist fertig", kind: "workflow", row_id: rid });
  const [r] = await runsOf(pageId);
  assert.equal(r.status, "running");
  await drainWorkflows();
  assert.equal((await runsOf(pageId))[0].status, "succeeded");
  assert.equal((await all("SELECT id FROM rows WHERE page_id=? AND cells LIKE '%Follow-up of Bug%'", dbId)).length, 1);
  assert.equal((await runsOf(pageId)).length, 1);
  await act({ action: "workflow.pause", pageId });
});

test("a database rule opened in the canvas replaces the rule when activated – never both", async () => {
  await act({
    action: "database.settings",
    pageId: dbId,
    settings: { automations: [{ id: "r1", name: "Closed date", trigger: { type: "changed", field: "status", to: "Done" }, actions: [{ type: "set", field: "closed", value: "@today" }] }] },
  });
  const created = await act({ action: "workflow.fromRule", pageId: dbId, automationId: "r1" });
  const page = await one<{ title: string; parent_id: string | null; space_id: string }>("SELECT title,parent_id,space_id FROM pages WHERE id=?", created.id);
  assert.equal(page!.title, "Closed date (Workflow)");
  assert.equal(page!.space_id, space);
  const state = await get(`workflows/${created.id}`);
  assert.deepEqual(state.draft.issues.filter((i: { level: string }) => i.level === "error"), []);
  // Before activation the rule still runs.
  const a = (await act({ action: "row.create", pageId: dbId, cells: { title: "A", status: "Open" } })).id;
  await update(a, { status: "Done" });
  assert.ok((await cells(a)).closed);
  assert.equal((await runsOf(created.id)).length, 0);
  assert.equal((await act({ action: "workflow.activate", pageId: created.id })).ok, true);
  const rule = (await database(dbId)).settings!.automations![0];
  assert.equal(rule.enabled, false);
  assert.equal(rule.workflow, created.id);
  // The form cannot change a replaced rule back.
  await act({ action: "database.settings", pageId: dbId, settings: { automations: [{ ...rule, enabled: true, workflow: undefined }] } });
  assert.equal((await database(dbId)).settings!.automations![0].workflow, created.id);
  const b = (await act({ action: "row.create", pageId: dbId, cells: { title: "B", status: "Open" } })).id;
  await update(b, { status: "Done" });
  assert.equal((await cells(b)).closed, new Date().toISOString().slice(0, 10));
  assert.equal((await runsOf(created.id)).length, 1);
  await act({ action: "workflow.pause", pageId: created.id });
  await act({ action: "database.settings", pageId: dbId, settings: { automations: [] } });
});

test("pause holds open runs, activating continues them on their version; cancelling ends them", async () => {
  const trigger = node("trigger.manual", { inputs: [{ name: "Name", type: "text", required: true }] });
  const create = node("action.record.create", { database: dbId, values: { title: `{{${trigger.id}.inputs.Name}}` } });
  const { pageId } = await workflow("Manual", chain(trigger, create));
  await assert.rejects(act({ action: "workflow.run", pageId, inputs: {} }), /fehlt/);
  await assert.rejects(act({ action: "workflow.run", pageId, inputs: { Name: "x" } }, viewer), /Keine Berechtigung/);
  await act({ action: "workflow.run", pageId, inputs: { Name: "Held one" } }, editor);
  // Dispatch only (the step stays queued), then pause.
  const { dispatchEvents } = await import("../lib/workflows/events");
  await dispatchEvents();
  const [r] = await runsOf(pageId);
  assert.ok(r);
  await act({ action: "workflow.pause", pageId });
  assert.equal((await runsOf(pageId))[0].status, "held");
  assert.equal((await claimSteps(10)).length, 0);
  // A new version meanwhile: the held run finishes on its own.
  const v1 = (await one<{ active_version_id: string }>("SELECT active_version_id FROM workflows WHERE page_id=?", pageId))!.active_version_id;
  await act({ action: "workflow.draft", pageId, graph: chain(trigger, { ...create, config: { database: dbId, values: { title: "v2 {{" + trigger.id + ".inputs.Name}}" } } }) });
  await act({ action: "workflow.activate", pageId });
  assert.notEqual((await one<{ active_version_id: string }>("SELECT active_version_id FROM workflows WHERE page_id=?", pageId))!.active_version_id, v1);
  await drainWorkflows();
  assert.equal((await runsOf(pageId))[0].status, "succeeded");
  assert.ok(await one("SELECT 1 FROM rows WHERE page_id=? AND cells LIKE '%\"Held one\"%'", dbId));
  // Pausing with "cancel": open runs end.
  await act({ action: "workflow.run", pageId, inputs: { Name: "Cancelled" } });
  await dispatchEvents();
  await act({ action: "workflow.pause", pageId, cancelRuns: true });
  assert.equal((await runsOf(pageId)).at(-1)!.status, "cancelled");
  assert.ok(!(await one("SELECT 1 FROM rows WHERE page_id=? AND cells LIKE '%Cancelled%'", dbId)));
  // Versions: two activated ones.
  assert.equal((await get(`workflows/${pageId}/versions`)).versions.length, 2);
});

test("a version put back as the draft: what was built in the minutes before stays among the versions", async () => {
  const Y = await import("yjs");
  const { writeGraph } = await import("../lib/workflows/draft");
  const trigger = node("trigger.manual", { inputs: [] });
  const create = node("action.record.create", { database: dbId, values: { title: "Kept" } });
  const { pageId } = await workflow("Put back", chain(trigger, create));
  const active = (await one<{ active_version_id: string }>("SELECT active_version_id FROM workflows WHERE page_id=?", pageId))!.active_version_id;
  // Two edits in the canvas, shortly after each other.
  const edit = async (label: string) => {
    const { state, generation } = await act({ action: "workflow.sync", pageId, generation: (await get(`workflows/${pageId}`)).draft.generation });
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(state, "base64"));
    writeGraph(doc, { ...(await get(`workflows/${pageId}`)).draft.graph, ...chain(trigger, { ...create, label }) });
    await act({ action: "workflow.sync", pageId, generation, update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") });
  };
  await edit("First");
  await edit("Second");
  const labels = async () => {
    const { drafts } = await get(`workflows/${pageId}/versions`);
    return await Promise.all((drafts as { id: string }[]).map(async (d) => (await get(`workflows/${pageId}/versions/${d.id}`)).graph.nodes.map((n: { label: string }) => n.label)));
  };
  assert.ok(!(await labels()).some((l) => l.includes("Second")));
  await act({ action: "workflow.restore", pageId, versionId: active });
  assert.ok((await labels())[0].includes("Second"));
  assert.ok(!JSON.stringify((await get(`workflows/${pageId}`)).draft.graph).includes("Second"));
  // Put back once more: nothing to keep.
  const kept = (await labels()).length;
  await act({ action: "workflow.restore", pageId, versionId: active });
  assert.equal((await labels()).length, kept);
});

test("the person it runs as loses edit rights: the workflow pauses with the reason", async () => {
  const trigger = node("trigger.record.created", { database: dbId, includeForm: true });
  const find = node("action.record.find", { database: dbId, filter: { kind: "group", join: "and", rules: [{ kind: "condition", left: "status", op: "eq", value: "Open" }] }, limit: 5 });
  const { pageId } = await workflow("Runner", chain(trigger, find), editor);
  await act({ action: "row.create", pageId: dbId, cells: { title: "One", status: "Open" } });
  await drainWorkflows();
  const [first] = await runsOf(pageId);
  assert.equal(first.status, "succeeded");
  const out = (await get(`workflow-runs/${first.id}`, editor)).timeline.find((s: { nodeId: string }) => s.nodeId === find.id).output;
  assert.ok(out.count >= 1);
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, editor.id);
  await act({ action: "row.create", pageId: dbId, cells: { title: "Two" } });
  await drainWorkflows();
  const wf = await one<{ status: string; pause_reason: string }>("SELECT status,pause_reason FROM workflows WHERE page_id=?", pageId);
  assert.equal(wf!.status, "paused");
  assert.match(wf!.pause_reason, /editor.*keine Bearbeitungsrechte/);
  assert.equal((await runsOf(pageId)).length, 1);
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, editor.id);
});

test("test and dry runs run the draft as the tester; dry runs change nothing", async () => {
  const trigger = node("trigger.record.created", { database: dbId });
  const create = node("action.record.create", { database: dbId, values: { title: "From test", owner: "@runner" } });
  const { pageId } = await workflow("Tests", chain(trigger, create), owner, false);
  const rid = (await act({ action: "row.create", pageId: dbId, cells: { title: "Sample" } })).id;
  const dry = await act({ action: "workflow.test", pageId, mode: "dry", data: { kind: "record", rowId: rid } }, editor);
  assert.equal(dry.ok, true);
  await drainWorkflows();
  const detail = await get(`workflow-runs/${dry.runId}`, editor);
  assert.equal(detail.status, "succeeded");
  assert.equal(detail.runner.id, editor.id);
  assert.deepEqual(detail.timeline.find((s: { nodeId: string }) => s.nodeId === create.id).output.wouldCreate.cells, { title: "From test", owner: editor.id });
  assert.ok(!(await one("SELECT 1 FROM rows WHERE page_id=? AND cells LIKE '%From test%'", dbId)));
  const real = await act({ action: "workflow.test", pageId, mode: "test", data: { kind: "sample" } }, editor);
  await drainWorkflows();
  assert.equal((await get(`workflow-runs/${real.runId}`, editor)).status, "succeeded");
  const made = await one<{ created_by: string; cells: string }>("SELECT created_by,cells FROM rows WHERE page_id=? AND cells LIKE '%From test%'", dbId);
  assert.equal(made!.created_by, editor.id);
  // A person who may not see the record cannot test with it.
  await assert.rejects(act({ action: "workflow.test", pageId, data: { kind: "page", pageId: "00000000-0000-4000-8000-000000000000" } }, editor), /nicht gefunden/);
});

test("conditions with the database's operators; stop ends the run", async () => {
  const trigger = node("trigger.record.created", { database: dbId });
  const iff = { ...node("logic.if", { condition: { kind: "group", join: "and", rules: [{ kind: "condition", left: `{{${trigger.id}.record.fields.status}}`, op: "eq", value: "Doing" }, { kind: "condition", left: `{{${trigger.id}.record.fields.n}}`, op: "gt", value: "3" }] } }), port: "true" };
  const set = node("logic.set", { values: [{ name: "label", value: `{{${trigger.id}.record.title | upper}}`, type: "text" }] });
  const stop = node("logic.stop", { result: "failed", message: `Nein: {{${set.id}.label}}` });
  const { pageId } = await workflow("Ifs", chain(trigger, iff, set, stop));
  await act({ action: "row.create", pageId: dbId, cells: { title: "low", status: "Doing", n: 1 } });
  await act({ action: "row.create", pageId: dbId, cells: { title: "high", status: "Doing", n: 5 } });
  await drainWorkflows();
  const runs = await runsOf(pageId);
  assert.deepEqual(runs.map((r) => [r.status, r.error]), [["succeeded", null], ["failed", "Nein: HIGH"]]);
  await act({ action: "workflow.pause", pageId });
});

test("trash pauses, restore stays paused; locked pages keep the draft", async () => {
  const trigger = node("trigger.page.created", { scope: { kind: "workspace" } });
  const tag = node("action.page.tag", { page: `{{${trigger.id}.page.id}}`, op: "add", tags: ["auto"] });
  const { pageId } = await workflow("Tagger", chain(trigger, tag));
  const p = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "To tag" })).id;
  await drainWorkflows();
  assert.ok(await one("SELECT 1 FROM page_tag_links l JOIN page_tags t ON t.id=l.tag_id WHERE l.page_id=? AND t.name='auto'", p));
  await act({ action: "page.delete", pageId });
  assert.equal((await one<{ status: string }>("SELECT status FROM workflows WHERE page_id=?", pageId))!.status, "paused");
  assert.ok(!(await one("SELECT 1 FROM workflow_triggers WHERE page_id=?", pageId)));
  await act({ action: "page.restore", pageId });
  assert.equal((await one<{ status: string }>("SELECT status FROM workflows WHERE page_id=?", pageId))!.status, "paused");
  await act({ action: "page.update", pageId, patch: { locked: true } });
  await assert.rejects(act({ action: "workflow.draft", pageId, graph: chain(trigger) }), /schreibgeschützt/);
  // Activating and pausing stay possible on a locked page.
  assert.equal((await act({ action: "workflow.activate", pageId })).ok, true);
  await act({ action: "workflow.pause", pageId });
  // A duplicate copies the draft, never active.
  await act({ action: "page.update", pageId, patch: { locked: false } });
  const copy = (await act({ action: "page.duplicate", pageId })).id as string;
  assert.equal((await one<{ status: string }>("SELECT status FROM workflows WHERE page_id=?", copy))?.status, "draft");
  assert.equal((await get(`workflows/${copy}`)).draft.graph.nodes.length, 2);
});

test("schedules fire once per slot, also when the tick runs twice; dates once per record", async () => {
  const trigger = node("trigger.schedule", { freq: "daily", interval: 1, time: "00:00", timeZone: "UTC" });
  const create = node("action.record.create", { database: dbId, values: { title: `Daily {{${trigger.id}.slot.date | date: "yyyy-MM-dd"}}`, due: `{{${trigger.id}.slot.date | add_days: 3}}` } });
  const { pageId } = await workflow("Daily", chain(trigger, create));
  const since = (await one<{ activated_at: number }>("SELECT activated_at FROM workflows WHERE page_id=?", pageId))!.activated_at;
  const tomorrow = since + 86_400_000;
  assert.equal(await processWorkflowSchedules(tomorrow), 1);
  assert.equal(await processWorkflowSchedules(tomorrow), 0);
  await drainWorkflows();
  const day = new Date(tomorrow).toISOString().slice(0, 10);
  const made = await cells((await one<{ id: string }>("SELECT id FROM rows WHERE page_id=? AND cells LIKE ?", dbId, `%Daily ${day}%`))!.id);
  assert.equal(made.due, new Date(Date.parse(day) + 3 * 86_400_000).toISOString().slice(0, 10));
  await act({ action: "workflow.pause", pageId });
  // Date reached, two days before.
  const dateTrigger = node("trigger.record.date", { database: dbId, field: "due", offsetDays: -2, mode: "reached" });
  const notify = node("notify.person", { to: [owner.id], message: `Bald fällig: {{${dateTrigger.id}.record.title}}`, channels: ["inbox"] });
  const dates = await workflow("Reminder", chain(dateTrigger, notify));
  const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  await act({ action: "row.create", pageId: dbId, cells: { title: "Soon", due: soon } });
  await act({ action: "row.create", pageId: dbId, cells: { title: "Later", due: new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10) } });
  // A day that does not exist, first in the table (stored by an older API
  // call): skipped, the other records fire (#1635).
  await run("INSERT INTO rows(id,page_id,cells,position) VALUES(?,?,?,-1)", id(), dbId, JSON.stringify({ title: "Broken", due: "2026-13-45" }));
  await run("INSERT INTO rows(id,page_id,cells,position) VALUES(?,?,?,-2)", id(), dbId, JSON.stringify({ title: "Broken too", due: "2026-02-31T09:00" }));
  assert.equal(await processWorkflowSchedules(), 1);
  assert.equal(await processWorkflowSchedules(), 0);
  await drainWorkflows();
  assert.ok(await one("SELECT 1 FROM notifications WHERE user_id=? AND body='Bald fällig: Soon'", owner.id));
  await act({ action: "workflow.pause", pageId: dates.pageId });
});

test("every two weeks keeps its rhythm when republished or resumed; slots while paused are not made up", async () => {
  const trigger = node("trigger.schedule", { freq: "weekly", interval: 2, weekday: 1, time: "09:00", timeZone: "UTC" });
  const notify = node("notify.person", { to: [owner.id], message: "Alle zwei Wochen", channels: ["inbox"] });
  const graph = chain(trigger, notify);
  const { pageId } = await workflow("Biweekly", graph);
  const at = (iso: string) => Date.parse(iso);
  const activatedAt = async (iso: string) => await run("UPDATE workflows SET activated_at=? WHERE page_id=?", at(iso), pageId);
  // First activated on Monday 2 November 2026, before 09:00.
  await activatedAt("2026-11-02T08:00:00Z");
  assert.equal(await processWorkflowSchedules(at("2026-11-02T10:00:00Z")), 1);
  assert.equal(await processWorkflowSchedules(at("2026-11-09T10:00:00Z")), 0);
  assert.equal(await processWorkflowSchedules(at("2026-11-16T10:00:00Z")), 1);
  // Republished on 24 November with a changed label: still due on the 30th.
  await act({ action: "workflow.draft", pageId, graph: { ...graph, nodes: [graph.nodes[0], { ...graph.nodes[1], label: "Neu" }] } });
  assert.equal((await act({ action: "workflow.activate", pageId })).ok, true);
  await activatedAt("2026-11-24T08:00:00Z");
  assert.equal(await processWorkflowSchedules(at("2026-11-30T10:00:00Z")), 1);
  assert.equal(await processWorkflowSchedules(at("2026-12-07T10:00:00Z")), 0);
  // Paused over the 14th and resumed on the 15th: not made up, the 28th is next.
  await act({ action: "workflow.pause", pageId });
  await act({ action: "workflow.activate", pageId });
  await activatedAt("2026-12-15T08:00:00Z");
  assert.equal(await processWorkflowSchedules(at("2026-12-15T10:00:00Z")), 0);
  assert.equal(await processWorkflowSchedules(at("2026-12-21T10:00:00Z")), 0);
  assert.equal(await processWorkflowSchedules(at("2026-12-28T10:00:00Z")), 1);
  await act({ action: "workflow.pause", pageId });
});

// Activates a workflow with an hourly schedule as if at `iso`; tick() tells
// the slots that fired (date and time in the schedule's zone).
async function hourly(title: string, config: Record<string, unknown>, iso: string) {
  const trigger = node("trigger.schedule", { freq: "hourly", timeZone: "UTC", ...config });
  const graph = chain(trigger, node("logic.stop", {}));
  const { pageId } = await workflow(title, graph);
  const activated = async (at: string) => await run("UPDATE workflows SET activated_at=? WHERE page_id=?", Date.parse(at), pageId);
  await activated(iso);
  const slots = async () =>
    (await all<{ payload: string }>("SELECT payload FROM workflow_events WHERE kind='schedule' AND payload LIKE ?", `%${pageId}%`)).map((e) => JSON.parse(e.payload).slot as { date: string; time: string; key: string });
  const seen = new Set<string>();
  return {
    pageId,
    tick: async (at: string) => {
      await processWorkflowSchedules(Date.parse(at));
      const fresh = (await slots()).filter((s) => !seen.has(s.key));
      for (const s of fresh) seen.add(s.key);
      return fresh.map((s) => `${s.date} ${s.time}`);
    },
    // Published again with other settings of the schedule.
    publish: async (next: Record<string, unknown>, at: string) => {
      graph.nodes[0] = { ...graph.nodes[0], config: { ...graph.nodes[0].config, ...next } };
      await act({ action: "workflow.draft", pageId, graph });
      assert.equal((await act({ action: "workflow.activate", pageId })).ok, true);
      await activated(at);
    },
    resume: async (at: string) => {
      await act({ action: "workflow.pause", pageId });
      await act({ action: "workflow.activate", pageId });
      await activated(at);
    },
    done: async () => await act({ action: "workflow.pause", pageId }),
  };
}

test("every three hours (#2119): once per slot, steady when republished or resumed, the latest missed one only", async () => {
  const w = await hourly("Every three hours", { interval: 3, minute: 20 }, "2031-05-06T08:30:00Z");
  assert.deepEqual(await w.tick("2031-05-06T09:19:59Z"), []);
  assert.deepEqual(await w.tick("2031-05-06T09:20:00Z"), ["2031-05-06 09:20"]);
  assert.deepEqual(await w.tick("2031-05-06T09:20:30Z"), []);
  assert.deepEqual(await w.tick("2031-05-06T12:19:00Z"), []);
  // Republished between two slots: the next stays at 12:20.
  await w.publish({}, "2031-05-06T12:10:00Z");
  assert.deepEqual(await w.tick("2031-05-06T12:21:00Z"), ["2031-05-06 12:20"]);
  // The server was down over 15:20 and 18:20: only the latter runs.
  assert.deepEqual(await w.tick("2031-05-06T20:00:00Z"), ["2031-05-06 18:20"]);
  assert.deepEqual(await w.tick("2031-05-06T21:20:00Z"), ["2031-05-06 21:20"]);
  // Paused over night: nothing made up, the same rhythm (00:20, 03:20 …).
  await w.resume("2031-05-07T07:00:00Z");
  assert.deepEqual(await w.tick("2031-05-07T07:01:00Z"), []);
  assert.deepEqual(await w.tick("2031-05-07T08:20:00Z"), []);
  assert.deepEqual(await w.tick("2031-05-07T09:20:00Z"), ["2031-05-07 09:20"]);
  await w.done();
});

test("every hour over both clock changes in Berlin: no slot twice, none skipped", async () => {
  const w = await hourly("Clock change", { interval: 1, minute: 0, timeZone: "Europe/Berlin" }, "2030-10-26T22:30:00Z");
  const fired = [];
  for (const utc of ["23", "00", "01", "02"]) {
    const at = `2030-10-${utc === "23" ? 26 : 27}T${utc}`;
    fired.push(...(await w.tick(`${at}:00:10Z`)), ...(await w.tick(`${at}:30:00Z`)));
  }
  assert.deepEqual(fired, ["2030-10-27 01:00", "2030-10-27 02:00", "2030-10-27 02:00", "2030-10-27 03:00"]);
  await w.resume("2031-03-29T23:30:00Z");
  const spring = [];
  for (const utc of ["00", "01", "02"]) spring.push(...(await w.tick(`2031-03-30T${utc}:00:10Z`)), ...(await w.tick(`2031-03-30T${utc}:30:00Z`)));
  assert.deepEqual(spring, ["2031-03-30 01:00", "2031-03-30 03:00", "2031-03-30 04:00"]);
  await w.done();
});

test("from daily to hourly and back: no old slot fires, none is missed", async () => {
  // Tokyo is ahead of UTC, New York behind: the keys of both rhythms sort by local time.
  for (const [timeZone, offset] of [["Asia/Tokyo", 9], ["America/New_York", -4]] as const) {
    const at = (day: number, clock: string) => new Date(Date.parse(`2031-07-0${day}T${clock}:00Z`) - offset * 3_600_000).toISOString();
    const w = await hourly(`Switch ${timeZone}`, { freq: "daily", interval: 1, time: "09:00", timeZone }, at(1, "08:00"));
    assert.deepEqual(await w.tick(at(1, "09:00")), ["2031-07-01 09:00"]);
    await w.publish({ freq: "hourly", interval: 2, minute: 30 }, at(1, "10:00"));
    assert.deepEqual(await w.tick(at(1, "10:10")), []);
    assert.deepEqual(await w.tick(at(1, "10:30")), ["2031-07-01 10:30"]);
    assert.deepEqual(await w.tick(at(1, "11:30")), []);
    assert.deepEqual(await w.tick(at(1, "22:31")), ["2031-07-01 22:30"]);
    assert.deepEqual(await w.tick(at(2, "08:31")), ["2031-07-02 08:30"]);
    await w.publish({ freq: "daily", interval: 1 }, at(2, "08:40"));
    assert.deepEqual(await w.tick(at(2, "08:50")), []);
    assert.deepEqual(await w.tick(at(2, "09:00")), ["2031-07-02 09:00"]);
    assert.deepEqual(await w.tick(at(3, "08:59")), []);
    assert.deepEqual(await w.tick(at(3, "09:00")), ["2031-07-03 09:00"]);
    // Hourly again: counted from now, not from the slots of two days ago.
    await w.publish({ freq: "hourly" }, at(3, "11:00"));
    assert.deepEqual(await w.tick(at(3, "11:10")), []);
    assert.deepEqual(await w.tick(at(3, "11:30")), ["2031-07-03 11:30"]);
    await w.done();
  }
});

test("date triggers read a date with a time on the day of the workflow's time zone", async () => {
  const dateTrigger = node("trigger.record.date", { database: dbId, field: "due", offsetDays: 0, mode: "reached" });
  const notify = node("notify.person", { to: [owner.id], message: `Heute fällig: {{${dateTrigger.id}.record.title}}`, channels: ["inbox"] });
  const { pageId } = await workflow("Zoned", { ...chain(dateTrigger, notify), settings: { timeZone: "America/New_York", triggerOnOwnChanges: false, limits: {} } });
  await run("UPDATE workflows SET activated_at=? WHERE page_id=?", Date.parse("2030-03-01T12:00:00Z"), pageId);
  // 21:00 on 20 March in New York is already the 21st in UTC.
  await act({ action: "row.create", pageId: dbId, cells: { title: "Evening", due: "2030-03-21T01:00Z" } });
  assert.equal(await processWorkflowSchedules(Date.parse("2030-03-20T03:30:00Z")), 0, "still the 19th in New York");
  assert.equal(await processWorkflowSchedules(Date.parse("2030-03-20T16:00:00Z")), 1, "the 20th in New York");
  await act({ action: "workflow.pause", pageId });
});

test("page changes are debounced: a title trigger gets one event 10 seconds after the last edit (#829)", async () => {
  const trigger = node("trigger.page.changed", { scope: { kind: "workspace" }, what: ["title"] });
  const notify = node("notify.person", { to: [owner.id], message: `Umbenannt: {{${trigger.id}.page.title}}`, channels: ["inbox"] });
  const { pageId } = await workflow("Renames", chain(trigger, notify));
  const p = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Draft" })).id;
  await act({ action: "page.update", pageId: p, patch: { title: "Draft 2" } });
  await act({ action: "page.update", pageId: p, patch: { title: "Final" } });
  const events = await all<{ due_at: number; created_at: number }>("SELECT due_at,created_at FROM workflow_events WHERE kind='page.changed' AND page_id=?", p);
  assert.equal(events.length, 1);
  const wait = events[0].due_at - Date.now();
  assert.ok(wait > 8_000 && wait <= 10_000, String(wait));
  await drainWorkflows();
  await drainWorkflows({ now: () => Date.now() + 5_000 });
  assert.equal((await runsOf(pageId)).length, 0);
  await drainWorkflows({ now: () => Date.now() + 11_000 });
  assert.deepEqual((await runsOf(pageId)).map((r) => r.status), ["succeeded"]);
  assert.ok(await one("SELECT 1 FROM notifications WHERE body='Umbenannt: Final'"));
  // After dispatch the next change makes a new event.
  await act({ action: "page.update", pageId: p, patch: { title: "Final 2" } });
  assert.equal((await all("SELECT 1 FROM workflow_events WHERE kind='page.changed' AND page_id=?", p)).length, 2);
  await act({ action: "workflow.pause", pageId });
});

test("page changes: content waits 2 minutes, one run per burst and trigger, the wait is set per trigger (#829)", async () => {
  const { pageChangedEvent } = await import("../lib/workflows/hooks");
  const flow = async (title: string, config: Record<string, unknown>) => {
    const trigger = node("trigger.page.changed", { scope: { kind: "workspace" }, ...config });
    const notify = node("notify.person", { to: [owner.id], message: `${title}: {{${trigger.id}.changes}}`, channels: ["inbox"] });
    return (await workflow(title, chain(trigger, notify))).pageId;
  };
  // The page before the workflows: creating it fires no page.changed of its
  // own into the burst (on PostgreSQL that event can arrive after the first
  // call below and make it a content burst).
  const p = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Notes" })).id as string;
  const titles = await flow("Titles", { what: ["title"] });
  const content = await flow("Content", { what: ["content"] });
  const both = await flow("Both", { what: ["title", "content"] });
  const dueOf = async (wf: string) =>
    (await one<{ due_at: number; payload: string }>("SELECT due_at,payload FROM workflow_events WHERE kind='page.changed' AND page_id=? AND dedupe_key LIKE ?", p, `page.changed:${p}:${wf}:%`))!;
  // The event's due time counts from the moment it is made, a few ms after
  // this (on PostgreSQL measurably so): hence "under 11 s" for 10 s.
  const start = Date.now();
  // One burst: the title, then typing in the text.
  await pageChangedEvent(p, owner.id, ["title"]);
  assert.ok((await dueOf(both)).due_at - start < 11_000, "only the title so far: 10 s");
  await pageChangedEvent(p, owner.id, ["content"]);
  await pageChangedEvent(p, owner.id, ["content"]);
  assert.ok((await dueOf(titles)).due_at - start < 11_000, "the title trigger is not held back by typing");
  assert.ok((await dueOf(content)).due_at - start >= 115_000);
  assert.ok((await dueOf(both)).due_at - start >= 115_000, "content changed too: 2 minutes");
  assert.deepEqual(JSON.parse((await dueOf(both)).payload).changes, ["title", "content"]);
  // A title change late in the burst does not shorten the wait again.
  await pageChangedEvent(p, owner.id, ["title"]);
  assert.ok((await dueOf(both)).due_at - start >= 115_000);
  await drainWorkflows({ now: () => start + 11_000 });
  assert.deepEqual((await runsOf(titles)).map((r) => r.status), ["succeeded"]);
  assert.equal((await runsOf(content)).length, 0);
  assert.equal((await runsOf(both)).length, 0);
  await drainWorkflows({ now: () => start + 3 * 60_000 });
  assert.equal((await runsOf(titles)).length, 1, "no second run of the title trigger");
  assert.deepEqual((await runsOf(content)).map((r) => r.status), ["succeeded"]);
  assert.deepEqual((await runsOf(both)).map((r) => r.status), ["succeeded"], "one run for a trigger watching both");
  for (const wf of [titles, content, both]) await act({ action: "workflow.pause", pageId: wf });

  // Its own wait: right away (still one event per second of typing) and 5 minutes.
  const now = await flow("Now", { what: ["content"], wait: 0 });
  const slow = await flow("Slow", { what: ["title"], wait: 300 });
  const q = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Quick" })).id as string;
  const at = Date.now();
  await pageChangedEvent(q, owner.id, ["content"]);
  await pageChangedEvent(q, owner.id, ["content"]);
  await act({ action: "page.update", pageId: q, patch: { title: "Quick 2" } });
  const events = await all<{ dedupe_key: string; due_at: number }>("SELECT dedupe_key,due_at FROM workflow_events WHERE kind='page.changed' AND page_id=?", q);
  assert.equal(events.length, 2);
  const due = (wf: string) => events.find((e) => e.dedupe_key.startsWith(`page.changed:${q}:${wf}:`))!.due_at - at;
  assert.ok(due(now) >= 1_000 && due(now) < 2_000, String(due(now)));
  assert.ok(due(slow) >= 300_000 && due(slow) < 301_000, String(due(slow)));
  await drainWorkflows({ now: () => at + 2_000 });
  assert.deepEqual((await runsOf(now)).map((r) => r.status), ["succeeded"]);
  assert.equal((await runsOf(slow)).length, 0);
  await drainWorkflows({ now: () => at + 4 * 60_000 });
  assert.equal((await runsOf(slow)).length, 0);
  await drainWorkflows({ now: () => at + 6 * 60_000 });
  assert.deepEqual((await runsOf(slow)).map((r) => r.status), ["succeeded"]);
  for (const wf of [now, slow]) await act({ action: "workflow.pause", pageId: wf });

  // Only the five choices are accepted.
  const bad = node("trigger.page.changed", { scope: { kind: "workspace" }, what: ["title"], wait: 7 });
  const { pageId: invalid } = await workflow("Bad wait", chain(bad, node("notify.person", { to: [owner.id], message: "x", channels: ["inbox"] })), owner, false);
  const result = await act({ action: "workflow.activate", pageId: invalid });
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((i: { code: string; nodeId?: string }) => i.code === "invalid_config" && i.nodeId === bad.id), JSON.stringify(result.issues));
});

test("cascades stop at the depth limit; rate limits drop events", async () => {
  // A creates a record in B's database, B one in A's: a loop across workflows.
  const other = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Other" })).id as string;
  const ta = node("trigger.record.created", { database: other });
  const ca = node("action.record.create", { database: dbId, values: { title: "ping" } });
  const tb = node("trigger.record.created", { database: dbId });
  const cb = node("action.record.create", { database: other, values: { title: "pong" } });
  const a = await workflow("Ping", { ...chain(ta, ca), edges: [{ id: "e_1", from: { node: ta.id, port: "out" }, to: { node: ca.id, port: "in" } }] });
  // Not inline: action.record.create runs queued.
  const b = await workflow("Pong", chain(tb, cb));
  await act({ action: "row.create", pageId: other, cells: {} });
  await drainWorkflows();
  const depths = await all<{ depth: number }>("SELECT depth FROM workflow_runs WHERE page_id IN (?,?) ORDER BY depth", a.pageId, b.pageId);
  assert.equal(Math.max(...depths.map((d) => d.depth)), 5);
  assert.equal(depths.length, 6);
  await act({ action: "workflow.pause", pageId: a.pageId });
  await act({ action: "workflow.pause", pageId: b.pageId });
  // Rate limit: a workflow's own lower limit.
  const t = node("trigger.record.created", { database: other });
  const s = node("logic.set", { values: [{ name: "x", value: "1" }] });
  const limited = await workflow("Limited", { ...chain(t, s), settings: { timeZone: "UTC", triggerOnOwnChanges: false, limits: { runsPerMinute: 2 } } });
  for (let i = 0; i < 4; i++) await act({ action: "row.create", pageId: other, cells: {} });
  await drainWorkflows();
  assert.equal((await runsOf(limited.pageId)).length, 2);
  assert.equal((await one<{ throttled: number }>("SELECT throttled FROM workflows WHERE page_id=?", limited.pageId))!.throttled, 2);
  await act({ action: "workflow.pause", pageId: limited.pageId });
});

test("a lost lease cannot commit: the second worker's result counts, effects exactly once", async () => {
  const trigger = node("trigger.manual", {});
  const create = node("action.record.create", { database: dbId, values: { title: "Fenced" } });
  const { pageId } = await workflow("Fence", chain(trigger, create));
  await act({ action: "workflow.run", pageId });
  const { dispatchEvents } = await import("../lib/workflows/events");
  await dispatchEvents();
  const [first] = await claimSteps(1);
  assert.ok(first);
  // The lease runs out (a hung instance); the sweeper puts the step back, another worker takes it.
  assert.equal(await sweepLeases(Date.now() + 10 * 60_000), 1);
  const [second] = await claimSteps(1, Date.now() + 60 * 60_000);
  assert.equal(second.id, first.id);
  assert.notEqual(second.lease_token, first.lease_token);
  await executeStep(first);
  assert.equal((await all("SELECT 1 FROM rows WHERE page_id=? AND cells LIKE '%Fenced%'", dbId)).length, 0);
  await executeStep(second);
  assert.equal((await all("SELECT 1 FROM rows WHERE page_id=? AND cells LIKE '%Fenced%'", dbId)).length, 1);
  assert.equal((await runsOf(pageId))[0].status, "succeeded");
  await act({ action: "workflow.pause", pageId });
});

test("no active workflows: at most one index lookup per event", async () => {
  const quiet = await createWorkspace(owner.id, "Quiet");
  const qboot = await bootstrap(owner, quiet);
  const qdb = (await act({ action: "page.create", workspaceId: quiet, spaceId: qboot.spaces[0].id, kind: "database", title: "Q" })).id as string;
  const rid = (await act({ action: "row.create", pageId: qdb, cells: { title: "q" } })).id;
  const before = triggerLookups();
  const n = 20;
  for (let i = 0; i < n; i++) await act({ action: "row.update", pageId: qdb, rowId: rid, version: await version(rid), cells: { title: `q${i}` } });
  const perEvent = (triggerLookups() - before) / n;
  console.log(`workflow trigger lookups per record update without workflows: ${perEvent}`);
  assert.ok(perEvent <= 1, String(perEvent));
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM workflow_events WHERE workspace_id=?", quiet))!.n), 0);
});

test("retention removes finished runs after the period, keeps open ones", async () => {
  const old = Date.now() - 40 * 86_400_000;
  await run("UPDATE workflow_runs SET finished_at=? WHERE status='succeeded'", old);
  const open = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM workflow_runs WHERE status NOT IN ('succeeded','failed','cancelled')"))!.n);
  const result = await transaction(async () => await workflowRetention());
  assert.ok(result.runs > 0);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM workflow_runs WHERE status='succeeded'"))!.n), 0);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM workflow_runs WHERE status NOT IN ('succeeded','failed','cancelled')"))!.n), open);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM workflow_steps s WHERE NOT EXISTS(SELECT 1 FROM workflow_runs r WHERE r.id=s.run_id)"))!.n), 0);
});

test("archives carry draft and versions (imported paused), never runs; exports and snapshots", async () => {
  const { exportArchive, importArchive } = await import("../lib/archive");
  const trigger = node("trigger.record.created", { database: dbId });
  const set = node("logic.set", { values: [{ name: "x", value: "1" }] }, "Archived set");
  const { pageId } = await workflow("Archived", chain(trigger, set));
  await act({ action: "row.create", pageId: dbId, cells: { title: "for the archive" } });
  await drainWorkflows();
  const target = await createWorkspace(owner.id, "Target");
  await importArchive(owner, target, await exportArchive(owner, wid));
  const copy = await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND kind='workflow' AND title='Archived'", target);
  assert.ok(copy);
  const wf = await one<{ status: string; active_version_id: string; runner_id: string | null }>("SELECT status,active_version_id,runner_id FROM workflows WHERE page_id=?", copy!.id);
  assert.equal(wf!.status, "paused");
  assert.ok(wf!.active_version_id);
  assert.equal(wf!.runner_id, null);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM workflow_runs WHERE page_id=?", copy!.id))!.n), 0);
  // The database it reacts to came along: the ids follow.
  const version = JSON.parse((await one<{ graph: string }>("SELECT graph FROM workflow_versions WHERE id=?", wf!.active_version_id))!.graph);
  const newDb = await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND kind='database' AND title='Tickets'", target);
  assert.equal(version.nodes[0].config.database, newDb!.id);
  // A manual version and its restore go into the draft.
  const snap = (await act({ action: "page.snapshot", pageId })).id;
  await act({ action: "workflow.draft", pageId, graph: chain(trigger) });
  await act({ action: "snapshot.restore", pageId, snapshotId: snap });
  assert.equal((await get(`workflows/${pageId}`)).draft.graph.nodes.length, 2);
  // Search finds it by its node labels; the Markdown export lists them.
  const { exportMarkdown } = await import("../lib/markdown-export");
  const md = await exportMarkdown(owner, { pageId, format: "markdown", includeSubpages: false });
  assert.match(Buffer.from(md.bytes as Uint8Array).toString("utf8"), /- Archived set/);
  await act({ action: "workflow.pause", pageId });
});

test("a test run from the last event shows the tester only the properties their read rules allow", async () => {
  const secretFields: Field[] = [
    { id: "title", name: "Title", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Open", "Doing", "Done"] },
    { id: "salary", name: "Salary", type: "number", access: { read: "owners" } },
  ];
  const secretDb = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Payroll" })).id as string;
  await act({ action: "database.update", pageId: secretDb, version: (await database(secretDb)).version, fields: secretFields, views: (await database(secretDb)).views });
  const trigger = node("trigger.record.changed", { database: secretDb });
  const notify = node("notify.person", { to: ["@creator"], title: "Changed", message: "x", channels: ["inbox"] });
  const { pageId } = await workflow("Payroll watch", chain(trigger, notify));
  const rid = (await act({ action: "row.create", pageId: secretDb, cells: { title: "Alice", status: "Open", salary: 1111 } })).id as string;
  const v = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;
  await act({ action: "row.update", pageId: secretDb, rowId: rid, version: v, cells: { status: "Doing", salary: 2222 } });
  await drainWorkflows();
  const triggerOut = async (runId: string) => JSON.parse((await one<{ output: string }>("SELECT output FROM workflow_steps WHERE run_id=? AND node_id=?", runId, trigger.id))!.output);
  // The owner's test run keeps the restricted value.
  const own = await act({ action: "workflow.test", pageId, mode: "dry", data: { kind: "last" } });
  const ownOut = await triggerOut(own.runId);
  assert.equal(ownOut.before.salary, 1111);
  assert.ok(ownOut.changed.includes("salary"));
  // The editor (no read rule for salary) sees neither the old value nor that it changed.
  const test = await act({ action: "workflow.test", pageId, mode: "dry", data: { kind: "last" } }, editor);
  assert.equal(test.ok, true, JSON.stringify(test.issues));
  const out = await triggerOut(test.runId);
  assert.equal("salary" in out.before, false, JSON.stringify(out));
  assert.equal(out.changed.includes("salary"), false);
  assert.ok(out.changed.includes("status"));
  assert.equal("salary" in out.record.fields, false);
  // Not as a value anywhere (random ids may contain the digits).
  assert.doesNotMatch(JSON.stringify(out), /[:\[,]"?(1111|2222)"?[,\]}]/);
  await drainWorkflows();
  await act({ action: "workflow.pause", pageId });
});
