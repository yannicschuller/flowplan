// Chosen blocks as plain text (lib/block-plain-text.ts): a line per list
// item with its marker, one empty line between other blocks.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeWindow, editorOf } from "./helpers/document-editor";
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
