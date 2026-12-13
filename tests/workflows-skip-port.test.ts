// Skipped branches, loops and approvals (#893): a node without an "out"
// port that is switched off or fails with "continue" goes on through the
// port where nothing was chosen or done, instead of ending the run there.
import { onErrorSchema } from "../modules/workflows/node-schema";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-skip-"));
const { skipPort, nodeSpec } = await import("../modules/workflows/catalog");
const { drainWorkflows } = await import("../modules/workflows/queue");
const S = await import("./helpers/workflow-setup");
const { node, edge, workflow, runsOf, stepsOf, manual } = S;

test("the skip port of every node is one of its ports", () => {
  assert.equal(skipPort("logic.if"), "false");
  assert.equal(skipPort("logic.switch"), "default");
  assert.equal(skipPort("logic.foreach"), "done");
  assert.equal(skipPort("logic.approval"), "rejected");
  assert.equal(skipPort("logic.set"), "out");
  for (const type of ["logic.if", "logic.switch", "logic.foreach", "logic.approval", "logic.set", "ai.classify", "http.request"])
    assert.ok(nodeSpec(type)!.ports({}).includes(skipPort(type)), type);
});

test("an approval that fails with continue goes on through rejected", async () => {
  const t = node("trigger.manual", { inputs: [{ name: "who", type: "text", required: false }] }, "Start");
  // No valid approver: the step fails with a validation error.
  const errorAction = onErrorSchema.keyof().enum.then;
  const ask = node("logic.approval", { approvers: [`{{${t.id}.inputs.who}}`], message: "?" }, "Freigabe", { onError: { retry: 0, [errorAction]: "continue" } });
  const no = node("logic.set", { values: [{ name: "x", value: "no", type: "text" }] }, "Abgelehnt");
  const { pageId, issues } = await workflow("Skip approval", { nodes: [t, ask, no], edges: [edge(t, ask), edge(ask, no, "rejected")] });
  assert.ok(!issues.some((i) => i.level === "error"), JSON.stringify(issues));
  await manual(pageId, { who: "" });
  await drainWorkflows();
  const r = (await runsOf(pageId)).at(-1)!;
  assert.equal(r.status, "succeeded", r.error || "");
  const steps = await stepsOf(r.id);
  assert.equal(steps.find((s) => s.node_id === ask.id)?.port, "rejected");
  assert.ok(steps.some((s) => s.node_id === no.id), "the step after rejected ran");
});
