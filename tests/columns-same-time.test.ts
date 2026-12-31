// Two people who change the number of columns of one layout at the same time:
// the columns both sides leave are more or fewer than a layout has, and no
// text may go with them (lib/columns-block.ts HELD_COLUMNS).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { closeWindow, open } from "./helpers/document-editor";

const { htmlState } = await import("../lib/document-server");
after(() => closeWindow());
const cols = (...x: string[]) => `<div data-columns="true">${x.map((i) => `<div data-column="true">${i}</div>`).join("")}</div>`;
const copyOf = (doc: Y.Doc) => {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  return copy;
};
const docOf = (html: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  return doc;
};

// Every way two people change the number of columns at once.
test("two people who change the number of columns at the same time lose no text", () => {
  const run2 = (html: string, a: (doc: Y.Doc) => void, b: (doc: Y.Doc) => void) => {
    const base = docOf(html);
    const [one, two] = [copyOf(base), copyOf(base)];
    a(one);
    b(two);
    const editor = open(base);
    Y.applyUpdate(base, Y.encodeStateAsUpdate(one), "remote");
    Y.applyUpdate(base, Y.encodeStateAsUpdate(two), "remote");
    const received = editor.state.doc.textContent;
    // This person's next change there puts the layout in order.
    let at = -1;
    editor.state.doc.descendants((n, pos) => void (n.isText && n.text === "C" && (at = pos)));
    editor.view.dispatch(editor.state.tr.insertText("!", at));
    const count = editor.state.doc.child(1).type.name === "columns" ? editor.state.doc.child(1).childCount : 0;
    const text = editor.state.doc.textContent;
    editor.destroy();
    return { received, text, count };
  };
  const layout = (doc: Y.Doc) => doc.getXmlFragment("default").get(1) as Y.XmlElement;
  const add = (text: string) => (doc: Y.Doc) => {
    const column = new Y.XmlElement("column"),
      paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText(text)]);
    column.insert(0, [paragraph]);
    layout(doc).insert(layout(doc).length, [column]);
  };
  const three = `<p>Vor</p>${cols("<p>A</p>", "<p>B</p>", "<p>C</p>")}`;
  const added = run2(three, add("D"), add("E"));
  assert.match(added.received, /^VorABC(DE|ED)$/);
  assert.match(added.text, /^VorAB!C(DE|ED)$/);
  assert.equal(added.count, 4); // the most a layout has (#1955)
  const removed = run2(three, (doc) => layout(doc).delete(0, 1), (doc) => layout(doc).delete(1, 1));
  assert.deepEqual(removed, { received: "VorC", text: "Vor!C", count: 0 });
});
