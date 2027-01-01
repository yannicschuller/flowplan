// The page list on its way to the app (lib/page-list.ts): slim and as what
// changed, put back together it is the list – after every kind of change,
// for a member who sees only a part of it, and never with a page, or the id
// of one, that this person may not see. Asked without `pages=slim` the
// bootstrap is what it was.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-list-"));
const { id, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { withReadMemo } = await import("../lib/read-memo");
const { bootstrapResponse, slimBootstrap, withKeptParts } = await import("../lib/bootstrap-pages");
const { mergePages, pagesDelta, slimPages, wholePages } = await import("../lib/page-list");
const { SentPageLists } = await import("../lib/sent-page-lists");
const { bootstrapRequests, wholeBootstrap, PAGES_SINCE_HEADER } = await import("../components/bootstrap-request");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
}
const owner = await person("owner"),
  mia = await person("mia");
const wid = await createWorkspace(owner.id, "List");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, mia.id, "editor");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const secret = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Private", private: true })) as { id: string }).id;
const page = async (title: string, extra: Record<string, unknown> = {}) =>
  ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, kind: "document", title, ...extra })) as { id: string }).id;
const plain = <T,>(value: T) => JSON.parse(JSON.stringify(value)) as T;

// The server as the route answers it, and a tab that asks it.
type Asked = { url: string; since: string | null; body: Record<string, unknown> | null; bytes: number };
function tab(who: Identity) {
  const asked: Asked[] = [];
  const tags = new Map<string, { tag: string; data: unknown }>();
  const get = async (url: string, headers: Record<string, string> = {}) =>
    await withReadMemo(async () => {
      const known = tags.get(url);
      const req = new Request(`http://localhost${url}`, { headers: { ...headers, ...(known ? { "If-None-Match": known.tag } : {}) } });
      const params = new URL(req.url).searchParams;
      const since = req.headers.get(PAGES_SINCE_HEADER);
      const response = bootstrapResponse(req, await bootstrap(who, params.get("workspace")!), params.get("pages") === "slim" ? { since } : null);
      if (response.status === 304) {
        asked.push({ url, since, body: null, bytes: 0 });
        return known!.data;
      }
      const text = await response.text();
      const data = JSON.parse(text) as Record<string, unknown>;
      asked.push({ url, since, body: data, bytes: text.length });
      tags.set(url, { tag: response.headers.get("etag")!, data });
      return data;
    });
  return { asked, get };
}
const listOf = async (who: Identity) => plain(await withReadMemo(async () => (await bootstrap(who, wid)).pages)) as Page[];

test("slim pages put back together are the pages, and much smaller", async () => {
  for (let i = 0; i < 40; i++) await page(`Page ${i}`);
  const pages = await listOf(owner);
  const slim = slimPages(pages);
  assert.deepEqual(wholePages(plain(slim)), pages);
  assert.ok(JSON.stringify(slim).length < JSON.stringify(pages).length * 0.5);
  assert.deepEqual(wholePages(slimPages([])), []);
  // A column one page lacks is not given to it.
  const odd = [{ id: "a", x: 1 }, { id: "b" }, { id: "c", x: 1 }];
  assert.deepEqual(wholePages(plain(slimPages(odd))), odd);
});

test("changes merged into the list a tab has are the new list, for everyone", async () => {
  const ids = (await listOf(owner)).map((p) => p.id);
  const owners = tab(owner),
    mias = tab(mia);
  const app = { owner: bootstrapRequests(owners.get, async () => null), mia: bootstrapRequests(mias.get, async () => null) };
  const same = async (what: string, deltas = true) => {
    for (const [who, requests, { asked }] of [[owner, app.owner, owners], [mia, app.mia, mias]] as const) {
      const boot = await requests.load(wid);
      const full = await listOf(who);
      assert.deepEqual(boot.pages, full, `${what}: ${who.name}`);
      const last = asked.at(-1)!;
      if (deltas && last.body) assert.ok(last.body.pagesDelta, `${what}: ${who.name} got only the changes`);
      assert.ok(!last.body?.pages);
    }
  };
  await same("first", false);
  assert.ok(owners.asked[0].body!.pagesSlim);
  await command(owner, { action: "page.update", pageId: ids[3], patch: { title: "Renamed" } });
  await same("renamed");
  const delta = owners.asked.at(-1)!.body!.pagesDelta as { changed: unknown[]; removed: string[] };
  assert.equal(delta.changed.length, 1);
  assert.ok(owners.asked.at(-1)!.bytes < owners.asked[0].bytes);
  const added = await page("New");
  await same("created");
  const child = await page("Child", { parentId: ids[5] });
  await same("created below another");
  await command(owner, { action: "page.move", pageId: ids[7], targetId: ids[1], placement: "before" });
  // Its new neighbours get new positions: here nearly the whole list.
  await same("moved", false);
  await command(owner, { action: "page.delete", pageId: ids[9] });
  await same("trashed");
  await command(owner, { action: "page.move", pageId: added, targetId: ids[2], placement: "inside" });
  await command(owner, { action: "page.update", pageId: child, patch: { title: "Child again" } });
  await same("two changes at once");
  // Moved where one of them cannot look: gone there, without a trace.
  await run("UPDATE pages SET space_id=? WHERE id=?", secret, ids[11]);
  await run("UPDATE pages SET title='Hidden title' WHERE id=?", ids[11]);
  await same("moved into a private space");
  const hers = mias.asked.at(-1)!.body!;
  assert.deepEqual((hers.pagesDelta as { removed: string[] }).removed, [ids[11]]);
  assert.ok(!JSON.stringify(hers).includes("Hidden title"));
  const hidden = await page("Never seen", { spaceId: secret });
  await same("created in the private space");
  assert.ok(!JSON.stringify(mias.asked.at(-1)!.body ?? {}).includes(hidden));
  await run("DELETE FROM pages WHERE id=?", ids[13]);
  await same("deleted for good");
  // Nothing changed: no answer at all, and the same object.
  const boot = await app.owner.load(wid);
  const count = owners.asked.length;
  assert.equal(await app.owner.load(wid), boot);
  assert.equal(owners.asked[count].body, null);
});

test("many changes, in any order", async () => {
  // Without the database: lists that share what did not change.
  let seed = 11;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  type P = { id: string; n: number };
  let list: P[] = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, n: 0 })),
    next = 30,
    whole = 0,
    moved = 0;
  for (let round = 0; round < 400; round++) {
    const before = list;
    list = [...list];
    for (let i = random(4); i >= 0; i--) {
      const at = random(list.length);
      const what = random(5);
      if (what === 0) list.splice(at, 0, { id: `p${next++}`, n: 0 });
      else if (what === 1 && list.length > 5) list.splice(at, 1);
      else if (what === 2) list[at] = { ...list[at], n: list[at].n + 1 };
      else if (what === 3) list.splice(random(list.length), 0, { ...list.splice(at, 1)[0], n: 9 });
      // An unchanged page elsewhere: only its place is said.
      else list.splice(random(list.length), 0, list.splice(at, 1)[0]);
    }
    const delta = pagesDelta("x", before, list);
    if (!delta) whole++;
    else {
      moved += delta.changed.filter((p) => typeof p === "string").length;
      assert.deepEqual(mergePages(before, plain(delta)), list, `round ${round}`);
    }
  }
  assert.ok(whole < 100 && moved > 50, `${whole} of 400 whole, ${moved} moved`);
  // One page to the other end: one page moved, not all the others.
  const a = Array.from({ length: 50 }, (_, i) => ({ id: `p${i}` }));
  assert.deepEqual(pagesDelta("x", a, [...a.slice(1), a[0]]), { since: "x", changed: ["p0"], at: [49], removed: [] });
  // Nearly everything is new: the list itself.
  assert.equal(pagesDelta("x", a, a.map((p, i) => (i < 30 ? { ...p } : p))), null);
});

test("a list the server no longer has, or gave another person, is sent whole", async () => {
  const mine = tab(owner);
  const first = (await mine.get(`/api/bootstrap?workspace=${wid}&pages=slim`)) as { pagesCursor: string };
  const ask = async (who: Identity, since: string) => {
    const req = new Request("http://localhost/x");
    return JSON.parse(await bootstrapResponse(req, await withReadMemo(async () => await bootstrap(who, wid)), { since }).text()) as Record<string, unknown>;
  };
  assert.ok((await ask(owner, first.pagesCursor)).pagesDelta);
  assert.ok((await ask(owner, "unknown")).pagesSlim);
  assert.ok((await ask(mia, first.pagesCursor)).pagesSlim);
  // The browser does not build on another list than the changes belong to.
  const delta = await ask(owner, first.pagesCursor);
  assert.equal(wholeBootstrap(delta as never, { workspaceId: wid, cursor: "other", pages: [] }), null);
  const answers = [delta, { workspace: { id: wid }, pages: [] }];
  const urls: string[] = [];
  const requests = bootstrapRequests(async (url) => (urls.push(url), answers.shift()), async () => null);
  assert.deepEqual((await requests.load(wid)).pages, []);
  assert.deepEqual(urls, [`/api/bootstrap?workspace=${wid}&pages=slim`, `/api/bootstrap?workspace=${wid}`]);
});

test("two lists read under one version: the changes belong to the one the tab has", async () => {
  // The version is read before the pages: with a write in between, a second
  // request answers with other pages under the same version.
  const row = (name: string) => ({ id: name, title: name }) as unknown as Page;
  const [a, b, brief] = ["a", "b", "brief"].map(row);
  const ask = async (version: string, pages: Page[], since: string | null) => {
    const answer = withKeptParts({ pages, members: [], workspace: { id: "w" } }, { pages: { key: "w:race:0", version } });
    return JSON.parse(await bootstrapResponse(new Request("http://localhost/x"), answer, { since }).text()) as never;
  };
  const first = [a, b];
  const one = wholeBootstrap(await ask("1", first, null))!;
  const two = wholeBootstrap(await ask("1", [a, brief, b], null))!;
  assert.deepEqual(two.boot.pages.map((p) => p.id), ["a", "brief", "b"]);
  assert.equal(wholeBootstrap(await ask("1", first, null))!.base!.cursor, one.base!.cursor, "the same list, the same cursor");
  // The page of the moment between them is gone again.
  for (const { base } of [one, two]) {
    const next = wholeBootstrap(await ask("2", [a, { ...b, title: "B" }], base!.cursor), base)!;
    assert.deepEqual(next.boot.pages.map((p) => p.title), ["a", "B"]);
  }
});

test("with an offline copy on the device, and for other clients, the whole answer", async () => {
  const mine = tab(owner);
  const boot = await bootstrapRequests(mine.get, async () => ({ user: owner.id })).load(wid);
  assert.equal(mine.asked[0].url, `/api/bootstrap?workspace=${wid}`);
  assert.deepEqual(boot.pages, await listOf(owner));
  for (const key of ["pagesSlim", "pagesDelta", "pagesCursor"]) assert.ok(!(key in boot), key);
});

test("the list in the page's HTML: the first reload builds on it", async () => {
  const initial = plain(await withReadMemo(async () => slimBootstrap((await bootstrap(owner, wid)) as never))) as never;
  const { boot, base } = wholeBootstrap(initial)!;
  assert.deepEqual(boot.pages, await listOf(owner));
  const mine = tab(owner);
  const requests = bootstrapRequests(mine.get, async () => null);
  requests.begin(base);
  await command(owner, { action: "page.update", pageId: boot.pages[0].id, patch: { title: "After the start" } });
  const next = await requests.load(wid);
  assert.ok(mine.asked[0].body!.pagesDelta);
  assert.equal(next.pages.find((p) => p.id === boot.pages[0].id)?.title, "After the start");
  assert.equal(next.pages.find((p) => p.id === boot.pages[1].id), boot.pages[1], "the others stay the same objects");
});

test("only so many lists are kept, the last ones of each person", () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i) })) as unknown as Page[];
  const sent = new SentPageLists(100);
  const lists = Array.from({ length: 6 }, () => list(10));
  const cursors = lists.map((l) => sent.note("a", l));
  assert.equal(new Set(cursors).size, 6, "every list has its own");
  assert.equal(sent.size, 40);
  assert.equal(sent.find("a", cursors[1]), undefined);
  assert.equal(sent.find("a", cursors[2]), lists[2]);
  assert.equal(sent.find("b", cursors[2]), undefined, "never for another person");
  assert.equal(sent.note("a", lists[5]), cursors[5]);
  assert.equal(sent.size, 40, "the same one again");
  const b = sent.note("b", list(50));
  const a = sent.note("a", list(10));
  const c = sent.note("c", list(30));
  assert.equal(sent.find("b", b), undefined, "who asked longest ago goes first");
  assert.ok(sent.find("a", a) && sent.find("c", c));
  const d = sent.note("d", list(500));
  assert.ok(sent.find("d", d), "one large list is kept all the same");
  assert.equal(sent.size, 500);
});
