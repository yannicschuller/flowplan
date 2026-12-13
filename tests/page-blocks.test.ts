// Knowledge-base blocks (#807): table of contents, sub-pages, recently
// updated and the inline status badge – their stored form, the lists for
// whoever reads the page (permissions, archive, journal days, tags) and
// the exports' static snapshot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RecentConfig, SubPagesConfig } from "../modules/document-model/page-blocks";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-blocks-"));
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { cleanHtml, htmlJson, jsonHtml } = await import("../modules/document-model/document-server");
const { pageList, expandPageBlocks, tocHtml } = await import("../modules/document-model/page-blocks-server");
const { subPagesConfig, recentConfig, tocLevel, statusColor } = await import("../modules/document-model/page-blocks");
const { htmlToMarkdown } = await import("../modules/import-export/markdown");
const { documentXhtml } = await import("../modules/import-export/export-xhtml");
const { documentConfluence } = await import("../modules/import-export/export-confluence");
const { documentJira } = await import("../modules/import-export/export-jira");
const { buildDocx } = await import("../modules/import-export/export-docx");
const { readExportZip } = await import("./helpers/read-export-zip");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna"),
  ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Wiki");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(user: Identity, body: Input) => await command(user, body);
const page = async (title: string, parentId?: string, user = anna, spaceId = space) =>
  createdResult(await act(user, { action: "page.create", workspaceId: wid, spaceId, title, kind: "document", ...(!!parentId && { parentId }) })).id;
const touch = async (pid: string, at: string) => await run("UPDATE pages SET updated_at=? WHERE id=?", at, pid);

const handbook = await page("Handbuch");
const zeta = await page("Zeta", handbook);
const alpha = await page("Alpha", handbook);
const deep = await page("Tief", alpha);
const deeper = await page("Tiefer", deep);
const old = await page("Alt", handbook);
await touch(zeta, "2026-11-01 10:00:00");
await touch(alpha, "2026-11-03 10:00:00");
await touch(old, "2026-11-02 10:00:00");
await act(anna, { action: "page.archive", pageId: old });

test("settings are cleaned to what the blocks know", () => {
  assert.deepEqual(subPagesConfig('{"depth":9,"sort":"x","tag":"  a  "}'), { depth: 1, sort: "tree", tag: "a" });
  assert.deepEqual(recentConfig("nonsense"), { scope: "space", limit: 10, journal: false });
  assert.equal(tocLevel("7"), 3);
  assert.equal(statusColor("teal"), "teal");
  assert.equal(statusColor("javascript"), "gray");
  const html = cleanHtml(
    '<div data-sub-pages=\'{"depth":2,"evil":"<x>"}\' onclick="x"></div><p><span data-status-badge="nope" style="color:red">Neu</span></p><p data-recent-pages="{}">x</p>',
  );
  assert.equal(html, '<div data-sub-pages="{&quot;depth&quot;:2,&quot;sort&quot;:&quot;tree&quot;}" class="page-list-block"></div><p><span data-status-badge="gray" class="status-badge tag tag-colored opt-gray">Neu</span></p><p>x</p>');
});

test("the blocks survive the document schema (editor state and back)", () => {
  const html =
    '<div data-toc-block="2"></div><p>Stand: <span data-status-badge="green">Fertig</span> heute</p><div data-sub-pages="{&quot;depth&quot;:3,&quot;sort&quot;:&quot;title&quot;,&quot;tag&quot;:&quot;x&quot;}"></div><div data-recent-pages="{&quot;scope&quot;:&quot;workspace&quot;,&quot;limit&quot;:5,&quot;journal&quot;:true}"></div>';
  const back = jsonHtml(htmlJson(cleanHtml(html)));
  assert.match(back, /<div data-toc-block="2" class="page-list-block"><\/div>/);
  assert.match(back, /<span data-status-badge="green" class="status-badge tag tag-colored opt-green">Fertig<\/span> heute/);
  assert.match(back, /data-sub-pages="\{&quot;depth&quot;:3,&quot;sort&quot;:&quot;title&quot;,&quot;tag&quot;:&quot;x&quot;\}"/);
  assert.match(back, /data-recent-pages="\{&quot;scope&quot;:&quot;workspace&quot;,&quot;limit&quot;:5,&quot;journal&quot;:true\}"/);
});

test("sub-pages: depth, sort, archived pages left out, tag filter", async () => {
  const list = async (config: Partial<SubPagesConfig>, user = anna) =>
    (await pageList(user, { page: handbook, kind: "sub-pages", config: JSON.stringify(config) })).items.map((i) => `${i.depth}:${i.title}`);
  assert.deepEqual(await list({}), ["0:Zeta", "0:Alpha"], "tree order, archived page left out");
  assert.deepEqual(await list({ sort: "title" }), ["0:Alpha", "0:Zeta"]);
  assert.deepEqual(await list({ sort: "updated" }), ["0:Alpha", "0:Zeta"]);
  assert.deepEqual(await list({ depth: 2, sort: "title" }), ["0:Alpha", "1:Tief", "0:Zeta"]);
  assert.deepEqual(await list({ depth: 3, sort: "title" }), ["0:Alpha", "1:Tief", "2:Tiefer", "0:Zeta"]);
  // Only pages with the tag, as one flat list (a page properties report).
  const tag = id();
  await run("INSERT INTO page_tags(id,workspace_id,name,created_at) VALUES(?,?,?,?)", tag, wid, "projekt", Date.now());
  await run("INSERT INTO page_tag_links(page_id,tag_id) VALUES(?,?)", deeper, tag);
  assert.deepEqual(await list({ depth: 3, tag: "Projekt" }), ["0:Tiefer"]);
  assert.deepEqual(await list({ depth: 1, tag: "projekt" }), [], "deeper than the depth");
});

test("permissions: the reader sees only what they may open", async () => {
  // A private space of Anna's: its pages never show for Ben.
  const own = createdResult(await act(anna, { action: "space.create", workspaceId: wid, name: "Privat", private: true })).id;
  const secret = await page("Geheim", undefined, anna, own);
  const hostInPrivate = await page("Notizen", undefined, anna, own);
  await touch(secret, "2030-01-01 00:00:00");
  const recentFor = async (user: Identity, host: string, config: Partial<RecentConfig>) =>
    (await pageList(user, { page: host, kind: "recent", config: JSON.stringify(config) })).items;
  assert.equal((await recentFor(anna, handbook, { scope: "workspace" }))[0].title, "Geheim");
  assert.ok(!(await recentFor(ben, handbook, { scope: "workspace" })).some((i) => i.title === "Geheim"));
  // Ben cannot read a block on a page he may not open.
  await assert.rejects(async () => await pageList(ben, { page: hostInPrivate, kind: "sub-pages" }), /Berechtigung|nicht gefunden|Not found/i);
});

test("recently updated: newest first, with the editor, without the page itself, archived or journal days", async () => {
  await run("INSERT INTO page_edits(page_id,user_id,at) VALUES(?,?,?)", zeta, ben.id, Date.now());
  await touch(zeta, "2031-01-01 00:00:00");
  const journal = createdResult(await act(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Journal", kind: "journal" })).id;
  const day = await page("2031-02-02", journal);
  await run("UPDATE pages SET journal_date='2031-02-02',updated_at='2032-01-01 00:00:00' WHERE id=?", day);
  const items = (await pageList(anna, { page: handbook, kind: "recent", config: '{"limit":5}' })).items;
  assert.equal(items.length, 5);
  assert.equal(items[0].title, "Zeta");
  assert.equal(items[0].editor, "Ben");
  assert.ok(!items.some((i) => i.id === handbook || i.id === old || i.id === day));
  const withDays = (await pageList(anna, { page: handbook, kind: "recent", config: '{"limit":5,"journal":true}' })).items;
  assert.equal(withDays[0].id, day);
});

test("exports: a static snapshot of the lists, the badge as bold coloured text", async () => {
  const html =
    '<h1>Einleitung</h1><div data-toc-block="2"></div><h2>Teil A</h2><h3>Nicht im Verzeichnis</h3><p>Status: <span data-status-badge="green">Fertig</span></p><div data-sub-pages="{&quot;depth&quot;:2}"></div><div data-recent-pages="{&quot;limit&quot;:5}"></div>';
  const host = (await one<Page>("SELECT * FROM pages WHERE id=?", handbook))!;
  const expanded = await expandPageBlocks(anna, host, html);
  assert.match(expanded, /<ul><li><p>Einleitung<\/p><ul><li><p>Teil A<\/p><\/li><\/ul><\/li><\/ul>/);
  assert.doesNotMatch(expanded, /Nicht im Verzeichnis<\/p>/);
  assert.match(expanded, new RegExp(`<li><p><a href="/#page=${alpha}">Alpha</a></p><ul><li><p><a href="/#page=${deep}">Tief</a></p></li></ul></li>`));
  assert.match(expanded, /Zeta<\/a> – Ben · 2031-01-01/);
  assert.equal(tocHtml("<p>x</p>", 3), "");
  const context = { url: (u: string) => u, linked: () => null };
  const markdown = htmlToMarkdown(expanded, context);
  assert.match(markdown, /\*\*\[Fertig\]\*\*/);
  assert.match(markdown, /- \[Alpha\]\(/);
  // Not expanded (backups, Git): a note, the badge kept in the source view.
  assert.match(htmlToMarkdown(html, context), /\*Unterseiten \(nur in K-Note\)\*/);
  const source = { blocks: [], lossy: new Set<string>() };
  assert.match(htmlToMarkdown(html, context, { source }), /<span data-status-badge="green"[^>]*>Fertig<\/span>/);
  const xhtml = documentXhtml(html, { url: (u) => u, image: () => null });
  assert.match(xhtml, /<strong class="status-badge" style="color:#235a39">Fertig<\/strong>/);
  assert.match(xhtml, /Unterseiten \(nur in K-Note\)/);
  const bytes = await buildDocx({ title: "T", sections: [{ title: "T", html }], file: () => null, url: (raw) => raw });
  const docx = (await readExportZip(bytes)).get("word/document.xml")!.toString("utf8");
  assert.match(docx, /w:color w:val="235A39"|w:color="235A39"|235a39/i);
  assert.match(docx, /Fertig/);
  // Confluence gets its own macros back, Jira coloured text.
  const confluence = documentConfluence(html, { url: (u) => u, image: () => null, linked: () => null });
  assert.match(confluence, /<ac:structured-macro ac:name="toc"><ac:parameter ac:name="maxLevel">2<\/ac:parameter><\/ac:structured-macro>/);
  assert.match(confluence, /ac:name="children"><ac:parameter ac:name="depth">2<\/ac:parameter>/);
  assert.match(confluence, /ac:name="recently-updated"><ac:parameter ac:name="max">5<\/ac:parameter>/);
  assert.match(confluence, /ac:name="status"><ac:parameter ac:name="colour">Green<\/ac:parameter><ac:parameter ac:name="title">Fertig<\/ac:parameter>/);
  assert.match(documentJira(html, { url: (u) => u, image: () => null, linked: () => null }), /\{color:#235a39\}\*Fertig\*\{color\}/);
});
