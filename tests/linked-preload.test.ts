// Databases linked into a document start loading with the document's data
// (modules/databases/ui/linked-preload.ts): their view's code and their first answer,
// which the block takes once while it is fresh.
import { mock, test } from "node:test";
import assert from "node:assert/strict";

const asked: string[] = [];
mock.method(globalThis, "fetch", async (url: string) => {
  asked.push(String(url));
  return new Response(JSON.stringify({ ok: String(url) }), { status: 200, headers: { "Content-Type": "application/json" } });
});
const { linkedBlocks, linkedUrl, preloadLinked, takeLinked } = await import("../modules/databases/ui/linked-preload");

const a = "11111111-1111-4111-8111-111111111111",
  b = "22222222-2222-4222-8222-222222222222",
  host = "33333333-3333-4333-8333-333333333333";
const html = `<p>x</p><div data-linked-database="${a}" data-linked-source="s"></div><div data-linked-database="${b}"></div><div data-linked-database="${a}"></div>`;

test("the linked blocks of a document, each once", () => {
  assert.deepEqual(linkedBlocks(html), [a, b]);
  assert.deepEqual(linkedBlocks("<p>none</p>"), []);
});

test("loading ahead: the view's code and one answer per block, taken once while fresh", async () => {
  let views = 0;
  assert.equal(preloadLinked(host, "<p>plain</p>", async () => views++), false);
  assert.equal(views, 0);
  assert.equal(preloadLinked(host, html, async () => views++, 1000), true);
  assert.equal(views, 1);
  assert.deepEqual(asked, [linkedUrl(host, a), linkedUrl(host, b)]);
  // Again right away: nothing asked twice.
  preloadLinked(host, html, async () => views++, 2000);
  assert.equal(asked.length, 2);
  const answer = takeLinked<{ ok: string }>(linkedUrl(host, a), 3000);
  assert.ok(answer);
  assert.equal((await answer).ok, linkedUrl(host, a));
  assert.equal(takeLinked(linkedUrl(host, a), 3000), null, "taken once");
  assert.equal(takeLinked(linkedUrl(host, b), 20_000), null, "too old");
  assert.equal(linkedUrl(host, a, b), `/api/pages/${host}/rows/${b}/linked/${a}`);
});
