// Several saved AI providers (#1912, lib/ai/saved-providers.ts): one active
// in its old place, the others beside it, and every key bound to the entry
// and the address it was entered for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ai-saved-"));
process.env.APP_URL = "https://flowplan.example.test";
for (const k of ["FLOWPLAN_ENCRYPTION_KEY", "FLOWPLAN_AI", "FLOWPLAN_AI_PROVIDER", "FLOWPLAN_AI_BASE_URL", "FLOWPLAN_AI_MODEL", "FLOWPLAN_AI_API_KEY", "OLLAMA_URL"]) delete process.env[k];
const { all, run, one, id, transaction } = await import("../lib/db");
const { identityFromToken } = await import("../lib/auth");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { resolveAi, draftProviderConfig } = await import("../lib/ai/resolve");
const { adminAiView, instanceAiSettings, userAiSettings } = await import("../lib/ai/settings");
const { savedProvidersView, mergeAiProviders } = await import("../lib/ai/saved-providers");
const { aiStream } = await import("../lib/ai/run");
const { exportSettingsFile, importSettingsFile } = await import("../lib/settings-file");
import type { Identity } from "../lib/types";

const secret = (name: string) => `sk-${name}-${randomBytes(8).toString("hex")}`;
const A_KEY = secret("aaaa"),
  B_KEY = secret("bbbb");
async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const admin = { ...(await person("Ada")), isAdmin: true };
const ben = await person("Ben");
const wid = await createWorkspace(admin.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const json = (value: unknown) => JSON.stringify(value);

// Two providers on this machine; each notes the keys it was sent.
const gates: Record<string, () => void> = {};
function provider(name: string) {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(String(req.headers.authorization || ""));
    req.resume();
    req.on("end", async () => {
      if (req.url?.startsWith("/v1/models")) return res.end(json({ data: [{ id: name }] }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: {"choices":[{"delta":{"content":"${name}1"}}]}\n\n`);
      if (gates[name]) await new Promise<void>((r) => (gates[name] = r));
      res.end(`data: {"choices":[{"delta":{"content":"${name}2"}}]}\n\ndata: [DONE]\n\n`);
    });
  });
  return new Promise<{ base: string; seen: string[] }>((done) => {
    server.listen(0, "127.0.0.1", () => done({ base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen }));
    server.unref();
  });
}
const a = await provider("A"),
  b = await provider("B");
const pa = { kind: "openai" as const, baseUrl: a.base, model: "model-a", embeddingModel: "" };
const pb = { kind: "openai" as const, baseUrl: b.base, model: "model-b", embeddingModel: "" };
const ADMIN = { save: "admin.aiProvider.save", use: "admin.aiProvider.use", delete: "admin.aiProvider.delete" };
const act = async (user: Identity, action: string, body: Record<string, unknown> = {}) => (await command(user, { action, ...body })) as { id: string };
const other = async (userId: string | null, name: string) => (await savedProvidersView(userId)).others.find((o) => o.name === name || o.provider.model === name)!;
const resolved = async (user: Identity) => {
  const r = await resolveAi(user, "write", { workspaceId: wid });
  assert.ok(r.ok, json(r));
  return r;
};
const reset = async () => {
  await run("DELETE FROM ai_saved_providers");
  await run("DELETE FROM ai_instance");
  await run("DELETE FROM ai_user_settings");
  await command(admin, { action: "admin.ai", settings: { enabled: true, userProviders: true, provider: pa }, apiKey: A_KEY });
};

test("an existing installation: its provider is the one entry, stored as before", async () => {
  await reset();
  // As an older version wrote it.
  await run("UPDATE ai_instance SET provider_id=NULL,provider_name=''");
  const view = await savedProvidersView(null);
  assert.deepEqual(view.others, []);
  assert.equal(view.active.id, null);
  assert.equal((await resolved(ben)).config.apiKey, A_KEY);
});

test("switching swaps address, model and key; nothing has to be entered again", async () => {
  await reset();
  const { id: savedId } = await act(admin, ADMIN.save, { name: "Second", provider: pb, apiKey: B_KEY });
  assert.equal((await resolved(ben)).config.model, "model-a", "adding one switches nothing");
  await act(admin, ADMIN.use, { id: savedId, rev: (await other(null, "Second")).rev });
  let now = await resolved(ben);
  assert.deepEqual([now.config.baseUrl, now.config.model, now.config.apiKey], [b.base, "model-b", B_KEY]);
  const first = await other(null, "model-a");
  assert.equal(first.key.stored, true);
  assert.equal(first.key.hint, A_KEY.slice(-4));
  assert.equal((await savedProvidersView(null)).active.name, "Second");
  await act(admin, ADMIN.use, { id: first.id });
  now = await resolved(ben);
  assert.deepEqual([now.config.baseUrl, now.config.apiKey], [a.base, A_KEY]);
  assert.equal((await other(null, "Second")).id, savedId, "keeps its id and name");
  // Downgrade: the row is what an older version reads, its config without
  // anything new; its save leaves the others alone.
  const row = (await one<{ config: string; key_cipher: string }>("SELECT config,key_cipher FROM ai_instance"))!;
  assert.deepEqual(JSON.parse(row.config).provider, pa);
  assert.deepEqual(Object.keys(JSON.parse(row.config)).filter((k) => /saved|providers$/i.test(k) && k !== "userProviders"), []);
  const { openSecret } = await import("../lib/ai/secrets");
  assert.equal(openSecret(row.key_cipher, "ai-key:instance"), A_KEY);
  await run("INSERT INTO ai_instance(id,config,key_cipher,key_hint,updated_at) VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config,key_cipher=excluded.key_cipher,key_hint=excluded.key_hint,updated_at=excluded.updated_at", row.config, row.key_cipher, "", 1);
  assert.equal((await savedProvidersView(null)).others.length, 1);
});

test("no key in views, bootstrap, audit or the settings file", async () => {
  await reset();
  await act(admin, ADMIN.save, { name: "Second", provider: pb, apiKey: B_KEY });
  const file = await exportSettingsFile(admin);
  const texts = [await adminAiView(), await savedProvidersView(null), await bootstrap(admin, wid), await bootstrap(ben, wid), file, await all("SELECT detail FROM audit"), await all("SELECT * FROM ai_saved_providers")].map(json);
  for (const text of texts) assert.ok(!text.includes(A_KEY) && !text.includes(B_KEY));
  assert.ok(!json(file).includes(b.base) && !json(await bootstrap(ben, wid)).includes("Second"), "the file and other people know only the active one");
});

test("a waiting key never goes to another address or entry", async () => {
  await reset();
  const { id: savedId } = await act(admin, ADMIN.save, { name: "Second", provider: pb, apiKey: B_KEY });
  // Another model or name keeps it, another address or kind deletes it.
  await act(admin, ADMIN.save, { id: savedId, name: "Second", provider: { ...pb, model: "model-b2" } });
  assert.equal((await other(null, "Second")).key.stored, true);
  await act(admin, ADMIN.save, { id: savedId, name: "Second", provider: { ...pb, baseUrl: a.base } });
  assert.equal((await other(null, "Second")).key.stored, false);
  // Even a row changed by hand: beside another address the key does not open.
  await act(admin, ADMIN.save, { id: savedId, name: "Second", provider: pb, apiKey: B_KEY });
  await run("UPDATE ai_saved_providers SET provider=? WHERE id=?", json({ ...pb, baseUrl: a.base }), savedId);
  assert.equal((await other(null, "Second")).key.unreadable, true);
  await assert.rejects(act(admin, ADMIN.use, { id: savedId }), /nicht/);
  assert.equal((await resolved(ben)).config.apiKey, A_KEY);
  // The key of another entry neither.
  await act(admin, ADMIN.save, { id: savedId, name: "Second", provider: pb, apiKey: B_KEY });
  const { id: third } = await act(admin, ADMIN.save, { name: "Third", provider: pb });
  await run("UPDATE ai_saved_providers SET key_cipher=(SELECT key_cipher FROM ai_saved_providers WHERE id=?) WHERE id=?", savedId, third);
  assert.equal((await other(null, "Third")).key.unreadable, true);
  // "Fetch models": the entry's key only for the entry's address; a new entry has none.
  const draft = (p: object, extra: object = {}) => draftProviderConfig(admin, "instance", { provider: p, ...extra });
  assert.equal((await draft({ kind: "openai", baseUrl: b.base }, { entry: savedId })).apiKey, B_KEY);
  assert.equal((await draft({ kind: "openai", baseUrl: a.base }, { entry: savedId })).apiKey, undefined);
  assert.equal((await draft({ kind: "openai", baseUrl: b.base })).apiKey, undefined, "the active one's form");
  assert.equal((await draft({ kind: "openai", baseUrl: a.base }, { apiKey: null })).apiKey, undefined);
  // What the providers were really sent.
  for (const s of [...a.seen, ...b.seen]) assert.equal(s, "");
  for await (const _ of aiStream(ben, "write", { messages: [{ role: "user", content: "?" }] }, { workspaceId: wid }));
  await act(admin, ADMIN.use, { id: savedId });
  for await (const _ of aiStream(ben, "write", { messages: [{ role: "user", content: "?" }] }, { workspaceId: wid }));
  assert.deepEqual([[...a.seen], [...b.seen]], [[`Bearer ${A_KEY}`], [`Bearer ${B_KEY}`]]);
});

test("a running answer finishes with the provider it started with", async () => {
  await reset();
  const { id: savedId } = await act(admin, ADMIN.save, { provider: pb, apiKey: B_KEY });
  gates.A = () => {};
  const answer = aiStream(ben, "write", { messages: [{ role: "user", content: "?" }] }, { workspaceId: wid });
  const parts = [(await answer.next()).value];
  await act(admin, ADMIN.use, { id: savedId });
  gates.A();
  for await (const piece of answer) parts.push(piece);
  delete gates.A;
  assert.equal(parts.join(""), "A1A2");
  // The statistics have the model that answered.
  assert.equal((await resolved(ben)).config.model, "model-b");
});

test("two tabs: a stale form is refused instead of overwriting another entry", async () => {
  await reset();
  const stale = await savedProvidersView(null);
  const { id: savedId } = await act(admin, ADMIN.save, { name: "Second", provider: pb, apiKey: B_KEY });
  const staleSecond = (await other(null, "Second")).rev;
  await act(admin, ADMIN.use, { id: savedId });
  // The first tab still shows A in the form of the active one.
  await assert.rejects(command(admin, { action: "admin.ai", settings: { provider: { ...pa, model: "x" } }, name: "", rev: stale.active.rev }), /inzwischen/);
  // … and "Second" as waiting.
  await assert.rejects(act(admin, ADMIN.save, { id: savedId, rev: staleSecond, provider: pb }), /inzwischen/);
  assert.equal((await resolved(ben)).config.apiKey, B_KEY);
  const first = await other(null, "model-a");
  await act(admin, ADMIN.save, { id: first.id, rev: first.rev, name: "First", provider: pa });
  for (const action of [ADMIN.use, ADMIN.delete]) await assert.rejects(act(admin, action, { id: first.id, rev: first.rev }), /inzwischen/);
  // Both switch or add at once: every entry is still there with its key.
  await act(admin, ADMIN.save, { name: "Third", provider: { ...pb, model: "model-c" }, apiKey: B_KEY });
  await Promise.all([act(admin, ADMIN.use, { id: first.id }), act(admin, ADMIN.use, { id: (await other(null, "Third")).id }), act(admin, ADMIN.save, { name: "Fourth", provider: pb })]);
  const view = await savedProvidersView(null);
  assert.deepEqual([view.active.name, ...view.others.map((o) => o.name)].sort(), ["First", "Fourth", "Second", "Third"]);
  for (const o of view.others) assert.equal(o.key.unreadable, false);
  assert.equal(view.others.find((o) => o.name === "First")?.key.hint ?? A_KEY.slice(-4), A_KEY.slice(-4));
  // Saving a person's other settings at the same time as a switch loses nothing.
  await command(ben, { action: "ai.provider", provider: { ...pa, baseUrl: "https://a.example.com/v1" }, apiKey: A_KEY });
  const mine = await act(ben, "ai.provider.save", { name: "Mine", provider: { ...pb, baseUrl: "https://b.example.com/v1" }, apiKey: B_KEY });
  await Promise.all([act(ben, "ai.settings", { features: { ask: false } }), act(ben, "ai.provider.use", { id: mine.id }), act(ben, "ai.settings", { scope: "selected" })]);
  const own = await userAiSettings(ben.id);
  assert.deepEqual([own.provider?.model, own.scope, own.features.ask], ["model-b", "selected", false]);
  assert.equal((await savedProvidersView(ben.id)).others.length, 1);
});

test("at most 10; the active one cannot be deleted; removing it switches to nothing", async () => {
  await reset();
  for (let i = 0; i < 9; i++) await act(admin, ADMIN.save, { name: `P${i}`, provider: pb });
  await assert.rejects(act(admin, ADMIN.save, { name: "P10", provider: pb }), /höchstens 10/);
  await act(admin, ADMIN.use, { id: (await other(null, "P0")).id });
  assert.equal((await savedProvidersView(null)).others.length, 9);
  await assert.rejects(act(admin, ADMIN.delete, { id: (await savedProvidersView(null)).active.id }), /gerade verwendet/);
  // No provider (as before, e.g. from the settings file): the others wait on.
  await command(admin, { action: "admin.ai", settings: { provider: null } });
  assert.deepEqual(await resolveAi(ben, "write", { workspaceId: wid }), { ok: false, reason: "no-provider" });
  assert.equal((await savedProvidersView(null)).others.length, 9);
  await act(admin, ADMIN.save, { name: "P10", provider: pb });
  await assert.rejects(command(admin, { action: "admin.ai", settings: { provider: pa } }), /höchstens 10/);
  await act(admin, ADMIN.delete, { id: (await other(null, "P1")).id });
  await command(admin, { action: "admin.ai", settings: { provider: pa }, apiKey: A_KEY });
  assert.equal((await resolved(ben)).config.model, "model-a");
});

test("own providers: only one's own, only https, not while they are switched off", async () => {
  await reset();
  const mine = { ...pb, baseUrl: "https://b.example.com/v1" };
  await assert.rejects(act(ben, "ai.provider.save", { provider: pb }), /https|Interne/);
  await assert.rejects(act(ben, ADMIN.save, { provider: pb }), /Administrator/);
  const { id: savedId } = await act(ben, "ai.provider.save", { name: "Mine", provider: mine, apiKey: B_KEY });
  assert.equal((await savedProvidersView(admin.id)).others.length, 0);
  assert.equal((await savedProvidersView(null)).others.length, 0);
  for (const action of ["ai.provider.use", "ai.provider.delete", ADMIN.use, ADMIN.delete]) await assert.rejects(act(admin, action, { id: savedId }), /Nicht gefunden/);
  await assert.rejects(act(admin, "ai.provider.save", { id: savedId, provider: mine }), /Nicht gefunden/);
  assert.equal(await draftProviderConfig(admin, "user", { provider: { kind: "openai", baseUrl: mine.baseUrl }, entry: savedId }).then((c) => c.apiKey), undefined);
  await assert.rejects(act({ ...ben, demo: true }, "ai.provider.use", { id: savedId }), /Demo/);
  // One click: it is used, although the instance's was before.
  assert.equal((await resolved(ben)).source, "instance");
  await act(ben, "ai.provider.use", { id: savedId });
  const now = await resolved(ben);
  assert.deepEqual([now.source, now.config.apiKey, now.config.trusted], ["user", B_KEY, false]);
  await act(ben, "ai.provider.save", { name: "Other", provider: { ...mine, model: "m2" }, apiKey: B_KEY });
  await command(admin, { action: "admin.ai", settings: { userProviders: false } });
  assert.equal((await resolved(ben)).source, "instance");
  const waiting = await other(ben.id, "Other");
  await assert.rejects(act(ben, "ai.provider.use", { id: waiting.id }), /nicht erlaubt/);
  await assert.rejects(act(ben, "ai.provider.save", { provider: mine }), /nicht erlaubt/);
  await act(ben, "ai.provider.delete", { id: waiting.id });
  assert.equal((await savedProvidersView(ben.id)).others.length, 0);
});

test("a provider without its key is not switched to", async () => {
  await reset();
  const { id: savedId } = await act(admin, ADMIN.save, { provider: { kind: "anthropic", baseUrl: "", model: "m", embeddingModel: "" } });
  await assert.rejects(act(admin, ADMIN.use, { id: savedId }), /fehlt der API-Schlüssel/);
  assert.equal((await resolved(ben)).config.model, "model-a");
});

test("a provider from the environment: waits without its key and gets it back", async () => {
  await run("DELETE FROM ai_saved_providers");
  await run("DELETE FROM ai_instance");
  Object.assign(process.env, { FLOWPLAN_AI: "on", FLOWPLAN_AI_PROVIDER: "openai", FLOWPLAN_AI_BASE_URL: a.base, FLOWPLAN_AI_MODEL: "model-a", FLOWPLAN_AI_API_KEY: A_KEY });
  try {
    const { id: savedId } = await act(admin, ADMIN.save, { provider: pb, apiKey: B_KEY });
    await act(admin, ADMIN.use, { id: savedId });
    assert.equal((await resolved(ben)).config.apiKey, B_KEY);
    const env = await other(null, "model-a");
    assert.deepEqual([env.key.stored, env.key.fromEnv], [false, true]);
    assert.ok(!json(await all("SELECT key_cipher FROM ai_saved_providers")).includes("fps1:"), "the environment's key is not stored");
    await act(admin, ADMIN.use, { id: env.id });
    assert.equal((await resolved(ben)).config.apiKey, A_KEY);
    // What else the environment sets goes on following it.
    process.env.FLOWPLAN_AI = "off";
    assert.equal((await instanceAiSettings()).enabled, false);
  } finally {
    for (const k of ["FLOWPLAN_AI", "FLOWPLAN_AI_PROVIDER", "FLOWPLAN_AI_BASE_URL", "FLOWPLAN_AI_MODEL", "FLOWPLAN_AI_API_KEY"]) delete process.env[k];
  }
});

test("the settings file describes the active one and leaves the others", async () => {
  await reset();
  await act(admin, ADMIN.save, { name: "Second", provider: pb, apiKey: B_KEY });
  const file = (await exportSettingsFile(admin)) as unknown as { ai: { provider: { model: string } } };
  assert.equal(file.ai.provider.model, "model-a");
  file.ai.provider.model = "model-a2";
  const result = await importSettingsFile(admin, { file, dryRun: false });
  assert.deepEqual(result.errors, []);
  assert.deepEqual([(await resolved(ben)).config.model, (await resolved(ben)).config.apiKey], ["model-a2", A_KEY]);
  assert.equal((await other(null, "Second")).key.stored, true);
});

test("model rules wait with their kind of provider; usage and prices go by the model", async () => {
  await reset();
  const claude = { kind: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-model", embeddingModel: "" };
  await command(admin, { action: "admin.ai", settings: { prices: [{ model: "model-a", input: 1, output: 2 }] } });
  await command(admin, { action: "admin.aiRule", scope: "user", target: ben.id, model: "model-ben" });
  assert.equal((await resolved(ben)).config.model, "model-ben");
  const { id: savedId } = await act(admin, ADMIN.save, { provider: claude, apiKey: B_KEY });
  await act(admin, ADMIN.use, { id: savedId });
  assert.equal((await resolved(ben)).config.model, "claude-model", "a rule for another kind does not apply");
  await act(admin, ADMIN.use, { id: (await other(null, "model-a")).id });
  assert.equal((await resolved(ben)).config.model, "model-ben");
  assert.equal((await instanceAiSettings()).prices.length, 1);
  await command(admin, { action: "admin.aiRule", scope: "user", target: ben.id, model: null });
});

test("merging accounts brings the saved providers along; deleting one takes them", async () => {
  await reset();
  const own = (model: string) => ({ ...pb, baseUrl: "https://b.example.com/v1", model });
  const fill = async (user: Identity, name: string) => {
    await command(user, { action: "ai.provider", provider: own(`${name}-active`), apiKey: A_KEY });
    await act(user, "ai.provider.save", { name: `${name}-waits`, provider: own(`${name}-2`), apiKey: B_KEY });
  };
  // Into an account without AI settings.
  const from = await person("Uma"),
    to = await person("Vic");
  await run("INSERT INTO members VALUES(?,?,?)", wid, to.id, "editor");
  await fill(from, "uma");
  await transaction(async () => await mergeAiProviders(from.id, to.id));
  assert.equal((await userAiSettings(to.id)).provider?.model, "uma-active");
  await act(to, "ai.provider.use", { id: (await other(to.id, "uma-waits")).id });
  const now = await resolved(to);
  assert.deepEqual([now.config.model, now.config.apiKey], ["uma-2", B_KEY]);
  // Into one with its own: its active one stays.
  const third = await person("Wes");
  await fill(third, "wes");
  await transaction(async () => await mergeAiProviders(third.id, to.id));
  assert.equal((await resolved(to)).config.model, "uma-2");
  const view = await savedProvidersView(to.id);
  assert.deepEqual(view.others.map((o) => o.provider.model).sort(), ["uma-active", "wes-2", "wes-active"]);
  for (const o of view.others) assert.deepEqual([o.key.stored, o.key.unreadable], [true, false]);
  for (const gone of [from, third]) assert.equal(await one("SELECT 1 FROM ai_saved_providers WHERE user_id=?", gone.id), undefined);
  await run("DELETE FROM users WHERE id=?", to.id);
  assert.equal(await one("SELECT 1 FROM ai_saved_providers WHERE user_id=?", to.id), undefined);
});
