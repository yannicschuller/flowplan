// What a node's execution gets and gives (modules/workflows/engine.ts and
// modules/workflows/inline.ts call the implementations in this folder).
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import type { ApplyMode } from "@/modules/database-model/record-placeholders";
import type { WorkflowGraph, WorkflowNode } from "../graph";
import type { RenderScope } from "../placeholders";

// What the sample data of a trigger holds for a text (the test dialog's
// "Beispiel", modules/workflows/nodes/triggers.ts sampleOutput): an id from it
// names no real page or record, so a step aiming there says what to pick
// instead of "not found" (#849).
export const SAMPLE_TEXT = "…";
export const SAMPLE_PAGE = "Die Beispieldaten des Auslösers nennen keine echte Seite. Wähle unter „Daten des Auslösers“ eine Seite oder das letzte echte Ereignis.";
export const SAMPLE_RECORD = "Die Beispieldaten des Auslösers nennen keinen echten Eintrag. Wähle unter „Daten des Auslösers“ einen Eintrag oder das letzte echte Ereignis.";

export type ErrorKind = "transient" | "permission" | "validation" | "limit" | "external";
export class StepError extends Error {
  constructor(message: string, readonly kind: ErrorKind = "validation", readonly retryAfterMs?: number) {
    super(message);
  }
}

// The immediate part (modules/workflows/inline.ts): writes on the triggering
// record are collected and made in one update at the end, as the
// database rules always did.
export type InlineBatch = {
  databasePage: Page;
  rowId: string;
  fields: Field[];
  // The record as stored when the event happened, and its computed cells.
  row: { id: string; created_by: string | null; cells: Row["cells"] };
  // The whole stored record, to work its cells out for another reader.
  stored: Row;
  cells: Row["cells"];
  patch: Row["cells"];
  // Who set each patched field, for the status log (schema 96): a rule's
  // creator, a workflow's runner; null for nobody.
  setBy: Record<string, string | null>;
  templates: { key: string; template: string; mode: ApplyMode; label: string; by: string | null; locked: Set<string> }[];
  // The rule or workflow that set the values first, for the record's
  // activity (#1091): "Automation „name“", acting as its owner.
  via?: { name: string; by: string | null };
};

export type NodeRun = {
  graph: WorkflowGraph;
  node: WorkflowNode;
  config: WorkflowNode["config"];
  scope: RenderScope;
  // Who the run acts as; null only for database rules acting "for the database".
  runner: Identity | null;
  // Who caused the event (the person who changed the record …).
  actor: Identity | null;
  run: { id: string; pageId: string; workspaceId: string; mode: "live" | "test" | "dry"; depth: number; triggerNodeId: string };
  workflowPage: Page | null;
  // The triggering page and record, the default of "on the triggering record".
  trigger: { pageId: string | null; rowId: string | null };
  inline?: InlineBatch;
  // A database rule (not a workflow): its exact old behaviour; `created`
  // counts the records scheduled rules made in this round (their order).
  // `rights`: the record as the rule's person may read it, and the
  // properties they may not change (modules/record-access/field-access.ts standingRights);
  // scheduled rules have no record and run as that person.
  legacy?: { ruleId: string; ruleName: string; createdBy: string | null; created: { n: number; ids: string[] }; rights?: { cells: Row["cells"]; hidden: Set<string>; locked: Set<string> } };
  warn: (message: string) => void;
  attempt: number;
  iteration: string;
  // The step (absent in the immediate part) and what it stored while it
  // waited (a wait's target, an approval) – set when it is taken up again.
  stepId?: string;
  resume?: unknown;
  // Test runs: how a dry run treats approvals (§10.3); `offline`: a dry
  // run that sends nothing anywhere (MCP, modules/workflows/mcp-tools.ts).
  options?: { approval?: "approved" | "rejected"; offline?: boolean };
};
export type NodeResult =
  | { port: string; output: unknown }
  | { stop: "succeeded" | "failed"; message: string; output?: unknown }
  // The step waits until `until` (a wait, an approval): no worker holds it.
  | { wait: number; state: unknown }
  // logic.foreach: the items its body runs for (modules/workflows/loops.ts).
  | { loop: unknown[]; warning?: string };
export type NodeImpl = (ctx: NodeRun) => Promise<NodeResult>;
export const dryRun = (ctx: NodeRun) => ctx.run.mode === "dry";
// A dry run that must not reach outside Flowplan at all (see options).
export const offlineRun = (ctx: NodeRun) => dryRun(ctx) && !!ctx.options?.offline;
// A waiting step nobody takes up by time (a For-each, an approval without a deadline).
export const FAR = 8_000_000_000_000_000;
