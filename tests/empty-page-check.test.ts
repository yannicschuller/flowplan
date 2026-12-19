import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDocumentHtml } from "../modules/document-model/empty-document";

test("an empty document: only empty paragraphs", () => {
  assert.equal(emptyDocumentHtml(""), true);
  assert.equal(emptyDocumentHtml("<p></p>"), true);
  assert.equal(emptyDocumentHtml('<p class="x"><br></p>\n<p>&nbsp;</p>'), true);
  assert.equal(emptyDocumentHtml("<p>Hallo</p>"), false);
  assert.equal(emptyDocumentHtml('<p></p><img src="/api/files/a">'), false);
  assert.equal(emptyDocumentHtml("<hr>"), false);
});
