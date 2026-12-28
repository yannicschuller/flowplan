// "Find records" and properties hidden from the runner (#894): visibleRows()
// strips them before the conditions and the sort, so they read as empty, as
// in a view, and neither can probe their values. A regression guard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createdResult } from "./helpers/created-result";
import type { Field } from "../modules/shared/types";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-find-hidden-"));
const { drainWorkflows } = await import("../modules/workflows/queue");
const S = await import("./helpers/workflow-setup");
const { one } = await import("../modules/platform/db");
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

test("a trigger does not start for changes of a property hidden from the runner", async () => {
  const dbFields: Field[] = [...fields, { id: "secret", name: "Secret", type: "text", access: { read: "owners" } }, { id: "note", name: "Note", type: "text" }];
  const dbId = await makeDatabase("Reviews", dbFields);
  const rid = createdResult(await act({ action: "row.create", pageId: dbId, cells: { title: "First", secret: "a", note: "" } })).id;
  const flow = async (name: string, watched: string[], who = editor) => {
    const t = node("trigger.record.changed", { database: dbId, fields: watched }, "Changed");
    return (await workflow(name, chain(t, node("logic.set", { values: [{ name: "x", value: "1", type: "text" }] }, "Set")), who)).pageId;
  };
  const probe = await flow("Probe", ["secret"]),
    any = await flow("Any", []),
    owners = await flow("Owners", ["secret"], S.owner);
  const change = async (cells: Record<string, string>) =>
    await act({ action: "row.update", pageId: dbId, rowId: rid, version: (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version, cells });
  await change({ secret: "b" });
  await drainWorkflows();
  assert.deepEqual([(await runsOf(probe)).length, (await runsOf(any)).length, (await runsOf(owners)).length], [0, 0, 1]);
  await change({ secret: "c", note: "x" });
  await drainWorkflows();
  assert.deepEqual([(await runsOf(probe)).length, (await runsOf(any)).length, (await runsOf(owners)).length], [0, 1, 2]);
});
