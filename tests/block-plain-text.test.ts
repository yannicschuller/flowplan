// Chosen blocks as plain text (lib/block-plain-text.ts): a line per list
// item with its marker, one empty line between other blocks.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { caretIn, closeWindow, editorOf } from "./helpers/document-editor";
import { chosenBlocksText } from "../lib/block-plain-text";
import { blockRange, documentBlocks } from "../lib/document-blocks";

after(closeWindow);

function textOf(html: string, pick: (type: string, level: number) => boolean = (_type, level) => level === 0) {
  const { editor } = editorOf(html);
  const { doc } = editor.state;
  const positions = documentBlocks(doc)
    .filter((b) => pick(b.node.type.name, doc.resolve(b.pos).depth))
    .map((b) => b.pos);
  const range = blockRange(doc, positions);
  const $at = doc.resolve(range.from);
  const text = chosenBlocksText(range.blocks.map((b) => b.node), $at.parent, $at.index());
  editor.destroy();
  return text;
}
const task = (text: string, done: boolean, more = "") => `<li data-type="taskItem" data-checked="${done}"><p>${text}</p>${more}</li>`;

test("lists: one line per item with its marker, sub-items indented", () => {
  const html =
    "<h2>Titel</h2><ul><li><p>Eins</p><ul><li><p>Tief</p><ol><li><p>Ganz tief</p></li></ol></li></ul></li><li><p>Zwei</p></li></ul>" +
    `<ol start="9"><li><p>Neun</p></li><li><p>Zehn</p><ul><li><p>Darunter</p></li></ul></li></ol><ul data-type="taskList">${task("Offen", false)}${task("Fertig", true, `<ul data-type="taskList">${task("Teil", false)}</ul>`)}</ul><p>Ende</p>`;
  assert.equal(
    textOf(html),
    "Titel\n\n- Eins\n  - Tief\n    1. Ganz tief\n- Zwei\n\n9. Neun\n10. Zehn\n    - Darunter\n\n[ ] Offen\n[x] Fertig\n  [ ] Teil\n\nEnde",
  );
});

test("single items keep their markers and numbers", () => {
  let nth = 0;
  assert.equal(textOf("<ol><li><p>Eins</p></li><li><p>Zwei</p></li><li><p>Drei</p></li></ol>", (type) => type === "listItem" && ++nth > 1), "2. Zwei\n3. Drei");
});

test("other blocks: one empty line between them, none for empty ones, line breaks kept", () => {
  assert.equal(textOf("<p>Alpha</p><p></p><hr><p>Bravo<br>zwei</p><blockquote><p>Zitat</p><p>weiter</p></blockquote><p>Ende</p>"), "Alpha\n\nBravo\nzwei\n\nZitat\n\nweiter\n\nEnde");
  assert.equal(textOf("<ul><li><p>Eins<br>weiter</p><p>Absatz</p></li></ul>"), "- Eins\n  weiter\n  Absatz");
  assert.equal(textOf("<table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p></p></td></tr></tbody></table>"), "A\tB\n1\t");
  assert.equal(textOf("<details><summary>Klappe</summary><p>Drinnen</p></details>"), "Klappe\n\nDrinnen");
});

// What ⌘C puts there for a selection from `from` to the end of `to` (#1949).
function copied(html: string, from: string, to: string, offset = 0) {
  const { editor } = editorOf(html);
  caretIn(editor, from, offset);
  const start = editor.state.selection.from;
  caretIn(editor, to);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, start, editor.state.selection.from)));
  const { text } = editor.view.serializeForClipboard(editor.state.selection.content());
  editor.destroy();
  return text;
}

test("a selection in the text: the same lines, no empty ones for a list's levels", () => {
  assert.equal(copied("<p>Lorem</p><p>Elit:</p><ul><li><p>Eins</p></li><li><p>Zwei</p></li></ul>", "Lorem", "Zwei"), "Lorem\n\nElit:\n\n- Eins\n- Zwei");
  assert.equal(copied(`<ul data-type="taskList">${task("Offen", false)}${task("Fertig", true)}</ul>`, "Offen", "Fertig"), "[ ] Offen\n[x] Fertig");
  assert.equal(copied("<p>Alpha Bravo</p>", "Alpha Bravo", "Alpha Bravo", 6), "Bravo");
  assert.equal(copied("<ul><li><p>Eins</p></li><li><p>Zwei</p></li></ul>", "Zwei", "Zwei"), "Zwei");
});

test("a selection that begins inside a numbered list keeps its numbers", () => {
  const html = "<ol><li><p>Eins</p></li><li><p>Zwei</p><ol><li><p>Tief</p></li><li><p>Tiefer</p></li></ol></li><li><p>Drei</p></li></ol><p>Ende</p>";
  assert.equal(copied(html, "Zwei", "Drei"), "2. Zwei\n   1. Tief\n   2. Tiefer\n3. Drei");
  assert.equal(copied(html, "Drei", "Ende"), "3. Drei\n\nEnde");
  assert.equal(copied(html, "Zwei", "Ende", 2), "2. ei\n   1. Tief\n   2. Tiefer\n3. Drei\n\nEnde");
});

test("selected cells: a line per row, tabs between them", () => {
  const { editor } = editorOf("<table><tbody><tr><td><p>A</p></td><td><p>B</p></td></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>");
  const cells: number[] = [];
  editor.state.doc.descendants((node, pos) => void (node.type.name === "tableCell" && cells.push(pos)));
  const text = (a: number, b: number) => {
    editor.view.dispatch(editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cells[a], cells[b])));
    return editor.view.serializeForClipboard(editor.state.selection.content()).text;
  };
  assert.equal(text(0, 3), "A\tB\n1\t2");
  assert.equal(text(0, 2), "A\n1");
  editor.destroy();
});

test("a record's property is copied as the person sees it (#1885)", async () => {
  const { recordValueHtml, setShownRecordValue } = await import("../lib/record-value-node");
  const id = "11111111-1111-4111-8111-111111111111";
  const html = `<p>Stand ${recordValueHtml({ pageId: id, rowId: id, fieldId: "status" })} heute</p><p>Ende</p>`;
  setShownRecordValue(() => "Offen");
  assert.equal(copied(html, "Ende", "Ende"), "Ende");
  assert.equal(textOf(html), "Stand Offen heute\n\nEnde");
  const { editor } = editorOf(html);
  editor.commands.selectAll();
  assert.equal(editor.view.serializeForClipboard(editor.state.selection.content()).text, "Stand Offen heute\n\nEnde");
  editor.destroy();
  setShownRecordValue(() => null);
});
