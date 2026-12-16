// MCP protocol revisions (#1230): 2025-11-25 and the stateless 2026-07-28
// next to the older initialize-based revisions, through the HTTP route with
// a personal API token. The route itself is called where it answers before
// running a request (Origin, token); otherwise mcpExchange with the same
// headers (the route's `after` needs Next.js' request scope).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { McpArguments } from "./helpers/mcp-response";
import { tokenResult } from "./helpers/token-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-revisions-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command } = await import("../modules/api/api");
const mcpRoute = await import("../app/api/mcp/handler");
const { mcpExchange } = await import("../modules/mcp/mcp");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");
const { MCP_SUPPORTED_VERSIONS } = await import("../modules/mcp/mcp-protocol");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const st = randomBytes(16).toString("hex");
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(st).digest("hex"), uid, "[]", Date.now() + 3600_000);
const ana = (await identityFromToken(st))!;
const wid = await createWorkspace(ana.id, "Team");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const notes = await createPage(wid, space, ana.id, "Team-Notizen");
const token = async (scope: "read" | "write") => tokenResult(await command(ana, { action: "token.create", name: `mcp ${scope}`, scope })).token;
const write = await token("write"),
  read = await token("read");

const answerBody = z
  .looseObject({
    id: z.json().optional(),
    result: z.record(z.string(), z.json().optional()).optional(),
    error: z.looseObject({ code: z.number(), message: z.string(), data: z.record(z.string(), z.json().optional()).optional() }).optional(),
  })
  .nullable();
type Answer = { status: number; body: z.infer<typeof answerBody> };
const named = z.array(z.looseObject({ name: z.string() }));
let seq = 0;
async function post(body: z.JSONType, headers: Record<string, string> = {}, auth: string | null = write): Promise<Answer> {
  const user = auth ? await identityFromApiToken(`Bearer ${auth}`) : null;
  if (user && !headers.origin) {
    const answer = await mcpExchange(user, body, new Headers(headers));
    return { status: answer.status, body: answerBody.parse(answer.body) };
  }
  const res = await mcpRoute.POST(
    new Request("https://flowplan.example.test/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(auth && { authorization: `Bearer ${auth}` }), ...headers },
      body: JSON.stringify(body),
    }),
  );
  assert.equal(res.headers.get("mcp-session-id"), null, "no session id");
  const text = await res.text();
  return { status: res.status, body: answerBody.parse(text ? JSON.parse(text) : null) };
}
const META = (version = "2026-07-28") => ({
  "io.modelcontextprotocol/protocolVersion": version,
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
});
// A 2026-07-28 request with the headers a conforming client sends.
async function modern(method: string, params: McpArguments = {}, extra: Record<string, string> = {}, auth: string | null = write) {
  const name = params.name ?? params.uri;
  return await post(
    { jsonrpc: "2.0", id: ++seq, method, params: { ...params, _meta: META() } },
    { "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(name !== undefined && { "mcp-name": String(name) }), ...extra },
    auth,
  );
}

test("initialize negotiates 2025-11-25 and keeps the older revisions as before", async () => {
  for (const version of ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]) {
    const { status, body } = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: version, capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    assert.equal(status, 200);
    assert.equal(body!.result!.protocolVersion, version);
    assert.equal(body!.result!.resultType, undefined, "no resultType before 2026-07-28");
  }
  // 2026-07-28 has no initialize: a client asking for it gets the newest
  // initialize-based revision.
  const asked = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2026-07-28", capabilities: {} } });
  assert.equal(asked.body!.result!.protocolVersion, "2025-11-25");
});

test("older revisions: ping, tools/list and errors unchanged", async () => {
  const headers = { "mcp-protocol-version": "2025-06-18" };
  const ping = await post({ jsonrpc: "2.0", id: 2, method: "ping" }, headers);
  assert.deepEqual(ping.body!.result, {});
  const list = await post({ jsonrpc: "2.0", id: 3, method: "tools/list" }, headers);
  assert.equal(list.status, 200);
  assert.equal(list.body!.result!.resultType, undefined);
  assert.equal(list.body!.result!.ttlMs, undefined);
  // Without the header too (clients before 2025-06-18).
  assert.equal((await post({ jsonrpc: "2.0", id: 4, method: "tools/list" })).status, 200);
  const missing = await post({ jsonrpc: "2.0", id: 5, method: "resources/read", params: { uri: "flowplan://nothing" } }, headers);
  assert.equal(missing.body!.error!.code, -32002);
  const unknown = await post({ jsonrpc: "2.0", id: 6, method: "server/discover" }, headers);
  assert.equal(unknown.status, 200);
  assert.equal(unknown.body!.error!.code, -32601);
  assert.equal((await post({ jsonrpc: "2.0", method: "notifications/initialized" }, headers)).status, 202);
});

test("2025-11-25: a foreign Origin gets 403, bad tool arguments are a tool error", async () => {
  const foreign = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { origin: "https://evil.example" });
  assert.equal(foreign.status, 403);
  const bad = await post(
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "read_page", arguments: { pageId: "not-a-uuid" } } },
    { "mcp-protocol-version": "2025-11-25" },
  );
  assert.equal(bad.status, 200);
  assert.equal(bad.body!.error, undefined);
  assert.equal(bad.body!.result!.isError, true);
  // Tool schemas are JSON Schema 2020-12 (the default dialect, no $schema).
  const list = await post({ jsonrpc: "2.0", id: 3, method: "tools/list" }, { "mcp-protocol-version": "2025-11-25" });
  const tools = z.array(z.looseObject({ inputSchema: z.record(z.string(), z.json().optional()) })).parse(list.body!.result!.tools);
  assert.ok(tools.every((t) => t.inputSchema.type === "object" && !("$schema" in t.inputSchema)));
});

test("an unsupported MCP-Protocol-Version header is refused with 400", async () => {
  const res = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { "mcp-protocol-version": "1999-01-01" });
  assert.equal(res.status, 400);
  assert.equal(res.body!.error!.code, -32022);
  assert.deepEqual(res.body!.error!.data, { supported: MCP_SUPPORTED_VERSIONS, requested: "1999-01-01" });
});

test("2026-07-28: tools/list and tools/call without initialize", async () => {
  const list = await modern("tools/list");
  assert.equal(list.status, 200);
  const result = list.body!.result!;
  assert.equal(result.resultType, "complete");
  assert.equal(result.cacheScope, "private");
  assert.equal(z.number().safeParse(result.ttlMs).success, true);
  assert.equal(z.looseObject({ "io.modelcontextprotocol/serverInfo": z.looseObject({ name: z.string() }) }).parse(result._meta)["io.modelcontextprotocol/serverInfo"].name, "flowplan");
  const names = named.parse(result.tools).map((t) => t.name);
  assert.ok(names.includes("create_page"));
  // Deterministic order.
  assert.deepEqual(named.parse((await modern("tools/list")).body!.result!.tools).map((t) => t.name), names);
  // The token's rights hold as before: a read token gets no write tools.
  const readList = await modern("tools/list", {}, {}, read);
  assert.ok(!named.parse(readList.body!.result!.tools).some((t) => t.name === "create_page"));

  const called = await modern("tools/call", { name: "read_page", arguments: { pageId: notes } });
  assert.equal(called.status, 200);
  const toolResult = z
    .looseObject({ resultType: z.string(), isError: z.boolean().optional(), content: z.array(z.looseObject({ text: z.string() })), ttlMs: z.number().optional() })
    .parse(called.body!.result);
  assert.equal(toolResult.resultType, "complete");
  assert.equal(toolResult.isError, undefined);
  assert.match(toolResult.content[0].text, /Team-Notizen/);
  assert.equal(toolResult.ttlMs, undefined, "tools/call is not cacheable");
  // A write tool with a read token is refused as before.
  const refused = await modern("tools/call", { name: "create_page", arguments: { workspaceId: wid, spaceId: space, title: "Nein" } }, {}, read);
  assert.equal(refused.body!.result!.isError, true);
  assert.equal(await one("SELECT 1 FROM pages WHERE title='Nein'"), undefined);
  // Without a token nothing is reachable.
  assert.equal((await modern("server/discover", {}, {}, null)).status, 401);
  assert.equal((await modern("tools/list", {}, {}, "fp_not-a-token")).status, 401);
});

test("2026-07-28: server/discover, cacheable lists and resources", async () => {
  const discover = await modern("server/discover");
  assert.equal(discover.status, 200);
  const result = discover.body!.result!;
  assert.equal(result.resultType, "complete");
  assert.deepEqual(result.supportedVersions, MCP_SUPPORTED_VERSIONS);
  assert.equal(z.array(z.string()).parse(result.supportedVersions)[0], "2026-07-28");
  assert.ok(z.looseObject({ tools: z.json().optional() }).parse(result.capabilities).tools);
  assert.match(String(result.instructions), /Ana/);
  assert.equal(result.cacheScope, "private");
  assert.ok(Number(result.ttlMs) >= 0);
  for (const method of ["prompts/list", "resources/list", "resources/templates/list"]) {
    const r = (await modern(method)).body!.result!;
    assert.equal(r.resultType, "complete", method);
    assert.ok(Number(r.ttlMs) >= 0, method);
    assert.ok(r.cacheScope === "public" || r.cacheScope === "private", method);
  }
  const uri = `flowplan://page/${notes}`;
  const readRes = (await modern("resources/read", { uri })).body!.result!;
  assert.equal(readRes.resultType, "complete");
  assert.equal(readRes.cacheScope, "private");
  assert.equal(readRes.ttlMs, 0);
  // Resource not found is -32602 in 2026-07-28.
  const missing = await modern("resources/read", { uri: "flowplan://nothing" });
  assert.equal(missing.body!.error!.code, -32602);
});

test("2026-07-28: removed and unknown methods answer 404 -32601", async () => {
  for (const method of ["ping", "logging/setLevel", "no/such"]) {
    const res = await modern(method);
    assert.equal(res.status, 404, method);
    assert.equal(res.body!.error!.code, -32601, method);
  }
});

test("2026-07-28: headers must match the body (-32020)", async () => {
  const cases: [string, Answer][] = [
    ["method", await modern("tools/list", {}, { "mcp-method": "prompts/list" })],
    ["name", await modern("tools/call", { name: "read_page", arguments: { pageId: notes } }, { "mcp-name": "create_page" })],
    ["version", await modern("tools/list", {}, { "mcp-protocol-version": "2025-11-25" })],
  ];
  for (const [what, res] of cases) {
    assert.equal(res.status, 400, what);
    assert.equal(res.body!.error!.code, -32020, what);
  }
  // Missing headers.
  const bare = await post({ jsonrpc: "2.0", id: 9, method: "tools/list", params: { _meta: META() } });
  assert.equal(bare.status, 400);
  assert.equal(bare.body!.error!.code, -32020);
  // Mcp-Name in the Base64 form is decoded before the comparison.
  const encoded = await modern("tools/call", { name: "read_page", arguments: { pageId: notes } }, { "mcp-name": `=?base64?${Buffer.from("read_page").toString("base64")}?=` });
  assert.equal(encoded.status, 200);
  assert.equal(encoded.body!.result!.resultType, "complete");
  // A mismatched write is refused before it runs.
  const write = await modern("tools/call", { name: "create_page", arguments: { workspaceId: wid, spaceId: space, title: "Umgeleitet" } }, { "mcp-name": "read_page" });
  assert.equal(write.status, 400);
  assert.equal(await one("SELECT 1 FROM pages WHERE title='Umgeleitet'"), undefined);
});

test("2026-07-28: unsupported version and missing _meta fields", async () => {
  const future = await post(
    { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: META("2099-01-01") } },
    { "mcp-protocol-version": "2099-01-01", "mcp-method": "tools/list" },
  );
  assert.equal(future.status, 400);
  assert.equal(future.body!.error!.code, -32022);
  assert.deepEqual(future.body!.error!.data, { supported: MCP_SUPPORTED_VERSIONS, requested: "2099-01-01" });
  // The header names 2026-07-28 but the body has no _meta.
  const noMeta = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" });
  assert.equal(noMeta.status, 400);
  assert.equal(noMeta.body!.error!.code, -32602);
  // clientCapabilities is required.
  const noCaps = await post(
    { jsonrpc: "2.0", id: 3, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } } },
    { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" },
  );
  assert.equal(noCaps.status, 400);
  assert.equal(noCaps.body!.error!.code, -32602);
});
