// The conditions of Find, If and Switch: several values, "between" and
// periods as the editor writes them, saved ones with a lone `value`, days in
// the workflow's time zone, groups without conditions, and the order of
// Find (empty values last).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Field } from "../lib/types";
import type { NodeRun } from "../lib/workflows/nodes/types";
import type { WorkflowConditionGroup } from "../lib/workflows/catalog";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-conditions-"));
const { act, owner, makeDatabase, wid } = await import("./helpers/workflow-setup");
const { recordFind } = await import("../lib/workflows/nodes/records");
const { evaluateConditions, logicSwitch } = await import("../lib/workflows/nodes/logic");
const { withOperator } = await import("../lib/workflows/conditions");
const { switchCaseSchema } = await import("../lib/workflows/catalog");
const { ConfigForm } = await import("../components/workflow/config-form");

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

type Rule = Record<string, unknown>;
const group = (rules: Rule[], join = "and") => ({ kind: "group", join, rules }) as unknown as WorkflowConditionGroup;
const rule = (left: string, op: string, more: Rule = {}): Rule => ({ kind: "condition", left, op, value: "", ...more });
const run = (config: Rule, values: Rule = {}) => ({ config, scope: { values, timeZone: "Europe/Berlin", locale: "en" }, runner: owner, actor: owner, run: { id: "", pageId: db, workspaceId: wid, mode: "live", depth: 0 } }) as unknown as NodeRun;
const find = async (filter: WorkflowConditionGroup, more: Rule = {}, values: Rule = {}) =>
  ((await recordFind(run({ database: db, filter, limit: 10, ...more }, values))) as { output: { records: { title: string }[] } }).output.records.map((r) => r.title);
const holds = (rules: Rule[], values: Rule = {}) => evaluateConditions(group(rules), run({}, values).scope, "Europe/Berlin");

test("any of / none of: several values, and a saved lone value", async () => {
  assert.deepEqual(await find(group([rule("status", "none_of", { values: ["Closed", "Open"] })])), ["Later"]);
  assert.deepEqual(await find(group([rule("status", "none_of", { value: "Closed" })])), ["Undated", "Later"]);
  assert.deepEqual(await find(group([rule("status", "any_of", { value: "Closed" })])), ["Night"]);
  assert.equal(await holds([rule("{{t.kind}}", "any_of", { value: "bug" })], { t: { kind: "Bug" } }), true);
  assert.equal(await holds([rule("{{t.kind}}", "none_of", { value: "bug" })], { t: { kind: "Bug" } }), false);
  assert.equal(await holds([rule("{{t.kind}}", "any_of", { values: ["{{t.other}}", ""] })], { t: { kind: "Bug", other: "bug" } }), true);
});

test("switch cases: several values and between", async () => {
  const kase = (id: string, op: string, more: Rule) => switchCaseSchema.parse({ id, op, ...more });
  const port = async (value: unknown, cases: unknown[]) => await logicSwitch(run({ value: "{{t.v}}", cases }, { t: { v: value } }));
  const cases = [kase("a", "any_of", { values: ["bug", "crash"] }), kase("b", "between", { value: "5", to: "9" }), kase("c", "any_of", { value: "idea" })];
  assert.deepEqual(await port("Crash", cases), { port: "case:a", output: { case: "bug, crash" } });
  assert.equal(((await port(7, cases)) as { port: string }).port, "case:b");
  assert.equal(((await port("idea", cases)) as { port: string }).port, "case:c");
  assert.equal(((await port("else", cases)) as { port: string }).port, "default");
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
  assert.equal((sw as { port: string }).port, "case:a");
});

test("find: a group without conditions restricts nothing, also in an or group", async () => {
  const empty = group([group([]) as unknown as Rule]);
  assert.deepEqual(await find(group([rule("status", "eq", { value: "Open" }), empty as unknown as Rule], "or")), ["Undated"]);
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
  assert.deepEqual(withOperator({ ...period, value: "last_week" }, "eq"), { op: "eq", value: "", left: "status" });
  // Moving dates (#1863) stay between comparisons and turn into periods.
  const today = withOperator(period, "eq");
  assert.deepEqual(today, { op: "eq", value: "@today", left: "status" });
  assert.deepEqual(withOperator(today, "before"), { op: "before", value: "@today", left: "status" });
  assert.deepEqual(withOperator(today, "in_relative"), period);
  assert.deepEqual(withOperator({ ...today, value: "@today-14" }, "in_relative"), { op: "in_relative", value: "past_days", days: 14, left: "status" });
  assert.deepEqual(withOperator({ ...period, value: "this_week" }, "between"), { op: "between", value: "@week_start", to: "@week_end", left: "status" });
  assert.deepEqual(withOperator(today, "any_of"), { op: "any_of", value: "", values: [], left: "status" });
});

test("moving dates: Find, If and Switch take today in the workflow's time zone", async (t) => {
  // 23:30 on 2 March in UTC, already 3 March in Berlin.
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-03-02T23:30:00Z") });
  assert.deepEqual(await find(group([rule("due", "before", { value: "@today" })])), ["Night"]);
  assert.deepEqual(await find(group([rule("due", "eq", { value: "@yesterday" })])), ["Night"]);
  assert.deepEqual(await find(group([rule("due", "on_or_after", { value: "@today+6" })])), ["Later"]);
  assert.deepEqual(await find(group([rule("due", "on_or_after", { value: "@today+7" })])), []);
  assert.deepEqual(await find(group([rule("due", "between", { value: "@week_start", to: "@week_end" })])), ["Night"]);
  // The condition's own zone wins: still 2 March in UTC, where Night is 1 March.
  assert.deepEqual(await find(group([rule("due", "eq", { value: "@today", timeZone: "UTC" })])), []);
  assert.equal(await holds([rule("{{t.day}}", "before", { value: "@today" })], { t: { day: "2026-03-02" } }), true);
  assert.equal(await holds([rule("{{t.day}}", "before", { value: "@today" })], { t: { day: "2026-03-03" } }), false);
  assert.equal(await holds([rule("{{t.day}}", "before", { value: "@someday" })], { t: { day: "2026-03-03" } }), false);
  // A text that happens to say so stays a text.
  assert.equal(await holds([rule("{{t.word}}", "eq", { value: "@today" })], { t: { word: "@today" } }), true);
  const cases = [switchCaseSchema.parse({ id: "late", op: "before", value: "@today" })];
  assert.equal(((await logicSwitch(run({ value: "{{t.day}}", cases }, { t: { day: "2026-02-20" } }))) as { port: string }).port, "case:late");
});

test("the editor shows several values, the end of a range and the number of days", () => {
  const html = (type: string, config: Rule) => {
    const node = { id: "n_1", type, typeVersion: 1, label: "Node", note: "", position: { x: 0, y: 0 }, disabled: false, config };
    const ws = { pages: [], spaces: [], members: [{ id: "u1", name: "Mara" }], fields: new Map(), databases: new Map() };
    const ctx = { node, ws, databases: new Map([[db, { fields }]]), picker: { graph: { nodes: [node], edges: [] }, nodeId: "n_1", ws, values: new Map() }, triggerDatabase: null, disabled: false };
    return renderToStaticMarkup(createElement(ConfigForm, { ctx: ctx as never, onChange: () => {} }));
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
