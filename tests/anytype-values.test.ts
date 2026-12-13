import assert from "node:assert/strict";
import { test } from "node:test";
import type { JSONType } from "zod";
import { ANYTYPE_UNREADABLE, parseAnytype } from "../modules/import-export/importers/anytype";
import { pageRef } from "../modules/import-export/importers/html";
import { enterContentLocale } from "../modules/platform/content-locale";

enterContentLocale("en");

function snapshot(details: JSONType, blocks: JSONType[] = [], extra: JSONType = null) {
  return Buffer.from(JSON.stringify({ snapshot: { data: { details, blocks, collections: extra } } }));
}

test("only objects with an own relation join its set, including false values and prototype names", () => {
  const tree = parseAnytype(new Map([
    ["relations/flag.pb.json", snapshot({ relationKey: "constructor", name: "__proto__", relationFormat: 6 })],
    ["relations/note.pb.json", snapshot({ relationKey: "__proto__", name: "constructor", relationFormat: "constructor" })],
    ["relationsOptions/tag.pb.json", snapshot({ relationKey: "tag", name: "__proto__", relationOptionColor: "red" })],
    ["objects/yes.pb.json", snapshot({ name: "Yes", constructor: false, ["__proto__"]: "note", tag: "tag" })],
    ["objects/no.pb.json", snapshot({ name: "No" })],
    ["objects/set.pb.json", snapshot({ layout: 3, setOf: "flag" })],
  ]), "Space");
  const db = tree.pages.find((p) => p.key === "db:set")?.database;
  assert.deepEqual(db?.rows.map((row) => row.cells), [{ title: "Yes", f1: false, f2: "note", f3: ["__proto__"] }]);
  assert.deepEqual(tree.pages.find((p) => p.key === "obj:yes")?.properties, { ["__proto__"]: false, constructor: "note" });
  assert.deepEqual(tree.propertyTypes?.get("constructor"), { type: "text" });
  assert.deepEqual(tree.tagColors, { ["__proto__"]: "red" });
});

test("unknown relation keys and block colors cannot resolve to inherited values", () => {
  const tree = parseAnytype(new Map([
    ["objects/p.pb.json", snapshot({ constructor: "unknown", toString: "other" }, [
      { id: "p", childrenIds: ["text"] },
      { id: "text", backgroundColor: "constructor", text: { style: "Callout", text: "OK", marks: { marks: [
        { type: "TextColor", param: "__proto__", range: { to: 2 } },
        { type: "BackgroundColor", param: "constructor", range: { to: 2 } },
      ] } } },
    ])],
  ]), "Space");
  assert.equal(tree.pages[0].properties, undefined);
  assert.match(tree.pages[0].html, /data-callout="note"><p>OK<\/p>/);
});

test("mixed ids, numeric view ids and idless dataviews retain collection and relation order", () => {
  const tree = parseAnytype(new Map([
    ["relations/links.pb.json", snapshot({ relationKey: "linksTo", relationFormat: 100 })],
    ["objects/a.pb.json", snapshot({ name: "A", linksTo: [null, "b", 1, "a", "b"] })],
    ["objects/b.pb.json", snapshot({ name: "B", linksTo: "a" })],
    ["objects/c.pb.json", snapshot({ layout: "14" }, [{ dataview: {
      views: [{ id: 7, relations: [{ key: "linksTo", width: "220" }] }],
      objectOrders: [{ viewId: "7", objectIds: ["a"] }, { viewId: 7, objectIds: ["b"] }],
    } }], { objects: ["a", false, "b"] })],
  ]), "Space");
  const db = tree.pages.find((p) => p.key === "db:c")?.database;
  assert.deepEqual(db?.views[0].columnWidths, { f1: 220 });
  assert.equal(db?.fields[1].relationPage, pageRef("db:c"));
  assert.deepEqual(db?.rows.map((row) => row.cells), [
    { title: "B", f1: [pageRef("obj:a")] },
    { title: "A", f1: [pageRef("obj:b"), pageRef("obj:a"), pageRef("obj:b")] },
  ]);
});

test("bare and array snapshots keep their classification, numeric details and deep unknown blocks", () => {
  const nested = "[".repeat(20000) + "0" + "]".repeat(20000);
  const bad = Buffer.from('{"snapshot":{"data":false},"data":{}}');
  assert.throws(() => parseAnytype(new Map([["objects/bad.pb.json", bad]]), "Space"), { status: 400, message: ANYTYPE_UNREADABLE });
  const tree = parseAnytype(new Map([
    ["objects/bad.pb.json", bad],
    ["objects/array.pb.json", Buffer.from('{"data":[]}')],
    ["relations/count.pb.json", snapshot({ relationKey: "length", name: "Count", relationFormat: 2 })],
    ["objects/set.pb.json", snapshot({ layout: 3, setOf: "count" }, [{ dataview: { relationLinks: [{ key: "length" }] } }])],
    ["relations/zero.pb.json", snapshot({ relationKey: "0", name: "Zero", relationFormat: 2 })],
    ["objects/p.pb.json", Buffer.from(`{"data":{"details":["0"],"blocks":[null,1,{"id":"p","childrenIds":["x"]},{"id":"x","future":${nested},"childrenIds":["y"]},{"id":"y","text":{"text":"kept"}}]}}`)],
  ]), "Space");
  assert.ok(tree.pages.some((p) => p.key === "obj:array"));
  const page = tree.pages.find((p) => p.key === "obj:p");
  assert.deepEqual(page?.properties, { Zero: 0 });
  assert.equal(tree.pages.find((p) => p.key === "db:set")?.database?.rows[0].cells.f1, 1);
  assert.match(page?.html ?? "", /future.*kept/);
  assert.equal(tree.report?.entries[0].detail, "future");
  assert.ok(tree.warnings.some((w) => w.startsWith("1 Anytype-Objekte")));
});

test("tables preserve empty row and column positions when neighboring ids are malformed", () => {
  const tree = parseAnytype(new Map([["objects/p.pb.json", snapshot({}, [
    { id: "p", childrenIds: ["table"] },
    { id: "table", table: {}, childrenIds: "cr" },
    { id: "c", childrenIds: [null, "b"] },
    { id: "r", childrenIds: [false, "a"] },
    { id: "a", childrenIds: [[], "a-b"] },
    { id: "a-b", text: { text: "B2" } },
  ])]]), "Space");
  const empty = "<td><p></p></td>";
  assert.ok(tree.pages[0].html.includes(`<tr>${empty}${empty}</tr><tr>${empty}<td><p>B2</p></td></tr>`));
});

test("a non-array block list fails conversion instead of silently producing a blank page", () => {
  const bytes = Buffer.from('{"data":{"blocks":{"id":"p"}}}');
  assert.throws(() => parseAnytype(new Map([["objects/p.pb.json", bytes]]), "Space"), TypeError);
});

test("view keys retain their identity and the first 80 keys and 20 views set the limits", () => {
  const relations = [{ key: ["done"] }, { key: "done" }, ...Array.from({ length: 78 }, (_, i) => ({ key: i + 1 })), { key: "description" }];
  const views = Array.from({ length: 22 }, (_, i) => ({ name: String(i), relations }));
  const tree = parseAnytype(new Map([
    ["objects/p.pb.json", snapshot({ name: "P", done: false, description: "extra" })],
    ["objects/c.pb.json", snapshot({ layout: 14 }, [{ dataview: { views } }], { objects: "p" })],
  ]), "Space");
  const db = tree.pages.find((p) => p.key === "db:c")?.database;
  assert.equal(db?.views.length, 20);
  assert.equal(db?.views.at(-1)?.name, "19");
  assert.deepEqual(db?.rows[0].cells, { title: "P", f1: false, f2: false });
});
