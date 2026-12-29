// Two people write the same text at once and one of the two stays: the one
// whose text went is told, with it, and nobody else (whiteboard, spreadsheet,
// presentation; a text document merges letter by letter).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as Y from "yjs";
import init, { Model } from "@ironcalc/wasm";
import { watchTexts } from "../lib/whiteboard-lost-text";
import { Session, type SessionInfo } from "../components/office/sheet/session";
import type { Op } from "../components/office/sheet/ops";
import { OwnTexts, type Op as SlideOp, type Para } from "../components/office/slides/model";

type Items = Y.Map<Y.Map<unknown>>;
function boards() {
  const first = new Y.Doc();
  (first.getMap("items") as Items).set("n", new Y.Map<unknown>(Object.entries({ type: "sticky", x: 0, text: "Eins" })));
  const people = [1, 2, 3].map((client) => {
    const doc = new Y.Doc();
    doc.clientID = client;
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(first), "remote");
    const items = doc.getMap("items") as Items;
    const lost: string[] = [],
      shown: string[] = [];
    watchTexts(items, { lost: (text) => lost.push(text), replaced: (_id, text) => shown.push(text) });
    return { doc, items, lost, shown, note: () => items.get("n")!, text: () => String(items.get("n")!.get("text")) };
  });
  type Person = (typeof people)[number];
  // Letter by letter, as the field writes it.
  const type = (who: Person, more: string) => {
    for (const letter of more) who.doc.transact(() => who.note().set("text", who.text() + letter), "local");
  };
  const meet = (...who: Person[]) => {
    const updates = who.map((p) => Y.encodeStateAsUpdate(p.doc));
    for (const p of who) for (const update of updates) Y.applyUpdate(p.doc, update, "remote");
  };
  return { people, type, meet };
}

test("whiteboard: the text that went is told to its author only, once", () => {
  const { people, type, meet } = boards();
  const [a, b, c] = people;
  type(a, " AAA");
  type(b, " BBB");
  meet(a, b, c);
  assert.equal(a.text(), b.text());
  const [winner, loser] = a.text() === "Eins AAA" ? [a, b] : [b, a];
  assert.equal(loser.lost.join(), loser === a ? "Eins AAA" : "Eins BBB");
  assert.equal(loser.shown.at(-1), winner.text());
  assert.deepEqual([winner.lost, c.lost], [[], []]);
  assert.deepEqual(winner.shown, []);
  // The same again: nothing more.
  meet(a, b, c);
  assert.equal(loser.lost.length, 1);
});

test("whiteboard: two people writing in one note at once keep their own words, the one whose text went gets all of it", () => {
  const texts = ["Mara schreibt hier", "Bea textet dort drüben"];
  // How many letters travel at once, who stops first, and whether the fields close at once.
  for (const every of [1, 2, 3, 5]) for (const closing of [true, false]) for (const ids of [[1, 2], [2, 1]]) {
    const first = new Y.Doc();
    (first.getMap("items") as Items).set("n", new Y.Map<unknown>(Object.entries({ type: "sticky", text: "Eins" })));
    const people = texts.map((text, i) => {
      const doc = new Y.Doc();
      doc.clientID = ids[i];
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(first), "remote");
      const items = doc.getMap("items") as Items;
      const p = { text, doc, items, field: "", open: true, lost: [] as string[], settle: () => {}, stored: () => String(items.get("n")!.get("text")) };
      p.settle = ((settle) => () => settle("n"))(
        watchTexts(items, { lost: (t) => p.lost.push(t), replaced: (_id, t) => void (p.open && (p.field = t)), contested: () => p.open }).settle,
      );
      return p;
    });
    const meet = () => {
      const updates = people.map((p) => Y.encodeStateAsUpdate(p.doc));
      for (const p of people) for (const update of updates) Y.applyUpdate(p.doc, update, "remote");
    };
    for (let i = 0; i < 25; i++) {
      for (const p of people) {
        if (i >= p.text.length) {
          if (closing && p.open) (p.open = false), p.settle();
          continue;
        }
        // The first key replaces what was selected.
        p.field = (i ? p.field : "") + p.text[i];
        p.doc.transact(() => p.items.get("n")!.set("text", p.field), "local");
      }
      if (i % every === 0) meet();
    }
    meet();
    for (const p of people) p.settle();
    const [a, b] = people;
    assert.equal(a.stored(), b.stored());
    const winner = people.find((p) => p.text === a.stored());
    assert.ok(winner, `a mix: ${a.stored()} (${every}, ${closing}, ${ids})`);
    const loser = winner === a ? b : a;
    assert.deepEqual([winner.lost, loser.lost], [[], [loser.text]], `${every}, ${closing}, ${ids}`);
  }
});

test("whiteboard: a change by somebody who had seen the text, of other things or to the same text is no loss", () => {
  const { people, type, meet } = boards();
  const [a, b] = people;
  type(a, " AAA");
  meet(a, b);
  type(b, " weiter");
  meet(a, b);
  assert.equal(a.text(), "Eins AAA weiter");
  // Moved while the other one writes.
  a.doc.transact(() => a.note().set("x", 5), "local");
  type(b, "!");
  meet(a, b);
  // Both write the same.
  type(a, "?");
  type(b, "?");
  meet(a, b);
  assert.deepEqual([a.lost, b.lost], [[], []]);
  // Overwritten, written again on top of the other's, and that one changed: seen.
  type(a, " A");
  type(b, " B");
  meet(a, b);
  const count = a.lost.length + b.lost.length;
  type(a, "+");
  meet(a, b);
  type(b, "+");
  meet(a, b);
  assert.equal(a.lost.length + b.lost.length, count);
});

await init({ module_or_path: readFileSync("node_modules/@ironcalc/wasm/wasm_bg.wasm") });
const engine = { fromBytes: (bytes: Uint8Array, language: string) => Model.fromBytes(bytes, language) };
function sheets() {
  const model = new Model("x", "en", "UTC", "en");
  model.renameSheet(0, "Sheet1");
  const bytes = model.toBytes(),
    info: SessionInfo = { ids: ["s1"], dims: { s1: [9, 9] }, trace: [], order: { past: [], behind: {} } };
  const up: { from: string; data: Uint8Array }[] = [],
    lost: Record<string, string[]> = { a: [], b: [] };
  const people = ["a", "b"].map((name) => new Session(engine, bytes, info, "en", 0, name, (data) => up.push({ from: name, data })));
  let seq = 0;
  const all = () => {
    for (let next; (next = up.shift()); ) {
      seq++;
      for (const s of people) lost[s.me].push(...s.receive(seq, s.me === next.from, next.data).lost);
    }
  };
  return { a: people[0], b: people[1], lost, all };
}
const put = (t: string, r = 3, c = 1): Op => ({ k: "in", s: "s1", r, c, t, l: "en" });
const at = (s: Session, r = 3, c = 1) => s.live.model.getCellContent(0, r, c);

test("spreadsheet: the first of two texts for a cell goes, and its author is told", () => {
  const { a, b, lost, all } = sheets();
  a.change([put("Von der einen")]);
  b.change([put("Von der anderen")]);
  all();
  assert.deepEqual([at(a), at(b)], ["Von der anderen", "Von der anderen"]);
  assert.deepEqual(lost, { a: ["Von der einen"], b: [] });
  // Another cell, how it looks, the same text: nothing went.
  a.change([put("x", 5)]);
  b.change([put("y", 6), { k: "style", s: "s1", a: [5, 1, 5, 1], p: "font.b", v: "true" }, put("x", 5)]);
  all();
  // Seen, then changed.
  b.change([put("neu", 3), put("neu", 5)]);
  all();
  assert.deepEqual(lost, { a: ["Von der einen"], b: [] });
});

test("spreadsheet: a cell opened before the other's text came, rows moved, and cells emptied", () => {
  const { a, b, lost, all } = sheets();
  const began = b.seq;
  a.change([put("Schon da")]);
  all();
  // Shown to them meanwhile, but written over from a field opened before.
  b.change([put("Getippt")], began);
  all();
  assert.deepEqual(lost, { a: ["Schon da"], b: [] });
  a.change([put("Unten", 7)]);
  b.change([{ k: "ir", s: "s1", at: 1, n: 2, name: "Sheet1" }, { k: "clear", s: "s1", a: [9, 1, 9, 1], what: "contents" }]);
  all();
  assert.equal(at(a, 9), "");
  assert.deepEqual(lost.a, ["Schon da", "Unten"]);
  assert.deepEqual(lost.b, []);
});

const paras = (t: string): Para[] => [{ runs: [{ t }] }];
const title = (t: string, b?: number, w?: string): SlideOp => ({ o: "el=", on: "s", id: "title", set: { paras: paras(t) }, b, w });

test("presentation: the title that went is told to its author", () => {
  const mine = new OwnTexts();
  assert.deepEqual(mine.receive([title("Meiner", 0, "")], true, 1), []);
  // Another element, only its place, the same text.
  assert.deepEqual(mine.receive([{ ...title("X", 0, ""), id: "other" } as SlideOp, { o: "el=", on: "s", id: "title", set: { x: 5 }, b: 0 }, title("Meiner", 0)], false, 2), []);
  assert.deepEqual(mine.receive([title("Ihrer", 0, "")], false, 3), ["Meiner"]);
  assert.deepEqual(mine.receive([title("Ihrer 2", 0, "")], false, 4), []);
  // Written over by somebody who had it, or whose window does not say.
  mine.receive([title("Neu", 4, "")], true, 5);
  assert.deepEqual(mine.receive([title("Neu!", 5, "")], false, 6), []);
  mine.receive([title("Neuer", 6, "")], true, 7);
  assert.deepEqual(mine.receive([title("Alt")], false, 8), []);
  // A table is sent whole: only the cell that went.
  const table = (a: string, b: string, at: number, w: string): SlideOp => ({ o: "el=", on: "s", id: "t", set: { rows: [{ h: 1, cells: [{ paras: paras(a) }, { paras: paras(b) }] }] }, b: at, w });
  mine.receive([table("A", "", 8, "0,0")], true, 9);
  assert.deepEqual(mine.receive([table("A", "B", 8, "0,1")], false, 10), []);
  assert.deepEqual(mine.receive([table("", "BB", 8, "0,1")], false, 11), ["A"]);
});

test("whiteboard: a text written offline, the window opened again, is told as lost too", () => {
  const start = new Y.Doc();
  (start.getMap("items") as Items).set("n", new Y.Map<unknown>(Object.entries({ type: "sticky", x: 0, text: "Eins" })));
  const base = Y.encodeStateAsUpdate(start);
  const write = (client: number, ...texts: string[]) => {
    const doc = new Y.Doc();
    doc.clientID = client;
    Y.applyUpdate(doc, base);
    const before = Y.encodeStateVector(doc);
    for (const text of texts) (doc.getMap("items") as Items).get("n")!.set("text", text);
    return Y.encodeStateAsUpdate(doc, before);
  };
  const open = () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, base, "remote");
    const lost: string[] = [];
    const { kept } = watchTexts(doc.getMap("items") as Items, { lost: (text) => lost.push(text) });
    return { doc, lost, text: () => (doc.getMap("items") as Items).get("n")!.get("text"), keep: (update: Uint8Array) => (Y.applyUpdate(doc, update, "remote"), kept(update)) };
  };
  for (const [mine, theirs] of [[1, 2], [2, 1]])
    for (const keptFirst of [true, false]) {
      const own = write(mine, "Mei", "Meins"),
        other = write(theirs, "Ihres"),
        window = open();
      if (keptFirst) window.keep(own);
      Y.applyUpdate(window.doc, other, "remote");
      if (!keptFirst) window.keep(own);
      assert.deepEqual(window.lost, window.text() === "Meins" ? [] : ["Meins"], `${mine}/${theirs}, ${keptFirst}`);
    }
  // Somebody who had read it changed it: nothing went unseen.
  const own = write(1, "Meins"),
    reader = new Y.Doc();
  Y.applyUpdate(reader, base);
  Y.applyUpdate(reader, own);
  (reader.getMap("items") as Items).get("n")!.set("text", "Meins, ergänzt");
  const window = open();
  Y.applyUpdate(window.doc, Y.encodeStateAsUpdate(reader), "remote");
  window.keep(own);
  assert.deepEqual(window.lost, []);
});
