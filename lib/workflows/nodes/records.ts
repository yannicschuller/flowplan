// Record actions (docs/specs/workflows.md §6.2): create, update, find,
// apply a template. Outside the immediate part every write goes through
// command() as the person the run runs as – rights, locks, property rules,
// versions, webhooks and the immediate parts of other rules apply as for a
// click in the browser. In the immediate part (and for the database rules)
// writes on the triggering record are collected (lib/workflows/inline.ts).
import { all, id, one, run, nowText } from "../../db";
import { withRowActivity } from "../../row-activity-context";
import { requirePage } from "../../permissions";
import { flushRelationChanges } from "../../relation-sync";
import { assertRowAccess, visibleRows } from "../../row-access";
import { assertFieldsWritable, hiddenFieldsFor, ruledFields, stripCells, unwritableFieldIds } from "../../field-access";
import { isEncryptedPage } from "../../e2ee-server";
import { behindJournalPin } from "../runner";
import { computedCells, sortsEmpty } from "../../database";
import { relatedForRows } from "../../related-data";
import { matches } from "../../database-filters";
import { isFormattedText } from "../../inline-markdown";
import { cellText } from "../../cell-text";
import { replaceRowDocument, type RowTemplate } from "../../row-documents";
import { applyTemplate, auditApply, fillNewRecord } from "../../record-template-apply";
import { recordStatusChange } from "../../automations";
import { databaseSettings } from "../../database-settings";
import type { Field, Identity, Page, Row } from "../../types";
import type { WorkflowCondition, WorkflowConditionGroup } from "../catalog";
import { conditionCount, conditionFilter } from "../conditions";
import { hasPlaceholders, isEmpty, renderText, renderValue } from "../placeholders";
import { replyConfig, replyRecipients, requesterAddresses, REPLY_NO_REQUESTER, REPLY_OFF, REPLY_UNKNOWN } from "../../requester-mail";
import { coerceToField } from "../values";
import { dateOnly } from "../../date-values";
import { personCell, personIds } from "../../person-values";
import { databaseFields, recordValue, refId } from "./data";
import { dryRun, SAMPLE_RECORD, SAMPLE_TEXT, StepError, type NodeImpl, type NodeRun } from "./types";
import { withDefaults } from "../../field-defaults";
import { clearedRequired, requiredMessage, withoutHiddenRules } from "../../field-required";

type Cells = Record<string, unknown>;
const today = () => new Date().toISOString().slice(0, 10);

// The special values of the database rules, valid in workflows too.
function specialValue(v: unknown, field: Field, ctx: NodeRun, createdBy: string | null): { value: unknown } | null {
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
function cellValue(raw: unknown, field: Field, ctx: NodeRun, createdBy: string | null): unknown {
  const special = specialValue(raw, field, ctx, createdBy);
  if (special) return special.value;
  if (ctx.legacy && !(typeof raw === "string" && hasPlaceholders(raw))) return raw;
  if (typeof raw === "string") {
    if (!hasPlaceholders(raw) && ["text", "url", "email", "phone"].includes(field.type)) return raw.replace(/\\\{\{/g, "{{").replace(/\\\\/g, "\\");
    try {
      return coerceToField(renderValue(raw, ctx.scope), field, ctx.scope.locale, ctx.scope.timeZone);
    } catch (e) {
      throw new StepError((e as Error).message, "validation");
    }
  }
  try {
    // A list (relations, people, options): its text elements are rendered
    // too (#1342), a list rendered from one element joins the others, an
    // element that renders empty is left out.
    if (Array.isArray(raw)) raw = renderList(raw, ctx);
    return raw === null || typeof raw === "boolean" || typeof raw === "number" || Array.isArray(raw) ? coerceToField(raw, field, ctx.scope.locale, ctx.scope.timeZone) : raw;
  } catch (e) {
    throw new StepError((e as Error).message, "validation");
  }
}
function renderList(raw: unknown[], ctx: NodeRun): unknown[] {
  return raw.flatMap((item) => {
    if (typeof item !== "string" || !hasPlaceholders(item)) return [item];
    const value = renderValue(item, ctx.scope);
    if (value === null || value === undefined || value === "") return [];
    return Array.isArray(value) ? value : [value];
  });
}
async function cellsFor(values: Record<string, unknown>, fields: Field[], ctx: NodeRun, createdBy: string | null) {
  const out: Cells = {};
  for (const [fieldId, raw] of Object.entries(values || {})) {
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

export async function databasePage(ctx: NodeRun, databaseId: string, write: boolean): Promise<Page> {
  if (!ctx.runner) throw new StepError("Keine ausführende Person.", "permission");
  const page = await requirePage(ctx.runner, databaseId, write).catch((e) => {
    throw new StepError((e as Error).message, (e as { status?: number }).status === 404 ? "validation" : "permission");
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
// The record and field rules of row.update (lib/row-access.ts,
// lib/field-access.ts), checked by the node itself: a dry run never reaches
// the command, and the immediate part writes past it. A record hidden from
// the runner is "not found", as in test and live runs.
export async function requireRecordWrite(ctx: NodeRun, page: Page, rowId: string, fields: Field[], keys: string[]) {
  const access = await one<{ id: string; access: string; created_by: string | null }>("SELECT id,access,created_by FROM rows WHERE id=? AND page_id=?", rowId, page.id);
  if (!access) throw new StepError("Den Eintrag gibt es nicht (mehr).", "validation");
  try {
    await assertRowAccess(ctx.runner!, page, access, true);
    await assertFieldsWritable(ctx.runner!, page, fields, keys);
  } catch (e) {
    throw new StepError((e as Error).message, (e as { status?: number }).status === 404 ? "validation" : "permission");
  }
}
// The record a node acts on: the triggering one, or a placeholder/id.
export async function targetRecord(ctx: NodeRun, ref: unknown) {
  const raw = typeof ref === "string" && ref.trim() ? renderValue(ref, ctx.scope) : null;
  const rowId = raw === null ? ctx.trigger.rowId : refId(raw);
  if (!rowId) throw new StepError(raw === null ? "Kein auslösender Eintrag." : "Kein Eintrag angegeben.", "validation");
  if (rowId === SAMPLE_TEXT) throw new StepError(SAMPLE_RECORD, "validation");
  const row = await one<{ id: string; page_id: string; version: number; cells: string; created_by: string | null }>("SELECT id,page_id,version,cells,created_by FROM rows WHERE id=?", rowId);
  if (!row) throw new StepError("Den Eintrag gibt es nicht (mehr).", "validation");
  return row;
}
// Who a write on the triggering record counts as in the status log.
const setter = (ctx: NodeRun) => (ctx.legacy ? ctx.legacy.createdBy : ctx.runner?.id ?? null);
const isTriggerRecord = (ctx: NodeRun, ref: unknown) => !(typeof ref === "string" && ref.trim()) && !!ctx.inline && ctx.inline.rowId === ctx.trigger.rowId;

export const recordUpdate: NodeImpl = async (ctx) => {
  const c = ctx.config as { record?: string; values: Record<string, unknown>; onlyEmpty?: boolean };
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
    // Rules on properties hidden from the rule's or workflow's person do not
    // count for what it changes (#1953).
    const ruled = ctx.legacy ? withoutHiddenRules(batch.fields, ctx.legacy.rights?.hidden ?? new Set()) : await ruledFields(ctx.runner, batch.databasePage, batch.fields);
    const cleared = clearedRequired(ruled, values, { ...batch.row.cells, ...batch.patch });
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
  const current = JSON.parse(row.cells) as Cells;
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

// lib/api.ts is loaded lazily: it imports nearly everything, and this
// module is reached from low-level ones (lib/automations.ts) – a static
// import would make an import cycle that breaks module initialisation. The
// promise starts now, so inside a transaction it is long resolved.
const api = import("../../api");
// A command as the run's person, inside the step's transaction.
export async function asCommand(ctx: NodeRun, body: Record<string, unknown>) {
  if (!ctx.runner) throw new StepError("Keine ausführende Person.", "permission");
  try {
    const result = await (await api).command(ctx.runner, body, true);
    // The command runs inside the step's transaction, which mirrors two-way
    // relations only at its commit. Mirrored here, with the runner's rights
    // (#1342): the other database's record is changed as by the runner, and
    // a runner who may not write there is refused.
    await flushRelationChanges(ctx.runner);
    return result;
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 403 || status === 423) throw new StepError((e as Error).message, "permission");
    if (status && status < 500) throw new StepError((e as Error).message, "validation");
    throw e;
  }
}

export const recordCreate: NodeImpl = async (ctx) => {
  const c = ctx.config as { database: string; values: Record<string, unknown>; template?: string };
  // A scheduled database rule: its old way, for its creator (lib/automations.ts).
  if (ctx.legacy) return await legacyCreate(ctx);
  const page = await databasePage(ctx, c.database, true);
  const fields = await databaseFields(page.id);
  const cells = await cellsFor(c.values, fields, ctx, ctx.runner?.id ?? null);
  if (dryRun(ctx)) return { port: "out", output: { wouldCreate: { database: page.id, cells, template: c.template || null } } };
  const created = (await asCommand(ctx, { action: "row.create", pageId: page.id, cells, ...(c.template ? { templateId: c.template } : {}), timeZone: ctx.scope.timeZone })) as { id: string };
  return { port: "out", output: { record: await recordValue(ctx.runner, created.id) } };
};

// The scheduled rules' record (processScheduledAutomations, unchanged):
// template + fixed values + relative dates, as the rule's creator.
async function legacyCreate(ctx: NodeRun): Promise<{ port: string; output: unknown }> {
  const c = ctx.config as { database: string; values: Record<string, unknown>; template?: string };
  const who = ctx.runner!;
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", c.database))!;
  const template = c.template ? await one<RowTemplate>("SELECT * FROM row_templates WHERE id=? AND page_id=?", c.template, c.database) : undefined;
  const cells: Cells = { ...(template ? JSON.parse(template.cells) : {}) };
  const fields = await databaseFields(c.database);
  for (const [fieldId, raw] of Object.entries(c.values || {})) cells[fieldId] = typeof raw === "string" && hasPlaceholders(raw) ? renderValue(raw, ctx.scope) : raw;
  // Only what they may change now, as with row.create.
  for (const fieldId of await unwritableFieldIds(who, page, fields)) delete cells[fieldId];
  const rid = id();
  await run(
    "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)",
    rid,
    c.database,
    // Properties without a value get their default (#411), as with row.create.
    JSON.stringify(withDefaults(await ruledFields(who, page, fields), cells, { creator: who.id, timeZone: ctx.scope.timeZone })),
    Date.now() + (ctx.legacy?.created.n ?? 0),
    who.id,
    who.id,
  );
  if (template?.html) await replaceRowDocument(rid, await fillNewRecord({ page, rowId: rid, template, actor: who, zone: ctx.scope.timeZone }), who.id);
  if (ctx.legacy) {
    ctx.legacy.created.n++;
    ctx.legacy.created.ids.push(rid);
  }
  return { port: "out", output: { record: { id: rid }, created: rid } };
}

export const recordTemplate: NodeImpl = async (ctx) => {
  const c = ctx.config as { record?: string; template: string; mode: "empty" | "append" };
  if (isTriggerRecord(ctx, c.record)) {
    const batch = ctx.inline!;
    if (!ctx.legacy && ctx.runner) await requireRecordWrite(ctx, batch.databasePage, batch.rowId, batch.fields, []);
    const locked = ctx.legacy ? ctx.legacy.rights?.locked : ctx.runner ? await unwritableFieldIds(ctx.runner, batch.databasePage, batch.fields) : undefined;
    batch.templates.push({
      locked: locked ?? new Set(),
      key: ctx.legacy ? ctx.legacy.ruleId : `wf:${ctx.run.pageId}:${ctx.node.id}`,
      template: c.template,
      mode: c.mode,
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
  const fresh = await run(
    "INSERT INTO automation_runs(automation_id,row_id,key,at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
    `wf:${ctx.run.pageId}:${ctx.node.id}`,
    row.id,
    `template:${c.template}`,
    Date.now(),
  );
  if (fresh.changes) await asCommand(ctx, { action: "row.template.apply", pageId: page.id, rowId: row.id, templateId: c.template, mode: c.mode });
  return { port: "out", output: { record: await recordValue(ctx.runner, row.id) } };
};

// "Antwort an Anfragende" (#1092): the reply goes through comment.create
// with kind external_reply as the runner, so lib/requester-mail.ts checks
// the setting, the right to edit the record and read the requester
// property, the mail setup, mentions and the limits, and sends it the same
// way. A record without a requester address (made in the app) is skipped
// with a warning, as is one whose addresses never wrote in (only known
// addresses get replies, unless an owner allowed others). Nothing of the
// addresses goes into the output.
export const recordReply: NodeImpl = async (ctx) => {
  const c = ctx.config as { record?: string; message?: string };
  const text = renderText(c.message || "", ctx.scope).trim().slice(0, 5000);
  if (!text) throw new StepError("Die Antwort braucht einen Text.", "validation");
  const row = await targetRecord(ctx, c.record);
  const page = await databasePage(ctx, row.page_id, true);
  const fields = await databaseFields(page.id);
  const config = await replyConfig(page.id, fields);
  if (!config) throw new StepError(REPLY_OFF, "validation");
  await requireRecordWrite(ctx, page, row.id, fields, []);
  const requesters = requesterAddresses((JSON.parse(row.cells || "{}") as Cells)[config.field.id]);
  if (!requesters.length) {
    ctx.warn(REPLY_NO_REQUESTER);
    return { port: "out", output: { record: await recordValue(ctx.runner, row.id), sent: 0 } };
  }
  const count = (await replyRecipients(row, config.address, config.field.id, requesters)).allowed.length;
  if (!count) {
    ctx.warn(REPLY_UNKNOWN);
    return { port: "out", output: { record: await recordValue(ctx.runner, row.id), sent: 0 } };
  }
  if (dryRun(ctx)) return { port: "out", output: { wouldReply: { record: row.id, recipients: count, text } } };
  await asCommand(ctx, { action: "comment.create", pageId: page.id, rowId: row.id, body: text, kind: "external_reply" });
  return { port: "out", output: { record: await recordValue(ctx.runner, row.id), sent: count } };
};

// A template on the triggering record, once per rule (or node) and record:
// the rules' applyTemplateOnce, unchanged.
export async function applyTemplateOnce(page: Page, rowId: string, key: string, label: string, templateId: string, mode: "empty" | "append", actor: Identity | null, fields: Field[], by: string | null = null, locked: ReadonlySet<string> = new Set()) {
  const settings = await databaseSettings(page.id);
  const template = await one<RowTemplate>("SELECT * FROM row_templates WHERE id=? AND page_id=?", templateId, page.id);
  if (!template) return;
  const fresh = await run("INSERT INTO automation_runs(automation_id,row_id,key,at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING", key, rowId, `template:${templateId}`, Date.now());
  if (!fresh.changes) return;
  const raw = await one<Row & { cells: string }>("SELECT * FROM rows WHERE id=? AND page_id=?", rowId, page.id);
  if (!raw) return;
  const row: Row = { ...raw, cells: JSON.parse(raw.cells) };
  // Without the properties the rule's or workflow's person may not change.
  const applied = await applyTemplate({ page, row, template, actor, mode, keep: (field, value) => (locked.has(field.id) ? undefined : value) });
  if (Object.keys(applied.cells).length) {
    const next = { ...row.cells, ...applied.cells };
    // The record's activity names the rule or workflow (#1091).
    await withRowActivity({ k: "automation", name: label }, () => run("UPDATE rows SET cells=?,version=version+1,updated_at=? WHERE id=?", JSON.stringify(next), nowText(), row.id), by ?? actor?.id ?? null);
    await recordStatusChange(page.id, row.id, fields, settings, row.cells, next, by);
  }
  await auditApply(actor?.id || "system", row.id, template, `${label} · ${applied.document}`);
}

// Find: conditions on the database's properties (`left` names a property
// id), values with placeholders; only records the person may see.
export const recordFind: NodeImpl = async (ctx) => {
  const c = ctx.config as { database: string; filter: WorkflowConditionGroup; sort?: { field: string; direction: "asc" | "desc" }; limit: number };
  const page = await databasePage(ctx, c.database, false);
  const fields = await databaseFields(page.id);
  const raws = (await all<Row & { cells: string }>("SELECT * FROM rows WHERE page_id=?", page.id)).map((r) => ({ ...r, cells: JSON.parse(r.cells) as Cells }));
  const visible = await visibleRows(ctx.runner!, page, raws);
  const now = new Date();
  const test = (cells: Cells, g: WorkflowConditionGroup): boolean => {
    // A group without conditions restricts nothing, as in "If".
    const results = g.rules.filter((rule) => rule.kind !== "group" || conditionCount(rule)).map((rule) => {
      if (rule.kind === "group") return test(cells, rule);
      const cond = rule as WorkflowCondition;
      const field = fields.find((f) => f.id === cond.left.trim());
      if (!field) return false;
      return matches(cells, conditionFilter(cond, ctx.scope, ctx.scope.timeZone, field), field, now, isFormattedText(field, fields));
    });
    if (!results.length) return true;
    return g.join === "or" ? results.some(Boolean) : results.every(Boolean);
  };
  const { related, relatedSchemas } = await relatedForRows(ctx.runner!, page, fields, visible as unknown as Row[]);
  // A computed property hidden from the runner reads as empty as well (#894).
  const hidden = await hiddenFieldsFor(ctx.runner!, page, fields);
  const computed = visible.map((r) => {
    const row = r as unknown as Row;
    return { row, cells: stripCells(computedCells(row, fields, related, relatedSchemas), hidden) };
  });
  let found = computed.filter((r) => test(r.cells, c.filter || { kind: "group", join: "and", rules: [] }));
  if (c.sort) {
    const f = fields.find((x) => x.id === c.sort!.field);
    const dir = c.sort.direction === "desc" ? -1 : 1;
    if (f)
      found = found.sort((a, b) => {
        const x = a.cells[f.id],
          y = b.cells[f.id];
        // Empty values last in both directions, as in a view.
        if (sortsEmpty(x) || sortsEmpty(y)) return Number(sortsEmpty(x)) - Number(sortsEmpty(y));
        if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
        return cellText(x).localeCompare(cellText(y)) * dir;
      });
  }
  const records = [];
  for (const r of found.slice(0, Math.min(100, c.limit || 10))) records.push(await recordValue(ctx.runner, r.row.id));
  return { port: "out", output: { records, first: records[0] ?? null, count: found.length } };
};
