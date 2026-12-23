// "Flowlet-Aktion" (#1318, docs/specs/flowlets.md "Actions, events, CLI"):
// runs an action a Flowlet's manifest declares – one record created or
// changed – as the person the run runs as. The action is data; what may
// happen is decided by modules/flowlets/flowlet-actions.ts, the same function the MCP
// tool uses: the approved grant of the active version, the database chosen
// in the step, the mapped properties, the runner's rights. Its writes go
// through asCommand in the step's transaction, so the changes name this run
// (modules/workflows/context.ts) and the loop protection counts them.
import { activeFlowlet } from "@/modules/flowlets/flowlets";
import { runFlowletAction } from "@/modules/flowlets/flowlet-actions";
import { personIds } from "@/modules/database-model/person-values";
import type { PropertyType } from "@/modules/shared/flowlet-manifest";
import type { Field } from "@/modules/shared/types";
import { hasPlaceholders, isEmpty, renderValue } from "../placeholders";
import { coerceToField, toNumber } from "../values";
import { databaseFields, recordValue, refId } from "./data";
import { asCommand, databasePage, requireRecordWrite, targetRecord } from "./records";
import { dryRun, StepError, type NodeImpl, type NodeRun } from "./types";

// A configured input as the declared type: placeholders keep theirs.
const AS_FIELD: Partial<Record<PropertyType, Field["type"]>> = { checkbox: "checkbox", date: "date", text: "text", url: "text", select: "text" };
function inputValue(raw: unknown, type: PropertyType, name: string, ctx: NodeRun): unknown {
  const value = typeof raw === "string" && hasPlaceholders(raw) ? renderValue(raw, ctx.scope) : raw;
  if (isEmpty(value)) return null;
  const bad = () => new StepError(`${name}: Wert passt nicht zum Typ ${type}.`, "validation");
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",").map((s) => s.trim()).filter(Boolean) : [value];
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
    return coerceToField(value, { id: name, name, type: AS_FIELD[type]! } as Field, ctx.scope.locale, ctx.scope.timeZone);
  } catch (e) {
    throw new StepError((e as Error).message, "validation");
  }
}

export const flowletAction: NodeImpl = async (ctx) => {
  const c = ctx.config as { flowlet: string; action: string; record?: string; database?: string; properties?: Record<string, string>; inputs?: Record<string, unknown> };
  if (!ctx.runner) throw new StepError("Keine ausführende Person.", "permission");
  const refused = (e: unknown): never => {
    if (e instanceof StepError) throw e;
    const { status, message, name } = e as { status?: number; message: string; name?: string };
    if (status === 403 || status === 423) throw new StepError(message, "permission");
    if (name === "ZodError") throw new StepError("Die Angaben der Flowlet-Aktion sind ungültig.", "validation");
    if (status && status < 500) throw new StepError(message, "validation");
    throw e;
  };
  // This workspace's open databases only: never an encrypted space or a
  // journal behind a PIN, whatever the runner has open (§9.1).
  const page = await databasePage(ctx, String(c.database || ""), true);
  const { manifest } = await activeFlowlet(String(c.flowlet || "")).catch(refused);
  const action = Object.hasOwn(manifest.actions, c.action) ? manifest.actions[c.action] : undefined;
  if (!action) throw new StepError("Diese Aktion gibt es in der aktiven Version des Flowlets nicht.", "validation");
  const row = action.op === "update" ? await targetRecord(ctx, c.record) : null;
  if (row && row.page_id !== page.id) throw new StepError("Der Eintrag gehört nicht zur gewählten Datenbank.", "validation");
  const inputs: Record<string, unknown> = {};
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
      ...(row ? { recordId: row.id } : {}),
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
