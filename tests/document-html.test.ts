// The HTML of a document as the server writes it with every save: without a
// DOM, and for the blocks that changed only (lib/html-writer.ts, stateHtml()).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import * as Y from "yjs";
import { DOMSerializer, Fragment, Node as PMNode, type Attrs, type Mark, type NodeType } from "@tiptap/pm/model";
import { documentSchema } from "../lib/document-schema";
import { cleanHtml, htmlState, jsonHtml, stateHtml } from "../lib/document-server";

const schema = documentSchema();
const window = new Window();
// The same through a DOM, as an editor or a browser would write it.
function throughDom(json: Record<string, unknown>) {
  const wrap = window.document.createElement("div");
  DOMSerializer.fromSchema(schema).serializeFragment(
    PMNode.fromJSON(schema, json).content,
    { document: window.document as unknown as Document },
    wrap as unknown as HTMLElement,
  );
  return wrap.innerHTML;
}
const outcome = (write: () => string) => {
  try {
    return write();
  } catch (error) {
    return `refused: ${(error as Error).message}`;
  }
};

// Values an attribute may hold, among them what has to be escaped and styles
// a DOM writes in its own way.
const VALUES: unknown[] = [undefined, null, "", `a & <b> "c" 'd'\u00a0\n&amp;`, "red", "#FF0000", "color:RED;background : url(x)", "center", 3, "3", true, false, [120], ["u1"], { icon: "star", rows: [1] }, '{"a":"<b>"}', "https://example.org/?a=1&b=2", "/api/files/x", "2026-01-31", "left; position: fixed"];
// Those of the type's attributes that may hold the value.
const attrsOf = (type: NodeType | Mark["type"], value: unknown): Attrs =>
  Object.fromEntries(
    Object.keys((type.spec.attrs as object) || {})
      .map((name) => [name, value])
      .filter(([name]) => value !== undefined && !outcome(() => String(type.create({ [name as string]: value }))).startsWith("refused")),
  );
const filled = (type: NodeType, attrs: Attrs): PMNode => {
  const text = schema.text('Text & <i> "q"\u00a0 ü 🎉');
  if (type.isLeaf) return type.create(attrs);
  if (type.inlineContent) return type.create(attrs, type.contentMatch.matchType(schema.nodes.text) ? text : null);
  return type.createAndFill(attrs, type.validContent(Fragment.from(schema.nodes.paragraph.create(null, text))) ? schema.nodes.paragraph.create(null, text) : null) ?? type.create(attrs);
};

test("every block, every inline element and every mark is written as a DOM writes it", () => {
  let written = 0;
  const compare = (node: PMNode, what: string) => {
    const json = { type: "doc", content: [node.toJSON()] };
    const expected = outcome(() => throughDom(json));
    assert.equal(outcome(() => jsonHtml(json)), expected, what);
    if (!expected.startsWith("refused")) written++;
    return !expected.startsWith("refused");
  };
  const { doc, text, ...types } = schema.nodes;
  assert.ok(doc && text && Object.keys(types).length > 50);
  for (const type of Object.values(types)) {
    let shown = 0;
    for (const value of VALUES) if (compare(filled(type, attrsOf(type, value)), `${type.name} ${JSON.stringify(value)}`)) shown++;
    assert.ok(shown, `${type.name} was written at least once`);
    // One attribute at a time: some hide the others.
    for (const name of Object.keys((type.spec.attrs as object) || {}))
      for (const value of VALUES.slice(1)) if (name in attrsOf(type, value)) compare(filled(type, { [name]: value }), `${type.name}.${name} ${JSON.stringify(value)}`);
  }
  for (const type of Object.values(schema.marks))
    for (const value of VALUES) {
      const mark = type.create(attrsOf(type, value));
      // Marks that go on, end and begin again over a text.
      const part = (words: string, ...marks: Mark[]) => schema.text(words, marks);
      const bold = schema.marks.bold.create();
      compare(schema.nodes.paragraph.create(null, [part("a", mark), part("b<", ...mark.addToSet([bold])), part("c", bold), part("d"), part("e", mark)]), `${type.name} ${JSON.stringify(value)}`);
    }
  assert.ok(written > 1000, String(written));
});

const paragraphs = (n: number) => Array.from({ length: n }, (_, i) => `<p>Absatz ${i} <strong>fett</strong></p>`).join("");
const opened = (html: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  return doc;
};
const whole = (doc: Y.Doc) => stateHtml(doc);

test("a save writes the changed blocks and gives the HTML of the whole document", (t) => {
  const doc = opened(
    `<h2>Titel</h2><p>gleich</p><p>gleich</p><p></p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Aufgabe</p></li></ul><details open=""><summary>Mehr</summary><p>innen</p></details><table><tbody><tr><td><p>Zelle</p></td></tr></tbody></table><pre><code class="language-go">a &lt; b\n</code></pre><p><a href="https://example.org">Link</a><br>Ende</p>${paragraphs(20)}`,
  );
  const body = doc.getXmlFragment("default");
  // What reaches the sanitizer, by the text it holds.
  const parsed: string[] = [];
  const parse = JSON.stringify;
  const save = (key = "page::1") => {
    parsed.length = 0;
    const spy = t.mock.method(PMNode, "fromJSON", function (this: unknown, s: never, json: never) {
      parsed.push(parse(json));
      return Reflect.apply(original, PMNode, [s, json]) as PMNode;
    });
    try {
      return stateHtml(doc, key);
    } finally {
      spy.mock.restore();
    }
  };
  const original = PMNode.fromJSON;
  const documents = () => parsed.filter((json) => json.includes('"type":"doc"')).length;
  assert.equal(save(), whole(doc));
  // Two blocks of the same content are written once.
  assert.equal(documents(), body.length - 1);
  save();
  assert.equal(documents(), 0, "nothing changed");
  // A letter: one block.
  ((body.get(10) as Y.XmlElement).get(0) as Y.XmlText).insert(2, "x & <b>");
  assert.equal(save(), whole(doc));
  assert.match(save(), /x &amp; &lt;b&gt;/);
  ((body.get(10) as Y.XmlElement).get(0) as Y.XmlText).insert(2, "y");
  save();
  assert.equal(documents(), 1);
  // Deleted, moved and added blocks, and the one that stands twice.
  body.delete(0, 2);
  assert.equal(save(), whole(doc));
  assert.equal(documents(), 0);
  const added = new Y.XmlElement("paragraph");
  added.insert(0, [new Y.XmlText("neu")]);
  body.insert(3, [added]);
  assert.equal(save(), whole(doc));
  assert.equal(documents(), 1);
  // Another document knows nothing of this one.
  assert.equal(save("page::2"), whole(doc));
  assert.ok(documents() > 10);
  doc.destroy();
});

test("the saved blocks of one document never show in another, and a document without blocks is empty", () => {
  const a = opened("<p>eins</p><p>zwei</p>"),
    b = opened("<p>zwei</p>"),
    none = new Y.Doc();
  assert.equal(stateHtml(a, "same"), "<p>eins</p><p>zwei</p>");
  assert.equal(stateHtml(b, "same"), "<p>zwei</p>");
  assert.equal(stateHtml(a, "same"), "<p>eins</p><p>zwei</p>");
  assert.equal(stateHtml(none, "same"), whole(none));
  for (const doc of [a, b, none]) doc.destroy();
});

test("the state writes the HTML that goes through the sanitizer as one", () => {
  const html = `<p onclick="x()">a</p><p style="position: fixed; color: red">b</p><iframe src="https://evil.example/"></iframe><p><img src="javascript:alert(1)"></p>`;
  const doc = opened(html);
  assert.equal(stateHtml(doc, "sanitized"), whole(doc));
  assert.equal(cleanHtml(stateHtml(doc, "sanitized")), stateHtml(doc, "sanitized"));
  doc.destroy();
});
