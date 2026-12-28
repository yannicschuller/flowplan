// ⌫ and ⌦ at the edges of blocks never lose text or a title. Every pair of
// block kinds is tried, so a new kind of block with a title or a column of
// its own cannot bring the old mistakes back: joining took a toggle's
// content out and dropped its title, and made text a further tab or column.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeWindow, editorOf, caretIn, outline, press } from "./helpers/document-editor";
import type { Node as PMNode } from "@tiptap/pm/model";
import { documentSchema } from "../lib/document-schema";
import { meetingHtml } from "../lib/meeting-schema";
import { isToggleClosed, toggleKey, toggleOpen } from "../lib/toggle-view";

after(closeWindow);
const p = (text: string) => `<p>${text}</p>`;
const BLOCKS: Record<string, string> = {
  paragraph: p("para"),
  heading: "<h2>head</h2>",
  blockquote: `<blockquote>${p("quote")}${p("second")}</blockquote>`,
  codeBlock: "<pre><code>code</code></pre>",
  bulletList: `<ul><li>${p("item")}</li><li>${p("next")}</li></ul>`,
  orderedList: `<ol><li>${p("first")}</li></ol>`,
  taskList: `<ul data-type="taskList"><li data-type="taskItem" data-checked="true">${p("task")}</li></ul>`,
  callout: `<aside data-callout="note">${p("call")}</aside>`,
  toggle: `<details><summary>Title</summary>${p("inside")}</details>`,
  table: `<table><tbody><tr><td>${p("cell")}</td><td>${p("cell")}</td></tr></tbody></table>`,
  columns: `<div data-columns><div data-column>${p("left")}</div><div data-column>${p("right")}</div></div>`,
  tabs: `<div data-tabs="true"><section data-tab="true"><h4 class="editor-tab-title">One</h4><div data-tab-body="true">${p("tab")}</div></section><section data-tab="true"><h4 class="editor-tab-title">Two</h4><div data-tab-body="true">${p("tab")}</div></section></div>`,
  meeting: meetingHtml({ meetingId: "m1", title: "Meeting" }).replace("<p></p>", p("summary")).replace("<p></p>", p("agenda")),
  // A toggle further down.
  nested: `<ul><li>${p("holds")}<details><summary>Inner</summary>${p("deep")}</details></li></ul>`,
};
// All text a person wrote, titles included, and how many blocks of a kind.
function written(doc: PMNode) {
  let text = "",
    parts = 0;
  doc.descendants((node) => {
    if (node.isText) text += node.text;
    if (!node.isAtom && "title" in node.attrs) text += node.attrs.title;
    if (["tab", "column"].includes(node.type.name)) parts++;
  });
  return { text: [...text].sort().join(""), parts };
}

test("every kind of block with content is among the pairs", () => {
  const kinds = Object.values(documentSchema().nodes)
    .filter((type) => (type.spec.group ?? "").split(" ").includes("block") && !type.isAtom)
    .map((type) => type.name);
  assert.deepEqual(kinds.filter((name) => !(name in BLOCKS)), [], "new block kinds belong into BLOCKS above");
});

test("⌫ at the start and ⌦ at the end of any block keep every text, title, tab and column", () => {
  const wrong: string[] = [];
  for (const [first, a] of Object.entries(BLOCKS))
    for (const [second, b] of Object.entries(BLOCKS)) {
      const { editor } = editorOf(a + b);
      const places: [string, number][] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.isTextblock) places.push(["Backspace", pos + 1], ["Delete", pos + node.nodeSize - 1]);
      });
      const base = editor.state.doc,
        before = written(base),
        shape = outline(base);
      for (const [key, at] of places) {
        editor.view.dispatch(editor.state.tr.replaceWith(0, editor.state.doc.content.size, base.content));
        editor.commands.setTextSelection(at);
        press(editor, key);
        const now = written(editor.state.doc);
        if (now.text !== before.text || now.parts > before.parts) wrong.push(`${first}+${second} ${key}@${at}: ${shape} -> ${outline(editor.state.doc)}`);
      }
      editor.destroy();
    }
  assert.deepEqual(wrong, []);
});

test("⌫ at the start of a toggle's content goes to its title, an empty first line goes", () => {
  const title = (editor: ReturnType<typeof editorOf>["editor"]) => toggleKey.getState(editor.state)?.focusTitle;
  const { editor, undo } = editorOf(`<details><summary>Title</summary>${p("inside")}</details>`);
  caretIn(editor, "inside", 0);
  undo.clear();
  assert.equal(press(editor, "Backspace"), true);
  assert.equal(outline(editor.state.doc).split(" | ")[0], "toggle«Title»(paragraph(inside))");
  assert.equal(title(editor), 0);
  assert.equal(undo.undoStack.length, 0, "nothing to undo");

  const empty = editorOf(`<details><summary>Title</summary><p></p>${p("inside")}</details>`).editor;
  empty.commands.setTextSelection(2);
  press(empty, "Backspace");
  assert.equal(outline(empty.state.doc).split(" | ")[0], "toggle«Title»(paragraph(inside))");
});

test("⌦ before a toggle goes to the start of its title, an empty line before it goes", () => {
  const { editor } = editorOf(p("before") + `<details><summary>Title</summary>${p("inside")}</details>`);
  caretIn(editor, "before");
  press(editor, "Delete");
  assert.match(outline(editor.state.doc), /^paragraph\(before\) \| toggle«Title»\(paragraph\(inside\)\)/);
  assert.equal(toggleKey.getState(editor.state)?.focusTitle, 8);
  assert.equal(toggleKey.getState(editor.state)?.focusOffset, 0);
  const empty = editorOf(`<p></p><details><summary>Title</summary>${p("inside")}</details>`).editor;
  empty.commands.setTextSelection(1);
  press(empty, "Delete");
  assert.match(outline(empty.state.doc), /^toggle«Title»/);
});

test("⌫ after tabs or columns selects the whole block", () => {
  for (const kind of ["tabs", "columns"]) {
    const { editor } = editorOf(BLOCKS[kind] + p("after"));
    caretIn(editor, "after", 0);
    press(editor, "Backspace");
    assert.equal((editor.state.selection as unknown as { node?: PMNode }).node?.type.name, kind);
  }
});

test("a line joined into a closed toggle opens it", () => {
  const { editor } = editorOf(`<details><summary>Title</summary>${p("inside")}</details>` + p("after"));
  toggleOpen(editor.view, 0);
  assert.equal(isToggleClosed(editor.state, 0), true);
  caretIn(editor, "after", 0);
  press(editor, "Backspace");
  assert.match(outline(editor.state.doc), /^toggle«Title»\(paragraph\(inside\), paragraph\(after\)\)/);
  assert.equal(isToggleClosed(editor.state, 0), false, "the line stays in view");
});

test("a heading joined into a folded section unfolds it", async () => {
  const { headingFoldsKey, toggleFold } = await import("../lib/heading-folds-plugin");
  const { editor } = editorOf(`<h2>One</h2>${p("hidden")}<h2>Two</h2>${p("shown")}`);
  toggleFold(editor.view, 0);
  assert.equal(headingFoldsKey.getState(editor.state)?.folded.size, 1);
  caretIn(editor, "Two", 0);
  press(editor, "Backspace");
  assert.match(outline(editor.state.doc), /paragraph\(hiddenTwo\)/);
  assert.equal(headingFoldsKey.getState(editor.state)?.folded.size, 0);
});
