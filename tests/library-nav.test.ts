// The library block (#1980): a shelf or a book as navigation inside a page –
// its stored form, what each reader gets, the exports' lists of links, what
// public links show, copies, and older editors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-library-nav-"));
const { all, one, run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { cleanHtml, htmlJson, jsonHtml, htmlState } = await import("../lib/document-server");
const { pageList, expandPageBlocks, publishedLibraryBlocks } = await import("../lib/page-blocks-server");
const { libraryNavConfig, remapLibraryNav } = await import("../lib/page-blocks");
const { htmlToMarkdown } = await import("../lib/markdown");
const { markdownToRawHtml } = await import("../lib/markdown-html");
const { sharedContent } = await import("../lib/shared-content");
const format = await import("../lib/document-format");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const anna = await person("Anna"),
  ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Wiki");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const act = async (user: Identity, body: Record<string, unknown>) => (await command(user, body)) as { id: string };
const home = (await bootstrap(anna, wid)).spaces[0].id;
const shelfOf = async (name: string, visibility: "team" | "private") => {
  const space = (await act(anna, { action: "space.create", workspaceId: wid, name, private: visibility === "private" })).id;
  await run("UPDATE spaces SET library=1 WHERE id=?", space);
  return space;
};
const team = await shelfOf("Handbücher", "team"),
  own = await shelfOf("Annas Regal", "private");
const page = async (title: string, spaceId: string, parentId?: string) => (await act(anna, { action: "page.create", workspaceId: wid, spaceId, title, kind: "document", ...(parentId ? { parentId } : {}) })).id;
const book = await page("Betrieb", team);
const chapter = await page("Einrichten", team, book);
const first = await page("Server", team, chapter);
const deep = await page("Netz", team, first);
const second = await page("Nutzen", team, book);
const other = await page("Reisen", team);
const gone = await page("Altes Buch", team);
const goneChapter = await page("Altes Kapitel", team, gone);
await act(anna, { action: "page.archive", pageId: gone });
const secret = await page("Geheimbuch", own);
await page("Geheimkapitel", own, secret);
const outside = await page("Start", home);

const nav = async (user: Identity, host: string, config: Record<string, unknown>) => (await pageList(user, { page: host, kind: "library", config: JSON.stringify(config) })).library!;
const block = (config: Record<string, unknown>) => cleanHtml(`<div data-library-nav='${JSON.stringify(config)}'></div>`);
const pageRow = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
const write = async (pid: string, html: string) => await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pid);

test("only what the block knows is stored, and it survives the editor and Markdown", () => {
  assert.deepEqual(libraryNavConfig({ shelf: "x", book: '"><script>', view: "wild" }), { view: "list" });
  assert.deepEqual(libraryNavConfig(JSON.stringify({ shelf: team, book, view: "covers" })), { book, view: "covers" });
  const html = block({ book, view: "covers", title: "Betrieb" });
  assert.equal(html, `<div data-library-nav="{&quot;book&quot;:&quot;${book}&quot;,&quot;view&quot;:&quot;covers&quot;}" class="page-list-block"></div>`);
  assert.equal(jsonHtml(htmlJson(html)), html);
  assert.equal(cleanHtml(`<p data-library-nav="{}">x</p>`), "<p>x</p>");
});

test("a book: its chapters and their pages, the way to the page being read", async () => {
  const { found, path } = await nav(ben, first, { book });
  assert.equal(found?.title, "Betrieb");
  assert.equal(found?.of, "book");
  assert.deepEqual(found?.books[0].chapters.map((c) => [c.page.title, c.below, c.pages.map((p) => [p.page.title, p.below])]), [
    ["Einrichten", 2, [["Server", 1]]],
    ["Nutzen", 0, []],
  ]);
  assert.deepEqual(path, [book, chapter, first]);
  assert.deepEqual((await nav(ben, deep, { book })).path, [book, chapter, first, deep]);
  // Without a choice: the book the page is in; elsewhere nothing.
  assert.equal((await nav(ben, second, {})).found?.title, "Betrieb");
  assert.deepEqual(await nav(ben, outside, {}), { workspaceId: wid, found: null, path: [] });
});

test("a shelf: its books with their chapters, without archived ones and what is below them", async () => {
  const { found } = await nav(ben, outside, { shelf: team });
  assert.equal(found?.title, "Handbücher");
  assert.deepEqual(found?.books.map((b) => [b.page.title, b.chapters.map((c) => c.page.title)]), [
    ["Betrieb", ["Einrichten", "Nutzen"]],
    ["Reisen", []],
  ]);
  assert.equal((await nav(anna, outside, { book: gone })).found, null);
  assert.equal((await nav(anna, outside, { book: goneChapter })).found, null);
});

test("the list is the reader's: a shelf or book they may not open is not there and not named", async () => {
  assert.equal((await nav(anna, outside, { book: secret })).found?.title, "Geheimbuch");
  for (const config of [{ book: secret }, { shelf: own }]) assert.deepEqual(await nav(ben, outside, config), { workspaceId: wid, found: null, path: [] });
  const html = block({ shelf: own }) + block({ book: secret });
  assert.match(await expandPageBlocks(anna, await pageRow(outside), html), /Geheimbuch.*Geheimkapitel/s);
  assert.doesNotMatch(await expandPageBlocks(ben, await pageRow(outside), html), /Geheim|Annas/);
  // A shelf of another workspace is none here.
  const elsewhere = await createWorkspace(ben.id, "Anders");
  const theirs = (await bootstrap(ben, elsewhere)).spaces[0].id;
  await run("UPDATE spaces SET library=1 WHERE id=?", theirs);
  assert.equal((await nav(ben, outside, { shelf: theirs })).found, null);
});

test("exports and Markdown: a list of links; round trips keep the block", async () => {
  const html = await expandPageBlocks(ben, await pageRow(outside), block({ book, view: "covers" }));
  assert.equal(
    html,
    `<ul><li><p><a href="/#page=${chapter}">Einrichten</a></p><ul><li><p><a href="/#page=${first}">Server</a></p></li></ul></li><li><p><a href="/#page=${second}">Nutzen</a></p></li></ul>`,
  );
  assert.match(htmlToMarkdown(block({ book }), {} as never), /Buch oder Regal|Book or shelf/);
  const directive = `::library{book=${book} view=covers}`;
  const read = markdownToRawHtml(directive, undefined, { directive: () => null });
  assert.equal(cleanHtml(read).trim(), block({ book, view: "covers" }));
});

test("a public link shows the pages it serves and nothing else", async () => {
  const pages = await all<Page>("SELECT * FROM pages WHERE id IN (?,?,?) ORDER BY position", book, chapter, first);
  const shown = publishedLibraryBlocks(block({ book }), first, pages);
  assert.match(shown, /Einrichten/);
  assert.match(shown, /<strong><a href="\/#page=[\w-]+">Server<\/a><\/strong>/);
  assert.doesNotMatch(shown, /Nutzen/);
  assert.equal(publishedLibraryBlocks(block({}), first, pages), shown);
  // A shared chapter does not make itself a book, and nothing names the book.
  assert.equal(publishedLibraryBlocks(block({ book }), chapter, pages.slice(1)), "");
  assert.equal(publishedLibraryBlocks(block({}), chapter, pages.filter((p) => p.id !== book)), "");
  assert.equal(publishedLibraryBlocks(block({ shelf: team }), chapter, pages.filter((p) => p.id !== book)), "");
  // Through a real link.
  await write(book, `<p>Los</p>${block({ book })}${block({ book: secret })}${block({ shelf: own })}`);
  const { token } = (await act(anna, { action: "share.create", pageId: book, role: "viewer", name: "Gäste" })) as unknown as { token: string };
  const html = (await sharedContent(token, book)).html as string;
  assert.match(html, /Los/);
  assert.doesNotMatch(html, /Einrichten|Geheim|Annas|Betrieb/);
  for (const hidden of [secret, own]) assert.ok(!html.includes(hidden));
});

test("copies point to the copied book or shelf", async () => {
  assert.deepEqual(remapLibraryNav({ "data-library-nav": JSON.stringify({ book: "x" }) }, new Map()), { "data-library-nav": '{"view":"list"}' });
  await write(chapter, block({ book }));
  await write(second, block({ shelf: team }));
  const configOf = (html: string) => libraryNavConfig(/data-library-nav="([^"]*)"/.exec(html)![1].replaceAll("&quot;", '"'));
  const htmlOf = async (title: string, spaceId: string) => (await one<{ html: string }>("SELECT d.html FROM documents d JOIN pages p ON p.id=d.page_id WHERE p.title=? AND p.space_id=? ORDER BY p.created_at DESC", title, spaceId))!.html;
  const { version } = (await one<{ version: number }>("SELECT version FROM spaces WHERE id=?", team))!;
  const copy = await act(anna, { action: "space.duplicate", spaceId: team, version, name: "Kopie", visibility: "team" });
  const copied = (await one<{ id: string }>("SELECT id FROM pages WHERE space_id=? AND title='Betrieb'", copy.id))!.id;
  assert.deepEqual(configOf(await htmlOf("Einrichten", copy.id)), { book: copied, view: "list" });
  assert.deepEqual(configOf(await htmlOf("Nutzen", copy.id)), { shelf: copy.id, view: "list" });
});

test("an older open editor never gets the block to delete", async () => {
  assert.equal(format.newerLayouts(block({ book })), 1);
  assert.equal(format.newerLayouts("<p>data-library-nav</p>"), 0);
  assert.equal(format.knowsFormat(2), false);
  await write(other, block({ shelf: team }));
  const { generation, state } = (await one<{ generation: string; state: Uint8Array }>("SELECT generation,state FROM documents WHERE page_id=?", other))!;
  const sync = (olderEditor: boolean) => command(anna, { action: "document.sync", pageId: other, generation, update: Buffer.from(state).toString("base64"), olderEditor });
  await assert.rejects(async () => sync(true), (e: { status?: number; message: string }) => e.status === 409 && /Bitte lade die Seite neu/.test(e.message));
  await sync(false);
  // What an editor of the format before kept on the device is still found.
  assert.deepEqual(format.documentStoreNames("u", "p", undefined, "g"), ["flowplan:u:p:page:g:3", "flowplan:u:p:page:g:2", "flowplan:u:p:page:g"]);
});
