// Inbound workflow webhooks (docs/specs/workflows.md §9.6): one address per
// webhook trigger, POST /api/workflow-hooks/<token>. The token (32 bytes,
// base64url) is found by its hash and kept sealed with the signing secret.
// Signed (the default): X-Flowplan-Timestamp and X-Flowplan-Signature =
// sha256=HMAC(secret, timestamp + "." + body), at most 5 minutes off, each
// signature once (modules/platform/replay-guard.ts: the sender's own retry gets the
// first run's id, another body 409). "Token only" is a deliberate choice
// for senders that cannot sign, with a stricter limit (10/min). The run
// starts right away (202 with its id); a sender's Idempotency-Key or
// X-Delivery-Id makes a delivery count once.
import { z } from "zod";
import { requireModule } from "@/modules/feature-modules/instance-modules";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { id, one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { workflowRunsTable } from "@/modules/platform/db-schema/workflow-runs";
import { workflowTriggersTable } from "@/modules/platform/db-schema/workflow-triggers";
import { workflowsTable } from "@/modules/platform/db-schema/workflows";
import { workflowEventsTable } from "./db-schema/workflow-events";
import { workflowHooksTable } from "./db-schema/workflow-hooks";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { claimOnce } from "@/modules/platform/replay-guard";
import { securityEvent } from "@/modules/auth/security-events";
import { openWorkflowHook, workflowHookTokenHash } from "@/modules/platform/sealed-values";
import type { HookRow } from "./hook-addresses";

export { ensureHook, hookCommandSchema, hookUrl, hookViews } from "./hook-addresses";
import type { Page } from "@/modules/shared/types";
import { startLiveRun, type WorkflowRow } from "./engine";
import { graphOf } from "./graph-store";
import type { WorkflowEvent } from "./nodes/triggers";

export const HOOK_BODY_BYTES = 256 * 1024;
const SKEW_S = 300;
const REPLAY_MS = 10 * 60_000;
// Request headers a run may see (no credentials, no cookies, no signature).
const KEPT_HEADERS = ["content-type", "user-agent", "x-request-id", "x-delivery-id", "x-github-event", "x-gitlab-event", "x-event-type", "x-event-key"];

/* ---------- Receiving ---------- */

const sameHex = (expected: string, actual: string) => {
  const a = Buffer.from(expected, "utf8"),
    b = Buffer.from(actual.trim().toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
};
export const hookSignature = (secret: string, timestamp: string, body: Buffer | string) => createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");

function refuse(hook: HookRow | undefined, reason: string, status = 401): never {
  securityEvent("workflow.hook.refused", { detail: `${hook ? hook.page_id : "?"}: ${reason}`.slice(0, 300) });
  if (hook)
    orm
      .update(workflowHooksTable)
      .set({ last_error: reason.slice(0, 300) })
      .where(eq(workflowHooksTable.id, hook.id))
      .catch(() => console.warn("Could not save the workflow hook refusal."));
  throw new HttpError(status, status === 401 ? "Signatur ungültig." : status === 404 ? "Webhook nicht gefunden." : status === 409 ? "Diese Signatur wurde schon verwendet." : reason);
}

// The body as data: JSON, a form, or text.
export function parseHookBody(contentType: string, body: Buffer): z.core.util.JSONType {
  const type = contentType.split(";")[0].trim().toLowerCase();
  const text = body.toString("utf8");
  if (!text.trim()) return null;
  if (type === "application/json" || type.endsWith("+json")) {
    try {
      return JSON.parse(text);
    } catch {
      throw new HttpError(400, "Ungültiges JSON.");
    }
  }
  if (type === "application/x-www-form-urlencoded") return Object.fromEntries(new URLSearchParams(text));
  return text.slice(0, HOOK_BODY_BYTES);
}

export type HookRequest = { token: string; headers: Headers; body: Buffer; query: URLSearchParams; now?: number };
export async function receiveWorkflowHook(req: HookRequest): Promise<{ status: number; runId: string | null; duplicate?: boolean }> {
  const now = req.now ?? Date.now();
  // Workflows switched off for the instance (#386): not available.
  await requireModule("workflows");
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(req.token)) refuse(undefined, "unknown token", 404);
  // raw: whole rows (SELECT *) for openWorkflowHook, the engine (WorkflowRow) and pages.
  const hook = await one<HookRow>("SELECT * FROM workflow_hooks WHERE token_hash=?", workflowHookTokenHash(req.token));
  if (!hook) refuse(undefined, "unknown token", 404);
  const workflow = await one<WorkflowRow>("SELECT * FROM workflows WHERE page_id=?", hook.page_id);
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", hook.page_id);
  if (!workflow || !page || page.deleted_at) throw new HttpError(404, "Webhook nicht gefunden.");
  if (workflow.status !== "active") throw new HttpError(409, "Der Workflow ist pausiert.");
  const tr = workflowTriggersTable;
  const [trigger] = await orm
    .select({ version_id: tr.version_id, config: tr.config })
    .from(tr)
    .where(and(eq(tr.page_id, hook.page_id), eq(tr.node_id, hook.node_id), eq(tr.kind, "webhook")))
    .limit(1);
  if (!trigger) throw new HttpError(409, "Dieser Auslöser ist in der aktiven Version nicht (mehr) da.");
  const config: unknown = JSON.parse(trigger.config || "{}");
  if (config === null) throw new TypeError("Invalid webhook configuration");
  const signed = !z.util.isObject(config) || config.mode !== "token";
  if (!allow(`wf-hook:${hook.id}`, signed ? 60 : 10, 60_000)) throw new HttpError(429, "Zu viele Aufrufe. Bitte später erneut versuchen.");
  if (req.body.length > HOOK_BODY_BYTES) throw new HttpError(413, "Der Inhalt ist größer als 256 KB.");
  const open = openWorkflowHook(hook);
  if (!open) refuse(hook, "sealed value does not open");
  const digest = createHash("sha256").update(req.body).digest("hex");
  let signature = "";
  if (signed) {
    const timestamp = (req.headers.get("x-flowplan-timestamp") || "").trim();
    signature = (req.headers.get("x-flowplan-signature") || "").trim().replace(/^sha256=/i, "").toLowerCase();
    if (!/^\d{1,12}$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) refuse(hook, "signature missing");
    if (Math.abs(now / 1000 - Number(timestamp)) > SKEW_S) refuse(hook, "timestamp out of range");
    if (!sameHex(hookSignature(open.secret, timestamp, req.body), signature)) refuse(hook, "signature mismatch");
    // Each signature once: the sender's retry (same body) gets the first run.
    let seen: "new" | "same" | "other";
    try {
      seen = await claimOnce(`wf-hook:${hook.id}:${signature}`, digest, REPLAY_MS, now);
    } catch {
      seen = await claimOnce(`wf-hook:${hook.id}:${signature}`, digest, REPLAY_MS, now);
    }
    if (seen === "other") refuse(hook, "replayed signature", 409);
  }
  const delivery = (req.headers.get("idempotency-key") || req.headers.get("x-delivery-id") || "").trim().slice(0, 200);
  const dedupe = delivery ? `wf-hook:${hook.id}:key:${delivery}` : signed ? `wf-hook:${hook.id}:sig:${signature}` : null;
  const headers: Record<string, string> = {};
  for (const name of KEPT_HEADERS) {
    const v = req.headers.get(name);
    if (v) headers[name] = v.slice(0, 500);
  }
  const query: Record<string, string> = {};
  for (const [k, v] of req.query) if (Object.keys(query).length < 50) query[k.slice(0, 100)] = v.slice(0, 2000);
  const body = parseHookBody(req.headers.get("content-type") || "", req.body);
  const payload = { workflow: page.id, node: hook.node_id, body, query, headers, receivedAt: new Date(now).toISOString() };
  // A workflow of this instance calling the hook (nodes/http.ts) says how deep its cascade is.
  const depthHeader = Number(req.headers.get("x-flowplan-depth") || 0);
  const depth = Number.isInteger(depthHeader) && depthHeader > 0 ? Math.min(depthHeader, 100) : 0;
  return await transaction(async () => {
    if (dedupe) {
      const [earlier] = await orm.select({ id: workflowEventsTable.id }).from(workflowEventsTable).where(eq(workflowEventsTable.dedupe_key, dedupe)).limit(1);
      if (earlier) {
        const [r] = await orm.select({ id: workflowRunsTable.id }).from(workflowRunsTable).where(eq(workflowRunsTable.event_id, earlier.id)).limit(1);
        return { status: 200, runId: r?.id ?? null, duplicate: true };
      }
    }
    // The event, dispatched at once (the run is answered with its id).
    const eventId = id();
    await orm.insert(workflowEventsTable).values({
      id: eventId,
      workspace_id: page.workspace_id,
      kind: "webhook",
      scope_id: page.id,
      page_id: null,
      row_id: null,
      payload: JSON.stringify(payload).slice(0, 500_000),
      actor_id: null,
      origin_run_id: null,
      depth,
      dedupe_key: dedupe,
      due_at: now,
      dispatched_at: now,
      created_at: now,
    });
    const graph = await graphOf({ id: "", version_id: trigger.version_id });
    const node = graph?.nodes.find((n) => n.id === hook.node_id);
    if (!graph || !node) throw new HttpError(409, "Dieser Auslöser ist in der aktiven Version nicht (mehr) da.");
    const event: Pick<WorkflowEvent, "id" | "workspace_id" | "page_id" | "row_id" | "actor_id" | "depth" | "origin_run_id"> = { id: eventId, workspace_id: page.workspace_id, page_id: null, row_id: null, actor_id: null, depth, origin_run_id: null };
    const runId = await startLiveRun({ workflow, page, graph, node, event, payload, skipObserve: true });
    await orm.update(workflowHooksTable).set({ last_used_at: now, last_error: null }).where(eq(workflowHooksTable.id, hook.id));
    if (!runId) {
      // No run (paused just now, or too many runs): the delivery may come again.
      await orm.delete(workflowEventsTable).where(eq(workflowEventsTable.id, eventId));
      const [state] = await orm.select({ status: workflowsTable.status }).from(workflowsTable).where(eq(workflowsTable.page_id, page.id)).limit(1);
      return { status: state?.status !== "active" ? 409 : 429, runId: null };
    }
    return { status: 202, runId };
  });
}
