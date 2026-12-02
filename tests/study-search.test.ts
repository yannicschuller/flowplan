// Searching cards by their learning state (#814, lib/study-search.ts): the
// query language of the card list, study.cards `query` and "Pauken".
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesCardQuery, parseCardQuery, sortCards, asksForSuspended, type SearchableCard } from "../lib/study-search";

const card = (over: Partial<SearchableCard> = {}): SearchableCard => ({
  front: "Mitochondrium",
  back: "Kraftwerk der Zelle",
  kind: "basic",
  state: "review",
  dueIn: 3,
  interval: 3,
  stability: 12.5,
  difficulty: 5.2,
  reps: 4,
  lapses: 1,
  suspended: false,
  buried: false,
  flag: 0,
  leech: false,
  tags: ["Biologie", "Zelle"],
  ...over,
});
const hit = (query: string, c: SearchableCard) => matchesCardQuery(c, parseCardQuery(query));

test("words search front and back, any letter case; quotes keep a phrase", () => {
  assert.ok(hit("mitochon", card()));
  assert.ok(hit("KRAFTWERK", card()));
  assert.ok(hit('"der Zelle"', card()));
  assert.ok(!hit('"Zelle der"', card()));
  assert.ok(!hit("Ribosom", card()));
  // All terms must match.
  assert.ok(hit("mito zelle", card()));
  assert.ok(!hit("mito ribosom", card()));
  assert.ok(hit("", card()), "an empty query finds everything");
});

test("is: states and marks", () => {
  const fresh = card({ state: "new", dueIn: null, interval: null, stability: null, difficulty: null, reps: 0, lapses: 0 });
  assert.ok(hit("is:new", fresh));
  assert.ok(!hit("is:new", card()));
  assert.ok(hit("is:review", card()));
  assert.ok(hit("is:learning", card({ state: "relearning", dueIn: 0 })));
  assert.ok(hit("is:relearn", card({ state: "relearning", dueIn: 0 })));
  assert.ok(!hit("is:relearn", card({ state: "learning", dueIn: 0 })));
  // Due: today or overdue, never a new card, nor one suspended or buried.
  assert.ok(hit("is:due", card({ dueIn: 0 })));
  assert.ok(hit("is:due", card({ dueIn: -4 })));
  assert.ok(!hit("is:due", card({ dueIn: 1 })));
  assert.ok(!hit("is:due", fresh));
  assert.ok(!hit("is:due", card({ dueIn: 0, suspended: true })));
  assert.ok(!hit("is:due", card({ dueIn: 0, buried: true })));
  assert.ok(hit("is:suspended", card({ suspended: true })));
  assert.ok(hit("is:buried", card({ buried: true })));
  assert.ok(hit("is:flagged", card({ flag: 2 })));
  assert.ok(!hit("is:flagged", card()));
  assert.ok(hit("is:leech", card({ leech: true })));
  // German words too.
  assert.ok(hit("ist:fällig", card({ dueIn: 0 })));
  assert.ok(hit("ist:ausgesetzt", card({ suspended: true })));
});

test("flag:, tag:, type:", () => {
  assert.ok(hit("flag:3", card({ flag: 3 })));
  assert.ok(!hit("flag:3", card({ flag: 1 })));
  assert.ok(hit("flag:0", card()));
  assert.ok(hit("tag:biologie", card()), "tags in any letter case");
  assert.ok(hit("tag:bio*", card()));
  assert.ok(!hit("tag:bio", card()), "without * the whole tag");
  assert.ok(hit("tag:none", card({ tags: [] })));
  assert.ok(!hit("tag:none", card()));
  assert.ok(hit('tag:"Zelle"', card()));
  assert.ok(hit("type:cloze", card({ kind: "cloze" })));
  assert.ok(!hit("type:cloze", card()));
});

test("prop: compares the learning state's numbers", () => {
  assert.ok(hit("prop:due<=3", card()));
  assert.ok(!hit("prop:due<3", card()));
  assert.ok(hit("prop:due=-2", card({ dueIn: -2 })));
  assert.ok(hit("prop:ivl>=3", card()));
  assert.ok(hit("prop:lapses>0", card()));
  assert.ok(hit("prop:lapses=1", card()));
  assert.ok(!hit("prop:lapses>1", card()));
  assert.ok(hit("prop:reps!=0", card()));
  assert.ok(hit("prop:s>12", card()));
  assert.ok(hit("prop:s<12,6", card()), "a decimal comma");
  assert.ok(hit("prop:d>=5.2", card()));
  // A new card has no due date, interval, stability or difficulty: only != matches.
  const fresh = card({ state: "new", dueIn: null, interval: null, stability: null, difficulty: null });
  assert.ok(!hit("prop:due<100", fresh));
  assert.ok(!hit("prop:s>0", fresh));
  assert.ok(hit("prop:s!=3", fresh));
});

test("a minus negates; terms not understood are searched as text", () => {
  assert.ok(hit("-is:new", card()));
  assert.ok(!hit("-is:review", card()));
  assert.ok(!hit("-tag:zelle", card()));
  assert.ok(hit("-ribosom", card()));
  // Unknown key or value: plain text, which finds nothing here.
  assert.equal(parseCardQuery("is:wonderful").terms[0].kind, "text");
  assert.equal(parseCardQuery("prop:foo>3").terms[0].kind, "text");
  assert.equal(parseCardQuery("flag:9").terms[0].kind, "text");
  assert.ok(!hit("is:wonderful", card()));
  // A lone minus is no term.
  assert.equal(parseCardQuery("- mito").terms.length, 1);
});

test("asks for suspended cards only with a positive is:suspended", () => {
  assert.ok(asksForSuspended(parseCardQuery("tag:x is:suspended")));
  assert.ok(!asksForSuspended(parseCardQuery("-is:suspended")));
  assert.ok(!asksForSuspended(parseCardQuery("is:due")));
});

test("long queries are capped", () => {
  const query = parseCardQuery(Array.from({ length: 100 }, (_, i) => `w${i}`).join(" "));
  assert.ok(query.terms.length <= 30);
});

test("sorting by a state column keeps cards without a value last", () => {
  const a = { ...card({ dueIn: 5, lapses: 0, stability: 3 }), id: "a" };
  const b = { ...card({ dueIn: -1, lapses: 4, stability: 40 }), id: "b" };
  const c = { ...card({ state: "new", dueIn: null, interval: null, stability: null, difficulty: null, lapses: 0 }), id: "c" };
  const d = { ...card({ dueIn: 5, lapses: 2, stability: 3 }), id: "d" };
  const ids = (list: { id: string }[]) => list.map((x) => x.id).join("");
  assert.equal(ids(sortCards([a, b, c, d], "due")), "badc", "equal values keep their order");
  assert.equal(ids(sortCards([a, b, c, d], "due", true)), "adbc", "new cards last either way");
  assert.equal(ids(sortCards([a, b, c, d], "lapses", true)), "bdac");
  assert.equal(ids(sortCards([a, b, c, d], "stability")), "adbc");
  assert.equal(ids(sortCards([a, b, c, d], "position")), "abcd");
});
