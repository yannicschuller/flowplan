import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-clip-"));
const { run, id, all, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { bookmarksDatabase, extractArticle, parseBookmarksHtml } = await import("../lib/web-clip");
const { withContentLocale } = await import("../lib/content-locale");
const { bookmarklet } = await import("../components/clipper-settings");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Anna", "anna@example.test");
const anna = { id: uid, name: "Anna", email: "anna@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(anna.id, "Team");
const space = (await bootstrap(anna, wid)).spaces[0].id;

test("the article text is taken without navigation, scripts and ads", () => {
  const article = extractArticle(
    `<html><head><title>Fallback</title><meta property="og:title" content="Gute Software &amp; Teams"></head>
     <body><nav><a href="/">Start</a></nav><header>Kopf</header>
     <article><h1>Überschrift</h1><p>Erster <b>wichtiger</b> Absatz mit <a href="/mehr">Link</a>.</p><p></p>
     <script>alert(1)</script><img src="x.png" onerror="evil()"><aside>Werbung</aside><p>Zweiter Absatz.</p></article>
     <footer>Impressum</footer></body></html>`,
    "https://example.com/blog/post",
  );
  assert.equal(article.title, "Gute Software & Teams");
  assert.match(article.html, /<h2>Überschrift<\/h2>/);
  assert.match(article.html, /<strong>wichtiger<\/strong>/);
  assert.match(article.html, /href="https:\/\/example.com\/mehr"/);
  assert.doesNotMatch(article.html, /script|Werbung|Impressum|Start|img|onerror|<p><\/p>/);
  assert.equal(article.words, 9);
});

test("clipped articles keep only http(s) and mailto links", () => {
  const article = extractArticle(
    `<article><p>Links: <a href="javascript:alert(1)">a</a> <a href=" JaVaScRiPt:alert(1)">b</a> <a href="data:text/html,<script>alert(1)</script>">c</a>
     <a href="vbscript:msgbox(1)">d</a> <a href="mailto:a@example.com">e</a> <a href="/f">f</a></p></article>`,
    "https://example.com/blog/post",
  );
  assert.doesNotMatch(article.html, /javascript|vbscript|data:|script/i);
  assert.match(article.html, /href="mailto:a@example.com"/);
  assert.match(article.html, /href="https:\/\/example.com\/f"/);
});

test("crafted pages are read in linear time (no ReDoS)", () => {
  const timed = (html: string) => {
    const start = performance.now();
    extractArticle(html, "https://example.com/");
    return performance.now() - start;
  };
  assert.ok(timed("<!--".repeat(750_000)) < 500, "unclosed comments");
  for (const unit of ["<article>", "<script ", "<main>", "<div>", "<blockquote>a", "</x>", "<meta property='og:title' content='x "])
    assert.ok(timed(unit.repeat(Math.floor(3_000_000 / unit.length))) < 3000, unit);
});

test("numeric entities beyond Unicode and left-out parts do not break the text", () => {
  const article = extractArticle(
    `<title>A &#99999999999; B &#128512;</title><article><p>eins<script>x</script>zwei</p></article>`,
    "https://example.com/",
  );
  assert.equal(article.title, "A &#99999999999; B 😀");
  assert.match(article.html, /eins zwei/);
});

test("escaped entities in titles are decoded once", () => {
  const article = extractArticle(`<title>Use &amp;lt;b&amp;gt; &amp;amp; more</title><p>Text</p>`, "https://example.com/");
  assert.equal(article.title, "Use &lt;b&gt; &amp; more");
  const [item] = parseBookmarksHtml(`<DL><p><DT><A HREF="https://example.com/?a=1&amp;amp;b=2">&amp;lt;tag&amp;gt;</A></DL>`);
  assert.equal(item.title, "&lt;tag&gt;");
  assert.equal(item.url, "https://example.com/?a=1&amp;b=2");
});

test("browser bookmark files keep folders and dates", () => {
  const items = parseBookmarksHtml(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3 ADD_DATE="1">Lesezeichenleiste</H3>
  <DL><p>
    <DT><A HREF="https://example.com/a" ADD_DATE="1700000000">Artikel &amp; mehr</A>
    <DT><H3>Rezepte</H3>
    <DL><p>
      <DT><A HREF="https://kochen.example/pasta">Pasta</A>
    </DL><p>
    <DT><A HREF="https://example.com/b">Zweiter</A>
  </DL><p>
  <DT><A HREF="javascript:alert(1)">Böse</A>
</DL>`);
  assert.deepEqual(
    items.map((i) => [i.title, i.folder]),
    [
      ["Artikel & mehr", "Lesezeichenleiste"],
      ["Pasta", "Rezepte"],
      ["Zweiter", "Lesezeichenleiste"],
      ["Böse", undefined],
    ],
  );
  assert.equal(items[0].added, "2023-11-14");
});

test("imports and clips land in the space's bookmarks database", async () => {
  const html = `<DL><DT><H3>Tools</H3><DL><DT><A HREF="https://example.com/a">A</A><DT><A HREF="https://example.com/a">A doppelt</A><DT><A HREF="javascript:x">X</A></DL></DL>`;
  const imported = (await command(anna, { action: "bookmarks.import", workspaceId: wid, spaceId: space, html })) as { id: string; added: number; skipped: number };
  assert.equal(imported.added, 1);
  assert.equal(imported.skipped, 2);
  const shared = (await command(anna, {
    action: "page.fromShare",
    workspaceId: wid,
    spaceId: space,
    title: "Lesenswert",
    text: "Unbedingt ansehen",
    url: "https://www.news.example/story",
    as: "bookmark",
    article: "<p>Artikeltext</p><script>x</script>",
  })) as { id: string; rowId: string };
  assert.equal(shared.id, imported.id, "same database");
  const row = (await one<{ cells: string; content: string }>("SELECT cells,content FROM rows WHERE id=?", shared.rowId))!;
  const cells = JSON.parse(row.cells);
  assert.equal(cells.bm_site, "news.example");
  assert.equal(cells.bm_note, "Unbedingt ansehen");
  assert.match(row.content, /Artikeltext/);
  assert.doesNotMatch(row.content, /script/);
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", imported.id))!.fields);
  assert.deepEqual(fields.find((f: { id: string }) => f.id === "bm_folder").options, ["Tools"]);
  await assert.rejects(
    async () => await command(anna, { action: "page.fromShare", workspaceId: wid, spaceId: space, url: "https://www.news.example/story", as: "bookmark" }),
    /schon unter den Lesezeichen/,
  );
  assert.equal((await all("SELECT 1 FROM pages WHERE title='Lesezeichen'")).length, 1);
  // As a page, the article follows the shared link.
  const page = (await command(anna, { action: "page.fromShare", workspaceId: wid, spaceId: space, url: "https://x.example/", article: "<h2>Titel</h2><p>Text</p>" })) as { id: string };
  assert.match(String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.id))!.html), /<hr ?\/?><h2>Titel<\/h2>/);
});

test("the bookmarklet opens the save window with title, address and selection", () => {
  const link = bookmarklet("https://flowplan.example");
  assert.ok(link.startsWith("javascript:"));
  const code = decodeURIComponent(link.slice("javascript:".length));
  assert.match(code, /https:\/\/flowplan\.example\/share-target\?/);
  assert.match(code, /getSelection/);
});

test("a bookmarks database is named in the language of whoever creates it, and found again in another one (#2060)", async () => {
  const other = id();
  await run("INSERT INTO spaces(id,workspace_id,name,position) VALUES(?,?,?,?)", other, wid, "Reading", 5);
  const db = await withContentLocale("en", () => bookmarksDatabase(wid, other, anna.id));
  assert.equal((await one<{ title: string }>("SELECT title FROM pages WHERE id=?", db))!.title, "Bookmarks");
  const { fields, views } = (await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", db))!;
  assert.deepEqual(JSON.parse(fields).map((f: { name: string }) => f.name), ["Title", "Link", "Website", "Folder", "Note", "Added", "Read"]);
  assert.deepEqual(JSON.parse(views).map((v: { name: string }) => v.name), ["All", "Cards", "Unread"]);
  assert.equal(await bookmarksDatabase(wid, other, anna.id), db);
});
