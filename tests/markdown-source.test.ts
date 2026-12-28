import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-md-source-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState, stateHtml } = await import("../modules/document-model/document-server");
const { markdownSource } = await import("../modules/import-export/markdown");
const { markdownToHtml } = await import("../modules/import-export/markdown-import");
const Y = await import("yjs");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

const canonical = (html: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  return stateHtml(doc);
};
// Markdown and back, as the source view does it.
function roundTrip(html: string) {
  const source = markdownSource(canonical(html));
  const back = markdownToHtml(source.markdown, (href) => href, {
    source: true,
    blocks: (index) => source.blocks[index]?.html ?? null,
  });
  return { source, html: canonical(back) };
}
const board = "11111111-2222-4333-8444-555555555555",
  synced = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test("common blocks survive Markdown and back unchanged", () => {
  const html =
    "<h1>Titel</h1><h2>Teil</h2><h3>Unterteil</h3>" +
    "<p><strong>fett</strong> <em>kursiv</em> <s>weg</s> <u>unter</u> <code>code</code> <mark>markiert</mark> " +
    '<a href="https://example.test/x">Link</a> <a href="/#page=abc">Seite</a> H<sub>2</sub>O x<sup>2</sup> ' +
    '<span style="color: #e03131">rot</span> <mark data-color="#ffec99" style="background-color: #ffec99">gelb</mark> ' +
    '<span data-spoiler="">geheim</span> <span data-mention="u-1" class="mention">@Ann</span> <span data-math="a^2">a^2</span>' +
    '<sup data-footnote="Eine Fußnote"></sup></p>' +
    "<ul><li><p>eins</p><ul><li><p>tief</p></li></ul></li><li><p>zwei</p></li></ul>" +
    '<ol start="3"><li><p>drei</p></li><li><p>vier</p></li></ol>' +
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>erledigt</p></li><li data-type="taskItem" data-checked="false" data-due="2026-11-02"><p>offen</p></li></ul>' +
    "<blockquote><p>Zitat</p></blockquote>" +
    '<aside data-callout="warning"><p>Achtung</p></aside>' +
    '<pre><code class="language-ts">const a = 1;\n</code></pre>' +
    '<div data-math="x^2 + 1">x^2 + 1</div>' +
    '<div data-mermaid="graph TD&#10;A --&gt; B">graph</div>' +
    "<details><summary>Mehr</summary><div><p>Innen</p></div></details>" +
    "<table><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></table>" +
    '<img src="/api/files/11111111-1111-4111-8111-111111111111" alt="Bild">' +
    "<hr><p>Ende</p>";
  const before = canonical(html);
  const { source, html: after } = roundTrip(html);
  assert.equal(after, before);
  // All of it is real Markdown: no block had to be kept aside.
  assert.equal(source.blocks.length, 0);
  assert.match(source.markdown, /^# Titel\n\n## Teil/);
  assert.match(source.markdown, /- \[ \] offen 📅 2026-11-02/);
  assert.match(source.markdown, /```math\nx\^2 \+ 1\n```/);
  assert.match(source.markdown, /<details>\n<summary>Mehr<\/summary>/);
  assert.match(source.markdown, /\[\^1\]: Eine Fußnote/);
  // Stable: a second round gives the same text.
  assert.equal(roundTrip(after).source.markdown, source.markdown);
});

test("blocks without Markdown form become markers and come back unchanged", () => {
  const html =
    "<p>Vorher</p>" +
    `<div data-linked-database="db-view-1" data-linked-source="src-1" data-linked-views="[{&quot;id&quot;:&quot;v&quot;}]" data-linked-version="1"></div>` +
    `<div data-synced-block="${synced}"></div>` +
    `<div data-whiteboard="${board}" data-whiteboard-height="420"></div>` +
    '<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" style="width: 50%"></iframe>' +
    '<div data-columns="true"><div data-column="true"><p>links</p></div><div data-column="true"><p>rechts<sup data-footnote="in Spalte"></sup></p></div></div>' +
    "<table><tr><td colspan=\"2\"><p>verbunden</p></td></tr><tr><td><p>a</p></td><td><p>b</p></td></tr></table>" +
    "<p>Nachher</p>";
  const before = canonical(html);
  const { source, html: after } = roundTrip(html);
  assert.equal(after, before);
  assert.deepEqual(
    source.blocks.map((block) => block.label),
    ["Verknüpfte Datenbank", "Synchronisierter Block", "Whiteboard", "Medium", "Spalten", "Tabelle"],
  );
  assert.match(source.markdown, /^Vorher\n\n<!-- flowplan:block 0 Verknüpfte Datenbank -->\n\n<!-- flowplan:block 1 /);
  // Moved markers move their blocks.
  const moved = source.markdown.replace("<!-- flowplan:block 2 Whiteboard -->\n\n", "").replace("Nachher", "Nachher\n\n<!-- flowplan:block 2 Whiteboard -->");
  const html2 = canonical(markdownToHtml(moved, (h) => h, { source: true, blocks: (i) => source.blocks[i]?.html ?? null }));
  assert.match(html2, new RegExp(`<p>Nachher</p><div data-whiteboard="${board}"`));
});

test("what Markdown cannot hold is named before applying", () => {
  const { source } = roundTrip('<p style="text-align: center" dir="rtl" data-indent="2">مرحبا</p>');
  assert.deepEqual(source.lossy.sort(), ["Ausrichtung", "Einzug", "Textrichtung"]);
});

// Document → Markdown → document keeps the content as it was.
const same = (html: string) => {
  const before = canonical(html);
  const { source, html: after } = roundTrip(html);
  assert.equal(after, before, `Markdown was ${JSON.stringify(source.markdown)}`);
  return source.markdown;
};
const imported = (markdown: string) => canonical(markdownToHtml(markdown, (href) => href));
const task = (checked: boolean, body: string) =>
  `<li data-type="taskItem" data-checked="${checked}"><p>${body}</p></li>`;

test("nested task lists come in as nested task lists and go out as Markdown lists", () => {
  // Import: the subtask keeps its checkbox, the later task stays in the list.
  assert.equal(
    imported("- [x] a\n  - [ ] b\n- [ ] d"),
    canonical(`<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>a</p><ul data-type="taskList">${task(false, "b")}</ul></li>${task(false, "d")}</ul>`),
  );
  assert.equal(
    imported("- [ ] buy\n  - milk\n- [ ] call"),
    canonical(`<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>buy</p><ul><li><p>milk</p></li></ul></li>${task(false, "call")}</ul>`),
  );
  // Export: continuation lines are indented to the item's content, not
  // past it (which would make an indented code block).
  const markdown = same(
    `<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>a</p><p>more</p><ul data-type="taskList">${task(false, "b")}</ul></li>${task(false, "c")}</ul>`,
  );
  assert.equal(markdown, "- [x] a\n  \n  more\n  \n  - [ ] b\n- [ ] c\n");
});

test("an empty task stays an empty task", () => {
  same(`<ul data-type="taskList">${task(false, "a")}${task(false, "")}${task(true, "")}</ul>`);
  assert.equal(imported("- [ ] a\n- [ ] \n- [x] c"), canonical(`<ul data-type="taskList">${task(false, "a")}${task(false, "")}${task(true, "c")}</ul>`));
  // Brackets written as text stay text.
  same("<ul><li><p>[ ]</p></li><li><p>[x] nor this</p></li></ul>");
});

test("text ending in ' ^word' is text, not a block id", () => {
  same("<p>Press ctrl ^C</p><p>2 ^3 equals 8</p><p>first</p><p>^abc</p><h2>Power ^2</h2><ul><li><p>item ^x</p></li></ul>");
  // Block ids the export writes still come back.
  const marked = canonical('<p data-block-id="abc">Linked ^C</p>');
  const markdown = markdownSource(marked, (blockId) => blockId === "abc").markdown;
  assert.equal(markdown, "Linked \\^C ^abc\n");
  assert.equal(canonical(markdownToHtml(markdown, (href) => href, { source: true })), marked);
});

test("inline code and formulas in table cells stay code and formulas", () => {
  const markdown = same('<table><tr><th><p>A</p></th></tr><tr><td><p><code>x|y</code> and <span data-math="a^2">a^2</span></p></td></tr></table>');
  assert.match(markdown, /`x\\\|y` and \$`a\^2`\$/);
});

test("bold and italic ending in punctuation before a letter keep their formatting", () => {
  same("<p><strong>Note:</strong>text and <strong>(a)</strong>b and <em>x.</em>y and a<em>(b)</em></p><p><strong><em>both:</em></strong>c</p>");
  // Where Markdown can hold it, the export stays Markdown.
  assert.equal(same("<p><strong>Note:</strong> text <em>a</em>b</p>"), "**Note:** text *a*b\n");
});

test("bare web addresses stay plain text without backslashes", () => {
  same("<p>see https://example.test/a_b_c and www.example.com and a@b.co</p>");
  same('<p><a href="https://example.test/a_b">https://example.test/a_b</a></p>');
});

test("images do not get an empty paragraph before them", () => {
  assert.equal(
    imported("text\n\n![a](https://e.test/a.png)\n\nmore"),
    canonical('<p>text</p><img src="https://e.test/a.png" alt="a"><p>more</p>'),
  );
  same('<p>text</p><img src="/api/files/11111111-1111-4111-8111-111111111111" alt=""><p>more</p>');
});

test("headings ending in '#' and tables without a header row survive", () => {
  same("<h2>Ticket #</h2><h2>foo ##</h2><h3>#</h3>");
  same("<table><tr><td><p>a</p></td><td><p></p></td></tr><tr><td><p></p></td><td><p>d</p></td></tr></table>");
  same("<table><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></table>");
});

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  reader = await user("reader");
const wid = await createWorkspace(owner.id, "Source");
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const boot = await bootstrap(owner, wid);
const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "document", title: "Quelltext" })).id;
const seed = async (html: string) => await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);

function assertReply<S extends z.ZodObject>(result: Awaited<ReturnType<typeof command>>, schema: S): asserts result is z.input<S> {
  schema.parse(result);
}

test("the commands: reading for readers, applying for editors, a version first, missing markers reported", async () => {
  const html = canonical(`<p>Hallo</p><div data-synced-block="${synced}"></div><p>Welt</p>`);
  await seed(html);
  // Readers get the text, but cannot apply it.
  const read = await command(reader, { action: "document.markdown", pageId, html });
  assertReply(read, z.object({ markdown: z.string(), blocks: z.array(z.object({ html: z.string() })) }));
  assert.match(read.markdown, /^Hallo\n\n<!-- flowplan:block 0 Synchronisierter Block -->\n\nWelt\n$/);
  const blocks = read.blocks.map((block) => block.html);
  await assert.rejects(
    async () => await command(reader, { action: "document.markdown.apply", pageId, markdown: "x", blocks }),
    /Keine Berechtigung/,
  );
  // Without the marker: the check names the block and keeps no version.
  const versions = async () => (await all("SELECT id FROM snapshots WHERE page_id=?", pageId)).length;
  const count = await versions();
  const applied = z.object({ html: z.string(), missing: z.array(z.number()) });
  const check = await command(owner, { action: "document.markdown.apply", pageId, markdown: "Hallo\n\nWelt", blocks, check: true });
  assertReply(check, applied);
  assert.deepEqual(check.missing, [0]);
  assert.equal(await versions(), count);
  // Applying keeps the current state as a version and returns the new content.
  const done = await command(owner, { action: "document.markdown.apply", pageId, markdown: "# Hallo\n\n<!-- flowplan:block 0 -->\n\nWelt", blocks });
  assertReply(done, applied);
  assert.deepEqual(done.missing, []);
  assert.match(done.html, new RegExp(`^<h1>Hallo</h1>\\n?<div data-synced-block="${synced}"`));
  assert.equal(await versions(), count + 1);
  assert.equal((await one<{ html: string }>("SELECT html FROM snapshots WHERE page_id=? ORDER BY created_at DESC, seq DESC", pageId))?.html, html);
  // A copied marker does not copy the block.
  const twice = await command(owner, { action: "document.markdown.apply", pageId, markdown: "<!-- flowplan:block 0 -->\n\n<!-- flowplan:block 0 -->", blocks, check: true });
  assertReply(twice, applied);
  assert.equal((twice.html.match(/data-synced-block/g) || []).length, 1);
  // Locked pages refuse.
  await command(owner, { action: "page.update", pageId, patch: { locked: true } });
  await assert.rejects(async () => await command(owner, { action: "document.markdown.apply", pageId, markdown: "x", blocks: [] }), /schreibgeschützt/);
  await command(owner, { action: "page.update", pageId, patch: { locked: false } });
});

test("bold, italic, struck and linked inline code keep both marks through Markdown import and export (#241)", async () => {
  const { htmlToMarkdown } = await import("../modules/import-export/markdown");
  const { documentSchema } = await import("../modules/document-model/document-schema");
  const { htmlJson } = await import("../modules/document-model/document-server");
  const markdown = "a **`fett`** b *`kursiv`* c ~~`weg`~~ d [`verlinkt`](https://example.test/x)";
  const html = canonical(markdownToHtml(markdown, (href) => href));
  assert.match(html, /<strong><code>fett<\/code><\/strong>/);
  assert.match(html, /<em><code>kursiv<\/code><\/em>/);
  assert.match(html, /<s><code>weg<\/code><\/s>/);
  assert.match(html, /<a [^>]*href="https:\/\/example.test\/x"[^>]*><code>verlinkt<\/code><\/a>/);
  // The schema lets code stand together with other marks.
  const doc = documentSchema().nodeFromJSON(htmlJson(html));
  const marks: string[][] = [];
  doc.descendants((node) => {
    if (node.isText && node.marks.some((m) => m.type.name === "code")) marks.push(node.marks.map((m) => m.type.name).sort());
  });
  assert.deepEqual(marks, [["bold", "code"], ["code", "italic"], ["code", "strike"], ["code", "link"]]);
  // And back: the same Markdown.
  const back = htmlToMarkdown(html, { url: (url: string) => url, linked: () => null });
  assert.equal(back.trim(), "a **`fett`** b *`kursiv`* c ~~`weg`~~ d [`verlinkt`](<https://example.test/x>)");
  assert.equal(canonical(markdownToHtml(back, (href) => href)), html);
});

test("imported toggles get a block id of their own; the source view's round trip adds none (#230)", async () => {
  const { withToggleIds } = await import("../modules/document-model/block-ids");
  const html = markdownToHtml("<details>\n<summary>Mehr</summary>\n\nInnen\n\n</details>\n\n<details>\n<summary>Zwei</summary>\n\nB\n\n</details>\n", (href) => href);
  const ids = [...html.matchAll(/<details data-block-id="([a-z0-9]{8})">/g)].map((m) => m[1]);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  // Kept by the document.
  assert.match(canonical(html), new RegExp(`<details[^>]*data-block-id="${ids[0]}"`));
  // A toggle that has one keeps it; other blocks get none.
  assert.equal(withToggleIds('<details data-block-id="keep-me"><summary>A</summary></details>'), '<details data-block-id="keep-me"><summary>A</summary></details>');
  assert.equal(withToggleIds("<p>details</p>"), "<p>details</p>");
  assert.doesNotMatch(markdownToHtml("<details>\n<summary>Mehr</summary>\n\nInnen\n\n</details>\n", (href) => href, { source: true }), /data-block-id/);
});
