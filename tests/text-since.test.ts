// A document opened again or reloaded (lib/text-since.ts, components/
// page-rows.ts): its text comes only when it is another one, the rest –
// who reads it, comments – always, and the visit counts as before. Asked
// without `rows`, or without the tag, an answer is what it was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-text-since-"));
const { inRequestScope } = await import("./helpers/next-request");
const { id, run, one } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { pageRequest, setOfflineCopy, withPageRows } = await import("../components/page-rows");
const { appRowsKeys } = await import("../lib/offline-kind");
const general = await import("../app/api/[...path]/handler");

const uid = id();
await run("INSERT INTO users(id,subject,name,email,email_verified,onboarded_at) VALUES(?,?,?,?,1,1)", uid, uid, "Ada", "ada@example.test");
const token = id();
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3_600_000);
const ada = { id: uid, name: "Ada", email: "ada@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as never;
const wid = await createWorkspace(uid, "Text");
const space = (await bootstrap(ada, wid)).spaces[0].id;
const make = async (extra: Record<string, unknown>) => ((await command(ada, { action: "page.create", workspaceId: wid, spaceId: space, ...extra })) as { id: string }).id;
const doc = await make({ title: "Long", kind: "document" });
const write = async (html: string) => {
  await run("UPDATE documents SET html=?,state=NULL WHERE page_id=?", html, doc);
  await run("UPDATE pages SET updated_at=updated_at WHERE id=?", doc);
};
await write(`<p>${"A long text. ".repeat(20_000)}</p>`);

type Answer = { page: { id: string; title: string }; html?: string; state?: string | null; textTag?: string; readers?: { seenAt: number }[]; comments: unknown[] };
async function get(url: string, headers: Record<string, string> = {}) {
  const req = new Request(`http://localhost${url}`, { headers: { cookie: `flowplan_session=${token}`, "x-flowplan-format": "99", ...headers } });
  const path = new URL(req.url).pathname.split("/").slice(2);
  const { value } = await inRequestScope(req, () => general.GET(req as never, { params: Promise.resolve({ path }) }));
  const response = value as Response;
  const text = await response.text();
  return { status: response.status, headers: response.headers, bytes: text.length, answer: (text ? JSON.parse(text) : null) as Answer };
}
const visit = { "x-flowplan-visit": "1" };

test("opened again, a document comes without the text the tab has, and the visit counts", async () => {
  const first = await get(pageRequest(doc, null), visit);
  assert.equal(first.status, 200);
  assert.ok(first.answer.textTag && first.answer.html!.length > 200_000 && first.answer.state);
  const kept = withPageRows(first.answer, null);
  assert.equal(kept, first.answer, "a whole answer stays as it is");
  const seen = Number((await one<{ seen_at: number }>("SELECT seen_at FROM page_visits WHERE page_id=?", doc))!.seen_at);
  await run("UPDATE page_visits SET seen_at=? WHERE page_id=?", seen - 60_000, doc);

  const second = await get(pageRequest(doc, kept), visit);
  assert.equal(second.status, 200);
  assert.ok(!("html" in second.answer) && !("state" in second.answer));
  assert.ok(second.bytes < first.bytes / 50, `${second.bytes} of ${first.bytes}`);
  assert.ok(Number((await one<{ seen_at: number }>("SELECT seen_at FROM page_visits WHERE page_id=?", doc))!.seen_at) >= seen, "the visit is recorded");
  const again = withPageRows(second.answer, kept);
  assert.equal(again.html, first.answer.html);
  assert.equal(again.state, first.answer.state);
  assert.equal(again.textTag, first.answer.textTag);
  assert.ok(again.readers![0].seenAt >= seen, "with who read it, as of now");
  // The service worker must not take it for the page (public/sw.js).
  assert.equal(appRowsKeys(pageRequest(doc, kept))!.keep(second.headers.get("x-flowplan-rows")), null);
  assert.equal(appRowsKeys(pageRequest(doc, null))!.keep(first.headers.get("x-flowplan-rows")), `/api/pages/${doc}`);
});

test("with an offline copy on the device a page comes whole: the copy is renewed with each visit", async () => {
  const kept = (await get(pageRequest(doc, null))).answer;
  setOfflineCopy(true);
  try {
    const url = pageRequest(doc, kept);
    const again = await get(url, visit);
    assert.equal(again.answer.html, kept.html);
    // Only a whole answer is kept for offline use (public/sw.js).
    assert.equal(appRowsKeys(url)!.keep(again.headers.get("x-flowplan-rows")), `/api/pages/${doc}`);
  } finally {
    setOfflineCopy(false);
  }
  assert.match(pageRequest(doc, kept), /textSince=/);
});

test("another text comes whole", async () => {
  const kept = (await get(pageRequest(doc, null))).answer;
  await write("<p>Rewritten</p>");
  const next = (await get(pageRequest(doc, kept))).answer;
  assert.match(next.html!, /Rewritten/);
  assert.notEqual(next.textTag, kept.textTag);
  assert.equal(withPageRows(next, kept).html, next.html);
});

test("the reload of an open page: 304 and the same object while nothing changed", async () => {
  const kept = (await get(pageRequest(doc, null))).answer;
  const url = pageRequest(doc, kept);
  const first = await get(url);
  const tag = first.headers.get("etag")!;
  assert.equal((await get(url, { "if-none-match": tag })).status, 304);
  const shown = withPageRows(first.answer, kept);
  // The app gives the answer it has again (apiIfChanged).
  assert.equal(withPageRows(first.answer, shown), shown, "nothing to draw again");
  // A 304 never stands for the other request.
  assert.equal((await get(pageRequest(doc, null), { "if-none-match": tag })).status, 200);
});

test("an answer about a text the tab no longer has changes nothing", async () => {
  const kept = (await get(pageRequest(doc, null))).answer;
  const late = (await get(pageRequest(doc, kept))).answer;
  const newer = { ...kept, html: "<p>newer</p>", state: "x", textTag: "another" };
  assert.equal(withPageRows(late, newer), newer);
  assert.equal(withPageRows(late, null), null, "never a document without its text");
});

test("the API's answer, and pages that are no documents, are as before", async () => {
  const plain = await get(`/api/pages/${doc}?textSince=abc`);
  assert.ok(plain.answer.html && !("textTag" in plain.answer));
  const board = await make({ title: "Board", kind: "whiteboard" });
  const answer = (await get(pageRequest(board, null))).answer;
  assert.ok(typeof answer.html === "string" && !("textTag" in answer));
});
