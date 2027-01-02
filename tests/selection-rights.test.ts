// What may be done with several chosen records at once (lib/record-rights.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { selectionWritable } from "../lib/record-rights";

test("a selection over the pages of a large table: what is not loaded here does not count as read-only", () => {
  const editor = { editable: true };
  const rows = [{ id: "a", role: "editor" as const }, { id: "b", role: "viewer" as const }];
  assert.equal(selectionWritable(editor, ["a"], rows, false), true);
  assert.equal(selectionWritable(editor, ["a", "b"], rows, true), false);
  assert.equal(selectionWritable(editor, ["a", "elsewhere"], rows, true), true);
  assert.equal(selectionWritable(editor, ["elsewhere"], rows, true), true);
  assert.equal(selectionWritable(editor, ["gone"], rows, false), false);
  assert.equal(selectionWritable({ editable: false }, ["elsewhere"], rows, true), false);
  assert.equal(selectionWritable(editor, [], rows, true), false);
});
