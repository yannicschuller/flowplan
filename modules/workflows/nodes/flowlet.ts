// "Flowlet-Aktion" (#1318, docs/specs/flowlets.md "Actions, events, CLI"):
// runs an action a Flowlet's manifest declares – one record created or
// changed – as the person the run runs as. The action is data; what may
// happen is decided by modules/flowlets/flowlet-actions.ts, the same function the MCP
// tool uses: the approved grant of the active version, the database chosen
// in the step, the mapped properties, the runner's rights. Its writes go
// through asCommand in the step's transaction, so the changes name this run
// (modules/workflows/context.ts) and the loop protection counts them.
import { z } from "zod";
import { errorText } from "@/modules/platform/error-message";
import { activeFlowlet } from "@/modules/flowlets/flowlets";
import { runFlowletAction } from "@/modules/flowlets/flowlet-actions";
import { personIds } from "@/modules/database-model/person-values";
import type { PropertyType } from "@/modules/shared/flowlet-manifest";
import type { Field } from "@/modules/shared/types";
import { isConfigText } from "../node-schema";
import { hasPlaceholders, isEmpty, renderValue } from "../placeholders";
import { coerceToField, toNumber } from "../values";
import { databaseFields, recordValue, refId } from "./data";
import { asCommand, databasePage, requireRecordWrite, targetRecord } from "./records";
import { dryRun, StepError, type NodeImpl, type NodeRun } from "./types";

// What modules/workflows/catalog.ts checked when the workflow was saved.
const actionConfig = z.object({
  flowlet: z.string().default(""),
  action: z.string().default(""),
  record: z.string().optional(),
  database: z.string().optional(),
  properties: z.record(z.string(), z.string()).optional(),
  inputs: z.record(z.string(), z.unknown()).optional(),
});

// A configured input as the declared type: placeholders keep theirs.
type InputValue = NodeRun["config"][string];
const asField = (type: "checkbox" | "date" | "text" | "url" | "select"): Field["type"] => (type === "checkbox" || type === "date" ? type : "text");
function inputValue(raw: InputValue, type: PropertyType, name: string, ctx: NodeRun): InputValue {
  const value = isConfigText(raw) && hasPlaceholders(raw) ? renderValue(raw, ctx.scope) : raw;
  const none: InputValue = null;
  if (isEmpty(value)) return none;
  const bad = () => new StepError(`${name}: Wert passt nicht zum Typ ${type}.`, "validation");
  const list = Array.isArray(value) ? value : isConfigText(value) ? value.split(",").map((s) => s.trim()).filter(Boolean) : [value];
  if (type === "person") {
    const ids = list.map(refId);
    if (ids.some((v) => !v)) throw bad();
    return personIds(ids);
  }
  if (type === "multiSelect") return list.map(String);
  if (type === "number") {
    const n = toNumber(value);
    if (n === null) throw bad();
    return n;
  }
  try {
    return coerceToField(value, { id: name, name, type: asField(type) }, ctx.scope.locale, ctx.scope.timeZone);
  } catch (cause) {
    throw new StepError(errorText(cause), "validation");
  }
}

const failure = z.object({ status: z.number().optional(), name: z.string().optional() });
export const flowletAction: NodeImpl = async (ctx) => {
  const c = actionConfig.parse(ctx.config);
  if (!ctx.runner) throw new StepError("Keine ausführende Person.", "permission");
  const refused = (cause: unknown): never => {
    if (cause instanceof StepError) throw cause;
    const { status, name } = failure.catch({}).parse(cause);
    if (status === 403 || status === 423) throw new StepError(errorText(cause), "permission");
    if (name === "ZodError") throw new StepError("Die Angaben der Flowlet-Aktion sind ungültig.", "validation");
    if (status && status < 500) throw new StepError(errorText(cause), "validation");
    throw cause;
  };
  // This workspace's open databases only: never an encrypted space or a
  // journal behind a PIN, whatever the runner has open (§9.1).
  const page = await databasePage(ctx, String(c.database || ""), true);
  const { manifest } = await activeFlowlet(String(c.flowlet || "")).catch(refused);
  const action = Object.hasOwn(manifest.actions, c.action) ? manifest.actions[c.action] : undefined;
  if (!action) throw new StepError("Diese Aktion gibt es in der aktiven Version des Flowlets nicht.", "validation");
  const row = action.op === "update" ? await targetRecord(ctx, c.record) : null;
  if (row && row.page_id !== page.id) throw new StepError("Der Eintrag gehört nicht zur gewählten Datenbank.", "validation");
  const inputs: NodeRun["config"] = {};
  for (const [key, raw] of Object.entries(c.inputs || {})) {
    const spec = Object.hasOwn(action.inputs, key) ? action.inputs[key] : undefined;
    if (!spec) {
      ctx.warn(`Die Eingabe ${key} gibt es in der Aktion nicht mehr.`);
      continue;
    }
    // Left empty in the step: left out, its property stays as it is.
    if (raw === "" || raw === undefined || raw === null) continue;
    inputs[key] = inputValue(raw, spec.type, spec.name, ctx);
  }
  const result = await runFlowletAction(
    ctx.runner,
    {
      workspaceId: ctx.run.workspaceId,
      flowletId: c.flowlet,
      action: c.action,
      binding: { database: page.id, properties: Object.fromEntries(Object.entries(c.properties || {}).filter(([, v]) => v)) },
      ...(!!row && { recordId: row.id }),
      inputs,
    },
    { dry: dryRun(ctx), command: async (body) => await asCommand(ctx, body) },
  ).catch(refused);
  if (dryRun(ctx)) {
    if (!row) return { port: "out", output: { wouldCreate: { database: page.id, cells: result.cells } } };
    await requireRecordWrite(ctx, page, row.id, await databaseFields(page.id), Object.keys(result.cells));
    return { port: "out", output: { wouldUpdate: { record: row.id, cells: result.cells }, record: await recordValue(ctx.runner, row.id, result.cells) } };
  }
  return { port: "out", output: { record: await recordValue(ctx.runner, result.recordId!) } };
};
