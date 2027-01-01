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

// Both go through openItem, whose only way into the text is textEditable().
test("Enter and the double click open an element the same way", () => {
  const body = (start: string, end: string) => {
    const from = board.indexOf(start);
    assert.ok(from >= 0, start);
    return board.slice(from, board.indexOf(end, from));
  };
  assert.match(body('if (e.key === "Enter" && selection.size === 1)', "\n    }\n"), /openItem\(chosen\)/);
  assert.match(body("function onDoubleClick(", "\n  }\n"), /if \(item\) return openItem\(item, p\);/);
  const open = body("function openItem(", "\n  }\n");
  assert.match(open, /if \(textEditable\(item\)\) \{/);
  assert.equal(open.match(/setEditing\(/g)?.length, 1);
});
