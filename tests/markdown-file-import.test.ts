// A Markdown file imported as a page (#1636): numbered lists, tasks, tables
// and nested lists arrive as such, not line by line; only web targets stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { importedDocument } from "../modules/import-export/document-import";
import { markdownHtml } from "../modules/document-model/markdown-import";

test("numbered lists, tasks, tables and nesting survive the import", () => {
  const { html } = importedDocument("markdown", ["# Plan", "", "1. eins", "2. zwei", "3. drei", "", "- [ ] offen", "- [x] fertig", "", "| A | B |", "| - | - |", "| 1 | 2 |", "", "- oben", "  - unten"].join("\r\n"));
  assert.equal(html.match(/<ol/g)?.length, 1);
  assert.match(html, /<ol[^>]*>.*eins.*zwei.*drei.*<\/ol>/s);
  assert.equal(html.match(/data-type="taskItem"/g)?.length, 2);
  assert.match(html, /data-checked="true"/);
  assert.match(html, /<table/);
  assert.doesNotMatch(html, /\[ \]|\| A/);
  assert.match(html, /<ul[^>]*><li[^>]*>.*oben.*<ul/s);
});

test("links and pictures: web addresses only", () => {
  const { html } = importedDocument("markdown", "[a](https://example.test/a) [b](javascript:alert(1)) [c](notes.md)");
  assert.match(html, /href="https:\/\/example\.test\/a"/);
  assert.doesNotMatch(html, /javascript:|notes\.md"/);
});

test("a line without end stays text, pictures written into the text do not count, code blocks stay whole", () => {
  const long = "**a".repeat(10_000);
  const html = markdownHtml(`- one\n\n${long}\n\n1. two <b>`);
  assert.match(html, /^<ul/);
  assert.ok(html.includes(`<p>${long}</p>`));
  assert.match(html, /<ol[\s\S]*two/);
  assert.match(markdownHtml(`${"<b>".repeat(10_000)}`), /^<p>&lt;b&gt;/);
  const picture = markdownHtml(`# Notes\n\n**bold** ![shot](data:image/png;base64,${"A".repeat(50_000)}) end`);
  assert.match(picture, /<strong>bold<\/strong>/);
  assert.doesNotMatch(picture, /AAAA|data:/);
  const code = markdownHtml(`\`\`\`\n${"x*".repeat(15_000)}\n\`\`\`\n\nafter`);
  assert.match(code, /<pre[\s\S]*x\*x\*[\s\S]*<\/pre>\s*<p>after/);
});

test("spacing lines make no empty paragraphs (#1683)", () => {
  const { html } = importedDocument("markdown", "Eins\n\n\n\n&nbsp;\n\n<br>\n\n<br/>&nbsp;\n\nZwei  \nDrei\n\n```\na\n\n&nbsp;\n<br>\n```\n\n| A | B |\n| - | - |\n| &nbsp; | 2 |\n");
  assert.equal(html.match(/<p>(?:\s|<br ?\/?>)*<\/p>/g)?.length ?? 0, html.match(/<td[^>]*><p>\s*<\/p>/g)?.length ?? 0);
  assert.match(html, /<p>Zwei<br ?\/?>Drei<\/p>/);
  assert.match(html, /<code[^>]*>a\n\n&amp;nbsp;\n&lt;br&gt;/);
  assert.match(html, /<table/);
});

test("frontmatter that stays in the text is a code block, not a heading (#1683)", () => {
  const { html } = importedDocument("markdown", "---\ntitle: Test\nauthor: `AI`\n---\n# Plan\n\nText\n");
  assert.match(html, /^<pre[^>]*><code class="language-yaml">title: Test\nauthor: `AI`\n?<\/code><\/pre><h1>Plan<\/h1>/);
  // Two rules around a text are no frontmatter.
  assert.match(importedDocument("markdown", "---\n\nText\n\n---\n").html, /^<hr ?\/?><p>Text<\/p><hr ?\/?>$/);
});
