// The headings' link symbols (modules/document-model/block-ids-plugin.ts HeadingLinks) and fold
// arrows (modules/editor-kit/heading-folds-plugin.ts) live in the plugins' state: a change
// maps them and draws anew only what it touched – the same set as drawing
// the whole document again, without walking it on every keystroke.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import type { DecorationSet } from "@tiptap/pm/view";
const { headingLinkSet, nextHeadingLinks } = await import("../modules/document-model/block-ids-plugin");
const { headingFoldsPlugin, headingFoldsKey, sameSections, documentSections } = await import("../modules/editor-kit/heading-folds-plugin");

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*", toDOM: () => ["p", 0] },
    heading: { group: "block", content: "inline*", attrs: { level: { default: 2 } }, toDOM: () => ["h2", 0] },
    blockquote: { group: "block", content: "block+", toDOM: () => ["blockquote", 0] },
    text: { group: "inline" },
  },
});
const h = (text: string) => schema.node("heading", null, text ? [schema.text(text)] : []);
const p = (text: string) => schema.node("paragraph", null, text ? [schema.text(text)] : []);
const doc = schema.node("doc", null, [h("Eins"), p("a"), p("b"), schema.node("blockquote", null, [h("Innen")]), h("Zwei"), p("c"), h("")]);
const copy = () => {};
const places = (set: DecorationSet) =>
  set
    .find()
    .map((d) => d.from)
    .sort((a, b) => a - b);

test("link symbols after a change are those of drawing the document anew", () => {
  let state = EditorState.create({ doc, schema });
  let set = headingLinkSet(state.doc, copy);
  assert.equal(set.find().length, 3, "headings with text only, also inside blocks");
  const steps: ((s: EditorState) => EditorState["tr"])[] = [
    // Typing in a paragraph and in a heading.
    (s) => s.tr.insertText("xyz", 7),
    (s) => s.tr.insertText("!", 3),
    // A paragraph becomes a heading, a heading a paragraph.
    (s) => s.tr.setBlockType(6, 6, schema.nodes.heading),
    (s) => s.tr.setBlockType(1, 1, schema.nodes.paragraph),
    // The empty heading gets text; a heading's text is deleted.
    (s) => s.tr.insertText("Drei", s.doc.content.size - 1),
    (s) => {
      let at = 0;
      s.doc.descendants((n, pos) => {
        if (n.type.name === "heading" && n.textContent === "Zwei") at = pos;
      });
      return s.tr.delete(at + 1, at + 5);
    },
    // A block split and two joined.
    (s) => s.tr.split(3),
    (s) => s.tr.join(4),
    // Everything replaced.
    (s) => s.tr.replaceWith(0, s.doc.content.size, [h("Neu"), p("x")]),
  ];
  for (const step of steps) {
    const tr = step(state);
    set = nextHeadingLinks(set, tr, copy);
    state = state.apply(tr);
    assert.deepEqual(places(set), places(headingLinkSet(state.doc, copy)), "same symbols as drawn anew");
  }
  // Moving the cursor changes nothing.
  const move = state.tr.setSelection(TextSelection.create(state.doc, 2));
  assert.equal(nextHeadingLinks(set, move, copy), set);
});

test("fold arrows only move while typing inside a section, and are drawn anew when the sections change", () => {
  const folds = schema.node("doc", null, [h("Eins"), p("a"), p("b"), h("Zwei"), p("c")]);
  let state = EditorState.create({ doc: folds, plugins: [headingFoldsPlugin("test")] });
  const before = headingFoldsKey.getState(state)!;
  state = state.apply(state.tr.insertText("typed", 8));
  const typed = headingFoldsKey.getState(state)!;
  assert.ok(sameSections(before.sections, typed.sections));
  const fresh = headingFoldsKey.getState(EditorState.create({ doc: state.doc, plugins: [headingFoldsPlugin("test")] }))!;
  assert.deepEqual(places(typed.decorations), places(fresh.decorations));
  // Everything replaced by the same content (as Yjs does when it syncs):
  // the arrows are there again, not lost in the mapping.
  const fold = (st: EditorState) => headingFoldsKey.getState(st)!.decorations;
  const count = fold(state).find().length;
  assert.ok(count > 0);
  state = state.apply(state.tr.replaceWith(0, state.doc.content.size, state.doc.content));
  assert.equal(fold(state).find().length, count);
  assert.deepEqual(places(fold(state)), places(headingFoldsKey.getState(EditorState.create({ doc: state.doc, plugins: [headingFoldsPlugin("test")] }))!.decorations));
  // A new block in a section changes it.
  state = state.apply(state.tr.split(4));
  assert.equal(sameSections(typed.sections, documentSections(state.doc)), false);
  const split = headingFoldsKey.getState(state)!;
  const again = headingFoldsKey.getState(EditorState.create({ doc: state.doc, plugins: [headingFoldsPlugin("test")] }))!;
  assert.deepEqual(places(split.decorations), places(again.decorations));
});
