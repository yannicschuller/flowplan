// The navigation API (modules/api/navigation.ts): the sidebar's tree one
// level at a time, the way up from a page, recents and favourites, and the
// summary of link targets. The tree is the one the sidebar builds from the
// bootstrap – walked from the top of each space through every cursor, for
// an owner, a member, a guest and an API token – with the places the tree
// gives pages whose parent is gone, archived, a draft or unreadable; one
// 404 for every parent or page the person may not see; cursors that
// survive a trashed row; and no title of an unreadable page in any answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bootstrap, Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-navigation-"));
process.env.APP_URL = "https://flowplan.example.test";

const { all, id, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const { pageTreeIndex } = await import("../modules/shared/page-tree-index");
const { localeTag } = await import("../modules/i18n/i18n");
const { contentLocale } = await import("../modules/platform/content-locale");
const nav = await import("../modules/api/navigation");
const store = await import("../modules/calls/store");
const pageShare = await import("../modules/calls/page-share");
const { createSession, cookieName } = await import("../modules/auth/auth");
const { inRequestScope } = await import("./helpers/next-request");
const general = await import("../app/api/[...path]/handler");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const ada = await user("Ada"),
  ben = await user("Ben"),
  gus = await user("Gus");
const wid = await createWorkspace(ada.id, "Navigation");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await setWorkspaceModules(ada, { workspaceId: wid, turnOn: ["calls"] });
const token = (who: Identity): Identity => ({ ...who, apiScope: "read" });
const team = (await bootstrap(ada, wid)).spaces[0].id;
const secretSpace = createdResult(await command(ada, { action: "space.create", workspaceId: wid, name: "Leitung", private: true })).id;
async function page(title: string, more: { parentId?: string; parentRowId?: string; kind?: Page["kind"]; spaceId?: string } = {}) {
  return createdResult(await command(ada, { action: "page.create", workspaceId: wid, spaceId: more.spaceId || team, title, kind: more.kind || "document", ...more })).id;
}
async function database(title: string, spaceId = team) {
  const db = await page(title, { kind: "database", spaceId });
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: "title", name: "Name", type: "text" }]), db);
  return db;
}
async function record(db: string, title: string, access = "inherit") {
  const rid = id();
  await run("INSERT INTO rows(id,page_id,cells,created_by,access) VALUES(?,?,?,?,?)", rid, db, JSON.stringify({ title }), ada.id, access);
  return rid;
}
const grant = async (who: Identity, pageId: string) =>
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'',?,'page',?)", pageId, who.id, "viewer", wid);

// ---- The workspace ----
const handbook = await page("Handbook");
await page("Intro", { parentId: handbook });
const setup = await page("Setup", { parentId: handbook });
const deep = await page("Deep", { parentId: setup });
const tasks = await database("Tasks");
const beta = await record(tasks, "Beta"),
  alpha = await record(tasks, "Alpha"),
  hidden = await record(tasks, "Hidden", "private");
const betaNotes = await page("Beta notes", { parentId: tasks, parentRowId: beta });
await page("Alpha notes", { parentId: tasks, parentRowId: alpha });
const hiddenNotes = await page("Hidden notes", { parentId: tasks, parentRowId: hidden });
await grant(ben, hiddenNotes);
await page("Tasks doc", { parentId: tasks });
const trashedParent = await page("Trashed parent");
const orphanT = await page("Orphan T", { parentId: trashedParent });
const archivedParent = await page("Archived parent");
const orphanA = await page("Orphan A", { parentId: archivedParent });
const ownDraft = await page("Own draft");
const draftChild = await page("Draft child", { parentId: ownDraft });
const bensDraft = await page("Ben draft");
const bensDraftChild = await page("Ben draft child", { parentId: bensDraft });
await run("UPDATE pages SET deleted_at=? WHERE id=?", "2026-12-01 10:00:00", trashedParent);
await run("UPDATE pages SET archived_at=?, archived_by=? WHERE id=?", "2026-12-01 10:00:00", ada.id, archivedParent);
await run("UPDATE pages SET template_draft=? WHERE id=?", id(), ownDraft);
await run("UPDATE pages SET template_draft=?, created_by=? WHERE id=?", id(), ben.id, bensDraft);
const journal = await page("Log", { kind: "journal" });
const days: string[] = [];
for (const day of ["2026-01-01", "2026-06-01", "2026-12-01"]) {
  const d = await page(day, { parentId: journal });
  await run("UPDATE pages SET journal_date=? WHERE id=?", day, d);
  days.push(d);
}
const bulk = await page("Bulk");
const bulkKids: string[] = [];
for (let i = 0; i < 250; i++) bulkKids.push(await page(`Item ${String(i).padStart(3, "0")}`, { parentId: bulk }));
const MARKER = "SECRET-MARKER-7f3a";
const secret = await page(`${MARKER} plan`, { spaceId: secretSpace });
await page(`${MARKER} child`, { parentId: secret, spaceId: secretSpace });
const privateDb = await database(`${MARKER} DB`, secretSpace);
const sharedChild = await page("Shared child", { parentId: privateDb, spaceId: secretSpace });
await grant(ben, sharedChild);
const callPage = await page("Call page", { spaceId: secretSpace });
// Gus is a guest with the handbook.
await command(ada, { action: "page.share", workspaceId: wid, pageId: handbook, email: gus.email, role: "viewer" });
const otherWorkspace = await createWorkspace(ada.id, "Elsewhere");
const elsewhere = createdResult(await command(ada, { action: "page.create", workspaceId: otherWorkspace, spaceId: (await bootstrap(ada, otherWorkspace)).spaces[0].id, title: "Elsewhere", kind: "document" })).id;

// ---- What the sidebar shows, from the bootstrap (the client's rules) ----
type Level = { key: string; parentKey: string | null }[];
function sidebarTree(boot: Pick<Bootstrap, "pages" | "recordParents" | "spaces">) {
  const active = boot.pages.filter((p) => !p.deleted_at && !p.template_draft);
  const index = pageTreeIndex(active, boot.recordParents);
  const collator = new Intl.Collator(localeTag(contentLocale()));
  const level = (key: string, sid: string) => (index.get(key) || []).filter((p) => p.space_id === sid);
  const out = new Map<string, Level>();
  const visit = (key: string, sid: string, items: Level, below: Page[]) => {
    out.set(key, items);
    for (const p of below) {
      const records = p.kind === "database" ? (boot.recordParents || []).filter((r) => level(`row:${p.id}:${r.rowId}`, sid).length).sort((a, b) => collator.compare(a.title, b.title)) : [];
      for (const r of records) {
        const rowKey = `row:${p.id}:${r.rowId}`;
        visit(rowKey, sid, level(rowKey, sid).map((x) => ({ key: x.id, parentKey: rowKey })), level(rowKey, sid));
      }
      const kids = level(p.id, sid);
      visit(p.id, sid, [...records.map((r) => ({ key: `row:${p.id}:${r.rowId}`, parentKey: p.id })), ...kids.map((x) => ({ key: x.id, parentKey: p.id }))], kids);
    }
  };
  for (const s of boot.spaces.filter((sp) => !sp.deleted_at)) {
    const top = level(`space:${s.id}`, s.id);
    visit(`space:${s.id}`, s.id, top.map((p) => ({ key: p.id, parentKey: `space:${s.id}` })), top);
  }
  return out;
}
// What the API answers, walked from the spaces through every cursor.
async function walked(who: Identity, spaces: { id: string }[], limit = 7) {
  const out = new Map<string, Level>();
  const queue = spaces.map((s) => `space:${s.id}`);
  while (queue.length) {
    const key = queue.shift()!;
    const items: Level = [];
    let cursor: string | null = null;
    do {
      const answer: Awaited<ReturnType<typeof nav.navigationChildren>> = await nav.navigationChildren(who, wid, key, { limit, cursor });
      assert.ok(answer.items.length <= limit);
      for (const item of answer.items) {
        items.push({ key: item.key, parentKey: item.parentKey });
        queue.push(item.key);
      }
      cursor = answer.nextCursor;
    } while (cursor);
    out.set(key, items);
  }
  return out;
}
const keysOf = (tree: Map<string, Level>) => new Map([...tree].filter(([, items]) => items.length).map(([key, items]) => [key, items]));

for (const [name, who] of [["owner", ada], ["member", ben], ["guest", gus], ["API token", token(ada)]] as const)
  test(`parity with the sidebar's tree: ${name}`, async () => {
    const boot = await bootstrap(who, wid);
    assert.ok(boot.pages.length > 0);
    assert.deepEqual(keysOf(await walked(who, boot.spaces)), keysOf(sidebarTree(boot)));
  });

test("pages whose parent is gone, archived, a draft or unreadable sit at the top of their space", async () => {
  const placeOf = async (who: Identity, pageId: string) => (await nav.navigationAncestors(who, pageId)).page.parentKey;
  assert.equal(await placeOf(ada, orphanT), `space:${team}`);
  assert.equal(await placeOf(ada, orphanA), `space:${team}`);
  assert.equal(await placeOf(ada, draftChild), `space:${team}`);
  // Below someone else's draft: not readable at all.
  await assert.rejects(nav.navigationAncestors(ada, bensDraftChild), { status: 404 });
  // Below a readable record: the record; below a hidden one: the database.
  assert.equal(await placeOf(ada, betaNotes), `row:${tasks}:${beta}`);
  assert.equal(await placeOf(ben, hiddenNotes), tasks);
  assert.equal(await placeOf(ada, hiddenNotes), `row:${tasks}:${hidden}`);
  // Below a database Ben may not read: the top of its space.
  assert.equal(await placeOf(ben, sharedChild), `space:${secretSpace}`);
  // The way up, records included.
  assert.deepEqual((await nav.navigationAncestors(ada, deep)).ancestors.map((a) => a.key), [handbook, setup]);
  assert.deepEqual((await nav.navigationAncestors(ada, betaNotes)).ancestors.map((a) => a.key), [tasks, `row:${tasks}:${beta}`]);
});

test("a database lists its records with pages first, by title, and counts them", async () => {
  const answer = await nav.navigationChildren(ada, wid, tasks);
  assert.deepEqual(answer.items.map((i) => i.title), ["Alpha", "Beta", "Hidden", "Tasks doc"]);
  const top = await nav.navigationChildren(ada, wid, `space:${team}`, { limit: 100 });
  assert.equal(top.items.find((i) => i.key === tasks)?.childCount, 4);
  // Ben does not see the private record: its page shows below the database.
  assert.deepEqual((await nav.navigationChildren(ben, wid, tasks)).items.map((i) => i.title), ["Alpha", "Beta", "Hidden notes", "Tasks doc"]);
});

test("empty levels answer 200, every level one may not see the same 404", async () => {
  assert.deepEqual((await nav.navigationChildren(ada, wid, deep)).items, []);
  const missing = [id(), secret, elsewhere, trashedParent, archivedParent, bensDraft, "garbage", `row:${tasks}:${id()}`, `row:${tasks}:${hidden}`, `space:${id()}`];
  for (const parent of missing) await assert.rejects(nav.navigationChildren(ben, wid, parent), { status: 404, message: "Nicht gefunden." }, parent);
  // A space with nothing the guest reads.
  await assert.rejects(nav.navigationChildren(gus, wid, `space:${secretSpace}`), { status: 404, message: "Nicht gefunden." });
  // Ada's own draft is out of the tree too.
  await assert.rejects(nav.navigationChildren(ada, wid, ownDraft), { status: 404, message: "Nicht gefunden." });
  for (const pageId of [id(), secret, elsewhere, trashedParent, archivedParent, "garbage"])
    await assert.rejects(nav.navigationAncestors(ben, pageId), { status: 404, message: "Nicht gefunden." }, pageId);
});

// Every entry of a level, from the first page through every cursor.
async function wholeLevel(who: Identity, parent: string, options: { sort?: "tree" | "title" | "updated"; limit?: number } = {}) {
  const keys: string[] = [];
  let cursor: string | null = null;
  do {
    const answer: Awaited<ReturnType<typeof nav.navigationChildren>> = await nav.navigationChildren(who, wid, parent, { ...options, cursor });
    keys.push(...answer.items.map((i) => i.key));
    cursor = answer.nextCursor;
  } while (cursor);
  return keys;
}
const stale = { status: 409, extra: { code: "stale_cursor" } };

test("a cursor goes on while the entries shown stay as they were, else it is stale (409); another parent's cursor is refused", async () => {
  const first = await nav.navigationChildren(ada, wid, bulk, { limit: 50 });
  assert.equal(first.total, 250);
  assert.deepEqual(first.items.map((i) => i.key), bulkKids.slice(0, 50));
  // A change below the entries shown: the next page goes on right after them.
  await run("UPDATE pages SET deleted_at=? WHERE id=?", "2026-12-02 10:00:00", bulkKids[120]);
  const second = await nav.navigationChildren(ada, wid, bulk, { limit: 50, cursor: first.nextCursor });
  assert.deepEqual(second.items.map((i) => i.key), bulkKids.slice(50, 100));
  // A sibling further down moves before the cursor: stale, not skipped.
  const moved = bulkKids[200];
  await run("UPDATE pages SET position=? WHERE id=?", -1, moved);
  await assert.rejects(nav.navigationChildren(ada, wid, bulk, { limit: 50, cursor: second.nextCursor }), stale);
  // An entry shown goes to the trash: stale.
  const again = await nav.navigationChildren(ada, wid, bulk, { limit: 50 });
  await run("UPDATE pages SET deleted_at=? WHERE id=?", "2026-12-02 10:00:00", bulkKids[10]);
  await assert.rejects(nav.navigationChildren(ada, wid, bulk, { limit: 50, cursor: again.nextCursor }), stale);
  // From the first page again: every entry once.
  const keys = await wholeLevel(ada, bulk, { limit: 50 });
  assert.equal(new Set(keys).size, keys.length, "nothing twice");
  assert.deepEqual(new Set(keys), new Set(bulkKids.filter((k) => k !== bulkKids[120] && k !== bulkKids[10])));
  assert.equal(keys[0], moved);
  await assert.rejects(nav.navigationChildren(ada, wid, handbook, { cursor: first.nextCursor }), { status: 400 });
  await assert.rejects(nav.navigationChildren(ada, wid, bulk, { cursor: first.nextCursor, sort: "title" }), { status: 400 });
  await assert.rejects(nav.navigationChildren(ada, wid, bulk, { cursor: "not a cursor" }), { status: 400 });
});

test("by title: a later sibling renamed to sort before the last one shown makes the cursor stale, not a page skipped", async () => {
  const shelf = await page("Shelf");
  const kids: string[] = [];
  for (let i = 1; i <= 51; i++) kids.push(await page(`T ${String(i).padStart(3, "0")}`, { parentId: shelf }));
  const first = await nav.navigationChildren(ada, wid, shelf, { sort: "title", limit: 50 });
  assert.deepEqual(first.items.map((i) => i.key), kids.slice(0, 50));
  assert.ok(first.nextCursor);
  await run("UPDATE pages SET title=? WHERE id=?", "T 049a", kids[50]);
  await assert.rejects(nav.navigationChildren(ada, wid, shelf, { sort: "title", limit: 50, cursor: first.nextCursor }), stale);
  const keys = await wholeLevel(ada, shelf, { sort: "title", limit: 50 });
  assert.deepEqual(keys, [...kids.slice(0, 49), kids[50], kids[49]]);
});

test("sorting by title and by last change", async () => {
  const byTitle = await nav.navigationChildren(ada, wid, handbook, { sort: "title" });
  assert.deepEqual(byTitle.items.map((i) => i.title), ["Intro", "Setup"]);
  await run("UPDATE pages SET updated_at=? WHERE id=?", "2030-01-01 00:00:00", setup);
  const byChange = await nav.navigationChildren(ada, wid, handbook, { sort: "updated" });
  assert.deepEqual(byChange.items.map((i) => i.title), ["Setup", "Intro"]);
});

test("journal days are listed as stored children of their journal", async () => {
  const answer = await nav.navigationChildren(ada, wid, journal, { limit: 100 });
  const older = answer.items.find((i) => i.key === days[0]);
  assert.ok(older && older.kind !== "record");
  assert.equal(older.parentKey, journal);
  assert.equal(older.journalDate, "2026-01-01");
});

test("recents: a readable visit behind more than 200 unreadable ones is still found", async () => {
  const eve = await user("Eve");
  await run("INSERT INTO members VALUES(?,?,?)", wid, eve.id, "editor");
  const old = await page("Older visit");
  const hidden: string[] = [];
  for (let n = 0; n < 205; n++) hidden.push(await page(`Hidden ${n}`, { spaceId: secretSpace }));
  const now = Date.now();
  await run("INSERT INTO page_visits(user_id,page_id,seen_at) VALUES(?,?,?)", eve.id, old, now - 10_000);
  for (const [n, h] of hidden.entries()) await run("INSERT INTO page_visits(user_id,page_id,seen_at) VALUES(?,?,?)", eve.id, h, now - n);
  const items = (await nav.navigationSection(eve, wid, "recents", { limit: 1 })).items;
  assert.deepEqual(items.map((i) => i.id), [old]);
});

test("recents leave out a page no longer readable; favourites include an archived one", async () => {
  const revoked = await page("Soon private");
  await run("INSERT INTO page_visits(user_id,page_id,seen_at) VALUES(?,?,?)", ben.id, handbook, Date.now() - 1000);
  await run("INSERT INTO page_visits(user_id,page_id,seen_at) VALUES(?,?,?)", ben.id, revoked, Date.now());
  assert.deepEqual((await nav.navigationSection(ben, wid, "recents")).items.map((i) => i.id), [revoked, handbook]);
  await run("UPDATE pages SET space_id=? WHERE id=?", secretSpace, revoked);
  assert.deepEqual((await nav.navigationSection(ben, wid, "recents")).items.map((i) => i.id), [handbook]);
  await command(ada, { action: "favorite", workspaceId: wid, pageId: archivedParent, value: true });
  await command(ada, { action: "favorite", workspaceId: wid, pageId: handbook, value: true });
  const favorites = (await nav.navigationSection(ada, wid, "favorites")).items;
  assert.deepEqual(favorites.map((f) => f.id), [handbook, archivedParent]);
  assert.equal(favorites[1].parentKey, null);
});

test("favourites and recent pages a page at a time", async () => {
  const fay = await user("Fay");
  await run("INSERT INTO members VALUES(?,?,?)", wid, fay.id, "editor");
  const mine: string[] = [];
  for (let n = 0; n < 5; n++) mine.push(await page(`Fay ${n}`));
  for (const p of mine) await command(fay, { action: "favorite", workspaceId: wid, pageId: p, value: true });
  const favorites = async (cursor?: string | null) => await nav.navigationSection(fay, wid, "favorites", { limit: 2, cursor });
  const f1 = await favorites();
  const f2 = await favorites(f1.nextCursor);
  const f3 = await favorites(f2.nextCursor);
  assert.deepEqual([...f1.items, ...f2.items, ...f3.items].map((i) => i.id), mine);
  assert.equal(f3.nextCursor, null);
  // A favourite shown is taken out: the cursor is stale.
  await command(fay, { action: "favorite", workspaceId: wid, pageId: mine[0], value: false });
  await assert.rejects(favorites(f1.nextCursor), stale);
  // Recent pages: newest first, a page at a time.
  const now = Date.now();
  for (const [n, p] of mine.entries()) await run("INSERT INTO page_visits(user_id,page_id,seen_at) VALUES(?,?,?)", fay.id, p, now - n * 1000);
  const recents = async (cursor?: string | null) => await nav.navigationSection(fay, wid, "recents", { limit: 2, cursor });
  const r1 = await recents();
  const r2 = await recents(r1.nextCursor);
  const r3 = await recents(r2.nextCursor);
  assert.deepEqual([...r1.items, ...r2.items, ...r3.items].map((i) => i.id), mine);
  assert.equal(r3.nextCursor, null);
  // A page not shown yet is visited meanwhile: it moved ahead of the cursor,
  // which is stale (continuing would skip it).
  await run("UPDATE page_visits SET seen_at=? WHERE user_id=? AND page_id=?", now + 5000, fay.id, mine[4]);
  await assert.rejects(recents(r1.nextCursor), stale);
  const again = await recents();
  assert.equal(again.items[0].id, mine[4]);
  // Exactly `limit` left: no cursor to an empty page.
  assert.equal((await nav.navigationSection(fay, wid, "recents", { limit: 5 })).nextCursor, null);
  await assert.rejects(nav.navigationSection(fay, wid, "recents", { cursor: f1.nextCursor }), { status: 400 });
  // The newest visit is of a page put in the trash afterwards: Load more goes on.
  const gone = await page("Fay gone");
  await run("INSERT INTO page_visits(user_id,page_id,seen_at) VALUES(?,?,?)", fay.id, gone, now + 9000);
  await run("UPDATE pages SET deleted_at=? WHERE id=?", "2026-12-01 10:00:00", gone);
  const t1 = await recents();
  assert.ok((await recents(t1.nextCursor)).items.length > 0);
  // Another visit at the very time of the newest one, sorting before the cursor: stale.
  const tie = await page("Fay tie");
  const t2 = await recents();
  const [newest] = await all<{ seen_at: number }>("SELECT max(v.seen_at) seen_at FROM page_visits v JOIN pages p ON p.id=v.page_id WHERE v.user_id=? AND p.deleted_at IS NULL", fay.id);
  await run("INSERT INTO page_visits(user_id,page_id,seen_at) VALUES(?,?,?)", fay.id, tie, Number(newest.seen_at));
  await assert.rejects(recents(t2.nextCursor), stale);
});

test("a page shared in a call: in the tree while in the call, never for a token, gone when the presence goes stale", async (t) => {
  const room = await page("Room");
  const mc = id();
  const { call } = await store.joinCall(ada, { kind: "page", id: room }, mc);
  await pageShare.startPageShare(ada, call.id, mc, { page: callPage, role: "viewer" });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await store.joinCall(ben, { kind: "page", id: room }, id());
  const top = async (who: Identity) => (await nav.navigationChildren(who, wid, `space:${secretSpace}`)).items.map((i) => i.key);
  assert.ok((await top(ben)).includes(callPage));
  assert.ok(!(await top(token(ben))).includes(callPage));
  assert.ok((await top(ben)).includes(callPage));
  t.mock.timers.tick(store.STALE_MS + 1000);
  assert.ok(!(await top(ben)).includes(callPage));
});

// ---- Over HTTP ----
const benSession = (await createSession(ben.id, [], undefined, {}, new Headers())).token;
async function get(path: string[], query: string) {
  const req = new Request(`https://flowplan.example.test/api/${path.join("/")}?${query}`, { headers: { cookie: `${cookieName}=${benSession}` } });
  const { value } = await inRequestScope(req, () => general.GET(req, { params: Promise.resolve({ path }) }));
  return { status: value.status, text: await value.text() };
}

const summaryAnswer = z.object({ targets: z.record(z.string(), z.looseObject({ title: z.string().optional(), spaceId: z.string().optional(), parentKey: z.string().nullable().optional() })) });

test("over HTTP: the routes, one 404 body, link-target summaries, no unreadable title anywhere", async () => {
  const answers: string[] = [];
  const absent = await get(["navigation"], `workspace=${wid}&parent=${id()}`);
  const unreadable = await get(["navigation"], `workspace=${wid}&parent=${secret}`);
  assert.equal(absent.status, 404);
  assert.deepEqual(unreadable, absent);
  assert.deepEqual(await get(["navigation", "ancestors"], `page=${secret}`), await get(["navigation", "ancestors"], `page=${id()}`));
  assert.equal((await get(["navigation"], `workspace=${wid}&parent=${handbook}&limit=0`)).status, 400);
  for (const s of (await bootstrap(ben, wid)).spaces) {
    const level = await get(["navigation"], `workspace=${wid}&parent=space:${s.id}&limit=100`);
    assert.equal(level.status, 200);
    answers.push(level.text);
  }
  answers.push((await get(["navigation", "ancestors"], `page=${sharedChild}`)).text);
  // A stale cursor: 409 with its code.
  const byTitle = await nav.navigationChildren(ben, wid, bulk, { limit: 5, sort: "title" });
  await run("UPDATE pages SET title=? WHERE id=?", "Item 999", byTitle.items[0].key);
  const staleAnswer = await get(["navigation"], `workspace=${wid}&parent=${bulk}&sort=title&limit=5&cursor=${byTitle.nextCursor}`);
  assert.equal(staleAnswer.status, 409);
  assert.equal(JSON.parse(staleAnswer.text).code, "stale_cursor");
  const sectionPage = JSON.parse((await get(["navigation", "section"], `workspace=${wid}&name=recents&limit=1`)).text);
  assert.ok("nextCursor" in sectionPage);
  answers.push((await get(["navigation", "section"], `workspace=${wid}&name=recents`)).text);
  answers.push((await get(["navigation", "section"], `workspace=${wid}&name=favorites`)).text);
  const targets = await get(["link-targets"], `ids=${[handbook, secret, privateDb, `${tasks}:${beta}`].join(",")}&include=summary`);
  answers.push(targets.text);
  const parsed = summaryAnswer.parse(JSON.parse(targets.text));
  assert.deepEqual(Object.keys(parsed.targets).sort(), [handbook, `${tasks}:${beta}`].sort());
  assert.equal(parsed.targets[handbook].title, "Handbook");
  assert.equal(parsed.targets[handbook].spaceId, team);
  assert.equal(parsed.targets[handbook].parentKey, `space:${team}`);
  assert.equal(parsed.targets[`${tasks}:${beta}`].title, undefined);
  // Without include: as before.
  const plain = summaryAnswer.parse(JSON.parse((await get(["link-targets"], `ids=${handbook}`)).text));
  assert.deepEqual(Object.keys(plain.targets[handbook]).sort(), ["icon", "kind"]);
  for (const answer of answers) assert.ok(!answer.includes(MARKER), answer);
});

test("the kept tree holds a few bytes per page", async () => {
  const tree = await nav.navigationTreeOf(ada, wid);
  assert.ok(nav.navigationTreeBytes(tree) <= tree.stored.length * 12 + 4096, String(nav.navigationTreeBytes(tree)));
});
