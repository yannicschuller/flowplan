// The side bar of publications and publishing a whole space
// (modules/publishing/public-site.ts, modules/publishing/space-publication.ts, modules/publishing/publication.ts
// spaceTree): the tree and the search hold only what the publication
// serves – never a page outside the space, of an encrypted space, in the
// trash or one the publisher could not publish – behind its password.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { tokenResult } from "./helpers/token-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-publication-site-"));
process.env.APP_URL = "https://flowplan.example.test";
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { publicPage, publicTree, publishPage } = await import("../modules/publishing/publication");
const site = await import("../modules/publishing/public-site");
const access = await import("../modules/publishing/share-access");
const { customHostRoute } = await import("../modules/publishing/custom-domain-routing");
const searchRoute = await import("../app/api/share/[token]/search/handler");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.com`);
  return { id: uid, name, email: `${name}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  colleague = await user("colleague"),
  reader = await user("reader"),
  wid = await createWorkspace(owner.id, "Websites"),
  boot = await bootstrap(owner, wid),
  firstSpace = boot.spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, colleague.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const newSpace = async (name: string) => createdResult(await command(owner, { action: "space.create", workspaceId: wid, name })).id;
const create = async (who: Identity, space: string, title: string, parentId?: string | null, extra: { kind?: string } = {}) =>
  createdResult(await command(who, { action: "page.create", workspaceId: wid, spaceId: space, title, parentId, ...extra })).id;
const write = async (pageId: string, text: string) => await run("INSERT INTO documents(page_id,html) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET html=excluded.html", pageId, `<p>${text}</p>`);
const tokenOf = async (pageId: string) => (await one<{ public_token: string | null }>("SELECT public_token FROM pages WHERE id=?", pageId))?.public_token ?? null;
const ids = async (token: string) => new Set((await publicTree(token)).pages.map((p) => p.id));
const status = (code: number) => (e: { status?: number }) => e.status === code;
const search = async (token: string, q: string) => (await site.publicationSearch(token, q)).results.map((r) => r.id);
const spaceState = z.object({
  published: z.boolean(),
  token: z.string().nullable(),
  startPageId: z.string().nullable(),
  settings: z.object({ sidebar: z.boolean(), count: z.number() }).nullable(),
});
const publishSpace = async (who: Identity, spaceId: string, extra: { startPageId?: string; sidebar?: boolean } = {}) =>
  spaceState.parse(await command(who, { action: "space.publish", spaceId, enabled: true, ...extra }));

test("the tree's nodes, the open path and the search are pure and plain", () => {
  const pages = [
    { id: "r", title: "Root", parent_id: "outside" },
    { id: "a", title: "A", parent_id: "r" },
    { id: "b", title: "B", parent_id: "a" },
    { id: "c", title: "C", parent_id: null },
  ];
  const nodes = site.siteNodes(pages, "r");
  assert.deepEqual(nodes.map((n) => [n.id, n.parentId]), [["r", null], ["a", "r"], ["b", "a"], ["c", null]]);
  assert.deepEqual(site.siteAncestors(nodes, "b"), ["a", "r"]);
  assert.equal(site.showsSidebar({ sidebar: true }, 1), false);
  assert.equal(site.showsSidebar({ sidebar: false }, 3), false);
  assert.equal(site.showsSidebar({ sidebar: true }, 2), true);
  assert.equal(site.documentText("<h1>Über&nbsp;uns</h1><p>Tom &amp; Jerry<br>neu</p>"), "Über uns Tom & Jerry neu");
  const hits = site.searchPages(
    [
      { id: "1", title: "Anleitung", text: "Hier steht etwas über die Kaffeemaschine und mehr." },
      { id: "2", title: "Kaffee kochen", text: "Wasser" },
      { id: "3", title: "Nichts", text: "Gar nichts" },
    ],
    "kaffee",
  );
  assert.deepEqual(hits.map((h) => h.id), ["2", "1"], "titles first");
  assert.deepEqual(hits[1].snippet && [hits[1].snippet.match], ["Kaffee"]);
  assert.deepEqual(site.searchPages([{ id: "1", title: "Café", text: "" }], "cafe").map((h) => h.id), ["1"], "accents folded");
  assert.deepEqual(site.searchPages([{ id: "1", title: "x", text: "y" }], "x"), [], "one letter searches nothing");
});

test("a page publication: side bar on by default, off by the publisher's choice", async () => {
  const root = await create(owner, firstSpace, "Handbuch"),
    child = await create(owner, firstSpace, "Kapitel", root);
  await command(owner, { action: "page.publish", pageId: root, enabled: true, includeChildren: true });
  const token = (await tokenOf(root))!;
  assert.deepEqual((await publicTree(token)).site, { space: null, sidebar: true });
  assert.ok((await ids(token)).has(child));
  await command(owner, { action: "page.publish", pageId: root, enabled: true, includeChildren: true, sidebar: false });
  assert.equal((await publicTree(token)).site?.sidebar, false);
  // Changing something else keeps the choice.
  await command(owner, { action: "page.publish", pageId: root, enabled: true, includeChildren: true, allowCopy: false });
  assert.equal((await publicTree(token)).site?.sidebar, false);
  // A link with its own permissions has no side bar and no search.
  const link = tokenResult(await command(owner, { action: "share.create", pageId: root, role: "viewer", name: "Team" }));
  assert.equal((await publicTree(link.token)).site, null);
  await assert.rejects(site.publicationSearch(link.token, "Kapitel"), status(404));
});

test("a published space: every publishable page of it, nothing else", async () => {
  const space = await newSpace("Wiki"),
    other = await newSpace("Intern");
  const home = await create(owner, space, "Start"),
    guide = await create(owner, space, "Leitfaden"),
    deep = await create(colleague, space, "Tiefer", guide);
  await write(deep, "Das Passwort für den Drucker steht im Schrank.");
  const outside = await create(owner, other, "Geheimplan");
  await write(outside, "Drucker geheim");
  const state = await publishSpace(owner, space);
  assert.equal(state.startPageId, home, "the first top-level page is the start page");
  const token = state.token!;
  assert.equal(await tokenOf(home), token);
  assert.equal((await publicTree(token)).site?.space?.name, "Wiki");
  let pages = await ids(token);
  for (const p of [home, guide, deep]) assert.ok(pages.has(p));
  assert.ok(!pages.has(outside), "a page of another space is not part of it");
  await assert.rejects(publicPage(token, outside), status(404));
  assert.deepEqual(await search(token, "drucker"), [deep], "the search finds only published text");
  assert.deepEqual(await search(token, "Geheimplan"), []);
  // New pages join by themselves, also from others; pages moved out leave.
  const later = await create(colleague, space, "Später");
  assert.ok((await ids(token)).has(later));
  await command(owner, { action: "page.move", pageId: guide, parentId: null, spaceId: other });
  pages = await ids(token);
  assert.ok(!pages.has(guide) && !pages.has(deep), "moved to another space: gone, with what is below it");
  assert.deepEqual(await search(token, "drucker"), []);
  await assert.rejects(publicPage(token, deep), status(404));
  // A page in the trash is neither served, listed nor found.
  await write(later, "Papierkorb-Inhalt");
  assert.deepEqual(await search(token, "papierkorb"), [later]);
  await command(owner, { action: "page.delete", pageId: later });
  assert.ok(!(await ids(token)).has(later));
  assert.deepEqual(await search(token, "papierkorb"), []);
  await assert.rejects(publicPage(token, later), status(404));
});

test("never what the publisher could not publish: no edit right, PIN journal, workflow", async () => {
  const space = await newSpace("Team");
  await create(owner, space, "Start");
  const token = (await publishSpace(owner, space)).token!;
  const restricted = await create(colleague, space, "Nur lesen");
  await write(restricted, "vertraulich");
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?,?)", restricted, owner.id, null, "viewer", "page", wid);
  const journal = await create(owner, space, "Tagebuch", null, { kind: "journal" });
  const day = await create(owner, space, "Tag", journal);
  await write(day, "vertraulich");
  await run("INSERT INTO journal_settings(page_id,lock_hash) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET lock_hash=excluded.lock_hash", journal, "salt:hash");
  const workflow = id();
  await run("INSERT INTO pages(id,workspace_id,space_id,parent_id,title,kind,created_by,position) VALUES(?,?,?,?,?,?,?,?)", workflow, wid, space, null, "vertraulich Ablauf", "workflow", owner.id, 99);
  const pages = await ids(token);
  for (const p of [restricted, journal, day, workflow]) {
    assert.ok(!pages.has(p), "not listed");
    await assert.rejects(publicPage(token, p), status(404));
  }
  assert.deepEqual(await search(token, "vertraulich"), [], "not searchable, titles included");
});

test("a template's open edits are no page of a published space", async () => {
  const space = await newSpace("With a template");
  const start = await create(owner, space, "Start");
  const templateId = createdResult(await command(owner, { action: "template.save", pageId: start, name: "Template" })).id;
  const draft = createdResult(await command(owner, { action: "template.draft", workspaceId: wid, templateId, spaceId: space })).id;
  await run("UPDATE pages SET position=-1 WHERE id=?", draft);
  const seen = z.object({ pages: z.array(z.object({ id: z.string() })) }).parse(await command(reader, { action: "space.publication", spaceId: space }));
  assert.deepEqual(seen.pages.map((p) => p.id), [start]);
  const state = await publishSpace(owner, space);
  assert.equal(state.startPageId, start);
  assert.deepEqual([...(await ids(state.token!))], [start]);
});

test("an encrypted space is never published or served", async () => {
  const space = await newSpace("Tresor");
  const start = await create(owner, space, "Start");
  const token = (await publishSpace(owner, space)).token!;
  assert.ok((await ids(token)).has(start));
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", space);
  try {
    await assert.rejects(publicTree(token), status(404));
    await assert.rejects(site.publicationSearch(token, "Start"), status(404));
    await assert.rejects(publishSpace(owner, space), status(409));
  } finally {
    await run("UPDATE spaces SET encrypted=0 WHERE id=?", space);
  }
});

test("who may publish a space, its start page, and the page dialog's limits", async () => {
  const space = await newSpace("Doku");
  const a = await create(owner, space, "A"),
    b = await create(owner, space, "B");
  // Only who may write in the space.
  await assert.rejects(publishSpace(reader, space), status(403));
  // A page published on its own cannot become the start page.
  await command(owner, { action: "page.publish", pageId: b, enabled: true });
  await assert.rejects(publishSpace(owner, space, { startPageId: b }), status(409));
  await command(owner, { action: "page.publish", pageId: b, enabled: false });
  const first = await publishSpace(owner, space, { startPageId: a, sidebar: false });
  assert.equal(first.settings?.sidebar, false);
  // Another start page: the address stays.
  const moved = await publishSpace(colleague, space, { startPageId: b });
  assert.equal(moved.token, first.token);
  assert.equal(await tokenOf(a), null);
  assert.equal(await tokenOf(b), first.token);
  assert.equal(moved.settings?.sidebar, false, "settings move along");
  assert.equal((await publicPage(first.token!)).page.id, b);
  // Not from another space.
  const elsewhere = await create(owner, firstSpace, "Woanders");
  await assert.rejects(publishSpace(owner, space, { startPageId: elsewhere }), status(400));
  // The start page's own dialog cannot turn it into a page publication…
  await assert.rejects(command(owner, { action: "page.publish", pageId: b, enabled: true }), status(409));
  // …but ending it there (an administrator acting on a report) ends it.
  await publishPage(owner, (await one("SELECT * FROM pages WHERE id=?", b))!, false, false);
  await assert.rejects(publicTree(first.token!), status(404));
  assert.equal(spaceState.parse(await command(owner, { action: "space.publication", spaceId: space })).published, false);
});

test("the search endpoint: 404 unknown, 401 behind the password, results after unlocking", async () => {
  const space = await newSpace("Geschützt");
  const start = await create(owner, space, "Start");
  await write(start, "Willkommen im Handbuch");
  const token = (await publishSpace(owner, space)).token!;
  const get = async (t: string, q: string, cookie?: string) =>
    await searchRoute.GET(new Request(`https://flowplan.example.test/api/share/${t}/search?q=${encodeURIComponent(q)}`, { headers: cookie ? { cookie } : {} }), {
      params: Promise.resolve({ token: t }),
    });
  assert.equal((await get("no-such-token", "x1")).status, 404);
  const open = await get(token, "handbuch");
  assert.equal(open.status, 200);
  assert.deepEqual(z.object({ results: z.array(z.looseObject({ id: z.string() })) }).parse(await open.json()).results.map((r) => r.id), [start]);
  await command(owner, { action: "publication.protect", pageId: start, password: "geheim-123" });
  const locked = await get(token, "handbuch");
  assert.equal(locked.status, 401);
  assert.ok(!JSON.stringify(await locked.json()).includes("Start"), "nothing of the pages behind the password");
  const { value } = await access.unlockShare(token, "geheim-123", "10.0.0.7");
  const unlocked = await get(token, "handbuch", `${access.SHARE_COOKIE}=${encodeURIComponent(value)}`);
  assert.equal(unlocked.status, 200);
  assert.equal(z.object({ results: z.array(z.json()) }).parse(await unlocked.json()).results.length, 1);
});

test("a custom domain answers the publication's search and nothing beside it", () => {
  const state = { status: "verified" as const, token: "tok" };
  assert.deepEqual(customHostRoute(state, "/api/share/tok/search", "GET"), { kind: "next" });
  assert.deepEqual(customHostRoute(state, "/api/share/other/search", "GET"), { kind: "notFound" });
  assert.deepEqual(customHostRoute(state, "/api/share/tok/search", "POST"), { kind: "notFound" });
});

test("copying a published space takes every top-level page along", async () => {
  const space = await newSpace("Rezepte");
  const a = await create(owner, space, "Suppen"),
    b = await create(owner, space, "Kuchen");
  await create(owner, space, "Apfelkuchen", b);
  const token = (await publishSpace(owner, space, { startPageId: a })).token!;
  const target = await newSpace("Kopien");
  // The fork's default content language is Japanese: the copy suffix of this test is the German one.
  const { withContentLocale } = await import("../modules/platform/content-locale");
  await withContentLocale("de", async () => await command(colleague, { action: "publication.copy", token, workspaceId: wid, spaceId: target }));
  const titles = (await import("../modules/platform/db")).all<{ title: string; parent: string | null }>(
    "SELECT p.title,q.title parent FROM pages p LEFT JOIN pages q ON q.id=p.parent_id WHERE p.space_id=? AND p.deleted_at IS NULL ORDER BY p.title",
    target,
  );
  assert.deepEqual(await titles, [
    { title: "Apfelkuchen", parent: "Kuchen" },
    { title: "Kuchen", parent: null },
    { title: "Suppen (Kopie)", parent: null },
  ]);
});
