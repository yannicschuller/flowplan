// Workflow pages on the server (docs/specs/workflows.md §3, §8.11, §10):
// the workflow row of a page, the draft (a Yjs document like a whiteboard,
// merged under a row lock, snapshots at most every 5 minutes), activated
// versions (immutable), activating and pausing with the check, test and
// manual runs, the run list and run details, "open in canvas" for a
// database rule and the rule's replacement when the workflow is activated.
import { errorMessage } from "@/modules/platform/error-message";
import * as Y from "yjs";
import { z } from "zod";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { and, asc, count, desc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { all, audit, id, nowText, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { whiteboardPresenceTable } from "@/modules/platform/db-schema/whiteboard-presence";
import { workflowApprovalsTable } from "@/modules/platform/db-schema/workflow-approvals";
import { workflowRunsTable } from "@/modules/platform/db-schema/workflow-runs";
import { workflowTriggersTable } from "@/modules/platform/db-schema/workflow-triggers";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import { workflowDraftsTable } from "./db-schema/workflow-drafts";
import { workflowHooksTable } from "./db-schema/workflow-hooks";
import { workflowVersionsTable } from "./db-schema/workflow-versions";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, pageRole, requireMember, requirePage } from "@/modules/workspaces/permissions";
import { allow } from "@/modules/platform/action-limits";
import { createPage } from "@/modules/workspaces/page-create";
import { databaseSettings, storeSettings } from "@/modules/databases/database-settings-store";
import type { Identity, Page } from "@/modules/shared/types";
import { contentLocale } from "@/modules/platform/content-locale";
import { AI_TYPES, isTrigger, nodeSpec, runsInline, triggerScope } from "./catalog";
import { requireTokenAi, tokenAiAllowed } from "@/modules/ai/token-access";
import { instanceAiSettings } from "@/modules/ai/settings";
import { issueMessage, outgoing, parseGraph, type GraphIssue, type WorkflowGraph, type WorkflowNode } from "./graph";
import { draftGraph, graphSummary, writeGraph } from "./draft";
import { createWorkflowRecord, hashGraph } from "./workflow-record";
import { hasWorkflowRecord } from "./workflow-exists";
import { registerWorkflowPageHook } from "@/modules/platform/workflow-page-hooks";

export { createWorkflowRecord, hashGraph } from "./workflow-record";
export { hasWorkflowRecord } from "./workflow-exists";
import { automationToGraph } from "./legacy";
import { hasErrors, validateGraph } from "./validate";
import { needsUntrustedSetting } from "./provenance";
import type { RunRow, WorkflowRow } from "./engine";
import { createRun } from "./run-create";
import { graphOf } from "./graph-store";
import { cancelRun, pauseWorkflow, resumeRuns } from "./run-control";
import { emitWorkflowEvent } from "./events";
import { wakeAfterCommit } from "./wake";
import { workflowLimits } from "@/modules/platform/limits";
import { mayObserve } from "./runner";
import { personValue } from "./nodes/data";
import { outputFor, sampleOutput, triggerOutput } from "./nodes/triggers";
import { cleanNotifyGraph } from "@/modules/notifications/notify-text";

const uuid = z.string().uuid();

/* ---------- The workflow row and rights ---------- */

// FLOWPLAN_WORKFLOWS=off (or the administration): no new workflow pages.
export async function assertWorkflowsEnabled() {
  if (!(await workflowLimits()).enabled) throw new HttpError(409, "Workflows sind auf dieser Instanz abgeschaltet.");
}

// A workflow page for `user`: readable (never for guests – 404, §3) and,
// for `write`, editable by a full member (requireMember editor).
export async function requireWorkflow(user: Identity, pageId: string, write = false, allowDeleted = false): Promise<Page> {
  // Guests learn nothing about workflow pages – not even that they exist.
  // raw: the whole page row (Page) goes to the permission checks.
  const seen = await one<Page>("SELECT * FROM pages WHERE id=?", uuid.parse(pageId));
  if (!seen || seen.kind !== "workflow" || (await isGuest(user, seen.workspace_id))) throw new HttpError(404, "Seite nicht gefunden.");
  const page = await requirePage(user, seen.id, write, allowDeleted);
  if (write) await requireMember(user, page.workspace_id, "editor");
  if (!(await hasWorkflowRecord(page.id))) await createWorkflowRecord(page.id, page.workspace_id, user.id);
  return page;
}
// raw: the whole workflow row (WorkflowRow) is handed on, last_events and settings included.
const workflowRow = async (pageId: string) => (await one<WorkflowRow & { activated_at: number | null; paused_at: number | null; pause_reason: string; last_events: string; updated_at: number }>("SELECT * FROM workflows WHERE page_id=?", pageId))!;

/* ---------- Draft ---------- */

type Stored = { state: Uint8Array; generation: string };
async function storedDraft(page: Page, forUpdate = false): Promise<Stored> {
  // FOR UPDATE on PostgreSQL; SQLite's bridge drops it (one writer at a time).
  const read = async (): Promise<Stored | undefined> => {
    const d = workflowDraftsTable;
    const q = orm.select({ state: d.state, generation: d.generation }).from(d).where(eq(d.page_id, page.id)).limit(1);
    return (await (forUpdate ? q.for("update") : q))[0];
  };
  let row = await read();
  if (!row) {
    await createWorkflowRecord(page.id, page.workspace_id, null);
    row = (await read())!;
  }
  return row;
}
export async function draftOf(page: Page): Promise<WorkflowGraph> {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, (await storedDraft(page)).state);
    return draftGraph(doc);
  } finally {
    doc.destroy();
  }
}
// Stores a changed draft: a snapshot of the state before at most every 5
// minutes (the version history), the summary for search.
async function saveDraft(user: Identity, page: Page, before: Uint8Array, doc: Y.Doc) {
  const snaps = snapshotsTable;
  const [recent] = await orm
    .select({ id: snaps.id })
    .from(snaps)
    .where(and(eq(snaps.page_id, page.id), gt(snaps.created_at, nowText(Date.now() - 300_000))))
    .limit(1);
  if (!recent) {
    const old = new Y.Doc();
    Y.applyUpdate(old, before);
    await orm.insert(snaps).values({ id: id(), page_id: page.id, state: before, html: graphSummary(draftGraph(old)), title: page.title, created_by: user.id });
    old.destroy();
  }
  await orm.update(workflowDraftsTable).set({ state: Y.encodeStateAsUpdate(doc), updated_by: user.id, updated_at: Date.now() }).where(eq(workflowDraftsTable.page_id, page.id));
  await orm.update(documentsTable).set({ html: graphSummary(draftGraph(doc)), updated_at: nowText() }).where(eq(documentsTable.page_id, page.id));
  await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, page.id));
  await orm.update(workflowsTable).set({ updated_at: Date.now() }).where(eq(workflowsTable.page_id, page.id));
}

const syncInput = z.object({
  pageId: uuid,
  generation: z.string().max(100),
  update: z.string().max(4_000_000).optional(),
  // State vector of the client: the answer holds only what it misses.
  vector: z.string().max(200_000).optional(),
  cursor: z.object({ x: z.number().finite(), y: z.number().finite() }).nullable().optional(),
});
// workflow.sync: the Yjs exchange of the draft (like whiteboard.sync).
export async function syncDraft(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = syncInput.parse(raw);
  const page = await requireWorkflow(user, b.pageId, !!b.update);
  const s = await storedDraft(page, !!b.update);
  if (b.generation !== s.generation) throw new HttpError(409, "Eine neue Version des Entwurfs ist verfügbar. Er wird neu geladen.");
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, s.state);
    if (b.update) {
      if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
      const before = Y.encodeStateVector(doc);
      Y.applyUpdate(doc, Buffer.from(b.update, "base64"));
      if (Y.encodeStateAsUpdate(doc, before).length > 2) {
        if (draftGraph(doc).nodes.length > 150) throw new HttpError(413, "Höchstens 150 Knoten.");
        await saveDraft(user, page, s.state, doc);
      }
    }
    const wp = whiteboardPresenceTable;
    if (b.cursor !== undefined)
      if (b.cursor)
        await orm
          .insert(wp)
          .values({ page_id: page.id, user_id: user.id, name: user.name, x: b.cursor.x, y: b.cursor.y, seen: Date.now() })
          .onConflictDoUpdate({
            target: [wp.page_id, wp.user_id],
            set: { name: sql`excluded.name`, x: sql`excluded.x`, y: sql`excluded.y`, seen: sql`excluded.seen` },
          });
      else await orm.delete(wp).where(and(eq(wp.page_id, page.id), eq(wp.user_id, user.id)));
    const vector = b.vector ? Buffer.from(b.vector, "base64") : null;
    return {
      state: Buffer.from(vector ? Y.encodeStateAsUpdate(doc, vector) : Y.encodeStateAsUpdate(doc)).toString("base64"),
      generation: s.generation,
      presence: await orm
        .select({ user_id: wp.user_id, name: wp.name, x: wp.x, y: wp.y })
        .from(wp)
        .where(and(eq(wp.page_id, page.id), ne(wp.user_id, user.id), gt(wp.seen, Date.now() - 8000))),
    };
  } finally {
    doc.destroy();
  }
}

// workflow.draft: replaces the draft by a graph (as changes on the Yjs
// document, so it merges with what others are typing); answers the check.
export async function replaceDraft(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = z.object({ pageId: uuid, graph: z.unknown() }).parse(raw);
  const page = await requireWorkflow(user, b.pageId, true);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  let graph: WorkflowGraph;
  try {
    graph = cleanNotifyGraph(parseGraph(b.graph));
  } catch (error) {
    throw new HttpError(400, error instanceof z.ZodError ? "Ungültiger Workflow." : errorMessage(error) || "Ungültiger Workflow.");
  }
  const s = await storedDraft(page, true);
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, s.state);
    writeGraph(doc, graph);
    await saveDraft(user, page, s.state, doc);
  } finally {
    doc.destroy();
  }
  return { ok: true, issues: await checked(user, page, graph) };
}
async function checked(user: Identity, page: Page, graph: WorkflowGraph, runner: Identity | null = user) {
  const issues = await validateGraph(graph, { workspaceId: page.workspace_id, runner, pageId: page.id });
  const locale = contentLocale();
  return issues.map((i) => ({ ...i, message: issueMessage(i, locale) }));
}

/* ---------- Activate, pause ---------- */

// An API token hands its own AI restriction on to the runs it starts
// (modules/ai/token-access.ts): without "KI und Transkription" – or while the
// administration switched AI off for tokens – a token activates no AI nodes,
// as its test run of the same draft is refused (#482).
async function tokenAiIssues(user: Identity, graph: WorkflowGraph): Promise<GraphIssue[]> {
  if (!user.apiScope || tokenAiAllowed(user, await instanceAiSettings())) return [];
  const locale = contentLocale();
  return graph.nodes
    .filter((n) => AI_TYPES.has(n.type))
    .map((n) => {
      const issue: GraphIssue = { level: "error", code: "ai_unavailable", nodeId: n.id };
      return { ...issue, message: issueMessage(issue, locale) };
    });
}

// The triggers of the active version in the lookup table (§4.1).
async function writeTriggers(page: Page, versionId: string, graph: WorkflowGraph) {
  await orm.delete(workflowTriggersTable).where(eq(workflowTriggersTable.page_id, page.id));
  for (const n of graph.nodes) {
    if (!isTrigger(n.type) || n.disabled) continue;
    const spec = nodeSpec(n.type);
    if (!spec?.event) continue;
    const c = n.config;
    const scope = triggerScope(n.type, c);
    // An immediate part: the trigger leads straight to a node that runs inline.
    const inline = spec.inline && outgoing(graph, n.id, "out").some((e) => {
      const next = graph.nodes.find((x) => x.id === e.to.node);
      return !!next && runsInline(next);
    });
    await orm.insert(workflowTriggersTable).values({
      page_id: page.id,
      node_id: n.id,
      version_id: versionId,
      workspace_id: page.workspace_id,
      kind: spec.event,
      scope_id: scope,
      config: JSON.stringify(c),
      inline: inline ? 1 : 0,
    });
    // A webhook trigger's address follows the active version's mode.
    const h = workflowHooksTable;
    if (n.type === "trigger.webhook")
      await orm
        .update(h)
        .set({ mode: c.mode === "token" ? "token" : "signed" })
        .where(and(eq(h.page_id, page.id), eq(h.node_id, n.id)));
  }
}

// workflow.activate: the draft becomes the next version; the person
// activating runs it from now on (E4); runs held by a pause continue on
// their own version. A rule this workflow extends is replaced in the same
// transaction – never both, never neither (§2).
export async function activateWorkflow(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = z.object({ pageId: uuid, note: z.string().trim().max(500).default("") }).parse(raw);
  const page = await requireWorkflow(user, b.pageId, true);
  const limits = await workflowLimits();
  if (!limits.enabled) throw new HttpError(409, "Workflows sind auf dieser Instanz abgeschaltet.");
  const role = await pageRole(user, page);
  if (role !== "editor" && role !== "owner") throw new HttpError(403, "Keine Berechtigung für diese Seite.");
  // Messages of notifications are cleaned once more (#330).
  const graph = cleanNotifyGraph(await draftOf(page));
  const runner: Identity = { ...user, isAdmin: false, groups: [], apiScope: undefined };
  const found = await checked(user, page, graph, runner);
  const issues = [...found, ...(await tokenAiIssues(user, graph)).filter((i) => !found.some((f) => f.code === i.code && f.nodeId === i.nodeId))];
  // Not activated: the answer says why (no error, nothing written).
  if (hasErrors(issues)) return { ok: false, issues };
  const wf = await workflowRow(page.id);
  if (wf.status !== "active") {
    const [active] = await orm
      .select({ n: count() })
      .from(workflowsTable)
      .where(and(eq(workflowsTable.workspace_id, page.workspace_id), eq(workflowsTable.status, "active")));
    if (Number(active?.n || 0) >= limits.activePerWorkspace) throw new HttpError(409, `Höchstens ${limits.activePerWorkspace} aktive Workflows je Arbeitsbereich.`);
  }
  const hash = hashGraph(graph);
  const wv = workflowVersionsTable;
  const previous = wf.active_version_id
    ? (await orm.select({ graph_hash: wv.graph_hash }).from(wv).where(eq(wv.id, wf.active_version_id)).limit(1))[0]
    : undefined;
  let versionId = wf.active_version_id;
  let number = 0;
  // An unchanged draft keeps its version (activating after a pause).
  if (!previous || previous.graph_hash !== hash) {
    const [top] = await orm
      .select({ n: sql<number>`coalesce(max(${wv.number}),0)` })
      .from(wv)
      .where(eq(wv.page_id, page.id));
    number = Number(top?.n || 0) + 1;
    versionId = id();
    await orm.insert(wv).values({
      id: versionId,
      page_id: page.id,
      number,
      graph: JSON.stringify(graph),
      graph_hash: hash,
      activated_by: user.id,
      activated_at: Date.now(),
      note: b.note,
    });
  }
  const runnerChanged = wf.runner_id && wf.runner_id !== user.id;
  await orm
    .update(workflowsTable)
    .set({
      status: "active",
      active_version_id: versionId,
      runner_id: user.id,
      activated_at: Date.now(),
      paused_at: null,
      paused_by: null,
      pause_reason: "",
      failure_streak: 0,
      updated_at: Date.now(),
    })
    .where(eq(workflowsTable.page_id, page.id));
  await writeTriggers(page, versionId!, graph);
  await resumeRuns(page.id);
  // A database rule extended into this workflow: replaced now.
  const settings: unknown = JSON.parse(wf.settings || "{}");
  if (settings === null) throw new TypeError("Invalid workflow settings");
  if (z.util.isObject(settings) && settings.replaces) {
    const replacement = z.object({ database: z.string(), rule: z.string() }).safeParse(settings.replaces);
    if (!replacement.success) throw new TypeError("Invalid rule replacement");
    // raw: the whole page row (Page) of the database.
    const db = await one<Page>("SELECT * FROM pages WHERE id=?", replacement.data.database);
    if (db) {
      const current = await databaseSettings(db.id);
      const rules = (current.automations || []).map((a) => (a.id === replacement.data.rule ? { ...a, enabled: false, workflow: page.id } : a));
      await storeSettings(db.id, { ...current, automations: rules });
    }
  }
  await audit(user.id, "workflow.activated", page.id, JSON.stringify({ version: number || undefined, versionId, hash, runner: user.id }));
  // Activated again on the same version after a pause.
  if (!number && (wf.status === "paused" || wf.status === "auto_paused")) await audit(user.id, "workflow.resumed", page.id, versionId || "");
  if (runnerChanged) await audit(user.id, "workflow.runner_changed", page.id, `${wf.runner_id} → ${user.id}`);
  wakeAfterCommit();
  return { ok: true, versionId, number: number || undefined, issues };
}

// Pauses a workflow: no new runs (its triggers leave the lookup table),
// open runs are held – or cancelled when asked (§8.11).
export async function pauseCommand(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = z.object({ pageId: uuid, cancelRuns: z.boolean().default(false), reason: z.string().trim().max(300).default("") }).parse(raw);
  const page = await requireWorkflow(user, b.pageId, true);
  await pauseWorkflow(page.id, { status: "paused", reason: b.reason, by: user.id, cancelRuns: b.cancelRuns });
  return { ok: true };
}
// Pages in the trash behave as paused (no new runs, open runs held);
// restored they stay paused (§3).
export async function trashWorkflows(pageIds: string[], by: string) {
  for (const pid of pageIds)
    if (await hasWorkflowRecord(pid)) await pauseWorkflow(pid, { status: "paused", reason: "Im Papierkorb.", by });
}

/* ---------- Reading ---------- */

function activeNeedsSetting(raw: string) {
  try {
    return needsUntrustedSetting(parseGraph(JSON.parse(raw)));
  } catch {
    return false;
  }
}
export async function workflowState(user: Identity, pageId: string) {
  const page = await requireWorkflow(user, pageId);
  const wf = await workflowRow(page.id);
  const canEdit = ["editor", "owner"].includes((await pageRole(user, page)) || "") && !(await isGuest(user, page.workspace_id)) && user.apiScope !== "read";
  const runs = workflowRunsTable;
  // raw: the whole version row, as upstream reads it (columns the schema does not list stay in it).
  const version = wf.active_version_id ? await one<{ id: string; number: number; graph: string; activated_by: string; activated_at: number; note: string; graph_hash: string }>("SELECT * FROM workflow_versions WHERE id=?", wf.active_version_id) : undefined;
  const draft = canEdit ? await draftOf(page) : null;
  const stored = canEdit ? await storedDraft(page) : null;
  return {
    pageId: page.id,
    title: page.title,
    status: wf.status,
    pauseReason: wf.pause_reason || null,
    runner: await personValue(wf.runner_id, page.workspace_id),
    activatedAt: wf.activated_at,
    pausedAt: wf.paused_at,
    throttled: wf.throttled,
    canEdit,
    active: version
      ? {
          id: version.id,
          number: version.number,
          graph: JSON.parse(version.graph),
          activatedBy: await personValue(version.activated_by, page.workspace_id),
          activatedAt: version.activated_at,
          note: version.note,
          // Activated before outside data choosing recipients or targets
          // needed the setting (0.10.0): it keeps running, marked; activating
          // again needs the setting (modules/workflows/provenance.ts).
          needsUntrustedSetting: activeNeedsSetting(version.graph),
        }
      : null,
    draft: draft
      ? {
          graph: draft,
          generation: stored!.generation,
          state: Buffer.from(stored!.state).toString("base64"),
          changed: !version || version.graph_hash !== hashGraph(draft),
          issues: await checked(user, page, draft),
        }
      : null,
    lastRun: (
      await orm
        .select({ id: runs.id, status: runs.status, mode: runs.mode, created_at: runs.created_at, finished_at: runs.finished_at })
        .from(runs)
        .where(eq(runs.page_id, page.id))
        .orderBy(desc(runs.created_at), desc(runs.seq))
        .limit(1)
    )[0],
  };
}
export async function listWorkflows(user: Identity, workspaceId: string) {
  await requireMember(user, uuid.parse(workspaceId));
  if (await isGuest(user, workspaceId)) return { workflows: [] };
  const w = workflowsTable;
  const p = pagesTable;
  const t = workflowTriggersTable;
  const runs = workflowRunsTable;
  const rows = await orm
    .select({
      page_id: w.page_id,
      status: w.status,
      runner_id: w.runner_id,
      title: p.title,
      manual: sql<number>`(select count(*) from ${t} where ${t.page_id}=${w.page_id} and ${t.kind}='manual')`,
    })
    .from(w)
    .innerJoin(p, eq(p.id, w.page_id))
    .where(and(eq(w.workspace_id, workspaceId), isNull(p.deleted_at)))
    .orderBy(asc(p.title));
  const out = [];
  for (const r of rows) {
    // raw: the whole page row (Page) goes to pageRole.
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", r.page_id);
    if (!page || !(await pageRole(user, page))) continue;
    out.push({
      pageId: r.page_id,
      title: r.title,
      status: r.status,
      runner: await personValue(r.runner_id, workspaceId),
      // Has an active manual trigger (a button can start it).
      manual: Number(r.manual) > 0,
      lastRun: (
        await orm
          .select({ id: runs.id, status: runs.status, created_at: runs.created_at, finished_at: runs.finished_at })
          .from(runs)
          .where(and(eq(runs.page_id, r.page_id), eq(runs.mode, "live")))
          .orderBy(desc(runs.created_at), desc(runs.seq))
          .limit(1)
      )[0],
    });
  }
  return { workflows: out };
}

// The versions (activated) and draft snapshots as one timeline (§3, §10.5).
export async function workflowVersions(user: Identity, pageId: string) {
  const page = await requireWorkflow(user, pageId);
  const wv = workflowVersionsTable;
  const versions = await orm
    .select({ id: wv.id, number: wv.number, activated_by: wv.activated_by, activated_at: wv.activated_at, note: wv.note })
    .from(wv)
    .where(eq(wv.page_id, page.id))
    .orderBy(desc(wv.number));
  const s = snapshotsTable;
  const snapshots = await orm
    .select({ id: s.id, created_by: s.created_by, created_at: s.created_at })
    .from(s)
    .where(eq(s.page_id, page.id))
    .orderBy(desc(s.created_at), desc(s.seq))
    .limit(200);
  return {
    versions: await Promise.all(versions.map(async (v) => ({ ...v, activatedBy: await personValue(v.activated_by, page.workspace_id) }))),
    drafts: await Promise.all(snapshots.map(async (s) => ({ id: s.id, createdAt: s.created_at, createdBy: await personValue(s.created_by, page.workspace_id) }))),
  };
}
export async function workflowVersion(user: Identity, pageId: string, versionId: string) {
  const page = await requireWorkflow(user, pageId);
  // raw: the whole version row goes into the answer.
  const v = await one<{ id: string; number: number; graph: string; activated_by: string; activated_at: number; note: string }>("SELECT * FROM workflow_versions WHERE id=? AND page_id=?", versionId, page.id);
  if (v) return { ...v, graph: JSON.parse(v.graph) };
  const s = snapshotsTable;
  const [snap] = await orm
    .select({ id: s.id, state: s.state, created_at: s.created_at })
    .from(s)
    .where(and(eq(s.id, versionId), eq(s.page_id, page.id)))
    .limit(1);
  if (!snap) throw new HttpError(404, "Version nicht gefunden.");
  const doc = new Y.Doc();
  Y.applyUpdate(doc, snap.state!);
  const graph = draftGraph(doc);
  doc.destroy();
  return { id: snap.id, draft: true, createdAt: snap.created_at, graph };
}
// workflow.restore: a version or a draft snapshot becomes the draft – never
// the active version directly.
export async function restoreVersion(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = z.object({ pageId: uuid, versionId: uuid }).parse(raw);
  const { graph } = await workflowVersion(user, b.pageId, b.versionId);
  return await replaceDraft(user, { pageId: b.pageId, graph });
}

/* ---------- Runs ---------- */

type StepView = { id: string; node_id: string; iteration: string; via: string; status: string; attempt: number; port: string | null; input: string | null; output: string | null; error: string | null; error_kind: string | null; started_at: number | null; finished_at: number | null; due_at: number };
// The person a run ran as sees its inputs and outputs; others its status
// and errors without data (§9.3, open question 1 as decided).
const seesContents = (user: Identity, runRow: RunRow) => !!runRow.runner_id && runRow.runner_id === user.id;
export async function listRuns(user: Identity, pageId: string, query: { status?: string; mode?: string; limit?: number; before?: number; q?: string } = {}) {
  const page = await requireWorkflow(user, pageId);
  const where = ["page_id=?"];
  const params: (string | number)[] = [page.id];
  if (query.status === "failed" || query.status === "succeeded" || query.status === "cancelled") {
    where.push("status=?");
    params.push(query.status);
  } else if (query.status === "open") where.push("status IN ('queued','running','waiting','held')");
  if (query.mode === "test") where.push("mode<>'live'");
  else if (query.mode === "live") where.push("mode='live'");
  if (query.before) {
    where.push("created_at<?");
    params.push(query.before);
  }
  // Search: the run's id, its error, or a step's error (what the list shows).
  const q = query.q?.trim().slice(0, 100).toLowerCase();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push("(lower(id) LIKE ? ESCAPE '\\' OR lower(COALESCE(error,'')) LIKE ? ESCAPE '\\' OR EXISTS(SELECT 1 FROM workflow_steps s WHERE s.run_id=workflow_runs.id AND lower(COALESCE(s.error,'')) LIKE ? ESCAPE '\\'))");
    params.push(like, like, like);
  }
  if (query.status === "waiting") where.push("status='waiting'");
  const limit = Math.max(1, Math.min(200, query.limit || 50));
  // raw: a filter put together per query, LIKE … ESCAPE, a whole-row read.
  const runs = await all<RunRow & { created_at: number; started_at: number | null; finished_at: number | null; failed_node_id: string | null }>(
    `SELECT * FROM workflow_runs WHERE ${where.join(" AND ")} ORDER BY created_at DESC,seq DESC LIMIT ${limit}`,
    ...params,
  );
  const wv = workflowVersionsTable;
  const numbers = new Map((await orm.select({ id: wv.id, number: wv.number }).from(wv).where(eq(wv.page_id, page.id))).map((v) => [v.id, v.number]));
  return {
    runs: runs.map((r) => ({
      id: r.id,
      status: r.status,
      mode: r.mode,
      version: numbers.get(r.version_id) ?? null,
      triggerNodeId: r.trigger_node_id,
      steps: r.steps,
      depth: r.depth,
      originRunId: r.origin_run_id,
      failedNodeId: r.failed_node_id,
      error: r.error,
      createdAt: r.created_at,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
    })),
  };
}
export function approvalIds(raw: string) {
  const ids = z.array(z.string()).safeParse(JSON.parse(raw));
  if (!ids.success) throw new TypeError("Invalid stored approvers");
  return ids.data;
}

export async function runDetail(user: Identity, runId: string) {
  // raw: the whole run row (RunRow) goes to graphOf and into the answer.
  const r = await one<RunRow & { created_at: number; started_at: number | null; finished_at: number | null; failed_node_id: string | null; error_kind: string | null; ai_tokens: number }>("SELECT * FROM workflow_runs WHERE id=?", uuid.parse(runId));
  if (!r) throw new HttpError(404, "Lauf nicht gefunden.");
  const page = await requireWorkflow(user, r.page_id);
  const contents = seesContents(user, r);
  // raw: the whole step rows, as upstream reads them (they go into the answer).
  const steps = await all<StepView>("SELECT * FROM workflow_steps WHERE run_id=? ORDER BY created_at,seq", r.id);
  const graph = await graphOf(r);
  const runs = workflowRunsTable;
  const ap = workflowApprovalsTable;
  const origin = r.origin_run_id
    ? (
        await orm
          .select({ page_id: runs.page_id, title: pagesTable.title })
          .from(runs)
          .innerJoin(pagesTable, eq(pagesTable.id, runs.page_id))
          .where(eq(runs.id, r.origin_run_id))
          .limit(1)
      )[0]
    : undefined;
  return {
    id: r.id,
    pageId: page.id,
    status: r.status,
    mode: r.mode,
    versionId: r.version_id.startsWith("test:") ? null : r.version_id,
    graph,
    runner: await personValue(r.runner_id, page.workspace_id),
    contentsVisible: contents,
    triggerNodeId: r.trigger_node_id,
    depth: r.depth,
    // raw: the whole page row (Page) goes to pageRole.
    origin: origin ? { runId: r.origin_run_id, pageId: origin.page_id, title: (await pageRole(user, (await one<Page>("SELECT * FROM pages WHERE id=?", origin.page_id))!)) ? origin.title : null } : null,
    error: r.error,
    errorKind: r.error_kind ?? null,
    failedNodeId: r.failed_node_id,
    steps: r.steps,
    aiTokens: r.ai_tokens,
    approvals: (
      await orm
        .select({ id: ap.id, step_id: ap.step_id, decision: ap.decision, approvers: ap.approvers, expires_at: ap.expires_at, decided_by: ap.decided_by })
        .from(ap)
        .where(eq(ap.run_id, r.id))
    ).map((a) => ({ id: a.id, stepId: a.step_id, decision: a.decision, expiresAt: a.expires_at, canDecide: !a.decision && approvalIds(a.approvers).includes(user.id) })),
    createdAt: r.created_at,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    timeline: steps.map((s) => ({
      id: s.id,
      nodeId: s.node_id,
      iteration: s.iteration,
      via: s.via,
      status: s.status,
      attempt: s.attempt,
      port: s.port,
      dueAt: s.due_at,
      startedAt: s.started_at,
      finishedAt: s.finished_at,
      errorKind: s.error_kind,
      error: s.error,
      // The test graph sits in the trigger step's input: not shown as data.
      input: contents && s.node_id !== r.trigger_node_id && s.input ? JSON.parse(s.input) : null,
      output: contents && s.output ? JSON.parse(s.output) : null,
    })),
  };
}
export async function cancelRunCommand(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = z.object({ runId: uuid }).parse(raw);
  const [r] = await orm.select({ id: workflowRunsTable.id, page_id: workflowRunsTable.page_id }).from(workflowRunsTable).where(eq(workflowRunsTable.id, b.runId)).limit(1);
  if (!r) throw new HttpError(404, "Lauf nicht gefunden.");
  await requireWorkflow(user, r.page_id, true);
  const cancelled = await cancelRun(r.id);
  if (cancelled) await audit(user.id, "workflow.run.cancelled", r.page_id, r.id);
  return { ok: true, cancelled };
}

/* ---------- Test runs, manual runs ---------- */

const pageReference = z.object({ id: z.string() });
const eventReferences = z.object({
  record: pageReference.extend({ database: pageReference.nullish() }).nullish(),
  page: pageReference.nullish(),
});

const testInput = z.object({
  pageId: uuid,
  mode: z.enum(["test", "dry"]).default("dry"),
  // Which trigger (default: the first).
  nodeId: z.string().max(40).optional(),
  // Where the trigger's data comes from (§10.3).
  data: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("sample") }),
      z.object({ kind: z.literal("last") }),
      z.object({ kind: z.literal("record"), rowId: uuid }),
      z.object({ kind: z.literal("page"), pageId: uuid }),
      z.object({ kind: z.literal("custom"), output: z.record(z.string(), z.unknown()) }),
    ])
    .default({ kind: "sample" }),
  // Dry runs: approvals assumed as approved (default) or rejected (§10.3).
  assume: z.enum(["approved", "rejected"]).default("approved"),
  // A dry run that reaches nothing outside Flowplan, not even a GET marked
  // "also in dry runs" (the MCP server's tests, modules/workflows/mcp-tools.ts).
  offline: z.boolean().default(false),
});
// workflow.test: a test run (real effects, as the tester) or a dry run of
// the draft. Test runs run as the person testing, never as the runner (§9.2).
export async function startTestRun(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = testInput.parse(raw);
  if (b.offline && b.mode !== "dry") throw new HttpError(400, "Offline nur als Probelauf.");
  const page = await requireWorkflow(user, b.pageId, true);
  const limits = await workflowLimits();
  if (!allow(`workflow-test:${user.id}`, limits.testRunsPerMinute, 60_000)) throw new HttpError(429, "Zu viele Testläufe. Bitte kurz warten.");
  const graph = await draftOf(page);
  const issues = await checked(user, page, graph);
  // A dry run sends and changes nothing: it may show what outside data
  // would choose before the setting allows it (modules/workflows/provenance.ts).
  const tolerated = ["page_not_readable", "page_not_writable", ...(b.mode === "dry" ? ["untrusted_recipients", "untrusted_target"] : [])];
  if (hasErrors(issues.filter((i) => !tolerated.includes(i.code)))) return { ok: false, runId: null, issues };
  const node = graph.nodes.find((n) => (b.nodeId ? n.id === b.nodeId : isTrigger(n.type)));
  if (!node || !isTrigger(node.type)) throw new HttpError(400, "Kein Auslöser.");
  const spec = nodeSpec(node.type)!;
  const tester: Identity = { ...user, isAdmin: false, groups: [], workflowRun: true };
  let triggerValue: ReturnType<typeof sampleOutput>;
  const d = b.data;
  if (d.kind === "custom") triggerValue = d.output;
  else if (d.kind === "sample") {
    triggerValue = sampleOutput(spec.outputs);
    // The webhook's expected fields (for the picker) fill the sample body,
    // a Flowlet event's its values.
    if (node.type.startsWith("trigger.booking.")) triggerValue.answers = Object.fromEntries(z.array(z.object({ name: z.string() })).parse(node.config.fields || []).map((f) => [f.name, "…"]));
    if (node.type === "trigger.webhook" || node.type === "trigger.flowlet.event") {
      const fields = z.array(z.object({ name: z.string(), type: z.string().optional() })).parse(node.config.fields || []);
      triggerValue[node.type === "trigger.webhook" ? "body" : "values"] = Object.fromEntries(
        fields.map((f) => [f.name, f.type === "number" ? 1 : f.type === "boolean" ? true : f.type === "date" ? new Date().toISOString().slice(0, 10) : f.type === "list" ? [] : "…"]),
      );
    }
  }
  else if (d.kind === "record") {
    const [row] = await orm.select({ id: rowsTable.id, page_id: rowsTable.page_id }).from(rowsTable).where(eq(rowsTable.id, d.rowId)).limit(1);
    if (!row || !(await mayObserve(tester, row.page_id, row.id))) throw new HttpError(404, "Eintrag nicht gefunden.");
    triggerValue = await triggerOutput(node.type, { workspace_id: page.workspace_id, page_id: row.page_id, row_id: row.id, actor_id: user.id }, { via: "app" }, tester);
  } else if (d.kind === "page") {
    if (!(await mayObserve(tester, d.pageId))) throw new HttpError(404, "Seite nicht gefunden.");
    triggerValue = await triggerOutput(node.type, { workspace_id: page.workspace_id, page_id: d.pageId, row_id: null, actor_id: user.id }, {}, tester, { timeZone: graph.settings.timeZone });
  } else {
    // The last real event – only when the tester may see what it is about.
    const wf = await workflowRow(page.id);
    const events: unknown = JSON.parse(wf.last_events || "{}");
    if (events === null) throw new TypeError("Invalid workflow events");
    const last = z.util.isObject(events) ? events[node.id] : undefined;
    const output = z.util.isObject(last) ? last.output : undefined;
    if (!z.util.isObject(output)) throw new HttpError(404, "Noch kein echtes Ereignis.");
    const refs = eventReferences.safeParse(output);
    if (!refs.success) throw new HttpError(404, "Noch kein echtes Ereignis.");
    const { record, page: eventPage } = refs.data;
    const pageRef = record?.database?.id ?? eventPage?.id;
    if (pageRef && !(await mayObserve(tester, pageRef, record?.id))) throw new HttpError(404, "Noch kein echtes Ereignis.");
    // Built for the runner: rebuilt for the tester, without what their read rules hide.
    triggerValue = await outputFor(node.type, output, tester, node.config, { timeZone: graph.settings.timeZone });
  }
  const runId = await createRun({
    workflow: { page_id: page.id, workspace_id: page.workspace_id, runner_id: user.id },
    page,
    versionId: "",
    graph,
    triggerNode: node,
    triggerValue,
    mode: b.mode,
    runnerId: user.id,
    testGraph: graph,
    testOptions: { approval: b.assume, ...(b.offline && { offline: true }) },
  });
  wakeAfterCommit();
  return { ok: true, runId, issues };
}

// Who may start a manual trigger (§10.8, open question 4 as decided):
// editors of the workflow by default; with `who: "members"` every full
// member who sees the workflow page – or the page that carries its button
// (`host`: readable, in the same workspace, its document holds a button for
// this workflow). Never guests, never read tokens. The run always runs as
// the workflow's runner; the starter is `startedBy`.
async function startRights(user: Identity, pageId: string, host?: string) {
  // raw: whole page rows (Page) go to the permission checks and the run.
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", uuid.parse(pageId));
  if (!page || page.kind !== "workflow" || (await isGuest(user, page.workspace_id))) throw new HttpError(404, "Seite nicht gefunden.");
  await requireMember(user, page.workspace_id);
  const role = await pageRole(user, page);
  let viaHost = false;
  if (!role && host) {
    const hostPage = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", uuid.parse(host));
    const html = hostPage && hostPage.workspace_id === page.workspace_id && (await pageRole(user, hostPage)) ? (await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, hostPage.id)).limit(1))[0]?.html || "" : "";
    viaHost = html.includes(`data-workflow-button="${page.id}"`);
  }
  if (!role && !viaHost) throw new HttpError(404, "Seite nicht gefunden.");
  const wf = await workflowRow(page.id);
  const wv = workflowVersionsTable;
  const v =
    wf.status === "active" && wf.active_version_id
      ? (await orm.select({ graph: wv.graph }).from(wv).where(eq(wv.id, wf.active_version_id)).limit(1))[0]
      : undefined;
  const graph = v ? parseGraph(JSON.parse(v.graph)) : null;
  const nodes = (graph?.nodes || []).filter((n) => n.type === "trigger.manual" && !n.disabled);
  const may = (node: WorkflowNode) =>
    user.apiScope !== "read" && (node.config.who === "members" ? true : !viaHost && (role === "editor" || role === "owner"));
  return { page, wf, role, viaHost, nodes, may, graph };
}
function manualInputs(node: WorkflowNode) {
  const fields = z.array(z.looseObject({ name: z.string(), type: z.string().optional(), required: z.boolean().optional() })).safeParse(node.config.inputs || []);
  if (!fields.success) throw new TypeError("Invalid manual trigger inputs");
  return fields.data;
}

// GET /api/workflows/{id}/start?host=: what the button on a page shows.
export async function manualStartInfo(user: Identity, pageId: string, host?: string) {
  const r = await startRights(user, pageId, host);
  const node = r.nodes[0];
  return {
    pageId: r.page.id,
    // The workflow's own title only for those who may read it.
    title: r.role ? r.page.title : null,
    status: r.wf.status,
    nodeId: node?.id ?? null,
    inputs: node ? manualInputs(node) : [],
    may: !!node && r.may(node),
    canEdit: r.role === "editor" || r.role === "owner",
  };
}

// workflow.run: starts a workflow with a manual trigger (§6.1, §10.8).
// `test`/`dry` run the draft as the starter (editors only).
export async function startManualRun(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = z
    .object({
      pageId: uuid,
      nodeId: z.string().max(40).optional(),
      inputs: z.record(z.string(), z.unknown()).default({}),
      mode: z.enum(["live", "test", "dry"]).default("live"),
      source: z.enum(["workflow", "block", "api"]).default("workflow"),
      // The page with the button (source "block").
      host: uuid.optional(),
    })
    .parse(raw);
  if (b.mode !== "live") {
    const graph = await draftOf(await requireWorkflow(user, b.pageId, true));
    const node = graph.nodes.find((n) => n.type === "trigger.manual" && (!b.nodeId || n.id === b.nodeId));
    if (!node) throw new HttpError(400, "Kein manueller Auslöser.");
    return await startTestRun(user, { pageId: b.pageId, mode: b.mode, nodeId: node.id, data: { kind: "custom", output: { inputs: b.inputs, startedBy: await personValue(user.id), source: b.source } } });
  }
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  const r = await startRights(user, b.pageId, b.source === "block" ? b.host : undefined);
  const page = r.page;
  if (r.wf.status !== "active" || !r.wf.active_version_id) throw new HttpError(409, "Der Workflow ist nicht aktiv.");
  const node = r.nodes.find((n) => !b.nodeId || n.id === b.nodeId);
  if (!node) throw new HttpError(400, "Kein manueller Auslöser.");
  if (!r.may(node)) throw new HttpError(403, "Keine Berechtigung, diesen Workflow zu starten.");
  // A token without the AI permission starts no AI nodes (#482).
  if (user.apiScope && r.graph?.nodes.some((n) => AI_TYPES.has(n.type) && !n.disabled)) await requireTokenAi(user);
  // Inputs: the trigger's fields, required ones present.
  const inputs: Record<string, string | number | boolean> = {};
  for (const field of manualInputs(node)) {
    const value = b.inputs[field.name];
    if (field.required && (value === undefined || value === null || value === "")) throw new HttpError(400, `„${field.name}“ fehlt.`);
    if (value !== undefined) inputs[field.name] = field.type === "number" ? Number(value) : field.type === "boolean" ? value === true || value === "true" : String(value).slice(0, 10_000);
  }
  const eventId = await emitWorkflowEvent("manual", {
    workspaceId: page.workspace_id,
    scopeId: page.id,
    pageId: null,
    actorId: user.id,
    payload: { workflow: page.id, node: node.id, inputs, source: b.source },
    checked: true,
  });
  return { ok: true, eventId };
}

/* ---------- Rules → canvas ---------- */

// "Open in canvas and extend" (§2): a workflow page next to the database
// with the rule as draft; the rule stays active until the workflow is
// activated, then it is replaced (activateWorkflow).
export async function workflowFromRule(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = z.object({ pageId: uuid, automationId: z.string().min(1).max(60), timeZone: z.string().max(100).optional() }).parse(raw);
  const db = await requirePage(user, b.pageId, true);
  if (db.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireMember(user, db.workspace_id, "editor");
  const settings = await databaseSettings(db.id);
  const rule = settings.automations?.find((a) => a.id === b.automationId);
  if (!rule) throw new HttpError(404, "Regel nicht gefunden.");
  if (rule.workflow) throw new HttpError(409, "Diese Regel ist schon als Workflow erweitert.");
  // "Aufgabe erstellen" of a rule (#380) has no node of the canvas yet.
  if (rule.actions.some((a) => a.type === "task")) throw new HttpError(409, "Regeln mit „Aufgabe erstellen“ lassen sich noch nicht im Canvas öffnen.");
  const fields = JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, db.id)).limit(1))[0]!.fields);
  const graph = automationToGraph(rule, db.id, fields);
  if (rule.trigger.type !== "schedule" && b.timeZone) graph.settings.timeZone = b.timeZone;
  // Readable labels for the nodes (the rules' graphs use short English ones).
  const names: Record<string, [string, string]> = {};
  for (const n of graph.nodes) names[n.id] = (nodeSpec(n.type)?.name ?? [n.label, n.label]);
  const used = new Map<string, number>();
  const de = !contentLocale().startsWith("en");
  for (const n of graph.nodes) {
    const base = (de ? names[n.id][0] : names[n.id][1]).slice(0, 55);
    const k = (used.get(base) || 0) + 1;
    used.set(base, k);
    n.label = k > 1 ? `${base} ${k}` : base;
  }
  const title = `${rule.name || (de ? "Regel" : "Rule")} (Workflow)`.slice(0, 200);
  const pageId = await createPage(db.workspace_id, db.space_id, user.id, title, "workflow", db.parent_id);
  await createWorkflowRecord(pageId, db.workspace_id, user.id, graph);
  await orm
    .update(workflowsTable)
    .set({ settings: JSON.stringify({ replaces: { database: db.id, rule: rule.id } }) })
    .where(eq(workflowsTable.page_id, pageId));
  return { id: pageId };
}

/* ---------- Copies ---------- */

// A duplicate copies the draft as a draft – never active, no secrets, no
// hook addresses (§3).
export async function copyWorkflow(source: string, target: string, workspaceId: string, userId: string) {
  const [s] = await orm.select({ state: workflowDraftsTable.state }).from(workflowDraftsTable).where(eq(workflowDraftsTable.page_id, source)).limit(1);
  const doc = new Y.Doc();
  if (s) Y.applyUpdate(doc, s.state);
  const graph = draftGraph(doc);
  doc.destroy();
  await createWorkflowRecord(target, workspaceId, userId, graph);
}
export type { GraphIssue };
// The documents module copies a duplicated workflow page through the platform slot (modules/documents/page-tree.ts).
registerWorkflowPageHook("copyWorkflow", copyWorkflow);
