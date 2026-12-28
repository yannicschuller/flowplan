// Page setup, page numbers, headings and what lies beside the text of a
// document in the shared Yjs document (modules/office/ui/document/shared.ts).
import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { emptyFooter, footerNumbers, withNumbers, type XmlNode } from "@/modules/office/office-doc-footer";
import { cm, fits, fromCm, inOrder, MARGINS, marginsOf, PAPERS, paperOf, readCm, turned } from "@/modules/office/office-doc-page";
import { textFirst, writePart } from "@/modules/office/ui/document/shared";
import { headings } from "@/modules/office/ui/document/headings";
import { Schema } from "@tiptap/pm/model";
import { EditorState, Plugin, PluginKey } from "@tiptap/pm/state";

const PATTERN = "Seite # von ##";
const text = (node: XmlNode): string => (node.type === "text" ? (node.text ?? "") : (node.elements ?? []).map(text).join(""));
const paragraph = (words: string): XmlNode => ({ type: "element", name: "w:p", elements: [{ type: "element", name: "w:r", elements: [{ type: "element", name: "w:t", elements: [{ type: "text", text: words }] }] }] });
const footer = (...elements: XmlNode[]): XmlNode => ({ type: "element", name: "document", elements: [{ type: "element", name: "w:ftr", elements }] });
const inside = (part: XmlNode) => part.elements![0].elements!;

test("page numbers: set, read again, changed and taken away", () => {
  assert.equal(footerNumbers(undefined), null);
  assert.equal(footerNumbers(emptyFooter()), null);
  for (const place of ["left", "center", "right"] as const)
    for (const total of [false, true]) {
      const made = withNumbers(emptyFooter(), { place, total }, PATTERN);
      assert.deepEqual(footerNumbers(made), { place, total });
      assert.equal(inside(made).length, 1);
    }
  const first = withNumbers(emptyFooter(), { place: "left", total: true }, PATTERN);
  assert.match(text(first), /^Seite .*PAGE.* von .*NUMPAGES/);
  const second = withNumbers(first, { place: "right", total: false }, PATTERN);
  assert.deepEqual(footerNumbers(second), { place: "right", total: false });
  assert.equal(inside(second).length, 1);
  const none = withNumbers(second, null, PATTERN);
  assert.equal(footerNumbers(none), null);
  assert.deepEqual(inside(none).map(({ name }) => name), ["w:p"]);
});

test("page numbers: what else is in the footer stays", () => {
  const own = footer(paragraph("Muster GmbH"));
  const made = withNumbers(own, { place: "center", total: false }, PATTERN);
  assert.equal(text(inside(made)[0]), "Muster GmbH");
  assert.equal(inside(made).length, 2);
  assert.deepEqual(withNumbers(made, null, PATTERN), own);
  // Between other words it is the file's own and is left alone.
  const line = inside(withNumbers(emptyFooter(), { place: "left", total: false }, PATTERN))[0];
  const mixed = footer({ ...line, elements: [...paragraph("Angebot 2030 für die Muster GmbH, Berlin").elements!, ...line.elements!] });
  assert.equal(footerNumbers(mixed), "own");
  assert.match(text(withNumbers(mixed, null, PATTERN)), /Muster GmbH/);
  // Every language's own pattern is recognised again.
  for (const pattern of ["第 # 页，共 ## 页", "第 # 頁，共 ## 頁", "पेज # / ##", "Страница # из ##"]) assert.deepEqual(footerNumbers(withNumbers(emptyFooter(), { place: "center", total: true }, pattern)), { place: "center", total: true }, pattern);
});

test("paper and margins", () => {
  const a4 = PAPERS.find(({ id }) => id === "a4")!;
  assert.equal(paperOf(a4)?.id, "a4");
  assert.deepEqual(turned(a4, true), { width: a4.height, height: a4.width });
  assert.equal(paperOf(turned(a4, true))?.id, "a4");
  assert.deepEqual(turned(turned(a4, true), false), { width: a4.width, height: a4.height });
  assert.equal(paperOf({ width: 5000, height: 5000 }), null);
  for (const { id, margins } of MARGINS) assert.equal(marginsOf(margins)?.id, id);
  assert.equal(readCm("2,5"), fromCm(2.5));
  assert.equal(readCm(" 2.5 cm "), fromCm(2.5));
  assert.equal(Math.round(cm(readCm("1,27")!) * 100), 127);
  for (const wrong of ["", "a", "-1", "200", "1,2,3"]) assert.equal(readCm(wrong), null);
  assert.equal(fits(a4, MARGINS[0].margins), true);
  assert.equal(fits(a4, { ...MARGINS[0].margins, left: fromCm(18) }), false);
});

test("a section's setup is written in the order Word wants", () => {
  const names = (setup: { elements: { name: string }[] }) => setup.elements.map(({ name }) => name);
  const setup = { name: "w:sectPr", elements: ["w:pgSz", "w:pgMar", "w:docGrid", "w:footerReference", "w:headerReference"].map((name) => ({ name })) };
  assert.deepEqual(names(inOrder(setup)), ["w:headerReference", "w:footerReference", "w:pgSz", "w:pgMar", "w:docGrid"]);
  assert.equal(inOrder(null), null);
});

test("headings by the style's name, not its id", () => {
  type Each = Parameters<Parameters<typeof headings>[0]["state"]["doc"]["descendants"]>[0];
  const node = (styleId: string | undefined, textContent: string, more = {}) => ({ type: { name: "paragraph" }, attrs: { sdBlockId: textContent, paragraphProperties: { styleId, ...more } }, textContent, descendants: (each: Each) => each({ type: { name: "text" }, attrs: {}, textContent, isText: true, descendants: () => {} }, 1) });
  const nodes = [node("berschrift1", "Eins"), node("berschrift2", " "), node(undefined, "Text"), node("Heading2", "Zwei"), node(undefined, "Drei", { outlineLvl: 2 }), node("berschrift1", "Vier", { outlineLvl: 9 })];
  const core = {
    converter: { linkedStyles: [{ id: "berschrift1", type: "paragraph", definition: { attrs: { name: "heading 1" } } }, { id: "berschrift2", type: "paragraph", definition: { attrs: { name: "heading 2" } } }] },
    state: { doc: { descendants: (each: Each) => nodes.forEach((n, i) => each(n, i)) } },
  };
  assert.deepEqual(headings(core).map(({ level, text }) => [level, text]), [[1, "Eins"], [2, "Zwei"], [3, "Drei"], [1, "Vier"]]);
  assert.equal(headings(core)[1].start, 3 + 2);
});

test("a part that comes together with text is told after the text", () => {
  const theirs = new Y.Doc(),
    mine = new Y.Doc();
  textFirst(mine);
  const seen: string[] = [];
  mine.getMap("parts").observe((event) => seen.push(`${[...event.changes.keys.keys()].join()} ${mine.getText("text").toString()}`));
  mine.on("afterTransaction", () => seen.push("transaction"));
  theirs.transact(() => {
    theirs.getMap("parts").set("word/footnotes.xml", { v: 1 });
    theirs.getText("text").insert(0, "Neu");
  });
  Y.applyUpdate(mine, Y.encodeStateAsUpdate(theirs));
  assert.deepEqual(seen, ["transaction", "word/footnotes.xml Neu"]);
  // One's own at once, as before.
  seen.length = 0;
  mine.getMap("parts").set("own", 1);
  assert.equal(seen[0], "own Neu");
});

test("a written part reaches everybody and this window as well, and can be undone", () => {
  const doc = new Y.Doc();
  textFirst(doc);
  const origin = {};
  const undo = new Y.UndoManager([doc.getMap("parts")], { trackedOrigins: new Set([origin]) });
  const schema = new Schema({ nodes: { doc: { content: "text*" }, text: {} } });
  const held = new Plugin({ key: new PluginKey<{ undoManager: Y.UndoManager }>("y-undo"), state: { init: () => ({ undoManager: undo }), apply: (_, same) => same } });
  const core = { state: EditorState.create({ schema, plugins: [held] }) };
  const heard: boolean[] = [];
  doc.getMap("parts").observe((_, transaction) => heard.push(transaction.local));
  writePart(doc, core, "word/footer1.xml", emptyFooter());
  const part = doc.getMap<{ v: number; data: XmlNode }>("parts").get("word/footer1.xml")!;
  assert.equal(part.v, 1);
  assert.deepEqual(part.data, emptyFooter());
  undo.undo();
  assert.equal(doc.getMap("parts").has("word/footer1.xml"), false);
  assert.deepEqual(heard, [false, false]);
});
