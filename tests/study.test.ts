// Flashcards, the domain (docs/specs/flashcards.md §14.1 study.test.ts):
// the card index, the queue with its limits, ratings and undo, personal
// settings and who may do what. Runs on SQLite and PostgreSQL (test:db).
import type { StudySettings } from "../modules/shared/study-schema";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-study-"));
// Within six hours of Berlin's 04:00 cutoff, use a zone where it is
// 05:xx so learning steps and buried siblings stay on the same study day.
// Etc/GMT reverses the offset sign. The app and database keep the same clock.
const { DEFAULT_DAY_START, studyClock } = await import("../modules/study/study-day");
function studyZoneAt(now: number) {
  const berlin = "Europe/Berlin";
  const { end } = studyClock(now, berlin);
  if (end - now >= 6 * 3600_000) return berlin;
  const offset = (DEFAULT_DAY_START + 1 - new Date(now).getUTCHours() + 24) % 24;
  return `Etc/GMT-${offset}`;
}
const zone = studyZoneAt(Date.now());
const { id, run, one, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { studyDecks } = await import("../modules/study/study-stats");
const { htmlState } = await import("../modules/document-model/document-server");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner");
const reader = await user("reader");
const wid = await createWorkspace(owner.id, "Lernen"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, reader.id, "viewer");
const as = (who: Identity) => async <Input extends { action: string }>(body: Input): Promise<any> => await command(who, body);
const act = as(owner);
async function deck(title: string, settings: Partial<StudySettings> = {}) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
  const db = await database(pageId);
  await act({
    action: "database.update",
    pageId,
    version: db.version,
    fields: [
      { id: "title", name: "Vorderseite", type: "text" },
      { id: "back", name: "Rückseite", type: "text" },
      { id: "tags", name: "Tags", type: "multiselect", options: ["A", "B"] },
      { id: "secret", name: "Geheim", type: "text", access: { read: "editors" } },
    ],
    views: [
      { id: "study", name: "Lernen", type: "study", filters: [], sorts: [] },
      { id: "chapter", name: "Nur A", type: "study", filters: [{ field: "tags", op: "contains", value: "A" }], sorts: [] },
      { id: "table", name: "Alle Karten", type: "table", filters: [], sorts: [] },
    ],
  });
  await act({ action: "study.settings", pageId, settings: { version: 1, front: { field: "title" }, back: { field: "back" }, ...settings } });
  return pageId;
}
const card = async (pageId: string, front: string, back: string, extra: { tags?: string[]; secret?: string } = {}) =>
  createdResult(await act({ action: "row.create", pageId, cells: { title: front, back, ...extra } })).id;
const queue = async (who: Identity, pageId: string, more: { limit?: number; viewId?: string; zone?: string; ahead?: boolean } = {}) => await as(who)({ action: "study.queue", pageId, zone, ...more });
const rate = async (who: Identity, pageId: string, c: { rowId: string; sub: string }, rating: number, more: { id?: string; durationMs?: number; reviewedAt?: number; zone?: string } = {}) =>
  await as(who)({ action: "study.review", pageId, rowId: c.rowId, sub: c.sub, rating, id: randomUUID(), zone, ...more });

test("a deck derives cards from its records and studies them with daily limits", async () => {
  const pageId = await deck("Spanisch", { newPerDay: 2 });
  await card(pageId, "hola", "hallo", { tags: ["A"] });
  await card(pageId, "perro", "Hund");
  await card(pageId, "gato", "Katze", { tags: ["A"] });
  await card(pageId, "leer", "");
  const first = await queue(owner, pageId);
  assert.equal(first.configured, true);
  // The record without a back is no card.
  assert.equal(first.total, 3);
  assert.deepEqual(first.counts, { new: 2, learning: 0, review: 0 });
  assert.deepEqual(first.cards.map((c: any) => c.front.text), ["hola", "perro"]);
  assert.deepEqual(first.cards[0].back, { text: "hallo", formatted: true });
  // A study view's filter is a sub-deck.
  assert.deepEqual((await queue(owner, pageId, { viewId: "chapter" })).cards.map((c: any) => c.front.text), ["hola", "gato"]);
  // Good on a new card: a learning step, the new limit is used once.
  const after = await rate(owner, pageId, first.cards[0], 3);
  assert.equal(after.review.memory.state, 1);
  assert.equal(after.done.new, 1);
  assert.deepEqual(after.counts, { new: 1, learning: 1, review: 0 });
  // Learning cards due within 20 minutes come first.
  const next = await queue(owner, pageId);
  assert.equal(next.cards[0].rowId, first.cards[0].rowId);
  assert.equal(next.cards[0].memory.state, 1);
  // Easy graduates to a review on a later study day.
  const easy = await rate(owner, pageId, next.cards[0], 4);
  assert.equal(easy.review.memory.state, 2);
  assert.match(easy.review.memory.dueDay, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(easy.counts.learning, 0);
  // Both new cards of today used: "Heute mehr lernen" adds more for today.
  await rate(owner, pageId, (await queue(owner, pageId)).cards.find((c: any) => !c.memory), 3);
  assert.equal((await queue(owner, pageId)).counts.new, 0);
  const more = await act({ action: "study.prefs", pageId, zone, more: { new: 10 } });
  assert.equal(more.limits.new, 12);
  assert.equal(more.counts.new, 1);
  // Own limits override the deck's, null returns to them.
  assert.equal((await act({ action: "study.prefs", pageId, zone, newPerDay: 0 })).limits.new, 10);
  assert.equal((await act({ action: "study.prefs", pageId, zone, newPerDay: null })).limits.new, 12);
});

test("a rating is idempotent by its id and the last one can be undone by replaying the log", async () => {
  const pageId = await deck("Undo");
  const rowId = await card(pageId, "uno", "eins");
  const [c] = (await queue(owner, pageId)).cards;
  const reviewId = randomUUID();
  const once = await rate(owner, pageId, c, 1, { id: reviewId });
  const again = await rate(owner, pageId, c, 4, { id: reviewId });
  assert.equal(again.duplicate, true);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM review_log WHERE row_id=?", rowId))!.n), 1);
  assert.equal(once.review.memory.state, 1);
  const second = await rate(owner, pageId, c, 3);
  // Only the last rating of a card.
  await assert.rejects(async () => await act({ action: "study.undo", pageId, reviewId, zone }), /letzte Wertung/);
  const undone = await act({ action: "study.undo", pageId, reviewId: second.review.id, zone });
  assert.equal(undone.card.rowId, rowId);
  const state = await one<{ stability: number; reps: number }>("SELECT stability,reps FROM card_states WHERE user_id=? AND row_id=?", owner.id, rowId);
  assert.equal(Number(state!.reps), 1);
  assert.equal(Number(state!.stability), once.review.memory.stability);
  // Undoing the first one too: the card is new again and the new limit freed.
  const fresh = await act({ action: "study.undo", pageId, reviewId, zone });
  assert.equal(await one("SELECT 1 FROM card_states WHERE user_id=? AND row_id=?", owner.id, rowId), undefined);
  assert.equal(fresh.done.new, 0);
  assert.equal(fresh.counts.new, 1);
  await assert.rejects(async () => await act({ action: "study.undo", pageId, reviewId, zone }), /schon rückgängig/);
});

test("reverse cards and siblings: one card of a record per study day", async () => {
  const pageId = await deck("Umgekehrt", { reverse: true });
  await card(pageId, "rojo", "rot");
  const q = await queue(owner, pageId);
  assert.equal(q.total, 2);
  // Never both sides of a record in one day.
  assert.equal(q.cards.length, 1);
  assert.equal(q.cards[0].sub, "");
  await rate(owner, pageId, q.cards[0], 4);
  assert.equal((await queue(owner, pageId)).counts.new, 0);
  const deckRow = (await all<{ sub: string }>("SELECT sub FROM study_cards WHERE page_id=? ORDER BY sub", pageId)).map((r) => r.sub);
  assert.deepEqual(deckRow, ["", "r"]);
});

test("the back from the record's document below its first rule", async () => {
  const pageId = await deck("Dokument", { front: { document: "above" }, back: { document: "below" } });
  const rowId = await card(pageId, "Titel", "");
  await act({ action: "row.update", pageId, rowId, version: 1, cells: { title: "Titel" } });
  const html = "<p>Was ist <strong>H₂O</strong>?</p><hr><p>Wasser</p><img src=\"/api/files/x\" alt=\"Bild\">";
  const doc = await one<{ generation: string }>("SELECT generation FROM row_documents WHERE row_id=?", rowId);
  if (doc) await run("UPDATE row_documents SET html=?,state=? WHERE row_id=?", html, htmlState(html), rowId);
  else await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", rowId, htmlState(html), html, id());
  const [c] = (await queue(owner, pageId)).cards;
  assert.match(c.front.html, /^<p>Was ist <strong>H₂O<\/strong>\?<\/p>$/);
  assert.match(c.back.html, /<p>Wasser<\/p>/);
  assert.doesNotMatch(c.back.html, /<hr/);
});

test("reading is enough to study; the mapping needs write access; read tokens do not rate", async () => {
  const pageId = await deck("Rechte");
  await card(pageId, "sí", "ja");
  const q = await queue(reader, pageId);
  assert.equal(q.cards.length, 1);
  const rated = await rate(reader, pageId, q.cards[0], 3);
  assert.equal(rated.review.memory.state, 1);
  // Own state: the owner's deck is still new for the owner.
  assert.equal((await queue(owner, pageId)).counts.new, 1);
  await assert.rejects(async () => await command(reader, { action: "study.settings", pageId, settings: null }), /Keine Berechtigung/);
  await assert.rejects(async () => await command(reader, { action: "database.settings", pageId, settings: { study: null } }), /Keine Berechtigung|Unbekannte Einstellung/);
  await assert.rejects(async () => await act({ action: "database.settings", pageId, settings: { study: null } }), /Unbekannte Einstellung/);
  const readToken = { ...owner, apiScope: "read" as const };
  await assert.rejects(async () => await rate(readToken, pageId, q.cards[0], 3), /nur lesen/);
  const writeToken = { ...owner, apiScope: "write" as const };
  const viaApi = await rate(writeToken, pageId, q.cards[0], 3);
  assert.equal((await one<{ source: string }>("SELECT source FROM review_log WHERE id=?", viaApi.review.id))!.source, "api");
  // Studying is not an edit and leaves no audit entry; the mapping is.
  assert.equal(await one("SELECT 1 FROM audit WHERE action LIKE 'study.review' LIMIT 1"), undefined);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='study.settings' LIMIT 1"));
  // Deck list (MCP): counts per person.
  const decks = await studyDecks(reader, wid, zone);
  assert.ok(decks.some((d) => d.pageId === pageId && d.learning === 1));
});

test("hidden sides and private records give no cards", async () => {
  const pageId = await deck("Verborgen", { back: { field: "secret" } });
  await card(pageId, "clave", "x", { secret: "Schlüssel" });
  assert.equal((await queue(owner, pageId)).total, 1);
  const hidden = await queue(reader, pageId);
  assert.equal(hidden.blocked, "hidden");
  assert.equal(hidden.total, 0);
  const open = await deck("Privat");
  const mine = await card(open, "privado", "privat");
  await card(open, "público", "öffentlich");
  await run("UPDATE rows SET access='private' WHERE id=?", mine);
  assert.deepEqual((await queue(reader, open)).cards.map((c: any) => c.front.text), ["público"]);
  await assert.rejects(async () => await rate(reader, open, { rowId: mine, sub: "" }, 3), /Karte nicht gefunden/);
});

test("trash, restore and a changed mapping keep the learning state", async () => {
  const pageId = await deck("Papierkorb");
  const rowId = await card(pageId, "agua", "Wasser");
  const [c] = (await queue(owner, pageId)).cards;
  await rate(owner, pageId, c, 4);
  await act({ action: "row.delete", pageId, rowId });
  assert.equal((await queue(owner, pageId)).total, 0);
  assert.ok((await one<{ orphaned_at: number | null }>("SELECT orphaned_at FROM card_states WHERE row_id=?", rowId))!.orphaned_at);
  await act({ action: "row.trash.restore", trashId: rowId });
  const back = await queue(owner, pageId);
  assert.equal(back.total, 1);
  assert.equal(back.states.review, 1);
  assert.equal((await one<{ orphaned_at: number | null }>("SELECT orphaned_at FROM card_states WHERE row_id=?", rowId))!.orphaned_at, null);
  // Another mapping rebuilds the index; the keys and the state stay.
  await act({ action: "study.settings", pageId, settings: { version: 1, front: { field: "back" }, back: { field: "title" } } });
  const swapped = await queue(owner, pageId);
  assert.equal(swapped.states.review, 1);
  // A removed mapping: no deck any more.
  await act({ action: "study.settings", pageId, settings: null });
  assert.equal((await queue(owner, pageId)).configured, false);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM study_cards WHERE page_id=?", pageId))!.n), 0);
});

test("leaving the workspace removes the learning state, the own log stays", async () => {
  const pageId = await deck("Mitglied");
  await card(pageId, "luz", "Licht");
  const learner = await user("learner");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, learner.id, "viewer");
  const [c] = (await queue(learner, pageId)).cards;
  await rate(learner, pageId, c, 3);
  assert.ok(await one("SELECT 1 FROM card_states WHERE user_id=?", learner.id));
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, learner.id);
  assert.equal(await one("SELECT 1 FROM card_states WHERE user_id=?", learner.id), undefined);
  assert.ok(await one("SELECT 1 FROM review_log WHERE user_id=?", learner.id));
  await assert.rejects(async () => await queue(learner, pageId));
});

test("invalid mappings are refused", async () => {
  const pageId = await deck("Ungültig");
  await assert.rejects(async () => await act({ action: "study.settings", pageId, settings: { version: 1, front: { field: "nope" }, back: { field: "back" } } }), /unbekannte Eigenschaft/);
  await assert.rejects(async () => await act({ action: "study.settings", pageId, settings: { version: 1, front: { field: "back" }, back: { field: "back" } } }), /verschiedene/);
  await assert.rejects(async () => await act({ action: "study.settings", pageId, settings: { version: 1, front: { field: "title" }, back: { field: "back" }, retention: 0.5 } }));
  await assert.rejects(async () => await act({ action: "study.queue", pageId: (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "document", title: "Doc" })).id }), /Keine Datenbank/);
});

test("the database kind and the template “Lernkarten-Datenbank” start as decks", async () => {
  const kindId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", databaseKind: "flashcards", title: "Neu" })).id;
  const fresh = await database(kindId);
  assert.equal(fresh.views.find((v: any) => v.default)?.type ?? fresh.views[0].type, "study");
  assert.deepEqual(fresh.settings?.study?.front, { field: "title" });
  await card(kindId, "uno", "eins");
  assert.equal((await queue(owner, kindId)).total, 1);
  const templateId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", starterTemplate: "flashcards", title: "Vorlage" })).id;
  const q = await queue(owner, templateId);
  assert.equal(q.configured, true);
  assert.equal(q.total, 11, "six cards, multiple choice and four masks");
  // The example property is shown after the answer.
  assert.ok(q.cards.some((c: any) => c.extra?.text?.includes("Taste")));
  // A reader studies the template's cards too.
  assert.equal((await queue(reader, templateId)).counts.new, 8, "one card per record today (siblings wait)");
});

test("a session's last batch carries the streak for the summary (#346)", async () => {
  const pageId = await deck("Serie", { newPerDay: 1 });
  await card(pageId, "uno", "eins");
  const first = await queue(owner, pageId);
  // Cards left: no streak; the counts only (limit 0) never have one.
  assert.equal(first.streak, undefined);
  const after = await rate(owner, pageId, first.cards[0], 4);
  assert.equal(after.streak, undefined);
  assert.equal((await queue(owner, pageId, { limit: 0 })).streak, undefined);
  // Nothing left today: the workspace's streak, today counted.
  const last = await queue(owner, pageId);
  assert.deepEqual(last.cards, []);
  assert.ok(last.streak >= 1);
});

// A page without a workspace matches no learning state when its cards are
// indexed (`workspace_id = NULL` matched nothing before the query builder).
test("a page without a workspace takes no orphaned state of workspace ''", async () => {
  const { drainStudyCards } = await import("../modules/study/study-deck");
  const pageId = await deck("Ohne Arbeitsbereich");
  const elsewhere = await deck("Anderswo");
  const rowId = await card(pageId, "nube", "Wolke");
  // A state that rests in a workspace with the id '' (the old NULL never matched it).
  await run("INSERT INTO workspaces(id,name) VALUES('','Leer') ON CONFLICT DO NOTHING");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES('',?,'viewer') ON CONFLICT DO NOTHING", reader.id);
  await run(
    "INSERT INTO card_states(user_id,workspace_id,page_id,row_id,sub,state,due,stability,difficulty,last_review,orphaned_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    reader.id, "", elsewhere, rowId, "", 2, 0, 1, 5, 0, 1, 0,
  );
  await run("UPDATE pages SET workspace_id=NULL WHERE id=?", pageId);
  try {
    await run("INSERT INTO study_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", pageId, rowId);
    await drainStudyCards(pageId);
    const state = await one<{ page_id: string; orphaned_at: number | null }>("SELECT page_id, orphaned_at FROM card_states WHERE user_id=? AND row_id=?", reader.id, rowId);
    assert.deepEqual({ ...state, orphaned_at: Number(state!.orphaned_at) }, { page_id: elsewhere, orphaned_at: 1 });
  } finally {
    await run("UPDATE pages SET workspace_id=? WHERE id=?", wid, pageId);
  }
});

// A new card type with the same sides reaches the index (the hash holds
// only the sides).
test("a changed card type updates the indexed kind", async () => {
  const pageId = await deck("Kartentyp");
  const rowId = await card(pageId, "sol", "Sonne");
  await queue(owner, pageId);
  const kind = async () => (await one<{ kind: string }>("SELECT kind FROM study_cards WHERE page_id=? AND row_id=? AND sub=''", pageId, rowId))!.kind;
  assert.equal(await kind(), "basic");
  await act({ action: "study.settings", pageId, settings: { version: 1, front: { field: "title" }, back: { field: "back" }, type: { fixed: "typed" } } });
  await queue(owner, pageId);
  assert.equal(await kind(), "typed");
});

// When the index update fails, the records stay
// marked and the next read tries again.
test("a failed index update keeps the dirty marks", async () => {
  const { drainStudyCards } = await import("../modules/study/study-deck");
  const pageId = await deck("Fehler im Index");
  const rowId = await card(pageId, "luna", "Mond");
  await queue(owner, pageId);
  const fields = (await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))!.fields;
  await run("INSERT INTO study_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", pageId, rowId);
  await run("UPDATE databases SET fields='{' WHERE page_id=?", pageId);
  try {
    await assert.rejects(drainStudyCards(pageId));
    assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM study_dirty WHERE page_id=?", pageId))!.n), 1);
  } finally {
    await run("UPDATE databases SET fields=? WHERE page_id=?", fields, pageId);
  }
  assert.equal(await drainStudyCards(pageId), 1);
});

// An imported suspended card whose reviews all lie in the future (none
// logged) stays suspended, as a suspended new card.
test("an imported suspended card with only future reviews stays suspended", async () => {
  const { importStudyHistory } = await import("../modules/study/study-review");
  const pageId = await deck("Import Zukunft");
  const rowId = await card(pageId, "mar", "Meer");
  const logged = await importStudyHistory(owner, pageId, [{ rowId, sub: "", reviews: [{ at: Date.now() + 86_400_000, rating: 3 }], suspended: true }], zone);
  assert.equal(logged, 0);
  const state = await one<{ state: number; suspended: number }>("SELECT state, suspended FROM card_states WHERE user_id=? AND row_id=?", owner.id, rowId);
  assert.deepEqual({ state: Number(state?.state), suspended: Number(state?.suspended) }, { state: 0, suspended: 1 });
});

// Commands that change the person's state answer with the overview without
// counting as reads: many ratings or settings in a minute leave the
// session's read budget (120 a minute) for the queue.
test("changes answered with the overview do not use up the queue's read budget", async () => {
  const pageId = await deck("Lesebudget");
  await card(pageId, "rio", "Fluss");
  for (let i = 0; i < 125; i++) await act({ action: "study.prefs", pageId, zone, newPerDay: i % 2 ? 5 : null });
  assert.equal((await queue(owner, pageId)).total, 1);
});

// The statistics count no cards in others' private records (as the queue
// and the deck list).
test("the statistics leave out new cards of others' private records", async () => {
  const { studyStats } = await import("../modules/study/study-stats");
  const pageId = await deck("Privat Statistik");
  const mine = await card(pageId, "secreto", "geheim");
  await card(pageId, "abierto", "offen");
  await run("UPDATE rows SET access='private' WHERE id=?", mine);
  assert.equal((await queue(reader, pageId)).total, 1);
  const stats = await studyStats(reader, { pageId, zone });
  assert.equal(stats.states.new, 1);
  assert.equal((await studyStats(owner, { pageId, zone })).states.new, 2);
  // A card the reader studied, then made private by its owner: in no count.
  const [open] = (await queue(reader, pageId)).cards;
  await rate(reader, pageId, open, 3);
  await run("UPDATE rows SET access='private' WHERE id=?", open.rowId);
  const after = await studyStats(reader, { pageId, zone });
  assert.deepEqual(after.states, { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 });
  assert.equal(after.forecast.reduce((sum, d) => sum + d.due, 0), 0);
});

// What a rating writes to the person's log (review_log): the source of the
// statistics and the optimiser.
test("a rating logs its state before, day, zone, source and a time capped at a minute", async () => {
  const pageId = await deck("Protokoll");
  await card(pageId, "sal", "Salz");
  const [c] = (await queue(owner, pageId)).cards;
  const first = await rate(owner, pageId, c, 3, { durationMs: 90_000 });
  const second = await rate(owner, pageId, c, 4, { durationMs: 4_000 });
  const row = async (reviewId: string) =>
    (await one("SELECT user_id, page_id, row_id, sub, rating, state_before, day, zone, duration_ms, source, stability, due, undone_at FROM review_log WHERE id=?", reviewId))!;
  const a = await row(first.review.id);
  assert.deepEqual(
    { ...a, rating: Number(a.rating), state_before: Number(a.state_before), duration_ms: Number(a.duration_ms), stability: undefined, due: undefined },
    { user_id: owner.id, page_id: pageId, row_id: c.rowId, sub: "", rating: 3, state_before: 0, day: first.day, zone, duration_ms: 60_000, source: "web", stability: undefined, due: undefined, undone_at: null },
  );
  assert.equal(Number(a.stability), first.review.memory.stability);
  assert.equal(Number(a.due), first.review.memory.due);
  const b = await row(second.review.id);
  assert.equal(Number(b.state_before), 1);
  assert.equal(Number(b.duration_ms), 4_000);
});
