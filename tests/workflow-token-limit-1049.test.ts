// #1049: "KI-Tokens pro Workflow und Tag" under Administration → Grenzen &
// Aufbewahrung → Workflows – the limit in force (the environment's default
// or the stored override), an override, back to the server's default with
// null, validation, the audit log, and the workflow runner using the value
// in force. Separate from the personal AI quotas.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { WorkflowLimits, WorkflowLimitName } from "../modules/platform/limits";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-ai-tokens-"));
process.env.FLOWPLAN_AI_REQUESTS_PER_HOUR = "100000";
process.env.SMTP_HOST = "smtp.test.invalid";
process.env.FLOWPLAN_WORKFLOW_AI_TOKENS_PER_DAY = "2000";
delete process.env.FLOWPLAN_AI;
const { one, all } = await import("../modules/platform/db");
const { drainWorkflows } = await import("../modules/workflows/queue");
const { envLimits, workflowLimits } = await import("../modules/platform/limits");
const { startOllamaMock } = await import("./helpers/ai.test-utils");
const { act, get, owner, node, chain, workflow, runsOf, manual } = await import("./helpers/workflow-setup");

const admin = { ...owner, isAdmin: true };
type View = { limits: WorkflowLimits; stored: Partial<Record<WorkflowLimitName, number | null>>; defaults: WorkflowLimits };
const view = async (): Promise<View> => await get("admin/workflows", admin);
const mock = await startOllamaMock();
after(() => mock.close());
await act({ action: "admin.ai", settings: { enabled: true, provider: { kind: "ollama", baseUrl: mock.base, model: "chat", embeddingModel: "" } } }, admin);

test("the environment's value is the server default; invalid values fall back to 100 000", () => {
  assert.equal(envLimits({}).aiTokensPerDay, 100_000);
  assert.equal(envLimits({ FLOWPLAN_WORKFLOW_AI_TOKENS_PER_DAY: "5000" }).aiTokensPerDay, 5000);
  assert.equal(envLimits({ FLOWPLAN_WORKFLOW_AI_TOKENS_PER_DAY: "0" }).aiTokensPerDay, 0);
  assert.equal(envLimits({ FLOWPLAN_WORKFLOW_AI_TOKENS_PER_DAY: "-1" }).aiTokensPerDay, 100_000);
  assert.equal(envLimits({ FLOWPLAN_WORKFLOW_AI_TOKENS_PER_DAY: "lots" }).aiTokensPerDay, 100_000);
});

test("the administration sees the limit in force; an override wins, null goes back to the server default", async () => {
  let v = await view();
  assert.equal(v.limits.aiTokensPerDay, 2000);
  assert.equal(v.defaults.aiTokensPerDay, 2000);
  assert.equal(v.stored.aiTokensPerDay ?? null, null);

  v = await act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: 250_000 } }, admin);
  assert.equal(v.limits.aiTokensPerDay, 250_000);
  assert.equal(v.stored.aiTokensPerDay, 250_000);
  assert.equal(v.defaults.aiTokensPerDay, 2000);
  assert.equal((await workflowLimits()).aiTokensPerDay, 250_000);
  const entry = (await all<{ detail: string }>("SELECT detail FROM audit WHERE action='admin.workflowLimits' AND detail<>'' ORDER BY created_at")).at(-1)!;
  assert.deepEqual(JSON.parse(entry.detail), { aiTokensPerDay: 250_000 });
  // Other limits are kept when only this one changes.
  await act({ action: "admin.workflowLimits", limits: { stepsPerRun: 300 } }, admin);
  assert.equal((await view()).stored.aiTokensPerDay, 250_000);

  v = await act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: null } }, admin);
  assert.equal(v.limits.aiTokensPerDay, 2000);
  assert.equal(v.stored.aiTokensPerDay, null);
  assert.equal(v.stored.stepsPerRun, 300);
  await act({ action: "admin.workflowLimits", limits: { stepsPerRun: null } }, admin);
});

test("only whole numbers from 0 to 100 000 000, only administrators", async () => {
  for (const bad of [-1, 100_000_001, 1.5, "1000"]) await assert.rejects(act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: bad } }, admin), String(bad));
  await assert.rejects(act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: 5 } }, owner));
  assert.equal((await view()).stored.aiTokensPerDay, null);
  await act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: 0 } }, admin);
  assert.equal((await workflowLimits()).aiTokensPerDay, 0);
  await act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: null } }, admin);
});

test("the runner uses the limit in force: the default stops a large step, an override lets it through", async () => {
  mock.answer = () => "Kurz.";
  const t = node("trigger.manual", { inputs: [{ name: "text", type: "text", required: false }] }, "Start");
  const ai = node("ai.summarize", { text: `{{${t.id}.inputs.text}}`, length: "sentence", language: "auto" }, "KI");
  const { pageId } = await workflow("Recherche", chain(t, ai));
  const text = "Software ".repeat(1000);
  // About 2 500 tokens: more than the server default of 2 000.
  await manual(pageId, { text });
  await drainWorkflows();
  let r = (await runsOf(pageId)).at(-1)!;
  assert.equal(r.status, "failed");
  assert.equal(r.error_kind, "limit");
  // Raised by the administration: the same step runs.
  await act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: 1_000_000 } }, admin);
  try {
    await manual(pageId, { text });
    await drainWorkflows();
    r = (await runsOf(pageId)).at(-1)!;
    assert.equal(r.status, "succeeded", r.error || "");
    assert.ok(Number((await one<{ tokens: number }>("SELECT tokens FROM workflow_ai_usage WHERE page_id=?", pageId))?.tokens) > 0);
    // 0 switches AI nodes off.
    await act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: 0 } }, admin);
    await manual(pageId, { text: "x" });
    await drainWorkflows();
    r = (await runsOf(pageId)).at(-1)!;
    assert.equal(r.status, "failed");
    assert.match(r.error || "", /abgeschaltet/);
  } finally {
    await act({ action: "admin.workflowLimits", limits: { aiTokensPerDay: null } }, admin);
  }
});

test("the field is in Administration → Limits → Workflows and in the settings search", () => {
  const root = join(import.meta.dirname, "..");
  const component = readFileSync(join(root, "modules/settings/ui/admin/workflow-limits.tsx"), "utf8");
  assert.match(component, /aiTokensPerDay/);
  assert.match(component, /"KI-Tokens pro Workflow und Tag", "AI tokens per workflow per day"/);
  assert.match(component, /anchor="workflow-ai-tokens"/);
  assert.match(component, /Unabhängig von den persönlichen KI-Kontingenten/);
  assert.match(readFileSync(join(root, "modules/settings-kit/settings-sections.ts"), "utf8"), /anchor: "workflow-ai-tokens"/);
});
