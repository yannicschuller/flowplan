// Dialogs and menus that stay open while the text changes find their place
// again (lib/held-position.ts): others write above it, move or remove it.
// Kept as a number, an image's markings, a footnote or a link went to
// whatever stood there by then.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { caretIn, closeWindow, editorOf, otherPerson, outline, placeOf, positionOf } from "./helpers/document-editor";
import { heldNode, heldRange, holdNode, holdRange } from "../lib/held-position";
import { followSlash, type SlashWord } from "../lib/slash-follow";

after(closeWindow);
const p = (text: string) => `<p>${text}</p>`;
const images = `<img src="/api/files/1" alt="one"><img src="/api/files/2" alt="two">`;

test("a range follows what others write above it and in its own line", () => {
  const { editor, doc } = editorOf(p("intro") + p("some words here"));
  const other = otherPerson(doc);
  const from = placeOf(editor.state.doc, "words");
  const held = holdRange(editor.state, { from, to: from + 5 });
  const now = () => {
    const range = heldRange(editor.state, held);
    return range && editor.state.doc.textBetween(range.from, range.to);
  };
  other.commands.insertContentAt(0, p("a new first line"));
  assert.equal(now(), "words");
  other.commands.insertContentAt(placeOf(other.state.doc, "some"), "and ");
  assert.equal(now(), "words");
  editor.commands.insertContentAt(0, "<h2>mine</h2>");
  assert.equal(now(), "words");
  assert.notEqual(heldRange(editor.state, held)!.from, from);
  const line = placeOf(other.state.doc, "and some");
  other.commands.deleteRange({ from: line - 1, to: line - 1 + other.state.doc.nodeAt(line - 1)!.nodeSize });
  assert.equal(now(), null, "its line is gone");
});

test("an image is found again, never its neighbour", () => {
  const { editor, doc } = editorOf(p("intro") + images + p("end"));
  const other = otherPerson(doc);
  const two = holdNode(editor.state, positionOf(editor.state.doc, "image", 1));
  const alt = () => {
    const pos = heldNode(editor.state, two);
    return pos === undefined ? null : editor.state.doc.nodeAt(pos)?.attrs.alt;
  };
  other.commands.insertContentAt(0, { type: "image", attrs: { src: "/api/files/3", alt: "three" } });
  assert.equal(alt(), "two");
  // Its own attributes change (turned, a caption): still the same image.
  editor.view.dispatch(editor.state.tr.setNodeAttribute(heldNode(editor.state, two)!, "alt", "two b"));
  assert.equal(alt(), "two b");
  const at = positionOf(other.state.doc, "image", 2);
  other.commands.deleteRange({ from: at, to: at + 1 });
  assert.equal(alt(), null, outline(editor.state.doc));
});

test("without Yjs a held place is the number it was", async () => {
  const { EditorState } = await import("@tiptap/pm/state");
  const { editor } = editorOf(p("words"));
  const state = EditorState.create({ doc: editor.state.doc });
  assert.deepEqual(heldRange(state, holdRange(state, { from: 1, to: 3 })), { from: 1, to: 3 });
});

test("the slash menu keeps its word while others write above", () => {
  const { editor, doc } = editorOf(p("intro") + p("text"));
  const other = otherPerson(doc);
  caretIn(editor, "text");
  let word: SlashWord | null = { from: editor.state.selection.from, query: "" };
  const type = (text: string) => {
    editor.view.dispatch(editor.state.tr.insertText(text));
    word = followSlash(editor.state, word!);
  };
  type("/");
  type("ima");
  assert.equal(word!.query, "ima");
  other.commands.insertContentAt(0, p("someone else's new line"));
  word = followSlash(editor.state, word!);
  assert.equal(word?.query, "ima");
  assert.equal(editor.state.doc.textBetween(word!.from, editor.state.selection.from), "/ima");
  type("ge");
  assert.equal(word!.query, "image");
  type(" ok");
  assert.equal(word?.query, "image ok");
  type("\ufffc");
  assert.equal(word, null);
});

// A position kept as a number in a component's state is the mistake above.
// Allowed: places that map it themselves on every change, or use it at once.
test("no component of the editor keeps a document position as a number", () => {
  const allowed: Record<string, string> = {
    "editor.tsx:dateChip": "followed on every transaction, with the chip's own node",
    "editor.tsx:sheetToTable": "looks for the card again (components/sheet-to-table.tsx findCard)",
    "editor.tsx:slash": "lib/slash-follow.ts",
    "shared-editor.tsx:slash": "lib/slash-follow.ts",
    "rich-text-editor.tsx:mention": "a small field of one person, read again on every change",
  };
  const root = join(import.meta.dirname, "..", "components");
  const found: string[] = [];
  for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!entry.endsWith(".tsx")) continue;
    const text = readFileSync(join(root, entry), "utf8");
    if (!text.includes("@tiptap/")) continue;
    for (const m of text.matchAll(/(?:\[(\w+), \w+\]|const (\w+)) = (?:useState|useRef)<\(?\{\s*(?:pos|at|from): number/g))
      found.push(`${entry.split("/").at(-1)}:${m[1] || m[2]}`);
  }
  assert.deepEqual(found.filter((place) => !(place in allowed)), [], "use holdNode() or holdRange() (lib/held-position.ts)");
});
