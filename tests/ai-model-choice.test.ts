// Choosing the AI model among those a person's plan or groups allow (#538,
// modules/ai/model-policy.ts): the allowed set ("Bis Opus – frei wählbar" =
// the rule's model and the instance's smaller family models; several rules
// = the union; the person's own rule = exactly one), the personal choice
// stored on the server (ai.settings { instanceModel }) and refused outside
// the set, its enforcement in modules/ai/resolve.ts (a stale or forged choice
// falls back to the default), workflows keeping the default, the picker's
// data in the AI status, schema 138 with its data step, and the limits
// file's aiModels "all". The default of a choice (schema 139,
// ai_model_rules.default_model): the smallest or the most capable, the
// precedence of mixed rules, the explicit choice beating it, workflows on
// the most capable, the limits file's aiDefault and the settings file's
// modelRules[].default. Stub provider (tests/helpers/ai.test-utils.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ai-model-choice-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_AI_REQUESTS_PER_HOUR = "100000";
delete process.env.FLOWPLAN_AI;
const { run, one, id, tableColumns, SCHEMA_VERSION } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command } = await import("../modules/api/api");
const policy = await import("../modules/ai/model-policy");
const { aiComplete } = await import("../modules/ai/run");
const { resolveAi, aiStatus } = await import("../modules/ai/resolve");
const { userAiSettings } = await import("../modules/ai/settings");
const { runnerIdentity } = await import("../modules/workflows/runner");
const { runDataSteps, MODEL_CHOICE_STEP } = await import("../modules/api/data-steps");
const { aiRuleView } = await import("../modules/ai/admin-rule");
const { startOllamaMock } = await import("./helpers/ai.test-utils");
import type { Identity } from "../modules/shared/types";
import type { ModelRule } from "../modules/shared/quota-shared";
import { z } from "zod";

async function person(name: string, groups: string[] = []): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(groups), Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const admin = await person("Ada", ["flowplan-admins"]);
const pia = await person("Pia"),
  ben = await person("Ben");
const wid = await createWorkspace(admin.id, "Team");
for (const p of [pia, ben]) await run("INSERT INTO members VALUES(?,?,?)", wid, p.id, "editor");
const pro = id(),
  plus = id();
await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", pro, wid, "Pro");
await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", plus, wid, "Plus");
await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?)", pro, pia.id);

const mock = await startOllamaMock();
after(() => mock.close());
const PRICES = [
  { model: "haiku", input: 1, output: 5 },
  { model: "sonnet", input: 3, output: 15 },
  { model: "opus", input: 15, output: 75 },
];
await command(admin, { action: "admin.ai", settings: { enabled: true, guests: true, semanticSearch: false, prices: PRICES, provider: { kind: "ollama", baseUrl: mock.base, model: "haiku", embeddingModel: "embed" } } });
const rule = (scope: "user" | "group" | "role", target: string, patch: Pick<ModelRule, "model" | "choice"> & { defaultModel?: string }) => command(admin, { action: "admin.aiRule", scope, target, ...patch });
const clear = async () => {
  await run("DELETE FROM ai_model_rules");
  await run("DELETE FROM ai_quota_rules");
  await run("DELETE FROM ai_user_settings");
};
const ask = (who: Identity) => aiComplete(who, "write", { messages: [{ role: "user", content: "Hallo" }], maxTokens: 10 }, { workspaceId: wid });
const lastModel = () => mock.chats.at(-1)?.model;
const choose = (who: Identity, instanceModel: string | null) => command(who, { action: "ai.settings", instanceModel });

test("the allowed set: 'up to' a model with the instance's smaller family models, the union of rules, the own rule alone", () => {
  const instance = { kind: "anthropic", model: "claude-haiku-4-5" };
  const prices = [
    { model: "claude-haiku-4-5", input: 1, output: 5 },
    { model: "claude-sonnet-4-6", input: 3, output: 15 },
    { model: "claude-opus-4-5", input: 15, output: 75 },
    { model: "claude-3-haiku", input: 0.25, output: 1.25 },
  ];
  const options = ["claude-haiku-4-5", "claude-sonnet-4-6", "claude-opus-4-5", "claude-3-haiku"];
  // "Bis Opus": the instance's model of each family, not every old model of the price list.
  assert.deepEqual(policy.allowedByRule({ model: "claude-opus-4-5", choice: true }, options, prices), ["claude-opus-4-5", "claude-sonnet-4-6", "claude-haiku-4-5"]);
  assert.deepEqual(policy.allowedByRule({ model: "claude-sonnet-4-6", choice: true }, options, prices), ["claude-sonnet-4-6", "claude-haiku-4-5"]);
  // A family rule without the choice: exactly that model.
  assert.deepEqual(policy.allowedByRule({ model: "claude-sonnet-4-6" }, options, prices), ["claude-sonnet-4-6"]);
  // A provider without these families: the priced models that cost no more.
  assert.deepEqual(policy.allowedByRule({ model: "gpt-5", choice: true }, ["gpt-5", "gpt-5-mini", "gpt-6"], [
    { model: "gpt-5", input: 1.25, output: 10 },
    { model: "gpt-5-mini", input: 0.25, output: 2 },
    { model: "gpt-6", input: 5, output: 40 },
  ]), ["gpt-5", "gpt-5-mini"]);
  assert.deepEqual(policy.choiceRanges(options, prices)["claude-haiku-4-5"], undefined, "nothing below Haiku but an older model of another family? none – Haiku alone is no choice");

  const rules: ModelRule[] = [
    { scope: "group", target: "g-pro", model: "claude-opus-4-5", kind: "anthropic", choice: true },
    { scope: "group", target: "g-plus", model: "claude-sonnet-4-6", kind: "anthropic" },
    { scope: "group", target: "g-lite", model: "claude-haiku-4-5", kind: "anthropic" },
    { scope: "user", target: "u-own", model: "claude-sonnet-4-6", kind: "anthropic" },
  ];
  const who = (userId: string, groups: string[]) => policy.chooseModel(rules, { userId, groups, roles: [] }, instance, prices, options);
  const proPolicy = who("u-x", ["g-pro"]);
  assert.equal(proPolicy.model, "claude-opus-4-5", "the default stays the most capable");
  assert.deepEqual(proPolicy.allowed, ["claude-opus-4-5", "claude-sonnet-4-6", "claude-haiku-4-5"]);
  // One fixed rule: nothing to choose.
  assert.equal(who("u-x", ["g-plus"]).allowed, undefined);
  // Two fixed rules: their union.
  assert.deepEqual(who("u-x", ["g-plus", "g-lite"]).allowed, ["claude-sonnet-4-6", "claude-haiku-4-5"]);
  // The own rule: exactly that one, no picker – whatever the groups say.
  const own = who("u-own", ["g-pro"]);
  assert.equal(own.model, "claude-sonnet-4-6");
  assert.equal(own.allowed, undefined);
  // The choice applies only inside the set.
  assert.equal(policy.applyModelChoice(proPolicy, "claude-haiku-4-5").model, "claude-haiku-4-5");
  assert.equal(policy.applyModelChoice(proPolicy, "claude-haiku-4-5").chosen, true);
  assert.equal(policy.applyModelChoice(proPolicy, "claude-3-haiku").model, "claude-opus-4-5");
  assert.equal(policy.applyModelChoice(proPolicy, "gpt-5").model, "claude-opus-4-5");
  assert.deepEqual(policy.modelTiers(proPolicy.allowed!).map((m) => m.tier), ["strong", "balanced", "fast"]);
});

test("the personal choice: stored on the server, used by every feature, refused outside the set", async () => {
  await clear();
  await rule("group", pro, { model: "opus", choice: true });
  await ask(pia);
  assert.equal(lastModel(), "opus", "the default: the most capable");
  // The AI status offers the choice.
  let status = await aiStatus(pia, wid);
  assert.deepEqual(status.provider?.choice?.models, [
    { model: "opus", tier: "strong" },
    { model: "sonnet", tier: "balanced" },
    { model: "haiku", tier: "fast" },
  ]);
  assert.equal(status.provider?.choice?.default, "opus");
  assert.equal(status.provider?.choice?.chosen, false);
  assert.equal(status.provider?.choice?.costQuota, false);
  // Ben has no rule: no choice.
  assert.equal((await aiStatus(ben, wid)).provider?.choice, undefined);

  await choose(pia, "haiku");
  assert.equal((await userAiSettings(pia.id)).instanceModel, "haiku");
  await ask(pia);
  assert.equal(lastModel(), "haiku");
  status = await aiStatus(pia, wid);
  assert.equal(status.provider?.model, "haiku");
  assert.equal(status.provider?.choice?.chosen, true);
  // The default is stored as '' (follows a later plan change).
  await choose(pia, "opus");
  assert.equal((await userAiSettings(pia.id)).instanceModel, "");
  await choose(pia, "sonnet");
  // Outside the set: refused, the choice stays.
  await assert.rejects(() => choose(pia, "gpt-5"), /nicht freigegeben/);
  await assert.rejects(() => choose(ben, "haiku"), /nicht freigegeben/, "without a choice nothing can be picked");
  assert.equal((await userAiSettings(pia.id)).instanceModel, "sonnet");
  // null: back to the default.
  await choose(pia, null);
  assert.equal((await userAiSettings(pia.id)).instanceModel, "");
  // An API token may not change it.
  await assert.rejects(() => command({ ...pia, apiScope: "write" }, { action: "ai.settings", instanceModel: "haiku" }));
});

test("enforced in resolve: a forged or stale choice is ignored, the default applies", async () => {
  await clear();
  await rule("group", pro, { model: "opus", choice: true });
  // Written past the command (forged): a model outside the set.
  await run("INSERT INTO ai_user_settings(user_id,config,key_cipher,key_hint,updated_at) VALUES(?,?,NULL,'',?)", pia.id, JSON.stringify({ enabled: true, features: {}, source: "instance", scope: "all", provider: null, device: "prefer", instanceModel: "gpt-6-ultra" }), Date.now());
  const forged = await resolveAi(pia, "write", { workspaceId: wid });
  assert.ok(forged.ok && forged.config.model === "opus" && !forged.chosen);
  // A valid choice, then the plan changes to a fixed Sonnet: stale, ignored.
  await choose(pia, "haiku");
  const chosen = await resolveAi(pia, "write", { workspaceId: wid });
  assert.equal(chosen.ok && chosen.config.model, "haiku");
  await rule("group", pro, { model: "sonnet", choice: false });
  await ask(pia);
  assert.equal(lastModel(), "sonnet");
  assert.equal((await aiStatus(pia, wid)).provider?.choice, undefined);
  // Back on the plan with the choice: it applies again.
  await rule("group", pro, { model: "opus", choice: true });
  await ask(pia);
  assert.equal(lastModel(), "haiku");
  // A person's own rule: exactly that model, the choice is ignored.
  await rule("user", pia.id, { model: "sonnet" });
  await ask(pia);
  assert.equal(lastModel(), "sonnet");
  assert.equal((await aiStatus(pia, wid)).provider?.choice, undefined);
  // The choice is never stored on a person's rule.
  await rule("user", pia.id, { model: "opus", choice: true });
  assert.equal((await one<{ choice: number }>("SELECT choice FROM ai_model_rules WHERE scope='user' AND target=?", pia.id))?.choice, 0);
});

test("workflows keep the default, not the personal choice", async () => {
  await clear();
  await rule("group", pro, { model: "opus", choice: true });
  await choose(pia, "haiku");
  const runner = (await runnerIdentity(pia.id))!;
  assert.equal(runner.workflowRun, true);
  const flow = await resolveAi(runner, "workflows", { workspaceId: wid });
  assert.ok(flow.ok && flow.config.model === "opus");
  // Even through another feature, as the workflow's runner.
  const other = await resolveAi(runner, "write", { workspaceId: wid });
  assert.ok(other.ok && other.config.model === "opus");
  // The feature name alone makes no workflow run: the person asking with
  // "workflows" (the AI builder, a client) keeps their own choice.
  const asPerson = await resolveAi(pia, "workflows", { workspaceId: wid });
  assert.ok(asPerson.ok && asPerson.config.model === "haiku");
  // The person themselves: their choice.
  const own = await resolveAi(pia, "write", { workspaceId: wid });
  assert.ok(own.ok && own.config.model === "haiku");
});

test("the quota counts cost: the picker says a smaller model stretches it", async () => {
  await clear();
  await rule("group", pro, { model: "opus", choice: true });
  await command(admin, { action: "admin.aiQuotas", settings: { unit: "cost" }, rules: [{ scope: "default", target: "", limits: { month: 10 } }] });
  try {
    assert.equal((await aiStatus(pia, wid)).provider?.choice?.costQuota, true);
    await choose(pia, "haiku");
    await ask(pia);
    assert.ok(await one("SELECT 1 FROM ai_quota_usage WHERE user_id=? AND model='haiku'", pia.id), "counted under the chosen model");
  } finally {
    await command(admin, { action: "admin.aiQuotas", settings: { unit: "tokens" }, rules: [] });
  }
  assert.equal((await aiStatus(pia, wid)).provider?.choice?.costQuota, false);
});

test("the administration: 'Bis … – frei wählbar' per group and role, with what it allows", async () => {
  await clear();
  await rule("role", "admin", { model: "sonnet", choice: true });
  const view = await aiRuleView(admin, { scope: "role", target: "admin" });
  assert.equal(view.model.own?.choice, true);
  assert.deepEqual(view.model.effective?.allowed, ["sonnet", "haiku"]);
  assert.deepEqual(view.model.ranges.opus, ["opus", "sonnet", "haiku"]);
  assert.equal(view.model.ranges.haiku, undefined);
  // Without the mark: exactly the model.
  await rule("role", "admin", { model: "sonnet" });
  assert.equal((await aiRuleView(admin, { scope: "role", target: "admin" })).model.effective?.allowed, undefined);
});

test("schema 138: ai_model_rules.choice; the data step marks plans' 'all' rules", async () => {
  assert.ok(SCHEMA_VERSION >= 138);
  assert.ok((await tableColumns("ai_model_rules")).includes("choice"));
  await clear();
  const now = Date.now();
  // A plan (directory group) on the most capable model, as aiModels "all" wrote it before #538.
  await run("INSERT INTO ai_model_rules(scope,target,model,kind,updated_at) VALUES('group','dir:Flowplan Pro','opus','ollama',?)", now);
  await run("INSERT INTO ai_model_rules(scope,target,model,kind,updated_at) VALUES('group','dir:Flowplan Plus','sonnet','ollama',?)", now);
  await run("INSERT INTO ai_model_rules(scope,target,model,kind,updated_at) VALUES('group',?,'opus','ollama',?)", plus, now);
  await run("DELETE FROM data_migrations WHERE name=?", MODEL_CHOICE_STEP);
  await runDataSteps([MODEL_CHOICE_STEP]);
  const choice = async (target: string) => (await one<{ choice: number }>("SELECT choice FROM ai_model_rules WHERE target=?", target))?.choice;
  assert.equal(await choice("dir:Flowplan Pro"), 1);
  assert.equal(await choice("dir:Flowplan Plus"), 0, "a family rule stays exactly that model");
  assert.equal(await choice(plus), 0, "a workspace group set by hand stays as it is");
});

function assertRawReply<T, S extends z.ZodObject>(reply: T, schema: S): asserts reply is T & z.input<S> {
  schema.parse(reply);
}

const limitsFile = z.object({
  version: z.number(),
  plans: z.array(z.object({ group: z.string(), kind: z.string(), aiModels: z.string().optional(), aiDefault: z.string().optional() })),
});
const importReport = z.object({ errors: z.array(z.object({ path: z.string(), code: z.string() })) });
const limitsReport = importReport.extend({
  changes: z.array(z.discriminatedUnion("area", [
    z.object({
      area: z.literal("model"), target: z.string(), after: z.string().nullable(),
      beforeChoice: z.boolean().optional(), afterChoice: z.boolean().optional(),
      beforeSmallest: z.boolean().optional(), afterSmallest: z.boolean().optional(),
    }),
    z.object({ area: z.enum(["limits", "limitsRemoved", "setting", "quota"]) }),
  ])),
});
async function apply(file: z.input<typeof limitsFile>, dryRun = false) {
  const result = await command(admin, { action: "admin.limitsImport", file, dryRun });
  assertRawReply(result, limitsReport);
  return result;
}
async function exportLimits() {
  const result = await command(admin, { action: "admin.limitsExport" });
  assertRawReply(result, limitsFile);
  return result;
}

test("limits file: aiModels 'all' is 'up to the most capable, your choice'; the export writes it back", async () => {
  await clear();
  const file = {
    version: 1,
    plans: [
      { group: "Flowplan Pro", kind: "plan", aiModels: "all" },
      { group: "Flowplan Plus", kind: "plan", aiModels: "sonnet" },
    ],
  };
  const applied = await apply(file, false);
  assert.deepEqual(applied.errors, []);
  assert.ok(applied.changes.some((c) => c.area === "model" && c.target === "dir:Flowplan Pro" && c.after === "opus" && c.afterChoice));
  assert.equal((await one<{ choice: number }>("SELECT choice FROM ai_model_rules WHERE target='dir:Flowplan Pro'"))?.choice, 1);
  assert.equal((await one<{ choice: number }>("SELECT choice FROM ai_model_rules WHERE target='dir:Flowplan Plus'"))?.choice, 0);
  // Idempotent.
  const again = await apply(file, true);
  assert.equal(again.changes.filter((c) => c.area === "model").length, 0);
  // A fixed Opus rule differs from "all": the import marks it.
  await run("UPDATE ai_model_rules SET choice=0 WHERE target='dir:Flowplan Pro'");
  const fix = await apply(file, true);
  assert.ok(fix.changes.some((c) => c.area === "model" && c.target === "dir:Flowplan Pro" && !c.beforeChoice && c.afterChoice));
  await run("UPDATE ai_model_rules SET choice=1 WHERE target='dir:Flowplan Pro'");
  const exported = await exportLimits();
  const plans = Object.fromEntries(exported.plans.map((p) => [p.group, p]));
  assert.equal(plans["Flowplan Pro"].aiModels, "all");
  assert.equal(plans["Flowplan Plus"].aiModels, "sonnet");
});

test("the default of a choice, pure: the smallest only when every choice rule says so; fixed rules have no say; the own rule wins", () => {
  const instance = { kind: "anthropic", model: "claude-haiku-4-5" };
  const prices = [
    { model: "claude-haiku-4-5", input: 1, output: 5 },
    { model: "claude-sonnet-4-6", input: 3, output: 15 },
    { model: "claude-opus-4-5", input: 15, output: 75 },
  ];
  const options = prices.map((p) => p.model);
  const rules: ModelRule[] = [
    { scope: "group", target: "g-small", model: "claude-opus-4-5", kind: "anthropic", choice: true, defaultModel: "smallest" },
    { scope: "role", target: "admin", model: "claude-sonnet-4-6", kind: "anthropic", choice: true, defaultModel: "smallest" },
    { scope: "group", target: "g-large", model: "claude-sonnet-4-6", kind: "anthropic", choice: true },
    { scope: "group", target: "g-fixed", model: "claude-opus-4-5", kind: "anthropic" },
    { scope: "user", target: "u-own", model: "claude-sonnet-4-6", kind: "anthropic" },
  ];
  const who = (userId: string, groups: string[], roles: ("admin" | "guest")[] = []) => policy.chooseModel(rules, { userId, groups, roles }, instance, prices, options);
  const small = who("u-x", ["g-small"]);
  assert.equal(small.model, "claude-haiku-4-5", "the smallest of the set");
  assert.equal(small.standard, "claude-haiku-4-5");
  assert.equal(small.smallest, true);
  assert.deepEqual(small.allowed, ["claude-opus-4-5", "claude-sonnet-4-6", "claude-haiku-4-5"], "still most capable first");
  assert.equal(small.target, "g-small");
  // Two choice rules, both "smallest": the smallest.
  assert.equal(who("u-x", ["g-small"], ["admin"]).model, "claude-haiku-4-5");
  // One says "smallest", one "largest" (absent): the most capable.
  const mixed = who("u-x", ["g-small", "g-large"]);
  assert.equal(mixed.model, "claude-opus-4-5");
  assert.equal(mixed.standard, "claude-opus-4-5");
  assert.equal(mixed.smallest, undefined);
  // A fixed rule widens nothing below and has no say on the default.
  assert.equal(who("u-x", ["g-small", "g-fixed"]).model, "claude-haiku-4-5");
  // The own rule still wins entirely.
  const own = who("u-own", ["g-small"]);
  assert.equal(own.model, "claude-sonnet-4-6");
  assert.equal(own.allowed, undefined);
  // The explicit choice beats the default.
  assert.equal(policy.applyModelChoice(small, "claude-opus-4-5").model, "claude-opus-4-5");
  assert.equal(policy.applyModelChoice(small, "claude-opus-4-5").standard, "claude-haiku-4-5", "the default stays known for the picker");
});

test("the default of a choice: 'smallest' starts on Haiku, the explicit choice wins, workflows keep the most capable", async () => {
  await clear();
  await rule("group", pro, { model: "opus", choice: true, defaultModel: "smallest" });
  assert.equal((await one<{ default_model: string | null }>("SELECT default_model FROM ai_model_rules WHERE target=?", pro))?.default_model, "smallest");
  await ask(pia);
  assert.equal(lastModel(), "haiku", "the default: the smallest");
  let status = await aiStatus(pia, wid);
  assert.equal(status.provider?.model, "haiku");
  assert.equal(status.provider?.choice?.default, "haiku");
  assert.deepEqual(status.provider?.choice?.models.map((m) => m.model), ["opus", "sonnet", "haiku"]);
  assert.equal(status.provider?.choice?.chosen, false);
  // The explicit choice wins.
  await choose(pia, "opus");
  assert.equal((await userAiSettings(pia.id)).instanceModel, "opus");
  await ask(pia);
  assert.equal(lastModel(), "opus");
  status = await aiStatus(pia, wid);
  assert.equal(status.provider?.choice?.default, "haiku");
  assert.equal(status.provider?.choice?.chosen, true);
  // Picking the default is stored as '' (follows the administration).
  await choose(pia, "haiku");
  assert.equal((await userAiSettings(pia.id)).instanceModel, "");
  // Workflows: the most capable allowed, whatever the default.
  const runner = (await runnerIdentity(pia.id))!;
  const flow = await resolveAi(runner, "workflows", { workspaceId: wid });
  assert.ok(flow.ok && flow.config.model === "opus");
  const asPerson = await resolveAi(pia, "workflows", { workspaceId: wid });
  assert.ok(asPerson.ok && asPerson.config.model === "haiku", "only a run started by the server is a workflow run");
  // A second choice rule on "largest" (the role admin is not Pia's – a group instead).
  await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?)", plus, pia.id);
  try {
    await rule("group", plus, { model: "sonnet", choice: true, defaultModel: "largest" });
    await ask(pia);
    assert.equal(lastModel(), "opus", "mixed: the most capable");
    await rule("group", plus, { model: "sonnet", choice: true, defaultModel: "smallest" });
    await ask(pia);
    assert.equal(lastModel(), "haiku", "both smallest: the smallest");
  } finally {
    await run("DELETE FROM group_members WHERE group_id=? AND user_id=?", plus, pia.id);
  }
});

test("the administration: the default of a choice is kept on a model change and dropped without the choice", async () => {
  await clear();
  // Through the API without the field: the most capable (as every older rule).
  await rule("group", pro, { model: "opus", choice: true });
  const stored = async () => (await one<{ choice: number; default_model: string | null }>("SELECT choice,default_model FROM ai_model_rules WHERE target=?", pro))!;
  assert.equal((await stored()).default_model, null);
  let view = await aiRuleView(admin, { scope: "group", target: pro });
  assert.equal(view.model.effective?.model, "opus");
  assert.equal(view.model.effective?.smallest, undefined);
  await rule("group", pro, { model: "opus", choice: true, defaultModel: "smallest" });
  view = await aiRuleView(admin, { scope: "group", target: pro });
  assert.equal(view.model.own?.defaultModel, "smallest");
  assert.equal(view.model.effective?.model, "haiku");
  assert.equal(view.model.effective?.standard, "haiku");
  assert.equal(view.model.effective?.smallest, true);
  // Another "up to" model without the field: the default stays.
  await rule("group", pro, { model: "sonnet", choice: true });
  assert.equal((await stored()).default_model, "smallest");
  // A fixed model: no default of a choice.
  await rule("group", pro, { model: "sonnet", choice: false });
  assert.equal((await stored()).default_model, null);
  // Back to a choice without the field: the most capable again.
  await rule("group", pro, { model: "opus", choice: true });
  assert.equal((await stored()).default_model, null);
  // "largest" is stored as NULL.
  await rule("group", pro, { model: "opus", choice: true, defaultModel: "smallest" });
  await rule("group", pro, { model: "opus", choice: true, defaultModel: "largest" });
  assert.equal((await stored()).default_model, null);
  // Never on a person's rule.
  await rule("user", pia.id, { model: "opus", choice: true, defaultModel: "smallest" });
  assert.equal((await one<{ default_model: string | null }>("SELECT default_model FROM ai_model_rules WHERE scope='user' AND target=?", pia.id))?.default_model, null);
  await assert.rejects(() => rule("group", pro, { model: "opus", choice: true, defaultModel: "tiny" }));
});

test("schema 139: ai_model_rules.default_model, older rules stay on the most capable", async () => {
  assert.ok(SCHEMA_VERSION >= 139);
  assert.ok((await tableColumns("ai_model_rules")).includes("default_model"));
  await clear();
  // A rule as schema 138 wrote it: no default_model.
  await run("INSERT INTO ai_model_rules(scope,target,model,kind,choice,updated_at) VALUES('group',?,'opus','ollama',1,?)", pro, Date.now());
  assert.equal((await one<{ default_model: string | null }>("SELECT default_model FROM ai_model_rules WHERE target=?", pro))?.default_model, null);
  const rules = await policy.modelRules();
  assert.equal(rules.find((r) => r.target === pro)?.defaultModel, undefined);
  await ask(pia);
  assert.equal(lastModel(), "opus");
});

test("limits file: aiDefault beside aiModels 'all' – import, idempotent, export only when 'smallest'", async () => {
  await clear();
  const file = (aiDefault?: string) => ({ version: 1, plans: [{ group: "Flowplan Pro", kind: "plan", aiModels: "all", ...(!!aiDefault && { aiDefault }) }] });
  const stored = async () => (await one<{ choice: number; default_model: string | null }>("SELECT choice,default_model FROM ai_model_rules WHERE target='dir:Flowplan Pro'"))!;
  let r = await apply(file("smallest"));
  assert.deepEqual(r.errors, []);
  assert.ok(r.changes.some((c) => c.area === "model" && c.after === "opus" && c.afterChoice && c.afterSmallest));
  assert.deepEqual(await stored(), { choice: 1, default_model: "smallest" });
  // Idempotent, also without aiDefault (left out: as it is).
  assert.equal((await apply(file("smallest"), true)).changes.filter((c) => c.area === "model").length, 0);
  assert.equal((await apply(file(), true)).changes.filter((c) => c.area === "model").length, 0);
  // The export writes it back.
  let exported = await exportLimits();
  let pro0 = exported.plans.find((p) => p.group === "Flowplan Pro")!;
  assert.equal(pro0.aiModels, "all");
  assert.equal(pro0.aiDefault, "smallest");
  // Round trip: the exported file has no changes.
  assert.equal((await apply(exported, true)).changes.filter((c) => c.area === "model").length, 0);
  // "largest": a change, then no aiDefault in the export.
  r = await apply(file("largest"));
  assert.ok(r.changes.some((c) => c.area === "model" && c.beforeSmallest && !c.afterSmallest));
  assert.deepEqual(await stored(), { choice: 1, default_model: null });
  exported = await exportLimits();
  pro0 = exported.plans.find((p) => p.group === "Flowplan Pro")!;
  assert.equal(pro0.aiModels, "all");
  assert.equal("aiDefault" in pro0, false);
  // Only beside aiModels "all"; only the two values.
  const bad = await apply({ version: 1, plans: [{ group: "Flowplan Plus", kind: "plan", aiModels: "sonnet", aiDefault: "smallest" }] }, true);
  assert.ok(bad.errors.some((e) => e.path.endsWith(".aiDefault") && e.code === "needs_choice"));
  const bad2 = await apply(file("tiny"), true);
  assert.ok(bad2.errors.some((e) => e.path.endsWith(".aiDefault") && e.code === "invalid"));
});

test("settings file: modelRules[].default round trip", async () => {
  await clear();
  await run("INSERT INTO ai_model_rules(scope,target,model,kind,choice,default_model,updated_at) VALUES('group','dir:Flowplan Pro','opus','ollama',1,'smallest',?)", Date.now());
  await run("INSERT INTO ai_model_rules(scope,target,model,kind,choice,updated_at) VALUES('role','admin','sonnet','ollama',1,?)", Date.now());
  const exported = await command(admin, { action: "admin.settingsExport" });
  const modelRule = z.object({ group: z.string().optional(), role: z.string().optional(), model: z.string() });
  assertRawReply(exported, z.object({ ai: z.object({ modelRules: z.array(modelRule) }) }));
  const rules = exported.ai.modelRules;
  assert.deepEqual(rules.find((r) => r.group === "Flowplan Pro"), { scope: "group", group: "Flowplan Pro", model: "opus", choice: true, default: "smallest" });
  assert.deepEqual(rules.find((r) => r.role === "admin"), { scope: "role", role: "admin", model: "sonnet", choice: true });
  // Imported elsewhere (here: after clearing) it comes back the same.
  await clear();
  const res = await command(admin, { action: "admin.settingsImport", file: { format: "flowplan-settings", version: 1, ai: { modelRules: rules } }, dryRun: false });
  assertRawReply(res, importReport);
  assert.deepEqual(res.errors, []);
  assert.equal((await one<{ default_model: string | null }>("SELECT default_model FROM ai_model_rules WHERE target='dir:Flowplan Pro'"))?.default_model, "smallest");
  assert.equal((await one<{ default_model: string | null }>("SELECT default_model FROM ai_model_rules WHERE target='admin'"))?.default_model, null);
  await assert.rejects(() => command(admin, { action: "admin.settingsImport", file: { format: "flowplan-settings", version: 1, ai: { modelRules: [{ scope: "role", role: "admin", model: "sonnet", choice: true, default: "tiny" }] } }, dryRun: true }).then((r) => {
    if (importReport.safeParse(r).data?.errors.length) throw new Error("refused");
  }));
});
