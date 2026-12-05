// Whiteboards (#891): Enter opens a text only where a double click does –
// not on locked or covered elements, not on images, pens, tables …
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { textEditable, whiteboardItemTypes, type WhiteboardItemType } from "../lib/whiteboard-model";

const board = readFileSync(join(import.meta.dirname, "..", "components/whiteboard/whiteboard.tsx"), "utf8");

test("only unlocked, uncovered elements with a text of their own open for editing", () => {
  const withText: WhiteboardItemType[] = ["sticky", "text", "shape", "frame", "connector"];
  for (const type of whiteboardItemTypes) assert.equal(textEditable({ type }), withText.includes(type), type);
  assert.equal(textEditable({ type: "sticky", locked: true }), false);
  assert.equal(textEditable({ type: "sticky", covered: true }), false);
  assert.equal(textEditable(undefined), false);
});

test("Enter and the double click use the same check", () => {
  const enter = board.slice(board.indexOf('if (e.key === "Enter" && selection.size === 1 && editable)'));
  assert.ok(enter.length < board.length, "the Enter handler");
  const handler = enter.slice(0, enter.indexOf("\n    }\n"));
  assert.match(handler, /if \(textEditable\(chosen\)\) setEditing\(chosen\.id\);/);
  assert.doesNotMatch(handler, /setEditing\(\[\.\.\.selection\]\[0\]\)/);
  assert.match(board, /if \(textEditable\(item\)\) \{\n\s*setSelection\(new Set\(\[item\.id\]\)\);/);
});
