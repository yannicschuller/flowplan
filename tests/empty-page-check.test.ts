import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDocumentHtml, pageStillEmpty } from "../modules/app-shell/ui/new-page/empty-page-check";

test("an empty page: only empty paragraphs, and no sub-page that is not in the trash", () => {
  assert.equal(emptyDocumentHtml(""), true);
  assert.equal(emptyDocumentHtml("<p></p>"), true);
  assert.equal(emptyDocumentHtml('<p class="x"><br></p>\n<p>&nbsp;</p>'), true);
  assert.equal(emptyDocumentHtml("<p>Hallo</p>"), false);
  assert.equal(emptyDocumentHtml('<p></p><img src="/api/files/a">'), false);
  assert.equal(emptyDocumentHtml("<hr>"), false);
  const pages = [{ id: "a", parent_id: null }, { id: "b", parent_id: "a", deleted_at: "2026-12-19 10:00:00" }];
  assert.equal(pageStillEmpty("<p></p>", pages, "a"), true);
  assert.equal(pageStillEmpty("<p></p>", [...pages, { id: "c", parent_id: "a", deleted_at: null }], "a"), false);
  assert.equal(pageStillEmpty("<p>Text</p>", pages, "a"), false);
});
