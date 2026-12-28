// "English" is British throughout, "English (US)" American: the source texts
// (locales/en.json) hold no American spelling, and nothing en-US shows holds
// a British one (modules/i18n/american-english.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { JsonValue } from "../modules/shared/json-value";
import { DOUBLE_L, ISE_STEMS, OUR_STEMS, americanEnglish } from "../modules/i18n/american-english.mjs";
import { translate } from "../modules/i18n/i18n";
import { catalogScript, ensureCatalog } from "../modules/i18n/i18n-catalogs-server";
import { catalogFor } from "../modules/templates/template-catalogs";

const json = (path: string): Record<string, string> => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const source = json("locales/en.json");
const generated = json("locales/generated/en-US.json");

// Search words of a setting or menu entry (lower case, no punctuation) name
// both spellings, so either finds the entry.
const searchWords = (text: string) => /^[^\p{Lu}.,;:!?]+$/u.test(text) && text.includes(" ");
// HTML tags and NAMES_OF_VARIABLES are no wording.
const wording = (text: string) => text.replace(/<[^>]+>|\w*[A-Z]_\w*/g, " ");
const findIn = (texts: [string, string][], pattern: RegExp, allowed: (word: string, text: string) => boolean) =>
  texts.flatMap(([key, text]) => [...wording(text).matchAll(pattern)].filter(([word]) => !allowed(word, text)).map(([word]) => `${word}: ${key.slice(0, 100)}`));

// ------------------------------------------------------------- British texts
const AMERICAN = new RegExp(
  `\\b(?:${[
    `\\w*(?:${ISE_STEMS})iz(?:e|ed|es|er|ers|ing|ation|ations|ational)`,
    `(?:un|dis|multi)?(?:${OUR_STEMS})or(?:s|ed|ing|ful|less|able|ite|ites|hood|al)?`,
    `(?:un|re)?(?:${DOUBLE_L})(?:ed|ing|er|ers)`,
    "center(?:s|ed|ing)?|(?:milli|centi|kilo)?meters?|liters?|fibers?|theaters?",
    "(?:ana|para|cata)lyz(?:e|ed|er|es|ing)|catalogs?|analogs?|licenses?|practic(?:ed|ing)|defense|offense",
    "gr[a]y(?:s|ed|ish|scale)?|enroll(?:s|ment)?|fulfill(?:s|ment)?|toward|judgment|artifacts?|math|aluminum|vacations?",
  ].join("|")})\\b`,
  "gi",
);
// American spelling that is right in a British text: names others gave.
const AMERICAN_NAMES = [
  "Authorization header", // HTTP
  "authorization code", // OAuth's name of the flow
  "“Authorized redirect URIs”", // a label of the Google Cloud Console
  "/.ssh/authorized_keys", // a file name
  "math code fences", // ```math in Markdown
];

test("the English source texts are British", () => {
  const found = findIn(
    Object.entries(source),
    AMERICAN,
    (word, text) => AMERICAN_NAMES.some((name) => text.includes(name) && name.toLowerCase().includes(word.toLowerCase())) || (searchWords(text) && text.split(" ").length > 1),
  );
  assert.deepEqual(found, [], "write the British spelling in t(de, en) – English (US) gets the American one by itself");
});

test("a list of search words with an American spelling has the British one too", () => {
  for (const text of Object.values(source).filter(searchWords))
    for (const [word] of text.matchAll(AMERICAN)) {
      if (AMERICAN_NAMES.some((name) => name.includes(word) && text.includes(name))) continue;
      const british = text.split(" ").some((other) => other !== word && americanEnglish(other) === word);
      assert.ok(british, `${word}: ${text}`);
    }
});

// ------------------------------------------------------------ American texts
// Wide patterns, wider than the rules, so a British word nobody thought of
// shows up; ordinary words that only look like one are listed.
const BRITISH = /\b(?:\w+is(?:e|ed|es|er|ers|ing|ation|ations|ational)|\w+lys(?:e|ed|er|ing)|\w*our(?:s|ed|ing|ite|ites|able|al|ful|hood)?|\w*(?:t|b|litt?)res?|centred|centring|\w+[aeiou]ll(?:ed|ing|er|ers)|licences?|(?:def|off|pret)ences?|\w+ogues?|\w*wards|gr[e]y\w*|practis\w+|programmes?|enrol|enrols|fulfil|fulfils|\w*(?:judg|enrol|fulfil|instal)e?ments?|\w*ilful\w*|artefacts?|learnt|spelt|burnt|whilst|amongst|cheques?|maths|cosy|storeys?|ageing|autumn|(?:un)?tick(?:s|ed|ing)?|on holiday)\b/gi;
const NOT_BRITISH = new Set(
  `otherwise exercise exercises precise raise raised raises raising rise rises rising noise turquoise revise revised revising promise promises
   enterprise surprise surprised advise advised arise wise likewise expertise premise franchise supervise supervised compromise compromised
   four hour hours our ours your yours tour tours pour source course resource
   billed billing called calling caller controlled controlling controller filled filling installed installing installer reinstalling
   killed killing pulled pulling rolled rolling scrolled scrolling smaller selling seller spelling telling polling
   afterwards forwards backwards schuller oomkilled jour`.split(/\s+/),
);
const american = (text: string) => translate("en-US")("", text);

test("English (US) shows no British spelling", async () => {
  await ensureCatalog("en-US");
  const shown = Object.keys(source).map((key): [string, string] => [key, american(key)]);
  assert.deepEqual(
    findIn(shown, BRITISH, (word, text) => NOT_BRITISH.has(word.toLowerCase()) || searchWords(text)),
    [],
    "a British word without a rule: add it to WORDS in modules/i18n/american-english.mjs",
  );
  const templates: [string, string][] = [];
  const collect = (value: JsonValue, path: string) => {
    const text = z.string().safeParse(value);
    if (text.success) templates.push([path, text.data]);
    else for (const [key, inner] of Object.entries(value ?? {})) collect(inner, `${path}.${key}`);
  };
  collect(JSON.parse(JSON.stringify(catalogFor("en-US"))), "template");
  assert.ok(templates.length > 0);
  assert.deepEqual(findIn(templates, BRITISH, (word) => NOT_BRITISH.has(word.toLowerCase())), []);
});

test("the generated American texts are current and keep their placeholders", () => {
  const expected = Object.fromEntries(
    Object.keys(source)
      .map((key) => [key, americanEnglish(source[key])])
      .filter(([key, text]) => text !== source[key]),
  );
  assert.deepEqual(generated, expected, "npm run i18n");
  const placeholders = (text: string) => (text.match(/\{\w+\}|<[^>]+>/g) || []).sort();
  for (const [key, text] of Object.entries(generated)) assert.deepEqual(placeholders(text), placeholders(source[key]), key);
});

test("en-US gets American texts, en the British ones, and names stay as written", async () => {
  await ensureCatalog("en-US");
  const us = translate("en-US");
  const gb = translate("en");
  assert.equal(us("Farbe", "Colour"), "Color");
  assert.equal(gb("Farbe", "Colour"), "Colour");
  assert.equal(us("Zentrieren", "Centre||action"), "Center");
  assert.equal(us("Anmelden", "Sign in"), "Sign in");
  // Our words change, a title with the same words does not.
  assert.equal(us("x", "Mark Favourite colours as open"), "Mark Favourite colours as open");
  assert.equal(us("x", "Tick off Paint the grey centre"), "Check off Paint the grey centre");
  // Server messages take the same way.
  const { localizedMessage } = await import("../modules/i18n/i18n-errors");
  assert.equal(localizedMessage("Unbekannte Farbe: grey", "en-US"), "Unknown color: grey");
  assert.equal(localizedMessage("Unbekannte Farbe: grey", "en"), "Unknown colour: grey");
  // The page loads only what differs, like any other catalogue.
  const script = await catalogScript("en-US");
  assert.ok(script?.body.includes('["en-US"]') && script.body.length < 120_000);
  assert.equal(await catalogScript("en"), null);
});

test("the rules: case, words, dates, and nothing inside code", () => {
  assert.equal(americanEnglish("Grey GREY grey"), "Gray GRAY gray");
  assert.equal(americanEnglish("Unticked, ticking off, without a tick"), "Unchecked, checking off, without a check mark");
  assert.equal(americanEnglish("Thursday, 26 November 2026, 24 Sept 2026, 12 March"), "Thursday, November 26, 2026, Sep 24, 2026, March 12");
  assert.equal(americanEnglish("licence license agpl"), "licence license agpl");
  for (const code of ['<b data-ticked="1">', ".centre", "colour=", "{Licence}", "a/centre/b", "tickets", "sticky", "analyses"]) assert.equal(americanEnglish(code), code);
  // A second pass changes nothing.
  for (const text of Object.values(source)) assert.equal(americanEnglish(americanEnglish(text)), americanEnglish(text));
});

test("templates in English (US): options, their colors and the records stay in step", () => {
  const british = catalogFor("en"), us = catalogFor("en-US");
  assert.deepEqual(Object.keys(us), Object.keys(british));
  const fields = (t: (typeof us)[string]) => [...(t.fields || []), ...(t.pages || []).flatMap((p) => p.fields)];
  for (const key of Object.keys(us)) {
    assert.deepEqual(fields(us[key]).map((f) => f.id), fields(british[key]).map((f) => f.id), key);
    for (const [i, field] of fields(us[key]).entries()) {
      const colors = field.optionColors;
      if (!colors) continue;
      for (const name of Object.keys(colors)) assert.ok(field.options?.includes(name), `${key}: ${name}`);
      assert.deepEqual(Object.values(colors), Object.values(fields(british[key])[i].optionColors!), key);
    }
  }
});

test("release notes read American for en-US", async () => {
  const { recentReleaseNotes } = await import("../modules/admin/user-update-notes");
  const { withContentLocale } = await import("../modules/platform/content-locale");
  const notes = [{ version: "9.0.0", features: [{ de: "Farben", en: "Colours of your favourites" }] }];
  const read = (locale: "en" | "en-US") => withContentLocale(locale, () => recentReleaseNotes({}, { current: "9.0.0", notes })).versions[0].features![0].en;
  assert.equal(read("en-US"), "Colors of your favorites");
  assert.equal(read("en"), "Colours of your favourites");
});
