// "Find records" and properties hidden from the runner (#894): visibleRows()
// strips them before the conditions and the sort, so they read as empty, as
// in a view, and neither can probe their values. A regression guard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-find-hidden-"));
const { drainWorkflows } = await import("../modules/workflows/queue");
const S = await import("./helpers/workflow-setup");
const { act, editor, node, chain, workflow, runsOf, outputOf, manual, fields, makeDatabase } = S;

test("find records neither filters nor sorts on a property hidden from the runner", async () => {
  const dbFields: typeof fields = [...fields, { id: "secret", name: "Secret", type: "text", access: { read: "owners" } }];
  const dbId = await makeDatabase("Salaries", dbFields);
  await act({ action: "row.create", pageId: dbId, cells: { title: "First", secret: "zz-90000" } });
  await act({ action: "row.create", pageId: dbId, cells: { title: "Second", secret: "aa-10000" } });
  const t = node("trigger.manual", { inputs: [] }, "Start");
  const probe = node(
    "action.record.find",
    { database: dbId, filter: { kind: "group", join: "and", rules: [{ kind: "condition", left: "secret", op: "contains", value: "90000" }] }, limit: 10 },
    "Probe",
  );
  const sorted = node("action.record.find", { database: dbId, filter: { kind: "group", join: "and", rules: [] }, sort: { field: "secret", direction: "asc" }, limit: 10 }, "Sorted");
  // The editor activates it: the workflow runs as the editor, who may not read "Secret".
  const { pageId, issues } = await workflow("Find hidden", chain(t, probe, sorted), editor);
  assert.ok(!issues.some((i) => i.level === "error"), JSON.stringify(issues));
  await manual(pageId, {}, editor);
  await drainWorkflows();
  const r = (await runsOf(pageId)).at(-1)!;
  assert.equal(r.status, "succeeded", r.error || "");
  assert.equal((await outputOf(r.id, probe.id)).count, 0, "a condition on a hidden property matches nothing");
  const order = (await outputOf(r.id, sorted.id)).records.map((x: { title: string }) => x.title);
  assert.deepEqual(order, ["First", "Second"], "the hidden property does not order the records");
});
