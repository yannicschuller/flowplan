// "- [ ] " typed as in Markdown (lib/task-shortcut.ts): "- " makes a bullet,
// "[ ] " turns it into a task; undo and Backspace bring the typed text back.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { caretIn, closeWindow, editorOf, positionOf, press, typeText, type TestEditor } from "./helpers/document-editor";

after(closeWindow);

// The lists and lines of the document, short: "ul(li Eins)", "todo(x Zwei)".
type Json = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Json[] };
const inside = (node: Json, mark: string): string => (node.content || []).map(outline).filter(Boolean).join(mark);
function outline(node: Json): string {
  if (node.type === "text") return node.text!;
  if (node.type === "bulletList") return `ul(${inside(node, ", ")})`;
  if (node.type === "taskList") return `todo(${inside(node, ", ")})`;
  if (node.type === "orderedList") return `ol(${inside(node, ", ")})`;
  if (node.type === "taskItem") return `${node.attrs?.checked ? "x" : "o"} ${inside(node, " ")}`.trimEnd();
  if (node.type === "listItem") return `li ${inside(node, " ")}`.trimEnd();
  return inside(node, node.type === "doc" ? " | " : "");
}
const shape = (editor: TestEditor) => outline(editor.getJSON() as Json);

test("“- [ ] ” and “- [x] ” at the start of a line make a task", () => {
  for (const [typed, result] of [
    ["- [ ] Milch", "todo(o Milch)"],
    ["- [] Milch", "todo(o Milch)"],
    ["- [x] Milch", "todo(x Milch)"],
    ["- [X] Milch", "todo(x Milch)"],
    ["* [ ] Milch", "todo(o Milch)"],
    ["[ ] Milch", "todo(o Milch)"],
    ["- Milch [ ] x", "ul(li Milch [ ] x)"],
    ["- [a] Milch", "ul(li [a] Milch)"],
    ["1. [ ] Milch", "ol(li [ ] Milch)"],
  ]) {
    const { editor } = editorOf("<p></p>");
    editor.commands.setTextSelection(1);
    typeText(editor, typed);
    assert.equal(shape(editor), result, typed);
    editor.destroy();
  }
});

test("undo and Backspace bring the typed text back", () => {
  for (const back of ["undo", "Backspace"]) {
    const { editor, undo } = editorOf("<p></p>");
    editor.commands.setTextSelection(1);
    typeText(editor, "- [ ] ");
    assert.equal(shape(editor), "todo(o)");
    if (back === "undo") undo.undo();
    else press(editor, "Backspace");
    // Backspace takes the last key with it, as in every other shortcut.
    assert.match(shape(editor), /^ul\(li \[ \] ?\)$/, back);
    editor.destroy();
  }
});

test("a bullet between others: the list is split, text, sub-items and ids stay", () => {
  const { editor } = editorOf('<ul><li><p>Eins</p></li><li data-block-id="abcdef123456"><p>Zwei</p><ul><li><p>Tief</p></li></ul></li><li><p>Drei</p></li></ul>');
  caretIn(editor, "Zwei", 0);
  const id = editor.state.doc.nodeAt(positionOf(editor.state.doc, "listItem", 1))!.attrs.blockId;
  typeText(editor, "[x] ");
  assert.equal(shape(editor), "ul(li Eins) | todo(x Zwei ul(li Tief)) | ul(li Drei)");
  assert.equal(editor.state.doc.nodeAt(positionOf(editor.state.doc, "taskItem"))!.attrs.blockId, id);
  typeText(editor, "Neu ");
  assert.equal(shape(editor), "ul(li Eins) | todo(x Neu Zwei ul(li Tief)) | ul(li Drei)");
  editor.destroy();
});

test("a sub-item becomes a task below its item, and a task list before takes the new task in", () => {
  const nested = editorOf("<ul><li><p>Eins</p><ul><li><p>Tief</p></li></ul></li></ul>").editor;
  caretIn(nested, "Tief", 0);
  typeText(nested, "[ ] ");
  assert.equal(shape(nested), "ul(li Eins todo(o Tief))");
  nested.destroy();
  const after = editorOf('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Eins</p></li></ul><p>Zwei</p>').editor;
  caretIn(after, "Zwei", 0);
  typeText(after, "- [ ] ");
  assert.equal(shape(after), "todo(x Eins, o Zwei)");
  typeText(after, "Punkt ");
  assert.equal(shape(after), "todo(x Eins, o Punkt Zwei)");
  after.destroy();
});
