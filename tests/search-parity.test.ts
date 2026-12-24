// The full-text search gives the same hits in the same order on SQLite (FTS5,
// trigram tokenizer, bm25) and on PostgreSQL (pg_trgm, BM25 in SQL,
// modules/platform/search-store.ts): one corpus, one set of expectations, run on
// whichever database the test run uses (docs/architecture/database.md §5a).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-search-parity-"));
const { run, id, one } = await import("../modules/platform/db");
const { onPostgres } = await import("./helpers/backend");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { searchWorkspace, termMatches, refreshSearchIndex, MARK_START, MARK_END } = await import("../modules/search/search-index");
const { searchStoreInfo, refreshSearchStats } = await import("../modules/platform/search-store");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Parity", "parity@example.test");
const me: Identity = { id: uid, name: "Parity", email: "parity@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(me.id, "Parität");
const space = (await bootstrap(me, wid)).spaces[0].id;
const pages = new Map<string, string>();
async function page(title: string, html: string) {
  const pid = createdResult(await command(me, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "document" })).id;
  await run("INSERT INTO documents(page_id,html) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET html=excluded.html", pid, html);
  pages.set(pid, title);
  return pid;
}
const filler = (n: number) => Array.from({ length: n }, (_, i) => `wort${i}`).join(" ");

// German compounds, accents, case.
await page("Projektplanung Q3", "<p>Meilensteine und Budget.</p>");
await page("Notizen", `<p>Die Planung des Umzugs ist offen. ${filler(10)}</p>`);
await page("Übergabe", "<p>Übergänge im Team, Straße und Maße.</p>");
// Frequency and length: three hits beat one; the same hit in a shorter text first.
await page("Inventar", `<p>Kühlschrank hier, Kühlschrank da, noch ein Kühlschrank. ${filler(30)}</p>`);
await page("Küche", `<p>Ein Kühlschrank. ${filler(30)}</p>`);
await page("Keller", `<p>Ein Kühlschrank. ${filler(300)}</p>`);
// French, Chinese, Japanese.
await page("Réunion", "<p>L'élève présente le résumé du café.</p>");
await page("项目计划", "<p>我们的项目计划包括三个阶段，第二阶段是测试。</p>");
await page("会議", "<p>来週の会議の議事録を共有します。</p>");
// Hindi (#1251): vowel signs and virama are part of the word.
await page("काम की सूची", "<p>आज का काम पूरा करना है।</p>");
await page("कम समय", "<p>बहुत कम समय बचा है।</p>");
await page("विद्यालय", "<p>नया विद्यालय खुला।</p>");
// Several phrases: a rare one counts more than a common one.
for (let i = 0; i < 6; i++) await page(`Allerlei ${i}`, `<p>gemeinsam ${filler(5)}</p>`);
await page("Seltenes", `<p>einzigartig ${filler(5)}</p>`);
await refreshSearchIndex();
await refreshSearchStats(true);

const titles = async (q: string) => (await searchWorkspace(me, wid, q)).map((h) => h.title);

test("the store in use", async () => {
  const info = await searchStoreInfo();
  assert.equal(info.backend, onPostgres ? "postgres" : "sqlite");
  // With pg_trgm (on every standard PostgreSQL) the trigram indexes are there.
  if (onPostgres) assert.equal(info.trigram, !!(await one("SELECT 1 FROM pg_extension WHERE extname='pg_trgm'")));
  assert.ok(info.entries >= pages.size);
});

test("parts of words, case and diacritics", async () => {
  // "plan" inside "Projektplanung" and "Planung": the title hit first.
  assert.deepEqual(await titles("planung"), ["Projektplanung Q3", "Notizen"]);
  assert.deepEqual(await titles("PROJEKTPLAN"), ["Projektplanung Q3"]);
  assert.deepEqual(await titles("ubergange"), ["Übergabe"]);
  assert.deepEqual(await titles("Uberga"), ["Übergabe"]);
  assert.deepEqual(await titles("strasse"), [], "ß is not ss (FTS5 does not fold it either)");
  assert.deepEqual(await titles("straße"), ["Übergabe"]);
  assert.deepEqual(await titles("eleve"), ["Réunion"]);
  assert.deepEqual(await titles("RÉSUMÉ"), ["Réunion"]);
});

test("Chinese and Japanese without spaces", async () => {
  assert.deepEqual(await titles("项目计划"), ["项目计划"]);
  assert.deepEqual(await titles("第二阶段"), ["项目计划"]);
  assert.deepEqual(await titles("议事录"), [], "simplified ≠ Japanese kanji");
  assert.deepEqual(await titles("議事録"), ["会議"]);
  // Two characters: the short scan (both databases alike).
  assert.deepEqual(await titles("会議"), ["会議"]);
  assert.deepEqual(await titles("测试"), ["项目计划"]);
});

test("Hindi: vowel signs and virama are not folded away (#1251)", async () => {
  assert.deepEqual(await titles("काम"), ["काम की सूची"]);
  assert.deepEqual(await titles("कम"), ["कम समय"]);
  assert.deepEqual(await titles("विद्या"), ["विद्यालय"]);
  assert.deepEqual(await titles("विदया"), [], "without the virama it is another word");
  const [hit] = await searchWorkspace(me, wid, "पूरा");
  assert.ok(hit.snippet.includes(`${MARK_START}पूरा${MARK_END}`), hit.snippet);
});

test("BM25: title over text, frequency, length", async () => {
  assert.deepEqual(await titles("kühlschrank"), ["Inventar", "Küche", "Keller"]);
  assert.deepEqual(await titles("kuhlschrank"), ["Inventar", "Küche", "Keller"]);
});

test("snippets mark the hit in the original spelling", async () => {
  const [hit] = await searchWorkspace(me, wid, "ubergange");
  assert.ok(hit.snippet.includes(`${MARK_START}Übergänge${MARK_END}`), hit.snippet);
  const [far] = await searchWorkspace(me, wid, "wort299");
  assert.equal(far.title, "Keller");
  assert.ok(far.snippet.startsWith("…") && far.snippet.includes(`${MARK_START}wort299${MARK_END}`), far.snippet);
  const [cjk] = await searchWorkspace(me, wid, "第二阶段");
  assert.ok(cjk.snippet.includes(`${MARK_START}第二阶段${MARK_END}`), cjk.snippet);
});

test("several phrases: the rarer one weighs more (IDF)", async () => {
  // (The workspace's own example pages may use the words as well.)
  const hits = (await termMatches(wid, ["gemeinsam", "einzigartig"], { limit: 20 })).filter((h) => pages.has(h.page_id));
  assert.equal(hits.length, 7);
  assert.equal(pages.get(hits[0].page_id), "Seltenes");
  assert.ok(hits.slice(1).every((h) => pages.get(h.page_id)!.startsWith("Allerlei")));
});

test("title-only matches (duplicate titles, related pages)", async () => {
  const { textMatch } = await import("../modules/platform/search-store");
  const match = textMatch(["planung", "notiz"], { titleOnly: true });
  const { all } = await import("../modules/platform/db");
  const rows = await all<{ title: string }>(
    `SELECT s.title FROM search_index s JOIN pages p ON p.id=s.page_id WHERE ${match.where} AND p.workspace_id=? ORDER BY ${match.rank}`,
    ...match.whereArgs,
    wid,
    ...match.rankArgs,
  );
  assert.deepEqual(rows.map((r) => r.title).sort(), ["Notizen", "Projektplanung Q3"]);
});

test("formatting inside a word does not split it", async () => {
  await page("Formatiert", "<p><strong>Pro</strong>jektmappe und Donau<em>dampf</em>schiff, H<sub>2</sub>O</p><p>Ende</p>");
  await refreshSearchIndex();
  assert.deepEqual(await titles("Projektmappe"), ["Formatiert"]);
  assert.deepEqual(await titles("Donaudampfschiff"), ["Formatiert"]);
  assert.deepEqual(await titles("H2O"), ["Formatiert"]);
  // Blocks stay apart.
  assert.deepEqual(await titles("H2OEnde"), []);
});

test("short queries ignore the case of letters beyond ASCII", async () => {
  await page("Speisekammer", "<p>Öl und Essig.</p>");
  await refreshSearchIndex();
  for (const q of ["Öl", "öl", "ÖL"]) assert.deepEqual(await titles(q), ["Speisekammer"], q);
});

// The spellings of a short query (every mix of lower and upper case) are
// built for short queries only: built for a long one they doubled with
// every letter, and a query of 30 letters ran the server out of memory.
test("a long query is not spelt out in every case", async () => {
  await page("Haustechnik", "<p>Heizungsüberprüfung im Kellerraum.</p>");
  await refreshSearchIndex();
  const started = Date.now();
  assert.deepEqual(await titles("UBERPRUFUNG im kellerraum abcdefghijklmnop"), []);
  assert.deepEqual(await titles("Heizungsüberprüfung im Kellerraum"), ["Haustechnik"]);
  assert.ok(Date.now() - started < 5000);
});

// #1608: every word must occur, in any order and place; what stands there as
// typed ranks higher; quotes keep an expression exact.
test("several words in any order, the exact expression first", async () => {
  await page("Bauplan", `<p>Das Fundament ist fertig. ${filler(40)} Danach kommt das Gartenhaus.</p>`);
  await page("Bestellung", `<p>${filler(200)} Für das Gartenhaus Fundament Beton bestellen. ${filler(200)}</p>`);
  await page("Fundament unter dem Gartenhaus", "<p>Skizze.</p>");
  await page("Gartenhaus Fundament", "<p>Übersicht.</p>");
  await page("Nur Gartenhaus", "<p>Farbe.</p>");
  await page("Nur Fundament", "<p>Kies.</p>");
  await refreshSearchIndex();
  const all = ["Gartenhaus Fundament", "Fundament unter dem Gartenhaus", "Bestellung", "Bauplan"];
  assert.deepEqual(await titles("Gartenhaus Fundament"), all);
  assert.deepEqual(await titles("  GARTENHAUS   fundament "), all, "case and spaces do not matter");
  // Signs belong to the exact expression, not to the words.
  assert.deepEqual((await titles("Gartenhaus, Fundament")).sort(), [...all].sort());
  assert.deepEqual((await titles("Fundament Gartenhaus")).sort(), [...all].sort());
  // The last word may be unfinished; parts of words count as before.
  assert.deepEqual((await titles("Fundament Garte")).sort(), [...all].sort());
  assert.deepEqual((await titles("haus funda")).sort(), [...all].sort());
  // Quotes: only what stands there like that, also while still typing.
  for (const q of ['"Gartenhaus Fundament"', '"gartenhaus fundament', '"Gartenhaus Fund']) assert.deepEqual(await titles(q), ["Gartenhaus Fundament", "Bestellung"], q);
  assert.deepEqual(await titles('Beton "Gartenhaus Fundament"'), ["Bestellung"]);
  assert.deepEqual(await titles("Gartenhaus Fundament Dachziegel"), []);
  // AND between words means the same.
  assert.deepEqual((await titles("Fundament AND Gartenhaus")).sort(), [...all].sort());
});

test("the snippet of several words marks them, and the exact expression where it stands", async () => {
  const hits = new Map((await searchWorkspace(me, wid, "Gartenhaus Fundament")).map((h) => [h.title, h.snippet]));
  assert.ok(hits.get("Bestellung")!.includes(`${MARK_START}Gartenhaus Fundament${MARK_END}`), hits.get("Bestellung"));
  assert.ok(hits.get("Bauplan")!.includes(`${MARK_START}Fundament${MARK_END}`), hits.get("Bauplan"));
});

test("short words and signs among several words", async () => {
  await page("Umsatz im Q3", "<p>Bericht.</p>");
  await page("Quartal", "<p>Der Umsatz stieg, das Öl war teuer (q3).</p>");
  await page("Umsatz im Q4", "<p>Bericht.</p>");
  await refreshSearchIndex();
  assert.deepEqual(await titles("q3 Umsatz"), ["Umsatz im Q3", "Quartal"]);
  assert.deepEqual(await titles("ÖL Q3"), ["Quartal"], "only short words");
  assert.deepEqual(await titles("Umsatz - Q3"), ["Umsatz im Q3", "Quartal"], "a dash is no word");
  assert.deepEqual(await titles("100% Umsatz"), []);
  for (const q of ['Umsatz "', '"" Umsatz', "Umsatz * Q3", "Umsatz NEAR( Q3", "Umsatz' Q3;", "a_b Umsatz%", '" "', "AND", "- %"]) await assert.doesNotReject(async () => await titles(q), q);
  // More words than are looked up one by one.
  assert.deepEqual(await titles(Array.from({ length: 30 }, (_, i) => `wort${270 + i}`).join(" ")), ["Keller"]);
});

test("a text condition of the search language: any order, in quotes exact", async () => {
  assert.deepEqual((await titles("type:document Fundament Gartenhaus")).sort(), ["Bauplan", "Bestellung", "Fundament unter dem Gartenhaus", "Gartenhaus Fundament"]);
  assert.deepEqual((await titles('type:document "Gartenhaus Fundament"')).sort(), ["Bestellung", "Gartenhaus Fundament"]);
  assert.deepEqual((await titles('type:document Gartenhaus -"Gartenhaus Fundament"')).sort(), ["Bauplan", "Fundament unter dem Gartenhaus", "Nur Gartenhaus"]);
});
