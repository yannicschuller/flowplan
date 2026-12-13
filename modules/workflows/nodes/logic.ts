// Logic nodes (docs/specs/workflows.md §6.3): If, Set values, Stop.
import { z } from "zod";
import { matches } from "@/modules/database-model/database-filters";
import { isFormattedText } from "@/modules/shared/inline-markdown";
import type { Field, Filter, Row } from "@/modules/shared/types";
import { conditionGroupSchema, durationMs, switchCaseSchema, type WorkflowCondition, type WorkflowConditionGroup } from "../catalog";
import { conditionField } from "../legacy";
import { isEmpty, renderCompare, renderText, renderValue, type RenderScope } from "../placeholders";
import { compareNumberText, toNumber } from "../values";
import { databaseFields, isNumericCell, isWorkflowText, personValue, refId } from "./data";
import { dryRun, FAR, StepError, type NodeImpl, type NodeRun } from "./types";
import { and, eq, isNull } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm, param } from "@/modules/platform/orm";
import { workflowApprovalsTable } from "@/modules/platform/db-schema/workflow-approvals";
import { isGuest, memberRole, pageRole } from "@/modules/workspaces/permissions";
import { Temporal } from "@/modules/shared/date-values";
import { lower, workflowLimits } from "@/modules/platform/limits";
import { runnerIdentity } from "../runner";
import { opsNotify } from "../ops-notify";

const template = z.string();
const DATE = /^\d{4}-\d{2}-\d{2}/;
function inferredType(value: Row["cells"][string]): Field["type"] {
  if (isNumericCell(value)) return "number";
  if (value === true || value === false) return "checkbox";
  if (Array.isArray(value)) return "multiselect";
  if (isWorkflowText(value) && DATE.test(value) && Number.isFinite(Date.parse(value))) return "date";
  return "text";
}
const cellOf = (value: ReturnType<typeof renderValue>): Row["cells"][string] => {
  if (Array.isArray(value)) return value.map(cellOf);
  if (!z.util.isObject(value)) return value;
  if (isWorkflowText(value.title)) return value.title;
  if (isWorkflowText(value.name)) return value.name;
  if (isWorkflowText(value.id)) return value.id;
  return JSON.stringify(value);
};

function scopeRecord(scope: RenderScope, node: string) {
  const output = scope.values[node];
  return z.util.isObject(output) && z.util.isObject(output.record) ? output.record : undefined;
}

// Evaluates a condition group with the operators of the database filters
// (modules/database-model/database-filters.ts): a condition on a property of a record before
// this node compares like a view filter on that property (computed values,
// formatted text, time zones); any other left side is compared as a value
// of its own type. And/or as matchesFilterGroup() does it.
const conditionCount = (g: WorkflowConditionGroup): number => g.rules.reduce((n, r) => n + (r.kind === "group" ? conditionCount(r) : 1), 0);
export async function evaluateConditions(group: WorkflowConditionGroup, scope: RenderScope, timeZone: string): Promise<boolean> {
  const fieldCache = new Map<string, Field[]>();
  const now = new Date();
  const test = async (c: WorkflowCondition): Promise<boolean> => {
    const text = (v: string | undefined) => (v === undefined ? undefined : compareNumberText(c.op, renderCompare(v, scope)));
    const filter: Filter & { kind: "condition" } = {
      kind: "condition",
      field: "x",
      op: c.op,
      value: text(c.value) ?? "",
      ...(!!c.values && { values: c.values.map((v) => renderCompare(v, scope)) }),
      ...(c.to !== undefined && { to: text(c.to) }),
      ...(!!(c.timeZone || ["in_relative", "not_in_relative"].includes(c.op)) && { timeZone: c.timeZone || timeZone }),
      ...(c.days !== undefined && { days: c.days }),
    };
    const target = conditionField(c.left);
    const record = target ? scopeRecord(scope, target.node) : undefined;
    const database = record?.database;
    // Sample data of a dry run has no real database behind it: compared as a value.
    if (target && z.util.isObject(database) && isWorkflowText(database.id)) {
      const dbFields = fieldCache.get(database.id) ?? (await databaseFields(database.id));
      fieldCache.set(database.id, dbFields);
      const field = dbFields.find((f) => f.id === target.field);
      // A deleted property: no match, as in a view.
      if (!field) return false;
      const fields = record?.fields;
      const cell = z.util.isObject(fields) ? fields[target.field] : undefined;
      return matches({ x: cell }, filter, { ...field, id: "x" }, now, isFormattedText(field, dbFields));
    }
    let value = cellOf(renderValue(c.left, scope));
    let type = inferredType(value);
    if (isWorkflowText(value) && ["gt", "gte", "lt", "lte"].includes(c.op) && toNumber(value) !== null) {
      value = toNumber(value);
      type = "number";
    }
    return matches({ x: value }, filter, { id: "x", name: "x", type }, now);
  };
  const evaluate = async (g: WorkflowConditionGroup): Promise<boolean> => {
    const results: boolean[] = [];
    let counted = 0;
    for (const rule of g.rules) {
      if (rule.kind === "group") {
        if (!conditionCount(rule)) continue;
        counted++;
        results.push(await evaluate(rule));
      } else {
        counted++;
        results.push(await test(rule));
      }
    }
    if (!counted) return true;
    return g.join === "or" ? results.some(Boolean) : results.every(Boolean);
  };
  return await evaluate(group);
}

export const logicIf: NodeImpl = async (ctx: NodeRun) => {
  const matched = await evaluateConditions(conditionGroupSchema.parse(ctx.config.condition), ctx.scope, ctx.scope.timeZone);
  return { port: matched ? "true" : "false", output: { matched } };
};

const setValues = z.array(z.object({ name: z.string(), value: z.string(), type: z.string().optional() }));
export const logicSet: NodeImpl = async (ctx) => {
  const out: Record<string, ReturnType<typeof renderValue>> = {};
  for (const v of setValues.parse(ctx.config.values || [])) {
    const raw = renderValue(v.value, ctx.scope);
    out[v.name] =
      v.type === "text"
        ? renderText(v.value, ctx.scope)
        : v.type === "number"
          ? toNumber(raw)
          : v.type === "boolean"
            ? raw === true || raw === false
              ? raw
              : /^(true|1|ja|yes)$/i.test(String(raw ?? "").trim())
            : v.type === "date"
              ? isEmpty(raw)
                ? null
                : String(raw).slice(0, 10)
              : v.type === "list"
                ? Array.isArray(raw)
                  ? raw
                  : isEmpty(raw)
                    ? []
                    : [raw]
                : raw;
  }
  return { port: "out", output: out };
};

export const logicStop: NodeImpl = async (ctx) => ({
  stop: ctx.config.result === "failed" ? "failed" : "succeeded",
  message: renderText(String(ctx.config.message || ""), ctx.scope).slice(0, 500),
});

/* ---------- Wave 2: switch, for each, wait, approval ---------- */

// The first case whose condition holds; else "default" (§6.3).
export const logicSwitch: NodeImpl = async (ctx) => {
  const cases = ctx.config.cases || [];
  if (!Array.isArray(cases)) throw new TypeError("Invalid switch cases");
  if (!cases.length) return { port: "default", output: { case: null } };
  const left = template.parse(ctx.config.value);
  for (const item of cases) {
    const kase = switchCaseSchema.parse(item);
    const group: WorkflowConditionGroup = { kind: "group", join: "and", rules: [{ kind: "condition", left, op: kase.op, value: kase.value }] };
    if (await evaluateConditions(group, ctx.scope, ctx.scope.timeZone)) return { port: `case:${kase.id}`, output: { case: kase.label || kase.value } };
  }
  return { port: "default", output: { case: null } };
};

const loopConfig = z.object({ list: template, limit: z.number().optional() });
// The list a loop runs over, shortened to the limit (§6.3, §8.7).
export const logicForeach: NodeImpl = async (ctx) => {
  const { list, limit } = loopConfig.parse(ctx.config);
  const raw = renderValue(list, ctx.scope);
  const items = Array.isArray(raw) ? raw : isEmpty(raw) ? [] : [raw];
  const max = lower((await workflowLimits()).foreachMax, limit);
  if (items.length > max) {
    const warning = `Gekürzt auf ${max} Elemente (von ${items.length}).`;
    ctx.warn(warning);
    return { loop: items.slice(0, max), warning };
  }
  return { loop: items };
};

const zoned = (ms: number, zone: string) => {
  try {
    return Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone);
  } catch {
    return Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO("UTC");
  }
};
const atTime = (date: Temporal.PlainDate, time: string, zone: string) => {
  const [h, m] = time.split(":").map(Number);
  return date.toPlainDateTime({ hour: h, minute: m }).toZonedDateTime(zone).epochMilliseconds;
};
const waitConfig = z.object({
  mode: z.string(),
  amount: z.number(),
  unit: z.string(),
  until: template.optional(),
  time: z.string().optional(),
  weekdays: z.boolean().optional(),
});
// Where a wait ends (§6.3, §8.7): durations of days count in the
// workflow's time zone (a day is a calendar day across daylight saving),
// minutes and hours in real time; "until" a date (at a time of day) or a
// moment; "next" the next time of day, on working days if asked.
export function waitTarget(c: z.infer<typeof waitConfig>, value: ReturnType<typeof renderValue>, zone: string, now = Date.now()): number {
  if (c.mode === "duration") {
    if (c.unit === "days") return zoned(now, zone).add({ days: c.amount }).epochMilliseconds;
    return now + durationMs(c);
  }
  if (c.mode === "next") {
    const time = c.time || "09:00";
    let day = zoned(now, zone).toPlainDate();
    for (let i = 0; i < 10; i++, day = day.add({ days: 1 })) {
      if (c.weekdays && day.dayOfWeek > 5) continue;
      const at = atTime(day, time, zone);
      if (at > now) return at;
    }
    throw new StepError("Keine nächste Uhrzeit gefunden.", "validation");
  }
  const text = isWorkflowText(value) ? value.trim() : z.util.isObject(value) && isWorkflowText(value.date) ? value.date : "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return atTime(Temporal.PlainDate.from(text), c.time || "00:00", zone);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    let instant: Temporal.Instant;
    try {
      instant = /(?:Z|[+-]\d{2}:\d{2})$/.test(text) ? Temporal.Instant.from(text) : Temporal.PlainDateTime.from(text).toZonedDateTime(zone).toInstant();
    } catch {
      throw new StepError(`„${text.slice(0, 60)}“ ist kein Zeitpunkt.`, "validation");
    }
    if (c.time) return atTime(instant.toZonedDateTimeISO(zone).toPlainDate(), c.time, zone);
    return instant.epochMilliseconds;
  }
  throw new StepError(`„${text.slice(0, 60) || "(leer)"}“ ist kein Datum.`, "validation");
}

export const logicWait: NodeImpl = async (ctx) => {
  const resumed = ctx.resume;
  if (z.util.isObject(resumed) && resumed.$wait && isNumericCell(resumed.until)) {
    if (resumed.until > Date.now()) return { wait: resumed.until, state: resumed };
    return { port: "out", output: { waitedUntil: new Date(resumed.until).toISOString() } };
  }
  const c = waitConfig.parse(ctx.config);
  const now = Date.now();
  const until = waitTarget(c, c.mode === "until" ? renderValue(c.until ?? "", ctx.scope) : null, ctx.scope.timeZone, now);
  const maxDays = (await workflowLimits()).maxWaitDays;
  if (until - now > maxDays * 86_400_000) throw new StepError(`Länger als ${maxDays} Tage warten geht nicht.`, "validation");
  // The target already passed: on at once. Dry runs do not wait.
  if (until <= now || dryRun(ctx)) return { port: "out", output: { waitedUntil: new Date(Math.max(until, 0)).toISOString(), ...(dryRun(ctx) && until > now && { skipped: true }) } };
  return { wait: until, state: { $wait: true, until } };
};

// Who may decide an approval: the ids, "@runner", "@actor", "@creator",
// "field:<id>" of the triggering record or placeholders on people – of
// them only full members (no guests) who may see the workflow page (§8.7).
export async function approversOf(ctx: NodeRun, entries: string[]): Promise<string[]> {
  const record = scopeRecord(ctx.scope, ctx.run.triggerNodeId);
  const ids: string[] = [];
  for (const entry of entries) {
    if (entry === "@runner") {
      if (ctx.runner) ids.push(ctx.runner.id);
    } else if (entry === "@actor") {
      if (ctx.actor) ids.push(ctx.actor.id);
    } else if (entry === "@creator") {
      const creator = record?.createdBy;
      if (z.util.isObject(creator) && isWorkflowText(creator.id) && creator.id) ids.push(creator.id);
    } else if (entry.startsWith("field:")) {
      const fields = record?.fields;
      const v = z.util.isObject(fields) ? fields[entry.slice(6)] : undefined;
      for (const x of Array.isArray(v) ? v : [v]) {
        const uid = refId(x);
        if (uid) ids.push(uid);
      }
    } else if (entry.includes("{{")) {
      const v = renderValue(entry, ctx.scope);
      for (const x of Array.isArray(v) ? v : [v]) {
        const uid = refId(x);
        if (uid) ids.push(uid);
      }
    } else if (entry.trim()) ids.push(entry.trim());
  }
  const out: string[] = [];
  for (const uid of [...new Set(ids)].slice(0, 50)) {
    const who = await runnerIdentity(uid);
    if (!who || !ctx.workflowPage) continue;
    if (!(await memberRole(who, ctx.run.workspaceId)) || (await isGuest(who, ctx.run.workspaceId))) continue;
    if (!(await pageRole(who, ctx.workflowPage))) continue;
    out.push(uid);
  }
  return out;
}

type ApprovalRow = { id: string; decision: string | null; decided_by: string | null; comment: string; decided_at: number | null; expires_at: number | null };
// The columns of ApprovalRow (the only ones read of an approval).
const approvalRow = async (approvalId: string): Promise<ApprovalRow | undefined> => {
  const t = workflowApprovalsTable;
  const [a] = await orm
    .select({ id: t.id, decision: t.decision, decided_by: t.decided_by, comment: t.comment, decided_at: t.decided_at, expires_at: t.expires_at })
    .from(t)
    .where(eq(t.id, approvalId))
    .limit(1);
  return a;
};
// The port and output of a decided approval.
export async function approvalResult(a: ApprovalRow, onTimeout: string, workspaceId: string) {
  const decision = a.decision === "timeout" && onTimeout === "rejected" ? "rejected" : a.decision;
  return {
    port: decision === "approved" ? "approved" : decision === "timeout" ? "timeout" : "rejected",
    output: { decision: a.decision, decidedBy: await personValue(a.decided_by, workspaceId), comment: a.comment || "", decidedAt: a.decided_at ? new Date(a.decided_at).toISOString() : null },
  };
}

const approvalRecipients = z.array(z.string());
const approvalDeadline = z.object({ amount: z.number(), unit: z.string() });
export const logicApproval: NodeImpl = async (ctx) => {
  const c = ctx.config;
  const resumed = ctx.resume;
  if (z.util.isObject(resumed) && resumed.$wait && resumed.approvalId) {
    const approvalId = param(resumed.approvalId);
    let a = isWorkflowText(approvalId) ? await approvalRow(approvalId) : undefined;
    if (!a) throw new StepError("Die Freigabe gibt es nicht mehr.", "validation");
    if (!a.decision && a.expires_at && a.expires_at <= Date.now()) {
      // The deadline passed: "timeout" – unless someone decided first.
      const t = workflowApprovalsTable;
      await orm
        .update(t)
        .set({ decision: "timeout", decided_at: Date.now() })
        .where(and(eq(t.id, a.id), isNull(t.decision)));
      a = (await approvalRow(a.id))!;
    }
    if (!a.decision) return { wait: a.expires_at ?? FAR, state: resumed };
    if (a.decision === "cancelled") throw new StepError("Die Freigabe wurde abgebrochen.", "validation");
    return await approvalResult(a, c.onTimeout === "rejected" ? "rejected" : "timeout", ctx.run.workspaceId);
  }
  // Dry runs assume a decision (§10.3).
  if (dryRun(ctx)) {
    const assumed = ctx.options?.approval === "rejected" ? "rejected" : "approved";
    return { port: assumed, output: { decision: assumed, assumed: true, decidedBy: null, comment: "", decidedAt: new Date().toISOString() } };
  }
  const approvers = await approversOf(ctx, approvalRecipients.parse(c.approvers || []));
  if (!approvers.length) throw new StepError("Keine gültige freigebende Person.", "validation");
  if (!ctx.stepId || !ctx.workflowPage) throw new StepError("Freigaben laufen nicht im Sofortteil.", "validation");
  const message = renderText(template.parse(c.message || ""), ctx.scope).trim().slice(0, 2000);
  const maxDays = (await workflowLimits()).maxWaitDays;
  const deadline = c.deadline ? approvalDeadline.parse(c.deadline) : null;
  const expires = deadline ? Date.now() + Math.min(durationMs(deadline), maxDays * 86_400_000) : null;
  // A retried step asks again (its earlier approval was cancelled with the failure).
  const t = workflowApprovalsTable;
  const [existing] = await orm.select({ id: t.id }).from(t).where(eq(t.step_id, ctx.stepId)).limit(1);
  const approvalId = existing?.id ?? id();
  if (existing)
    await orm
      .update(t)
      .set({ approvers: JSON.stringify(approvers), message, decision: null, decided_by: null, comment: "", decided_at: null, expires_at: expires, created_at: Date.now() })
      .where(eq(t.id, approvalId));
  else
    await orm.insert(t).values({
      id: approvalId,
      step_id: ctx.stepId,
      run_id: ctx.run.id,
      page_id: ctx.workflowPage.id,
      approvers: JSON.stringify(approvers),
      message,
      expires_at: expires,
      created_at: Date.now(),
    });
  const title = ctx.workflowPage.title || "Workflow";
  await opsNotify(approvers, ctx.workflowPage.id, (tr) => tr(`Freigabe erbeten – ${title}: ${message || tr("Bitte genehmigen oder ablehnen.", "Please approve or reject.")}`, `Approval requested – ${title}: ${message || tr("Bitte genehmigen oder ablehnen.", "Please approve or reject.")}`), null, approvalId, { subtype: "approval", params: { workflow: title, message } });
  return { wait: expires ?? FAR, state: { $wait: true, approvalId, approvers } };
};
