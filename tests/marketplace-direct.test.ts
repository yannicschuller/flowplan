// Submitting to the marketplace straight from the publish dialog (#1542,
// lib/marketplace-connect.ts): which answers of the connect window count,
// where the token stays, what is sent, and which page may reach the
// marketplace. The marketplace's side is tested in flowplan-marketplace
// (tests/direct.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mp-direct-"));
process.env.FLOWPLAN_MARKETPLACE_URL = "https://market.example.test";
const connect = await import("../lib/marketplace-connect");
const { packageFile, trustedSource } = await import("../lib/marketplace-handover");

const M = "https://market.example.test";
const token = () => `mpg_${connect.newState()}`;
const answer = (state: string, extra: object = {}) => ({ type: "flowplan-connect-grant", state, token: token(), expiresAt: Date.now() + 1000, account: { name: "Ada" }, ...extra });
const grant = (extra: object = {}) => ({ origin: M, token: token(), expiresAt: Date.now() + 60_000, name: "Ada", ...extra });
function memory() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

test("the connect window's answer: only this window, this origin and this state", () => {
  const win = {},
    state = connect.newState();
  assert.match(state, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(state, connect.newState());
  assert.equal(trustedSource({ origin: M, source: win, data: null } as never, M, win), true);
  assert.equal(trustedSource({ origin: "https://evil.example", source: win, data: null } as never, M, win), false, "another origin");
  assert.equal(trustedSource({ origin: M, source: {}, data: null } as never, M, win), false, "another window");

  const good = connect.parseConnectAnswer(answer(state), state, M);
  assert.ok(good?.type === "grant" && good.grant.origin === M && good.grant.name === "Ada");
  assert.equal(connect.parseConnectAnswer(answer(connect.newState()), state, M), null, "another state");
  assert.equal(connect.parseConnectAnswer(answer(""), "", M), null, "no state");
  assert.equal(connect.parseConnectAnswer(answer(state, { token: "x" }), state, M), null);
  assert.equal(connect.parseConnectAnswer(answer(state, { expiresAt: "soon" }), state, M), null);
  const named = connect.parseConnectAnswer(answer(state, { origin: "https://evil.example" }), state, M);
  assert.ok(named?.type === "grant" && named.grant.origin === M, "the message can't redirect the token's use");
  assert.deepEqual(connect.parseConnectAnswer({ type: "flowplan-connect-refused", state, reason: "declined" }, state, M), { type: "refused", reason: "declined" });
  assert.equal(connect.parseConnectAnswer({ type: "flowplan-connect-refused", state: "x", reason: "declined" }, state, M), null);
});

test("the token stays in this browser, per account, and goes on sign-out", () => {
  const store = memory();
  const mine = grant();
  assert.equal(connect.saveGrant("ada", mine, store), true);
  assert.deepEqual(connect.readGrant("ada", M, Date.now(), store), mine);
  assert.equal(connect.readGrant("bob", M, Date.now(), store), null, "another account of this instance");
  assert.equal(connect.readGrant("ada", "https://other.example", Date.now(), store), null, "another marketplace");
  assert.equal(store.length, 0, "a grant for another marketplace is removed");
  connect.saveGrant("ada", grant({ expiresAt: Date.now() - 1 }), store);
  assert.equal(connect.readGrant("ada", M, Date.now(), store), null, "ran out");
  assert.equal(store.length, 0);

  connect.saveGrant("ada", mine, store);
  connect.saveGrant("bob", grant(), store);
  store.setItem("something-else", "stays");
  const revoked: string[] = [];
  connect.forgetAllGrants(store, (g) => revoked.push(g.token));
  assert.equal(store.length, 1);
  assert.equal(store.getItem("something-else"), "stays");
  assert.equal(revoked.length, 2);
  assert.match(readFileSync(new URL("../components/sign-out.ts", import.meta.url), "utf8"), /clearAccountData[\s\S]*forgetAllGrants\(\)/);
});

test("submitting: no cookies, the token only in the header, the form's fields", async () => {
  const mine = grant();
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json({ versionId: "v 1", findings: [{ level: "warning", de: "Hinweis", en: "Note" }, { level: "x" }] }, { status: 201 });
  }) as typeof fetch;
  const fields = { titleDe: " Ruhig ", titleEn: "Calm", summaryDe: "", summaryEn: "A calm theme", category: "other", tags: "blue, calm", language: "multi" } as never;
  const meta = connect.submissionMeta(fields, { minVersion: "0.16.0", license: "CC-BY-4.0", rights: false });
  assert.equal(meta.rights, false, "the confirmation is never filled in");
  assert.equal(meta.titleDe, "Ruhig");
  const result = await connect.submitDirect(mine, { name: "calm.flowplan-template", bytes: new ArrayBuffer(4) }, meta, fetcher);
  assert.deepEqual(result, { ok: true, url: `${M}/me?sent=v%201#v-v%201`, findings: [{ level: "warning", de: "Hinweis", en: "Note" }] });
  assert.equal(await connect.grantProblem(mine, fetcher), null);
  for (const { url, init } of calls) {
    assert.ok(url.startsWith(`${M}/api/direct/`));
    assert.ok(!url.includes(mine.token));
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.deepEqual(init.headers, { Authorization: `Bearer ${mine.token}` });
  }
});

test("problems: each answer has its own message, an old marketplace is recognised", async () => {
  const problem = (status: number, error = "") => {
    const r = connect.submitResult(M, status, { error });
    return r.ok ? null : r.problem;
  };
  assert.equal(problem(401, "grant_invalid"), "disconnected");
  assert.equal(problem(413), "too_large");
  assert.equal(problem(429), "rate_limited");
  assert.equal(problem(422, "package_invalid"), "refused");
  assert.equal(problem(422, "invalid_form"), "form");
  assert.equal(problem(500), "failed");
  assert.equal(problem(201), "failed", "a success without an id is none");
  const down = (async () => {
    throw new TypeError("offline");
  }) as typeof fetch;
  const status = (code: number, body: unknown = {}) => (async () => Response.json(body, { status: code })) as typeof fetch;
  assert.equal(await connect.grantProblem(grant(), down), "unreachable");
  assert.equal(await connect.grantProblem(grant(), status(401)), "disconnected");
  assert.equal(await connect.offersDirect(M, status(200, { submit: 1 })), true);
  assert.equal(await connect.offersDirect(M, status(200, { submit: 2 })), false, "a later contract");
  assert.equal(await connect.offersDirect(M, status(404)), false, "an older marketplace");
  assert.equal(await connect.offersDirect(M, down), false);
});

test("the policy lets only the app itself reach the marketplace", async () => {
  const { proxy } = await import("../proxy");
  const policy = async (path: string) => {
    const response = await proxy(new NextRequest(`http://localhost:3000${path}`, { headers: { host: "localhost:3000" } }));
    return /connect-src[^;]*/.exec(response.headers.get("content-security-policy") || "")?.[0] ?? "";
  };
  assert.match(await policy("/"), /https:\/\/market\.example\.test/);
  assert.doesNotMatch(await policy("/login"), /market\.example/);
  assert.doesNotMatch(await policy("/share/abc"), /market\.example/);
});

test("one package file is recognised by its name, several files never", () => {
  const file = (name: string) => ({ name });
  assert.equal(packageFile([file("flowlet-calendar.flowplan-template")])?.name, "flowlet-calendar.flowplan-template");
  assert.equal(packageFile([file("Plan.FLOWPLAN-TEMPLATE")])?.name, "Plan.FLOWPLAN-TEMPLATE");
  assert.equal(packageFile([file("notes.zip")]), null);
  assert.equal(packageFile([file("a.flowplan-template"), file("b.png")]), null);
  assert.equal(packageFile([]), null);
});
