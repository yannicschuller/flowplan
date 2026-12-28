// Export / import of the limits and AI settings as one file
// (modules/admin-console/limits-file.ts, Administration → Grenzen & Aufbewahrung → Export /
// Import): the mapping of plans onto group limits, AI quota rules and model
// rules, validation errors with their JSON paths, the dry run that writes
// nothing, one transaction for all, idempotency, removeMissing, the export
// round trip, and who may use it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { onPostgres } from "./helpers/backend";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-limits-file-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.FLOWPLAN_AI;
const { run, one, all, id } = await import("../modules/platform/db");
const { identityFromToken } = await import("../modules/auth/auth");
const { command } = await import("../modules/api/api");
const { instanceSettings } = await import("../modules/instance/instance-settings");
const { userLimitDetails } = await import("../modules/admin/user-limits");
const { quotaRules, quotaSettings } = await import("../modules/ai/quota");
const { modelRules } = await import("../modules/ai/model-policy");
const { familyModel, allModel } = await import("../modules/admin-console/limits-file");
import type { Identity } from "../modules/shared/types";
import { z } from "zod";

async function person(name: string, groups: string[] = []): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(groups), Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const admin = await person("Ada", ["flowplan-admins"]);
assert.equal(admin.isAdmin, true);
const member = await person("Mara");
// Mara is in the directory group "Flowplan Plus" (pushed over SCIM).
const scim = id();
await run("INSERT INTO scim_groups(id,display_name,version,created_at,updated_at) VALUES(?,?,1,?,?)", scim, "Flowplan Plus", Date.now(), Date.now());
await run("INSERT INTO scim_group_members(group_id,user_id) VALUES(?,?)", scim, member.id);

const MODELS = { haiku: "claude-haiku-4-5", sonnet: "claude-sonnet-4-6", opus: "claude-opus-4-1" };
await command(admin, {
  action: "admin.ai",
  settings: {
    enabled: true,
    provider: { kind: "anthropic", baseUrl: "http://127.0.0.1:9", model: MODELS.haiku, embeddingModel: "" },
    prices: [
      { model: MODELS.haiku, input: 1, output: 5 },
      { model: MODELS.sonnet, input: 3, output: 15 },
      { model: MODELS.opus, input: 15, output: 75 },
    ],
    currency: "USD",
  },
});

type SamplePlan = {
  group: string; kind: string; name_de?: string; storageMb?: number; uploadMb?: number; workspaces?: number | null;
  aiActions?: number | null; aiModels?: string; aiModel?: string; aiAfter?: string; aiTokens?: number;
  prioritySupport?: boolean; order?: number; highlight?: boolean;
  paddle?: { name: string; taxCategory: string };
  creem?: { name: string; description: string; taxCategory: string };
  prices?: { interval: string; eur: number; usd: number }[];
  _ids?: { productId: string };
};
type SampleQuota = {
  unit: string; defaultActions?: number; defaultAfter: string; instanceCapUsd?: number;
  defaultTokens?: number; instanceCapTokens?: number;
};
type SampleFile = {
  version: number; archiveMissing: boolean; plans: SamplePlan[];
  flowplan: { defaults: { storageMb: number; uploadMb: number }; aiQuota: SampleQuota; moreLimitsUrl: string; removeMissing?: boolean };
};
const sample = (): SampleFile => ({
  version: 1,
  archiveMissing: false,
  plans: [
    {
      group: "Flowplan Plus",
      kind: "plan",
      name_de: "Plus",
      storageMb: 25600,
      uploadMb: 1024,
      aiActions: 1000,
      aiModels: "sonnet",
      aiAfter: "haiku",
      prioritySupport: false,
      order: 1,
      highlight: true,
      paddle: { name: "Flowplan Plus", taxCategory: "standard" },
      prices: [{ interval: "month", eur: 5, usd: 5 }],
      _ids: { productId: "pro_1" },
    },
    { group: "Flowplan Pro", kind: "plan", storageMb: 102400, uploadMb: 20480, workspaces: 50, aiActions: 5000, aiModels: "all", aiAfter: "haiku" },
    { group: "Flowplan +50 GB", kind: "addon", storageMb: 51200, uploadMb: 0, aiActions: 0, aiModels: "haiku" },
  ],
  flowplan: {
    defaults: { storageMb: 500, uploadMb: 10 },
    aiQuota: { unit: "cost", defaultActions: 30, defaultAfter: "off", instanceCapUsd: 50 },
    moreLimitsUrl: "https://billing.flowplan.org/preise",
  },
});
function assertRawReply<T, S extends z.ZodObject>(reply: T, schema: S): asserts reply is T & z.input<S> {
  schema.parse(reply);
}

const issue = z.object({ path: z.string(), code: z.string(), allowed: z.array(z.string()).optional(), value: z.string().optional() });
const side = z.object({ actions: z.number().nullable(), limit: z.number().nullable(), after: z.string().nullable(), afterLimit: z.number().nullish() }).nullable();
const limitValue = z.union([z.number(), z.string(), z.boolean(), z.null()]);
const changes = z.discriminatedUnion("area", [
  z.object({ area: z.literal("limits"), name: z.string(), field: z.string(), before: limitValue, after: limitValue }),
  z.object({ area: z.literal("setting"), field: z.string(), after: limitValue }),
  z.object({ area: z.literal("quota"), name: z.string(), scope: z.string(), before: side, after: side }),
  z.object({ area: z.literal("model"), name: z.string() }),
  z.object({ area: z.literal("limitsRemoved"), name: z.string() }),
]);
const imported = z.object({
  ok: z.boolean(), applied: z.boolean(), errors: z.array(issue), notes: z.array(issue), changes: z.array(changes),
});
const limitsFile = z.object({
  version: z.number(),
  plans: z.array(z.object({
    group: z.string(), aiModels: z.string().optional(), aiActions: z.number().optional(),
    aiTokens: z.number().nullish(), aiAfter: z.string().optional(), aiAfterTokens: z.number().nullish(),
    transcribeMinutes: z.number().optional(), transcribeMaxMinutes: z.number().optional(),
    transcribeLive: z.boolean().optional(), publicMinAgeDays: z.number().optional(),
    publicDaily: z.number().optional(), callsMediaServer: z.boolean().optional(),
  })),
  flowplan: z.object({
    groups: z.array(z.object({ workspaceGroup: z.object({ group: z.string() }) })).optional(),
    aiQuota: z.object({
      unit: z.string(), defaultTokens: z.number().optional(), defaultActions: z.number().optional(),
      defaultAfter: z.string().optional(), defaultAfterTokens: z.number().optional(),
    }),
  }),
  _skipped: z.array(z.string()).optional(),
});
const exportFile = async () => {
  const file = await command(admin, { action: "admin.limitsExport" });
  assertRawReply(file, limitsFile);
  return file;
};
function copyFile(file: z.input<typeof limitsFile>) {
  const copy: unknown = JSON.parse(JSON.stringify(file));
  assertRawReply(copy, limitsFile);
  return copy;
}
function planFor(file: z.input<typeof limitsFile>, group: string) {
  const plan = file.plans.find((p) => p.group === group);
  assert.ok(plan, group);
  return plan;
}
const importFile = async <File extends string | { version: number }>(file: File, dryRun: boolean, who: Identity = admin) => {
  const result = await command(who, { action: "admin.limitsImport", file, dryRun });
  assertRawReply(result, imported);
  return result;
};
const snapshot = async () => ({
  limits: await all("SELECT target,limits FROM group_limits ORDER BY target"),
  quota: await all("SELECT scope,target,exempt,limits,after_model,after_kind FROM ai_quota_rules ORDER BY scope,target"),
  models: await all("SELECT scope,target,model,kind FROM ai_model_rules ORDER BY scope,target"),
  settings: await all("SELECT key,value FROM instance_settings WHERE key<>'limitsFile' ORDER BY key"),
});

test("model families: the instance's model of a family, “all” the most capable", () => {
  const options = Object.values(MODELS);
  const prices = [{ model: MODELS.opus, input: 15, output: 75 }];
  assert.equal(familyModel("haiku", options, []), MODELS.haiku);
  assert.equal(familyModel("sonnet", [...options, "claude-sonnet-4-5"], []), MODELS.sonnet);
  assert.equal(familyModel("opus", ["llama3"], []), null);
  assert.equal(allModel(options, prices), MODELS.opus);
  assert.equal(allModel([MODELS.haiku, MODELS.sonnet], []), MODELS.sonnet);
  assert.equal(allModel(["llama3"], []), null);
});

test("validation: every error with its JSON path, nothing written", async () => {
  const before = await snapshot();
  const bad = sample();
  bad.plans[0].storageMb = -5;
  bad.plans[0].aiAfter = "gpt-9";
  bad.plans[1].kind = "premium";
  Object.assign(bad.plans[2], { typo: 1 });
  bad.plans.push({ group: "Flowplan Team", kind: "team" }, { group: "Flowplan Team", kind: "team" });
  bad.flowplan.moreLimitsUrl = "ftp://x";
  Object.assign(bad.flowplan.aiQuota, { period: "decade" });
  Object.assign(bad.flowplan, { colour: "blue" });
  const r = await importFile(JSON.stringify(bad), true);
  assert.equal(r.ok, false);
  const paths = r.errors.map((e) => `${e.path} ${e.code}`).sort();
  assert.deepEqual(paths, [
    "flowplan.aiQuota.period invalid",
    "flowplan.colour unknown_field",
    "flowplan.moreLimitsUrl invalid_url",
    "plans[0].storageMb out_of_range",
    "plans[1].kind invalid",
    "plans[2].typo unknown_field",
    "plans[4].group duplicate",
  ]);
  assert.deepEqual(r.changes, []);
  // A model the instance does not know: the list of the allowed ones.
  const model = sample();
  model.plans[0].aiAfter = "gpt-9";
  const m = await importFile(model, true);
  assert.deepEqual(m.errors, [{ path: "plans[0].aiAfter", code: "unknown_model", value: "gpt-9", allowed: [MODELS.haiku, MODELS.opus, MODELS.sonnet].sort() }]);
  // Invalid JSON: the line.
  assert.deepEqual((await importFile('{\n "version": 1,\n "plans": [,]\n}', true)).errors.map((e) => e.code), ["invalid_json"]);
  assert.deepEqual((await importFile({ version: 2 }, true)).errors, [{ path: "version", code: "unsupported" }]);
  // Applying a file with errors is refused, nothing changes.
  await assert.rejects(importFile(bad, false), /Fehler/);
  assert.deepEqual(await snapshot(), before);
});

test("a file exported by flowplan-billing with Creem's plan keys is accepted", async () => {
  const file = sample();
  delete file.plans[0].paddle;
  file.plans[0].creem = { name: "Flowplan Plus", description: "", taxCategory: "saas" };
  const r = await importFile(JSON.stringify(file), true);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

test("dry run lists every change and writes nothing; applying maps every plan; again: no changes", async () => {
  const before = await snapshot();
  const dry = await importFile(JSON.stringify(sample()), true);
  assert.equal(dry.ok, true, JSON.stringify(dry.errors));
  assert.equal(dry.applied, false);
  assert.deepEqual(await snapshot(), before);
  assert.ok(dry.changes.some((c) => c.area === "limits" && c.name === "Flowplan Plus" && c.field === "storageMb" && c.after === 25600));
  assert.ok(dry.changes.some((c) => c.area === "quota" && c.scope === "group" && c.name === "Flowplan Pro" && c.before === null && c.after?.actions === 5000 && c.after.after === MODELS.haiku));
  assert.ok(dry.changes.some((c) => c.area === "setting" && c.field === "unit" && c.after === "cost"));
  // Pro's 20,480 MB upload is capped at the server's 10,240 MB (10 GB), with a note.
  assert.deepEqual(dry.notes, [{ path: "plans[1].uploadMb", code: "capped", max: 10240 }]);

  const applied = await importFile(sample(), false);
  assert.equal(applied.applied, true);
  assert.equal(applied.changes.length, dry.changes.length);
  // Group limits: the add-on as storage mode "add", without an upload.
  const limits = Object.fromEntries((await all<{ target: string; limits: string }>("SELECT target,limits FROM group_limits")).map((r) => [r.target, JSON.parse(r.limits)]));
  assert.deepEqual(limits, {
    "dir:Flowplan Plus": { storageMb: 25600, uploadMb: 1024 },
    "dir:Flowplan Pro": { storageMb: 102400, workspaces: 50, uploadMb: 10240 },
    "dir:Flowplan +50 GB": { storageMb: 51200, storageMode: "add" },
  });
  // AI quota rules in cost: actions × 0.02 USD per month; the add-on has none.
  assert.equal((await quotaSettings()).unit, "cost");
  const rules = Object.fromEntries((await quotaRules()).map((r) => [`${r.scope}|${r.target}`, r]));
  assert.deepEqual(Object.keys(rules).sort(), ["default|", "group|dir:Flowplan Plus", "group|dir:Flowplan Pro", "instance|"]);
  assert.deepEqual(rules["group|dir:Flowplan Plus"].limits, { month: 20 });
  assert.equal(rules["group|dir:Flowplan Plus"].after, MODELS.haiku);
  assert.equal(rules["group|dir:Flowplan Plus"].afterKind, "anthropic");
  assert.deepEqual(rules["group|dir:Flowplan Pro"].limits, { month: 100 });
  assert.deepEqual(rules["default|"].limits, { month: 0.6 });
  assert.equal(rules["default|"].after ?? null, null);
  assert.deepEqual(rules["instance|"].limits, { month: 50 });
  // Model rules: sonnet → the instance's Sonnet, all → Opus.
  assert.deepEqual(
    (await modelRules()).map((r) => [r.target, r.model, r.kind]),
    [
      ["dir:Flowplan Plus", MODELS.sonnet, "anthropic"],
      ["dir:Flowplan Pro", MODELS.opus, "anthropic"],
    ],
  );
  const s = await instanceSettings();
  assert.equal(s.defaultUserStorageMb, 500);
  assert.equal(s.maxUploadMb, 10);
  assert.equal(s.moreLimitsUrl, "https://billing.flowplan.org/preise");
  // Mara (Flowplan Plus) gets the plan's storage.
  assert.equal((await userLimitDetails(member.id)).values.storageMb, 25600);
  // Every change is audited.
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM audit WHERE action='admin.limitsImport'"))!.n), applied.changes.length);

  // The same file again: no changes, nothing written.
  const again = await importFile(sample(), false);
  assert.deepEqual([again.applied, again.changes], [false, []]);
});

test("export → import round trip has no changes; workspace groups by name; _skipped", async () => {
  const wid = id();
  await run("INSERT INTO workspaces(id,name) VALUES(?,?)", wid, "Agentur");
  const gid = id();
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", gid, wid, "Design");
  await run("INSERT INTO group_limits(target,limits,updated_at) VALUES(?,?,?)", gid, JSON.stringify({ storageMb: 3000 }), Date.now());
  await run("INSERT INTO ai_quota_rules(scope,target,exempt,limits,updated_at) VALUES('role','guest',0,?,?)", JSON.stringify({ day: 1 }), Date.now());
  const file = await exportFile();
  assert.equal(file.version, 1);
  const plus = planFor(file, "Flowplan Plus");
  assert.deepEqual(plus, { group: "Flowplan Plus", kind: "plan", storageMb: 25600, uploadMb: 1024, aiActions: 1000, aiAfter: "haiku", aiModels: "sonnet" });
  assert.deepEqual(planFor(file, "Flowplan Pro").aiModels, "all");
  assert.deepEqual(planFor(file, "Flowplan +50 GB"), { group: "Flowplan +50 GB", kind: "addon", storageMb: 51200 });
  assert.deepEqual(file.flowplan.groups, [{ workspaceGroup: { workspace: "Agentur", group: "Design" }, kind: "plan", storageMb: 3000 }]);
  assert.deepEqual(file.flowplan.aiQuota, { period: "month", unit: "cost", costPerAction: 0.02, defaultActions: 30, defaultAfter: "off", instanceCapUsd: 50 });
  assert.ok(file._skipped);
  assert.ok(file._skipped.some((s: string) => s.includes("role guest")));
  const r = await importFile(JSON.stringify(file), true);
  assert.deepEqual([r.ok, r.changes], [true, []]);
  await run("DELETE FROM ai_quota_rules WHERE scope='role'");
  await run("DELETE FROM group_limits WHERE target=?", gid);
});

test("one transaction: a failing write leaves everything as it was", async () => {
  const before = await snapshot();
  const file = sample();
  file.plans[0].storageMb = 30000;
  file.flowplan.defaults.storageMb = 700;
  // A trigger makes the AI rule's write fail after the limits were written.
  if (onPostgres) {
    await run("CREATE FUNCTION fail_quota_fn() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'boom'; END $f$");
    await run("CREATE TRIGGER fail_quota BEFORE UPDATE OR INSERT ON ai_quota_rules FOR EACH ROW EXECUTE FUNCTION fail_quota_fn()");
  } else {
    await run("CREATE TRIGGER fail_quota BEFORE UPDATE ON ai_quota_rules BEGIN SELECT RAISE(ABORT, 'boom'); END");
  }
  file.plans[0].aiActions = 2000;
  try {
    await assert.rejects(importFile(file, false));
  } finally {
    if (onPostgres) {
      await run("DROP TRIGGER fail_quota ON ai_quota_rules");
      await run("DROP FUNCTION fail_quota_fn()");
    } else await run("DROP TRIGGER fail_quota");
  }
  assert.deepEqual(await snapshot(), before);
});

test("removeMissing: directory groups not in the file lose their limits and rules; default keeps them", async () => {
  await run("INSERT INTO group_limits(target,limits,updated_at) VALUES(?,?,?)", "dir:Old plan", JSON.stringify({ storageMb: 1 }), Date.now());
  await run("INSERT INTO ai_model_rules(scope,target,model,kind,updated_at) VALUES('group','dir:Old plan',?,'anthropic',?)", MODELS.haiku, Date.now());
  const file = sample();
  assert.deepEqual((await importFile(file, true)).changes, []);
  file.flowplan.removeMissing = true;
  const r = await importFile(file, false);
  assert.deepEqual(
    r.changes.map((c) => [c.area, "name" in c ? c.name : ""]),
    [
      ["limitsRemoved", "Old plan"],
      ["model", "Old plan"],
    ],
  );
  assert.equal(await one("SELECT 1 FROM group_limits WHERE target='dir:Old plan'"), undefined);
  assert.equal(await one("SELECT 1 FROM ai_model_rules WHERE target='dir:Old plan'"), undefined);
  assert.ok(await one("SELECT 1 FROM group_limits WHERE target='dir:Flowplan Plus'"));
});

test("changes: before → after; null removes; an add-on with actions gets an AI rule", async () => {
  const file = sample();
  file.plans[0].storageMb = 2000;
  file.plans[1].aiAfter = "off";
  file.plans[2].aiActions = 500;
  file.plans[2].workspaces = null;
  file.plans.push({ group: "Flowplan Team", kind: "team", aiModel: MODELS.sonnet });
  const r = await importFile(file, false);
  const plus = r.changes.find((c) => c.area === "limits" && c.name === "Flowplan Plus");
  assert.deepEqual(plus, { area: "limits", target: "dir:Flowplan Plus", name: "Flowplan Plus", field: "storageMb", before: 25600, after: 2000 });
  const pro = r.changes.find((c) => c.area === "quota" && c.name === "Flowplan Pro");
  assert.ok(pro && pro.area === "quota" && pro.before?.after === MODELS.haiku && pro.after?.after === null);
  const addon = (await quotaRules()).find((q) => q.target === "dir:Flowplan +50 GB");
  assert.deepEqual(addon?.limits, { month: 10 });
  assert.ok((await modelRules()).some((m) => m.target === "dir:Flowplan Team" && m.model === MODELS.sonnet));
  // aiActions null removes the group's rule.
  const remove = sample();
  remove.plans[0].aiActions = null;
  await importFile(remove, false);
  assert.equal((await quotaRules()).find((q) => q.target === "dir:Flowplan Plus"), undefined);
});

test("AI families need a model of the instance; cost needs the right currency", async () => {
  const file = sample();
  await command(admin, { action: "admin.ai", settings: { currency: "EUR" } });
  try {
    const r = await importFile(file, true);
    assert.deepEqual(r.errors, [{ path: "flowplan.aiQuota.instanceCapUsd", code: "currency_mismatch", allowed: ["instanceCap"], value: "EUR" }]);
  } finally {
    await command(admin, { action: "admin.ai", settings: { currency: "USD" } });
  }
  await command(admin, { action: "admin.ai", settings: { provider: { kind: "openai", baseUrl: "http://127.0.0.1:9/v1", model: "llama3", embeddingModel: "" }, prices: [] } });
  try {
    const r = await importFile(file, true);
    const codes = r.errors.map((e) => `${e.path} ${e.code}`);
    assert.ok(codes.includes("plans[0].aiAfter no_family_model"), codes.join());
    assert.ok(codes.includes("plans[0].aiModels no_family_model"));
    assert.ok(codes.includes("flowplan.aiQuota.unit no_prices"));
    assert.deepEqual(r.errors.find((e) => e.path === "plans[0].aiAfter")?.allowed, ["llama3"]);
  } finally {
    await command(admin, {
      action: "admin.ai",
      settings: {
        provider: { kind: "anthropic", baseUrl: "http://127.0.0.1:9", model: MODELS.haiku, embeddingModel: "" },
        prices: Object.values(MODELS).map((model) => ({ model, input: 1, output: 1 })),
      },
    });
  }
});

test("members and API tokens are refused", async () => {
  await assert.rejects(command(member, { action: "admin.limitsImport", file: sample(), dryRun: true }), (e: { status?: number }) => e.status === 403);
  await assert.rejects(command(member, { action: "admin.limitsExport" }), (e: { status?: number }) => e.status === 403);
  const token: Identity = { ...admin, apiScope: "write" };
  await assert.rejects(command(token, { action: "admin.limitsExport" }), (e: { status?: number }) => e.status === 403);
  await assert.rejects(command(token, { action: "admin.limitsImport", file: sample(), dryRun: true }), (e: { status?: number }) => e.status === 403);
});

test("aiTokens: tokens per period directly with the unit tokens, aiActions still read; cost needs actions", async () => {
  // The instance counts in cost: tokens alone are an error, next to actions a note.
  const costly = sample();
  costly.plans[0].aiTokens = 5_000_000;
  delete costly.plans[0].aiActions;
  costly.flowplan.aiQuota.defaultTokens = 150_000;
  delete costly.flowplan.aiQuota.defaultActions;
  const refused = await importFile(costly, true);
  assert.equal(refused.ok, false);
  assert.deepEqual(
    refused.errors.map((e) => `${e.path} ${e.code} ${e.value}`).sort(),
    ["flowplan.aiQuota.defaultTokens tokens_need_unit cost", "plans[0].aiTokens tokens_need_unit cost"],
  );
  const both = sample();
  both.plans[0].aiTokens = 5_000_000;
  const ignored = await importFile(both, true);
  assert.equal(ignored.ok, true);
  assert.deepEqual(ignored.notes.filter((n) => n.code !== "capped"), [{ path: "plans[0].aiTokens", code: "tokens_ignored", value: "cost" }]);

  // With the unit tokens: aiTokens without conversion, and it wins over aiActions.
  const file = sample();
  file.flowplan.aiQuota = { unit: "tokens", defaultTokens: 150_000, defaultAfter: "off", instanceCapTokens: 900_000_000 };
  file.plans[0].aiTokens = 5_000_000;
  file.plans[1].aiTokens = 20_000_000;
  delete file.plans[1].aiActions;
  file.plans.push({ group: "Flowplan Old", kind: "plan", aiActions: 200, aiAfter: "off" });
  const dry = await importFile(file, true);
  assert.equal(dry.ok, true, JSON.stringify(dry.errors));
  assert.deepEqual(dry.notes.filter((n) => n.code !== "capped"), [{ path: "plans[0].aiActions", code: "tokens_win", value: "aiTokens" }]);
  const plusChange = dry.changes.find((c) => c.area === "quota" && c.name === "Flowplan Plus");
  assert.ok(plusChange?.area === "quota" && plusChange.after?.limit === 5_000_000 && plusChange.after.actions === null, JSON.stringify(plusChange));
  assert.equal((await importFile(file, false)).applied, true);
  const rules = Object.fromEntries((await quotaRules()).map((r) => [`${r.scope}|${r.target}`, r]));
  assert.equal((await quotaSettings()).unit, "tokens");
  assert.deepEqual(rules["group|dir:Flowplan Plus"].limits, { month: 5_000_000 });
  assert.deepEqual(rules["group|dir:Flowplan Pro"].limits, { month: 20_000_000 });
  // An older file's actions: converted with tokensPerAction (5,000).
  assert.deepEqual(rules["group|dir:Flowplan Old"].limits, { month: 1_000_000 });
  assert.deepEqual(rules["default|"].limits, { month: 150_000 });
  assert.deepEqual(rules["instance|"].limits, { month: 900_000_000 });

  // The export writes aiTokens (and defaultTokens) in the unit tokens; the round trip has no changes.
  const exported = await exportFile();
  const plus = planFor(exported, "Flowplan Plus");
  assert.equal(plus.aiTokens, 5_000_000);
  assert.equal(plus.aiActions, undefined);
  assert.equal(planFor(exported, "Flowplan Old").aiTokens, 1_000_000);
  assert.equal(exported.flowplan.aiQuota.defaultTokens, 150_000);
  assert.equal(exported.flowplan.aiQuota.defaultActions, undefined);
  assert.equal(exported.flowplan.aiQuota.unit, "tokens");
  const again = await importFile(JSON.stringify(exported), true);
  assert.deepEqual([again.ok, again.changes, again.notes], [true, [], []]);
  // aiTokens null removes the rule, as aiActions null does.
  const remove = copyFile(exported);
  planFor(remove, "Flowplan Old").aiTokens = null;
  await importFile(remove, false);
  assert.equal((await quotaRules()).find((q) => q.target === "dir:Flowplan Old"), undefined);
});

test("aiAfterTokens: the limit of the model after the quota, tokens only; export and import round trip", async () => {
  const base = await exportFile();
  assert.equal(base.flowplan.aiQuota.unit, "tokens");
  const file = copyFile(base);
  const plus = planFor(file, "Flowplan Plus");
  plus.aiAfter = "haiku";
  plus.aiAfterTokens = 20_000_000;
  file.flowplan.aiQuota.defaultAfter = "haiku";
  file.flowplan.aiQuota.defaultAfterTokens = 1_000_000;
  const dry = await importFile(file, true);
  assert.equal(dry.ok, true, JSON.stringify(dry.errors));
  const change = dry.changes.find((c) => c.area === "quota" && c.name === "Flowplan Plus");
  assert.ok(change?.area === "quota" && change.after?.after === MODELS.haiku && change.after.afterLimit === 20_000_000, JSON.stringify(change));
  assert.equal((await importFile(file, false)).applied, true);
  const rules = Object.fromEntries((await quotaRules()).map((r) => [`${r.scope}|${r.target}`, r]));
  assert.deepEqual(rules["group|dir:Flowplan Plus"].afterLimits, { month: 20_000_000 });
  assert.equal(rules["group|dir:Flowplan Plus"].after, MODELS.haiku);
  assert.deepEqual(rules["default|"].afterLimits, { month: 1_000_000 });
  // Exported again, and a round trip without changes.
  const exported = await exportFile();
  assert.equal(planFor(exported, "Flowplan Plus").aiAfterTokens, 20_000_000);
  assert.equal(exported.flowplan.aiQuota.defaultAfterTokens, 1_000_000);
  assert.deepEqual((await importFile(JSON.stringify(exported), true)).changes, []);
  // null: unlimited again; "off" drops the limit with the model.
  const open = copyFile(exported);
  planFor(open, "Flowplan Plus").aiAfterTokens = null;
  open.flowplan.aiQuota.defaultAfter = "off";
  await importFile(open, false);
  const after = Object.fromEntries((await quotaRules()).map((r) => [`${r.scope}|${r.target}`, r]));
  assert.equal(after["group|dir:Flowplan Plus"].afterLimits, undefined);
  assert.equal(after["group|dir:Flowplan Plus"].after, MODELS.haiku);
  assert.equal(after["default|"].after, undefined);
  assert.equal(await one("SELECT 1 x FROM ai_quota_rules WHERE scope='default' AND after_limits IS NOT NULL"), undefined);
  // With the unit cost: an error that explains it.
  const cost = copyFile(exported);
  cost.flowplan.aiQuota = { unit: "cost", defaultAfter: "haiku", defaultAfterTokens: 5 };
  const refused = await importFile(cost, true);
  assert.ok(refused.errors.some((e) => e.path === "flowplan.aiQuota.defaultAfterTokens" && e.code === "tokens_need_unit"), JSON.stringify(refused.errors));
});

test("transcription (#817) and public sharing (#819): per plan and group, null removes, add-ons only when given, validation, round trip", async () => {
  const rows = async () => Object.fromEntries((await all<{ target: string; limits: string }>("SELECT target,limits FROM group_limits")).map((r) => [r.target, JSON.parse(r.limits)]));
  const wg = (await one<{ id: string }>("SELECT g.id FROM groups g JOIN workspaces w ON w.id=g.workspace_id WHERE w.name='Agentur' AND g.name='Design'"))!.id;
  const start = await rows();
  const file = () => ({
    version: 1,
    plans: [
      // Creem's metadata holds strings: "true"/"false" are read as booleans.
      { group: "Flowplan Plus", kind: "plan", transcribeMinutes: 600, transcribeMaxMinutes: 60, transcribeLive: "true", publicMinAgeDays: 7, publicDaily: 20 },
      { group: "Flowplan Pro", kind: "plan", transcribeMinutes: 0, transcribeMaxMinutes: 500, transcribeLive: false },
      { group: "Flowplan +50 GB", kind: "addon", storageMb: 51200 },
    ],
    flowplan: { groups: [{ workspaceGroup: { workspace: "Agentur", group: "Design" }, transcribeMinutes: 120 }] },
  });
  // The check lists every change, notes the cap and writes nothing.
  const dry = await importFile(file(), true);
  assert.equal(dry.ok, true, JSON.stringify(dry.errors));
  assert.deepEqual(await rows(), start);
  assert.deepEqual(dry.notes, [{ path: "plans[1].transcribeMaxMinutes", code: "capped", max: 120, value: "minutes" }]);
  const fields = dry.changes.map((c) => (c.area === "limits" ? `${c.name} ${c.field} ${c.before} → ${c.after}` : c.area)).sort();
  assert.deepEqual(fields, [
    "Agentur · Design transcriptionMinutes null → 120",
    "Flowplan Plus liveTranscription null → true",
    "Flowplan Plus publicDaily null → 20",
    "Flowplan Plus publicMinAgeDays null → 7",
    "Flowplan Plus recordingMaxMinutes null → 60",
    "Flowplan Plus transcriptionMinutes null → 600",
    "Flowplan Pro liveTranscription null → false",
    "Flowplan Pro recordingMaxMinutes null → 120",
    "Flowplan Pro transcriptionMinutes null → 0",
  ]);
  const audited = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM audit WHERE action='admin.limitsImport'"))!.n);
  const auditBefore = await audited();
  const applied = await importFile(file(), false);
  assert.equal(applied.applied, true);
  assert.equal((await audited()) - auditBefore, dry.changes.length);
  const after = await rows();
  // The other fields of each row are kept; the add-on without the keys is untouched.
  assert.deepEqual(after["dir:Flowplan Plus"], { ...start["dir:Flowplan Plus"], transcriptionMinutes: 600, recordingMaxMinutes: 60, liveTranscription: true, publicMinAgeDays: 7, publicDaily: 20 });
  assert.deepEqual(after["dir:Flowplan Pro"], { ...start["dir:Flowplan Pro"], transcriptionMinutes: 0, recordingMaxMinutes: 120, liveTranscription: false });
  assert.deepEqual(after["dir:Flowplan +50 GB"], start["dir:Flowplan +50 GB"]);
  assert.deepEqual(after[wg], { transcriptionMinutes: 120 });
  // Mara (Flowplan Plus) gets the plan's minutes and live transcription.
  const values = (await userLimitDetails(member.id)).values;
  assert.deepEqual([values.transcriptionMinutes, values.recordingMaxMinutes, values.liveTranscription, values.publicMinAgeDays, values.publicDaily], [600, 60, true, 7, 20]);
  // Again: no changes.
  assert.deepEqual((await importFile(file(), false)).changes, []);

  // The export writes them; its round trip has no changes.
  const exported = await exportFile();
  const plus = planFor(exported, "Flowplan Plus");
  assert.deepEqual([plus.transcribeMinutes, plus.transcribeMaxMinutes, plus.transcribeLive, plus.publicMinAgeDays, plus.publicDaily], [600, 60, true, 7, 20]);
  assert.equal(planFor(exported, "Flowplan Pro").transcribeLive, false);
  assert.equal("transcribeMinutes" in planFor(exported, "Flowplan +50 GB"), false);
  assert.ok(exported.flowplan.groups);
  assert.deepEqual(exported.flowplan.groups.find((g) => g.workspaceGroup?.group === "Design"), { workspaceGroup: { workspace: "Agentur", group: "Design" }, kind: "plan", transcribeMinutes: 120 });
  assert.deepEqual((await importFile(JSON.stringify(exported), true)).changes, []);

  // null removes the group's value; an add-on gets them only when given.
  const more = {
    version: 1,
    plans: [
      { group: "Flowplan Plus", kind: "plan", transcribeMinutes: null, transcribeLive: null, publicDaily: null },
      { group: "Flowplan +50 GB", kind: "addon", transcribeMinutes: 300 },
    ],
  };
  assert.equal((await importFile(more, false)).applied, true);
  const removed = await rows();
  assert.deepEqual(removed["dir:Flowplan Plus"], { ...start["dir:Flowplan Plus"], recordingMaxMinutes: 60, publicMinAgeDays: 7 });
  assert.deepEqual(removed["dir:Flowplan +50 GB"], { ...start["dir:Flowplan +50 GB"], transcriptionMinutes: 300 });
  assert.deepEqual((await importFile(more, false)).changes, []);

  // Types and ranges, each with its JSON path; nothing written.
  const bad = {
    version: 1,
    plans: [
      { group: "Flowplan Plus", kind: "plan", transcribeMinutes: -1, transcribeMaxMinutes: 1.5, transcribeLive: "yes", publicMinAgeDays: 4000, publicDaily: 20_000 },
      { group: "Flowplan Pro", kind: "plan", transcribeMinutes: "60", transcribeMinute: 5 },
    ],
    flowplan: { groups: [{ workspaceGroup: { workspace: "Agentur", group: "Design" }, transcribeLive: 1, transcribeMinutes: 2_000_000 }] },
  };
  const refused = await importFile(bad, true);
  assert.deepEqual(
    refused.errors.map((e) => `${e.path} ${e.code}`).sort(),
    [
      "flowplan.groups[0].transcribeLive invalid",
      "flowplan.groups[0].transcribeMinutes out_of_range",
      "plans[0].publicDaily out_of_range",
      "plans[0].publicMinAgeDays out_of_range",
      "plans[0].transcribeLive invalid",
      "plans[0].transcribeMaxMinutes invalid",
      "plans[0].transcribeMinutes out_of_range",
      "plans[1].transcribeMinute unknown_field",
      "plans[1].transcribeMinutes invalid",
    ],
  );
  assert.deepEqual(refused.errors.find((e) => e.path === "plans[0].transcribeLive")?.allowed, ["true", "false"]);
  await assert.rejects(importFile(bad, false), /Fehler/);
  assert.deepEqual(await rows(), removed);
});

test("the media server for calls: callsMediaServer per plan (boolean or string), null removes, validation, round trip", async () => {
  const rows = async () => Object.fromEntries((await all<{ target: string; limits: string }>("SELECT target,limits FROM group_limits")).map((r) => [r.target, JSON.parse(r.limits)]));
  const start = await rows();
  // Creem's metadata holds strings: "true"/"false" are read as booleans, like transcribeLive.
  const file = { version: 1, plans: [{ group: "Flowplan Plus", kind: "plan", callsMediaServer: "true" }, { group: "Flowplan Pro", kind: "plan", callsMediaServer: false }] };
  const dry = await importFile(file, true);
  assert.equal(dry.ok, true, JSON.stringify(dry.errors));
  assert.deepEqual(dry.changes.map((c) => (c.area === "limits" ? `${c.name} ${c.field} ${c.before} → ${c.after}` : c.area)).sort(), ["Flowplan Plus mediaServer null → true", "Flowplan Pro mediaServer null → false"]);
  assert.equal((await importFile(file, false)).applied, true);
  const after = await rows();
  assert.deepEqual(after["dir:Flowplan Plus"], { ...start["dir:Flowplan Plus"], mediaServer: true });
  assert.deepEqual(after["dir:Flowplan Pro"], { ...start["dir:Flowplan Pro"], mediaServer: false });
  // Mara (Flowplan Plus) may start calls over the media server.
  const details = await userLimitDetails(member.id);
  assert.equal(details.values.mediaServer, true);
  assert.deepEqual(details.sources.mediaServer, { from: "group", group: "dir:Flowplan Plus" });
  // The export writes it; its round trip has no changes.
  const exported = await exportFile();
  assert.equal(planFor(exported, "Flowplan Plus").callsMediaServer, true);
  assert.equal(planFor(exported, "Flowplan Pro").callsMediaServer, false);
  assert.deepEqual((await importFile(JSON.stringify(exported), true)).changes, []);
  // Anything but a boolean or "true"/"false" is refused with its path.
  const refused = await importFile({ version: 1, plans: [{ group: "Flowplan Plus", kind: "plan", callsMediaServer: "yes" }] }, true);
  assert.deepEqual(refused.errors.map((e) => `${e.path} ${e.code}`), ["plans[0].callsMediaServer invalid"]);
  assert.deepEqual(refused.errors[0].allowed, ["true", "false"]);
  // null removes the group's value.
  const cleared = await importFile({ version: 1, plans: [{ group: "Flowplan Plus", kind: "plan", callsMediaServer: null }, { group: "Flowplan Pro", kind: "plan", callsMediaServer: null }] }, false);
  assert.equal(cleared.applied, true);
  assert.deepEqual(await rows(), start);
});

// The export's text and what an import stores, pinned to the byte: the
// queries behind them (modules/admin-console/limits-file.ts, user-limits.ts) moved
// to the query builder without changing either.
test("byte-identical: the export text, a unit change's dry run and the stored rows", async () => {
  const wid = id(), other = id();
  await run("INSERT INTO workspaces(id,name) VALUES(?,?)", wid, "Studio");
  await run("INSERT INTO workspaces(id,name) VALUES(?,?)", other, "Studio");
  const gid = id(), twin = id(), solo = id();
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", gid, wid, "Ton");
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", twin, other, "Ton");
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", solo, wid, "Bild");
  await run("INSERT INTO group_limits(target,limits,updated_at) VALUES(?,?,?)", gid, JSON.stringify({ storageMb: 700 }), 1);
  await run("INSERT INTO group_limits(target,limits,updated_at) VALUES(?,?,?)", solo, JSON.stringify({ storageMb: 300, storageMode: "add" }), 1);
  await run("INSERT INTO ai_quota_rules(scope,target,exempt,limits,updated_at) VALUES('user',?,0,?,?)", member.id, JSON.stringify({ month: 2 }), 1);
  try {
    const file = await exportFile();
    const ids = (s: string) => s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (m) => (m === gid ? "<gid>" : m === solo ? "<solo>" : m === member.id ? "<member>" : "<id>"));
    const text = ids(JSON.stringify({ ...file, _exportedAt: "<at>" }));
    // Another unit: the rules the file leaves alone, the single person's by name, lose their numbers.
    const dry = await importFile({ version: 1, flowplan: { aiQuota: { unit: "cost", costPerAction: 0.01 } } }, true);
    const changes = ids(JSON.stringify(dry.changes));
    const applied = await importFile({ version: 1, plans: [{ group: "Flowplan Neu", kind: "plan", storageMb: 10, aiActions: 5, aiModels: "haiku" }], flowplan: { groups: [{ workspaceGroup: { workspace: "Studio", group: "Bild" }, kind: "addon", storageMb: 400 }] } }, false);
    assert.equal(applied.applied, true, JSON.stringify(applied.errors));
    // Row order by random ids is not stable: each table's rows sorted after the ids are replaced.
    const stored = JSON.stringify(Object.entries(await snapshot()).map(([k, rows]) => [k, rows.map((r) => ids(JSON.stringify(r))).sort()]));
    // The AI quota's default time zone is the host's: named <tz> on both sides.
    const tz = (s: string, zone: string) => s.split(zone).join("<tz>");
    const actual = tz(JSON.stringify({ text, changes, stored }), Intl.DateTimeFormat().resolvedOptions().timeZone);
    assert.equal(actual, tz(LIMITS_GOLDEN, "Asia/Tokyo"));
  } finally {
    await run("DELETE FROM ai_quota_rules WHERE scope='user'");
    await run("DELETE FROM group_limits WHERE target IN (?,?)", gid, solo);
    await run("DELETE FROM ai_quota_rules WHERE target IN ('dir:Flowplan Neu',?)", solo);
    await run("DELETE FROM ai_model_rules WHERE target IN ('dir:Flowplan Neu',?)", solo);
    await run("DELETE FROM group_limits WHERE target='dir:Flowplan Neu'");
  }
});
// Captured from the raw SQL before the conversion.
const LIMITS_GOLDEN = "{\"text\":\"{\\\"version\\\":1,\\\"_exportedAt\\\":\\\"<at>\\\",\\\"plans\\\":[{\\\"group\\\":\\\"Flowplan +50 GB\\\",\\\"kind\\\":\\\"addon\\\",\\\"storageMb\\\":51200,\\\"transcribeMinutes\\\":300,\\\"aiModels\\\":\\\"haiku\\\"},{\\\"group\\\":\\\"Flowplan Plus\\\",\\\"kind\\\":\\\"plan\\\",\\\"storageMb\\\":25600,\\\"uploadMb\\\":1024,\\\"transcribeMaxMinutes\\\":60,\\\"publicMinAgeDays\\\":7,\\\"aiTokens\\\":5000000,\\\"aiAfter\\\":\\\"haiku\\\",\\\"aiModels\\\":\\\"sonnet\\\"},{\\\"group\\\":\\\"Flowplan Pro\\\",\\\"kind\\\":\\\"plan\\\",\\\"storageMb\\\":102400,\\\"uploadMb\\\":10240,\\\"workspaces\\\":50,\\\"transcribeMinutes\\\":0,\\\"transcribeMaxMinutes\\\":120,\\\"transcribeLive\\\":false,\\\"aiTokens\\\":20000000,\\\"aiAfter\\\":\\\"haiku\\\",\\\"aiModels\\\":\\\"all\\\"},{\\\"group\\\":\\\"Flowplan Team\\\",\\\"kind\\\":\\\"plan\\\",\\\"aiModels\\\":\\\"sonnet\\\"}],\\\"flowplan\\\":{\\\"defaults\\\":{\\\"storageMb\\\":500,\\\"uploadMb\\\":10},\\\"aiQuota\\\":{\\\"period\\\":\\\"month\\\",\\\"unit\\\":\\\"tokens\\\",\\\"tokensPerAction\\\":5000,\\\"defaultTokens\\\":150000,\\\"defaultAfter\\\":\\\"off\\\",\\\"instanceCapTokens\\\":900000000},\\\"moreLimitsUrl\\\":\\\"https://billing.flowplan.org/preise\\\",\\\"removeMissing\\\":false,\\\"groups\\\":[{\\\"workspaceGroup\\\":{\\\"workspace\\\":\\\"Agentur\\\",\\\"group\\\":\\\"Design\\\"},\\\"kind\\\":\\\"plan\\\",\\\"transcribeMinutes\\\":120},{\\\"workspaceGroup\\\":{\\\"workspace\\\":\\\"Studio\\\",\\\"group\\\":\\\"Bild\\\"},\\\"kind\\\":\\\"addon\\\",\\\"storageMb\\\":300}]},\\\"_skipped\\\":[\\\"Studio · Ton: workspace group name not unique\\\",\\\"AI rule for a single person (not part of the file)\\\"]}\",\"changes\":\"[{\\\"area\\\":\\\"setting\\\",\\\"field\\\":\\\"unit\\\",\\\"before\\\":\\\"tokens\\\",\\\"after\\\":\\\"cost\\\"},{\\\"area\\\":\\\"quota\\\",\\\"scope\\\":\\\"default\\\",\\\"target\\\":\\\"\\\",\\\"name\\\":\\\"\\\",\\\"before\\\":{\\\"actions\\\":30,\\\"limit\\\":150000,\\\"period\\\":\\\"month\\\",\\\"exempt\\\":false,\\\"after\\\":null,\\\"otherPeriods\\\":false},\\\"after\\\":{\\\"actions\\\":null,\\\"limit\\\":null,\\\"period\\\":\\\"month\\\",\\\"exempt\\\":false,\\\"after\\\":null,\\\"otherPeriods\\\":false},\\\"unit\\\":\\\"cost\\\",\\\"currency\\\":\\\"USD\\\"},{\\\"area\\\":\\\"quota\\\",\\\"scope\\\":\\\"group\\\",\\\"target\\\":\\\"dir:Flowplan Plus\\\",\\\"name\\\":\\\"Flowplan Plus\\\",\\\"before\\\":{\\\"actions\\\":1000,\\\"limit\\\":5000000,\\\"period\\\":\\\"month\\\",\\\"exempt\\\":false,\\\"after\\\":\\\"claude-haiku-4-5\\\",\\\"otherPeriods\\\":false},\\\"after\\\":{\\\"actions\\\":null,\\\"limit\\\":null,\\\"period\\\":\\\"month\\\",\\\"exempt\\\":false,\\\"after\\\":\\\"claude-haiku-4-5\\\",\\\"otherPeriods\\\":false},\\\"unit\\\":\\\"cost\\\",\\\"currency\\\":\\\"USD\\\"},{\\\"area\\\":\\\"quota\\\",\\\"scope\\\":\\\"group\\\",\\\"target\\\":\\\"dir:Flowplan Pro\\\",\\\"name\\\":\\\"Flowplan Pro\\\",\\\"before\\\":{\\\"actions\\\":4000,\\\"limit\\\":20000000,\\\"period\\\":\\\"month\\\",\\\"exempt\\\":false,\\\"after\\\":\\\"claude-haiku-4-5\\\",\\\"otherPeriods\\\":false},\\\"after\\\":{\\\"actions\\\":null,\\\"limit\\\":null,\\\"period\\\":\\\"month\\\",\\\"exempt\\\":false,\\\"after\\\":\\\"claude-haiku-4-5\\\",\\\"otherPeriods\\\":false},\\\"unit\\\":\\\"cost\\\",\\\"currency\\\":\\\"USD\\\"},{\\\"area\\\":\\\"quota\\\",\\\"scope\\\":\\\"instance\\\",\\\"target\\\":\\\"\\\",\\\"name\\\":\\\"\\\",\\\"before\\\":{\\\"actions\\\":180000,\\\"limit\\\":900000000,\\\"period\\\":\\\"month\\\",\\\"exempt\\\":false,\\\"after\\\":null,\\\"otherPeriods\\\":false},\\\"after\\\":{\\\"actions\\\":null,\\\"limit\\\":null,\\\"period\\\":\\\"month\\\",\\\"exempt\\\":false,\\\"after\\\":null,\\\"otherPeriods\\\":false},\\\"unit\\\":\\\"cost\\\",\\\"currency\\\":\\\"USD\\\"},{\\\"area\\\":\\\"quota\\\",\\\"scope\\\":\\\"user\\\",\\\"target\\\":\\\"<member>\\\",\\\"name\\\":\\\"Mara\\\",\\\"before\\\":{\\\"actions\\\":0,\\\"limit\\\":2,\\\"period\\\":\\\"month\\\",\\\"exempt\\\":false,\\\"after\\\":null,\\\"otherPeriods\\\":false},\\\"after\\\":{\\\"actions\\\":null,\\\"limit\\\":null,\\\"period\\\":\\\"month\\\",\\\"exempt\\\":false,\\\"after\\\":null,\\\"otherPeriods\\\":false},\\\"unit\\\":\\\"cost\\\",\\\"currency\\\":\\\"USD\\\"}]\",\"stored\":\"[[\\\"limits\\\",[\\\"{\\\\\\\"target\\\\\\\":\\\\\\\"<gid>\\\\\\\",\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"storageMb\\\\\\\\\\\\\\\":700}\\\\\\\"}\\\",\\\"{\\\\\\\"target\\\\\\\":\\\\\\\"<id>\\\\\\\",\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"transcriptionMinutes\\\\\\\\\\\\\\\":120}\\\\\\\"}\\\",\\\"{\\\\\\\"target\\\\\\\":\\\\\\\"<solo>\\\\\\\",\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"storageMb\\\\\\\\\\\\\\\":400,\\\\\\\\\\\\\\\"storageMode\\\\\\\\\\\\\\\":\\\\\\\\\\\\\\\"add\\\\\\\\\\\\\\\"}\\\\\\\"}\\\",\\\"{\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan +50 GB\\\\\\\",\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"storageMb\\\\\\\\\\\\\\\":51200,\\\\\\\\\\\\\\\"transcriptionMinutes\\\\\\\\\\\\\\\":300,\\\\\\\\\\\\\\\"storageMode\\\\\\\\\\\\\\\":\\\\\\\\\\\\\\\"add\\\\\\\\\\\\\\\"}\\\\\\\"}\\\",\\\"{\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan Neu\\\\\\\",\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"storageMb\\\\\\\\\\\\\\\":10}\\\\\\\"}\\\",\\\"{\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan Plus\\\\\\\",\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"storageMb\\\\\\\\\\\\\\\":25600,\\\\\\\\\\\\\\\"uploadMb\\\\\\\\\\\\\\\":1024,\\\\\\\\\\\\\\\"recordingMaxMinutes\\\\\\\\\\\\\\\":60,\\\\\\\\\\\\\\\"publicMinAgeDays\\\\\\\\\\\\\\\":7}\\\\\\\"}\\\",\\\"{\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan Pro\\\\\\\",\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"storageMb\\\\\\\\\\\\\\\":102400,\\\\\\\\\\\\\\\"workspaces\\\\\\\\\\\\\\\":50,\\\\\\\\\\\\\\\"uploadMb\\\\\\\\\\\\\\\":10240,\\\\\\\\\\\\\\\"transcriptionMinutes\\\\\\\\\\\\\\\":0,\\\\\\\\\\\\\\\"recordingMaxMinutes\\\\\\\\\\\\\\\":120,\\\\\\\\\\\\\\\"liveTranscription\\\\\\\\\\\\\\\":false}\\\\\\\"}\\\"]],[\\\"quota\\\",[\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"default\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"\\\\\\\",\\\\\\\"exempt\\\\\\\":0,\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"month\\\\\\\\\\\\\\\":150000}\\\\\\\",\\\\\\\"after_model\\\\\\\":null,\\\\\\\"after_kind\\\\\\\":null}\\\",\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"group\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan +50 GB\\\\\\\",\\\\\\\"exempt\\\\\\\":0,\\\\\\\"limits\\\\\\\":\\\\\\\"{}\\\\\\\",\\\\\\\"after_model\\\\\\\":null,\\\\\\\"after_kind\\\\\\\":null}\\\",\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"group\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan Neu\\\\\\\",\\\\\\\"exempt\\\\\\\":0,\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"month\\\\\\\\\\\\\\\":25000}\\\\\\\",\\\\\\\"after_model\\\\\\\":null,\\\\\\\"after_kind\\\\\\\":null}\\\",\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"group\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan Plus\\\\\\\",\\\\\\\"exempt\\\\\\\":0,\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"month\\\\\\\\\\\\\\\":5000000}\\\\\\\",\\\\\\\"after_model\\\\\\\":\\\\\\\"claude-haiku-4-5\\\\\\\",\\\\\\\"after_kind\\\\\\\":\\\\\\\"anthropic\\\\\\\"}\\\",\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"group\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan Pro\\\\\\\",\\\\\\\"exempt\\\\\\\":0,\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"month\\\\\\\\\\\\\\\":20000000}\\\\\\\",\\\\\\\"after_model\\\\\\\":\\\\\\\"claude-haiku-4-5\\\\\\\",\\\\\\\"after_kind\\\\\\\":\\\\\\\"anthropic\\\\\\\"}\\\",\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"instance\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"\\\\\\\",\\\\\\\"exempt\\\\\\\":0,\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"month\\\\\\\\\\\\\\\":900000000}\\\\\\\",\\\\\\\"after_model\\\\\\\":null,\\\\\\\"after_kind\\\\\\\":null}\\\",\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"user\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"<member>\\\\\\\",\\\\\\\"exempt\\\\\\\":0,\\\\\\\"limits\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"month\\\\\\\\\\\\\\\":2}\\\\\\\",\\\\\\\"after_model\\\\\\\":null,\\\\\\\"after_kind\\\\\\\":null}\\\"]],[\\\"models\\\",[\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"group\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan +50 GB\\\\\\\",\\\\\\\"model\\\\\\\":\\\\\\\"claude-haiku-4-5\\\\\\\",\\\\\\\"kind\\\\\\\":\\\\\\\"anthropic\\\\\\\"}\\\",\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"group\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan Neu\\\\\\\",\\\\\\\"model\\\\\\\":\\\\\\\"claude-haiku-4-5\\\\\\\",\\\\\\\"kind\\\\\\\":\\\\\\\"anthropic\\\\\\\"}\\\",\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"group\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan Plus\\\\\\\",\\\\\\\"model\\\\\\\":\\\\\\\"claude-sonnet-4-6\\\\\\\",\\\\\\\"kind\\\\\\\":\\\\\\\"anthropic\\\\\\\"}\\\",\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"group\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan Pro\\\\\\\",\\\\\\\"model\\\\\\\":\\\\\\\"claude-opus-4-1\\\\\\\",\\\\\\\"kind\\\\\\\":\\\\\\\"anthropic\\\\\\\"}\\\",\\\"{\\\\\\\"scope\\\\\\\":\\\\\\\"group\\\\\\\",\\\\\\\"target\\\\\\\":\\\\\\\"dir:Flowplan Team\\\\\\\",\\\\\\\"model\\\\\\\":\\\\\\\"claude-sonnet-4-6\\\\\\\",\\\\\\\"kind\\\\\\\":\\\\\\\"anthropic\\\\\\\"}\\\"]],[\\\"settings\\\",[\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"aiQuota\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"{\\\\\\\\\\\\\\\"unit\\\\\\\\\\\\\\\":\\\\\\\\\\\\\\\"tokens\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"timeZone\\\\\\\\\\\\\\\":\\\\\\\\\\\\\\\"Asia/Tokyo\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"weekStart\\\\\\\\\\\\\\\":\\\\\\\\\\\\\\\"monday\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"warnAt\\\\\\\\\\\\\\\":80,\\\\\\\\\\\\\\\"workflowsCountInstance\\\\\\\\\\\\\\\":true}\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"allowSignup\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"false\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"allowWorkspaceCreation\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"announcement\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"appDays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"appSessions\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"backupInterval\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"daily\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"backupKeep\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"7\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"backupSchedule\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"callRecordingDays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"30\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"callTranscription\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"chatDefault\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"false\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"contentReports\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"contentReportsContact\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"customDomains\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"false\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"deadManSwitch\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"defaultQuotaMb\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"defaultUserStorageMb\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"500\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"defaultUserWorkspaces\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"deleteInactiveDays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"displayTimeZone\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"displays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"false\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"emergencyAccess\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"feedback\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"github\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"feedbackForm\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"fileVersionsDays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"90\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"fileVersionsMax\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"20\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"flowletNetworkOrigins\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"[]\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"flowlets\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"googleEmbeds\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"imageLibrary\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"imageLibraryProvider\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"auto\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"inactiveDays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"inviteLinks\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"mailClient\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"false\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"mailClientAi\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"false\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"mailClientMicrosoftId\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"mailClientSerial\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"mailClientShare\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"mailRelayAllowHosts\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"[]\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"mailRelayConnections\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"4\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"mailRelayDailyMb\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"2048\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"mailRelayDenyHosts\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"[]\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"marketplace\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"maxUploadMb\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"10\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"memberDisplays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"modulesDefault\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"[\\\\\\\\\\\\\\\"flashcards\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"notebooks\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"dashboards\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"workflows\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"drawio\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"forms\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"meetings\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"pdf\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"calendar\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"timetracking\\\\\\\\\\\\\\\",\\\\\\\\\\\\\\\"marketplace\\\\\\\\\\\\\\\"]\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"modulesOff\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"[]\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"moreLimitsUrl\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"https://billing.flowplan.org/preise\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"name\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"nextcloudServers\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"[]\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"officeEditors\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"officeNewFormat\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"ooxml\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"officeServerUrl\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"pluginsAnyOrigin\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"false\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"publicDailyLimit\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"0\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"publicDemo\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"false\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"publicMinAgeDays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"0\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"rememberDays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"retentionDays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"sessionHours\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"sessionRemember\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"settingsLevelDefault\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"normal\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"starterBy\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"starterKeepWelcome\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"starterSpace\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"toolbarLayoutDefault\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"trashDays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"30\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"twoFactor\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"off\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"unconfirmedAutoDays\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"null\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"updateCheck\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"true\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"updateNotesDefault\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"\\\\\\\\\\\\\\\"all\\\\\\\\\\\\\\\"\\\\\\\"}\\\",\\\"{\\\\\\\"key\\\\\\\":\\\\\\\"webdav\\\\\\\",\\\\\\\"value\\\\\\\":\\\\\\\"false\\\\\\\"}\\\"]]]\"}";
