// The words of a search text (#1608, modules/search/search-words.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_TERMS, searchWords } from "../modules/search/search-words";

const terms = (text: string) => searchWords(text).terms;

test("words apart, quoted words together", () => {
  assert.deepEqual(searchWords(" Gartenhaus   Fundament "), { phrase: "Gartenhaus Fundament", terms: ["Gartenhaus", "Fundament"] });
  assert.deepEqual(searchWords('Beton "Gartenhaus Fundament"'), { phrase: "Beton Gartenhaus Fundament", terms: ["Beton", "Gartenhaus Fundament"] });
  assert.deepEqual(terms('"noch nicht zu'), ["noch nicht zu"]);
  assert.deepEqual(terms("Rechnung AND offen"), ["Rechnung", "offen"]);
  assert.deepEqual(terms("and"), ["and"]);
  assert.deepEqual(searchWords("  "), { phrase: "", terms: [] });
});

test("signs between and around words", () => {
  assert.deepEqual(terms("Bericht – 07, (Entwurf);"), ["Bericht", "07", "Entwurf"]);
  assert.deepEqual(terms("a@b.de C++ 50%"), ["a@b.de", "C++", "50%"]);
  // Nothing but signs stays as it is.
  assert.deepEqual(terms("%"), ["%"]);
  assert.deepEqual(terms("- *"), ["- *"]);
});

test("a word inside another is not looked up twice; vowel signs keep words apart", () => {
  assert.deepEqual(terms("plan Planung plan"), ["Planung"]);
  assert.deepEqual(terms("Test test"), ["Test"]);
  assert.deepEqual(terms("काम कम"), ["काम", "कम"]);
});

test("a long text: the rest beyond the limit stays one expression", () => {
  const words = Array.from({ length: 20 }, (_, i) => `wort${10 + i}`);
  assert.equal(terms(words.join(" ")).length, MAX_TERMS);
  assert.equal(terms(words.join(" ")).at(-1), words.slice(MAX_TERMS - 1).join(" "));
});
