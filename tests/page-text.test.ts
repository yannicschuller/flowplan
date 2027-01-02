// While someone writes in a long document, its tab no longer loads the whole
// document again and again: the refresh of the open page names the text the
// tab has (components/page-text.ts), and the editor's own check says what it
// has and hears only what it lacks (components/document-check.ts, GET
// /api/documents/check). Each answer is still only for who may read the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import * as Y from "yjs";
import type { Identity } from "../lib/types";
import { refreshRequest, withPageRows } from "../components/page-rows";
import { LONG_TEXT, TEXT_EVERY_MS, textParam, textUnchanged } from "../components/page-text";
import { createSwrCache } from "../lib/swr-cache";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-text-"));
process.env.APP_URL = "https://flowplan.example.test";
const { inRequestScope } = await import("./helpers/next-request");
const { run, one, id } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { cookieName, hash } = await import("../lib/auth");
const { htmlState } = await import("../lib/document-server");
const { formatHeaders } = await import("../lib/document-format");
const { VECTOR_HEADER } = await import("../lib/live-vector");
const api = await import("../app/api/[...path]/handler");

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const from64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));
async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  const token = id() + id();
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", hash(token), uid, "[]", Date.now() + 86_400_000);
  return { user: { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity, token };
}
const ana = await person("ana"),
  ben = await person("ben");
const wid = await createWorkspace(ana.user.id, "WS");
const space = (await bootstrap(ana.user, wid)).spaces[0].id;

async function get(who: { token: string }, path: string, headers: Record<string, string> = {}) {
  const url = `https://flowplan.example.test${path}`;
  const req = new Request(url, { headers: { ...formatHeaders, cookie: `${cookieName}=${who.token}`, ...headers } });
  const params = Promise.resolve({ path: new URL(url).pathname.slice("/api/".length).split("/") });
  const { value } = await inRequestScope(req, () => api.GET(req as never, { params } as never) as Promise<Response>);
  const text = value.status === 304 ? "" : await value.text();
  return { status: value.status, headers: value.headers, size: text.length, text, json: (text ? JSON.parse(text) : null) as Record<string, unknown> & { state: string | null; html: string; generation: string; update?: string; full?: true; textLeftOut?: true; textTag?: string; comments: unknown[]; page: { id: string; kind: string; title: string } } };
}
const PARAGRAPHS = 1000;
const long = Array.from({ length: PARAGRAPHS }, (_, i) => `<p>Paragraph ${i}: what was agreed, who does it, by when, and what is still open about it.</p>`).join("");
async function longPage() {
  const page = await createPage(wid, space, ana.user.id, "Long");
  const { generation } = (await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", page))!;
  await command(ana.user, { action: "document.sync", pageId: page, generation, update: b64(htmlState(long)) });
  return page;
}
// An editor types a paragraph and saves it.
async function type(page: string, generation: string, doc: Y.Doc, text: string) {
  const before = Y.encodeStateVector(doc);
  const paragraph = new Y.XmlElement("paragraph");
  paragraph.insert(0, [new Y.XmlText(text)]);
  doc.getXmlFragment("default").push([paragraph]);
  await command(ana.user, { action: "document.sync", pageId: page, generation, update: b64(Y.encodeStateAsUpdate(doc, before)), vector: b64(Y.encodeStateVector(doc)), client: crypto.randomUUID() });
}
const textOf = (doc: Y.Doc) => doc.getXmlFragment("default").toString();

test("the refresh of an open page comes without the text the tab has", async () => {
  const page = await longPage();
  const opened = await get(ana, refreshRequest(page, null));
  assert.ok(opened.json.html.length + opened.json.state!.length > LONG_TEXT);
  assert.equal(opened.headers.get("X-Flowplan-Rows"), null);
  const path = refreshRequest(page, opened.json as never);
  assert.match(path, /&text=/);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, from64(opened.json.state!));
  await type(page, opened.json.generation, doc, "One more");
  await command(ana.user, { action: "comment.create", pageId: page, body: "Looks good" });
  const light = await get(ana, path);
  assert.equal(light.json.textLeftOut, true);
  // Not one for the offline copy (public/sw.js keeps only whole pages).
  assert.equal(light.headers.get("X-Flowplan-Rows"), "delta");
  const full = await get(ana, refreshRequest(page, null));
  console.log(`  refresh of ${PARAGRAPHS} paragraphs: ${full.size} → ${light.size} bytes, compressed ${gzipSync(full.text).length} → ${gzipSync(light.text).length}`);
  assert.ok(light.size < 20_000 && full.size > 200_000);
  // What stands around the text is as in the full answer.
  const { html: _h, state: _s, textLeftOut: _t, ...head } = light.json;
  const { html: _h2, state: _s2, textTag, ...whole } = full.json;
  assert.deepEqual(head, whole);
  // The page keeps the text it had, with the new comment.
  const merged = withPageRows(light.json as never, opened.json as never) as unknown as typeof opened.json;
  assert.equal(merged.html, opened.json.html);
  assert.equal(merged.state, opened.json.state);
  // … and its tag (lib/text-since.ts): the newer text is another one.
  assert.ok(opened.json.textTag && merged.textTag === opened.json.textTag && textTag !== merged.textTag);
  assert.equal(merged.comments.length, 1);
  assert.equal("textLeftOut" in merged, false);
  assert.ok(textUnchanged(merged));
  assert.equal(withPageRows(light.json as never, merged as never), merged, "the same answer draws nothing again");
  // Another generation (a version restored): the text comes at once.
  await run("UPDATE documents SET generation='restored' WHERE page_id=?", page);
  const restored = await get(ana, path);
  assert.equal(restored.json.textLeftOut, undefined);
  assert.equal(restored.json.html, full.json.html);
});

test("the page is never shown without its text, and the text comes along now and then", async () => {
  const text = "x".repeat(LONG_TEXT);
  const open = { page: { id: "p", kind: "document" }, state: text, html: "<p>a</p>", generation: "1" };
  const light = { page: { id: "p", kind: "document", title: "New" }, state: null, html: "", generation: "1", textLeftOut: true as const };
  for (const other of [null, { ...open, generation: "2" }, { ...open, page: { id: "q", kind: "document" } }, { ...open, state: null }]) assert.equal(withPageRows(light as never, other as never), other);
  const now = 1_000_000;
  assert.match(textParam("p", open, now), /^&text=1$/);
  assert.match(textParam("p", open, now + TEXT_EVERY_MS - 1), /^&text=1$/);
  assert.equal(textParam("p", open, now + TEXT_EVERY_MS), "");
  assert.match(textParam("p", open, now + TEXT_EVERY_MS + 1), /^&text=1$/);
  for (const whole of [null, { ...open, state: "short" }, { ...open, page: { id: "p", kind: "whiteboard" } }, { ...open, page: { id: "q", kind: "document" } }, { ...open, state: null }]) assert.equal(textParam("p", whole as never, now), "");
  // A large page is not written to the tab's storage again for its head alone.
  const stored = new Map<string, string>();
  let writes = 0;
  const storage = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => (writes++, void stored.set(k, v)), removeItem: (k: string) => void stored.delete(k), key: (i: number) => [...stored.keys()][i] ?? null, get length() { return stored.size; } };
  const cache = createSwrCache({ storage: storage as never });
  cache.scope("u");
  const before = writes;
  cache.set("page:p", open, { version: "1", policy: "persist", maxBytes: 1_000_000, storedStays: true });
  assert.equal(writes, before + 1, "nothing stored yet");
  cache.set("page:p", { ...open, generation: "1", head: 2 }, { version: "2", policy: "persist", maxBytes: 1_000_000, storedStays: true });
  assert.equal(writes, before + 1);
  assert.equal(cache.get("page:p")?.version, "2");
  cache.set("page:p", open, { version: "3", policy: "none" });
  assert.equal([...stored.keys()].some((key) => key.includes("page:p")), false);
});

test("the editor's check brings only what it lacks, to who may read the page", async () => {
  const page = await longPage();
  const opened = (await get(ana, `/api/pages/${page}`)).json;
  const mine = new Y.Doc(),
    theirs = new Y.Doc();
  for (const doc of [mine, theirs]) Y.applyUpdate(doc, from64(opened.state!));
  const check = (who: { token: string }, doc: Y.Doc, headers: Record<string, string> = {}, generation = opened.generation, pageId = page) =>
    get(who, `/api/documents/check?page=${pageId}&generation=${generation}`, { [VECTOR_HEADER]: b64(Y.encodeStateVector(doc)), ...headers });
  await type(page, opened.generation, mine, "Mine");
  const own = await check(ana, mine);
  const full = await get(ana, `/api/pages/${page}`);
  console.log(`  check after one's own change: ${full.size} → ${own.size} bytes`);
  assert.ok(own.size < 5_000, String(own.size));
  assert.deepEqual(Object.keys(own.json).sort(), ["generation", "update"]);
  const again = { "If-None-Match": own.headers.get("etag")! };
  assert.equal((await check(ana, mine, again)).status, 304);
  // Someone else writes what this editor missed.
  await type(page, opened.generation, theirs, "Theirs");
  const missed = await check(ana, mine, again);
  assert.equal(missed.status, 200);
  Y.applyUpdate(mine, from64(missed.json.update!));
  assert.match(textOf(mine), /Mine/);
  assert.match(textOf(mine), /Theirs/);
  // Another generation, no vector, an unreadable one: the page says more.
  assert.deepEqual((await check(ana, mine, {}, "other")).json, { full: true });
  for (const vector of ["", "?"]) assert.deepEqual((await check(ana, mine, { [VECTOR_HEADER]: vector })).json, { full: true });
  // Only who may read the page, also when the answer was kept for another.
  assert.equal((await check(ana, mine)).status, 200);
  assert.ok([403, 404].includes((await check(ben, mine)).status));
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')", wid, ben.user.id);
  const his = await check(ben, mine);
  assert.equal(his.status, 200);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, ben.user.id);
  assert.ok([403, 404].includes((await check(ben, mine, { "If-None-Match": his.headers.get("etag")! })).status));
  assert.equal((await get({ token: "nobody" }, `/api/documents/check?page=${page}&generation=1`)).status, 401);
});
