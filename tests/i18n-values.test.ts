// Every text with values ("Sum of {0}") in every language, with values as
// people write them: names of several words, one word, numbers, names that
// hold other texts' words. #1804: "Sum of Salaire du mois" stayed English in
// French because only values without spaces were recognised; the tests had
// only tried names of one word.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { translate, LOCALES, type Locale } from "../lib/i18n";
import { ensureCatalog } from "../lib/i18n-catalogs-server";

const read = (path: string) => JSON.parse(readFileSync(new URL(`../locales/${path}`, import.meta.url), "utf8")) as Record<string, string>;
const german = read("reference/de.json");
const short = read("generated/short-texts.json") as unknown as Record<string, string[]>;
const catalogs = readdirSync(new URL("../locales", import.meta.url)).filter((f) => f.endsWith(".json") && f !== "en.json").map((f) => f.replace(".json", "") as Locale);
const fill = (text: string, values: string[]) => text.replace(/\{(\d+)\}/g, (_, n) => values[Number(n)] ?? "");
// Between "{0} {1}" nobody can tell where a name ends: the first is one word.
const valuesFor = (key: string, values: string[]) =>
  values.map((value, i) => (new RegExp(`\\{${i}\\}\\s*\\{`).test(key) ? value.split(" ")[0] : value));
const patterns = Object.keys(german).filter((key) => key.includes("{0}") && /\p{L}/u.test(key.replace(/\{\d+\}/g, "")));

// The texts that do not come out as the catalogue has them.
function wrong(locale: Locale, keys: string[], names: string[]) {
  const t = translate(locale), catalog = read(`${locale}.json`);
  return keys.flatMap((key) => {
    const values = valuesFor(key, names);
    // The German of the call; English-only tables hand over the English.
    return (short[key] || [german[key] || key]).flatMap((de) => {
      const shown = t(fill(de, values), fill(key, values)), expected = fill(catalog[key], values);
      return shown === expected ? [] : [`${fill(key, values)} → ${shown} (expected: ${expected})`];
    });
  });
}

test("every offered language has a catalogue here", () => {
  assert.deepEqual([...catalogs].sort(), LOCALES.filter((l) => !["de", "en", "en-US"].includes(l)).sort());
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
  const { catalogScript } = await import("../lib/i18n-catalogs-server");
  const script = await catalogScript("fr");
  const page = {} as { flowplanShortTexts?: Record<string, string[]>; flowplanCatalogs?: Record<string, Record<string, string>> };
  new Function("globalThis", script!.body)(page);
  assert.deepEqual(page.flowplanShortTexts?.["Sum of {0}"], ["Summe von {0}"]);
  assert.equal(page.flowplanCatalogs?.fr["Sum of {0}"], "Somme de {0}");
});

// Every text is held against the few patterns that share a word with it
// (lib/i18n-catalogs.ts indexed()). It must read as if held against all of
// them, one after the other from the most specific one on.
test("the patterns a text is held against leave none out", async () => {
  await ensureCatalog("fr");
  const catalog = read("fr.json");
  const PLACE = /\{(\d+)\}/g;
  const form = (text: string) => {
    const seen = new Set<string>();
    const source = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{(\d+)\\\}/g, (_, n: string) => (seen.has(n) ? `\\k<p${n}>` : (seen.add(n), `(?<p${n}>[\\s\\S]*?)`)));
    return { text, regex: new RegExp(`^${source}$`) };
  };
  const put = (text: string, values: Record<string, string>) => text.replace(PLACE, (_, n) => values[`p${n}`] ?? "");
  const letters = (key: string) => (key.replace(PLACE, "").match(/\p{L}/gu) || []).length;
  const all = patterns
    .filter((key) => catalog[key])
    .map((key) => ({ ...form(key), translation: catalog[key], fixed: key.replace(PLACE, "").length, strict: letters(key) < 6, german: letters(key) < 6 ? (short[key] || []).map(form) : [] }));
  const order = new Map(Object.keys(catalog).map((key, i) => [key, i]));
  all.sort((a, b) => b.fixed - a.fixed || b.regex.source.length - a.regex.source.length || order.get(a.text)! - order.get(b.text)!);
  const oneByOne = (english: string, de: string) => {
    if (catalog[english]) return catalog[english];
    let guess: string | undefined;
    for (const p of all) {
      const values = p.regex.exec(english)?.groups as Record<string, string> | undefined;
      if (!values) continue;
      for (const g of p.german) {
        if (put(g.text, values) === de) return put(p.translation, values);
        const other = g.regex.exec(de)?.groups as Record<string, string> | undefined;
        if (other && put(p.text, other) === english) return put(p.translation, other);
      }
      if (!p.strict) return guess ?? put(p.translation, values);
      if (Object.values(values).every((v) => !v || /^\S{1,30}$/.test(v))) guess ??= put(p.translation, values);
    }
    return guess ?? english;
  };
  // Values that run into the words next to them, hold words of other texts,
  // are empty or of another script; sentences no pattern knows.
  const values = [["th", "x1", "É", "2nd", "of", "_"], ["Sum of all", "", "“Drag”", "项目 — 计划", "Move to trash", "a.b"]];
  const texts = patterns.filter((_, i) => i % 9 === 0).flatMap((key) => values.map((v): [string, string] => [fill(key, v), fill((short[key] || [german[key] || key])[0], v)]));
  texts.push(["Something of the new kind", ""], ["of", "von"], ["12 of 30", "12 von 30"], ["…", "…"], ["A\nB of C", "A\nB von C"]);
  for (const [english, de] of texts) assert.equal(translate("fr")(de, english), oneByOne(english, de), english);
});

test("a new text is held against a few patterns, and the last 5,000 texts are kept", async (t) => {
  await ensureCatalog("fr");
  const say = translate("fr");
  const seite = (i: number) => assert.equal(say(`Summe von Seite ${i}`, `Sum of Seite ${i}`), `Somme de Seite ${i}`);
  const exec = RegExp.prototype.exec;
  let held = 0;
  RegExp.prototype.exec = function (text) {
    held++;
    return exec.call(this, text);
  };
  t.after(() => (RegExp.prototype.exec = exec));
  seite(0);
  assert.ok(held > 0 && held < patterns.length / 10, `${held} of ${patterns.length} patterns`);
  // More texts than are kept: the oldest one goes, not all of them.
  for (let i = 0; i < 12_000; i++) seite(i);
  held = 0;
  for (let i = 7_100; i < 12_000; i++) seite(i);
  assert.equal(held, 0);
});
