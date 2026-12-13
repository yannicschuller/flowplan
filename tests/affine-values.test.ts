import assert from "node:assert/strict";
import { test } from "node:test";
import { enterContentLocale } from "../modules/platform/content-locale";
import { parseAffine } from "../modules/import-export/importers/affine";
import { parseXywh } from "../modules/import-export/importers/affine-board";
import { readAffineFile, readSnapshotZip } from "../modules/import-export/importers/affine-read";
import { affineFileV2, note, page, para } from "./helpers/affine-fixture";

enterContentLocale("en");

test("a malformed legacy filter keeps the collection unresolved and its explicit members intact", () => {
  const docs = ["fixed", "other"].map((id) => ({ id, title: id, doc: page(id, id, [note([para(id)])]) }));
  const bytes = affineFileV2({
    id: "ws", name: "Sample", docs,
    collections: [{
      id: "list", name: "List", allowList: ["fixed"],
      filterList: [null, { left: { name: "Is Favourited" }, funcName: "is", args: [null, { value: false }] }],
    }],
  });
  const workspace = readAffineFile(bytes, "Sample");
  assert.deepEqual(workspace.collections[0].filters, [
    { type: "unknown", key: "?", method: "?" },
    { type: "system", key: "favorite", method: "is", value: "false" },
  ]);
  const collection = parseAffine(workspace, "Sample").pages.find((p) => p.key === "collection:list");
  assert.ok(collection);
  assert.match(collection.html, />fixed<\/a>/);
  assert.doesNotMatch(collection.html, />other<\/a>/);
});

test("a malformed title name falls back without losing view order, cells or adjacent snapshot content", () => {
  const database = {
    id: "db", flavour: "affine:database",
    props: {
      columns: [null, { id: "name", type: "title", name: 123 }, { id: "n", type: "number" }, { id: "b", type: "checkbox" }],
      views: [{ columns: [null, { id: "b", width: "500" }, { id: "name" }, { id: "b" }, { id: "n", width: 120 }] }],
      cells: { r: { b: { value: false }, n: { value: 0 } } },
    },
    children: [{ id: "r", flavour: "affine:paragraph", props: { text: "Row" } }],
  };
  const blocks = { id: "page", flavour: "affine:page", children: [{
    id: "note", flavour: "affine:note", children: [database, { id: "p", flavour: "affine:paragraph", props: { text: "After" } }],
  }] };
  const snapshot = { type: "page", meta: { id: "doc", title: "Sample" }, blocks };
  const workspace = readSnapshotZip(new Map([
    ["broken.snapshot.json", Buffer.from("{")],
    ["valid.snapshot.json", Buffer.from(JSON.stringify(snapshot))],
  ]), "Sample");
  const tree = parseAffine(workspace, "Sample");
  const db = tree.pages.find((p) => p.database)?.database;
  assert.ok(db);
  assert.equal(db.fields[0].name, "Title");
  assert.deepEqual(db.fields.map((f) => f.type), ["text", "checkbox", "number"]);
  assert.deepEqual(db.views[0].fieldOrder, ["f1", "title", "f2"]);
  assert.deepEqual(db.views[0].columnWidths, { f2: 120 });
  assert.deepEqual(db.rows[0].cells, { title: "Row", f1: false, f2: 0 });
  assert.ok(tree.pages.some((p) => p.html.includes("After")));
});

test("board boxes validate only the four coordinates and reject non-numeric input", () => {
  assert.deepEqual(parseXywh('[1,2,-30,40,"extra"]'), { x: 1, y: 2, w: 30, h: 40 });
  for (const invalid of [[1, 2, Infinity, 4], [1, 2, "3", 4], "[1,2,3]", "broken"]) assert.equal(parseXywh(invalid), null);
});

test("snapshot metadata keeps page order and bounds, filtering tags before counting them", () => {
  const ids = Array.from({ length: 201 }, (_, i) => String(i));
  const entries = new Map([
    ["wrong.snapshot.json", Buffer.from('{"type":"block","meta":{"id":"skip"}}')],
    ["invalid.snapshot.json", Buffer.from('{"type":"page","meta":{"id":42}}')],
    ["first.snapshot.json", Buffer.from(JSON.stringify({
      type: "page",
      meta: {
        id: "d".repeat(201), title: "t".repeat(501), createDate: 0, updatedDate: -1.5, trash: true,
        tags: [null, 1, ["bad"], "first", "first", ...ids],
      },
      blocks: { id: "root", flavour: "affine:page" },
    }))],
    ["second.snapshot.json", Buffer.from('{"type":"page","meta":{"id":"","title":["bad"],"createDate":"0","updatedDate":1e400,"tags":"x","trash":1}}')],
  ]);
  const { docs } = readSnapshotZip(entries, "Sample");
  assert.deepEqual(docs.map(({ id, title, created, updated, tags, trash }) => ({ id, title, created, updated, tags, trash })), [
    { id: "d".repeat(200), title: "t".repeat(500), created: 0, updated: -1.5, tags: ["first", "first", ...ids.slice(0, 198)], trash: true },
    { id: "", title: "", created: undefined, updated: undefined, tags: [], trash: false },
  ]);
  assert.equal(docs[0].load()?.id, "root");
  assert.equal(docs[1].load(), null);
});

test("workspace tables skip invalid ids and retain empty string ids and legacy property overrides", () => {
  const bytes = affineFileV2({
    id: "ws", name: "Sample", docs: [],
    legacyProperties: { schema: { pageProperties: { custom: { a: { name: "Old", type: "text" }, b: { name: "Delete", type: "text" } } } } },
    propertyInfo: { bad: { id: 0, type: "text" }, a: { type: "number" }, b: { type: "text", isDeleted: true } },
    docProperties: { bad: { id: ["x"] }, ok: { id: "", journal: "2026-01-01" } },
  });
  const workspace = readAffineFile(bytes, "Sample");
  assert.deepEqual([...workspace.properties], [["a", { name: "Old", type: "number" }]]);
  assert.deepEqual([...workspace.docProps.keys()], [""]);
  assert.equal(workspace.docProps.get("")?.journal, "2026-01-01");
});
