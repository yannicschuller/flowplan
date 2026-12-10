// #1048: an optional `reasoning_effort` for OpenAI-compatible providers –
// sent with every chat request only when set (the request stays byte for
// byte as before otherwise), validated as a short token, never sent to the
// other kinds; set in the AI settings (instance and own provider) or with
// FLOWPLAN_AI_REASONING_EFFORT, and it reaches the calls of every feature
// through resolveAi.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ai-effort-"));
process.env.FLOWPLAN_AI_REQUESTS_PER_HOUR = "100000";
delete process.env.FLOWPLAN_AI;
delete process.env.FLOWPLAN_AI_PROVIDER;
delete process.env.FLOWPLAN_AI_REASONING_EFFORT;
delete process.env.OLLAMA_URL;
const { complete } = await import("../lib/ai/providers");
const { aiProviderSchema, instanceAiSettings } = await import("../lib/ai/settings");
const { instanceProviderConfig } = await import("../lib/ai/resolve");
const { aiComplete } = await import("../lib/ai/run");
const { reasoningEffortValue, REASONING_EFFORTS } = await import("../lib/ai/features");
const { act, owner, wid } = await import("./helpers/workflow-setup");

type Seen = { url: string; body: string };
const seen: Seen[] = [];
const read = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
};
const server = createServer(async (req, res) => {
  const body = await read(req);
  seen.push({ url: req.url || "", body });
  if (req.url === "/v1/chat/completions") {
    res.writeHead(200, { "content-type": "text/event-stream" });
    return res.end('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n');
  }
  if (req.url === "/api/chat") {
    res.writeHead(200, { "content-type": "application/x-ndjson" });
    return res.end('{"message":{"content":"OK"},"done":true}\n');
  }
  res.writeHead(404).end();
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
after(() => server.close());
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const ask = { messages: [{ role: "user" as const, content: "Hi" }], maxTokens: 10 };
const lastBody = () => seen.at(-1)!.body;

test("unset: the chat request is byte for byte the one of before", async () => {
  await complete({ kind: "openai", baseUrl: `${base}/v1`, model: "kimi", trusted: true }, ask);
  assert.equal(lastBody(), '{"model":"kimi","stream":true,"messages":[{"role":"user","content":"Hi"}],"max_tokens":10}');
  // Empty counts as not set.
  await complete({ kind: "openai", baseUrl: `${base}/v1`, model: "kimi", reasoningEffort: "", trusted: true }, ask);
  assert.equal(lastBody(), '{"model":"kimi","stream":true,"messages":[{"role":"user","content":"Hi"}],"max_tokens":10}');
});

test("set: reasoning_effort goes with the chat request; never to other kinds; invalid values are not sent", async () => {
  await complete({ kind: "openai", baseUrl: `${base}/v1`, model: "kimi", reasoningEffort: "none", trusted: true }, ask);
  assert.equal(JSON.parse(lastBody()).reasoning_effort, "none");
  await complete({ kind: "openai", baseUrl: `${base}/v1`, model: "kimi", reasoningEffort: "high", trusted: true }, { ...ask, temperature: 0.2 });
  const body = JSON.parse(lastBody());
  assert.equal(body.reasoning_effort, "high");
  assert.equal(body.temperature, 0.2);
  await complete({ kind: "openai", baseUrl: `${base}/v1`, model: "kimi", reasoningEffort: "hi gh\"}", trusted: true }, ask);
  assert.ok(!("reasoning_effort" in JSON.parse(lastBody())));
  await complete({ kind: "ollama", baseUrl: base, model: "llama", reasoningEffort: "none", trusted: true }, ask);
  assert.equal(seen.at(-1)!.url, "/api/chat");
  assert.ok(!lastBody().includes("reasoning"));
});

test("the setting: a short token of a–z, _ and -, lowercased; optional", () => {
  const provider = { kind: "openai" as const, baseUrl: "", model: "m" };
  assert.equal(aiProviderSchema.parse(provider).reasoningEffort, undefined);
  for (const value of REASONING_EFFORTS) assert.equal(aiProviderSchema.parse({ ...provider, reasoningEffort: value }).reasoningEffort, value);
  assert.equal(aiProviderSchema.parse({ ...provider, reasoningEffort: " Low " }).reasoningEffort, "low");
  assert.equal(aiProviderSchema.parse({ ...provider, reasoningEffort: "" }).reasoningEffort, "");
  for (const bad of ["very high", "high!", "x".repeat(33), "ünd", "5"]) assert.equal(aiProviderSchema.safeParse({ ...provider, reasoningEffort: bad }).success, false, bad);
  assert.equal(reasoningEffortValue("medium"), "medium");
  assert.equal(reasoningEffortValue("a b"), "");
  assert.equal(reasoningEffortValue(undefined), "");
  assert.equal(reasoningEffortValue(5), "");
});

test("FLOWPLAN_AI_REASONING_EFFORT: the environment's OpenAI-compatible provider only, invalid values ignored", async () => {
  process.env.FLOWPLAN_AI_PROVIDER = "openai";
  process.env.FLOWPLAN_AI_BASE_URL = `${base}/v1`;
  process.env.FLOWPLAN_AI_MODEL = "kimi";
  try {
    assert.equal((await instanceAiSettings()).provider?.reasoningEffort, undefined);
    process.env.FLOWPLAN_AI_REASONING_EFFORT = "None";
    assert.equal((await instanceAiSettings()).provider?.reasoningEffort, "none");
    const built = await instanceProviderConfig();
    assert.ok(built.ok);
    assert.equal(built.ok && built.config.reasoningEffort, "none");
    process.env.FLOWPLAN_AI_REASONING_EFFORT = "no ne";
    const original = console.error;
    console.error = () => {};
    try {
      assert.equal((await instanceAiSettings()).provider?.reasoningEffort, undefined);
    } finally {
      console.error = original;
    }
    process.env.FLOWPLAN_AI_REASONING_EFFORT = "none";
    process.env.FLOWPLAN_AI_PROVIDER = "ollama";
    assert.equal((await instanceAiSettings()).provider?.reasoningEffort, undefined);
  } finally {
    for (const name of ["FLOWPLAN_AI_PROVIDER", "FLOWPLAN_AI_BASE_URL", "FLOWPLAN_AI_MODEL", "FLOWPLAN_AI_REASONING_EFFORT"]) delete process.env[name];
  }
});

test("saved by the administration, it reaches every feature's call; clearing it restores the plain request", async () => {
  const admin = { ...owner, isAdmin: true };
  const provider = { kind: "openai", baseUrl: `${base}/v1`, model: "kimi", embeddingModel: "" };
  await act({ action: "admin.ai", settings: { enabled: true, provider: { ...provider, reasoningEffort: "none" } } }, admin);
  assert.equal((await instanceAiSettings()).provider?.reasoningEffort, "none");
  assert.equal(await aiComplete(owner, "write", { messages: [{ role: "user", content: "Hi" }] }, { workspaceId: wid }), "OK");
  assert.equal(JSON.parse(lastBody()).reasoning_effort, "none");
  assert.equal(await aiComplete(owner, "actions", { messages: [{ role: "user", content: "Hi" }] }, { workspaceId: wid }), "OK");
  assert.equal(JSON.parse(lastBody()).reasoning_effort, "none");
  // Refused before anything is stored.
  await assert.rejects(act({ action: "admin.ai", settings: { provider: { ...provider, reasoningEffort: "<script>" } } }, admin));
  assert.equal((await instanceAiSettings()).provider?.reasoningEffort, "none");
  await act({ action: "admin.ai", settings: { provider: { ...provider, reasoningEffort: "" } } }, admin);
  await aiComplete(owner, "write", { messages: [{ role: "user", content: "Hi" }] }, { workspaceId: wid });
  assert.ok(!("reasoning_effort" in JSON.parse(lastBody())));
});
