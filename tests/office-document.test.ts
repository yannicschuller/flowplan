// The parts of the text document editor that need no browser: who begins,
// what is sent when and what later ones start from (modules/office/office-doc-sync.ts),
// documents the library cannot take (modules/office/office-doc-repair.ts), what saving
// loses and the toolbar's lists.
import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { Schema } from "prosemirror-model";
import type { ChannelUpdate } from "@/modules/office/office-channel";
import { DocSync, pack, unpack } from "@/modules/office/office-doc-sync";
import { EditorState, Plugin, type Transaction } from "prosemirror-state";
import { record, replay, type Recorded } from "@/modules/office/ui/document/view";
import { keepEndnotes, repairDocument, type DocJson } from "@/modules/office/office-doc-repair";
import { docxLosses, pictureIn, zipEntries } from "@/modules/office/office-doc-losses";
import { orderedStyles, styleName } from "@/modules/office/office-doc-format";
import { blankOfficeFile } from "@/modules/office/office-blank";

const de = (german: string) => german;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

// The server: one order, everybody gets every update once.
class Room {
  log: { from: Window; data: Uint8Array }[] = [];
  windows: Window[] = [];
  // Off: what is pushed waits on its way.
  online = true;
  deliver() {
    for (const window of this.windows)
      while (window.seen < this.log.length) {
        const { from, data } = this.log[window.seen++];
        window.hear.forEach((listener) => listener({ seq: window.seen, mine: from === window, user: null, data }));
      }
  }
}
class Window {
  seen = 0;
  out: Uint8Array[] = [];
  hear = new Set<(update: ChannelUpdate) => void>();
  constructor(private room: Room) {
    room.windows.push(this);
  }
  push(data: Uint8Array) {
    this.out.push(data);
    if (this.room.online) this.send();
  }
  send() {
    for (const data of this.out.splice(0)) this.room.log.push({ from: this, data });
    queueMicrotask(() => this.room.deliver());
  }
  get pending() {
    return this.out.length;
  }
  // What it is not done with yet.
  held = 0;
  hold(work: Promise<unknown>) {
    this.held++;
    work
      .finally(() => {
        this.held--;
      })
      .catch(console.error);
  }
  on(_event: "update", listener: (update: ChannelUpdate) => void) {
    this.hear.add(listener);
    return () => {
      this.hear.delete(listener);
    };
  }
}
const text = (doc: Y.Doc) => doc.getText("t");
// A person with the file open: a document made of the file ("base"), and
// again of the seed when somebody else's counts.
async function person(room: Room, state: Uint8Array | null = null, long = 0) {
  const channel = new Window(room);
  const own: string[] = [];
  let started: DocSync | null = null;
  const me = {
    channel,
    own,
    seeds: 0,
    doc: new Y.Doc(),
    get sync() {
      assert.ok(started);
      return started;
    },
    type(words: string) {
      me.sync.touch();
      own.push(words);
      text(me.doc).insert(0, words);
    },
  };
  started = await DocSync.from(
    {
      channel,
      onOwnSeed: () => {
        own.length = 0;
      },
      onSeed: () => {
        me.seeds++;
        const again = me.sync.document(true);
        const words = own.splice(0);
        if (words.length) me.sync.touch();
        words.forEach((word) => text(again).insert(0, word));
        me.doc = again;
        me.sync.join(again);
        me.sync.send();
      },
    },
    state,
  );
  me.doc = me.sync.document();
  if (!me.sync.seeded) text(me.doc).insert(0, `base${"x".repeat(long)}`);
  me.sync.join(me.doc);
  return me;
}

test("a document is only sent once somebody changes it", async () => {
  const room = new Room();
  const anna = await person(room);
  // What the library does by itself while opening.
  anna.doc.getMap("meta").set("opened", 1);
  anna.sync.send();
  await wait(150);
  assert.equal(room.log.length, 0);
  anna.type("A");
  await wait(200);
  assert.equal(room.log.length, 2, "the seed, then the change");
  assert.equal((await unpack(room.log[0].data)).seed, true);
  assert.equal((await unpack(room.log[1].data)).seed, false);
  assert.equal(anna.doc.getMap("meta").get("opened"), 1);
  assert.equal(text(anna.sync.server).toString(), "Abase");
});

test("somebody else's first change replaces the own copy of the file", async () => {
  const room = new Room();
  const anna = await person(room, null, 9000),
    ben = await person(room, null, 9000);
  anna.type("A");
  await wait(250);
  assert.equal(ben.seeds, 1);
  assert.equal(text(ben.doc).toString().slice(0, 6), "Abasex", "not twice");
  ben.type("B");
  await wait(250);
  assert.equal(text(anna.doc).toString().slice(0, 7), "BAbasex");
  assert.equal(room.log.filter(({ data }) => data[0] & 1).length, 1);
});

test("two who begin at the same moment end with one text and both changes", async () => {
  const room = new Room();
  const anna = await person(room, null, 9000),
    ben = await person(room, null, 9000);
  room.online = false;
  anna.type("A");
  ben.type("B");
  await wait(200);
  anna.type("C");
  ben.type("D");
  assert.deepEqual([anna.channel.pending, ben.channel.pending], [1, 1], "changes wait until it is clear what they build on");
  room.online = true;
  ben.channel.send();
  anna.channel.send();
  await wait(400);
  const all = [anna.doc, ben.doc, anna.sync.server, ben.sync.server].map((doc) => text(doc).toString().replace(/x+$/, ""));
  assert.equal(new Set(all).size, 1, all.join(" / "));
  assert.equal([...all[0].replace("base", "")].sort().join(""), "ABCD");
  assert.deepEqual([anna.seeds, ben.seeds], [1, 0]);
  // Somebody who comes later and has to go through every update.
  const cleo = new DocSync({ channel: new Window(room), onSeed: () => {} });
  room.deliver();
  await cleo.settled();
  assert.equal(text(cleo.document()).toString().replace(/x+$/, ""), all[0]);
});

test("a window that goes before its seed is answered sends what was written behind it", async () => {
  const room = new Room();
  const anna = await person(room, null, 9000),
    ben = await person(room, null, 9000);
  room.online = false;
  anna.type("A");
  ben.type("B");
  await wait(200);
  anna.sync.send(true);
  ben.sync.send(true);
  assert.deepEqual([anna.channel.pending, ben.channel.pending], [2, 2]);
  // Anna is gone for good; Ben, who comes second, stayed after all.
  room.windows.shift();
  room.online = true;
  anna.channel.send();
  ben.channel.send();
  await wait(300);
  const cleo = new DocSync({ channel: new Window(room), onSeed: () => {} });
  room.deliver();
  await cleo.settled();
  assert.deepEqual([ben.doc, ben.sync.server, cleo.server].map((doc) => text(doc).toString().replace(/x+$/, "")).map((all) => [...all.replace("base", "")].sort().join("")), ["AB", "AB", "AB"]);
});

test("a window that is left while another's document wins is not done before its changes are made there", async () => {
  const room = new Room();
  const anna = await person(room, null, 9000),
    ben = await person(room, null, 9000);
  room.online = false;
  anna.type("A");
  ben.type("B");
  await wait(200);
  // Ben leaves the editor: only his own document is on its way.
  ben.sync.send();
  room.online = true;
  anna.channel.send();
  ben.channel.send();
  let seen = 0;
  while (ben.channel.seen < 2) await wait(0);
  // Both are answered, but Anna's is still being unpacked.
  if (!ben.sync.seeded) seen = ben.channel.held;
  assert.ok(ben.sync.seeded || seen > 0, "held until it is known what counts");
  while (ben.channel.held) await wait(1);
  assert.equal(ben.seeds, 1);
  await wait(200);
  assert.equal([...text(anna.sync.server).toString().replace(/x+$/, "").replace("base", "")].sort().join(""), "AB");
});

test("changes taken along to another view: every letter, though the library adds to each transaction", () => {
  const schema = new Schema({ nodes: { doc: { content: "p" }, p: { content: "(run|text)*" }, run: { content: "text*", inline: true, group: "run" }, text: {} } });
  // As the library does it: letters without a run get one.
  const wrap = new Plugin({
    appendTransaction: (_all, _old, { tr, doc }) => {
      doc.firstChild!.forEach((node, at) => {
        if (node.isText) tr.replaceWith(at + 1, at + 1 + node.nodeSize, schema.node("run", null, [node]));
      });
      return tr.docChanged ? tr : null;
    },
  });
  const view = () => {
    const heard = new Set<(event: { transaction: Transaction }) => void>();
    const core = {
      schema,
      state: EditorState.create({ schema, doc: schema.node("doc", null, [schema.node("p")]), plugins: [wrap] }),
      on: (_event: string, listener: (event: { transaction: Transaction }) => void) => heard.add(listener),
      off: () => {},
      view: {
        dispatch: (tr: Transaction) => {
          core.state = core.state.apply(tr);
          heard.forEach((listener) => listener({ transaction: tr }));
        },
      },
    };
    return core;
  };
  const from = view(),
    to = view(),
    steps: Recorded = [];
  const as = (core: typeof from) => ({ core: () => core });
  record(as(from), steps, () => true);
  for (const letter of "Wort") from.view.dispatch(from.state.tr.insertText(letter, from.state.doc.firstChild!.childCount ? from.state.doc.content.size - 2 : 1));
  assert.equal(from.state.doc.textContent, "Wort");
  assert.equal(replay(as(to), steps), true);
  assert.equal(to.state.doc.textContent, "Wort");
  // What has no place there any more is told, the rest is made.
  const { make, json } = steps[0][0];
  assert.equal(replay(as(to), [[{ make, json: { ...json, from: 900, to: 900 } }], steps[1]]), false);
  assert.notEqual(to.state.doc.textContent, "Wort");
});

test("the state has what the server has and nothing that still waits here", async () => {
  const room = new Room();
  const anna = await person(room, null, 200_000);
  anna.type("A");
  await wait(250);
  anna.sync.touch();
  text(anna.doc).insert(0, "later ");
  assert.equal(anna.sync.waiting, true);
  const state = await anna.sync.state();
  assert.ok(state.length < 5000, "packed");
  const ben = await person(room, state);
  assert.equal(ben.sync.seeded, true);
  assert.equal(text(ben.doc).toString().slice(0, 5), "Abase");
  // Updates from before the state change nothing, the ones after do.
  await wait(250);
  assert.equal(text(ben.doc).toString().slice(0, 11), "later Abase");
  assert.equal(ben.seeds, 0);
});

test("changes in quick succession go as one, and large ones packed", async () => {
  const room = new Room();
  const anna = await person(room);
  anna.type("A");
  await wait(250);
  const before = room.log.length;
  for (let i = 0; i < 20; i++) anna.type("z");
  await wait(250);
  assert.equal(room.log.length - before, 1);
  const data = new Uint8Array(50_000);
  const packed = await pack({ seed: true, data });
  assert.ok(packed.length < 1000);
  assert.deepEqual(await unpack(packed), { seed: true, data });
});

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    run: { group: "inline", inline: true, content: "inline*" },
    text: { group: "inline" },
    sequenceField: { group: "inline", inline: true, atom: true },
    passthroughBlock: { group: "block", atom: true },
    passthroughInline: { group: "inline", inline: true, atom: true, attrs: { originalName: { default: null }, originalXml: { default: null } } },
  },
});
test("a document that breaks the library's own rules is made to fit", () => {
  const said = (text: string): DocJson => ({ type: "text", text });
  const broken: DocJson = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "run", content: [said("a"), { type: "passthroughBlock" }] }, { type: "sequenceField", content: [{ type: "run", content: [said("1")] }] }] },
      { type: "unheardOf", content: [{ type: "paragraph", content: [said("b")] }] },
    ],
  };
  const doc = schema.nodeFromJSON(repairDocument(broken, schema));
  doc.check();
  assert.equal(doc.textContent, "ab");
  assert.equal(doc.toString(), 'doc(paragraph(run("a", passthroughInline), sequenceField), paragraph("b"))');
});
test("references to endnotes are written as they were read", () => {
  const kept = keepEndnotes({ type: "paragraph", content: [{ type: "endnoteReference", attrs: { id: 2, customMarkFollows: null } }] });
  assert.deepEqual(kept.content?.[0].attrs, { originalName: "w:endnoteReference", originalXml: { type: "element", name: "w:endnoteReference", attributes: { "w:id": "2" }, elements: [] } });
});

test("a signature is lost, and only a signed file says so", async () => {
  const file = new Uint8Array(blankOfficeFile("docx"));
  assert.ok(zipEntries(file).some(({ name }) => name === "word/document.xml"));
  assert.deepEqual(await docxLosses(file, de), []);
  // A directory with one more name in it.
  const name = new TextEncoder().encode("_xmlsignatures/sig1.xml");
  const signed = new Uint8Array(46 + name.length + 22),
    view = new DataView(signed.buffer);
  view.setUint32(0, 0x02014b50, true);
  view.setUint16(28, name.length, true);
  signed.set(name, 46);
  view.setUint32(46 + name.length, 0x06054b50, true);
  view.setUint32(46 + name.length + 16, 0, true);
  assert.equal((await docxLosses(signed, de)).length, 1);
  assert.deepEqual(await docxLosses(new Uint8Array(10), de), []);
});

test("pictures lose their link and their mark as a change, text does not", () => {
  const link = (inner: string) => `<w:p><w:hyperlink r:id="rId1"><w:r>${inner}</w:r></w:hyperlink><w:r><w:drawing><a/></w:drawing></w:r></w:p>`;
  assert.equal(pictureIn(link("<w:t>x</w:t>"), ["hyperlink"]), false);
  assert.equal(pictureIn(link("<w:drawing><a/></w:drawing>"), ["hyperlink"]), true);
  // The mark of a changed paragraph end has nothing in it.
  assert.equal(pictureIn('<w:rPr><w:ins w:id="1"/></w:rPr><w:drawing/>', ["ins"]), false);
  assert.equal(pictureIn('<w:del w:id="1"><w:r><w:pict/></w:r></w:del>', ["ins", "del"]), true);
});

test("paragraph styles: the known ones first, Word's inner ones left out", () => {
  const style = (name: string, type = "paragraph") => ({ id: name.replace(/ /g, ""), type, definition: { attrs: { name } } });
  const all = ["toc 1", "Angebot", "heading 2", "header", "Title", "heading 1", "Normal", "List Bullet", "heading 9"].map((name) => style(name));
  assert.deepEqual(
    orderedStyles([...all, style("Strong", "character")]).map((s) => styleName(s, de)),
    ["Standard", "Titel", "Überschrift 1", "Überschrift 2", "Angebot"],
  );
});
