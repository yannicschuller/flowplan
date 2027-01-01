import assert from "node:assert/strict";
import { test } from "node:test";
import { nodeSummary, type Workspace } from "../components/workflow/model";
import type { DisplayContext } from "../lib/workflows/placeholders";
import type { WorkflowNode } from "../lib/workflows/graph";

// The line under a step's name on the workflow canvas quotes a page's title in
// the quotation marks of the interface's language.
const DB = "11111111-1111-4111-8111-111111111111";
const ws = { pages: [{ id: DB, title: "Launch tasks", kind: "database", space_id: "s", parent_id: null }], spaces: [], fields: new Map() } as unknown as Workspace;
const ctx = { locale: "en", labels: new Map(), timeZone: "UTC" } as unknown as DisplayContext;
const line = (type: string, config: Record<string, unknown>, english: boolean) =>
  nodeSummary({ id: "n_1", type, typeVersion: 1, label: "", note: "", position: { x: 0, y: 0 }, disabled: false, config } as WorkflowNode, ws, ctx, (de, en) => (english ? (en ?? de) : de));

test("a step's line quotes the database in the language's own quotation marks", () => {
  assert.equal(line("action.record.find", { database: DB }, true), "“Launch tasks”");
  assert.equal(line("action.record.find", { database: DB }, false), "„Launch tasks“");
  assert.equal(line("action.flowlet.run", { action: "add", database: DB }, true), "add · “Launch tasks”");
  assert.equal(line("action.flowlet.run", { action: "add" }, true), "add");
});

test("an hourly schedule's line names the gap and the minute (#2119)", () => {
  assert.equal(line("trigger.schedule", { freq: "hourly" }, true), "hourly at minute 00");
  assert.equal(line("trigger.schedule", { freq: "hourly", interval: 3, minute: 5 }, true), "every 3 hours at minute 05");
  assert.equal(line("trigger.schedule", { freq: "hourly", interval: 3, minute: 5 }, false), "alle 3 Stunden zur Minute 05");
});
