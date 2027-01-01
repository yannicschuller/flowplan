// Issue #2011: what "Verlinkt von", "Nicht verlinkte Erwähnungen" and
// "Verwandte Seiten" leave out, how they group the rest, and the first two as
// blocks in the text (lib/discovery-lists*.ts, lib/page-blocks-server.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-discovery-lists-"));
const { one, run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, database, pageData } = await import("../lib/api");
const { cleanHtml, htmlState } = await import("../lib/document-server");
const { recordBacklinks } = await import("../lib/relation-backlinks");
const { unlinkedMentions } = await import("../lib/page-graph");
const { relatedPages } = await import("../lib/related-pages");
const { pageList, expandPageBlocks } = await import("../lib/page-blocks-server");
const { recentAttribute, recentConfig } = await import("../lib/page-blocks");
const { linkedPages } = await import("../lib/linked-pages");
const { htmlToMarkdown } = await import("../lib/markdown");
const { markdownToRawHtml } = await import("../lib/markdown-html");
const { sharedContent } = await import("../lib/shared-content");
const { newerLayouts } = await import("../lib/document-format");
const { DEFAULT_DISCOVERY_LISTS, discoveryListsOf, groupDiscovery } = await import("../lib/discovery-lists");
type Lists = import("../lib/discovery-lists").DiscoveryLists;

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const anna = await person("Anna"),
  ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Welt");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const act = async (user: Identity, body: Record<string, unknown>) => (await command(user, body)) as { id: string };
const home = (await bootstrap(anna, wid)).spaces[0].id;
const spaceOf = async (name: string, hidden = false) => (await act(anna, { action: "space.create", workspaceId: wid, name, private: hidden })).id;
const lore = await spaceOf("Geschichte"),
  secret = await spaceOf("Annas Geheimnisse", true);
const page = async (title: string, spaceId: string, kind = "document") => (await act(anna, { action: "page.create", workspaceId: wid, spaceId, title, kind })).id;
const pageRow = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
const write = async (pid: string, html: string) =>
  await act(anna, { action: "document.sync", pageId: pid, generation: (await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pid))!.generation, update: Buffer.from(htmlState(html)).toString("base64") });
const choose = async (user: Identity, lists: Partial<Lists>) => await command(user, { action: "profile.discoveryLists", discoveryLists: { ...DEFAULT_DISCOVERY_LISTS, ...lists } });

// A city in one database, its events in another; the city names one event.
const cities = await page("Orte", home, "database"),
  events = await page("Ereignisse", lore, "database");
const schema = async (pid: string, fields: unknown[]) => {
  const db = await database(pid);
  await command(anna, { action: "database.update", pageId: pid, version: db.version, fields, views: db.views });
};
await schema(cities, [{ id: "title", name: "Name", type: "text" }, { id: "events", name: "Ereignisse", type: "relation", relationPage: events }]);
await schema(events, [{ id: "title", name: "Name", type: "text" }, { id: "place", name: "Ort", type: "relation", relationPage: cities }]);
const row = async (pid: string, cells: Record<string, unknown>) => (await act(anna, { action: "row.create", pageId: pid, cells })).id;
const fire = await row(events, { title: "Großer Brand" }),
  flood = await row(events, { title: "Flut" });
const city = await row(cities, { title: "Crestvale", events: [fire] });
for (const event of [fire, flood]) await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: event === fire ? "Großer Brand" : "Flut", place: [city] }), event);
const link = `<a href="/#page=${cities}&row=${city}">hier</a>`;
const travel = await page("Reise", home),
  chronicle = await page("Chronik", lore),
  hidden = await page("Verborgenes", secret);
for (const pid of [travel, chronicle, hidden]) await write(pid, `<p>${link}</p>`);
// Texts that only name it.
const named = await page("Notiz", home),
  namedLore = await page("Lied", lore),
  namedHidden = await page("Tagebuch", secret);
for (const pid of [named, namedLore, namedHidden]) await write(pid, "<p>Wir waren in Crestvale am See.</p>");

const linkTitles = async (user: Identity) => (await recordBacklinks(user, cities, city)).map((l) => l.title).sort();
const mentionTitles = async (user: Identity) => (await unlinkedMentions(user, await pageRow(cities), city)).map((m) => m.title).sort();

test("read leniently: anything unknown is the default", () => {
  for (const value of [undefined, null, "x", [], {}]) assert.deepEqual(discoveryListsOf(value), DEFAULT_DISCOVERY_LISTS);
  assert.deepEqual(discoveryListsOf({ skipLinked: 1, group: "wild", spaces: [lore, lore, "x", 3], mentions: "link", records: "left" }), { ...DEFAULT_DISCOVERY_LISTS, spaces: [lore], mentions: "link" });
});

test("stored per person beside the panels' switches; defaults leave nothing behind", async () => {
  const stored = async () => (await one<{ discovery_panels: string | null }>("SELECT discovery_panels FROM users WHERE id=?", ben.id))!.discovery_panels;
  const off = { related: false, backlinks: true, mentions: true };
  await command(ben, { action: "profile.discoveryPanels", discoveryPanels: off });
  await choose(ben, { group: "space" });
  const boot = await bootstrap(ben, wid);
  assert.deepEqual(boot.discoveryLists, { ...DEFAULT_DISCOVERY_LISTS, group: "space" });
  assert.deepEqual(boot.discoveryPanels?.own, off);
  assert.deepEqual((await bootstrap(anna, wid)).discoveryLists, DEFAULT_DISCOVERY_LISTS);
  // Back to the workspace's default: the lists' choices stay.
  await command(ben, { action: "profile.discoveryPanels", discoveryPanels: null });
  assert.equal((await bootstrap(ben, wid)).discoveryPanels?.own, null);
  assert.equal((await bootstrap(ben, wid)).discoveryLists?.group, "space");
  await choose(ben, {});
  assert.equal(await stored(), null);
  for (const bad of [null, { group: "space" }, { ...DEFAULT_DISCOVERY_LISTS, group: "tag" }, { ...DEFAULT_DISCOVERY_LISTS, spaces: ["x"] }, { ...DEFAULT_DISCOVERY_LISTS, more: 1 }])
    await assert.rejects(async () => await command(ben, { action: "profile.discoveryLists", discoveryLists: bad }));
  assert.equal(await stored(), null);
});

test("a private space's pages never show to others, whatever is chosen", async () => {
  assert.deepEqual(await linkTitles(anna), ["Chronik", "Flut", "Großer Brand", "Reise", "Verborgenes"]);
  assert.deepEqual(await mentionTitles(anna), ["Lied", "Notiz", "Tagebuch"]);
  for (const lists of [{}, { group: "space" as const }, { group: "database" as const, skipLinked: true }, { spaces: [secret] }]) {
    await choose(ben, lists);
    const seen = [
      await recordBacklinks(ben, cities, city),
      await unlinkedMentions(ben, await pageRow(cities), city),
      (await relatedPages(ben, cities, city)).items,
      (await pageList(ben, { page: cities, row: city, kind: "backlinks" })).entries,
      (await pageList(ben, { page: cities, row: city, kind: "mentions" })).entries,
      await expandPageBlocks(ben, await pageRow(cities), '<div data-recent-pages="{&quot;list&quot;:&quot;backlinks&quot;}"></div>', city),
    ];
    assert.doesNotMatch(JSON.stringify(seen), /Verborgenes|Tagebuch|Geheimnisse/);
    for (const pid of [hidden, namedHidden, secret]) assert.ok(!JSON.stringify(seen).includes(pid));
  }
  await choose(ben, {});
  assert.deepEqual(await linkTitles(ben), ["Chronik", "Flut", "Großer Brand", "Reise"]);
  assert.deepEqual(await mentionTitles(ben), ["Lied", "Notiz"]);
});

test("entries linked in an own property are left out, one-way links stay", async () => {
  // The event that also names the city in its text, too.
  const html = `<p>In Crestvale. ${link}</p>`;
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?) ON CONFLICT(row_id) DO UPDATE SET html=excluded.html", fire, htmlState(html), html, id());
  assert.equal((await linkTitles(ben)).filter((title) => title === "Großer Brand").length, 2);
  await choose(ben, { skipLinked: true });
  // "Flut" points here, but the city does not name it.
  assert.deepEqual(await linkTitles(ben), ["Chronik", "Flut", "Reise"]);
  assert.ok(!(await relatedPages(ben, cities, city)).items.some((i) => i.rowId === fire));
  // Anna did not choose it.
  assert.ok((await linkTitles(anna)).includes("Großer Brand"));
  // A property hidden in the record layout does not count as shown.
  await run("UPDATE databases SET record_layout=? WHERE page_id=?", JSON.stringify({ hidden: ["events"] }), cities);
  assert.ok((await linkTitles(ben)).includes("Großer Brand"));
  await run("UPDATE databases SET record_layout=? WHERE page_id=?", "{}", cities);
  await choose(ben, {});
});

test("spaces left out: gone from all three lists, counts included", async () => {
  await choose(ben, { spaces: [lore] });
  assert.deepEqual(await linkTitles(ben), ["Reise"]);
  assert.deepEqual(await mentionTitles(ben), ["Notiz"]);
  assert.ok(!(await relatedPages(ben, cities, city)).items.some((i) => i.space?.id === lore));
  await choose(ben, {});
  // Below a page as well.
  const target = await page("Leuchtturm", home);
  await write(travel, `<p>${link} <a href="/#page=${target}">Leuchtturm</a></p>`);
  await write(chronicle, `<p>${link} <a href="/#page=${target}">Leuchtturm</a></p>`);
  const below = async () => ((await pageData(ben, target)) as { backlinks: { title: string }[] }).backlinks.map((l) => l.title).sort();
  assert.deepEqual(await below(), ["Chronik", "Reise"]);
  await choose(ben, { spaces: [lore] });
  assert.deepEqual(await below(), ["Reise"]);
  await choose(ben, {});
});

test("groups by name, pages without a database last", () => {
  const items = [
    { t: "a", space: { id: "2", name: "Zoo" } },
    { t: "b", space: { id: "1", name: "Berg" }, db: { id: "9", name: "Orte" } },
    { t: "c", space: { id: "2", name: "Zoo" }, db: { id: "9", name: "Orte" } },
  ];
  const by = (group: "none" | "space" | "database") => groupDiscovery(items, group, (i) => ({ space: i.space, database: i.db })).map((g) => [g.name, g.items.map((i) => i.t).join("")]);
  assert.deepEqual(by("none"), [["", "abc"]]);
  assert.deepEqual(by("space"), [["Berg", "b"], ["Zoo", "ac"]]);
  assert.deepEqual(by("database"), [["Orte", "bc"], ["", "a"]]);
});

const block = (list: string) => cleanHtml(`<div data-recent-pages='{"list":"${list}"}'></div>`);
test("the blocks: the lists below the page, for each reader", async () => {
  const entries = async (user: Identity, kind: "backlinks" | "mentions") => (await pageList(user, { page: cities, row: city, kind })).entries!;
  assert.deepEqual((await entries(ben, "backlinks")).map((e) => e.title).sort(), await linkTitles(ben));
  assert.deepEqual((await entries(ben, "mentions")).map((e) => e.title).sort(), await mentionTitles(ben));
  assert.ok((await entries(anna, "backlinks")).some((e) => e.title === "Verborgenes"));
  // Turned off below the page, the block still lists.
  await command(ben, { action: "profile.discoveryPanels", discoveryPanels: { related: false, backlinks: false, mentions: false } });
  assert.equal((await entries(ben, "backlinks")).length, (await linkTitles(ben)).length);
  await command(ben, { action: "profile.discoveryPanels", discoveryPanels: null });
  // Nothing of a page or record the reader may not open.
  await assert.rejects(async () => await pageList(ben, { page: hidden, kind: "backlinks" }));
  await assert.rejects(async () => await pageList(ben, { page: cities, row: id(), kind: "backlinks" }));
});

test("the blocks survive the editor and Markdown, and an older editor keeps them", () => {
  assert.equal(recentConfig('{"list":"backlinks"}').list, "backlinks");
  assert.equal(recentConfig('{"list":"wild"}').list, undefined);
  assert.equal(recentAttribute({ list: "mentions" } as never), '{"list":"mentions"}');
  for (const list of ["backlinks", "mentions"]) {
    assert.match(block(list), /data-recent-pages="\{&quot;list&quot;:&quot;\w+&quot;\}"/);
    assert.equal(cleanHtml(markdownToRawHtml(`::${list}`, undefined, { directive: () => null })).trim(), block(list));
    // The node an older window knows: not refused, not deleted.
    assert.equal(newerLayouts(block(list)), newerLayouts('<div data-recent-pages="{}"></div>'));
    assert.deepEqual([...linkedPages(block(list)).lists], [list]);
  }
  assert.match(htmlToMarkdown(block("mentions"), {} as never), /Unlinked mentions|Nicht verlinkte Erwähnungen/);
});

test("exports hold the exporter's list; public pages nothing of it", async () => {
  const html = await expandPageBlocks(ben, await pageRow(cities), block("backlinks"), city);
  assert.match(html, /Reise/);
  assert.match(html, /Chronik/);
  assert.doesNotMatch(html, /Verborgenes/);
  await choose(ben, { group: "space" });
  assert.match(await expandPageBlocks(ben, await pageRow(cities), block("mentions"), city), /Geschichte.*Lied/);
  await choose(ben, {});
  const host = await page("Öffentlich", home);
  await write(host, `<p>Los</p>${block("backlinks")}${block("mentions")}`);
  await write(named, `<p>Öffentlich ist gut. <a href="/#page=${host}">Öffentlich</a></p>`);
  const { token } = (await act(anna, { action: "share.create", pageId: host, role: "viewer", name: "Gäste" })) as unknown as { token: string };
  const shared = JSON.stringify(await sharedContent(token, host));
  assert.match(shared, /Los/);
  assert.doesNotMatch(shared, /Notiz/);
  assert.ok(!shared.includes(named));
});
