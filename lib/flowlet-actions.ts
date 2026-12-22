// What a Flowlet does outside its frame (#1318, docs/specs/flowlets.md
// "Actions, events, CLI"):
//
// - Actions: data in the manifest (`actions`), run by Flowplan itself as a
//   person – the workflow step "Flowlet action" as the workflow's runner
//   (lib/workflows/nodes/flowlet.ts), the MCP tool run_flowlet_action as the
//   token's person (lib/mcp-flowlets.ts). One function for both,
//   runFlowletAction: the values are built from the action and go the way of
//   a frame's own request (flowletRecords in lib/flowlets.ts) – the approved
//   grant of the active version, the bound database of the same workspace,
//   the mapped properties, the person's rights, no delete.
// - Events: a frame's `event.emit` (POST /api/flowlets/events), checked
//   against the manifest and limited here again, starts the workflows with
//   the trigger "Flowlet event". Its values are written by the Flowlet's
//   code: workflows treat them as data from outside (lib/workflows/provenance.ts).
import { z } from "zod";
import { all, audit, one, transaction } from "./db";
import { HttpError } from "./auth";
import { allow } from "./action-limits";
import { isGuest, requireMember } from "./permissions";
import { requireModuleIn } from "./workspace-modules";
import { requireUnlocked } from "./journal-extras";
import { requirePlaintext } from "./e2ee-server";
import { personIds } from "./person-values";
import { activeFlowlet, flowletRecords, flowletsOn, hostSchema, requireHost, type RecordsOptions } from "./flowlets";
import { COMPATIBLE_FIELDS, bindingSchema, recordValuesSchema, type FlowletAction, type FlowletManifest } from "./flowlet-manifest";
import { actionValues, noValue, own, valuesProblem, type ValueSpec } from "./flowlet-values";
import type { Field, Identity } from "./types";

const uuid = z.uuid();
const name = z.string().max(40);
type Spec = ValueSpec;

// The values of an action's inputs or an event, checked against the manifest.
function declaredValues(specs: Record<string, Spec>, given: Record<string, unknown>) {
  const values = recordValuesSchema.parse(given);
  const problem = valuesProblem(specs, values);
  if (problem) throw new HttpError(400, problem);
  return values;
}

// ---- Actions ----

const actionInput = z.object({
  workspaceId: uuid,
  flowletId: uuid,
  action: name,
  binding: bindingSchema,
  recordId: uuid.optional(),
  inputs: z.record(name, z.unknown()).default({}),
});
export type ActionInput = z.input<typeof actionInput>;
// Runs one declared action as `user`: creates or updates one record.
// `options`: the workflow step's way to run commands in its transaction,
// and its dry run (every check, nothing written).
export async function runFlowletAction(user: Identity, input: ActionInput, options: RecordsOptions = {}) {
  const b = actionInput.parse(input);
  await requireModuleIn("marketplace", b.workspaceId);
  await requireMember(user, b.workspaceId);
  if (await isGuest(user, b.workspaceId)) throw new HttpError(403, "Gäste haben nur Zugriff auf die für sie freigegebenen Seiten.");
  if (user.apiScope && user.apiScope !== "write") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  const { row, version, manifest } = await activeFlowlet(b.flowletId);
  if (row.workspace_id !== b.workspaceId) throw new HttpError(404, "Flowlet nicht gefunden.");
  const action = own(manifest.actions, b.action);
  if (!action) throw new HttpError(404, "Diese Aktion gibt es in der aktiven Version des Flowlets nicht.");
  if (action.op === "update" && !b.recordId) throw new HttpError(400, "Datensatz fehlt.");
  const values = actionValues(action, declaredValues(action.inputs, b.inputs));
  const result = (await flowletRecords(
    user,
    { pluginId: row.id, workspaceId: b.workspaceId, source: action.source, binding: b.binding, op: action.op, ...(action.op === "update" ? { recordId: b.recordId } : {}), values },
    // The version the action was read from: activated anew in between, nothing happens.
    { ...options, hash: version.hash },
  )) as { record: { id: string; values: Record<string, unknown> } | null; recordId: string | null; cells: Record<string, unknown> };
  if (!options.dry) await audit(user.id, "flowlet.action", row.id, `${b.action} ${b.binding.database} ${result.recordId}`);
  return result;
}

export type FlowletPowers = {
  id: string;
  name: string;
  version: string;
  // The active version's approved grants (null: waits for its approval).
  approved: string[] | null;
  actions: { key: string; name: string; description: string; op: "create" | "update"; source: string; inputs: Record<string, Spec>; properties: Record<string, Spec>; uses: string[] }[];
  events: { key: string; name: string; description: string; values: Record<string, Spec> }[];
};
const powersOf = (id: string, manifest: FlowletManifest, approved: string[] | null): FlowletPowers => ({
  id,
  name: manifest.name,
  version: manifest.version,
  approved,
  actions: Object.entries(manifest.actions).map(([key, a]) => ({
    key,
    name: a.name,
    description: a.description || "",
    op: a.op,
    source: manifest.dataSources[a.source].name,
    inputs: a.inputs,
    // The data source's properties, and those the action writes.
    properties: manifest.dataSources[a.source].properties,
    uses: Object.keys(a.values),
  })),
  events: Object.entries(manifest.events).map(([key, e]) => ({ key, name: e.name, description: e.description || "", values: e.values })),
});
// The enabled Flowlets of a workspace that declare actions or events, for
// the workflow editor and MCP. Members only, as the start page's list.
export async function flowletPowers(user: Identity, workspaceId: string): Promise<FlowletPowers[]> {
  await requireMember(user, workspaceId);
  if (await isGuest(user, workspaceId)) throw new HttpError(403, "Gäste haben nur Zugriff auf die für sie freigegebenen Seiten.");
  if (!(await flowletsOn())) return [];
  const out: FlowletPowers[] = [];
  for (const { id } of await all<{ id: string }>("SELECT id FROM plugins WHERE workspace_id=? AND kind='bundle' AND enabled=1 AND blocked=0 ORDER BY created_at,id", workspaceId)) {
    const found = await activeFlowlet(id).catch(() => null);
    if (found && (Object.keys(found.manifest.actions).length || Object.keys(found.manifest.events).length)) out.push(powersOf(id, found.manifest, found.consent.approved));
  }
  return out;
}

// ---- Events ----

// Per person, Flowlet and page (or start page): 10 a minute, as in the
// frame (components/flowlet-block.ts), counted here for every client.
export const EVENTS_PER_MINUTE = 10;
export const EVENT_BYTES = 10 * 1024;
export async function emitFlowletEvent(user: Identity, input: unknown) {
  const b = z.object({ pluginId: uuid, version: z.string().max(64).optional(), event: name, values: z.record(name, z.unknown()).default({}) }).and(hostSchema).parse(input);
  const { row, manifest, consent } = await activeFlowlet(b.pluginId, b.version);
  await requireModuleIn("marketplace", row.workspace_id);
  // As for its state: only where the person may edit (never viewers, read
  // tokens, the demo). Starting workflows is for members, not guests.
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  const page = await requireHost(user, b, row.workspace_id, true);
  if (await isGuest(user, row.workspace_id)) throw new HttpError(403, "Gäste können keine Workflows starten.");
  if (page) {
    await requireUnlocked(user, page);
    // Nothing of an encrypted space reaches a workflow.
    await requirePlaintext(page);
  }
  if (!consent.approved) throw new HttpError(403, "Dieses Flowlet wartet auf die Freigabe seiner Berechtigungen.");
  if (!consent.approved.includes("workflow.trigger")) throw new HttpError(403, "Dieses Flowlet hat die Berechtigung workflow.trigger nicht.");
  const event = own(manifest.events, b.event);
  if (!event) throw new HttpError(400, "Dieses Ereignis steht nicht im Manifest des Flowlets.");
  if (Buffer.byteLength(JSON.stringify(b.values)) > EVENT_BYTES) throw new HttpError(413, "Die Werte des Ereignisses sind zu groß.");
  const values: Record<string, unknown> = declaredValues(event.values, b.values);
  // People: members of the workspace only.
  for (const [key, spec] of Object.entries(event.values))
    if (spec.type === "person" && !noValue(values[key])) {
      const ids = personIds(values[key]);
      for (const person of ids)
        if (!(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", row.workspace_id, person))) throw new HttpError(400, `${spec.name}: Diese Person ist kein Mitglied.`);
      values[key] = ids;
    }
  if (!allow(`flowlet-event:${user.id}:${row.id}:${page?.id ?? "home"}`, EVENTS_PER_MINUTE, 60_000)) throw new HttpError(429, "Zu viele Ereignisse in kurzer Zeit. Bitte kurz warten.");
  const { emitWorkflowEvent } = await import("./workflows/events");
  await transaction(async () => {
    const id = await emitWorkflowEvent("flowlet.event", {
      workspaceId: row.workspace_id,
      scopeId: row.id,
      pageId: page?.id ?? null,
      actorId: user.id,
      payload: { event: b.event, values, flowlet: manifest.name },
    });
    if (id) await audit(user.id, "flowlet.event", row.id, b.event);
  }, user);
  // Never whether a workflow listens: the Flowlet learns nothing about them.
  return { ok: true };
}

// ---- The workflow editor's check (lib/workflows/validate.ts) ----

export type FlowletIssue = { level: "error" | "warning"; code: string; params?: Record<string, string> };
export async function flowletActionIssues(workspaceId: string, config: Record<string, unknown>, fields: Field[] | null): Promise<{ issues: FlowletIssue[]; op?: FlowletAction["op"] }> {
  const { found, issues } = await nodeFlowlet(workspaceId, config.flowlet);
  if (!found) return { issues };
  const action = own(found.manifest.actions, String(config.action || ""));
  if (!action) return { issues: [...issues, { level: "error", code: "unknown_flowlet_action" }] };
  if (found.consent.approved && !found.consent.approved.includes(`records.${action.op}`)) issues.push({ level: "error", code: "flowlet_not_approved" });
  const inputs = (config.inputs || {}) as Record<string, unknown>;
  for (const [key, spec] of Object.entries(action.inputs)) if (spec.required && !String(own(inputs, key) ?? "").trim()) issues.push({ level: "error", code: "flowlet_input", params: { field: spec.name } });
  const mapping = (config.properties || {}) as Record<string, string>;
  const properties = found.manifest.dataSources[action.source].properties;
  for (const key of Object.keys(action.values)) {
    const field = fields?.find((f) => f.id === own(mapping, key));
    if (fields && (!field || !COMPATIBLE_FIELDS[properties[key].type].includes(field.type))) issues.push({ level: "error", code: "flowlet_mapping", params: { field: properties[key].name } });
  }
  return { issues, op: action.op };
}
export async function flowletEventIssues(workspaceId: string, config: Record<string, unknown>): Promise<FlowletIssue[]> {
  const { found, issues } = await nodeFlowlet(workspaceId, config.flowlet);
  if (!found) return issues;
  if (!own(found.manifest.events, String(config.event || ""))) issues.push({ level: "error", code: "unknown_flowlet_event" });
  return issues;
}
async function nodeFlowlet(workspaceId: string, flowlet: unknown) {
  const found = uuid.safeParse(flowlet).success ? await activeFlowlet(String(flowlet)).catch(() => null) : null;
  if (!found || found.row.workspace_id !== workspaceId) return { found: null, issues: [{ level: "error", code: "unknown_flowlet" }] as FlowletIssue[] };
  return { found, issues: (found.consent.approved ? [] : [{ level: "error", code: "flowlet_not_approved" }]) as FlowletIssue[] };
}
