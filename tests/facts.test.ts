import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { facts, factsJson } from "../modules/api/facts";
import { CATALOG_LOCALES, IN_TRANSLATION, LOCALES, textLocale } from "../modules/i18n/i18n";

const root = new URL("..", import.meta.url);

test("facts.json matches the counts in the code (run `pnpm run facts` after a change)", () => {
  const stored = readFileSync(new URL("facts.json", root), "utf8");
  assert.equal(stored, factsJson(), "facts.json is out of date – run `pnpm run facts` and commit the result.");
});

test("the counted lists are complete and free of duplicates", () => {
  const f = facts();
  for (const [name, list] of Object.entries(f.names)) {
    const items = Array.isArray(list) ? list : Object.keys(list);
    assert.ok(items.length > 0, name);
    assert.equal(new Set(items).size, items.length, `${name} has duplicates`);
  }
  assert.equal(f.views, f.names.views.length);
  assert.equal(f.fieldTypes, f.names.fieldTypes.length);
  assert.equal(f.questionTypes, f.names.questionTypes.length);
  // Text languages: English (US) shares the English texts (#151),
  // Traditional Chinese has its own (#1057).
  assert.equal(f.languages, new Set(Object.keys(f.names.languages).map((code) => textLocale(z.enum(LOCALES).parse(code)))).size);
  assert.equal(f.calloutTypes, f.names.calloutTypes.length);
  assert.equal(f.exportFormats, f.names.exportFormats.length);
  assert.equal(f.templateCategories, f.names.templateCategories.length);
  assert.ok(f.templates >= f.templateCategories);
});

test("every language has a catalogue and every catalogue a language", () => {
  const f = facts();
  assert.deepEqual(Object.keys(f.names.languages), LOCALES);
  // German is written in the code; the others are catalogues in locales/.
  // Regional variants ("en-US") use the catalogue of their language.
  const catalogues = readdirSync(new URL("locales", root))
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.replace(/\.json$/, ""))
    .sort();
  // Catalogues still being translated are not offered yet (IN_TRANSLATION).
  // Every catalogue stays (upstream syncs, `pnpm run i18n`), offered or not (CATALOG_LOCALES).
  assert.deepEqual(catalogues, [...CATALOG_LOCALES.filter((code) => code !== "de" && textLocale(code) === code), ...IN_TRANSLATION].sort());
  for (const code of IN_TRANSLATION) assert.ok(!CATALOG_LOCALES.some((locale) => locale === code), `${code} is offered and in translation`);
  for (const code of LOCALES) assert.ok(code === "de" || catalogues.includes(textLocale(code)), code);
  // The fork offers Japanese and English only.
  assert.deepEqual(LOCALES, ["ja", "en", "en-US"]);
});
