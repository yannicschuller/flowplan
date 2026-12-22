// #990: the web clipper with real-world page structures – the article wins
// over citations, icon grids and teasers; images of lazy loaders, srcsets,
// <picture> and <noscript> come along; tags become the page's tags;
// highlights go into the page already saved for the same web page. The
// fixtures (tests/fixtures/clipper) are hand-written page structures, no
// network.
import { test } from "node:test";
import { z } from "zod";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Document, Window } from "happy-dom";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-clipper-sources-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id, one, all } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { bootstrap, command } = await import("../modules/api/api");
const { saveClip, clipHtml, clipUrl, clipUrlKey, imageSource, srcsetCandidates } = await import("../modules/capture/clipper");
const { pageTagNames } = await import("../modules/documents/page-properties-server");

const contentScript = z.object({
  FlowplanExtract: z.object({
    extractArticle: z.function().input([z.instanceof(Document)]).output(z.object({ title: z.string(), html: z.string(), text: z.string() })),
    srcsetCandidates: z.function().input([z.string()]).output(z.array(z.object({ url: z.string(), size: z.number(), unit: z.string() }))),
  }),
});
const fixture = (name: string) => readFileSync(`tests/fixtures/clipper/${name}`, "utf8");
const script = readFileSync("extensions/browser/extract.js", "utf8");

// The content script in a window with the page, as the browser runs it.
async function extract(html: string, url: string, prepare?: (window: Window) => void) {
  const window = new Window({ url });
  window.document.write(html);
  prepare?.(window);
  window.eval(script);
  const api = contentScript.parse(window).FlowplanExtract;
  const article = api.extractArticle(window.document);
  await window.happyDOM.close();
  return { ...article, images: [...article.html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]) };
}

// ---- Reading the page ----

test("Wikipedia: the article with its pictures wins over the citations (#990)", async () => {
  const article = await extract(fixture("wikipedia-article.html"), "https://en.wikipedia.org/wiki/Honey_bee");
  // Flowplan 0.13.4 saved only the 80 citations here, without a picture.
  assert.match(article.text, /^Honey bee Western honey bee carrying pollen/);
  assert.ok(article.text.indexOf("A honey bee (also spelled honeybee)") < article.text.indexOf("Miller, Anna"), "the article comes first");
  for (const heading of ["Etymology", "Evolution", "Biology", "Colony", "Communication", "Pollination", "Beekeeping", "References"])
    assert.match(article.html, new RegExp(`<h2[^>]*>${heading}</h2>`), heading);
  assert.match(article.html, /The <a [^>]*>Topic 20<\/a>/, "the last section's text");
  // The sources stay with it.
  assert.match(article.html, /journals\.example\/80/);
  // Wikipedia's own interface does not.
  assert.doesNotMatch(article.text, /\bedit\b|Jump to content|From Wikipedia|Language 3|Group 0|Categories|Retrieved from|Portal 1|View history|redirects here|Main article/);
  assert.deepEqual(article.images, [
    "https://upload.wikimedia.org/wikipedia/commons/thumb/4/4d/Apis_mellifera_Western_honey_bee.jpg/250px-Apis_mellifera_Western_honey_bee.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/1/1a/Bee_1.jpg/250px-Bee_1.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/3/3a/Bee_3.jpg/250px-Bee_3.jpg",
    // The mobile site's lazy placeholder (span + noscript) becomes one image.
    "https://upload.wikimedia.org/wikipedia/commons/thumb/c/c3/Comb_3.jpg/220px-Comb_3.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5a/Bee_5.jpg/250px-Bee_5.jpg",
    "https://upload.wikimedia.org/wikipedia/commons/thumb/7/7a/Bee_7.jpg/250px-Bee_7.jpg",
  ]);
  assert.match(article.html, /Figure 5:/, "captions stay with their pictures");
});

test("a news article written in divs keeps its text and its lazy pictures, not teasers (#990)", async () => {
  const article = await extract(fixture("news-article.html"), "https://news.example/2026/12/bees-city.html");
  assert.equal(article.title, "Bees return to the city");
  for (const start of ["Beekeeper nectar flower dance", "Range hive temperature direction"]) assert.ok(article.text.includes(start), start);
  assert.deepEqual(article.images, [
    // A placeholder in src, the picture in data-src (relative to <base>).
    "https://news.example/media/hero-1200.jpg",
    // In a lightbox button, protocol-relative, in data-lazy-src.
    "https://cdn.news.example/img/chart.png",
    // Only in the <noscript> next to the lazy one.
    "https://news.example/media/market.jpg",
    // The largest srcset candidate up to 2000 pixels, relative to <base>.
    "https://news.example/2026/12/images/large.jpg",
  ]);
  assert.doesNotMatch(article.html, /placeholder\.gif|lazy\.svg|pixel\.gif|teaser|data:image/);
  assert.doesNotMatch(article.text, /More stories|Most read|cookies|All rights reserved|Share/);
});

test("a short article next to a grid of icons with captions: the article (#990)", async () => {
  const article = await extract(fixture("icon-grid.html"), "https://imkerei.example/blog/winter");
  assert.match(article.text, /Im Winter bilden die Bienen eine dichte Traube/);
  assert.match(article.text, /ganz normal ist\.$/);
  assert.deepEqual(article.images, ["https://imkerei.example/blog/bilder/wintertraube.jpg"]);
  assert.doesNotMatch(article.html, /icons\/|Propolis|Hofladen|Musterdorf/);
});

test("the picture the browser loaded, and srcsets with commas in their addresses (#990)", async () => {
  const page = `<html><head><title>Bild</title></head><body><article><p>${"Ein Absatz mit genug Text, damit er zählt, und noch etwas mehr. ".repeat(4)}</p>
    <img id="a" src="/small.jpg" srcset="/small.jpg 300w, /big.jpg 1200w" alt="A">
    <img id="b" srcset="https://img.example/w_300,h_200/b.jpg 300w, https://img.example/w_1800,h_1200/b.jpg 1800w, https://img.example/w_4000,h_2000/b.jpg 4000w" alt="B">
    <p>${"Noch ein Absatz, der zum Artikel gehört, mit Kommas, Wörtern und Sätzen. ".repeat(3)}</p></article></body></html>`;
  const article = await extract(page, "https://site.example/a/", (window) => {
    // The browser chose the large candidate for the screen.
    Object.defineProperty(window.document.getElementById("a"), "currentSrc", { value: "https://site.example/big.jpg" });
  });
  assert.deepEqual(article.images, ["https://site.example/big.jpg", "https://img.example/w_1800,h_1200/b.jpg"]);
  const window = new Window({ url: "https://x.example/" });
  window.eval(script);
  const parse = contentScript.parse(window).FlowplanExtract.srcsetCandidates;
  assert.deepEqual(
    parse("a.jpg 1x,b.jpg 2x, https://c.example/w_10,h_5/c.jpg 3x").map((c) => String(c.url)).join(" ").split(" "),
    ["a.jpg", "b.jpg", "https://c.example/w_10,h_5/c.jpg"],
  );
  await window.happyDOM.close();
  assert.deepEqual(srcsetCandidates("data:image/gif;base64,R0lG 1x, /real.png 2x").map((c) => c.url), ["data:image/gif;base64,R0lG", "/real.png"]);
});

test("the server finds the real picture in what older extensions send (#990)", () => {
  const base = "https://news.example/2026/story";
  const clean = clipHtml(
    `<p>Text</p>
     <img src="/static/placeholder.gif" data-src="/media/one.jpg" alt="1">
     <img src="https://news.example/lazy-load.svg" data-lazy-src="//cdn.example/two.jpg" alt="2">
     <picture><source type="image/webp" data-srcset="/three-800.webp 800w, /three-1600.webp 1600w"><img alt="3"></picture>
     <div><img class="lazy" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="4"><noscript><img src="four.jpg" alt="4"></noscript></div>
     <a href="/wiki/File:Five.jpg"><noscript><img src="//upload.wikimedia.org/five.jpg"></noscript><span class="lazy-image-placeholder" data-src="//upload.wikimedia.org/five.jpg" data-alt="5">&nbsp;</span></a>
     <img src="https://track.example/p.gif" width="1" height="1">
     <img src="/six.jpg" srcset="/six-a.jpg 1x, /six-b.jpg 2x" alt="6">`,
    base,
  );
  const images = [...clean.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(images, [
    "https://news.example/media/one.jpg",
    "https://cdn.example/two.jpg",
    "https://news.example/three-1600.webp",
    "https://news.example/2026/four.jpg",
    "https://upload.wikimedia.org/five.jpg",
    "https://news.example/six.jpg",
  ]);
  assert.doesNotMatch(clean, /placeholder|lazy-load|track\.example|data:/);
  assert.equal(imageSource({ src: "https://a.example/pixel-art.png" }), "https://a.example/pixel-art.png", "a real picture with a placeholder-like name stays");
});

// ---- Addresses ----

test("addresses are saved without tracking parameters and fragment (#990)", () => {
  assert.equal(clipUrl("https://blog.example/post?id=5&utm_source=news&utm_medium=mail&fbclid=abc#comments"), "https://blog.example/post?id=5");
  assert.equal(clipUrl("https://blog.example/post?utm_campaign=x"), "https://blog.example/post");
  assert.equal(clipUrl("https://blog.example/a?b=1&gclid=2&c=3#:~:text=hello"), "https://blog.example/a?b=1&c=3");
  assert.equal(clipUrl("https://app.example/#/doc/42"), "https://app.example/#/doc/42", "a web app's route stays");
  assert.equal(clipUrl("https://app.example/#!/doc/42"), "https://app.example/#!/doc/42");
  assert.equal(clipUrl("https://a.example/s?q=a+b%20c&ref=home"), "https://a.example/s?q=a+b%20c&ref=home", "other parameters stay as they are");
  const key = clipUrlKey("https://blog.example/post?id=5");
  for (const same of ["http://www.blog.example/post/?id=5&utm_source=x", "https://blog.example/post?id=5#top", "https://BLOG.example/post?id=5&mc_cid=1"]) assert.equal(clipUrlKey(same), key, same);
  for (const other of ["https://blog.example/post?id=6", "https://blog.example/post", "https://blog.example/Post?id=5", "https://other.example/post?id=5"]) assert.notEqual(clipUrlKey(other), key, other);
});

// ---- Saving ----

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "", apiScope: "clipper" };
}
const aurelie = await account("src-aurelie");
const wid = await createWorkspace(aurelie.id, "Quellen");
const space = (await bootstrap(aurelie, wid)).spaces[0].id;
const other = createdResult(await command(aurelie, { action: "space.create", workspaceId: wid, name: "Andere" })).id;
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const quotes = (text: string) => text.split("<blockquote").length - 1;

test("highlights of a saved web page go into that page, whatever the tracking parameters (#990)", async () => {
  const target = { workspaceId: wid, spaceId: space };
  const saved = await saveClip(aurelie, {
    mode: "page",
    target,
    url: "https://blog.example/post?id=5&utm_source=newsletter#intro",
    title: "Ein Beitrag",
    html: "<p>Der ganze Beitrag.</p>",
  });
  // Saved under the clean address.
  assert.match(await html(saved.pageId), /^<p><a [^>]*href="https:\/\/blog\.example\/post\?id=5"/);
  // The first highlight – from another browser, without anything
  // remembered, with other tracking parameters – lands in that page.
  const first = await saveClip(aurelie, { mode: "highlight", target, url: "http://www.blog.example/post/?id=5&fbclid=x#section-2", title: "Ein Beitrag", text: "Erstes Zitat." });
  assert.equal(first.pageId, saved.pageId);
  const second = await saveClip(aurelie, { mode: "highlight", target, url: "https://blog.example/post?id=5", title: "Ein Beitrag", text: "Zweites Zitat." });
  assert.equal(second.pageId, saved.pageId);
  assert.equal(quotes(await html(saved.pageId)), 2);
  assert.equal((await all("SELECT id FROM pages WHERE title='Ein Beitrag' AND deleted_at IS NULL")).length, 1, "no second page with the same title");
  // The same passage again is recognised under another address too.
  const again = await saveClip(aurelie, { mode: "highlight", target, url: "https://blog.example/post?id=5&utm_medium=x", title: "Ein Beitrag", text: "Erstes Zitat." });
  assert.equal(again.duplicate, true);
  // Another web page, or the same one into another space: a page of its own.
  const otherPost = await saveClip(aurelie, { mode: "highlight", target, url: "https://blog.example/post?id=6", title: "Anderer Beitrag", text: "Zitat." });
  assert.notEqual(otherPost.pageId, saved.pageId);
  const otherSpace = await saveClip(aurelie, { mode: "highlight", target: { workspaceId: wid, spaceId: other }, url: "https://blog.example/post?id=5", title: "Ein Beitrag", text: "Zitat." });
  assert.notEqual(otherSpace.pageId, saved.pageId);
  assert.equal((await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", otherSpace.pageId))!.space_id, other);
  // The highlights' own page is found the same way.
  const third = await saveClip(aurelie, { mode: "highlight", target, url: "https://blog.example/post?id=6#x", title: "Anderer Beitrag", text: "Noch ein Zitat." });
  assert.equal(third.pageId, otherPost.pageId);
});

test("a page in the trash or a locked page is not written to (#990)", async () => {
  const target = { workspaceId: wid, spaceId: space };
  const url = "https://wiki.example/wiki/Honey_bee";
  const saved = await saveClip(aurelie, { mode: "page", target, url, title: "Honey bee", html: "<p>Artikel</p>" });
  await command(aurelie, { action: "page.delete", pageId: saved.pageId });
  const afterTrash = await saveClip(aurelie, { mode: "highlight", target, url, title: "Honey bee", text: "Zitat eins." });
  assert.notEqual(afterTrash.pageId, saved.pageId);
  await run("UPDATE pages SET locked=1 WHERE id=?", afterTrash.pageId);
  const afterLock = await saveClip(aurelie, { mode: "highlight", target, url, title: "Honey bee", text: "Zitat zwei." });
  assert.notEqual(afterLock.pageId, afterTrash.pageId);
  assert.equal(quotes(await html(afterTrash.pageId)), 1, "the locked page stays as it was");
  assert.equal(quotes(await html(afterLock.pageId)), 1);
});

test("tags become the page's tags, created where the person may (#990)", async () => {
  const target = { workspaceId: wid, spaceId: space };
  // A tag of the workspace that exists already, in another spelling.
  await command(aurelie, { action: "tag.save", workspaceId: wid, name: "Lesen" });
  const saved = await saveClip(aurelie, { mode: "page", target, url: "https://tags.example/a", title: "Getaggt", html: "<p>Inhalt</p>", tags: ["lesen", "#Bienen"] });
  assert.deepEqual(await pageTagNames(saved.pageId), ["Lesen", "Bienen"]);
  assert.doesNotMatch(await html(saved.pageId), /#lesen|#Bienen/i, "not as text");
  const created = await one<{ space_id: string | null }>("SELECT space_id FROM page_tags WHERE workspace_id=? AND name='Bienen'", wid);
  assert.equal(created!.space_id, space, "a new tag belongs to the space, as when tagging in the app");
  // A highlight adds the tags the page lacks.
  await saveClip(aurelie, { mode: "highlight", target, url: "https://tags.example/a", title: "Getaggt", text: "Ein Zitat.", tags: ["Bienen", "Zitate"] });
  assert.deepEqual(await pageTagNames(saved.pageId), ["Lesen", "Bienen", "Zitate"]);
  // A guest on a shared page may use existing tags but not create new ones:
  // those stay in the text, as before.
  const guest = await account("src-guest");
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "editor");
  await command(aurelie, { action: "member.guest", workspaceId: wid, userId: guest.id, guest: true });
  const shared = await createPage(wid, space, aurelie.id, "Geteilt", "document");
  await command(aurelie, { action: "grant.set", resourceId: shared, userId: guest.id, role: "editor" });
  await saveClip(guest, { mode: "highlight", target: { workspaceId: wid, pageId: shared }, url: "https://tags.example/b", title: "B", text: "Gastzitat.", tags: ["Lesen", "Gastidee"] });
  assert.deepEqual(await pageTagNames(shared), ["Lesen"]);
  assert.match(await html(shared), /#Gastidee/);
  assert.equal(await one("SELECT 1 FROM page_tags WHERE workspace_id=? AND name='Gastidee'", wid), undefined);
});
