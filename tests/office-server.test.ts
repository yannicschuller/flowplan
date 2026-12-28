// The office server of the instance (#1664, lib/office-server.ts): its
// address and who may name an internal one, its discovery, the signatures of
// its requests (lib/office-proof.ts), the address of the editor, the
// Content Security Policy, and the empty files made for it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeOfficeServer, newProofPair, proofHeaders } from "./helpers/office-server";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-office-server-"));
process.env.APP_URL = "http://flowplan.test";
for (const name of ["OFFICE_SERVER_URL", "OFFICE_SERVER_INTERNAL_URL", "OFFICE_WOPI_URL", "OFFICE_ALLOW_PRIVATE"]) delete process.env[name];
const office = await import("../lib/office-server");
const { proofKey, proofValid, ticksOf, msOfTicks, PROOF_MAX_AGE_MS } = await import("../lib/office-proof");
const { officeModeFor, newOfficeKinds, officePageFrom, officeWayBack } = await import("../lib/office-edit");
const { blankOfficeFile } = await import("../lib/office-blank");
const { saveInstanceSettings, instanceSettings } = await import("../lib/instance-settings");
const { contentSecurityPolicy, proxy } = await import("../proxy");
const { NextRequest } = await import("next/server");

const servers: { close(): Promise<void> }[] = [];
after(async () => {
  for (const s of servers) await s.close();
});
const start = async (...args: Parameters<typeof fakeOfficeServer>) => {
  const server = await fakeOfficeServer(...args);
  servers.push(server);
  return server;
};
const env = async (values: Record<string, string>, work: () => unknown) => {
  const before = { ...process.env };
  Object.assign(process.env, values);
  office.forgetDiscovery();
  try {
    await work();
  } finally {
    for (const name of Object.keys(values)) if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    office.forgetDiscovery();
  }
};
const refusedAs = (text: string) => (e: Error & { status?: number }) => e.message === text && e.status === 400;

test("the address: HTTPS, no credentials, an internal one only with OFFICE_ALLOW_PRIVATE", async () => {
  const { checkedOfficeServer: checked, OFFICE_TEXTS: texts } = office;
  assert.equal(checked("  "), "");
  assert.equal(checked("https://office.example.org/"), "https://office.example.org");
  assert.equal(checked("https://example.org/office/"), "https://example.org/office");
  for (const bad of ["office.example.org", "ftp://office.example.org", "https://u:p@office.example.org", "https://office.example.org/?a=1", "https://office.example.org/#x", "javascript:alert(1)", "https://office.example.org/a;b", 7])
    assert.throws(() => checked(bad), refusedAs(texts.address), String(bad));
  for (const inside of ["https://10.0.0.5", "https://127.0.0.1:9980", "https://169.254.169.254", "https://[::1]", "https://[::ffff:10.0.0.1]", "https://localhost", "https://office.local", "https://collabora"])
    assert.throws(() => checked(inside, false), refusedAs(texts.internal), inside);
  assert.equal(checked("http://192.168.1.20:9980", true), "http://192.168.1.20:9980");
  assert.throws(() => checked("http://office.example.org", false), refusedAs(texts.address), "plain HTTP only where internal addresses are allowed");
  await env({ APP_URL: "https://flowplan.test" }, () => assert.throws(() => checked("http://192.168.1.20", true), refusedAs(texts.insecure), "a browser would not show it"));
});

test("settings and environment: off by default, the environment wins, \"off\" keeps it off", async () => {
  assert.equal(await office.officeServer(), null);
  assert.equal((await office.officeOffer())?.own, true, "Flowplan's own editors");
  await saveInstanceSettings({ officeEditors: false });
  assert.equal(await office.officeOffer(), null);
  await saveInstanceSettings({ officeEditors: true });
  await assert.rejects(saveInstanceSettings({ officeServerUrl: "https://10.1.2.3" }), refusedAs(office.OFFICE_TEXTS.internal));
  assert.equal((await instanceSettings()).officeServerUrl, "");
  await saveInstanceSettings({ officeServerUrl: "https://office.example.org/" });
  assert.equal((await office.officeServer())?.url, "https://office.example.org");
  assert.equal((await office.officeServer())?.allowPrivate, false);
  await env({ OFFICE_SERVER_URL: "off" }, async () => assert.equal(await office.officeServer(), null));
  await env({ OFFICE_SERVER_URL: "http://10.0.0.9:9980", OFFICE_SERVER_INTERNAL_URL: "http://collabora:9980" }, async () => {
    const server = await office.officeServer();
    assert.deepEqual({ url: server?.url, internal: server?.internal, allowPrivate: server?.allowPrivate, fromEnv: server?.fromEnv }, { url: "http://10.0.0.9:9980", internal: "http://collabora:9980", allowPrivate: true, fromEnv: true });
    await assert.rejects(saveInstanceSettings({ officeServerUrl: "https://other.example.org" }), { status: 409, message: office.OFFICE_TEXTS.fixed });
  });
  await env({ OFFICE_SERVER_URL: "http://office.example.org", APP_URL: "https://flowplan.test" }, async () => assert.equal(await office.officeServer(), null, "plain HTTP under HTTPS"));
  assert.equal(office.wopiSource("x"), "http://flowplan.test/api/wopi/files/x");
  await env({ OFFICE_WOPI_URL: "http://flowplan:3000/" }, () => assert.equal(office.wopiSource("x"), "http://flowplan:3000/api/wopi/files/x"));
  await saveInstanceSettings({ officeServerUrl: "" });
});

test("the connection test: what the server can do, nothing of an address that is none, no internal address", async () => {
  const keys = { current: newProofPair() };
  const collabora = await start({ keys }),
    only = await start({ product: "onlyoffice", keys: null });
  await env({ OFFICE_ALLOW_PRIVATE: "true" }, async () => {
    const found = await office.checkOfficeServer(collabora.url);
    assert.deepEqual(found, { product: "collabora", edit: ["docx", "xlsx", "pptx", "odt", "ods", "odp"], view: ["doc", "xls", "ppt"], signed: true, host: "flowplan.test" });
    assert.deepEqual(collabora.asked, ["GET /hosting/discovery"]);
    const second = await office.checkOfficeServer(only.url);
    assert.equal(second.product, "onlyoffice");
    assert.equal(second.signed, false);
    await assert.rejects(office.checkOfficeServer(`${collabora.url}/elsewhere`), { status: 502, message: office.OFFICE_TEXTS.notOffice });
    await assert.rejects(office.checkOfficeServer("http://127.0.0.1:9"), { status: 502, message: office.OFFICE_TEXTS.unreachable });
  });
  // A name that only resolves to an internal address is refused when asked.
  await assert.rejects(office.readDiscovery(collabora.url.replace("http:", "https:"), false), { status: 400, message: office.OFFICE_TEXTS.internal });
  assert.equal(collabora.asked.length, 2, "nothing was sent there");
});

test("the discovery: only office formats, entities, no doctype tricks, damaged keys are no keys", () => {
  const { parseDiscovery } = office;
  assert.equal(parseDiscovery("<html></html>"), null);
  assert.equal(parseDiscovery("<wopi-discovery></wopi-discovery>"), null);
  const found = parseDiscovery(
    `<!DOCTYPE x [<!ENTITY a "b">]><wopi-discovery><app name="Word"><action name='edit' ext="DOCX" urlsrc='https://o.example/hosting/wopi/word/edit?&lt;ui=UI_LLCC&amp;&gt;&amp;'/><action name="edit" ext="html" urlsrc="https://o.example/x"/><action name="edit" ext="constructor" urlsrc="https://o.example/x"/><action name="convert" ext="doc" urlsrc="https://o.example/x"/></app><proof-key modulus="AAAA" exponent="AQAB"/></wopi-discovery>`,
  )!;
  assert.deepEqual([...found.actions], [["docx", { edit: "https://o.example/hosting/wopi/word/edit?<ui=UI_LLCC&>&" }]]);
  assert.equal(found.proof, null);
  assert.equal(found.product, "onlyoffice");
});

test("the editor's address: placeholders filled, always on the entered origin", () => {
  const values = { source: "http://flowplan.test/api/wopi/files/1", language: "de-DE", dark: true };
  const at = (url: string, urlsrc: string) => office.editorUrl({ url, origin: new URL(url).origin }, urlsrc, values);
  const source = encodeURIComponent(values.source);
  assert.equal(at("https://o.example", "https://o.example/browser/1/cool.html?"), `https://o.example/browser/1/cool.html?WOPISrc=${source}&lang=de-DE`);
  assert.equal(
    at("https://o.example", "http://internal:80/hosting/wopi/word/edit?<rs=DC_LLCC&><dchat=DISABLE_CHAT&><thm=THEME_ID&><ui=UI_LLCC&><wopisrc=WOPI_SOURCE&>&"),
    `https://o.example/hosting/wopi/word/edit?rs=de-DE&thm=2&ui=de-DE&wopisrc=${source}&lang=de-DE`,
  );
  assert.match(at("https://o.example/office", "http://internal/browser/1/cool.html?"), /^https:\/\/o\.example\/office\/browser\/1\/cool\.html\?/);
  assert.match(at("https://o.example/office", "https://o.example/office/browser/1/cool.html"), /^https:\/\/o\.example\/office\/browser\/1\/cool\.html\?/);
  for (const evil of ["https://evil.example/x?", "//evil.example/x", "javascript:alert(1)"]) assert.match(at("https://o.example", evil), /^https:\/\/o\.example\//, evil);
});

test("proof keys: current, old and rotated ones; another token, address or key and an old time are refused", () => {
  const [current, old, other] = [newProofPair(), newProofPair(), newProofPair()];
  const keyOf = (pair: typeof current) => proofKey(pair.modulus, pair.exponent)!;
  const keys = { current: keyOf(current), old: keyOf(old) };
  const url = "https://flowplan.test/api/wopi/files/1?access_token=abc",
    now = Date.UTC(2030, 0, 1);
  const given = (signedBy: Parameters<typeof proofHeaders>[2], at = now, token = "abc", address = url) => {
    const h = proofHeaders(url, "abc", signedBy, at);
    return { token, url: address, timestamp: h["X-WOPI-TimeStamp"], proof: h["X-WOPI-Proof"], proofOld: h["X-WOPI-ProofOld"] };
  };
  assert.equal(msOfTicks(ticksOf(now)), now);
  assert.ok(proofValid(keys, given({ current, old }), now));
  assert.ok(proofValid(keys, given({ current: other, old: current }), now), "the server already has a newer key");
  assert.ok(proofValid(keys, given({ current: old, old: other }), now), "the server still uses the one before");
  assert.ok(!proofValid(keys, given({ current: other, old }), now), "the old signature with the old key alone does not count");
  assert.ok(!proofValid(keys, given({ current: other }), now));
  assert.ok(!proofValid(keys, given({ current }, now, "abd"), now), "another token");
  assert.ok(!proofValid(keys, given({ current }, now, "abc", url.replace("files/1", "files/2")), now), "another file");
  assert.ok(proofValid(keys, given({ current }, now - PROOF_MAX_AGE_MS + 1000), now));
  assert.ok(!proofValid(keys, given({ current }, now - PROOF_MAX_AGE_MS - 1000), now), "more than 20 minutes old");
  assert.ok(!proofValid(keys, given({ current }, now + PROOF_MAX_AGE_MS + 1000), now));
  for (const timestamp of [null, "", "x", "-1", "9".repeat(19)]) assert.ok(!proofValid(keys, { ...given({ current }), timestamp }, now));
  assert.ok(!proofValid(keys, { ...given({ current }), proof: null }, now));
  assert.equal(proofKey("not a key", "AQAB"), null);
});

test("CSP: the office server's origin only on the page with the editor", async () => {
  const directive = (policy: string, name: string) => policy.split("; ").find((d) => d.startsWith(`${name} `));
  assert.equal(directive(contentSecurityPolicy("n", false), "form-action"), "form-action 'self'");
  const policyOf = async (path: string) => (await proxy(new NextRequest(`http://flowplan.test${path}`, { headers: { host: "flowplan.test" } }))).headers.get("content-security-policy") || "";
  const page = `/office/${crypto.randomUUID()}`;
  assert.equal(directive(await policyOf(page), "form-action"), "form-action 'self'", "without an office server nothing changes");
  await env({ OFFICE_SERVER_URL: "http://office.example.org:9980/docs" }, async () => {
    const policy = await policyOf(page);
    assert.equal(directive(policy, "form-action"), "form-action 'self' http://office.example.org:9980");
    assert.match(directive(policy, "frame-src")!, / http:\/\/office\.example\.org:9980( |$)/);
    assert.ok(!/office\.example/.test(directive(policy, "script-src")! + directive(policy, "connect-src")! + directive(policy, "frame-ancestors")!));
    for (const other of ["/", "/login", "/share/x", "/collect/x", `${page}/more`]) assert.ok(!(await policyOf(other)).includes("office.example"), other);
  });
});

test("what is offered: by the discovery and the person's right", () => {
  const offer = { edit: ["docx", "xlsx"], view: ["doc"], newFormat: "ooxml" } as never;
  assert.equal(officeModeFor(offer, "A.DOCX"), "edit");
  assert.equal(officeModeFor(offer, "a.docx", false), "view");
  assert.equal(officeModeFor(offer, "a.doc"), "view");
  for (const none of ["a.pptx", "a.pdf", "a", "docx", "a.constructor"]) assert.equal(officeModeFor(offer, none), null, none);
  assert.equal(officeModeFor(null, "a.docx"), null);
  assert.deepEqual(newOfficeKinds(offer), ["document", "sheet"]);
  assert.deepEqual(newOfficeKinds(null), []);
});

test("empty files: complete packages of their kind", async () => {
  const { officeKindOf } = await import("../lib/office-files");
  for (const extension of ["docx", "xlsx", "pptx", "odt", "ods", "odp"] as const) {
    const file = blankOfficeFile(extension);
    assert.equal(file.subarray(0, 4).toString("latin1"), "PK\u0003\u0004", extension);
    const text = file.toString("latin1");
    if (extension.startsWith("o")) assert.match(text.slice(30, 100), /^mimetypeapplication\/vnd\.oasis\.opendocument\./, extension);
    else assert.match(text, /\[Content_Types\]\.xml/);
    // Every part a relationship names is there.
    for (const m of text.matchAll(/Target="([^"]+)"/g)) assert.ok(text.includes(m[1].split("/").pop()!), `${extension}: ${m[1]}`);
    if (extension !== "xlsx" && extension !== "ods") assert.equal(officeKindOf(`x.${extension}`), extension);
  }
});

test("the editor's page knows the way back, and only into the workspace (#1891)", () => {
  const id = "0b8f6c1e-1111-4222-8333-444455556666";
  const back = (address: string) => officeWayBack(new URL(address, "https://flowplan.test").hash);
  const record = `#page=${id}&row=${id}&full=1`;
  assert.equal(back(officePageFrom(id, record)), `/${record}`);
  assert.equal(new URL(officePageFrom(id, record), "https://flowplan.test").pathname, `/office/${id}`);
  // Opened again, it is another address.
  assert.notEqual(officePageFrom(id, record, 1), officePageFrom(id, record, 2));
  // From the start, or by its plain link.
  assert.equal(back(officePageFrom(id, "")), "/");
  assert.equal(back(`/office/${id}`), "/");
  for (const from of ["https://example.org", "//example.org", "/api/auth/logout", "javascript:alert(1)"]) assert.equal(back(officePageFrom(id, from)), "/");
});
