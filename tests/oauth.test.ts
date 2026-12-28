// Apps that connect by signing in (#1862, lib/oauth.ts): a client of our own
// goes the whole way through the real routes – discovery, registration, the
// consent, tokens, a tool call, renewal, giving back – and then everything
// somebody could try. No network: the metadata document comes from the test.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inRequestScope } from "./helpers/next-request";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-oauth-"));
const ORIGIN = "https://flowplan.example.test";
process.env.APP_URL = ORIGIN;
const { all, id, one, run, transaction } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { cookieName, createSession } = await import("../lib/auth");
const { GET: apiGet, POST: apiPost } = await import("../app/api/[...path]/route");
const { GET: resourceRoute } = await import("../app/.well-known/oauth-protected-resource/[[...path]]/route");
const { GET: serverRoute } = await import("../app/.well-known/oauth-authorization-server/route");
const oauth = await import("../lib/oauth");
const clients = await import("../lib/oauth-clients");
const { instanceSettings, saveInstanceSettings } = await import("../lib/instance-settings");
const { createApiToken, listApiTokens } = await import("../lib/api-tokens");
const { securityAction, securityOverview } = await import("../lib/security-admin");
const { mergeAccounts } = await import("../lib/account-merge");
const { deleteAccount } = await import("../lib/account-deletion");
const { NextRequest } = await import("next/server");
import type { Identity } from "../lib/types";

const RESOURCE = `${ORIGIN}/api/mcp`;
const BACK = "https://chat.example.com/connector/callback";
const b64 = (data: Buffer) => data.toString("base64url");
type Person = Identity & { cookie: string };
async function person(name: string, more: Record<string, unknown> = {}): Promise<Person> {
  const uid = id(),
    email = `${name.toLowerCase()}@example.test`;
  await run("INSERT INTO users(id,subject,name,email,demo_until) VALUES(?,?,?,?,?)", uid, uid, name, email, (more.demo_until as number) ?? null);
  const session = await createSession(uid, [], undefined, {}, new Headers());
  return { id: uid, name, email, disabled: 0, avatar: null, groups: [], isAdmin: false, cookie: `${cookieName}=${session.token}`, ...more } as unknown as Person;
}
const ana = await person("Ana"),
  ben = await person("Ben");
const wid = await createWorkspace(ana.id, "Team");
const spaceId = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? LIMIT 1", wid))!.id;
const pageId = await createPage(wid, spaceId, ana.id, "Workshop");

// The apps' HTTP: through the one API route, as from outside.
type Sent = { status: number; headers: Headers; body: Record<string, any> };
async function api(method: "GET" | "POST", path: string, body?: BodyInit, headers: Record<string, string> = {}): Promise<Sent> {
  const req = new NextRequest(`${ORIGIN}/api/${path}`, { method, headers: { host: "flowplan.example.test", ...headers }, ...(body === undefined ? {} : { body }) });
  const { value: answer } = await inRequestScope(req, async () => await (method === "GET" ? apiGet : apiPost)(req, { params: Promise.resolve({ path: path.split("?")[0].split("/") }) }));
  const text = await answer.text();
  return { status: answer.status, headers: answer.headers, body: text ? JSON.parse(text) : {} };
}
const json = { "content-type": "application/json" };
const register = async (body: unknown, headers: Record<string, string> = {}) => await api("POST", "oauth/register", JSON.stringify(body), { ...json, ...headers });
const token = async (params: Record<string, string>) => await api("POST", "oauth/token", new URLSearchParams(params));
const mcp = async (bearer: string | null, method = "tools/list", params?: unknown) =>
  await api("POST", "mcp", JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }), { ...json, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) });
const call = async (bearer: string, name: string, args: unknown) => await mcp(bearer, "tools/call", { name, arguments: args });

const pkce = () => {
  const verifier = b64(randomBytes(32));
  return { verifier, challenge: b64(createHash("sha256").update(verifier).digest()) };
};
// The app's address for the browser.
function authorizeRequest(clientId: string, more: Record<string, string> = {}) {
  const { verifier, challenge } = pkce();
  const request: Record<string, string> = { response_type: "code", client_id: clientId, redirect_uri: BACK, scope: "read", state: "s-1", code_challenge: challenge, code_challenge_method: "S256", resource: RESOURCE, ...more };
  return { verifier, request };
}
const consent = async (who: Person, request: Record<string, string>, more: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  await api("POST", "oauth/consent", JSON.stringify({ request, approve: true, scope: "read", account: who.id, ...more }), { ...json, origin: ORIGIN, cookie: who.cookie, ...headers });
const newClient = async (uris: string[] = [BACK], name = "Chat") => (await register({ client_name: name, redirect_uris: uris })).body.client_id as string;

type Tokens = { access_token: string; refresh_token: string; scope: string; expires_in: number; token_type: string };
async function connect(who: Person = ana, scope: "read" | "write" = "read", clientId?: string) {
  const client = clientId ?? (await newClient());
  const { verifier, request } = authorizeRequest(client);
  const agreed = await consent(who, request, { scope });
  assert.equal(agreed.status, 200, JSON.stringify(agreed.body));
  const code = new URL(agreed.body.redirect).searchParams.get("code")!;
  const params = { grant_type: "authorization_code", client_id: client, redirect_uri: BACK, code, code_verifier: verifier, resource: RESOURCE };
  const got = await token(params);
  assert.equal(got.status, 200, JSON.stringify(got.body));
  return { client, params, ...(got.body as Tokens) };
}
const renew = async (client: string, refresh: string) => await token({ grant_type: "refresh_token", client_id: client, refresh_token: refresh });
const connections = async (who: Person) => (await api("GET", "oauth/apps", undefined, { cookie: who.cookie })).body.apps as { id: string; name: string; host: string | null; scope: string; lastUsedAt: number | null; createdAt: number }[];
const kinds = async (kind: string) => await all<{ actor_id: string; severity: string; detail: string }>("SELECT actor_id,severity,detail FROM security_events WHERE kind=? ORDER BY at", kind);

test("a registered app goes the whole way: discovery, consent, a tool call, renewal, giving back", async () => {
  // 401 names the metadata, that names the server, that names its addresses.
  const first = await mcp(null);
  assert.equal(first.status, 401);
  const header = first.headers.get("www-authenticate")!;
  assert.match(header, /^Bearer /);
  assert.match(header, /scope="read"/);
  assert.doesNotMatch(header, /error=/);
  const where = /resource_metadata="([^"]+)"/.exec(header)![1];
  assert.equal(where, `${ORIGIN}/.well-known/oauth-protected-resource/api/mcp`);
  const path = new URL(where).pathname.split("/").slice(3);
  const resource = await (await resourceRoute(new Request(where), { params: Promise.resolve({ path }) })).json();
  assert.equal(resource.resource, RESOURCE);
  assert.deepEqual(resource.authorization_servers, [ORIGIN]);
  const server = await (await serverRoute()).json();
  assert.equal(server.issuer, ORIGIN);
  assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
  assert.deepEqual(server.grant_types_supported, ["authorization_code", "refresh_token"]);
  assert.deepEqual(server.response_types_supported, ["code"]);
  assert.equal(server.authorization_response_iss_parameter_supported, true);
  assert.equal(server.client_id_metadata_document_supported, true);
  assert.equal(server.registration_endpoint, `${ORIGIN}/api/oauth/register`);
  assert.equal(server.authorization_endpoint, `${ORIGIN}/oauth/authorize`);

  const registered = await register({ client_name: "Chat", redirect_uris: [BACK], token_endpoint_auth_method: "client_secret_post", grant_types: ["authorization_code", "refresh_token"] });
  assert.equal(registered.status, 201);
  assert.equal(registered.body.token_endpoint_auth_method, "none");
  assert.equal(registered.body.client_secret, undefined);

  const { verifier, request } = authorizeRequest(registered.body.client_id);
  const agreed = await consent(ana, request);
  const back = new URL(agreed.body.redirect);
  assert.equal(back.origin + back.pathname, BACK);
  assert.equal(back.searchParams.get("state"), "s-1");
  assert.equal(back.searchParams.get("iss"), ORIGIN);
  const got = await token({ grant_type: "authorization_code", client_id: registered.body.client_id, redirect_uri: BACK, code: back.searchParams.get("code")!, code_verifier: verifier, resource: RESOURCE });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  assert.equal(got.headers.get("cache-control"), "no-store");
  const tokens = got.body as Tokens;
  assert.deepEqual([tokens.token_type, tokens.expires_in, tokens.scope], ["Bearer", 3600, "read"]);

  const answer = await call(tokens.access_token, "read_page", { pageId });
  assert.equal(answer.status, 200);
  assert.match(answer.body.result.content[0].text, /Workshop/);
  const [app] = await connections(ana);
  assert.deepEqual([app.name, app.host, app.scope], ["Chat", "chat.example.com", "read"]);
  assert.ok(app.lastUsedAt && app.createdAt);

  const next = await renew(registered.body.client_id, tokens.refresh_token);
  assert.equal(next.status, 200);
  assert.equal((await mcp(next.body.access_token)).status, 200);

  assert.equal((await api("POST", "oauth/revoke", new URLSearchParams({ token: next.body.refresh_token, client_id: registered.body.client_id }))).status, 200);
  assert.equal((await mcp(next.body.access_token)).status, 401);
  assert.equal((await mcp(tokens.access_token)).status, 401);
  assert.deepEqual(await connections(ana), []);
});

// ---- Client ID Metadata Documents ----

const DOCUMENT = "https://chat.example.com/oauth/client.json";
const document = { client_id: DOCUMENT, client_name: "Chat by document", redirect_uris: [BACK, "cursor://callback"] };
const original = clients.documentRequest.send;
let fetched: string[] = [];
function serve(body: unknown, status = 200, headers: Record<string, string> = {}) {
  fetched = [];
  clients.forgetDocuments();
  clients.documentRequest.send = (async (url: string) => {
    fetched.push(url);
    return { status, headers, body: typeof body === "string" ? body : JSON.stringify(body) };
  }) as typeof original;
}
afterEach(() => {
  clients.documentRequest.send = original;
  clients.forgetDocuments();
});

test("an app with a metadata document connects without registering, and nothing of it is stored", async () => {
  serve(document);
  const before = (await one<{ n: number }>("SELECT COUNT(*) n FROM oauth_clients"))!.n;
  const one_ = await connect(ana, "read", DOCUMENT);
  const two = await connect(ana, "read", DOCUMENT);
  assert.deepEqual(fetched, [DOCUMENT], "kept in memory, asked for once");
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM oauth_clients"))!.n, before);
  // Two devices with the same app stay side by side.
  assert.equal((await mcp(one_.access_token)).status, 200);
  assert.equal((await mcp(two.access_token)).status, 200);
  assert.equal((await connections(ana)).filter((c) => c.name === "Chat by document").length, 2);
  await run("DELETE FROM api_tokens WHERE user_id=?", ana.id);
});

test("a metadata document has to be exactly what the address says, small and direct", async () => {
  const problem = async (clientId = DOCUMENT, redirect = BACK) => {
    const checked = await oauth.checkRequest(authorizeRequest(clientId, { redirect_uri: redirect }).request, ana);
    return checked.ok ? "ok" : checked.problem;
  };
  serve({ ...document, client_id: "https://other.example.com/client.json" });
  assert.equal(await problem(), "client-invalid");
  serve({ ...document, client_name: undefined });
  assert.equal(await problem(), "client-invalid");
  serve("<html>");
  assert.equal(await problem(), "client-invalid");
  serve({ ...document, padding: "x".repeat(17 * 1024) });
  assert.equal(await problem(), "client-invalid");
  // A redirect is not followed.
  serve("", 302, { location: "http://169.254.169.254/" });
  assert.equal(await problem(), "client-unreachable");
  serve({ ...document, redirect_uris: ["cursor://callback"] });
  assert.equal(await problem(), "client-invalid", "nothing left Flowplan would send anybody to");
  serve(document);
  assert.equal(await problem(DOCUMENT, "cursor://callback"), "redirect");
  fetched = [];
  for (const address of ["http://chat.example.com/client.json", "https://chat.example.com/", "https://chat.example.com", "https://user:pw@chat.example.com/c.json", "https://chat.example.com/c.json#x", "https://chat.example.com/a/../c.json"])
    assert.equal(await problem(address), "client-unknown", address);
  assert.deepEqual(fetched, []);
});

test("the guarded fetch refuses addresses inside the own network (SSRF)", async () => {
  for (const address of ["https://127.0.0.1/client.json", "https://169.254.169.254/latest/meta-data", "https://[::1]/client.json", "https://10.0.0.1/client.json"])
    await assert.rejects(original(address));
  assert.equal(await clients.clientOf("https://127.0.0.1/client.json", ana.id), "unreachable");
});

test("a person makes the server fetch only so many documents, and Cache-Control counts", async () => {
  serve(document, 200, { "cache-control": "no-store" });
  await clients.clientOf(DOCUMENT, ana.id);
  await clients.clientOf(DOCUMENT, ana.id);
  assert.equal(fetched.length, 2);
  serve(document, 200, { "cache-control": "max-age=999999999" });
  const now = Date.now();
  await clients.clientOf(DOCUMENT, ana.id, now);
  await clients.clientOf(DOCUMENT, ana.id, now + 59 * 60_000);
  assert.equal(fetched.length, 1);
  await clients.clientOf(DOCUMENT, ana.id, now + 61 * 60_000);
  assert.equal(fetched.length, 2, "an hour at most");
  serve({}, 500);
  const answers = [];
  for (let i = 0; i < 40; i++) answers.push(await clients.clientOf(`https://chat.example.com/${i}.json`, ben.id, now));
  assert.ok(answers.includes("busy"));
  assert.ok(fetched.length <= 30);
});

// ---- Registration ----

test("registration: limits per address, checked addresses, clean names, unused ones go", async () => {
  for (const uri of ["http://chat.example.com/cb", "cursor://cb", "javascript:alert(1)", "https://chat.example.com/cb#x", "https://u:p@chat.example.com/cb", "https://chat.example.com/a b", `https://chat.example.com/${"a".repeat(1000)}`, 7])
    assert.equal((await register({ redirect_uris: [uri] })).body.error, "invalid_redirect_uri", String(uri));
  assert.equal((await register({})).body.error, "invalid_client_metadata");
  assert.equal((await register({ redirect_uris: Array(11).fill(BACK) })).status, 400);
  assert.equal((await register({ redirect_uris: [1, 2, 3, 4].map((n) => `https://chat.example.com/${n}${"a".repeat(900)}`) })).status, 400);
  assert.equal((await register({ redirect_uris: [BACK], grant_types: ["client_credentials"] })).status, 400);
  assert.equal((await register({ redirect_uris: [BACK], client_name: "x".repeat(40_000) })).status, 413);
  const odd = await register({ redirect_uris: [BACK], client_name: `  Flow\u202Eplan\u0000\n${"x".repeat(200)}` });
  assert.match(odd.body.client_name, /^Flow plan x+$/);
  assert.equal([...odd.body.client_name].length, 80);
  assert.equal((await register({ redirect_uris: [BACK], client_name: "\u200b" })).body.client_name, "chat.example.com");
  const answers = [];
  for (let i = 0; i < clients.REGISTRATIONS_PER_ADDRESS + 1; i++) answers.push((await register({ redirect_uris: [BACK] }, { "x-forwarded-for": "203.0.113.5" })).status);
  assert.deepEqual([...new Set(answers)], [201, 429]);
  assert.equal((await register({ redirect_uris: [BACK] }, { "x-forwarded-for": "203.0.113.6" })).status, 201);
  // The whole instance, whatever the addresses.
  const earlier = Date.now() - 10 * 3_600_000;
  let all_ = 0;
  for (let i = 0; i < clients.REGISTRATIONS_PER_HOUR + 5; i++) if (await clients.registerClient({ redirect_uris: [BACK] }, `10.0.${i}`, earlier).catch(() => null)) all_++;
  assert.ok(all_ > 200 && all_ <= clients.REGISTRATIONS_PER_HOUR, String(all_));
  await assert.rejects(clients.registerClient({ redirect_uris: [BACK] }, "10.1.1.1", earlier), { status: 429 });
  // A day later the next registration clears what nobody used – not an app
  // somebody connected.
  const used = await connect(ben);
  await clients.registerClient({ redirect_uris: [BACK] }, "", Date.now() + 100 * 24 * 3_600_000);
  const left = await all<{ id: string }>("SELECT id FROM oauth_clients");
  assert.equal(left.length, 2);
  assert.ok(left.some((c) => c.id === used.client));
  await run("DELETE FROM api_tokens WHERE user_id=?", ben.id);
});

// ---- The request and the consent ----

test("redirect addresses are matched exactly, only a program on the device may change its port", async () => {
  const named = [BACK, "http://127.0.0.1/callback", "http://localhost:3000/cb"];
  const allowed = (uri: unknown) => clients.redirectAllowed(uri, named);
  for (const uri of [BACK, "http://127.0.0.1:52001/callback", "http://127.0.0.1/callback", "http://localhost:9/cb"]) assert.ok(allowed(uri), uri);
  for (const uri of [`${BACK}/`, `${BACK}?x=1`, `${BACK}#x`, BACK.toUpperCase(), "https://chat.example.com:444/connector/callback", "https://chat.example.com.evil.test/connector/callback", "https://chat.example.com@evil.test/connector/callback", "https://evil.test/connector/callback", "http://chat.example.com/connector/callback", "http://127.0.0.1:52001/other", "http://localhost:52001/callback", "http://127.0.0.1.evil.test/callback", "https://127.0.0.1/callback", "//evil.test", "", undefined, [BACK]])
    assert.ok(!allowed(uri), String(uri));
});

test("a wrong request is a page and never a way on: nobody is redirected on an error", async () => {
  const client = await newClient();
  const problem = async (change: Record<string, string | undefined>) => {
    const request = { ...authorizeRequest(client).request, ...change } as Record<string, string>;
    for (const key of Object.keys(change)) if (change[key] === undefined) delete request[key];
    const checked = await oauth.checkRequest(request, ana);
    assert.ok(!checked.ok, JSON.stringify(change));
    assert.ok(!JSON.stringify(checked).includes("evil.test"));
    const sent = await consent(ana, request);
    assert.equal(sent.status, 400);
    assert.equal(sent.body.redirect, undefined);
    return checked.problem;
  };
  assert.equal(await problem({ client_id: "app_unknown" }), "client-unknown");
  assert.equal(await problem({ client_id: undefined }), "client-unknown");
  assert.equal(await problem({ redirect_uri: "https://evil.test/cb" }), "redirect");
  assert.equal(await problem({ redirect_uri: undefined }), "redirect");
  assert.equal(await problem({ response_type: "token" }), "request", "no implicit grant");
  assert.equal(await problem({ code_challenge: undefined }), "request", "no PKCE");
  assert.equal(await problem({ code_challenge_method: "plain" }), "request");
  assert.equal(await problem({ code_challenge_method: undefined }), "request");
  assert.equal(await problem({ resource: "https://evil.test/api/mcp" }), "request");
  assert.equal(await problem({ resource: `${ORIGIN}/api` }), "request");
  // Sent twice counts as not sent.
  assert.equal(oauth.requestFields({ redirect_uri: [BACK, "https://evil.test/cb"], client_id: client, other: "x" }).redirect_uri, undefined);
  // The page itself holds no redirect at all.
  assert.doesNotMatch(readFileSync(new URL("../app/oauth/authorize/page.tsx", import.meta.url), "utf8"), /from "next\/navigation"|redirect\(/);
});

test("refusing leads back with an error and without a code; the state and the app's own query survive", async () => {
  const uri = "https://chat.example.com/cb?tenant=7";
  const client = await newClient([uri]);
  const { request } = authorizeRequest(client, { redirect_uri: uri, state: "a&b=c d" });
  const back = new URL((await consent(ana, request, { approve: false })).body.redirect);
  assert.deepEqual(Object.fromEntries(back.searchParams), { tenant: "7", error: "access_denied", state: "a&b=c d", iss: ORIGIN });
});

test("only the signed-in person on Flowplan's own page can agree", async () => {
  const client = await newClient();
  const { request } = authorizeRequest(client);
  const codes = async () => (await one<{ n: number }>("SELECT COUNT(*) n FROM oauth_codes"))!.n;
  const before = await codes();
  // CSRF: another origin, none, a form post, a token beside the cookie.
  assert.equal((await consent(ana, request, {}, { origin: "https://evil.test" })).status, 403);
  assert.equal((await consent(ana, request, {}, { origin: "null" })).status, 403);
  assert.equal((await consent(ana, request, {}, { "content-type": "text/plain" })).status, 415);
  assert.equal((await consent(ana, request, {}, { origin: "https://evil.test", authorization: "Bearer fp_x" })).status, 403);
  // Not signed in; a personal token is not enough.
  assert.equal((await consent(ana, request, {}, { cookie: "" })).status, 401);
  const personal = await createApiToken(ana, { name: "script", scope: "write" });
  assert.equal((await consent(ana, request, {}, { cookie: "", authorization: `Bearer ${personal.token}` })).status, 403);
  // Signed in as somebody else than the page showed.
  assert.equal((await consent(ana, request, { account: ben.id })).status, 409);
  await assert.rejects(oauth.decide({ ...ana, demo: true } as Identity, { request, approve: true, account: ana.id }), { status: 403 });
  await assert.rejects(oauth.decide({ ...ana, twoFactorSetup: true } as Identity, { request, approve: true, account: ana.id }), { status: 403 });
  await assert.rejects(oauth.decide({ ...ana, apiScope: "write" } as Identity, { request, approve: true, account: ana.id }), { status: 403 });
  assert.equal(await codes(), before);
  await run("DELETE FROM api_tokens WHERE user_id=?", ana.id);
});

test("the consent page is in no frame, and its answer needs no other form target", async () => {
  const { proxy } = await import("../proxy");
  const page = await proxy(new NextRequest(`${ORIGIN}/oauth/authorize?client_id=x`, { headers: { host: "flowplan.example.test" } }));
  const policy = page.headers.get("content-security-policy")!;
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /form-action 'self'(;|$)/);
  const config = (await import("../next.config")).default as { headers?: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
  const rule = (await config.headers!()).filter((r) => r.source === "/oauth/:path*").flatMap((r) => r.headers);
  assert.deepEqual(rule.find((h) => h.key === "X-Frame-Options")?.value, "DENY");
});

test("a sign-in on the way comes back to the consent, and only there", async () => {
  const { loginReturnPath } = await import("../lib/page-location");
  const path = `/oauth/authorize?${new URLSearchParams(authorizeRequest("app_x").request)}`;
  assert.equal(loginReturnPath(path), path);
  for (const other of ["/oauth/authorize", `/${path}`, `https://evil.test${path}`, `${path}#x`, `${path}\\evil`, "/oauth/other?x=1", `${path} x`, `${path}${"a".repeat(9000)}`]) assert.equal(loginReturnPath(other), "/", other);
});

// ---- Codes ----

test("a code is bound to the app, its address, the verifier and the resource, and works once", async () => {
  const client = await newClient(),
    other = await newClient();
  const { verifier, request } = authorizeRequest(client);
  const code = new URL((await consent(ana, request)).body.redirect).searchParams.get("code")!;
  const right = { grant_type: "authorization_code", client_id: client, redirect_uri: BACK, code, code_verifier: verifier, resource: RESOURCE };
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM oauth_codes WHERE code_hash=?", code))!.n, 0, "only its hash is stored");
  for (const wrong of [{ client_id: other }, { redirect_uri: `${BACK}2` }, { code_verifier: pkce().verifier }, { code_verifier: "" }, { code_verifier: request.code_challenge }, { code: "fpg_x" }])
    assert.equal((await token({ ...right, ...wrong })).body.error, "invalid_grant", JSON.stringify(wrong));
  assert.equal((await token({ ...right, resource: "https://evil.test/api/mcp" })).body.error, "invalid_target");
  assert.equal((await token({ ...right, client_secret: "x" })).body.error, "invalid_client");
  assert.equal((await token({ ...right, grant_type: "password", username: "ana", password: "x" })).body.error, "unsupported_grant_type");
  assert.equal((await token({ ...right, grant_type: "client_credentials" })).body.error, "unsupported_grant_type");
  // None of that used it up; two at once get one connection.
  const both = await Promise.all([token(right), token(right)]);
  assert.deepEqual(both.map((a) => a.status).sort(), [200, 400]);
  // The second use ended what the first one got: it was somebody else's.
  const got = both.find((a) => a.status === 200)!.body as Tokens;
  assert.equal((await mcp(got.access_token)).status, 401);
  assert.equal((await kinds("account.app_disconnected")).at(-1)!.severity, "warn");
});

test("a code ends after two minutes and with the account", async () => {
  const client = await newClient();
  const get = async () => {
    const { verifier, request } = authorizeRequest(client);
    const code = new URL((await consent(ben, request)).body.redirect).searchParams.get("code")!;
    return { grant_type: "authorization_code", client_id: client, redirect_uri: BACK, code, code_verifier: verifier };
  };
  await assert.rejects(oauth.tokenAnswer(await get(), Date.now() + oauth.CODE_LIFE + 1), { code: "invalid_grant" });
  const params = await get();
  await run("UPDATE users SET disabled=1 WHERE id=?", ben.id);
  assert.equal((await token(params)).body.error, "invalid_grant");
  await run("UPDATE users SET disabled=0 WHERE id=?", ben.id);
});

test("signing in again replaces the connection of the same registration, for this person only", async () => {
  const first = await connect(ana),
    bens = await connect(ben, "read", first.client),
    second = await connect(ana, "write", first.client);
  assert.equal((await mcp(first.access_token)).status, 401);
  assert.equal((await mcp(second.access_token)).status, 200);
  assert.equal((await mcp(bens.access_token)).status, 200);
  assert.deepEqual((await connections(ana)).map((c) => c.scope), ["write"]);
  await run("DELETE FROM api_tokens");
});

// ---- Renewal ----

test("renewal rotates; a lost answer or two at once is forgiven for a minute, an old token ends it", async () => {
  const c = await connect();
  const two = await Promise.all([renew(c.client, c.refresh_token), renew(c.client, c.refresh_token)]);
  assert.deepEqual(two.map((a) => a.status), [200, 200], "two windows of the app at once");
  assert.notEqual(two[0].body.refresh_token, two[1].body.refresh_token);
  for (const a of two) assert.equal((await mcp(a.body.access_token)).status, 200);
  // The next renewal retires both of that generation.
  const third = await renew(c.client, two[0].body.refresh_token);
  assert.equal(third.status, 200);
  // The first token is two generations old: a copy. Everything ends.
  assert.equal((await renew(c.client, c.refresh_token)).body.error, "invalid_grant");
  assert.equal((await mcp(third.body.access_token)).status, 401);
  assert.equal((await renew(c.client, third.body.refresh_token)).status, 400);
  const event = (await kinds("account.app_disconnected")).at(-1)!;
  assert.deepEqual([event.actor_id, event.severity], [ana.id, "warn"]);
});

test("the token just replaced ends the connection once the minute is over", async () => {
  const c = await connect();
  const now = Date.now();
  const params = (refresh: string) => ({ grant_type: "refresh_token", client_id: c.client, refresh_token: refresh });
  const next = await oauth.tokenAnswer(params(c.refresh_token), now);
  await assert.rejects(oauth.tokenAnswer(params(c.refresh_token), now + oauth.REFRESH_GRACE + 1), { code: "invalid_grant" });
  await assert.rejects(oauth.tokenAnswer(params(next.refresh_token), now + oauth.REFRESH_GRACE + 2), { code: "invalid_grant" });
});

test("a refresh token belongs to its app, never widens the access and ends after 90 days without use", async () => {
  const c = await connect(),
    other = await newClient();
  assert.equal((await renew(other, c.refresh_token)).body.error, "invalid_grant");
  const wide = await token({ grant_type: "refresh_token", client_id: c.client, refresh_token: c.refresh_token, scope: "read write" });
  assert.equal(wide.body.scope, "read");
  assert.equal((await token({ grant_type: "refresh_token", client_id: c.client, refresh_token: c.access_token })).body.error, "invalid_grant");
  const now = Date.now();
  await assert.rejects(oauth.tokenAnswer({ grant_type: "refresh_token", client_id: c.client, refresh_token: wide.body.refresh_token }, now + oauth.REFRESH_LIFE + 60_000), { code: "invalid_grant" });
  assert.equal(await oauth.appIdentity(`Bearer ${wide.body.access_token}`, now + oauth.ACCESS_LIFE + 60_000), null, "an hour for the access token");
  await run("DELETE FROM api_tokens");
});

test("giving back: any token of another app is left alone, the answer never tells", async () => {
  const c = await connect(),
    other = await newClient();
  const revoke = async (params: Record<string, string>) => (await api("POST", "oauth/revoke", new URLSearchParams(params))).status;
  assert.equal(await revoke({ token: c.refresh_token, client_id: other }), 200);
  assert.equal(await revoke({ token: "nonsense", client_id: c.client }), 200);
  assert.equal((await mcp(c.access_token)).status, 200);
  assert.equal(await revoke({ token: c.access_token, client_id: c.client }), 200);
  assert.equal((await mcp(c.access_token)).status, 401);
  assert.equal((await renew(c.client, c.refresh_token)).status, 200, "only that access token went");
  await run("DELETE FROM api_tokens");
});

// ---- What a connection may do ----

test("the tokens work at /api/mcp and nowhere else, never as a session or for administration", async () => {
  const c = await connect(ana, "write");
  assert.equal((await mcp(c.access_token)).status, 200);
  for (const bearer of [c.access_token, c.refresh_token]) {
    const auth = { authorization: `Bearer ${bearer}` };
    for (const path of ["bootstrap", `pages/${pageId}`, "tokens", "oauth/apps", "admin/summary"]) assert.ok([401, 403].includes((await api("GET", path, undefined, auth)).status), path);
    assert.ok([401, 403].includes((await api("POST", "command", JSON.stringify({ action: "page.create" }), { ...json, ...auth })).status));
    assert.equal((await api("GET", "bootstrap", undefined, { cookie: `${cookieName}=${bearer}` })).status, 401);
  }
  assert.equal((await mcp(c.refresh_token)).status, 401, "a refresh token is no access");
  const user = (await oauth.appIdentity(`Bearer ${c.access_token}`))!;
  assert.deepEqual([user.id, user.isAdmin, user.apiScope, user.apiAi ?? false, user.connectedApp], [ana.id, false, "write", false, true]);
  await run("DELETE FROM api_tokens");
});

test("read only means the same as for a personal token, and the app hears what it lacks", async () => {
  const c = await connect(ana, "read");
  const personal = await createApiToken(ana, { name: "r", scope: "read" });
  const names = async (bearer: string) => ((await mcp(bearer)).body.result.tools as { name: string }[]).map((t) => t.name).sort();
  assert.deepEqual(await names(c.access_token), await names(personal.token));
  const refused = await call(c.access_token, "create_page", { spaceId, title: "Nope" });
  assert.equal(refused.status, 403);
  assert.match(refused.headers.get("www-authenticate")!, /error="insufficient_scope".*scope="read write"/);
  assert.equal((await call(personal.token, "create_page", { spaceId, title: "Nope" })).status, 200, "personal tokens answer as before");
  assert.equal(await one("SELECT 1 FROM pages WHERE title='Nope'"), undefined);
  await run("DELETE FROM api_tokens");
});

test("the upload link a tool call hands out works, and ends with the connection", async () => {
  const c = await connect(ana, "write");
  const { PUT } = await import("../app/api/mcp/upload/[token]/handler");
  const link = async () => JSON.parse((await call(c.access_token, "create_upload_link", { pageId, name: "a.txt" })).body.result.content[0].text).uploadUrl as string;
  const send = async (url: string) => (await PUT(new Request(url, { method: "PUT", body: "hello" }), { params: Promise.resolve({ token: url.split("/").pop()! }) })).status;
  assert.equal(await send(await link()), 200);
  const left = await link();
  await saveInstanceSettings({ ...(await instanceSettings()), connectedApps: false });
  assert.equal(await send(left), 404);
  await saveInstanceSettings({ ...(await instanceSettings()), connectedApps: true });
  await run("DELETE FROM api_tokens");
  assert.equal(await send(left), 404);
});

// ---- Switches, accounts, administration ----

test("switched off: no metadata, no sign-in, no access; back on, connections work again", async () => {
  const c = await connect();
  await saveInstanceSettings({ ...(await instanceSettings()), connectedApps: false });
  try {
    assert.equal((await serverRoute()).status, 404);
    assert.equal((await resourceRoute(new Request(ORIGIN), { params: Promise.resolve({}) })).status, 404);
    const refused = await mcp(c.access_token);
    assert.equal(refused.status, 401);
    assert.equal(refused.headers.get("www-authenticate"), 'Bearer realm="flowplan"');
    assert.equal((await renew(c.client, c.refresh_token)).status, 404);
    assert.equal((await register({ redirect_uris: [BACK] })).status, 404);
    assert.equal((await consent(ana, authorizeRequest(c.client).request)).status, 400);
    assert.equal((await api("GET", "oauth/apps", undefined, { cookie: ana.cookie })).body.available, "off");
    const personal = await createApiToken(ana, { name: "still", scope: "read" });
    assert.equal((await mcp(personal.token)).status, 200);
  } finally {
    await saveInstanceSettings({ ...(await instanceSettings()), connectedApps: true });
  }
  assert.equal((await mcp(c.access_token)).status, 200);
  await run("DELETE FROM api_tokens");
});

test("without https there is no signing in, on the own machine there is; another address of the instance ends the tokens", async () => {
  const c = await connect();
  try {
    process.env.APP_URL = "http://flowplan.example.test";
    assert.equal(await oauth.connectedAppsOn(), false);
    process.env.APP_URL = "http://localhost:3000";
    assert.equal(await oauth.connectedAppsOn(), true);
    process.env.APP_URL = "https://moved.example.test/";
    assert.equal(await oauth.appIdentity(`Bearer ${c.access_token}`), null, "made for another resource");
    assert.equal(oauth.authorizationServer().issuer, "https://moved.example.test");
  } finally {
    process.env.APP_URL = ORIGIN;
  }
  await run("DELETE FROM api_tokens");
});

test("like personal tokens: over with the account, resting while it is disabled, unaffected by signing out everywhere", async () => {
  const cleo = await person("Cleo");
  const c = await connect(cleo);
  await run("UPDATE users SET disabled=1 WHERE id=?", cleo.id);
  assert.equal((await mcp(c.access_token)).status, 401);
  assert.equal((await renew(c.client, c.refresh_token)).body.error, "invalid_grant");
  await run("UPDATE users SET disabled=0 WHERE id=?", cleo.id);
  assert.equal((await mcp(c.access_token)).status, 200);
  await run("DELETE FROM sessions WHERE user_id=?", cleo.id);
  assert.equal((await mcp(c.access_token)).status, 200);
  await run("UPDATE users SET disabled=1 WHERE id=?", cleo.id);
  await transaction(async () => await deleteAccount({ ...ben, isAdmin: true } as Identity, cleo.id));
  assert.equal((await mcp(c.access_token)).status, 401);
  for (const table of ["oauth_connections", "oauth_tokens"]) assert.equal((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${table}`))!.n, 0, table);
  assert.equal(await one("SELECT 1 FROM oauth_codes WHERE user_id=?", cleo.id), undefined);
});

test("a blocked address is signed out, a moving instance issues nothing", async () => {
  const c = await connect();
  await securityAction({ ...ben, isAdmin: true } as Identity, { action: "block.add", kind: "network", value: "203.0.113.0/24", hours: 24, reason: "" }, new Headers({ "x-forwarded-for": "198.51.100.1" }));
  const blocked = { "x-forwarded-for": "203.0.113.9" };
  assert.equal((await api("POST", "oauth/token", new URLSearchParams({ grant_type: "refresh_token", client_id: c.client, refresh_token: c.refresh_token }), blocked).catch(() => ({ status: 403 }))).status, 403);
  await run("DELETE FROM security_blocks");
  // lib/instance-read-only.ts: 423, and the refresh token is still good later.
  await run("INSERT INTO instance_settings(key,value) VALUES('instanceMove',?)", JSON.stringify({ readOnlyAt: Date.now() }));
  const refused = await renew(c.client, c.refresh_token);
  assert.deepEqual([refused.status, refused.body.error], [423, "temporarily_unavailable"]);
  assert.equal((await register({ redirect_uris: [BACK] })).status, 423);
  assert.equal((await consent(ana, authorizeRequest(c.client).request)).status, 423);
  await run("DELETE FROM instance_settings WHERE key='instanceMove'");
  assert.equal((await renew(c.client, c.refresh_token)).status, 200);
  await run("DELETE FROM api_tokens");
});

test("the settings list the apps apart from personal tokens; disconnecting is one's own, and an administrator's", async () => {
  const c = await connect(ana, "write");
  await createApiToken(ana, { name: "script", scope: "read" });
  assert.deepEqual((await listApiTokens(ana)).map((t) => t.name), ["script"]);
  const [app] = await connections(ana);
  const disconnect = async (who: Person) => await api("POST", "command", JSON.stringify({ action: "token.revoke", id: app.id }), { ...json, origin: ORIGIN, cookie: who.cookie });
  await disconnect(ben);
  assert.equal((await mcp(c.access_token)).status, 200, "nobody else's");
  await disconnect(ana);
  assert.equal((await mcp(c.access_token)).status, 401);
  assert.equal((await kinds("account.app_disconnected")).at(-1)!.actor_id, ana.id);
  assert.ok((await kinds("account.app_connected")).some((e) => e.actor_id === ana.id && e.detail === "write chat.example.com Chat"));

  const again = await connect(ana);
  const admin = { ...ben, isAdmin: true } as Identity;
  const row = (await securityOverview(Date.now(), admin)).tokens.find((t) => t.app)!;
  assert.deepEqual([row.name, row.host, row.prefix], ["Chat", "chat.example.com", ""]);
  await securityAction(admin, { action: "token.revoke", id: row.id }, new Headers());
  assert.equal((await mcp(again.access_token)).status, 401);
  await run("DELETE FROM api_tokens");
});

test("nothing usable stands in the database, the events or a personal token's slot", async () => {
  const c = await connect(ana);
  const tables = ["api_tokens", "oauth_connections", "oauth_tokens", "oauth_codes", "oauth_clients", "security_events"];
  const dump = JSON.stringify(await Promise.all(tables.map(async (table) => await all(`SELECT * FROM ${table}`))));
  for (const secret of [c.access_token, c.refresh_token, c.params.code, c.params.code_verifier]) assert.ok(!dump.includes(secret));
  const [app] = await connections(ana);
  assert.equal((await mcp(`app:${app.id}`)).status, 401);
  assert.equal((await mcp(`fp_app:${app.id}`)).status, 401);
  await run("DELETE FROM api_tokens");
});

test("merging accounts ends the connections, like personal tokens", async () => {
  const dora = await person("Dora"),
    dora2 = await person("Dora2");
  const c = await connect(dora);
  await mergeAccounts({ ...ben, isAdmin: true } as Identity, dora.id, dora2.id);
  assert.equal((await mcp(c.access_token)).status, 401);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM oauth_codes WHERE user_id=?", dora.id))!.n, 0);
});
