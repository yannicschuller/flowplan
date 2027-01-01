// Whiteboard elements for screen readers and Ctrl/⌘ + arrow keys
// (lib/whiteboard-reader.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { itemName, itemPlace, messageAuthor, nextItem, presenterName, readerOrder } from "../lib/whiteboard-reader";
import { searchBoard } from "../lib/whiteboard-search";
import type { WhiteboardItem } from "../lib/whiteboard-model";

const t = (de: string, _en: string) => de;
const make = (id: string, type: WhiteboardItem["type"], x: number, y: number, rest: Partial<WhiteboardItem> = {}): WhiteboardItem => ({ id, type, x, y, w: 100, h: 100, z: 0, ...rest });
const board = (items: WhiteboardItem[]) => [items, new Map(items.map((i) => [i.id, i]))] as const;

test("elements are named by kind and text, lines by their ends, comments by their author", () => {
  const items = [
    make("a", "sticky", 0, 0, { text: "**Start**\nheute" }),
    make("b", "image", 300, 0),
    make("secret", "sticky", 0, 300, { text: "Geheim", covered: true }),
    make("line", "connector", 0, 0, { from: { id: "a", x: 0, y: 0 }, to: { id: "b", x: 0, y: 0 }, text: "führt" }),
    make("hidden", "connector", 0, 0, { from: { id: "secret", x: 0, y: 0 }, to: { x: 5, y: 5 } }),
    make("pin", "comment", 0, 0, { messages: [{ id: "1", author: "u", name: "Anna", text: "Hm", at: "" }, { id: "2", author: "u", name: "Ben", text: "Ja", at: "" }] as never }),
    make("card", "card", 0, 0, { pageId: "p" }),
  ];
  const [, byId] = board(items);
  const name = (id: string) => itemName(t, byId.get(id)!, byId, () => "Plan");
  assert.equal(name("a"), "Notizzettel: Start heute");
  assert.equal(name("b"), "Bild");
  assert.equal(name("line"), "Verbindungslinie: führt von „Start heute“ zu „Bild“");
  assert.equal(name("pin"), "Kommentar von Anna, 1 Antwort");
  assert.equal(name("card"), "Seite: Plan");
  // Covered texts are not read out, neither on the note nor on its line.
  assert.equal(name("secret"), "Notizzettel: Verdeckt");
  assert.equal(name("hidden"), "Verbindungslinie von „Notizzettel“");
});

// Before 0.18.0 the board held "Unbekannt" and "Jemand" for a missing name.
test("a missing name is said in the reader's language, also where the German word is stored", () => {
  const en = (_de: string, english: string) => english;
  for (const name of ["", undefined, "Unbekannt"]) {
    assert.equal(messageAuthor(en, name), "Unknown");
    assert.equal(messageAuthor(t, name), "Unbekannt");
  }
  for (const name of ["", undefined, "Jemand"]) assert.equal(presenterName(en, name), "Someone");
  // Only exactly that word, and only where it was stored.
  assert.equal(messageAuthor(en, "Unbekannt, Anna"), "Unbekannt, Anna");
  assert.equal(messageAuthor(en, "Jemand"), "Jemand");
  assert.equal(presenterName(en, "Unbekannt"), "Unbekannt");
  const pin = (name: string) => make("pin", "comment", 0, 0, { messages: [{ id: "1", author: "u", name, text: "Hm", at: 0 }] });
  assert.equal(itemName(en, pin("Unbekannt"), new Map()), "Comment by Unknown");
  assert.equal(itemName(en, pin(""), new Map()), "Comment by Unknown");
  // A name is found, the word in its place is none.
  assert.equal(searchBoard([pin("Anna")], "anna").length, 1);
  assert.equal(searchBoard([pin("Unbekannt")], "unbekannt").length, 0);
});

test("the order goes down the board, each frame with what lies in it", () => {
  const [items, byId] = board([
    make("below", "sticky", 0, 900),
    make("second", "sticky", 700, 250),
    make("inner", "frame", 650, 200, { w: 300, h: 300 }),
    make("frame", "frame", 200, 100, { w: 800, h: 600, text: "Ideen" }),
    make("first", "sticky", 300, 150, { locked: true }),
    make("beside", "sticky", 1200, 120),
    make("stroke", "pen", 0, 0),
    make("line", "connector", 0, 0, { from: { id: "first", x: 0, y: 0 }, to: { id: "beside", x: 0, y: 0 } }),
  ]);
  assert.deepEqual(readerOrder(items, byId), ["frame", "first", "line", "inner", "second", "beside", "below"]);
  assert.equal(itemPlace(t, byId.get("first")!, items, byId), "im Rahmen „Ideen“, 1 Verbindung, gesperrt");
  assert.equal(itemPlace(t, byId.get("below")!, items, byId), "");
  assert.equal(nextItem("ArrowRight", undefined, items, byId), "frame");
  assert.equal(nextItem("ArrowLeft", undefined, items, byId), "below");
  assert.equal(nextItem("ArrowDown", byId.get("line"), items, byId), "inner");
  assert.equal(nextItem("End", byId.get("line"), items, byId), "below");
  assert.equal(nextItem("n", undefined, items, byId), null);
  assert.equal(nextItem("ArrowRight", undefined, [], new Map()), null);
});

test("a mind map counts once; from any topic the order goes on after it", () => {
  const topic = (id: string, y: number) => make(id, "shape", 0, y, { mindMap: "root" } as Partial<WhiteboardItem>);
  const [items, byId] = board([topic("root", 100), topic("child", 200), make("after", "sticky", 0, 500), make("before", "sticky", 0, 0)]);
  assert.deepEqual(readerOrder(items, byId), ["before", "root", "after"]);
  assert.equal(nextItem("ArrowRight", byId.get("child"), items, byId), "after");
  assert.equal(nextItem("ArrowLeft", byId.get("child"), items, byId), "before");
});
