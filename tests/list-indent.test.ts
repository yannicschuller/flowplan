// An indented list (lib/list-indent.ts) keeps its indent wherever the
// document goes, as an indented paragraph does: the shared Yjs document,
// the sanitizer of published and pasted HTML, the HTML export; Markdown
// names it among what it cannot hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-list-indent-"));
const { cleanHtml, htmlState, stateHtml } = await import("../lib/document-server");
const { markdownSource } = await import("../lib/markdown");
const { documentXhtml } = await import("../lib/export-xhtml");

const LISTS =
  '<ul data-indent="1"><li><p>bullet</p></li></ul>' +
  '<ol data-indent="2"><li><p>number</p></li></ol>' +
  '<ul data-type="taskList" data-indent="3"><li data-type="taskItem" data-checked="false"><p>task</p></li></ul>';

const canonical = (html: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  return stateHtml(doc);
};

test("the shared document and the sanitizer keep a list's indent", () => {
  const html = canonical(LISTS);
  assert.match(html, /<ul data-indent="1"><li><p>bullet/);
  assert.match(html, /<ol data-indent="2"><li><p>number/);
  assert.match(html, /<ul data-indent="3" data-type="taskList">/);
  assert.match(cleanHtml(LISTS), /<ul data-indent="1">[\s\S]*<ol data-indent="2">[\s\S]*data-indent="3"/);
  // Out of range: at most the deepest indent, nothing for nonsense.
  assert.match(canonical('<ul data-indent="12"><li><p>x</p></li></ul>'), /<ul data-indent="8">/);
  assert.match(canonical('<ul data-indent="x"><li><p>x</p></li></ul>'), /<ul><li>/);
});

test("a list inside an item or a cell takes no indent of its own", () => {
  assert.doesNotMatch(canonical('<ul><li><p>outer</p><ul data-indent="2"><li><p>inner</p></li></ul></li></ul>'), /data-indent/);
  assert.doesNotMatch(
    canonical('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>t</p><ul data-type="taskList" data-indent="2"><li data-type="taskItem" data-checked="false"><p>sub</p></li></ul></li></ul>'),
    /data-indent/,
  );
  assert.doesNotMatch(canonical('<table><tbody><tr><td><ul data-indent="2"><li><p>in a cell</p></li></ul></td></tr></tbody></table>'), /data-indent/);
});

test("the HTML export indents the list as it indents a paragraph", () => {
  const xhtml = documentXhtml(LISTS + '<p data-indent="1">text</p>', { url: (u) => u, image: () => null });
  assert.match(xhtml, /<ul style="margin-left:2em">/);
  assert.match(xhtml, /<ol style="margin-left:4em">/);
  assert.match(xhtml, /<ul class="task-list" style="margin-left:6em">/);
  assert.match(xhtml, /<p style="margin-left:2em">text/);
});

test("Markdown names the indent it loses, the list itself stays", () => {
  const source = markdownSource(canonical(LISTS));
  assert.ok(source.lossy.includes("Einzug"));
  assert.match(source.markdown, /^- bullet$/m);
  assert.match(source.markdown, /^1\. number$/m);
  assert.match(source.markdown, /^- \[ \] task$/m);
});
