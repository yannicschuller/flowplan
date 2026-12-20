// scripts/combine-prs.mjs: which conflicts it settles by itself and how it
// merges two versions of a catalogue in locales/.
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore – plain JavaScript module
import { GENERATED, classify, unionCatalogues } from "../scripts/combine-prs.mjs";

test("combine-prs: generated files and locales are settled, everything else stops", () => {
  assert.equal(classify("locales/fr.json"), "locale");
  assert.equal(classify("locales/reference/de.json"), "locale");
  assert.equal(classify("facts.json"), "generated");
  assert.equal(classify("modules/platform/db-driver/postgres-schema.json"), "generated");
  assert.equal(classify("modules/ai/help-docs.json"), "generated");
  assert.equal(classify("README.md"), "other", "the README's table is regenerated on main only");
  assert.equal(classify("modules/platform/db.ts"), "other");
  assert.equal(classify("locales/fr.json.orig"), "other");
  assert.ok(!GENERATED.includes("locales"));
});

test("combine-prs: a catalogue gets both sides' keys, the pull request's value where both differ", () => {
  const differing: string[] = [];
  const merged = unionCatalogues({ a: "A", b: "B", n: { x: "1" } }, { b: "B2", c: "C", n: { y: "2" } }, differing);
  assert.deepEqual(merged, { a: "A", b: "B2", n: { x: "1", y: "2" }, c: "C" });
  assert.deepEqual(differing, ["b"]);
  assert.deepEqual(unionCatalogues({}, { a: "A" }), { a: "A" });
});
