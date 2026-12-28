// Escape while writing (lib/block-escape.ts): right behind a "/", ":" or "#"
// word just typed it belongs to the menu that word opened, also when the
// menu closed for lack of matches; and what is typed with a block chosen
// goes to the end of its line.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { caretIn, closeWindow, editorOf, typeText, type TestEditor } from "./helpers/document-editor";
import { behindSuggestion, escapeChoosesBlock, writeAt, writesText, writingPlace } from "../lib/block-escape";
import { documentBlocks } from "../lib/document-blocks";

after(closeWindow);

function withEscape(html: string) {
  const { editor } = editorOf(html);
  const chosen: number[] = [];
  editor.registerPlugin(
    escapeChoosesBlock((view) => {
      chosen.push(view.state.selection.from);
      return true;
    }),
  );
  return { editor, chosen };
}
function escape(editor: TestEditor, handledBefore = false) {
  const event = { key: "Escape", isComposing: false, shiftKey: false } as KeyboardEvent;
  editor.view.someProp("handleDOMEvents", (h) => void h.keydown?.call(undefined as never, editor.view, event));
  if (!handledBefore) editor.view.someProp("handleKeyDown", (f) => f(editor.view, event));
}

test("Escape behind a menu without matches changes nothing, the next one chooses", () => {
  for (const typed of ["/xyzq", "und/oder", ":xyzq", "#xyzq", "(#neu"]) {
    const { editor, chosen } = withEscape("<p>Hallo </p>");
    caretIn(editor, "Hallo", 5);
    typeText(editor, ` ${typed}`);
    escape(editor);
    assert.equal(chosen.length, 0, typed);
    escape(editor);
    assert.equal(chosen.length, 1, typed);
  }
});

test("an Escape the open menu took counts as the first", () => {
  const { editor, chosen } = withEscape("<p>Hallo</p>");
  caretIn(editor, "Hallo");
  typeText(editor, " /h2");
  escape(editor, true);
  escape(editor);
  assert.equal(chosen.length, 1);
});

test("Escape in other text chooses the block at once", () => {
  const { editor, chosen } = withEscape("<p>siehe und/oder</p>");
  // Text that was there before, and words that opened no menu.
  caretIn(editor, "siehe und/oder");
  escape(editor);
  assert.equal(chosen.length, 1);
  typeText(editor, " um 12:30");
  escape(editor);
  assert.equal(chosen.length, 2);
  typeText(editor, " /xyzq weiter");
  escape(editor);
  assert.equal(chosen.length, 3);
});

test("no suggestion in code or with text selected", () => {
  const { editor } = editorOf("<pre><code>a /xyz</code></pre>");
  caretIn(editor, "a /xyz");
  assert.equal(behindSuggestion(editor.state), false);
});

test("typing with a block chosen goes on at the end of its line", () => {
  const { editor } = editorOf("<p>Alpha</p><ul><li><p>Eins</p><ul><li><p>Unter</p></li></ul></li></ul><hr><p>Ende</p>");
  const blocks = documentBlocks(editor.state.doc);
  const at = (type: string, text: string) => blocks.find((b) => b.node.type.name === type && b.node.textContent === text)!.pos;
  const behind = (place: number | null) => place && editor.state.doc.resolve(place).parent.textContent;
  // The line written in, also with others below it in the same block.
  caretIn(editor, "Eins", 2);
  assert.equal(behind(writingPlace(editor.state, [at("listItem", "EinsUnter")])), "Eins");
  // Another block: the end of its last text the reader can see.
  const alpha = writingPlace(editor.state, [at("paragraph", "Alpha")])!;
  assert.equal(alpha, 6);
  caretIn(editor, "Alpha");
  assert.equal(behind(writingPlace(editor.state, [at("listItem", "EinsUnter")])), "Unter");
  const unter = writingPlace(editor.state, [at("listItem", "EinsUnter")]);
  assert.equal(behind(writingPlace(editor.state, [at("listItem", "EinsUnter")], (pos) => pos !== unter)), "Eins");
  assert.equal(writingPlace(editor.state, [at("horizontalRule", "")]), null);
  writeAt(editor.view, alpha);
  typeText(editor, " weiter");
  assert.equal(editor.state.doc.firstChild!.textContent, "Alpha weiter");
});

test("which keys write", () => {
  const key = (name: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey", boolean>> = {}, altGraph = false) =>
    writesText({ key: name, ctrlKey: false, metaKey: false, altKey: false, ...mods, getModifierState: (k) => k === "AltGraph" && altGraph });
  for (const name of ["a", "Ä", " ", "?", "Dead", "字"]) assert.equal(key(name), true, name);
  assert.equal(key("@", { altKey: true }), true);
  assert.equal(key("@", { altKey: true, ctrlKey: true }, true), true);
  for (const name of ["F2", "Home", "Shift", "Enter", "Escape"]) assert.equal(key(name), false, name);
  assert.equal(key("k", { metaKey: true }), false);
  assert.equal(key("k", { ctrlKey: true }), false);
  assert.equal(key("k", { altKey: true }), false);
});
