// Search folding keeps the vowel signs and virama of Devanagari (#1251):
// modules/shared/diacritics.ts, modules/platform/search-store.ts foldText and the data step that
// folds PostgreSQL's stored index again (search-fold-indic).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-search-fold-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { onPostgres } = await import("./helpers/backend");
const { foldText } = await import("../modules/platform/search-store");
const { foldDiacritics } = await import("../modules/shared/diacritics");
const { fold: aliasFold, matchedAlias, aliasIndex } = await import("../modules/shared/aliases");
const { dataSteps, runDataSteps, SEARCH_FOLD_STEP } = await import("../modules/api/data-steps");

// The folding before #1251: every combining mark removed.
const oldFold = (text: string) => [...text].map((ch) => ch.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "")).join("");

test("Devanagari keeps its vowel signs, virama and nukta", () => {
  assert.equal(foldText("काम"), "काम");
  assert.equal(foldText("कम"), "कम");
  assert.notEqual(foldText("काम"), foldText("कम"));
  assert.equal(foldText("विद्यालय"), "विद्यालय", "virama");
  assert.equal(foldText("हिंदी"), "हिंदी", "anusvara and vowel sign");
  // Nukta letters in canonical decomposition, the same whichever way typed.
  assert.equal(foldText("क़"), "क़");
  assert.equal(foldText("क़"), foldText("क़"));
  // Other scripts whose marks are letters: Bengali, Tamil, Thai, kana.
  for (const word of ["বাংলা", "தமிழ்", "ภาษาไทย"]) assert.equal(foldText(word), word.normalize("NFD"));
  assert.notEqual(foldText("が"), foldText("か"));
  assert.ok(!foldText("काम").includes("कम"));
});

test("Latin, Greek and Cyrillic fold exactly as before", () => {
  const european = [
    "Café crème, Übergänge, Straße, Maße, naïve, Ærøskøbing, Łódź, Žluťoučký kůň, Ångström, façade",
    "été (decomposed), Ǆ ǅ ǆ, ﬁ ligature, İstanbul, ÉCOLE, Dvořák, Smørrebrød",
    "Καλημέρα Ελλάδα, ΐ ΰ ϊ, Σίσυφος",
    "Ёлка, мой край, Їжак, ґанок, Ќ",
    "1️⃣ #️⃣ ❤️ 👍🏽 — „Zitat“ … ‹›",
    "́ a stray mark first, and after a space ̈",
  ];
  for (const text of european) {
    assert.equal(foldText(text), oldFold(text), text);
    assert.equal(foldDiacritics(text), oldFold(text), text);
  }
  assert.equal(foldText("Café"), "cafe");
  assert.equal(foldText("ü"), "u");
  assert.equal(foldText("Ελλάδα"), "ελλαδα");
  assert.equal(foldText("Ёлка"), "елка");
  // Mixed: the marks after Devanagari stay, the Latin accents in the same text go.
  assert.equal(foldText("Café काम Müller"), "cafe काम muller");
});

test("aliases fold as the search does", () => {
  assert.equal(aliasFold("Café"), "cafe");
  assert.equal(aliasFold("काम"), "काम");
  assert.equal(matchedAlias("सूची", ["काम"], "कम"), undefined);
  assert.equal(matchedAlias("सूची", ["काम"], "काम"), "काम");
  // A whole word: "कम" is not the start of "कमरा" (a vowel sign follows).
  assert.equal(aliasIndex("यह कमरा है", "कम"), -1);
  assert.equal(aliasIndex("बहुत कम समय", "कम"), 5);
  assert.equal(aliasIndex("ein Café hier", "Café"), 4);
});

test("the data step folds the stored index again, once", async () => {
  assert.ok(dataSteps().some((s) => s.name === SEARCH_FOLD_STEP));
  // A new database ran it at its first start.
  assert.ok(await one("SELECT 1 FROM data_migrations WHERE name=?", SEARCH_FOLD_STEP));
  const page = id();
  const { addEntry } = await import("../modules/platform/search-store");
  await addEntry(page, "", "काम की सूची", "Café और काम");
  await addEntry(page, "r1", "Übergabe", "nur Latein");
  if (onPostgres) {
    // As stored before #1251.
    await run("UPDATE search_index SET title_folded=?,body_folded=? WHERE page_id=? AND row_id=''", oldFold("काम की सूची"), oldFold("Café और काम"), page);
    const latin = await one<{ title_folded: string }>("SELECT title_folded FROM search_index WHERE page_id=? AND row_id='r1'", page);
    assert.equal(latin!.title_folded, "ubergabe");
    // Marked as done: another start does not run it again.
    await runDataSteps([SEARCH_FOLD_STEP]);
    assert.equal((await one<{ title_folded: string }>("SELECT title_folded FROM search_index WHERE page_id=? AND row_id=''", page))!.title_folded, oldFold("काम की सूची"));
    await run("DELETE FROM data_migrations WHERE name=?", SEARCH_FOLD_STEP);
    await runDataSteps([SEARCH_FOLD_STEP]);
    const rows = await all<{ row_id: string; title_folded: string; body_folded: string }>("SELECT row_id,title_folded,body_folded FROM search_index WHERE page_id=? ORDER BY row_id", page);
    assert.deepEqual(rows, [
      { row_id: "", title_folded: "काम की सूची", body_folded: "cafe और काम" },
      { row_id: "r1", title_folded: "ubergabe", body_folded: "nur latein" },
    ]);
    assert.ok(await one("SELECT 1 FROM data_migrations WHERE name=?", SEARCH_FOLD_STEP));
  } else {
    // SQLite's FTS5 index folds by itself: nothing to change, the step only marks.
    await run("DELETE FROM data_migrations WHERE name=?", SEARCH_FOLD_STEP);
    await runDataSteps([SEARCH_FOLD_STEP]);
    assert.ok(await one("SELECT 1 FROM data_migrations WHERE name=?", SEARCH_FOLD_STEP));
    assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM search_index WHERE search_index MATCH ? AND page_id=?", '"काम"', page))!.n), 1);
    assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM search_index WHERE search_index MATCH ? AND page_id=?", '"कमी"', page))!.n), 0);
  }
});

test("Arabic harakat and Hebrew niqqud go, as before: a search typed without them finds the text", async () => {
  const { foldDiacritics } = await import("../modules/shared/diacritics");
  assert.equal(foldDiacritics("كِتَابٌ"), "كتاب");
  assert.equal(foldDiacritics("שָׁלוֹם"), "שלום");
});
