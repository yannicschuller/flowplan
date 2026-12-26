import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Field } from "../modules/shared/types";
import type { WorkflowCondition } from "../modules/workflows/catalog";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-conditions-"));
const { drainWorkflows } = await import("../modules/workflows/queue");
const { act, chain, edge, makeDatabase, manual, node, outputOf, runsOf, stepsOf, workflow } = await import("./helpers/workflow-setup");
const fields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "stage", name: "Stage", type: "select", options: ["Open", "Closed"] },
  { id: "due", name: "Due", type: "date" },
  { id: "n", name: "Amount", type: "number" },
  { id: "done", name: "Done", type: "checkbox" },
];
const timeZone = "Asia/Tokyo";
const instant = "2026-01-01T16:15Z";
const group = (...rules: WorkflowCondition[]) => ({ kind: "group", join: "and", rules } as const);

test("Find applies the editor's values, the workflow day and empty-last ordering before the limit", async () => {
  const database = await makeDatabase("Tasks", fields);
  for (const cells of [
    { title: "Early", stage: "Open", due: instant, n: 1.5 },
    { title: "Late", stage: "Closed", due: "2026-02-01", n: 2.5 },
    { title: "Undated", stage: "Open" },
  ]) await act({ action: "row.create", pageId: database, cells });
  const find = (left: string, op: WorkflowCondition["op"], value: string, extra: Partial<WorkflowCondition> = {}) =>
    node("action.record.find", { database, filter: group({ kind: "condition", left, op, value, ...extra }) });
  const sorted = (direction: string) => node("action.record.find", { database, filter: group(), sort: { field: "due", direction }, limit: 1 });
  const checks = [
    sorted("asc"), sorted("desc"),
    find("stage", "any_of", "Closed"), find("stage", "none_of", "Closed"),
    find("stage", "any_of", "Open", { values: ["Closed"] }),
    find("n", "eq", "1,5"), find("n", "neq", "1,5"),
    find("due", "eq", "2026-01-02"), find("due", "eq", "2026-01-01", { timeZone: "UTC" }),
  ];
  const { pageId } = await workflow("Conditions", { ...chain(node("trigger.manual", {}), ...checks), settings: { timeZone } });
  await manual(pageId);
  await drainWorkflows();
  const run = (await runsOf(pageId)).at(-1)!;
  assert.equal(run.status, "succeeded", run.error ?? "");
  const titles = await Promise.all(checks.map(async (check) =>
    (await outputOf(run.id, check.id)).records.map((r: { title: string }) => r.title).sort()));
  assert.deepEqual(titles, [
    ["Early"], ["Late"], ["Late"], ["Early", "Undated"], ["Late"],
    ["Early"], ["Late", "Undated"], ["Early"], ["Early"],
  ]);
});

test("If distinguishes numbers from text and keeps explicit lists, placeholders and date zones", async () => {
  const { evaluateConditions } = await import("../modules/workflows/nodes/logic");
  const scope = { values: { n_a: { price: 1.5, tags: ["A, B", "C"], due: instant, tag: "C" } }, timeZone, locale: "de" as const };
  const check = (left: string, op: WorkflowCondition["op"], value: string, extra: Partial<WorkflowCondition> = {}) =>
    evaluateConditions(group({ kind: "condition", left, op, value, ...extra }), scope, timeZone);
  assert.equal(await check("1,5", "eq", "1,5"), true);
  assert.equal(await check("1.5", "eq", "1,5"), false);
  assert.equal(await check("{{n_a.price}}", "eq", "1,5"), true);
  assert.equal(await check("{{n_a.price}}", "neq", "1,5"), false);
  assert.equal(await check("{{n_a.tags}}", "all_of", "A, B"), true);
  assert.equal(await check("{{n_a.tags}}", "none_of", "{{n_a.tag}}"), false);
  assert.equal(await check("{{n_a.tags}}", "all_of", "", { values: ["A, B", "{{n_a.tag}}"] }), true);
  assert.equal(await check("{{n_a.due}}", "between", "2026-01-02", { to: "2026-01-02" }), true);
  assert.equal(await check("{{n_a.due}}", "eq", "{{n_a.due}}"), true);
  assert.equal(await check("{{n_a.due}}", "before", "2026-01-02", { timeZone: "UTC" }), true);
});

test("Switch passes list values and both range bounds to its condition", async () => {
  const start = node("trigger.manual", {});
  const sw = node("logic.switch", { value: "2026-01-02", cases: [
    { id: "a", op: "none_of", value: "2026-01-02" },
    { id: "b", op: "between", value: "2026-01-01", to: "2026-01-03" },
  ] });
  const targets = ["case:a", "case:b", "default"].map(() => node("logic.stop", {}));
  const { pageId } = await workflow("Switch range", {
    nodes: [start, sw, ...targets],
    edges: [edge(start, sw), edge(sw, targets[0], "case:a"), edge(sw, targets[1], "case:b"), edge(sw, targets[2], "default")],
  });
  await manual(pageId);
  await drainWorkflows();
  const run = (await runsOf(pageId)).at(-1)!;
  assert.equal(run.status, "succeeded", run.error ?? "");
  assert.equal((await stepsOf(run.id)).find((s) => s.node_id === sw.id)?.port, "case:b");
});

test("Find edits list entries and both range bounds, and saves the operator shown after a field change", async (t) => {
  const { Window } = await import("happy-dom");
  const win = new Window({ url: "https://flowplan.test/" });
  const globals = {
    window: win, document: win.document, MutationObserver: win.MutationObserver, HTMLElement: win.HTMLElement,
    HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
    HTMLInputElement: win.HTMLInputElement, Element: win.Element, IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  t.after(() => win.happyDOM.close());
  const { act: renderAct, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { ConfigForm } = await import("../modules/workflows/ui/config-form");
  const { emptyGraph, workflowNodeSchema } = await import("../modules/workflows/graph");
  const { conditionGroupSchema } = await import("../modules/workflows/catalog");
  const find = workflowNodeSchema.parse({
    id: "n_first1", label: "Find", type: "action.record.find",
    config: { database: "db", filter: group({ kind: "condition", left: "stage", op: "any_of", value: "", values: ["Open", "Closed"] }) },
  });
  const ws = { pages: [], spaces: [], members: [], fields: new Map([["db", fields]]) };
  const picker = { graph: { ...emptyGraph(), nodes: [find] }, nodeId: find.id, ws, values: new Map() };
  const databases = new Map([["db", { fields, templates: [], rows: [], views: [] }]]);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const render = () => renderAct(async () => root.render(createElement(ConfigForm, {
    ctx: { node: find, ws, picker, databases, triggerDatabase: null, disabled: false },
    onChange: (config) => { find.config = config; },
  })));
  const choose = async (index: number, value: string) => {
    const control = document.querySelectorAll<HTMLSelectElement>(".wf-cond-group select")[index];
    await renderAct(async () => {
      control.value = value;
      control.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    await render();
  };
  const inputs = () => [...document.querySelectorAll<HTMLInputElement>(".wf-cond-group input")];
  const edit = async (index: number, value: string) => {
    await renderAct(async () => {
      const input = inputs()[index];
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    await render();
  };
  const rule = () => conditionGroupSchema.parse(find.config.filter).rules[0];
  try {
    await render();
    assert.deepEqual(inputs().map((input) => input.value), ["Open", "Closed"]);
    await edit(0, "New, revised");
    await choose(1, "none_of");
    assert.partialDeepStrictEqual(rule(), { value: "New, revised", values: ["New, revised", "Closed"] });
    await choose(1, "eq");
    assert.deepEqual(inputs().map((input) => input.value), ["New, revised"]);
    await choose(1, "any_of");
    assert.partialDeepStrictEqual(rule(), { values: ["New, revised"] });
    await choose(0, "n");
    await choose(1, "between");
    assert.equal(inputs().length, 2);
    await edit(0, "1");
    await edit(1, "3");
    assert.partialDeepStrictEqual(rule(), { value: "1", to: "3" });
    await choose(0, "done");
    assert.partialDeepStrictEqual(rule(), { op: "checked" });
    assert.equal(inputs().length, 0);
  } finally {
    await renderAct(async () => root.unmount());
  }
});
