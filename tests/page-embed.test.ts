// Live embeds of pages and sections (#809): the stored node (schema,
// sanitizer, block ids), the "![[Title#Heading]]" syntax, cutting a section,
// the content for each reader with their own rights (no access, missing,
// archived, not a document, the cap), loops and depth in exports, the
// Markdown export's Obsidian syntax, backlinks, published pages and copies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-embed-"));
process.env.APP_URL = "https://flowplan.example.test";
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { cleanHtml, htmlJson, jsonHtml, htmlState } = await import("../modules/document-model/document-server");
const { BLOCK_ID_TYPES } = await import("../modules/document-model/block-ids");
const { htmlToMarkdown } = await import("../modules/import-export/markdown");
const { documentXhtml } = await import("../modules/import-export/export-xhtml");
const { textBacklinks } = await import("../modules/document-model/text-backlinks");
const { publishedHtml } = await import("../modules/publishing/publication");
const { pageEmbed, embedSection, documentOutline } = await import("../modules/document-model/page-embed-server");
const { expandPageEmbeds } = await import("../modules/document-model/page-embed-export");
const { parseEmbedSyntax, embedSyntax, findEmbedPage, embedPageId, EMBED_MAX_BLOCKS } = await import("../modules/document-model/page-embed");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const anna = await account("Anna"),
  ben = await account("Ben"),
  olga = await account("Olga");
const wid = await createWorkspace(anna.id, "Agentur");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
// Olga has a workspace of her own, not Anna's.
await createWorkspace(olga.id, "Anderswo");
const act = async <Input extends { action: string }>(input: Input, as = anna) => await command(as, input);
const team = (await bootstrap(anna, wid)).spaces[0].id;
const secret = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Leitung", private: true })).id;
const page = async (title: string, spaceId = team, kind = "document") => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId, title, kind })).id;
const sync = async (pageId: string, html: string, as = anna) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(as, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
};
const stored = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const embed = (pageId: string, block = "", heading = "") =>
  `<div data-page-embed="/#page=${pageId}"${block ? ` data-embed-block="${block}"` : ""}${heading ? ` data-embed-heading="${heading}"` : ""} data-embed-v="1"></div>`;

const handbook = await page("Handbuch");
await sync(
  handbook,
  `<p data-block-id="intro">Willkommen</p><h2 data-block-id="h-setup">Einrichtung</h2><p>Schritt eins</p><h3 data-block-id="h-detail">Details</h3><p>Tiefer</p><h2 data-block-id="h-faq">Fragen</h2><p>Antworten</p>`,
);
const host = await page("Übersicht");
const salaries = await page("Gehälter", secret);
await sync(salaries, "<p>Vertraulich</p>");
const old = await page("Altes Handbuch");
await sync(old, "<p>Alt</p>");
await act({ action: "page.archive", pageId: old });
const gone = await page("Gelöscht");
await act({ action: "page.delete", pageId: gone });
const board = await page("Tafel", team, "whiteboard");

const embedDocument = z.object({
  content: z.array(z.object({ type: z.string(), attrs: z.object({
    pageId: z.string().optional(), sectionId: z.string().optional(), heading: z.string().optional(),
  }).optional() })),
});
function assertDocument(json: ReturnType<typeof htmlJson>): asserts json is z.infer<typeof embedDocument> {
  embedDocument.parse(json);
}

test("stored as a div with the source's address: schema, sanitizer and block ids keep it", () => {
  const html = embed(handbook, "h-setup", "Einrichtung");
  const clean = cleanHtml(`<p>a</p>${html}`);
  assert.ok(clean.includes(`data-page-embed="/#page=${handbook}"`), clean);
  assert.ok(clean.includes('data-embed-block="h-setup"') && clean.includes('data-embed-heading="Einrichtung"') && clean.includes('data-embed-v="1"'));
  // Through the editor's schema and back (Yjs and undo use the same nodes).
  const json = htmlJson(clean);
  assertDocument(json);
  const node = json.content.find((n) => n.type === "pageEmbed");
  assert.ok(node?.attrs);
  assert.deepEqual({ pageId: node.attrs.pageId, sectionId: node.attrs.sectionId, heading: node.attrs.heading }, { pageId: handbook, sectionId: "h-setup", heading: "Einrichtung" });
  // The block's own id (block links) is another attribute.
  assert.ok(cleanHtml(jsonHtml(htmlJson(clean.replace("<div ", '<div data-block-id="own1" ')))).includes('data-block-id="own1"'));
  assert.ok(jsonHtml(json).includes(`data-page-embed="/#page=${handbook}"`));
  assert.ok(BLOCK_ID_TYPES.includes("pageEmbed"));
  // Anything else is cleaned: no page id, other elements, scripts in values.
  const bad = cleanHtml('<div data-page-embed="javascript:alert(1)"></div>');
  assert.ok(bad.includes("data-page-embed") && !bad.includes("javascript"), bad);
  assert.ok(!cleanHtml(`<span data-page-embed="/#page=${handbook}">x</span>`).includes("data-page-embed"));
  assert.ok(!cleanHtml(`<div data-page-embed="/#page=${handbook}" data-embed-block="a b<"></div>`).includes("data-embed-block"));
  assert.equal(embedPageId(`#page=${handbook.toUpperCase()}`), handbook);
});

test("![[Title]] and ![[Title#Heading]]: parsed, written and found", () => {
  assert.deepEqual(parseEmbedSyntax("![[Handbuch]]"), { title: "Handbuch", heading: "" });
  assert.deepEqual(parseEmbedSyntax(" ![[Ordner/Handbuch#Einrichtung#Details|Alias]] "), { title: "Handbuch", heading: "Details" });
  assert.equal(parseEmbedSyntax("![[Handbuch#^block]]"), null, "block embeds are no section");
  assert.equal(parseEmbedSyntax("Text ![[Handbuch]]"), null);
  assert.equal(parseEmbedSyntax("[[Handbuch]]"), null);
  assert.equal(embedSyntax("Handbuch", "Einrichtung"), "![[Handbuch#Einrichtung]]");
  assert.equal(embedSyntax("A [b] | c", ""), "![[A b c]]");
  const pages = [
    { id: "1", title: "handbuch", kind: "document" },
    { id: "2", title: "Handbuch", kind: "database" },
    { id: "3", title: "Handbuch", kind: "document" },
    { id: "4", title: "Alt", kind: "document", archived_at: "x" },
  ];
  assert.equal(findEmbedPage(pages, "Handbuch")?.id, "3", "exactly first, documents only");
  assert.equal(findEmbedPage(pages, "HANDBUCH")?.id, "1");
  assert.equal(findEmbedPage(pages, "Handbuch", "3")?.id, "1", "never the host");
  assert.equal(findEmbedPage(pages, "Alt"), null);
});

test("a section: the heading up to the next of the same or a higher level; by id, else by text", () => {
  const html = `<p>Vorwort</p><h2 data-block-id="a">Eins</h2><p>1</p><h3 data-block-id="b">Unter</h3><p>1.1</p><h2 data-block-id="c">Zwei</h2><p>2</p><h1>Ende</h1>`;
  const whole = embedSection(html)!;
  assert.equal(whole.section, null);
  assert.ok(whole.html.includes("Vorwort") && whole.html.includes("Ende"));
  const one = embedSection(html, { block: "a" })!;
  assert.equal(one.html, '<h2 data-block-id="a">Eins</h2><p>1</p><h3 data-block-id="b">Unter</h3><p>1.1</p>');
  assert.deepEqual(one.section, { id: "a", text: "Eins", level: 2 });
  assert.equal(embedSection(html, { block: "b" })!.html, '<h3 data-block-id="b">Unter</h3><p>1.1</p>');
  assert.equal(embedSection(html, { block: "c" })!.html, '<h2 data-block-id="c">Zwei</h2><p>2</p>', "a higher heading ends it");
  // The id gone (a heading made anew): its text, regardless of case and punctuation.
  assert.equal(embedSection(html, { block: "weg", heading: "zwei!" })!.section?.id, "c");
  assert.equal(embedSection(html, { heading: "Fehlt" }), null);
  assert.deepEqual(documentOutline(html).map((h) => [h.text, h.level]), [["Eins", 2], ["Unter", 3], ["Zwei", 2], ["Ende", 1]]);
  // The cap.
  const long = Array.from({ length: EMBED_MAX_BLOCKS + 20 }, (_, i) => `<p>${i}</p>`).join("");
  const capped = embedSection(long)!;
  assert.equal(capped.truncated, true);
  assert.equal(capped.html.split("<p>").length - 1, EMBED_MAX_BLOCKS);
});

test("the content for each reader with their own rights", async () => {
  const whole = await pageEmbed(ben, handbook);
  assert.equal(whole.state, "ok");
  assert.equal(whole.page?.title, "Handbuch");
  assert.ok(whole.html!.includes("Willkommen") && whole.html!.includes("Antworten"));
  const section = await pageEmbed(ben, handbook, { block: "h-setup", outline: true });
  assert.equal(section.section?.text, "Einrichtung");
  assert.ok(section.html!.includes("Tiefer") && !section.html!.includes("Antworten") && !section.html!.includes("Willkommen"));
  assert.deepEqual(section.outline!.map((h) => h.id), ["h-setup", "h-detail", "h-faq"]);
  assert.equal((await pageEmbed(ben, handbook, { block: "weg", heading: "Fragen" })).section?.id, "h-faq");
  assert.equal((await pageEmbed(ben, handbook, { heading: "Gibt es nicht" })).state, "section-missing");
  // A private space: Ben is told only that he has no access – no title, no content.
  assert.equal((await pageEmbed(anna, salaries)).state, "ok");
  assert.deepEqual(await pageEmbed(ben, salaries), { state: "denied" });
  // Outside the workspace not even that.
  assert.deepEqual(await pageEmbed(olga, handbook), { state: "missing" });
  assert.equal((await pageEmbed(ben, old)).state, "archived");
  assert.equal((await pageEmbed(ben, old)).html, undefined);
  assert.deepEqual(await pageEmbed(ben, gone), { state: "missing" });
  assert.deepEqual(await pageEmbed(ben, id()), { state: "missing" });
  assert.equal((await pageEmbed(ben, board)).state, "unsupported");
  const empty = await page("Leer");
  assert.equal((await pageEmbed(ben, empty)).state, "empty");
  // One answer per source and section within a request.
  const memo = new Map();
  await pageEmbed(ben, handbook, {}, memo);
  await sync(handbook, (await stored(handbook)).replace("Willkommen", "Hallo"));
  assert.ok((await pageEmbed(ben, handbook, {}, memo)).html!.includes("Willkommen"), "from the memo");
  assert.ok((await pageEmbed(ben, handbook)).html!.includes("Hallo"), "live: read anew");
});

test("exports show the content inline, at most two levels deep, and never loop", async () => {
  const a = await page("A"),
    b = await page("B"),
    c = await page("C"),
    d = await page("D");
  await sync(a, `<p>a</p>${embed(b)}`);
  await sync(b, `<p>b</p>${embed(c)}`);
  await sync(c, `<p>c</p>${embed(d)}`);
  await sync(d, `<p>d</p>${embed(a)}`);
  const out = await expandPageEmbeds(anna, a, await stored(a));
  assert.ok(!out.includes("data-page-embed"), out);
  assert.match(out, /<p>a<\/p><p><em>Eingebettet aus <a href="\/#page=[^"]+">B<\/a><\/em><\/p><p>b<\/p>/);
  assert.ok(out.includes("<p>c</p>"), "the second level");
  assert.ok(!out.includes("<p>d</p>"), "the third only as a link");
  assert.ok(out.includes(`href="/#page=${d}"`));
  // A page that embeds itself, directly or through another.
  await sync(host, `<p>Start</p>${embed(host)}${embed(salaries)}${embed(handbook, "h-faq", "Fragen")}`);
  const self = await expandPageEmbeds(ben, host, await stored(host));
  assert.match(self, /Bettet sich selbst ein/);
  assert.match(self, /Kein Zugriff/);
  assert.ok(!self.includes("Vertraulich"));
  assert.match(self, /Handbuch › Fragen/);
  assert.ok(self.includes("Antworten") && !self.includes("Einrichtung</h2>"));
  const loop = await expandPageEmbeds(anna, d, await stored(d));
  assert.ok(loop.includes("<p>a</p>") && loop.includes("<p>b</p>") && !loop.includes("<p>c</p>"));
  // Unexpanded (Word, Jira, Confluence fall back to a note).
  assert.match(documentXhtml(embed(handbook), { url: () => null, image: () => null }), /Eingebettete Seite \(nur in K-Note\)/);
});

test("Markdown: Obsidian's ![[Title#Section]], which the Obsidian import reads back", () => {
  const html = `<p>x</p>${embed(handbook, "h-setup", "Einrichtung")}${embed(salaries)}`;
  const md = htmlToMarkdown(html, {
    url: (u) => u,
    linked: () => null,
    embed: (pageId) => (pageId === handbook ? { title: "Handbuch" } : null),
  });
  assert.match(md, /^!\[\[Handbuch#Einrichtung\]\]$/m);
  assert.match(md, /\*Eingebettete Seite \(nur in K-Note\)\*/);
  assert.deepEqual(parseEmbedSyntax("![[Handbuch#Einrichtung]]"), { title: "Handbuch", heading: "Einrichtung" });
});

test("an embed counts as a link to its source (Linked from)", async () => {
  const source = await page("Quelle");
  const embedding = await page("Bettet ein");
  await sync(embedding, `<p>vorher</p>${embed(source)}`);
  const links = await textBacklinks(anna, { id: source, workspace_id: wid });
  assert.deepEqual(links.map((l) => l.id), [embedding]);
});

test("published pages and share links: only embeds of pages the link shares", async () => {
  const html = `${embed(handbook, "h-setup", "Einrichtung")}${embed(salaries, "x", "Gehälter 2027")}`;
  const out = await publishedHtml(html, "tok", [{ id: host }, { id: handbook }]);
  assert.ok(out.includes(`data-page-embed="/#page=${handbook}"`));
  assert.ok(!out.includes(salaries) && !out.includes("Gehälter 2027"), "neither the page nor its section is named");
  // Guests who edit keep the hidden embed through a placeholder.
  const hidden = new Map<string, string>();
  const forGuest = await publishedHtml(html, "tok", [{ id: handbook }], hidden);
  assert.ok(!forGuest.includes(salaries));
  assert.ok([...hidden.values()].includes(`/#page=${salaries}`) && [...hidden.values()].includes("Gehälter 2027"));
  assert.ok(forGuest.includes('data-page-embed="/share/tok/hidden/'));
});
