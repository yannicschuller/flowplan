// Indent / outdent from the block menu and the toolbar (#302,
// modules/documents/block-indent.ts): they press Tab / Shift+Tab, and say beforehand
// exactly when the keys would move something – list and task items,
// paragraphs and headings, blocks after a toggle; not code or tables.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import { TextSelection } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-block-indent-"));

const win = new Window({ url: "https://flowplan.test/" });
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser", "KeyboardEvent"] as const) {
  if (!(key in globalThis)) Object.assign(globalThis, { [key]: key === "window" ? win : win[key] });
}
if (!("requestAnimationFrame" in globalThis)) Object.assign(globalThis, { requestAnimationFrame: (f: () => void) => setTimeout(f, 0) });
after(async () => {
  await win.happyDOM.close();
});

const { documentExtensions } = await import("../modules/document-model/document-schema");
const { canShiftText, canShiftBlocks, followBlocks, pressTab } = await import("../modules/documents/block-indent");
const { documentBlocks } = await import("../modules/documents/document-blocks");
const { Editor } = await import("@tiptap/core");

function editorWith(html: string) {
  const element = document.createElement("div");
  document.body.appendChild(element);
  return new Editor({ element, extensions: documentExtensions, content: html });
}
function at(doc: PMNode, text: string, offset = 1) {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.isText && node.text?.includes(text)) found = pos + node.text.indexOf(text) + offset;
    return true;
  });
  assert.ok(found >= 0, `text ${text}`);
  return found;
}

const DOC =
  "<ul><li><p>one</p></li><li><p>two</p><ul><li><p>deep</p></li></ul></li></ul>" +
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>taskA</p></li><li data-type="taskItem" data-checked="false"><p>taskB</p></li></ul>' +
  "<p>plain</p><h2>title</h2><p data-indent=\"8\">deepest</p>" +
  "<details><summary>T</summary><div><p>inside</p></div></details><p>afterToggle</p>" +
  "<pre><code>codeText</code></pre>" +
  "<table><tbody><tr><td><p>cellA</p></td><td><p>cellB</p></td></tr></tbody></table><p>end</p>";
const WORDS = ["one", "two", "deep", "taskA", "taskB", "plain", "title", "deepest", "inside", "afterToggle", "codeText", "cellA", "end"] as const;

test("the check says exactly when Tab / Shift+Tab move something, at every kind of block", () => {
  const expected = {
    // [indent, outdent]
    one: [true, true], // the first item cannot sink: its whole list moves in; a top-level item lifts out of its list
    two: [true, true],
    deep: [false, true], // first of a sub-list: a level of its outer list, which does not move
    taskA: [true, true],
    taskB: [true, true],
    plain: [true, false],
    title: [true, false],
    deepest: [false, true], // at the deepest indent already
    inside: [true, true], // nests into nothing, but takes a visual indent / lifts out of the toggle
    afterToggle: [true, false],
    codeText: [false, false],
    cellA: [false, false],
    end: [true, false],
  } satisfies Record<(typeof WORDS)[number], [boolean, boolean]>;
  for (const word of WORDS)
    for (const out of [false, true]) {
      const editor = editorWith(DOC);
      editor.commands.setTextSelection(at(editor.state.doc, word));
      const can = canShiftText(editor.state, out);
      const before = editor.state.doc;
      pressTab(editor.view, out);
      const moved = !editor.state.doc.eq(before);
      // In code Tab indents the lines' text, in tables it goes to the next
      // cell: no block moves there.
      if (!["codeText", "cellA"].includes(word)) assert.equal(can, moved, `${word} ${out ? "outdent" : "indent"}: check ${can}, keys ${moved}`);
      assert.equal(can, expected[word][out ? 1 : 0], `${word} ${out ? "outdent" : "indent"}`);
      editor.destroy();
    }
});

test("several items at once: a selection over them sinks them together", () => {
  const editor = editorWith("<ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li></ul>");
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at(editor.state.doc, "b"), at(editor.state.doc, "c"))));
  assert.ok(canShiftText(editor.state, false));
  pressTab(editor.view, false);
  const items: string[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "listItem") items.push(`${editor.state.doc.resolve(pos).depth}:${node.firstChild?.textContent}`);
  });
  assert.deepEqual(items, ["1:a", "3:b", "3:c"], "b and c both one level deeper, under a");
  editor.destroy();
});

test("several paragraphs at once: the toolbar's indent takes them all, as Tab does (#785)", () => {
  const editor = editorWith("<p>first</p><h2>second</h2><p>third</p>");
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at(editor.state.doc, "first"), at(editor.state.doc, "second"))));
  assert.ok(canShiftText(editor.state, false));
  assert.ok(!canShiftText(editor.state, true), "nothing indented yet: outdent greyed out");
  pressTab(editor.view, false);
  const indents: string[] = [];
  editor.state.doc.forEach((node) => indents.push(`${node.textContent}:${Number(node.attrs.indent) || 0}`));
  assert.deepEqual(indents, ["first:1", "second:1", "third:0"]);
  assert.ok(canShiftText(editor.state, true));
  editor.destroy();
});

test("chosen blocks: the check covers their text, as Tab on chosen blocks does", () => {
  const editor = editorWith("<ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li></ul><pre><code>x</code></pre><p>p</p>");
  const blocks = documentBlocks(editor.state.doc);
  const pos = (text: string) => blocks.find((b) => b.node.firstChild?.textContent === text && b.node.type.name === "listItem")!.pos;
  assert.equal(canShiftBlocks(editor.state, [pos("a")], false), true, "the first item cannot sink: its list moves in");
  assert.equal(canShiftBlocks(editor.state, [pos("b"), pos("c")], false), true);
  assert.equal(canShiftBlocks(editor.state, [pos("a"), pos("b")], true), true, "top-level items lift out of the list");
  const code = blocks.find((b) => b.node.type.name === "codeBlock")!.pos;
  assert.equal(canShiftBlocks(editor.state, [code], false), false, "code keeps its own Tab");
  assert.equal(canShiftBlocks(editor.state, [code, code + 999], false), false, "no valid range: nothing");
  editor.destroy();
});

test("chosen blocks are found again where the keys moved them", () => {
  const editor = editorWith("<ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li></ul><p>p</p>");
  const item = (text: string) => documentBlocks(editor.state.doc).find((b) => b.node.type.name === "listItem" && b.node.firstChild?.textContent === text)!.pos;
  const chosen = [item("b"), item("c")];
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at(editor.state.doc, "b"), at(editor.state.doc, "c"))));
  const after = followBlocks(editor, chosen, () => pressTab(editor.view, false));
  assert.deepEqual(after, [item("b"), item("c")], "the items, now inside a");
  assert.ok(after.every((pos) => editor.state.doc.resolve(pos).depth === 3), "one level deeper");
  const back = followBlocks(editor, after, () => pressTab(editor.view, true));
  assert.deepEqual(back, [item("b"), item("c")]);
  editor.destroy();
});

// The list a word is in, with its indent.
function listOf(editor: InstanceType<typeof Editor>, word: string) {
  const $pos = editor.state.doc.resolve(at(editor.state.doc, word));
  for (let d = $pos.depth; d > 0; d--)
    if (["bulletList", "orderedList", "taskList"].includes($pos.node(d).type.name)) return { node: $pos.node(d), depth: d };
  throw new Error(`no list around ${word}`);
}

test("Tab on an item that cannot nest moves its whole list in from the margin, Shift+Tab back", () => {
  for (const html of [
    "<ul><li><p>first</p></li><li><p>second</p></li></ul>",
    "<ol><li><p>first</p></li><li><p>second</p></li></ol>",
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>first</p></li><li data-type="taskItem" data-checked="false"><p>second</p></li></ul>',
  ]) {
    const editor = editorWith(html);
    editor.commands.setTextSelection(at(editor.state.doc, "first", 2));
    assert.ok(canShiftText(editor.state, false));
    assert.ok(pressTab(editor.view, false));
    assert.equal(listOf(editor, "first").node.attrs.indent, 1, html);
    assert.equal(listOf(editor, "first").node.childCount, 2, "the items stay together");
    assert.equal(editor.state.selection.from, at(editor.state.doc, "first", 2), "the caret stays");
    assert.match(editor.getHTML(), /<(ul|ol)[^>]*data-indent="1"/);
    // The second item still nests under the first.
    editor.commands.setTextSelection(at(editor.state.doc, "second"));
    pressTab(editor.view, false);
    assert.equal(listOf(editor, "second").depth, 3, "nested under first");
    assert.equal(listOf(editor, "first").node.attrs.indent, 1);
    // A nested item lifts a level; the list keeps its indent.
    pressTab(editor.view, true);
    assert.equal(listOf(editor, "second").depth, 1);
    assert.equal(listOf(editor, "first").node.attrs.indent, 1);
    // Shift+Tab on any item of the indented list moves the list back out first …
    pressTab(editor.view, true);
    assert.equal(listOf(editor, "second").node.attrs.indent, 0);
    assert.equal(listOf(editor, "second").node.childCount, 2);
    // … then the item lifts out into text as before.
    editor.commands.setTextSelection(at(editor.state.doc, "first"));
    assert.ok(canShiftText(editor.state, true));
    pressTab(editor.view, true);
    assert.equal(editor.state.doc.firstChild?.type.name, "paragraph");
    editor.destroy();
  }
});

test("a list moves in up to the deepest indent, a single item too", () => {
  const editor = editorWith("<ul><li><p>only</p></li></ul>");
  editor.commands.setTextSelection(at(editor.state.doc, "only"));
  for (let i = 0; i < 12; i++) pressTab(editor.view, false);
  assert.equal(listOf(editor, "only").node.attrs.indent, 8);
  assert.ok(!canShiftText(editor.state, false), "greyed out at the deepest indent");
  assert.ok(canShiftText(editor.state, true));
  editor.destroy();
});

test("a selection from the first item, from text into a list, and nested lists", () => {
  const editor = editorWith("<p>intro</p><ul><li><p>xa</p></li><li><p>yb</p><ul><li><p>sub</p></li></ul></li></ul>");
  // From the first item over the second: the items cannot nest, the list moves.
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at(editor.state.doc, "xa"), at(editor.state.doc, "yb"))));
  assert.ok(canShiftText(editor.state, false));
  pressTab(editor.view, false);
  assert.equal(listOf(editor, "xa").node.attrs.indent, 1);
  assert.equal(listOf(editor, "sub").node.attrs.indent, 0, "the sub-list is a level of its list");
  // The first item of a sub-list does not move the outer list.
  editor.commands.setTextSelection(at(editor.state.doc, "sub"));
  assert.ok(!canShiftText(editor.state, false));
  // A selection from a paragraph into the list: both move, as blocks.
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at(editor.state.doc, "intro"), at(editor.state.doc, "xa"))));
  pressTab(editor.view, false);
  assert.equal(editor.state.doc.firstChild?.attrs.indent, 1);
  assert.equal(listOf(editor, "xa").node.attrs.indent, 2);
  assert.equal(listOf(editor, "xa").node.firstChild?.firstChild?.attrs.indent, 0, "the item's paragraph keeps no indent of its own");
  editor.destroy();
});

test("an indented list keeps its indent through HTML; inside an item or a cell it drops it", () => {
  const editor = editorWith('<ul data-indent="2"><li><p>x</p></li></ul><ol data-indent="9"><li><p>y</p></li></ol>');
  assert.equal(listOf(editor, "x").node.attrs.indent, 2);
  assert.equal(listOf(editor, "y").node.attrs.indent, 8, "at most the deepest indent");
  editor.commands.setContent('<ul><li><p>outer</p></li></ul><p>z</p>');
  // Pasting an indented list into an item: it nests there without its own indent.
  editor.commands.setTextSelection(at(editor.state.doc, "outer", 5));
  editor.commands.insertContent('<ul data-indent="3"><li><p>pasted</p></li></ul>');
  const pasted = listOf(editor, "pasted");
  assert.ok(pasted.depth > 1);
  assert.equal(pasted.node.attrs.indent, 0);
  editor.destroy();
});

test("code inside the first item keeps its own Tab", () => {
  const editor = editorWith("<ul><li><p>item</p><pre><code>codeLine</code></pre></li></ul>");
  editor.commands.setTextSelection(at(editor.state.doc, "codeLine", 0));
  assert.ok(!canShiftText(editor.state, false));
  pressTab(editor.view, false);
  assert.equal(listOf(editor, "item").node.attrs.indent, 0);
  assert.match(editor.state.doc.textContent, /\s+codeLine/);
  editor.destroy();
});
