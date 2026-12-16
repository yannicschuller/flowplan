// Wave 2 actions on workflows (docs/specs/workflows.md §8.6, §8.7, §9.5,
// §9.6, §10.4): retrying a run from the failed node, deciding approvals,
// the credentials of HTTP nodes (sealed, bound to a host, never read back)
// and the addresses of webhook triggers, and what the editor may pick
// (released chat webhooks, inbound addresses to this workflow).
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { and, asc, count, desc, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { all, audit, id, one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { inboundAddressesTable } from "@/modules/platform/db-schema/inbound-addresses";
import { journalSettingsTable } from "@/modules/platform/db-schema/journal-settings";
import { workflowApprovalsTable } from "@/modules/platform/db-schema/workflow-approvals";
import { workflowRunsTable } from "@/modules/platform/db-schema/workflow-runs";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import { workflowCredentialsTable } from "./db-schema/workflow-credentials";
import { workflowStepsTable } from "./db-schema/workflow-steps";
import { workflowVersionsTable } from "./db-schema/workflow-versions";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { securityEvent } from "@/modules/auth/security-events";
import type { MobileDevice } from "@/modules/document-model/mobile-device";
import { pageRole } from "@/modules/workspaces/permissions";
import { sealWorkflowCredential } from "@/modules/platform/sealed-values";
import { workflowChatHooks } from "@/modules/notifications/webhooks";
import { workspacePrintPresets } from "@/modules/import-export/print-settings";
import type { Identity, Page } from "@/modules/shared/types";
import { afterStep, type RunRow } from "./engine";
import { graphOf } from "./graph-store";
import { approvalResult } from "./nodes/logic";
import { personValue } from "./nodes/data";
import { requireWorkflow, draftOf, approvalIds } from "./store";
import { workflowLimits } from "@/modules/platform/limits";
import { wakeAfterCommit } from "./wake";
import { ensureHook, hookCommandSchema, hookViews } from "./hook-addresses";
import { RESERVED_HEADERS } from "./nodes/http";

const uuid = z.string().uuid();

/* ---------- Retry from the failed node (§8.6) ---------- */

// A new attempt for the failed step with the same input (the outputs before
// it stay), on the run's pinned version; the branches cancelled with the
// failure go on as they were. Only within the retention, for editors, and
// only while the workflow is active (or for a test run).
export async function retryRun(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = z.object({ runId: uuid, fromNode: z.string().max(40).optional() }).parse(raw);
  // raw: the whole run (SELECT *) is the RunRow of the engine.
  const r = await one<RunRow & { finished_at: number | null; failed_node_id: string | null }>("SELECT * FROM workflow_runs WHERE id=?", b.runId);
  if (!r) throw new HttpError(404, "Lauf nicht gefunden.");
  await requireWorkflow(user, r.page_id, true);
  if (r.status !== "failed") throw new HttpError(409, "Nur fehlgeschlagene Läufe lassen sich wiederholen.");
  const limits = await workflowLimits();
  if (r.finished_at && r.finished_at < Date.now() - limits.runDays * 86_400_000) throw new HttpError(409, "Dieser Lauf ist zu alt zum Wiederholen.");
  const [wf] = await orm.select({ status: workflowsTable.status, runner_id: workflowsTable.runner_id }).from(workflowsTable).where(eq(workflowsTable.page_id, r.page_id)).limit(1);
  if (r.mode === "live" && wf?.status !== "active") throw new HttpError(409, "Der Workflow ist nicht aktiv.");
  // A live run is bound to the person it ran as: once someone else runs the
  // workflow, it is started anew rather than retried in another name.
  if (r.mode === "live" && r.runner_id !== wf?.runner_id) throw new HttpError(409, "Dieser Lauf lief als eine andere Person. Bitte starte ihn neu.");
  const steps = workflowStepsTable;
  const [failed] = await orm
    .select({ id: steps.id, node_id: steps.node_id })
    .from(steps)
    .where(and(eq(steps.run_id, r.id), eq(steps.status, "failed")))
    .orderBy(desc(steps.finished_at), desc(steps.seq))
    .limit(1);
  if (!failed) throw new HttpError(409, "Kein fehlgeschlagener Schritt zum Wiederholen.");
  if (b.fromNode && b.fromNode !== failed.node_id) throw new HttpError(400, "Wiederholen geht nur ab dem fehlgeschlagenen Knoten.");
  const now = Date.now();
  await orm
    .update(steps)
    .set({ status: "queued", attempt: sql`${steps.attempt}+1`, due_at: now, error: null, error_kind: null, finished_at: null, lease_token: null, lease_until: 0, claimed_by: null })
    .where(eq(steps.id, failed.id));
  // The steps the failure cancelled: waits, approvals and loops wait again, the rest is queued.
  const since = (r.finished_at ?? now) - 5000;
  const cancelled = await orm
    .select({ id: steps.id, output: steps.output, due_at: steps.due_at })
    .from(steps)
    .where(and(eq(steps.run_id, r.id), eq(steps.status, "cancelled"), gte(steps.finished_at, since)));
  for (const s of cancelled) {
    let output: z.core.util.JSONType;
    try {
      output = s.output ? JSON.parse(s.output) : {};
    } catch {
      output = {};
    }
    if (output === null) throw new TypeError("Invalid cancelled step output");
    const state = z.util.isObject(output) ? output : {};
    const waits = !!state.$wait || Array.isArray(state.items);
    await orm
      .update(steps)
      .set({ status: waits ? "waiting" : "queued", finished_at: null, lease_token: null, lease_until: 0, claimed_by: null, due_at: waits ? s.due_at : now })
      .where(eq(steps.id, s.id));
    const approvals = workflowApprovalsTable;
    if (state.approvalId)
      await orm
        .update(approvals)
        .set({ decision: null, decided_at: null })
        .where(and(eq(approvals.id, String(state.approvalId)), eq(approvals.decision, "cancelled")));
  }
  await orm.update(workflowRunsTable).set({ status: "running", failed_node_id: null, error: null, error_kind: null, finished_at: null }).where(eq(workflowRunsTable.id, r.id));
  await audit(user.id, "workflow.run.retried", r.page_id, `${r.id} ${failed.node_id}`);
  wakeAfterCommit();
  return { ok: true, stepId: failed.id };
}

/* ---------- Approvals (§8.7) ---------- */

type ApprovalRow = { id: string; step_id: string; run_id: string; page_id: string; approvers: string; message: string; decision: string | null; decided_by: string | null; comment: string; expires_at: number | null; created_at: number; decided_at: number | null };
const approvalView = async (a: ApprovalRow, user: Identity, page: Page) => {
  const approvers = approvalIds(a.approvers);
  return {
    id: a.id,
    pageId: a.page_id,
    title: page.title,
    runId: a.run_id,
    message: a.message,
    decision: a.decision,
    decidedBy: await personValue(a.decided_by, page.workspace_id),
    comment: a.comment,
    approvers: (await Promise.all(approvers.map((uid) => personValue(uid, page.workspace_id)))).filter(Boolean),
    canDecide: !a.decision && approvers.includes(user.id) && !user.apiScope,
    expiresAt: a.expires_at,
    createdAt: a.created_at,
    decidedAt: a.decided_at,
  };
};
// Approvals of a workflow page (its "Approvals" tab) or the open ones of
// the person asking (mine).
export async function listApprovals(user: Identity, query: { pageId?: string; mine?: boolean; workspaceId?: string }) {
  if (query.pageId) {
    const page = await requireWorkflow(user, query.pageId);
    // raw: whole approvals (SELECT *) reach the API response through approvalView.
    const rows = await all<ApprovalRow>("SELECT * FROM workflow_approvals WHERE page_id=? ORDER BY created_at DESC LIMIT 100", page.id);
    return { approvals: await Promise.all(rows.map((a) => approvalView(a, user, page))) };
  }
  // raw: whole approvals (SELECT *) and pages reach the API response and requireWorkflow.
  const rows = await all<ApprovalRow>("SELECT * FROM workflow_approvals WHERE decision IS NULL AND approvers LIKE ? ORDER BY created_at DESC LIMIT 100", `%"${user.id}"%`);
  const out = [];
  for (const a of rows) {
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", a.page_id);
    if (!page || (query.workspaceId && page.workspace_id !== query.workspaceId)) continue;
    try {
      await requireWorkflow(user, page.id);
    } catch {
      continue;
    }
    out.push(await approvalView(a, user, page));
  }
  return { approvals: out };
}
export async function approvalDetail(user: Identity, approvalId: string) {
  // raw: the whole approval (SELECT *) reaches the API response.
  const a = await one<ApprovalRow>("SELECT * FROM workflow_approvals WHERE id=?", uuid.parse(approvalId));
  if (!a) throw new HttpError(404, "Freigabe nicht gefunden.");
  const page = await requireWorkflow(user, a.page_id);
  return await approvalView(a, user, page);
}

// workflow.approve: one approver decides – the first decision wins, only
// signed in (no API token, no MCP: a decision of a person, open question 6).
// The run goes on as the person it runs as, not as the approver.
export async function decideApproval(user: Identity, raw: Parameters<CommandRunner>[1]) {
  if (user.apiScope) throw new HttpError(403, "Freigaben werden nur angemeldet entschieden, nicht mit einem API-Token.");
  const b = z.object({ approvalId: uuid, decision: z.enum(["approved", "rejected"]), comment: z.string().trim().max(2000).default("") }).parse(raw);
  return await settleApproval(user, b.approvalId, b.decision, b.comment, "");
}

// The decision itself, for a person already identified as themselves (a
// signed-in session, or the app's device after its checks, §11.8): only
// an approver, only while open and within its deadline; the same decision
// by the same person again is answered as done (a retried button).
async function settleApproval(user: Identity, approvalId: string, decision: "approved" | "rejected", comment: string, via: string) {
  // raw: whole approvals and runs (SELECT *) go to approvalResult and the engine.
  const a = await one<ApprovalRow>("SELECT * FROM workflow_approvals WHERE id=?", approvalId);
  if (!a) throw new HttpError(404, "Freigabe nicht gefunden.");
  const page = await requireWorkflow(user, a.page_id);
  if (!approvalIds(a.approvers).includes(user.id)) throw new HttpError(403, "Du bist für diese Freigabe nicht eingetragen.");
  if (a.decision === decision && a.decided_by === user.id) return { ok: true, decision, already: true };
  const now = Date.now();
  if (!a.decision && a.expires_at && a.expires_at <= now) throw new HttpError(409, "Die Frist dieser Freigabe ist abgelaufen.");
  const ap = workflowApprovalsTable;
  const decided = await changes(
    orm
      .update(ap)
      .set({ decision, decided_by: user.id, comment, decided_at: now })
      .where(and(eq(ap.id, a.id), isNull(ap.decision), sql`(${ap.expires_at} is null or ${ap.expires_at} > ${now})`)),
  );
  if (!decided) throw new HttpError(409, "Diese Freigabe ist schon entschieden oder nicht mehr nötig.");
  const runRow = await one<RunRow>("SELECT * FROM workflow_runs WHERE id=?", a.run_id);
  const st = workflowStepsTable;
  const [step] = await orm.select({ id: st.id, node_id: st.node_id, iteration: st.iteration, via: st.via, status: st.status }).from(st).where(eq(st.id, a.step_id)).limit(1);
  // A step a worker holds right now (its deadline just passed) sees the decision itself.
  if (runRow && step?.status === "waiting") {
    const graph = await graphOf(runRow);
    const node = graph?.nodes.find((n) => n.id === step.node_id);
    if (graph && node) {
      const fresh = (await one<ApprovalRow>("SELECT * FROM workflow_approvals WHERE id=?", a.id))!;
      const result = await approvalResult(fresh, String(node.config.onTimeout || "timeout"), page.workspace_id);
      const done = await changes(
        orm
          .update(st)
          .set({ status: "succeeded", port: result.port, output: JSON.stringify(result.output), finished_at: now })
          .where(and(eq(st.id, step.id), eq(st.status, "waiting"))),
      );
      if (done) {
        await orm.update(workflowRunsTable).set({ steps: sql`${workflowRunsTable.steps}+1` }).where(eq(workflowRunsTable.id, runRow.id));
        await afterStep(step, runRow, graph, node, result, result.port);
      }
    }
  }
  await audit(user.id, decision === "approved" ? "workflow.approved" : "workflow.rejected", a.page_id, via ? `${a.id} ${via}` : a.id);
  wakeAfterCommit();
  return { ok: true, decision };
}

/* ---------- Approvals on the apps' push notifications (§11.8) ---------- */

// A device unused for longer than this decides nothing from a notification
// (the app opens the approval view instead and registers again).
export const DEVICE_APPROVAL_IDLE_MS = 14 * 86_400_000;
const digestKey = (secret: string) => createHash("sha256").update(secret).digest("base64url");
const refuse = (user: Identity, device: MobileDevice, reason: string, approvalId: string, status: number, message: string) => {
  securityEvent("workflow.approval.refused", { actorId: user.id, detail: `${reason} ${approvalId} device ${device.id}` });
  return new HttpError(status, message);
};

// "Approve" / "Reject" tapped on a push notification: the person behind the
// device token (modules/mobile/mobile-devices.ts deviceFromToken), on the approval the
// notification asks for. The device must be registered for a living
// session (the token lookup), seen within DEVICE_APPROVAL_IDLE_MS before
// this request, and – to approve – bring the secret of its confirmation
// key, which the phone opens only with Face ID / Touch ID / the fingerprint.
// Rejecting needs no confirmation: it is the safe direction (§11.8).
export async function decideApprovalOnDevice(
  user: Identity,
  device: MobileDevice,
  input: { approvalId: string; decision: "approved" | "rejected"; confirmation?: string },
  now = Date.now(),
) {
  if (now - device.lastSeenAt > DEVICE_APPROVAL_IDLE_MS)
    throw refuse(user, device, "idle", input.approvalId, 403, "Dieses Gerät war zu lange nicht aktiv. Bitte in Flowplan öffnen.");
  if (input.decision === "approved") {
    const given = input.confirmation ? Buffer.from(digestKey(input.confirmation)) : null;
    const stored = device.approvalKey ? Buffer.from(device.approvalKey) : null;
    if (!stored) throw refuse(user, device, "no-key", input.approvalId, 403, "Freigeben auf diesem Gerät ist nicht eingerichtet. Bitte in Flowplan öffnen.");
    // Ten approvals per device and ten minutes, confirmed or not.
    if (!allow(`device-approval:${device.id}`, 10, 600_000)) throw new HttpError(429, "Zu viele Versuche. Bitte später in Flowplan öffnen.");
    if (!given || given.length !== stored.length || !timingSafeEqual(given, stored))
      throw refuse(user, device, "confirmation", input.approvalId, 403, "Die Bestätigung auf dem Gerät fehlt. Bitte in Flowplan öffnen.");
  }
  // The person themselves, not the device token's reading rights: the
  // checks above stand in for the signed-in session.
  const person: Identity = { ...user, apiScope: undefined };
  return await settleApproval(person, input.approvalId, input.decision, "", `app:${device.id}`);
}

/* ---------- Credentials (§9.5) ---------- */

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/;
const credentialInput = z.object({
  pageId: uuid,
  id: uuid.optional(),
  name: z.string().trim().min(1).max(80),
  kind: z.enum(["bearer", "basic", "header", "query"]),
  host: z.string().trim().toLowerCase().max(260),
  // Left out when the stored value stays (same host); required for a new one or a new host.
  secret: z
    .object({ token: z.string().max(8000).optional(), username: z.string().max(500).optional(), password: z.string().max(2000).optional(), name: z.string().max(100).optional(), value: z.string().max(8000).optional() })
    .optional(),
});
function secretFor(kind: string, s: NonNullable<z.infer<typeof credentialInput>["secret"]>): { token: string } | { username: string; password: string } | { name: string; value: string } {
  if (kind === "bearer" && s.token) return { token: s.token };
  if (kind === "basic" && (s.username || s.password)) return { username: s.username || "", password: s.password || "" };
  if ((kind === "header" || kind === "query") && s.name && s.value && /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(s.name) && !(kind === "header" && RESERVED_HEADERS.has(s.name.toLowerCase()))) return { name: s.name, value: s.value };
  throw new HttpError(400, "Die Zugangsdaten sind unvollständig.");
}
export async function setCredential(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = credentialInput.parse(raw);
  const cr = workflowCredentialsTable;
  const page = await requireWorkflow(user, b.pageId, true);
  if (!HOST.test(b.host)) throw new HttpError(400, "Ungültiger Host.");
  const now = Date.now();
  if (b.id) {
    const [existing] = await orm.select({ id: cr.id, host: cr.host, kind: cr.kind }).from(cr).where(and(eq(cr.id, b.id), eq(cr.page_id, page.id))).limit(1);
    if (!existing) throw new HttpError(404, "Zugangsdaten nicht gefunden.");
    // A new host (or kind) never takes the old secret along.
    if ((existing.host !== b.host || existing.kind !== b.kind) && !b.secret) throw new HttpError(400, "Für einen neuen Host braucht es das Geheimnis neu.");
    const sealed = b.secret ? sealWorkflowCredential(existing.id, secretFor(b.kind, b.secret)) : null;
    await orm
      .update(cr)
      .set({ name: b.name, kind: b.kind, host: b.host, ...(!!sealed && { sealed }), updated_at: now })
      .where(eq(cr.id, existing.id));
    await audit(user.id, "workflow.credential.set", page.id, `${existing.id} ${b.host}`);
    return { id: existing.id };
  }
  if (!b.secret) throw new HttpError(400, "Die Zugangsdaten sind unvollständig.");
  if (Number((await orm.select({ n: count() }).from(cr).where(eq(cr.page_id, page.id)))[0]?.n || 0) >= 50) throw new HttpError(409, "Höchstens 50 Zugangsdaten je Workflow.");
  const credentialId = id();
  await orm.insert(cr).values({
    id: credentialId,
    page_id: page.id,
    name: b.name,
    kind: b.kind,
    host: b.host,
    sealed: sealWorkflowCredential(credentialId, secretFor(b.kind, b.secret)),
    created_by: user.id,
    created_at: now,
    updated_at: now,
  });
  await audit(user.id, "workflow.credential.set", page.id, `${credentialId} ${b.host}`);
  return { id: credentialId };
}
export async function removeCredential(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = z.object({ pageId: uuid, id: uuid }).parse(raw);
  const page = await requireWorkflow(user, b.pageId, true);
  const cr = workflowCredentialsTable;
  const gone = await changes(orm.delete(cr).where(and(eq(cr.id, b.id), eq(cr.page_id, page.id))));
  if (!gone) throw new HttpError(404, "Zugangsdaten nicht gefunden.");
  await audit(user.id, "workflow.credential.removed", page.id, b.id);
  return { ok: true };
}
// Name, kind and host – never the secret (§9.5).
export async function listCredentials(user: Identity, pageId: string) {
  const page = await requireWorkflow(user, pageId, true);
  const cr = workflowCredentialsTable;
  const rows = await orm
    .select({ id: cr.id, name: cr.name, kind: cr.kind, host: cr.host, created_by: cr.created_by, updated_at: cr.updated_at })
    .from(cr)
    .where(eq(cr.page_id, page.id))
    .orderBy(asc(cr.name));
  return { credentials: await Promise.all(rows.map(async (c) => ({ id: c.id, name: c.name, kind: c.kind, host: c.host, updatedAt: c.updated_at, createdBy: await personValue(c.created_by, page.workspace_id) }))) };
}

/* ---------- Webhook addresses (§9.6) ---------- */

export async function hookCommand(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = hookCommandSchema.parse(raw);
  const page = await requireWorkflow(user, b.pageId, true);
  const draft = await draftOf(page);
  const [active] = await orm
    .select({ graph: workflowVersionsTable.graph })
    .from(workflowsTable)
    .innerJoin(workflowVersionsTable, eq(workflowVersionsTable.id, workflowsTable.active_version_id))
    .where(eq(workflowsTable.page_id, page.id))
    .limit(1);
  const known = draft.nodes.some((n) => n.id === b.nodeId && n.type === "trigger.webhook") || (active && JSON.parse(active.graph).nodes?.some((n: { id: string; type: string }) => n.id === b.nodeId && n.type === "trigger.webhook"));
  if (!known) throw new HttpError(400, "Kein Webhook-Auslöser.");
  await ensureHook(user, page, b.nodeId, b.rotate);
  return { hook: (await hookViews(page.id)).find((h) => h.nodeId === b.nodeId) ?? null };
}
export async function listHooks(user: Identity, pageId: string) {
  const page = await requireWorkflow(user, pageId, true);
  return { hooks: await hookViews(page.id) };
}

/* ---------- What the editor may pick ---------- */

// Whether a journal is behind a PIN.
async function journalLocked(pageId: string) {
  const js = journalSettingsTable;
  return (await orm.select({ page_id: js.page_id }).from(js).where(and(eq(js.page_id, pageId), isNotNull(js.lock_hash))).limit(1)).length > 0;
}

function storedSenders(raw: string) {
  const senders = z.array(z.string()).safeParse(JSON.parse(raw));
  if (!senders.success) throw new TypeError("Invalid stored senders");
  return senders.data;
}

// Released chat webhooks, inbound addresses that go to this workflow, the
// journals the person sees; for "PDF erzeugen" (#1207) the PDF templates
// of the workspace and of the databases the person reads, and the
// workspace's print presets.
export async function workflowResources(user: Identity, pageId: string) {
  const page = await requireWorkflow(user, pageId, true);
  const ia = inboundAddressesTable;
  const addresses = await orm.select({ id: ia.id, label: ia.label, token: ia.token, senders: ia.senders, secret: ia.secret }).from(ia).where(eq(ia.page_id, page.id)).orderBy(asc(ia.created_at));
  const journals = [];
  // raw: whole pages (SELECT *) go to pageRole.
  for (const j of await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND kind='journal' AND deleted_at IS NULL ORDER BY title", page.workspace_id))
    if (await pageRole(user, j)) journals.push({ id: j.id, title: j.title, locked: (await journalLocked(j.id)) });
  const pdfTemplates = [];
  for (const t of await all<{ id: string; name: string; database_id: string | null; is_default: number }>("SELECT id,name,database_id,is_default FROM pdf_templates WHERE workspace_id=? ORDER BY database_id IS NULL DESC, name", page.workspace_id)) {
    const db = t.database_id ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", t.database_id) : null;
    if (t.database_id && !(db && (await pageRole(user, db)))) continue;
    pdfTemplates.push({ id: t.id, name: t.name, databaseId: t.database_id, isDefault: !!t.is_default });
  }
  const print = await workspacePrintPresets(page.workspace_id);
  return {
    chatHooks: await workflowChatHooks(page.workspace_id),
    addresses: addresses.map((a) => ({ id: a.id, label: a.label, signed: !!a.secret, senders: storedSenders(a.senders) })),
    journals,
    pdfTemplates,
    printPresets: print.presets.map((p) => ({ id: p.id, name: p.name, isDefault: p.id === print.defaultId })),
  };
}
