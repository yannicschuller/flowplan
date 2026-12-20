// Moving blocks on a phone (#1315): "Blöcke anordnen" shows each block of
// the page's top level as a row; dragging a row or ↑/↓ moves its block one
// transaction at a time, and "Verschieben nach …" lists every place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@tiptap/pm/state";
import type { Node } from "@tiptap/pm/model";
import { documentSchema } from "../modules/document-model/document-schema";
import { changeBlocks } from "../modules/document-model/document-blocks";
import { arrangeGap, arrangeStep, arrangeTarget, blockPreview, isBlankParagraph } from "../modules/documents/block-arrange";

const schema = documentSchema();
const p = (text = "") => schema.nodes.paragraph.create(null, text ? schema.text(text) : undefined);
const h = (level: number, text: string) => schema.nodes.heading.create({ level }, schema.text(text));
const li = (text: string) => schema.nodes.listItem.create(null, p(text));
const ul = (...items: string[]) => schema.nodes.bulletList.create(null, items.map(li));
const doc = (...nodes: Node[]) => schema.nodes.doc.create(null, nodes);
const rows = (d: Node) => {
  const out: { pos: number; end: number; node: Node }[] = [];
  d.forEach((node, offset) => out.push({ pos: offset, end: offset + node.nodeSize, node }));
  return out;
};
const texts = (d: Node) => rows(d).map((r) => r.node.textContent);
// What a drop of row `from` into gap `gap` does to the page.
const drop = (d: Node, from: number, gap: number) => {
  const state = EditorState.create({ schema, doc: d });
  const blocks = rows(d);
  const target = arrangeTarget(blocks, from, gap);
  if (target === null) return null;
  return state.apply(changeBlocks(state, [blocks[from].pos], "move", target)).doc;
};

test("a row dropped into any gap lands there; its own gaps leave it in place", () => {
  const d = doc(p("A"), p("B"), p("C"), p("D"));
  assert.deepEqual(texts(drop(d, 0, 2)!), ["B", "A", "C", "D"]);
  assert.deepEqual(texts(drop(d, 0, 4)!), ["B", "C", "D", "A"]);
  assert.deepEqual(texts(drop(d, 3, 0)!), ["D", "A", "B", "C"]);
  assert.deepEqual(texts(drop(d, 2, 1)!), ["A", "C", "B", "D"]);
  assert.equal(drop(d, 1, 1), null);
  assert.equal(drop(d, 1, 2), null);
  assert.equal(arrangeTarget(rows(d), -1, 0), null);
  assert.equal(arrangeTarget(rows(d), 0, 5), null);
});

test("↑/↓ on a row: one place, nothing past the ends", () => {
  const d = doc(p("A"), h(2, "B"), ul("C1", "C2"));
  assert.equal(arrangeStep(3, 0, -1), null);
  assert.equal(arrangeStep(3, 2, 1), null);
  assert.deepEqual(texts(drop(d, 1, arrangeStep(3, 1, -1)!)!), ["B", "A", "C1C2"]);
  assert.deepEqual(texts(drop(d, 1, arrangeStep(3, 1, 1)!)!), ["A", "C1C2", "B"]);
  // A whole list moves as one row.
  assert.deepEqual(texts(drop(d, 2, arrangeStep(3, 2, -1)!)!), ["A", "C1C2", "B"]);
});

test("the gap under the finger: by the middles of the other rows", () => {
  const boxes = [0, 50, 100, 150].map((top) => ({ top, bottom: top + 50 }));
  // Dragging row 1: above the first row's middle → gap 0, between rows 2
  // and 3 → gap 3, below all → gap 4.
  assert.equal(arrangeGap(boxes, 1, 10), 0);
  assert.equal(arrangeGap(boxes, 1, 140), 3);
  assert.equal(arrangeGap(boxes, 1, 400), 4);
  // Over its own place: one of its own gaps (no move).
  assert.ok([1, 2].includes(arrangeGap(boxes, 1, 75)));
});

test("a row's line: the words of its text blocks, cut with …, nothing for an image", () => {
  assert.equal(blockPreview(ul("Milch", "Brot")), "Milch Brot");
  assert.equal(blockPreview(p("  viel   Platz  ")), "viel Platz");
  assert.equal(blockPreview(p("x".repeat(100)), 10), `${"x".repeat(9)}…`);
  assert.equal(blockPreview(schema.nodes.image.create({ src: "/api/files/x.png", alt: "" })), "");
  assert.equal(blockPreview(schema.nodes.image.create({ src: "/api/files/x.png", alt: "Skizze" })), "Skizze");
  assert.equal(isBlankParagraph(p()), true);
  assert.equal(isBlankParagraph(p("x")), false);
  assert.equal(isBlankParagraph(h(1, "x")), false);
});
