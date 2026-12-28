// The conditions of Find, If and Switch: several values, "between" and
// periods as the editor writes them, saved ones with a lone `value`, days in
// the workflow's time zone, groups without conditions, and the order of
// Find (empty values last).
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Field } from "../modules/shared/types";
import type { NodeRun } from "../modules/workflows/nodes/types";
import type { WorkflowCondition, WorkflowConditionGroup } from "../modules/workflows/catalog";
import type { FormContext } from "../modules/workflows/ui/config-form";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-conditions-"));
const { act, owner, makeDatabase, wid } = await import("./helpers/workflow-setup");
const { recordFind } = await import("../modules/workflows/nodes/records");
const { evaluateConditions, logicSwitch } = await import("../modules/workflows/nodes/logic");
const { withOperator } = await import("../modules/workflows/conditions");
const { switchCaseSchema } = await import("../modules/workflows/catalog");
const { ConfigForm } = await import("../modules/workflows/ui/config-form");

const fields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Waiting", "Closed"] },
  { id: "due", name: "Due", type: "date" },
  { id: "n", name: "Count", type: "number" },
];
const db = await makeDatabase("Tickets", fields);
for (const cells of [
  { title: "Undated", status: "Open", n: 1 },
  // 00:30 on 2 March in Berlin, still 1 March in UTC.
  { title: "Night", status: "Closed", due: "2026-03-01T23:30Z", n: 5 },
  { title: "Later", status: "Waiting", due: "2026-03-09", n: 9 },
])
  await act({ action: "row.create", pageId: db, cells });

type Config = NodeRun["config"];
type Values = NodeRun["scope"]["values"];
type Operator = WorkflowCondition["op"];
type More = Partial<Omit<WorkflowCondition, "kind" | "left" | "op">>;
const group = (rules: WorkflowConditionGroup["rules"], join: WorkflowConditionGroup["join"] = "and"): WorkflowConditionGroup => ({ kind: "group", join, rules });
const rule = (left: string, op: Operator, more: More = {}): WorkflowCondition => ({ kind: "condition", left, op, value: "", ...more });
const nodeOf = (type: string, config: Config): NodeRun["node"] => ({ id: "n_1", type, typeVersion: 1, label: "Node", note: "", position: { x: 0, y: 0 }, disabled: false, config });
const graphOf = (node: NodeRun["node"]): NodeRun["graph"] => ({ format: "flowplan.workflow", version: 1, settings: { timeZone: "Europe/Berlin", triggerOnOwnChanges: false, limits: {} }, nodes: [node], edges: [] });
const run = (config: Config, values: Values = {}): NodeRun => {
  const node = nodeOf("logic.if", config);
  return {
    graph: graphOf(node), node, config, scope: { values, timeZone: "Europe/Berlin", locale: "en" }, runner: owner, actor: owner,
    run: { id: "", pageId: db, workspaceId: wid, mode: "live", depth: 0, triggerNodeId: "" },
    workflowPage: null, trigger: { pageId: null, rowId: null }, warn: process.emitWarning, attempt: 0, iteration: "",
  };
};
const foundRecords = z.object({ output: z.object({ records: z.array(z.object({ title: z.string() })) }) });
const takenPort = z.object({ port: z.string() });
const find = async (filter: WorkflowConditionGroup, more: Config = {}, values: Values = {}) =>
  foundRecords.parse(await recordFind(run({ database: db, filter, limit: 10, ...more }, values))).output.records.map((r) => r.title);
const holds = (rules: WorkflowConditionGroup["rules"], values: Values = {}) => evaluateConditions(group(rules), run({}, values).scope, "Europe/Berlin");

test("any of / none of: several values, and a saved lone value", async () => {
  assert.deepEqual(await find(group([rule("status", "none_of", { values: ["Closed", "Open"] })])), ["Later"]);
  assert.deepEqual(await find(group([rule("status", "none_of", { value: "Closed" })])), ["Undated", "Later"]);
  assert.deepEqual(await find(group([rule("status", "any_of", { value: "Closed" })])), ["Night"]);
  assert.equal(await holds([rule("{{t.kind}}", "any_of", { value: "bug" })], { t: { kind: "Bug" } }), true);
  assert.equal(await holds([rule("{{t.kind}}", "none_of", { value: "bug" })], { t: { kind: "Bug" } }), false);
  assert.equal(await holds([rule("{{t.kind}}", "any_of", { values: ["{{t.other}}", ""] })], { t: { kind: "Bug", other: "bug" } }), true);
});

test("switch cases: several values and between", async () => {
  const kase = (id: string, op: Operator, more: More) => switchCaseSchema.parse({ id, op, ...more });
  const port = async (value: Config[string], cases: unknown[]) => await logicSwitch(run({ value: "{{t.v}}", cases }, { t: { v: value } }));
  const cases = [kase("a", "any_of", { values: ["bug", "crash"] }), kase("b", "between", { value: "5", to: "9" }), kase("c", "any_of", { value: "idea" })];
  assert.deepEqual(await port("Crash", cases), { port: "case:a", output: { case: "bug, crash" } });
  assert.equal(takenPort.parse(await port(7, cases)).port, "case:b");
  assert.equal(takenPort.parse(await port("idea", cases)).port, "case:c");
  assert.equal(takenPort.parse(await port("else", cases)).port, "default");
});

test("dates count for the day in the workflow's time zone", async () => {
  assert.deepEqual(await find(group([rule("due", "eq", { value: "2026-03-02" })])), ["Night"]);
  assert.deepEqual(await find(group([rule("due", "before", { value: "2026-03-02" })])), []);
  assert.deepEqual(await find(group([rule("due", "between", { value: "2026-03-02", to: "2026-03-03" })])), ["Night"]);
  // A point in time on the right is read the same way.
  assert.deepEqual(await find(group([rule("due", "eq", { value: "{{t.at}}" })]), {}, { t: { at: "2026-03-01T23:10:00.000Z" } }), ["Night"]);
  // The condition's own zone wins.
  assert.deepEqual(await find(group([rule("due", "eq", { value: "2026-03-01", timeZone: "UTC" })])), ["Night"]);
  const at = { t: { at: "2026-03-01T23:30:00Z", day: "2026-03-09" } };
  assert.equal(await holds([rule("{{t.at}}", "eq", { value: "2026-03-02" })], at), true);
  assert.equal(await holds([rule("{{t.at}}", "after", { value: "2026-03-01" })], at), true);
  assert.equal(await holds([rule("{{t.day}}", "eq", { value: "2026-03-09" })], at), true);
  const sw = await logicSwitch(run({ value: "{{t.at}}", cases: [{ id: "a", label: "", op: "eq", value: "2026-03-02" }] }, at));
  assert.equal(takenPort.parse(sw).port, "case:a");
});

test("find: a group without conditions restricts nothing, also in an or group", async () => {
  const empty = group([group([])]);
  assert.deepEqual(await find(group([rule("status", "eq", { value: "Open" }), empty], "or")), ["Undated"]);
  assert.equal((await find(empty)).length, 3);
});

test("find: empty values come last in both directions", async () => {
  const all = group([]);
  assert.deepEqual(await find(all, { sort: { field: "due", direction: "asc" }, limit: 1 }), ["Night"]);
  assert.deepEqual(await find(all, { sort: { field: "due", direction: "asc" } }), ["Night", "Later", "Undated"]);
  assert.deepEqual(await find(all, { sort: { field: "due", direction: "desc" } }), ["Later", "Night", "Undated"]);
});

test("another operator keeps the value where both have one", () => {
  const c = { op: "eq", value: "Closed", left: "status" };
  const several = withOperator(c, "none_of");
  assert.deepEqual(several, { op: "none_of", value: "", values: ["Closed"], left: "status" });
  assert.deepEqual(withOperator({ ...several, values: ["Closed", "Open"] }, "any_of").values, ["Closed", "Open"]);
  assert.deepEqual(withOperator(several, "neq"), { op: "neq", value: "Closed", left: "status" });
  assert.deepEqual(withOperator(c, "between"), { op: "between", value: "Closed", to: "", left: "status" });
  const period = withOperator(c, "in_relative");
  assert.deepEqual(period, { op: "in_relative", value: "today", left: "status" });
  assert.deepEqual(withOperator({ ...period, value: "past_days", days: 14 }, "not_in_relative"), { op: "not_in_relative", value: "past_days", days: 14, left: "status" });
  assert.deepEqual(withOperator(period, "eq"), { op: "eq", value: "", left: "status" });
});

test("the editor shows several values, the end of a range and the number of days", () => {
  const html = (type: string, config: Config) => {
    const node = nodeOf(type, config);
    const ws: FormContext["ws"] = { pages: [], spaces: [], members: [{ id: "u1", name: "Mara" }], fields: new Map() };
    const ctx: FormContext = { node, ws, databases: new Map([[db, { fields, templates: [], rows: [], views: [] }]]), picker: { graph: graphOf(node), nodeId: "n_1", ws, values: new Map() }, triggerDatabase: null, disabled: false };
    return renderToStaticMarkup(createElement(ConfigForm, { ctx, onChange: () => {} }));
  };
  const found = html("action.record.find", {
    database: db,
    filter: group([rule("status", "none_of", { value: "Closed" }), rule("n", "between", { value: "1", to: "777" }), rule("due", "in_relative", { value: "past_days", days: 14 })]),
    limit: 10,
  });
  assert.match(found, /<input type="checkbox"[^>]*checked=""[^>]*\/><span>Closed/);
  assert.match(found, /<input type="checkbox"\/><span>Waiting/);
  assert.match(found, /value="777"/);
  assert.match(found, /type="number"[^>]*value="14"/);
  assert.match(html("logic.if", { condition: group([rule("x", "any_of", { values: ["one", "two"] })]) }), /value="one".*value="two"/s);
  assert.match(html("logic.switch", { value: "x", cases: [{ id: "a", label: "", op: "between", value: "3", to: "888" }] }), /value="888"/);
});
