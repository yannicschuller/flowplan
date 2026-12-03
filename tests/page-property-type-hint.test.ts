// A page's "+ Eigenschaft" (#853): searching the type list for a formula,
// relation or rollup – in the interface's languages – finds the note that
// these are properties of databases; other searches match the page types.
// The note's button opens a database with "&properties=1".
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDatabaseOnlyTypeQuery, matchesTypeQuery, PAGE_PROPERTY_TYPES, DATABASE_ONLY_TYPE_WORDS, foldTypeQuery } from "../lib/page-properties";
import { pageLocationHash, parsePageLocation } from "../lib/page-location";
import { stepOf } from "../lib/history-nav";

test("formulas, relations and rollups are recognised in every language of the interface", () => {
  for (const query of [
    "formula", "Formula", " FORMULAS ", "formel", "Formeln", "Formule", "fórmula", "Formuła", "формула", "公式", "form",
    "relation", "Relationen", "rela", "relacja", "relação", "связь", "关系", "Beziehung", "Verknüpfung",
    "rollup", "Roll-up", "roll", "cumul", "agregação", "podsumowanie", "сводка", "汇总",
    "formula field", "a relation property",
  ])
    assert.equal(isDatabaseOnlyTypeQuery(query), true, query);
  for (const query of ["", " ", "fo", "re", "text", "Zahl", "date", "Auswahl", "person", "url", "email", "Erstellt", "number"])
    assert.equal(isDatabaseOnlyTypeQuery(query), false, query);
  // The list is folded the way queries are.
  for (const word of DATABASE_ONLY_TYPE_WORDS) assert.equal(foldTypeQuery(word), word, word);
});

test("the page types match their label or own name, and none of them is a database-only type", () => {
  const names = (type: string, label: string) => `${label} ${type.replace("_", " ")}`;
  assert.equal(matchesTypeQuery("", names("text", "Text")), true);
  assert.equal(matchesTypeQuery("zah", names("number", "Zahl")), true);
  assert.equal(matchesTypeQuery("number", names("number", "Zahl")), true);
  assert.equal(matchesTypeQuery("created at", names("created_at", "Erstellt am")), true);
  assert.equal(matchesTypeQuery("Webadresse", names("url", "Webadresse")), true);
  assert.equal(matchesTypeQuery("formula", names("number", "Zahl")), false);
  for (const type of PAGE_PROPERTY_TYPES) assert.equal(isDatabaseOnlyTypeQuery(type), false, type);
});

test("a database opened with its properties: only alone, kept out of the history steps", () => {
  const pageId = "0b4c6a5e-6f43-4b6a-9d2a-3c1e2f4a5b6c",
    rowId = "1b4c6a5e-6f43-4b6a-9d2a-3c1e2f4a5b6c";
  assert.deepEqual(parsePageLocation(`#page=${pageId}&properties=1`), { pageId, properties: true });
  assert.equal(pageLocationHash({ pageId, properties: true }), `#page=${pageId}&properties=1`);
  assert.equal(pageLocationHash({ pageId, rowId, properties: true }), `#page=${pageId}&row=${rowId}`);
  for (const bad of [`#page=${pageId}&properties=0`, `#page=${pageId}&properties=1&row=${rowId}`, `#page=${pageId}&properties=1&view=v1`, `#page=${pageId}&properties=1&edit=1`, `#page=${pageId}&properties=1&properties=1`])
    assert.equal(parsePageLocation(bad), null, bad);
  assert.equal(stepOf(`#page=${pageId}&properties=1`), `page=${pageId}`);
});
