// Confluence's knowledge-base macros (#807, modules/import-export/importers/confluence-macros.ts):
// the table of contents, children display, recently updated, status
// lozenges, excerpts and their includes, page properties and their report
// become Flowplan blocks instead of being dropped. The fixtures are
// storage-format strings built here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-confluence-macros-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { bootstrap } = await import("../modules/api/api");
const { writeZip } = await import("../modules/import-export/archive");
const { importFromSource, parseImport } = await import("../modules/import-export/importers");
const { pagePropertiesOf, reportLabel, statusHtml } = await import("../modules/import-export/importers/confluence-macros");
const { parseHtml, isElement } = await import("../modules/import-export/importers/html");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const owner: Identity = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Wiki");
const space = (await bootstrap(owner, wid)).spaces[0].id;

const cdata = (text: string) => `<![CDATA[${text.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
const page = (pid: number, title: string, parent?: number) =>
  `<object class="Page" package="com.atlassian.confluence.pages"><id name="id">${pid}</id><property name="title">${cdata(title)}</property>${
    parent ? `<property name="parent" class="Page" package="com.atlassian.confluence.pages"><id name="id">${parent}</id></property>` : ""
  }<property name="position">${pid}</property><property name="contentStatus">${cdata("current")}</property></object>`;
const body = (bid: number, pid: number, storage: string) =>
  `<object class="BodyContent" package="com.atlassian.confluence.core"><id name="id">${bid}</id><property name="body">${cdata(storage)}</property><property name="content" class="Page" package="com.atlassian.confluence.pages"><id name="id">${pid}</id></property></object>`;
const label = (lid: number, name: string) =>
  `<object class="Label" package="com.atlassian.confluence.labels"><id name="id">${lid}</id><property name="name">${cdata(name)}</property><property name="namespace">${cdata("global")}</property></object>`;
const labelling = (id: number, lid: number, pid: number) =>
  `<object class="Labelling" package="com.atlassian.confluence.labels"><id name="id">${id}</id><property name="label" class="Label"><id name="id">${lid}</id></property><property name="content" class="Page"><id name="id">${pid}</id></property></object>`;
const macro = (name: string, params: Record<string, string> = {}, inner = "") =>
  `<ac:structured-macro ac:name="${name}" ac:schema-version="1">${Object.entries(params)
    .map(([k, v]) => `<ac:parameter ac:name="${k}">${v}</ac:parameter>`)
    .join("")}${inner}</ac:structured-macro>`;
const status = (title: string, colour: string) => macro("status", { colour, title });
const include = (title: string) => macro("excerpt-include", { nopanel: "true", "": `<ac:link><ri:page ri:content-title="${title}" /></ac:link>` });

const entities = (objects: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><hibernate-generic datetime="2026-01-01 10:00:00"><object class="Space" package="com.atlassian.confluence.spaces"><id name="id">1</id><property name="name">${cdata("Handbuch")}</property></object>${objects.join("")}</hibernate-generic>`;
const zip = async (objects: string[]) => await writeZip(new Map([["entities.xml", Buffer.from(entities(objects))]]));

const SPACE = [
  page(10, "Start"),
  page(11, "Projekt A", 10),
  page(12, "Projekt B", 10),
  page(13, "Glossar", 10),
  body(
    100,
    10,
    macro("toc", { maxLevel: "2" }) +
      `<h1>Übersicht</h1><p>Stand: ${status("In Arbeit", "Yellow")} und ${status("Fertig", "Green")}</p>` +
      macro("children", { depth: "2", sort: "title" }) +
      macro("recently-updated", { max: "15", spaces: "@all" }) +
      macro("detailssummary", { cql: 'label = "projekt" and space = currentSpace()' }) +
      `<p>${include("Glossar")}</p>` +
      include("Fehlt") +
      macro("jira", { key: "X-1" }),
  ),
  body(
    101,
    11,
    macro("details", {}, `<ac:rich-text-body><table><tbody><tr><th>Verantwortlich</th><td><p>Ben</p></td></tr><tr><th>Status</th><td>${status("Aktiv", "Blue")}</td></tr></tbody></table></ac:rich-text-body>`) +
      "<p>Text A</p>",
  ),
  body(102, 12, macro("details", { hidden: "true" }, `<ac:rich-text-body><table><tbody><tr><th>Verantwortlich</th><td>Cem</td></tr></tbody></table></ac:rich-text-body>`)),
  body(103, 13, `<p>Vorher</p>${macro("excerpt", {}, "<ac:rich-text-body><p>Ein <strong>Begriff</strong> erklärt.</p></ac:rich-text-body>")}<p>Nachher</p>`),
  label(500, "projekt"),
  labelling(600, 500, 11),
  labelling(601, 500, 12),
];

test("the macros as blocks in the parsed tree, the dropped ones in the report", async () => {
  const tree = await parseImport("space.zip", await zip(SPACE));
  const start = tree.pages.find((p) => p.title === "Start")!;
  assert.match(start.html, /<div data-toc-block="2"><\/div>/);
  assert.match(start.html, /<span data-status-badge="yellow">In Arbeit<\/span> und <span data-status-badge="green">Fertig<\/span>/, "status lozenges stay in their paragraph");
  assert.match(start.html, /data-sub-pages="\{&quot;depth&quot;:2,&quot;sort&quot;:&quot;title&quot;\}"/);
  assert.match(start.html, /data-recent-pages="\{&quot;scope&quot;:&quot;workspace&quot;,&quot;limit&quot;:20,&quot;journal&quot;:false\}"/);
  // The report of page properties: a sub-page list with the label.
  assert.match(start.html, /data-sub-pages="\{&quot;depth&quot;:3,&quot;sort&quot;:&quot;tree&quot;,&quot;tag&quot;:&quot;projekt&quot;\}"/);
  assert.match(start.html, /data-synced-block="fp-import:\/\/page\/excerpt%3A13"/);
  assert.match(start.html, /Auszug aus „Fehlt“ \(nicht im Import\)/);
  assert.ok(tree.warnings.some((w) => /jira/.test(w)));
  assert.ok(!tree.warnings.some((w) => /toc|children|status|excerpt|details|recently/.test(w)));
  const report = tree.report!.entries;
  assert.ok(report.some((e) => e.kind === "block" && /jira/.test(e.detail) && e.page === "10"));
  assert.ok(report.some((e) => e.kind === "synced" && /Fehlt/.test(e.detail)));
  assert.ok(report.some((e) => e.kind === "other" && /projekt/.test(e.detail)));
  // The excerpt: a synced page below its page, shown where it stood.
  const excerpt = tree.pages.find((p) => p.key === "excerpt:13")!;
  assert.equal(excerpt.synced, true);
  assert.equal(excerpt.parent, "13");
  assert.match(excerpt.html, /<strong>Begriff<\/strong>/);
  assert.match(tree.pages.find((p) => p.title === "Glossar")!.html, /<p>Vorher<\/p><div data-synced-block="[^"]+"><\/div><p>Nachher<\/p>/);
  // Page properties and labels.
  const a = tree.pages.find((p) => p.title === "Projekt A")!;
  assert.deepEqual(a.properties, { Verantwortlich: "Ben", Status: "Aktiv" });
  assert.deepEqual(a.tags, ["projekt"]);
  assert.match(a.html, /<table>/, "the visible table stays");
  const b = tree.pages.find((p) => p.title === "Projekt B")!;
  assert.deepEqual(b.properties, { Verantwortlich: "Cem" });
  assert.doesNotMatch(b.html, /<table>/, "a hidden properties table stays hidden");
});

test("the import writes synced blocks across pages, tags, properties and the report", async () => {
  const result = await importFromSource(owner, wid, space, { name: "space.zip", bytes: await zip(SPACE) });
  assert.ok(result.report && result.report.total >= 3);
  const byTitle = async (title: string) => (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title=? AND deleted_at IS NULL", wid, title))!.id;
  const html = async (pid: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pid))!.html;
  const glossary = await byTitle("Glossar");
  const synced = (await one<{ id: string; synced: number; parent_id: string }>("SELECT id,synced,parent_id FROM pages WHERE workspace_id=? AND synced=1", wid))!;
  assert.equal(synced.parent_id, glossary);
  assert.match(await html(synced.id), /<strong>Begriff<\/strong>/);
  // The original and the include show the same synced page.
  assert.match(await html(glossary), new RegExp(`<div data-synced-block="${synced.id}"[^>]*>[^<]*</div>`));
  const start = await html(await byTitle("Start"));
  assert.match(start, new RegExp(`<div data-synced-block="${synced.id}"[^>]*>[^<]*</div>`));
  assert.match(start, /<span(?=[^>]* data-status-badge="green")[^>]* class="status-badge tag tag-colored opt-green"[^>]*>Fertig<\/span>/);
  assert.match(start, /<div(?=[^>]* data-toc-block="2")[^>]* class="page-list-block"[^>]*><\/div>/);
  const tags = await all<{ name: string }>("SELECT t.name FROM page_tag_links l JOIN page_tags t ON t.id=l.tag_id WHERE l.page_id=?", await byTitle("Projekt A"));
  assert.deepEqual(tags.map((t) => t.name), ["projekt"]);
  const values = await all<{ name: string; value: string }>(
    "SELECT d.name,v.value FROM page_property_values v JOIN page_property_defs d ON d.id=v.property_id WHERE v.page_id=? ORDER BY d.name",
    await byTitle("Projekt A"),
  );
  assert.deepEqual(values.map((v) => [v.name, JSON.parse(v.value)]), [["Status", "Aktiv"], ["Verantwortlich", "Ben"]]);
  // The report page names the macro left out.
  const report = await html(result.report!.pageId);
  assert.match(report, /Makro „jira“/);
});

test("database mode: an excerpt is copied where it is included", async () => {
  const objects = [page(20, "Quelle"), page(21, "Ziel"), body(200, 20, macro("excerpt", {}, "<ac:rich-text-body><p>Gemeinsam</p></ac:rich-text-body>")), body(201, 21, include("Quelle"))];
  const result = await importFromSource(owner, wid, space, { name: "db.zip", bytes: await zip(objects) }, { mode: "database" });
  const rows = await all<{ html: string }>("SELECT rd.html FROM row_documents rd JOIN rows r ON r.id=rd.row_id WHERE r.page_id=?", result.databaseId!);
  assert.equal(rows.length, 2, "no record for the excerpt");
  assert.ok(rows.every((r) => /<p>Gemeinsam<\/p>/.test(r.html) && !/data-synced-block/.test(r.html)));
});

test("helpers: status colours, report labels and property tables", () => {
  assert.equal(statusHtml("", "Red"), '<span data-status-badge="red">Red</span>');
  assert.equal(statusHtml("<b>x</b>", "unknown"), '<span data-status-badge="gray">&lt;b&gt;x&lt;/b&gt;</span>');
  assert.equal(reportLabel((n) => (n === "label" ? "alpha, beta" : "")), "alpha");
  assert.equal(reportLabel((n) => (n === "cql" ? 'space = "X" and label in ("gamma","delta")' : "")), "gamma");
  assert.equal(reportLabel(() => ""), "");
  // A row of headings over a row of values.
  const doc = parseHtml("<table><tr><th>Owner</th><th>Due</th></tr><tr><td>Dana</td><td>2026-12-24</td></tr></table>");
  assert.deepEqual(pagePropertiesOf(doc.children.filter(isElement).filter((c) => c.type === "tag")), { Owner: "Dana", Due: "2026-12-24" });
});
