// Every text with values ("Sum of {0}") in every language, with values as
// people write them: names of several words, one word, numbers, names that
// hold other texts' words. #1804: "Sum of Salaire du mois" stayed English in
// French because only values without spaces were recognised; the tests had
// only tried names of one word.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { z } from "zod";
import { compileFunction } from "node:vm";
import { translate, CATALOG_LOCALES, LOCALES, type Locale } from "../modules/i18n/i18n";
import { ensureCatalog } from "../modules/i18n/i18n-catalogs-server";

const text = (path: string) => readFileSync(new URL(`../locales/${path}`, import.meta.url), "utf8");
const read = (path: string): Record<string, string> => JSON.parse(text(path));
const german = read("reference/de.json");
const short: Record<string, string[]> = JSON.parse(text("generated/short-texts.json"));
const files = readdirSync(new URL("../locales", import.meta.url)).filter((f) => f.endsWith(".json") && f !== "en.json");
const catalogs = CATALOG_LOCALES.filter((locale) => files.includes(`${locale}.json`));
const fill = (text: string, values: string[]) => text.replace(/\{(\d+)\}/g, (_, n) => values[Number(n)] ?? "");
// Between "{0} {1}" nobody can tell where a name ends: the first is one word.
const valuesFor = (key: string, values: string[]) =>
  values.map((value, i) => (new RegExp(`\\{${i}\\}\\s*\\{`).test(key) ? value.split(" ")[0] : value));
// K-Note offers Japanese and English; the other catalogues come from upstream
// and lack K-Note's own texts, so only their translated texts are checked.
const patterns = Object.keys(german).filter((key) => key.includes("{0}") && /\p{L}/u.test(key.replace(/\{\d+\}/g, "")));

// The texts that do not come out as the catalogue has them.
function wrong(locale: Locale, keys: string[], names: string[]) {
  const t = translate(locale), catalog = read(`${locale}.json`);
  return keys.filter((key) => locale === "ja" || catalog[key]).flatMap((key) => {
    const values = valuesFor(key, names);
    // The German of the call; English-only tables hand over the English.
    return (short[key] || [german[key] || key]).flatMap((de) => {
      const shown = t(fill(de, values), fill(key, values)), expected = fill(catalog[key], values);
      return shown === expected ? [] : [`${fill(key, values)} → ${shown} (expected: ${expected})`];
    });
  });
}

test("every offered language has a catalogue here", () => {
  assert.deepEqual(LOCALES.filter((l) => !["en", "en-US"].includes(l) && !catalogs.includes(l)), []);
  assert.equal(catalogs.length, files.length, "every catalogue is checked");
  assert.ok(patterns.length > 3000 && Object.keys(short).length > 250);
});

for (const locale of catalogs)
  test(`${locale}: texts with names of several words are translated`, async () => {
    await ensureCatalog(locale);
    assert.deepEqual(wrong(locale, patterns, ["Salaire du mois", "Mon beau projet", "À faire cette semaine", "Jean de la Tour", "a b", "c d"]), []);
  });

test("one word, numbers and names that hold words of other texts", async () => {
  await ensureCatalog("fr");
  assert.deepEqual(wrong("fr", patterns, ["Umsatz", "Berlin", "Rot", "Mai", "Juni", "Juli"]), []);
  assert.deepEqual(wrong("fr", patterns, ["12", "3", "45", "6", "7", "8"]), []);
  const t = translate("fr");
  assert.equal(t("Summe von Table of contents", "Sum of Table of contents"), "Somme de Table of contents");
  assert.equal(t("Table of contents von Sum of all", "Table of contents of Sum of all"), "Table of contents sur Sum of all");
  // A sentence without a translation is not torn apart by a short text.
  assert.equal(t("Etwas ganz Neues", "Something of the new kind"), "Something of the new kind");
});

test("the browser gets the short texts with its catalogue", async () => {
  const { catalogScript } = await import("../modules/i18n/i18n-catalogs-server");
  const script = await catalogScript("fr");
  const window = {};
  compileFunction(script!.body, ["globalThis"])(window);
  const page = z.object({ flowplanShortTexts: z.record(z.string(), z.array(z.string())), flowplanCatalogs: z.record(z.string(), z.record(z.string(), z.string())) }).parse(window);
  assert.deepEqual(page.flowplanShortTexts["Sum of {0}"], ["Summe von {0}"]);
  assert.equal(page.flowplanCatalogs.fr["Sum of {0}"], "Somme de {0}");
});
