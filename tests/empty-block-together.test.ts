// People who start typing in the same empty block at about the same time
// (lib/shared-text.ts, lib/remote-selection.ts): nobody's letters are
// doubled, lost or put between those of somebody else.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { closeWindow, open, outline, positionOf, press, typeText, type TestEditor } from "./helpers/document-editor";
const { htmlState } = await import("../lib/document-server");
const { yUndoPluginKey } = await import("@tiptap/y-tiptap");
const { textClient } = await import("../lib/shared-text");
after(closeWindow);

type Person = { doc: Y.Doc; editor: TestEditor; out: { at: number; to: Person; update: Uint8Array }[] };
// Everyone's changes reach everyone else in order, each after its own delay.
function people(state: Uint8Array, count: number) {
  const net = { now: 0, delay: (_from: number, _to: number) => 0 };
  const all: Person[] = Array.from({ length: count }, () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state, "remote");
    return { doc, editor: open(doc), out: [] };
  });
  all.forEach((from, i) =>
    from.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === "remote") return;
      all.forEach((to, j) => i !== j && from.out.push({ at: net.now + net.delay(i, j), to, update }));
    }),
  );
  const deliver = () => {
    for (const from of all)
      for (const to of all)
        while (true) {
          const next = from.out.findIndex((u) => u.to === to);
          if (next < 0 || from.out[next].at > net.now) break;
          Y.applyUpdate(to.doc, from.out.splice(next, 1)[0].update, "remote");
        }
  };
  const close = () => all.forEach((p) => p.editor.destroy());
  return { all, net, deliver, close };
}
const TEXTS = ["Mara writes this. ", "Ben answers that! ", "Third one here? "];
const caret = (editor: TestEditor, pos: number) => editor.commands.setTextSelection(pos);

const BLOCKS: [string, string, string, number][] = [
  ["the only paragraph of a page", "<p></p>", "paragraph", 0],
  ["an empty paragraph between other empty ones", "<p></p><p></p><p>Text</p><p></p>", "paragraph", 1],
  ["a heading", "<p>Text</p><h2></h2><p></p>", "heading", 0],
  ["a list item", "<ul><li><p>one</p></li><li><p></p></li></ul>", "paragraph", 1],
  ["a table cell", "<table><tbody><tr><td><p></p></td><td><p></p></td></tr></tbody></table>", "paragraph", 1],
];
for (const [name, html, type, nth] of BLOCKS)
  test(`${name}: everybody's text stays in one piece`, () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    for (let round = 0; round < 24; round++) {
      const { all, net, deliver, close } = people(htmlState(html), round % 3 === 2 ? 3 : 2);
      const slow = [0, 1, 4, 30][round % 4];
      net.delay = () => random(slow + 1);
      const start = all.map((_, i) => (round < 4 ? 0 : i * random(12)));
      for (const p of all) caret(p.editor, positionOf(p.editor.state.doc, type, nth) + 1);
      for (net.now = 0; net.now < 100; net.now++) {
        all.forEach((p, i) => {
          const letter = TEXTS[i][net.now - start[i]];
          if (letter) typeText(p.editor, letter);
        });
        deliver();
      }
      const seen = all.map((p) => outline(p.editor.state.doc));
      assert.ok(seen.every((s) => s === seen[0]), "everybody sees the same");
      const block = all[0].editor.state.doc.nodeAt(positionOf(all[0].editor.state.doc, type, nth))!;
      const own = TEXTS.slice(0, all.length);
      for (const text of own) assert.ok(block.textContent.includes(text), `round ${round}: ${block.textContent}`);
      assert.equal(block.textContent.length, own.join("").length);
      close();
    }
  });

test("a line just made with Enter: somebody else comes into it and both write", () => {
  const { all, net, deliver, close } = people(htmlState("<p>Text</p>"), 2);
  const [a, b] = all;
  caret(a.editor, 5);
  press(a.editor, "Enter");
  deliver();
  caret(b.editor, 7);
  net.delay = () => 3;
  for (net.now = 0; net.now < 60; net.now++) {
    for (const [i, p] of all.entries()) if (TEXTS[i][net.now]) typeText(p.editor, TEXTS[i][net.now]);
    deliver();
  }
  const text = a.editor.state.doc.lastChild!.textContent;
  assert.ok([TEXTS[0] + TEXTS[1], TEXTS[1] + TEXTS[0]].includes(text), text);
  assert.equal(outline(a.editor.state.doc), outline(b.editor.state.doc));
  // Its text came with it: no Yjs client of its own.
  const line = a.doc.getXmlFragment("default").get(1) as Y.XmlElement;
  assert.equal(a.doc.store.clients.has(textClient(line._item!.id)), false);
  close();
});

test("opening, clicking into an empty block and moving on write nothing", () => {
  const { all, close } = people(htmlState("<p></p><p></p>"), 1);
  const before = Y.encodeStateAsUpdate(all[0].doc);
  caret(all[0].editor, 1);
  caret(all[0].editor, 3);
  assert.deepEqual(Y.encodeStateAsUpdate(all[0].doc), before);
  close();
});

test("undo and redo of the first letters and of a new line", () => {
  const { all, close } = people(htmlState("<p></p>"), 1);
  const { editor } = all[0];
  const undo = yUndoPluginKey.getState(editor.state)!.undoManager;
  caret(editor, 1);
  typeText(editor, "ab");
  undo.stopCapturing();
  press(editor, "Enter");
  undo.stopCapturing();
  typeText(editor, "c");
  const steps = ["paragraph(ab) | paragraph()", "paragraph(ab)", "paragraph()"];
  for (const step of steps) {
    editor.commands.undo();
    assert.equal(outline(editor.state.doc), step);
  }
  for (const step of [steps[1], steps[0], "paragraph(ab) | paragraph(c)"]) {
    editor.commands.redo();
    assert.equal(outline(editor.state.doc), step);
  }
  close();
});

test("undo of pasted empty lines after typing into one, and beside somebody else's text", () => {
  const { all, deliver, close } = people(htmlState("<p>Text</p><p></p>"), 2);
  const [a, b] = all;
  const undo = yUndoPluginKey.getState(a.editor.state)!.undoManager;
  a.editor.commands.insertContentAt(6, "<p></p><p></p><p>End</p>");
  const pasted = outline(a.editor.state.doc);
  undo.stopCapturing();
  caret(a.editor, 7);
  typeText(a.editor, "x");
  a.editor.commands.undo();
  assert.equal(outline(a.editor.state.doc), pasted);
  a.editor.commands.undo();
  assert.equal(outline(a.editor.state.doc), "paragraph(Text) | paragraph()");
  // Both write into the empty line; one takes the own letters back before
  // the other's have arrived.
  deliver();
  for (const p of all) caret(p.editor, 7);
  typeText(a.editor, "mine");
  typeText(b.editor, "yours");
  a.editor.commands.undo();
  deliver();
  assert.equal(outline(a.editor.state.doc), "paragraph(Text) | paragraph(yours)");
  assert.equal(outline(b.editor.state.doc), "paragraph(Text) | paragraph(yours)");
  close();
});

test("a block emptied and filled again, and one whose text was removed, take new text", () => {
  const { all, deliver, close } = people(htmlState("<p></p>"), 2);
  const [a, b] = all;
  caret(a.editor, 1);
  typeText(a.editor, "x");
  a.editor.commands.deleteRange({ from: 1, to: 2 });
  deliver();
  const block = () => a.doc.getXmlFragment("default").get(0) as Y.XmlElement;
  assert.equal(block().length, 1);
  a.doc.transact(() => block().delete(0, 1), "test");
  deliver();
  assert.equal(block().length, 0);
  for (const p of all) caret(p.editor, 1);
  typeText(a.editor, "A");
  typeText(b.editor, "B");
  deliver();
  typeText(a.editor, "a");
  typeText(b.editor, "b");
  deliver();
  assert.ok(["AaBb", "BbAa"].includes(a.editor.getText()), a.editor.getText());
  assert.equal(a.editor.getText(), b.editor.getText());
  close();
});
