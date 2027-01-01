// The HTML and the word count of an open document (lib/editor-html.ts):
// the same as the editor's own, but written out only for the blocks that
// changed.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { DOMSerializer, Fragment, type Attrs, type Node as PMNode, type NodeType } from "@tiptap/pm/model";
import { caretIn, closeWindow, editorOf, otherPerson, typeText, type TestEditor } from "./helpers/document-editor";
import { editorHtml, editorWords } from "../lib/editor-html";
import { countWords, openWords, registerWords } from "../lib/word-count";
import { linkedPages } from "../lib/linked-pages";

after(closeWindow);

const PAGE = "0b7a7f6e-5d0c-4c43-9c6b-1f2e3d4c5b6a";
const TEXT = `<h2>Plan</h2><p>One <strong>two</strong> three</p><p><a href="/#page=${PAGE}">A page</a></p>
  <ul><li><p>Point</p></li></ul><aside data-callout="tip"><p>Careful &amp; calm</p></aside>
  <table><tbody><tr><td><p>Cell</p></td><td><p>Other cell</p></td></tr></tbody></table><p></p>`;
const same = (editor: TestEditor, what: string) => {
  assert.equal(editorHtml(editor.state.doc), editor.getHTML(), what);
  assert.equal(editorWords(editor.state.doc), countWords(editor.getHTML()), what);
};
// How often a block was written out.
function countWriting(run: () => void) {
  const original = DOMSerializer.prototype.serializeFragment;
  let blocks = 0;
  DOMSerializer.prototype.serializeFragment = function (this: DOMSerializer, fragment: Fragment, ...rest: unknown[]) {
    if (fragment.firstChild?.isBlock && !rest[1]) blocks += fragment.childCount;
    return (original as (...args: unknown[]) => never).call(this, fragment, ...rest);
  } as typeof original;
  try {
    run();
  } finally {
    DOMSerializer.prototype.serializeFragment = original;
  }
  return blocks;
}

test("the HTML is the editor's own, whatever happened to the text", () => {
  const { editor, doc, undo } = editorOf(TEXT);
  same(editor, "as opened");
  caretIn(editor, "three");
  typeText(editor, " four");
  assert.match(editorHtml(editor.state.doc), /three four/);
  same(editor, "typed");
  editor.commands.toggleHeading({ level: 1 });
  same(editor, "another kind of block");
  undo.undo();
  same(editor, "undone");
  const theirs = otherPerson(doc);
  caretIn(theirs, "Careful & calm");
  typeText(theirs, " again");
  assert.match(editorHtml(editor.state.doc), /calm again/);
  same(editor, "written by someone else");
  editor.commands.clearContent();
  same(editor, "emptied");
  assert.equal(editorWords(editor.state.doc), 0);
});

test("only the changed block is written out again", () => {
  const { editor } = editorOf(Array.from({ length: 300 }, (_, i) => `<p>Paragraph ${i} has words</p>`).join(""));
  assert.equal(countWriting(() => editorHtml(editor.state.doc)), 300);
  caretIn(editor, "Paragraph 150 has words");
  typeText(editor, "!");
  let html = "";
  assert.equal(countWriting(() => ((html = editorHtml(editor.state.doc)), editorWords(editor.state.doc))), 1);
  assert.match(html, /Paragraph 150 has words!/);
  assert.equal(countWriting(() => editorHtml(editor.state.doc)), 0);
});

test("every kind of block gives the HTML the editor gives, and the links in it", () => {
  const { editor } = editorOf("<p>Text</p>");
  const schema = editor.schema;
  const text = schema.text("Text & <i>");
  const filled = (type: NodeType, attrs: Attrs): PMNode | null =>
    type.isLeaf ? type.create(attrs) : type.createAndFill(attrs, type.inlineContent ? text : schema.nodes.paragraph.create(null, text)) ?? type.createAndFill(attrs);
  let blocks = 0;
  for (const type of Object.values(schema.nodes)) {
    if (type.isInline || type === schema.topNodeType) continue;
    if (!schema.topNodeType.contentMatch.matchType(type)) continue;
    const attrs = Object.fromEntries(Object.keys((type.spec.attrs as object) || {}).filter((name) => ["pageId", "sourceId", "src", "href"].includes(name)).map((name) => [name, name === "src" || name === "href" ? `/#page=${PAGE}` : PAGE]));
    const node = filled(type, attrs);
    if (!node) continue;
    editor.commands.setContent({ type: "doc", content: [node.toJSON(), { type: "paragraph" }] });
    same(editor, type.name);
    assert.deepEqual(linkedPages(editorHtml(editor.state.doc)), linkedPages(editor.getHTML()), type.name);
    blocks++;
  }
  assert.ok(blocks > 15, `${blocks} kinds of blocks`);
});

test("the focus bar asks the open editor of the page for its words", () => {
  assert.equal(openWords("page"), undefined);
  const first = registerWords("page", () => 3);
  assert.equal(openWords("page"), 3);
  // A new editor of the same page (another version) before the old one goes.
  const second = registerWords("page", () => 5);
  first();
  assert.equal(openWords("page"), 5);
  second();
  assert.equal(openWords("page"), undefined);
});
