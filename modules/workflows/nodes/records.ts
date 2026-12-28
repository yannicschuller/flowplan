// Record actions (docs/specs/workflows.md §6.2): create, update, find,
// apply a template. Outside the immediate part every write goes through
// command() as the person the run runs as – rights, locks, property rules,
// versions, webhooks and the immediate parts of other rules apply as for a
// click in the browser. In the immediate part (and for the database rules)
// writes on the triggering record are collected (modules/workflows/inline.ts).
import { storedObject } from "@/modules/shared/stored-object";
import { errorMessage } from "@/modules/platform/error-message";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { all } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { automationRunsTable } from "../db-schema/automation-runs";
import { legacyCreate } from "../apply-template-once";
import { requirePage } from "@/modules/workspaces/permissions";
import { flushRelationChanges } from "@/modules/database-model/relation-sync";
import { assertRowAccess, visibleRows } from "@/modules/record-access/row-access";
import { assertFieldsWritable, hiddenFieldsFor, stripCells, unwritableFieldIds } from "@/modules/record-access/field-access";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { behindJournalPin } from "@/modules/workspaces/lock-ancestors";
import { computedCells, sortsEmpty } from "@/modules/database-model/database";
import { relatedForRows } from "@/modules/database-model/related-data";
import { matches } from "@/modules/database-model/database-filters";
import { isFormattedText } from "@/modules/shared/inline-markdown";
import { cellText } from "@/modules/shared/cell-text";
import { APPLY_MODES } from "@/modules/shared/apply-modes";
import type { Field, Page, Row } from "@/modules/shared/types";
import { conditionGroupSchema, type WorkflowConditionGroup } from "../catalog";
import { conditionCount, conditionFilter } from "../conditions";
import { hasPlaceholders, isEmpty, renderText, renderValue } from "../placeholders";
import { replyConfig, replyRecipients, requesterAddresses, REPLY_NO_REQUESTER, REPLY_OFF, REPLY_UNKNOWN } from "@/modules/databases/requester-records";
import { coerceToField } from "../values";
import { dateOnly } from "@/modules/shared/date-values";
import { personCell, personIds } from "@/modules/database-model/person-values";
import { databaseFields, isNumericCell, isWorkflowText, recordValue, refId } from "./data";
import { dryRun, SAMPLE_RECORD, SAMPLE_TEXT, StepError, type NodeImpl, type NodeRun } from "./types";
import { clearedRequired, requiredMessage } from "@/modules/database-model/field-required";
import { registeredCommandRunner, type CommandRunner } from "@/modules/platform/command-runner";

const withStatus = z.object({ status: z.number() });
type Cells = Row["cells"];
const createdRecord = z.object({ id: z.string() });
const recordTemplateOptions = z.object({ template: z.string(), mode: z.enum(APPLY_MODES) });
const today = () => new Date().toISOString().slice(0, 10);

// The special values of the database rules, valid in workflows too.
function specialValue(v: Cells[string], field: Field, ctx: NodeRun, createdBy: string | null): { value: string | null | false | string[] } | null {
  if (v === "@today") return { value: today() };
  if (v === "@now") return { value: new Date().toISOString().slice(0, 16) + "Z" };
  if (v === "@actor") return { value: ctx.actor?.id ?? null };
  if (v === "@creator") return { value: createdBy || null };
  if (v === "@runner") return { value: ctx.runner?.id ?? null };
  if (v === "@clear") return { value: field.type === "checkbox" ? false : field.type === "multiselect" || field.type === "aliases" ? [] : "" };
  return null;
}
// The cell value of one configured value: special values, placeholders
// (typed when the whole value is one), fixed values. Database rules keep
// their values exactly as stored.
function cellValue(raw: Cells[string], field: Field, ctx: NodeRun, createdBy: string | null): Cells[string] {
  const special = specialValue(raw, field, ctx, createdBy);
  if (special) return special.value;
  if (ctx.legacy && !(isWorkflowText(raw) && hasPlaceholders(raw))) return raw;
  if (isWorkflowText(raw)) {
    if (!hasPlaceholders(raw) && ["text", "url", "email", "phone"].includes(field.type)) return raw.replace(/\\\{\{/g, "{{").replace(/\\\\/g, "\\");
    try {
      return coerceToField(renderValue(raw, ctx.scope), field, ctx.scope.locale, ctx.scope.timeZone);
    } catch (e) {
      throw new StepError(errorMessage(e) || "Unknown error", "validation");
    }
  }
  try {
    // A list (relations, people, options): its text elements are rendered
    // too (#1342), a list rendered from one element joins the others, an
    // element that renders empty is left out.
    if (Array.isArray(raw)) raw = renderList(raw, ctx);
    return raw === null || raw === true || raw === false || isNumericCell(raw) || Array.isArray(raw) ? coerceToField(raw, field, ctx.scope.locale, ctx.scope.timeZone) : raw;
  } catch (e) {
    throw new StepError(errorMessage(e) || "Unknown error", "validation");
  }
}
function renderList(raw: unknown[], ctx: NodeRun): unknown[] {
  return raw.flatMap((item) => {
    if (!isWorkflowText(item) || !hasPlaceholders(item)) return [item];
    const value = renderValue(item, ctx.scope);
    if (value === null || value === undefined || value === "") return [];
    return Array.isArray(value) ? value : [value];
  });
}
async function cellsFor(values: NodeRun["config"]["values"], fields: Field[], ctx: NodeRun, createdBy: string | null) {
  const out: Cells = {};
  const entries: [string, Cells[string]][] = Object.entries(values || {});
  for (const [fieldId, raw] of entries) {
    const field = fields.find((f) => f.id === fieldId);
    if (!field) {
      // Deleted after activation: left out, with a warning (§7.1).
      ctx.warn(`Die Eigenschaft ${fieldId} gibt es nicht mehr.`);
      continue;
    }
    const value = cellValue(raw, field, ctx, createdBy);
    // A date property without time takes the day only ("Jetzt" is today,
    // in the run's time zone, #327).
    out[field.id] =
      field.type === "date" && field.noTime
        ? dateOnly(value, ctx.scope.timeZone)
        : // People in the property's shape (#535): a list with "Mehrere
          // Personen", else one id.
          field.type === "person" && value !== null && value !== undefined
          ? personCell(field, personIds(value))
          : value;
  }
  return out;
}

export async function databasePage(ctx: NodeRun, databaseId: NodeRun["config"]["database"], write: boolean): Promise<Page> {
  if (!ctx.runner) throw new StepError("Keine ausführende Person.", "permission");
  if (!isWorkflowText(databaseId)) {
    if ((z.util.isObject(databaseId) || Array.isArray(databaseId)) && Object.keys(databaseId).length) throw new StepError("Invalid workflow reference", "permission");
    throw new StepError("Seite nicht gefunden.", "validation");
  }
  const page = await requirePage(ctx.runner, databaseId, write).catch((e) => {
    throw new StepError(errorMessage(e) || "Unknown error", withStatus.safeParse(e).data?.status === 404 ? "validation" : "permission");
  });
  if (page.kind !== "database") throw new StepError("Keine Datenbank.", "validation");
  // Only the workflow's own workspace (see targetPage in ./pages.ts): a
  // record or database id from a placeholder must not reach into another
  // workspace the runner belongs to. Every record action goes through here.
  if (page.workspace_id !== ctx.run.workspaceId) throw new StepError("Die Datenbank liegt in einem anderen Arbeitsbereich als der Workflow.", "permission");
  // Encrypted spaces and journals behind a PIN are closed to workflows
  // (§9.1) – in dry runs too, before anything of them reaches an output.
  if (await isEncryptedPage(page)) throw new StepError(write ? "Die Datenbank liegt in einem verschlüsselten Bereich, dort kann der Server nichts schreiben." : "In verschlüsselten Bereichen nicht möglich.", "validation");
  if (await behindJournalPin(page)) throw new StepError("Dieses Journal ist gesperrt.", "permission");
  return page;
}
// The record and field rules of row.update (modules/record-access/row-access.ts,
// modules/record-access/field-access.ts), checked by the node itself: a dry run never reaches
// the command, and the immediate part writes past it. A record hidden from
// the runner is "not found", as in test and live runs.
export async function requireRecordWrite(ctx: NodeRun, page: Page, rowId: string, fields: Field[], keys: string[]) {
  const r = rowsTable;
  const [access] = await orm
    .select({ id: r.id, access: r.access, created_by: r.created_by })
    .from(r)
    .where(and(eq(r.id, rowId), eq(r.page_id, page.id)))
    .limit(1);
  if (!access) throw new StepError("Den Eintrag gibt es nicht (mehr).", "validation");
  try {
    await assertRowAccess(ctx.runner!, page, access, true);
    await assertFieldsWritable(ctx.runner!, page, fields, keys);
  } catch (e) {
    throw new StepError(errorMessage(e) || "Unknown error", withStatus.safeParse(e).data?.status === 404 ? "validation" : "permission");
  }
}
// The record a node acts on: the triggering one, or a placeholder/id.
export async function targetRecord(ctx: NodeRun, ref: NodeRun["config"]["record"]) {
  const raw = isWorkflowText(ref) && ref.trim() ? renderValue(ref, ctx.scope) : null;
  const rowId = raw === null ? ctx.trigger.rowId : refId(raw);
  if (!rowId) throw new StepError(raw === null ? "Kein auslösender Eintrag." : "Kein Eintrag angegeben.", "validation");
  if (rowId === SAMPLE_TEXT) throw new StepError(SAMPLE_RECORD, "validation");
  const r = rowsTable;
  const [row] = await orm
    .select({ id: r.id, page_id: r.page_id, version: r.version, cells: r.cells, created_by: r.created_by })
    .from(r)
    .where(eq(r.id, rowId))
    .limit(1);
  if (!row) throw new StepError("Den Eintrag gibt es nicht (mehr).", "validation");
  return row;
}
// Who a write on the triggering record counts as in the status log.
const setter = (ctx: NodeRun) => (ctx.legacy ? ctx.legacy.createdBy : ctx.runner?.id ?? null);
const isTriggerRecord = (ctx: NodeRun, ref: NodeRun["config"]["record"]) => !(isWorkflowText(ref) && ref.trim()) && !!ctx.inline && ctx.inline.rowId === ctx.trigger.rowId;

export const recordUpdate: NodeImpl = async (ctx) => {
  const c = ctx.config;
  // The immediate part: collected on the triggering record, written once.
  if (isTriggerRecord(ctx, c.record)) {
    const batch = ctx.inline!;
    let values = await cellsFor(c.values, batch.fields, ctx, batch.row.created_by);
    if (!ctx.legacy && ctx.runner) {
      await requireRecordWrite(ctx, batch.databasePage, batch.rowId, batch.fields, []);
      const locked = await unwritableFieldIds(ctx.runner, batch.databasePage, batch.fields);
      const refused = Object.keys(values).filter((k) => locked.has(k));
      if (refused.length) throw new StepError(`Keine Schreibrechte für „${batch.fields.find((f) => f.id === refused[0])?.name}“.`, "permission");
    }
    // A database rule leaves alone what its person may not change (any more);
    // refusing would block the change of whoever triggered it.
    const own = ctx.legacy?.rights?.locked;
    if (own?.size) values = Object.fromEntries(Object.entries(values).filter(([k]) => !own.has(k)));
    if (c.onlyEmpty) values = Object.fromEntries(Object.entries(values).filter(([k]) => isEmpty({ ...batch.row.cells, ...batch.patch }[k])));
    // A required property keeps its value (#443), as with row.update.
    const cleared = clearedRequired(batch.fields, values, { ...batch.row.cells, ...batch.patch });
    if (cleared) throw new StepError(requiredMessage(cleared));
    const before = Object.fromEntries(Object.keys(values).map((k) => [k, { ...batch.row.cells, ...batch.patch }[k] ?? null]));
    Object.assign(batch.patch, values);
    for (const k of Object.keys(values)) batch.setBy[k] = setter(ctx);
    if (Object.keys(values).length) batch.via ??= { name: ctx.legacy ? ctx.legacy.ruleName || "Automation" : ctx.workflowPage?.title || "Workflow", by: setter(ctx) };
    if (ctx.legacy) return { port: "out", output: { updated: Object.keys(values) } };
    return { port: "out", output: { record: await recordValue(ctx.runner, batch.rowId, batch.patch), before } };
  }
  const row = await targetRecord(ctx, c.record);
  const page = await databasePage(ctx, row.page_id, true);
  const fields = await databaseFields(page.id);
  const current: Cells = JSON.parse(row.cells);
  let patch = await cellsFor(c.values, fields, ctx, row.created_by);
  // Before anything of the record is read: `before` and "only empty" see
  // only properties the runner may write (and so read).
  await requireRecordWrite(ctx, page, row.id, fields, Object.keys(patch));
  if (c.onlyEmpty) patch = Object.fromEntries(Object.entries(patch).filter(([k]) => isEmpty(current[k])));
  const before = Object.fromEntries(Object.keys(patch).map((k) => [k, current[k] ?? null]));
  if (dryRun(ctx)) return { port: "out", output: { wouldUpdate: { record: row.id, cells: patch }, record: await recordValue(ctx.runner, row.id, patch), before } };
  if (Object.keys(patch).length) await asCommand(ctx, { action: "row.update", pageId: page.id, rowId: row.id, version: row.version, cells: patch });
  return { port: "out", output: { record: await recordValue(ctx.runner, row.id), before } };
};

// A command as the run's person, inside the step's transaction.
export async function asCommand(ctx: NodeRun, body: Parameters<CommandRunner>[1]) {
  if (!ctx.runner) throw new StepError("Keine ausführende Person.", "permission");
  try {
    const result = await registeredCommandRunner()(ctx.runner, body, true);
    // The command runs inside the step's transaction, which mirrors two-way
    // relations only at its commit. Mirrored here, with the runner's rights
    // (#1342): the other database's record is changed as by the runner, and
    // a runner who may not write there is refused.
    await flushRelationChanges(ctx.runner);
    return result;
  } catch (e) {
    const status = withStatus.safeParse(e).data?.status;
    if (status === 403 || status === 423) throw new StepError(errorMessage(e) || "Unknown error", "permission");
    if (status && status < 500) throw new StepError(errorMessage(e) || "Unknown error", "validation");
    throw e;
  }
}

export const recordCreate: NodeImpl = async (ctx) => {
  const c = ctx.config;
  // A scheduled database rule: its old way, for its creator (modules/workflows/automations.ts).
  if (ctx.legacy) return await legacyCreate(ctx);
  const page = await databasePage(ctx, c.database, true);
  const fields = await databaseFields(page.id);
  const cells = await cellsFor(c.values, fields, ctx, ctx.runner?.id ?? null);
  if (dryRun(ctx)) return { port: "out", output: { wouldCreate: { database: page.id, cells, template: c.template || null } } };
  const created = createdRecord.parse(await asCommand(ctx, { action: "row.create", pageId: page.id, cells, ...(!!c.template && { templateId: c.template }), timeZone: ctx.scope.timeZone }));
  return { port: "out", output: { record: await recordValue(ctx.runner, created.id) } };
};

export const recordTemplate: NodeImpl = async (ctx) => {
  const c = ctx.config;
  if (isTriggerRecord(ctx, c.record)) {
    const batch = ctx.inline!;
    if (!ctx.legacy && ctx.runner) await requireRecordWrite(ctx, batch.databasePage, batch.rowId, batch.fields, []);
    const locked = ctx.legacy ? ctx.legacy.rights?.locked : ctx.runner ? await unwritableFieldIds(ctx.runner, batch.databasePage, batch.fields) : undefined;
    const { template, mode } = recordTemplateOptions.parse(c);
    batch.templates.push({
      locked: locked ?? new Set(),
      key: ctx.legacy ? ctx.legacy.ruleId : `wf:${ctx.run.pageId}:${ctx.node.id}`,
      template,
      mode,
      label: ctx.legacy ? ctx.legacy.ruleName || "Automation" : ctx.workflowPage?.title || "Workflow",
      by: setter(ctx),
    });
    return { port: "out", output: ctx.legacy ? {} : { record: await recordValue(ctx.runner, batch.rowId, batch.patch) } };
  }
  const row = await targetRecord(ctx, c.record);
  const page = await databasePage(ctx, row.page_id, true);
  await requireRecordWrite(ctx, page, row.id, await databaseFields(page.id), []);
  if (dryRun(ctx)) return { port: "out", output: { wouldApply: { record: row.id, template: c.template, mode: c.mode } } };
  // Once per record and node, like the rules (automation_runs).
  const fresh = await changes(
    orm
      .insert(automationRunsTable)
      .values({ automation_id: `wf:${ctx.run.pageId}:${ctx.node.id}`, row_id: row.id, key: `template:${String(c.template)}`, at: Date.now() })
      .onConflictDoNothing(),
  );
  if (fresh) await asCommand(ctx, { action: "row.template.apply", pageId: page.id, rowId: row.id, templateId: c.template, mode: c.mode });
  return { port: "out", output: { record: await recordValue(ctx.runner, row.id) } };
};

// "Antwort an Anfragende" (#1092): the reply goes through comment.create
// with kind external_reply as the runner, so modules/capture/requester-mail.ts checks
// the setting, the right to edit the record and read the requester
// property, the mail setup, mentions and the limits, and sends it the same
// way. A record without a requester address (made in the app) is skipped
// with a warning, as is one whose addresses never wrote in (only known
// addresses get replies, unless an owner allowed others). Nothing of the
// addresses goes into the output.
export const recordReply: NodeImpl = async (ctx) => {
  const c = ctx.config;
  const text = renderText(isWorkflowText(c.message) ? c.message : "", ctx.scope).trim().slice(0, 5000);
  if (!text) throw new StepError("Die Antwort braucht einen Text.", "validation");
  const row = await targetRecord(ctx, c.record);
  const page = await databasePage(ctx, row.page_id, true);
  const fields = await databaseFields(page.id);
  const config = await replyConfig(page.id, fields);
  if (!config) throw new StepError(REPLY_OFF, "validation");
  await requireRecordWrite(ctx, page, row.id, fields, []);
  const requesters = requesterAddresses(storedObject.parse(JSON.parse(row.cells || "{}"))[config.field.id]);
  if (!requesters.length) {
    ctx.warn(REPLY_NO_REQUESTER);
    return { port: "out", output: { record: await recordValue(ctx.runner, row.id), sent: 0 } };
  }
  const count = (await replyRecipients({ id: row.id, page_id: page.id }, config.address, config.field.id, requesters)).allowed.length;
  if (!count) {
    ctx.warn(REPLY_UNKNOWN);
    return { port: "out", output: { record: await recordValue(ctx.runner, row.id), sent: 0 } };
  }
  if (dryRun(ctx)) return { port: "out", output: { wouldReply: { record: row.id, recipients: count, text } } };
  await asCommand(ctx, { action: "comment.create", pageId: page.id, rowId: row.id, body: text, kind: "external_reply" });
  return { port: "out", output: { record: await recordValue(ctx.runner, row.id), sent: count } };
};

// A template on the triggering record, once per rule (or node) and record:
// the rules' applyTemplateOnce, unchanged (in ../apply-template-once.ts, so
// the inline walker does not import this file; re-exported here).
export { applyTemplateOnce } from "../apply-template-once";

// Find: conditions on the database's properties (`left` names a property
// id), values with placeholders; only records the person may see.
export const recordFind: NodeImpl = async (ctx) => {
  const c = ctx.config;
  const page = await databasePage(ctx, c.database, false);
  const fields = await databaseFields(page.id);
  // raw: a whole-row read of the records (Row), as other modules read them
  const raws = (await all<Omit<Row, "cells"> & { cells: string }>("SELECT * FROM rows WHERE page_id=?", page.id)).map((r): Row => ({ ...r, cells: JSON.parse(r.cells) }));
  const visible = await visibleRows(ctx.runner!, page, raws);
  const now = new Date();
  const test = (cells: Cells, g: WorkflowConditionGroup): boolean => {
    // A group without conditions restricts nothing, as in "If".
    const results = g.rules.filter((rule) => rule.kind !== "group" || conditionCount(rule)).map((rule) => {
      if (rule.kind === "group") return test(cells, rule);
      const cond = rule;
      const field = fields.find((f) => f.id === cond.left.trim());
      if (!field) return false;
      return matches(cells, conditionFilter(cond, ctx.scope, ctx.scope.timeZone, field), field, now, isFormattedText(field, fields));
    });
    if (!results.length) return true;
    return g.join === "or" ? results.some(Boolean) : results.every(Boolean);
  };
  const { related, relatedSchemas } = await relatedForRows(ctx.runner!, page, fields, visible);
  // A computed property hidden from the runner reads as empty as well (#894).
  const hidden = await hiddenFieldsFor(ctx.runner!, page, fields);
  const computed = visible.map((r) => {
    const row: Row = r;
    return { row, cells: stripCells(computedCells(row, fields, related, relatedSchemas), hidden) };
  });
  const filter = conditionGroupSchema.parse(c.filter || {});
  let found = computed.filter((r) => test(r.cells, filter));
  const sort = c.sort;
  if (z.util.isObject(sort)) {
    const f = fields.find((x) => x.id === sort.field);
    const dir = sort.direction === "desc" ? -1 : 1;
    if (f)
      found = found.sort((a, b) => {
        const x = a.cells[f.id],
          y = b.cells[f.id];
        // Empty values last in both directions, as in a view.
        if (sortsEmpty(x) || sortsEmpty(y)) return Number(sortsEmpty(x)) - Number(sortsEmpty(y));
        if (isNumericCell(x) && isNumericCell(y)) return (x - y) * dir;
        return cellText(x).localeCompare(cellText(y)) * dir;
      });
  }
  const records = [];
  for (const r of found.slice(0, Math.min(100, Number(c.limit || 10)))) records.push(await recordValue(ctx.runner, r.row.id));
  return { port: "out", output: { records, first: records[0] ?? null, count: found.length } };
};
