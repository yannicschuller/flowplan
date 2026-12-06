// "Eingang sortieren" (#940, lib/inbox-sort-match.ts): the suggestions
// without AI – the person's rules, what was learned from earlier moves
// (keyword overlap, capped history) and the order of the tiers.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HISTORY_MAX,
  capHistory,
  chooseSuggestion,
  itemWords,
  keywords,
  learnedScores,
  learnedTarget,
  matchRule,
  recentTarget,
  ruleMatches,
  suggestWithoutAi,
  type SortHistoryEntry,
  type SortRule,
} from "../lib/inbox-sort-match";

const FIN = "page:11111111-1111-4111-8111-111111111111";
const HOME = "space:22222222-2222-4222-8222-222222222222";
const TRIP = "page:33333333-3333-4333-8333-333333333333";
const GONE = "page:44444444-4444-4444-8444-444444444444";
const all = () => true;
const valid = (target: string) => target !== GONE;

test("keywords are folded, without stop words, numbers and short words, each once", () => {
  assert.deepEqual(keywords("Die Rechnung für Häuser-Strom 2026 und die RECHNUNG"), ["rechnung", "hauser", "strom"]);
  assert.deepEqual(keywords("a an is to of"), []);
  assert.equal(keywords("wort ".repeat(10) + Array.from({ length: 40 }, (_, i) => `w${i}xx`).join(" ")).length, 24);
  assert.deepEqual(itemWords({ title: "Flug buchen", content: "nach Lissabon" }), ["flug", "buchen", "lissabon"]);
});

test("a rule matches its field, any of its comma-separated words, case and accents aside", () => {
  const item = { title: "Stromrechnung März", content: "Bitte bis Freitag überweisen" };
  assert.equal(ruleMatches({ field: "title", contains: "RECHNUNG" }, item), true);
  assert.equal(ruleMatches({ field: "title", contains: "uberweisen" }, item), false);
  assert.equal(ruleMatches({ field: "content", contains: "uberweisen" }, item), true);
  assert.equal(ruleMatches({ field: "any", contains: "beleg, freitag" }, item), true);
  assert.equal(ruleMatches({ field: "any", contains: " , " }, item), false);
});

test("the first matching rule in the person's order wins; one whose destination is gone is skipped", () => {
  const rules: SortRule[] = [
    { id: "a", field: "title", contains: "rechnung", target: GONE },
    { id: "b", field: "any", contains: "strom", target: HOME },
    { id: "c", field: "title", contains: "rechnung", target: FIN },
  ];
  const item = { title: "Stromrechnung", content: "" };
  assert.equal(matchRule(rules, item, valid)?.id, "b");
  assert.equal(matchRule([rules[2], rules[1]], item, valid)?.id, "c");
  assert.equal(matchRule(rules, { title: "Urlaub", content: "" }, valid), null);
});

test("learned: earlier moves with shared keywords vote for their destination", () => {
  const history: SortHistoryEntry[] = [
    { target: FIN, words: ["rechnung", "strom"], at: 1 },
    { target: FIN, words: ["rechnung", "telefon"], at: 2 },
    { target: TRIP, words: ["flug", "lissabon", "hotel"], at: 3 },
    { target: GONE, words: ["rechnung", "strom", "gas"], at: 4 },
  ];
  assert.equal(learnedTarget(history, ["rechnung", "wasser"], valid), FIN);
  assert.equal(learnedTarget(history, ["hotel", "lissabon"], valid), TRIP);
  // No shared word: nothing learned.
  assert.equal(learnedTarget(history, ["geburtstag"], valid), null);
  // A gone destination never wins, even with the best overlap.
  assert.ok(!learnedScores(history, ["rechnung", "strom", "gas"], valid).has(GONE));
  // One weak overlap among many words stays below the threshold.
  assert.equal(learnedTarget([{ target: TRIP, words: ["a1x", "b1x", "c1x", "d1x", "e1x", "hotel"], at: 1 }], ["hotel", "q1x", "r1x", "s1x", "t1x"], all), null);
  // Newer moves count a little more.
  const tie: SortHistoryEntry[] = [
    { target: FIN, words: ["projekt"], at: 1 },
    { target: TRIP, words: ["projekt"], at: 100 },
  ];
  assert.equal(learnedTarget(tie, ["projekt"], all), TRIP);
});

test("the history keeps the newest HISTORY_MAX moves", () => {
  const long = Array.from({ length: HISTORY_MAX + 20 }, (_, i) => ({ target: FIN, words: ["x"], at: i }));
  const kept = capHistory(long);
  assert.equal(kept.length, HISTORY_MAX);
  assert.equal(kept[0].at, HISTORY_MAX + 19);
  assert.equal(Math.min(...kept.map((h) => h.at)), 20);
  assert.equal(recentTarget([{ target: GONE, words: [], at: 9 }, { target: HOME, words: [], at: 5 }], valid), HOME);
});

test("tiers: rule before learned before AI before the destination used last", () => {
  const rule: SortRule = { id: "r", field: "any", contains: "x", target: HOME };
  assert.deepEqual(chooseSuggestion({ rule, learned: FIN, ai: TRIP, recent: FIN }), { target: HOME, tier: "rule", ruleId: "r" });
  assert.deepEqual(chooseSuggestion({ learned: FIN, ai: TRIP, recent: HOME }), { target: FIN, tier: "learned" });
  assert.deepEqual(chooseSuggestion({ ai: TRIP, recent: HOME }), { target: TRIP, tier: "ai" });
  assert.deepEqual(chooseSuggestion({ recent: HOME }), { target: HOME, tier: "recent" });
  assert.equal(chooseSuggestion({}), null);
  const history: SortHistoryEntry[] = [{ target: TRIP, words: ["flug"], at: 5 }];
  assert.equal(suggestWithoutAi({ rules: [rule], history, item: { title: "x Flug", content: "" }, valid: all })?.tier, "rule");
  assert.equal(suggestWithoutAi({ rules: [], history, item: { title: "Flug", content: "" }, valid: all })?.tier, "learned");
  assert.deepEqual(suggestWithoutAi({ rules: [], history, item: { title: "Zahnarzt", content: "" }, valid: all }), { target: TRIP, tier: "recent" });
});
