// Pins what the workflow store's reads answer (modules/workflows/store.ts,
// archive.ts, monitoring.ts): the list with its manual flag and last run, the
// state with the active version, the version timeline, a draft snapshot, the
// presence of the draft sync, the run list and run details, pausing and the
// archive round trip – shapes and value types, on SQLite and PostgreSQL.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-drizzle-b-"));
const { run, one } = await import("../modules/platform/db");
const { drainWorkflows } = await import("../modules/workflows/queue");
const store = await import("../modules/workflows/store");
const { pauseWorkflow } = await import("../modules/workflows/run-control");
const { workflowArchive, importWorkflow } = await import("../modules/workflows/archive");
const { workflowMonitoring } = await import("../modules/workflows/monitoring");
const S = await import("./helpers/workflow-setup");
const { act, owner, editor, node, chain, workflow, makeDatabase, wid, space } = S;

const dbId = await makeDatabase("Drizzle B");
const trigger = node("trigger.manual", { inputs: [] });
const create = node("action.record.create", { database: dbId, values: { title: "made" } });
const { pageId } = await workflow("Drizzle B flow", chain(trigger, create));
await act({ action: "workflow.run", pageId, inputs: {} });
await drainWorkflows();

test("listWorkflows: manual flag, last live run with numbers", async () => {
  const { workflows } = await store.listWorkflows(owner, wid);
  const w = workflows.find((x) => x.pageId === pageId)!;
  assert.equal(w.title, "Drizzle B flow");
  assert.equal(w.status, "active");
  assert.equal(w.manual, true);
  const last = w.lastRun;
  assert.deepEqual(Object.keys(last).sort(), ["created_at", "finished_at", "id", "status"]);
  assert.equal(last.status, "succeeded");
  assert.equal(z.util.getParsedType(last.created_at), "number");
  assert.equal(z.util.getParsedType(last.finished_at), "number");
});

test("workflowState: the active version and the last run", async () => {
  const state = await store.workflowState(owner, pageId);
  assert.equal(state.status, "active");
  assert.equal(state.active!.number, 1);
  assert.equal(z.util.getParsedType(state.active!.activatedAt), "number");
  assert.equal(state.draft!.changed, false);
  const last = state.lastRun;
  assert.ok(last);
  assert.deepEqual(Object.keys(last).sort(), ["created_at", "finished_at", "id", "mode", "status"]);
  assert.equal(last.mode, "live");
});

test("versions, a draft snapshot and the run details", async () => {
  // A changed draft stores a snapshot of the state before.
  await act({ action: "workflow.draft", pageId, graph: chain(trigger, create, node("action.record.create", { database: dbId, values: { title: "two" } })) });
  const { versions, drafts } = await store.workflowVersions(owner, pageId);
  assert.equal(versions.length, 1);
  assert.equal(versions[0].number, 1);
  assert.equal(z.util.getParsedType(versions[0].activated_at), "number");
  assert.ok(drafts.length >= 1);
  assert.equal(z.util.getParsedType(drafts[0].createdAt), "string");
  const snap = await store.workflowVersion(owner, pageId, drafts[0].id);
  assert.equal(snap.draft, true);
  const v = await store.workflowVersion(owner, pageId, versions[0].id);
  assert.ok("number" in v && "graph_hash" in v);
  assert.equal(v.number, 1);
  assert.equal(z.util.getParsedType(v.graph_hash), "string");
  assert.equal(v.graph.nodes.length, 2);

  const { runs } = await store.listRuns(owner, pageId);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].version, 1);
  const detail = await store.runDetail(owner, runs[0].id);
  assert.equal(detail.timeline.length, 2);
  assert.equal(detail.timeline[0].nodeId, trigger.id);
  assert.equal(z.util.getParsedType(detail.timeline[0].dueAt), "number");
  assert.equal(detail.timeline[0].attempt, 0);
  assert.deepEqual(detail.approvals, []);
  assert.equal(detail.origin, null);
  assert.equal(detail.contentsVisible, true);
});

test("draft sync: presence of others, not of oneself", async () => {
  const s = await store.workflowState(owner, pageId);
  await store.syncDraft(editor, { pageId, generation: s.draft!.generation, cursor: { x: 1.5, y: 2 } });
  await store.syncDraft(editor, { pageId, generation: s.draft!.generation, cursor: { x: 3.25, y: 4 } });
  const mine = await store.syncDraft(owner, { pageId, generation: s.draft!.generation, cursor: { x: 9, y: 9 } });
  assert.deepEqual(mine.presence, [{ user_id: editor.id, name: "editor", x: 3.25, y: 4 }]);
  await store.syncDraft(editor, { pageId, generation: s.draft!.generation, cursor: null });
  assert.deepEqual((await store.syncDraft(owner, { pageId, generation: s.draft!.generation })).presence, []);
});

test("monitoring counts are numbers", async () => {
  const m = await workflowMonitoring();
  for (const k of ["activeWorkflows", "runsPerMinute", "queuedSteps", "runningSteps", "waitingSteps", "oldestDueMs", "undispatchedEvents", "failureRate", "aiTokensToday"] as const)
    assert.equal(z.util.getParsedType(m[k]), "number", k);
  assert.ok(m.activeWorkflows >= 1);
  assert.ok(m.runsPerMinute >= 1);
});

test("archive round trip, pausing", async () => {
  const archive = await workflowArchive(pageId);
  assert.equal(archive.status, "active");
  assert.equal(archive.versions.length, 1);
  assert.equal(archive.versions[0].number, 1);
  const copy = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "workflow", title: "Imported" })).id;
  await run("DELETE FROM workflows WHERE page_id=?", copy);
  await importWorkflow(copy, wid, archive, owner.id);
  const wf = await one<{ status: string; pause_reason: string; active_version_id: string }>("SELECT status,pause_reason,active_version_id FROM workflows WHERE page_id=?", copy);
  assert.equal(wf!.status, "paused");
  assert.equal(wf!.pause_reason, "Importiert.");
  assert.ok(wf!.active_version_id);
  assert.equal(await pauseWorkflow(pageId, { status: "paused", reason: "x", by: owner.id }), true);
  assert.equal((await store.workflowState(owner, pageId)).status, "paused");
  // A draft workflow is not paused.
  const draftPage = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "workflow", title: "Draft only" })).id;
  await store.workflowState(owner, draftPage);
  assert.equal(await pauseWorkflow(draftPage, { status: "paused", reason: "x", by: owner.id }), false);
});
