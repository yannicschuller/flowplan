// The immediate part (docs/specs/workflows.md §2): what a graph reaches
// from a record trigger through nodes that can run inline runs right away,
// inside the transaction of the write – the database rules entirely (each
// is a small graph, automationToGraph), workflows up to their first other
// node, where a run is created and its next step queued (the rest runs in
// the background, modules/workflows/engine.ts).
//
// Writes on the triggering record are collected and made in one update at
// the end; they cause no further rules or immediate parts (no loops).
import { z } from "zod";
import { errorMessage } from "@/modules/platform/error-message";
import { DEFAULT_LOCALE } from "@/modules/i18n/i18n";
import { eq, sql } from "drizzle-orm";
import { nowText, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { withRowActivity } from "@/modules/platform/row-activity-context";
import { cellText } from "@/modules/shared/cell-text";
import { computedCells } from "@/modules/database-model/database";
import { relatedForRows } from "@/modules/database-model/related-data";
import { standingRights, stripCells } from "@/modules/record-access/field-access";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { doneRule, type Automation } from "@/modules/database-model/database-settings-schema";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { userLocale } from "@/modules/platform/user-locale";
import { recordStatusChange } from "./status-log";
import { nodeSpec, runsInline, skipPort } from "./catalog";
import { nodeMap, outgoing, type WorkflowGraph, type WorkflowNode } from "./graph";
import { automationToGraph } from "./legacy";
import { registeredNodeImpls } from "./node-registry";
import { applyTemplateOnce } from "./apply-template-once";
import type { InlineBatch, NodeRun } from "./nodes/types";
import type { RecordEventKind } from "./hooks";
import type { RenderScope } from "./placeholders";
import type { TaskRun } from "./automation-task";

type Cells = Row["cells"];
const text = (v: Cells[string]) => (v === true || v === false ? String(v) : cellText(v));

function ruleTriggered(a: Automation, event: RecordEventKind, before: Cells | null, after: Cells, fields: Field[]) {
  const t = a.trigger;
  if (t.type === "created") return event === "created" || event === "form";
  if (t.type === "form") return event === "form";
  if (t.type === "overdue") return event === "overdue";
  // SLA at risk / missed (#1264): modules/sla/sla-server.ts names the rule (`only`).
  if (t.type === "sla") return event === "sla";
  if (event === "sla") return false;
  if (t.type === "schedule") return false;
  if (event !== "updated" || !before) return false;
  const field = fields.find((f) => f.id === t.field);
  if (!field || text(before[field.id]) === text(after[field.id])) return false;
  return !t.to || text(after[field.id]) === t.to;
}

// A node of the immediate part failed (the workflow's run records it).
export class InlineFailure<Cause = unknown> extends Error {
  constructor(readonly node: WorkflowNode, readonly error: Cause, readonly via: string) {
    super(errorMessage(error) || "Unknown error");
  }
}
type Walk = {
  graph: WorkflowGraph;
  base: Omit<NodeRun, "node" | "config" | "graph" | "iteration" | "attempt">;
  values: RenderScope["values"];
  // A node that cannot run inline: queued (workflows), or an error (rules never have one).
  queue?: (node: WorkflowNode, viaNode: string) => void;
  // Each node that ran (workflows record them as steps).
  record?: (node: WorkflowNode, port: string, output: RenderScope["values"][string], viaNode: string) => void;
};
// Runs the nodes behind `fromNode`'s port, depth first in edge order (the
// rules' actions run in their order).
async function walk(w: Walk, fromNode: string, port: string): Promise<{ stopped?: { result: string; message: string } }> {
  const nodes = nodeMap(w.graph);
  for (const edge of outgoing(w.graph, fromNode, port)) {
    const node = nodes.get(edge.to.node);
    if (!node) continue;
    if (!runsInline(node)) {
      w.queue?.(node, fromNode);
      continue;
    }
    if (node.disabled) {
      w.record?.(node, skipPort(node.type), {}, fromNode);
      const r = await walk(w, node.id, skipPort(node.type));
      if (r.stopped) return r;
      continue;
    }
    const spec = nodeSpec(node.type)!;
    let result;
    try {
      const config = spec.config.parse(node.config);
      if (!z.util.isObject(config)) throw new TypeError("Invalid workflow node settings");
      const ctx: NodeRun = { ...w.base, graph: w.graph, node, config, iteration: "", attempt: 0 };
      result = await registeredNodeImpls()[node.type](ctx);
    } catch (error) {
      if (error instanceof InlineFailure) throw error;
      throw new InlineFailure(node, error, fromNode);
    }
    if ("stop" in result) {
      w.record?.(node, "", result.output ?? { message: result.message }, fromNode);
      return { stopped: { result: result.stop, message: result.message } };
    }
    // Inline nodes never wait or loop.
    if (!("port" in result)) throw new InlineFailure(node, new Error("Dieser Knoten kann nicht im Sofortteil laufen."), fromNode);
    w.values[node.id] = result.output;
    w.record?.(node, result.port, result.output, fromNode);
    const r = await walk(w, node.id, result.port);
    if (r.stopped) return r;
  }
  return {};
}

// Loads the record and makes the batch the immediate part writes into.
// `reader`: whose rights the rollups are worked out with (the rules' actor).
async function batchFor(page: Page, rowId: string, reader: Identity | null = null): Promise<InlineBatch | null> {
  // raw: the whole record row goes to computedCells (database-model).
  const raw = await one<Omit<Row, "cells"> & { cells: string }>("SELECT * FROM rows WHERE id=? AND page_id=?", rowId, page.id);
  if (!raw) return null;
  const row: Row = { ...raw, cells: JSON.parse(raw.cells) };
  const [db] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1);
  const fields: Field[] = JSON.parse(db!.fields);
  // Rollups with the linked records the reader may read (#1726).
  const linked = reader ? await relatedForRows(reader, page, fields, [row]) : null;
  return { databasePage: page, rowId, fields, row: { id: row.id, created_by: row.created_by || null, cells: row.cells }, stored: row, cells: computedCells(row, fields, linked?.related, linked?.relatedSchemas), patch: {}, setBy: {}, templates: [] };
}
// The collected writes: one update, the status history, then the templates
// (they see the values just set).
async function flush(batch: InlineBatch, actor: Identity | null) {
  if (Object.keys(batch.patch).length) {
    const settings = await databaseSettings(batch.databasePage.id);
    // The record's activity names the rule or workflow (#1091).
    const write = async () =>
      await orm
        .update(rowsTable)
        .set({ cells: JSON.stringify({ ...batch.row.cells, ...batch.patch }), version: sql`${rowsTable.version}+1`, updated_at: nowText() })
        .where(eq(rowsTable.id, batch.rowId));
    if (batch.via) await withRowActivity({ k: "automation", name: batch.via.name }, write, batch.via.by ?? actor?.id ?? null);
    else await write();
    // Who set the done rule's field counts (a rule's creator, a workflow's runner).
    const status = doneRule(batch.fields, settings)?.field.id;
    const by = status && status in batch.setBy ? batch.setBy[status] : null;
    await recordStatusChange(batch.databasePage.id, batch.rowId, batch.fields, settings, batch.row.cells, { ...batch.row.cells, ...batch.patch }, by);
  }
  for (const t of batch.templates) await applyTemplateOnce(batch.databasePage, batch.rowId, t.key, t.label, t.template, t.mode, actor, batch.fields, t.by, t.locked);
}

const scopeOf = (values: RenderScope["values"], timeZone: string, locale: RenderScope["locale"]): RenderScope => ({
  values,
  timeZone,
  locale,
});
const zonedToday = (timeZone: string, at: number) => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
  } catch {
    return new Date(at).toISOString().slice(0, 10);
  }
};
// $today: the day of `at` (a run's start, modules/workflows/engine.ts) in the
// time zone; $now is always the current moment.
export const builtins = (timeZone: string, at = Date.now()) => ({ $today: zonedToday(timeZone, at), $now: new Date().toISOString() });

// The record as each rule's person may read it, and what they may not
// change, by person: a rule never shows or changes more than whoever set it
// up could themselves, whoever triggers it.
function ruleRights(batch: InlineBatch, actor: Identity | null) {
  const known = new Map<string, NonNullable<NonNullable<NodeRun["legacy"]>["rights"]>>();
  return async (userId: string | null) => {
    let rights = known.get(userId || "");
    if (!rights) {
      const { person, hidden, locked } = await standingRights(userId, batch.databasePage, batch.fields);
      // Values worked out from linked records: from those this person reads.
      let cells = batch.cells;
      if (person && person.id !== actor?.id) {
        const linked = await relatedForRows(person, batch.databasePage, batch.fields, [batch.stored]);
        cells = computedCells(batch.stored, batch.fields, linked.related, linked.relatedSchemas);
      }
      rights = { cells: stripCells(cells, hidden, batch.fields), hidden, locked };
      known.set(userId || "", rights);
    }
    return rights;
  };
}
// Whether a rule asks about a property its person may not read.
const asksHidden = (a: Automation, hidden: Set<string>) => ("field" in a.trigger && hidden.has(a.trigger.field)) || a.conditions.some((c) => hidden.has(c.field));

// Each matching database rule runs as a graph. Their writes share one batch.
export async function runRuleAutomations(input: { page: Page; rowId: string; actor: Identity | null; event: RecordEventKind; before?: Cells | null; only?: string }) {
  const settings = await databaseSettings(input.page.id);
  const automations = (settings.automations || []).filter((a) => a.enabled && (!input.only || a.id === input.only) && !a.workflow);
  // Rules with "Aufgabe erstellen" that fired: their tasks run after the
  // batch (below), handed back to the caller, which runs them through
  // ./automation-task.ts right after this returns (./automations.ts).
  const tasks: TaskRun[] = [];
  if (!automations.length) return { fired: 0, tasks };
  const batch = await batchFor(input.page, input.rowId, input.actor);
  if (!batch) return { fired: 0, tasks };
  let fired = 0;
  const rightsOf = ruleRights(batch, input.actor);
  for (const a of automations) {
    if (!ruleTriggered(a, input.event, input.before ?? null, batch.row.cells, batch.fields)) continue;
    const rights = await rightsOf(a.createdBy || null);
    if (asksHidden(a, rights.hidden)) continue;
    const record = { id: batch.rowId, database: { id: input.page.id }, fields: rights.cells };
    const graph = automationToGraph(a, input.page.id, batch.fields);
    const trigger = graph.nodes[0];
    // A change: what the record had before, so that "notify the people of
    // the property" reaches only those it added (#535, ./nodes/notify.ts).
    const change =
      input.event === "updated" && input.before
        ? { before: stripCells(input.before, rights.hidden, batch.fields), changed: batch.fields.map((f) => f.id).filter((k) => !rights.hidden.has(k) && text(input.before![k]) !== text(batch.row.cells[k])) }
        : {};
    const values = { [trigger.id]: { record, ...change }, $trigger: { record }, ...builtins("UTC") };
    // A rule that does not get past its conditions did not fire.
    let passed = !a.conditions.length;
    const w: Walk = {
      graph,
      values,
      base: {
        // Dates in the language of whoever triggered it, else the rule's creator (as runs, ./engine.ts).
        scope: scopeOf(values, "UTC", await runnerLocale(input.actor?.id || a.createdBy)),
        runner: input.actor,
        actor: input.actor,
        run: { id: "", pageId: input.page.id, workspaceId: input.page.workspace_id, mode: "live", depth: 0, triggerNodeId: trigger.id },
        workflowPage: null,
        trigger: { pageId: input.page.id, rowId: input.rowId },
        inline: batch,
        legacy: { ruleId: a.id, ruleName: a.name, createdBy: a.createdBy || null, created: { n: 0, ids: [] }, rights },
        warn: () => {},
      },
      record: (node, port) => {
        if (node.type === "logic.if" && port === "true") passed = true;
      },
    };
    try {
      await walk(w, trigger.id, "out");
    } catch (error) {
      // The rules fail as before: with the original error.
      throw error instanceof InlineFailure ? error.error : error;
    }
    if (passed) fired++;
    if (passed && a.actions.some((x) => x.type === "task")) tasks.push({ rule: a, page: input.page, fields: batch.fields, rowId: batch.rowId, actor: input.actor });
  }
  await flush(batch, input.actor);
  // The tasks run in the caller right after this returns, after the values
  // and templates above: a template for an empty document still finds it
  // empty, the task's text sees the values just set.
  return { fired, tasks };
}

// A scheduled rule's slot: its graph run once for its creator (the old
// processScheduledAutomations for one rule). The new records' ids.
export async function runScheduledRule(a: Automation, page: Page, who: Identity, slot: { date: string; key: string }, created: { n: number; ids: string[] }) {
  const graph = automationToGraph(a, page.id);
  const trigger = graph.nodes[0];
  const output = { slot: { date: slot.date, time: slot.key.slice(11), key: slot.key } };
  const values = { [trigger.id]: output, $trigger: output, ...builtins("UTC") };
  const before = created.ids.length;
  // Created records run through the rules of their database like before.
  const w: Walk = {
    graph,
    values,
    base: {
      scope: scopeOf(values, graph.settings.timeZone || "UTC", await runnerLocale(who.id)),
      runner: who,
      actor: who,
      run: { id: "", pageId: page.id, workspaceId: page.workspace_id, mode: "live", depth: 0, triggerNodeId: trigger.id },
      workflowPage: null,
      trigger: { pageId: page.id, rowId: null },
      legacy: { ruleId: a.id, ruleName: a.name, createdBy: a.createdBy || null, created },
      warn: () => {},
    },
  };
  // action.record.create is not inline elsewhere; for the rules it is their own direct write.
  const nodes = nodeMap(graph);
  let current = trigger.id;
  for (;;) {
    const edge = outgoing(graph, current, "out")[0];
    const node = edge && nodes.get(edge.to.node);
    if (!node) break;
    const config = nodeSpec(node.type)!.config.parse(node.config);
    if (!z.util.isObject(config)) throw new TypeError("Invalid workflow node settings");
    const ctx: NodeRun = { ...w.base, graph, node, config, iteration: "", attempt: 0 };
    try {
      await registeredNodeImpls()[node.type](ctx);
    } catch (error) {
      throw error instanceof InlineFailure ? error.error : error;
    }
    current = node.id;
  }
  return created.ids.slice(before);
}

// The walk of a workflow's immediate part (used by the engine): returns
// what ran and what was queued.
export async function walkInline(input: {
  graph: WorkflowGraph;
  triggerNode: WorkflowNode;
  triggerValue: unknown;
  values: RenderScope["values"];
  base: Walk["base"];
  batch: InlineBatch;
}) {
  const ran: { node: WorkflowNode; port: string; output: RenderScope["values"][string]; via: string }[] = [];
  const queued: { node: WorkflowNode; via: string }[] = [];
  let failure: InlineFailure | null = null;
  let stopped: { result: string; message: string } | undefined;
  try {
    const r = await walk(
      {
        graph: input.graph,
        values: input.values,
        base: input.base,
        queue: (node, via) => queued.push({ node, via }),
        record: (node, port, output, via) => ran.push({ node, port, output, via }),
      },
      input.triggerNode.id,
      "out",
    );
    stopped = r.stopped;
  } catch (error) {
    if (!(error instanceof InlineFailure)) throw error;
    failure = error;
  }
  return { ran, queued, stopped, failure };
}
export { flush as flushInline, batchFor as inlineBatch };
export const runnerLocale = async (userId: string | null | undefined) => (userId ? await userLocale(userId) : DEFAULT_LOCALE);
