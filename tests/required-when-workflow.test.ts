// Workflows and properties required under conditions (#1953,
// lib/field-required.ts): the step that would clear one fails only where the
// conditions hold, and for whoever may read what they look at.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-required-when-wf-"));
const { drainWorkflows } = await import("../lib/workflows/queue");
const { act, editor, node, chain, workflow, get, makeDatabase } = await import("./helpers/workflow-setup");

test("a value required under conditions is cleared only where they do not hold, and a hidden condition says nothing", async () => {
  const rule = (field: string, value: string) => ({ required: true, requiredWhen: { kind: "group", join: "and", rules: [{ kind: "condition", field, op: "eq", value }] } });
  const dbId = await makeDatabase("Conditional", [
    { id: "title", name: "Name", type: "text" },
    { id: "kind", name: "Kind", type: "text" },
    { id: "open", name: "Open rule", type: "text", ...rule("kind", "Price") },
    { id: "hidden", name: "Hidden rule", type: "text", ...rule("secret", "High") },
    { id: "secret", name: "Secret", type: "text", access: { read: "owners" } },
  ] as never);
  const make = async (kind: string) => (await act({ action: "row.create", pageId: dbId, cells: { title: kind, kind, open: "x", hidden: "x", secret: "High" } })).id as string;
  const clear = async (rowId: string, field: string) => {
    const t = node("trigger.manual", { inputs: [{ name: "rid", type: "text", required: false }] });
    const step = node("action.record.update", { record: `{{${t.id}.inputs.rid}}`, values: { [field]: "" } });
    const { pageId } = await workflow("Clear", chain(t, step), editor, false);
    const r = await act({ action: "workflow.run", pageId, mode: "test", inputs: { rid: rowId } }, editor);
    await drainWorkflows();
    const { timeline } = (await get(`workflow-runs/${r.runId}`, editor)) as { timeline: { nodeId: string; status: string }[] };
    return timeline.find((s) => s.nodeId === step.id);
  };
  const price = await make("Price"),
    text = await make("Text");
  const refused = await clear(price, "open");
  assert.equal(refused?.status, "failed");
  assert.match(JSON.stringify(refused), /Open rule/);
  assert.equal((await clear(text, "open"))?.status, "succeeded");
  // The editor may not read "Secret": the rule does not count for them.
  assert.equal((await clear(price, "hidden"))?.status, "succeeded");
});
