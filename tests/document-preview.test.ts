// A document's stored text while the editor's code loads
// (modules/documents/ui/document-preview.tsx): the text, inert, in the editor's frame
// and classes; without text (a new page) the editor's shape as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DocumentLoading, DocumentPreviewContext, previewable } from "../modules/documents/ui/document-preview";

const render = (value: { html: string; editable: boolean } | null) =>
  renderToStaticMarkup(createElement(DocumentPreviewContext.Provider, { value }, createElement(DocumentLoading, { fallback: (editable: boolean) => createElement("div", { "data-skeleton": "document", "data-editable": String(editable) }) })));

test("the stored text shows, inert, where the editor will draw it", () => {
  const html = '<h2>Plan</h2><ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked" /><span></span></label><div><p>erledigt</p></div></li></ul>';
  const shown = render({ html, editable: true });
  assert.match(shown, /class="editor-wrapper document-preview"/);
  assert.match(shown, /role="status"/);
  assert.match(shown, /aria-busy="true"/);
  assert.match(shown, / inert=""/);
  // The gutter of an editable editor; no room for the toolbar, which K-Note hides by default.
  assert.doesNotMatch(shown, /class="sk-toolbar"/);
  assert.match(shown, /class="block-editor-surface relative min-w-\[0\] with-block-handles"/);
  assert.match(shown, /class="document-editor document-preview-text"/);
  // Not a ".ProseMirror": what looks for the editor's view never finds the copy.
  assert.doesNotMatch(shown, /ProseMirror|tiptap/);
  assert.ok(shown.includes(html), "the text as stored, task boxes included");
  // Read only: no toolbar, no gutter.
  const reading = render({ html, editable: false });
  assert.doesNotMatch(reading, /sk-toolbar/);
  assert.match(reading, /class="block-editor-surface relative min-w-\[0\]"/);
});

test("without text, or without a page that may show it, the editor's shape", () => {
  for (const value of [null, { html: "", editable: true }, { html: "<p></p>", editable: true }]) {
    const shown = render(value);
    assert.doesNotMatch(shown, /document-preview/);
    assert.match(shown, /data-skeleton="document"/);
  }
  assert.equal(previewable("<p></p>"), false);
  assert.equal(previewable("<p><br></p>"), false);
  assert.equal(previewable(undefined), false);
  assert.equal(previewable("<p>a</p>"), true);
  assert.equal(previewable('<img src="/api/files/x">'), true);
});
