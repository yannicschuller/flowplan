// Searching My tasks (#865, lib/task-search.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesSearch, searchWords, similarTasks } from "../lib/task-search";

test("the search field: every word, in the title or the page's name, without case or accents", () => {
  assert.equal(matchesSearch("", ["Angebot prüfen"]), true);
  assert.equal(matchesSearch("   ", ["Angebot prüfen"]), true);
  assert.equal(matchesSearch("angebot", ["Angebot prüfen"]), true);
  assert.equal(matchesSearch("PRUFEN", ["Angebot prüfen"]), true, "ü without its dots");
  assert.equal(matchesSearch("cafe", ["Café eröffnen"]), true);
  assert.equal(matchesSearch("angebot umbau", ["Angebot prüfen", "Umbau Küche"]), true, "title and page together");
  assert.equal(matchesSearch("angebot garten", ["Angebot prüfen", "Umbau Küche"]), false);
  assert.equal(matchesSearch("küche", ["Fliesen", null, undefined, "Umbau Küche"]), true);
});

test("the words of a draft leave out shorthand and single letters", () => {
  assert.deepEqual(searchWords("Angebot @Anna #bau !hoch a prüfen"), ["angebot", "prufen"]);
});

test("similar open tasks while typing", () => {
  const tasks = ["Angebot Elektriker einholen", "Angebot Maler prüfen", "Fliesen aussuchen", "Elektriker anrufen", "Über Angebote sprechen"];
  const like = (draft: string, limit?: number) => similarTasks(draft, tasks, (t) => t, limit);
  assert.deepEqual(like("a"), [], "from 2 letters");
  assert.deepEqual(like("an"), ["Angebot Elektriker einholen", "Angebot Maler prüfen", "Elektriker anrufen", "Über Angebote sprechen"]);
  assert.deepEqual(like("angebot elek"), ["Angebot Elektriker einholen"]);
  // Three words or more: one may be missing; the best first.
  assert.deepEqual(like("Elektriker anrufen morgen"), ["Elektriker anrufen"]);
  assert.deepEqual(like("Angebot Elektriker morgen"), ["Angebot Elektriker einholen"]);
  assert.deepEqual(like("uber"), ["Über Angebote sprechen"]);
  assert.deepEqual(like("Angebot", 2), ["Angebot Elektriker einholen", "Angebot Maler prüfen"], "at most the limit");
  assert.deepEqual(like("@anna #bau"), [], "shorthand alone finds nothing");
  assert.deepEqual(like("Garten"), []);
});
