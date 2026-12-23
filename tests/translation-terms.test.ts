import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { translate } from "../lib/i18n";

// Wrong translations that came back (#1565): a proper name that was
// translated, and short English words taken in the wrong sense.

const folder = new URL("../locales/", import.meta.url);
const read = (file: string) => JSON.parse(readFileSync(new URL(file, folder), "utf8")) as Record<string, string>;
const languages = readdirSync(folder)
  .filter((f) => f.endsWith(".json") && f !== "en.json")
  .map((f) => f.slice(0, -5));

test("Flowplan is a name: every translation of a text that has it keeps it, uninflected", () => {
  assert.ok(languages.length >= 8, languages.join(", "));
  const wrong: string[] = [];
  for (const lang of languages) {
    for (const [en, text] of Object.entries(read(`${lang}.json`))) {
      if (!text) continue;
      if (/\bFlowplan\b/.test(en) && !/(?<!\p{Script=Latin})Flowplan(?!\p{Script=Latin})/u.test(text)) wrong.push(`${lang}: ${en.slice(0, 80)} → ${text.slice(0, 80)}`);
      // Polish case endings: "Flowplanu", "Flowplanem".
      if (lang === "pl" && /Flowplan\p{Ll}/u.test(text)) wrong.push(`${lang}: ${text.slice(0, 80)}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test("Polish: short interface words keep the sense of the interface", () => {
  const pl = read("pl.json");
  // Word → the wrong sense it had: an unable person, furniture, a fashion model, …
  const wrong: Record<string, string> = {
    Disabled: "Niepełnosprawny",
    Table: "Stół",
    Model: "Modelka",
    Bold: "Odważne",
    Kind: "Miły",
    Clear: "Jasne",
    Right: "Jasne",
    Markdown: "Przecena",
    Ruler: "Władca",
    Run: "Biegnij",
    Match: "Mecz",
    Breadcrumb: "Bułka tarta",
    Push: "Pchnij",
  };
  for (const [en, bad] of Object.entries(wrong)) {
    assert.ok(pl[en], `${en} is in the catalogue`);
    assert.notEqual(pl[en], bad, en);
  }
  // The same senses inside other texts.
  const senses = /niepełnosprawn|modelk|przecen[ayę]|władc|bułk|pchnij|biegnij|windy kosmiczne|(?<!\p{L})mecze?(?!\p{L})|(?<!\p{L})rynk(?:u|iem)(?!\p{L})/iu;
  assert.deepEqual(Object.entries(pl).filter(([, text]) => senses.test(text)).map(([en, text]) => `${en.slice(0, 60)} → ${text.slice(0, 80)}`), []);
});

test("“on” as the state of a switch is not the preposition or the article", () => {
  const preposition: Record<string, string> = { es: "el", fr: "le", ru: "в", pl: "na", pt: "no" };
  for (const lang of languages) {
    const text = read(`${lang}.json`)["on||switch"];
    assert.ok(text && text !== "on", lang);
    assert.notEqual(text, preposition[lang], lang);
  }
});

test("one English word with two meanings has a text for each", () => {
  const pairs: [string, string][] = [
    ["Clear", "Clear||theme"],
    ["Space", "Space||key"],
    ["Archive", "Archive||folder"],
    ["Resolution", "Resolution||image"],
    ["due", "due||cards"],
  ];
  const pl = read("pl.json");
  for (const [plain, other] of pairs) assert.notEqual(pl[plain], pl[other], other);
  assert.equal(translate("en")("Leertaste", "Space||key"), "Space");
});
