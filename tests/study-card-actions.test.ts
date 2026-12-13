// Card actions and deck options of flashcards (#811, modules/study/study-cards.ts,
// modules/study/study-actions.ts): suspend, bury, flag, reset, due date, leeches,
// card info, the card list, undo, own deck options, and who may do what.
// Every action is the person's own learning state. Runs on SQLite and
// PostgreSQL (test:db).
import type { StudySettings } from "../modules/shared/study-schema";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-study-actions-"));
// As tests/study.test.ts: at least six hours before a study day ends.
const { DEFAULT_DAY_START, studyClock, studyDay, addDays } = await import("../modules/study/study-day");
function studyZoneAt(now: number) {
  const berlin = "Europe/Berlin";
  const { end } = studyClock(now, berlin);
  if (end - now >= 6 * 3600_000) return berlin;
  const offset = (DEFAULT_DAY_START + 1 - new Date(now).getUTCHours() + 24) % 24;
  return `Etc/GMT-${offset}`;
}
const zone = studyZoneAt(Date.now());
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { isLeech, isBuried, foldCard, withDueDay, dueDayOf } = await import("../modules/study/study-actions");
const { parseSteps, formatSteps, deckOptions, ownOptions } = await import("../modules/shared/study-schema");
const { localQueue } = await import("../modules/study/study-offline");
const { schedule } = await import("../modules/study/fsrs");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return {
    id: uid,
    name,
    email: `${name}@test.invalid`,
    groups: [],
    isAdmin: false,
    disabled: 0,
    created_at: "",
  };
}
const owner = await user("owner");
const reader = await user("reader");
const stranger = await user("stranger");
const wid = await createWorkspace(owner.id, "Lernen"),
  boot = await bootstrap(owner, wid);
await createWorkspace(stranger.id, "Fremd");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, reader.id, "viewer");
const as =
  (who: Identity) =>
  async <Input extends { action: string }>(body: Input): Promise<any> =>
    await command(who, body);
const act = as(owner);
async function deck(title: string, settings: Partial<StudySettings> = {}) {
  const pageId = createdResult(
    await act({
      action: "page.create",
      workspaceId: wid,
      spaceId: boot.spaces[0].id,
      kind: "database",
      title,
    })
  ).id;
  const db = await database(pageId);
  await act({
    action: "database.update",
    pageId,
    version: db.version,
    fields: [
      { id: "title", name: "Vorderseite", type: "text" },
      { id: "back", name: "Rückseite", type: "text" },
    ],
    views: [{ id: "study", name: "Lernen", type: "study", filters: [], sorts: [] }],
  });
  await act({
    action: "study.settings",
    pageId,
    settings: {
      version: 1,
      front: { field: "title" },
      back: { field: "back" },
      ...settings,
    },
  });
  return pageId;
}
const card = async (pageId: string, front: string, back: string) => createdResult(await act({ action: "row.create", pageId, cells: { title: front, back } })).id;
const queue = async (who: Identity, pageId: string, more: { limit?: number; viewId?: string; zone?: string; ahead?: boolean } = {}) => await as(who)({ action: "study.queue", pageId, zone, ...more });
const rate = async (who: Identity, pageId: string, rowId: string, rating: number, more: { id?: string; durationMs?: number; reviewedAt?: number; zone?: string } = {}) =>
  await as(who)({
    action: "study.review",
    pageId,
    rowId,
    sub: "",
    rating,
    id: randomUUID(),
    zone,
    ...more,
  });
const cardAct = async (who: Identity, pageId: string, op: string, rowIds: string[], more: { zone?: string; flag?: number; due?: { days: number } | { date: string } } = {}) =>
  await as(who)({
    action: "study.card",
    pageId,
    op,
    cards: rowIds.map((rowId) => ({ rowId, sub: "" })),
    zone,
    ...more,
  });
const stateOf = async (who: Identity, rowId: string) =>
  await one<{
    state: number;
    suspended: number;
    buried_day: string | null;
    flag: number;
    leech: number;
    due_day: string | null;
    reps: number;
    lapses: number;
  }>("SELECT state,suspended,buried_day,flag,leech,due_day,reps,lapses FROM card_states WHERE user_id=? AND row_id=?", who.id, rowId);

test("pure rules: leeches, burial by study day, steps, options, fold with resets and due dates", () => {
  assert.equal(isLeech(7, 8), false);
  assert.equal(isLeech(8, 8), true);
  assert.equal(isLeech(10, 8), false);
  assert.equal(isLeech(12, 8), true);
  assert.equal(isLeech(3, 3), true);
  assert.equal(isLeech(5, 3), true);
  assert.equal(isLeech(50, 0), false);
  assert.equal(isBuried("2026-12-02", "2026-12-02"), true);
  assert.equal(isBuried("2026-12-01", "2026-12-02"), false);
  assert.equal(isBuried(null, "2026-12-02"), false);
  assert.equal(dueDayOf({ days: 3 }, "2026-12-30"), "2027-01-02");
  assert.equal(dueDayOf({ date: "2027-02-01" }, "2026-12-30"), "2027-02-01");
  assert.deepEqual(parseSteps("1m 10m 1h 1d"), [1, 10, 60, 1440]);
  assert.deepEqual(parseSteps("5, 30"), [5, 30]);
  assert.deepEqual(parseSteps(""), []);
  assert.equal(parseSteps("1x"), null);
  assert.equal(parseSteps("0"), null);
  assert.equal(formatSteps([1, 10, 60, 1440, 90]), "1m 10m 1h 1d 90m");
  assert.deepEqual(ownOptions('{"learningSteps":[5],"maxInterval":-1,"leechAction":"suspend","x":1}'), { learningSteps: [5], leechAction: "suspend" });
  assert.deepEqual(ownOptions("broken"), {});
  const options = deckOptions({ learningSteps: [1, 10], leechThreshold: 4 }, { learningSteps: [5] });
  assert.deepEqual(options.learningSteps, [5]);
  assert.equal(options.leechThreshold, 4);
  assert.equal(options.leechAction, "tag");
  assert.equal(options.maxInterval, 36500);
  // The fold: a reset forgets what came before, a due date moves the card.
  const params = {
    retention: 0.9,
    learningSteps: [1, 10],
    relearningSteps: [10],
    maxInterval: 36500,
    fuzz: false,
  };
  const t0 = Date.UTC(2026, 0, 10, 12);
  const reviews = [
    { id: "a", rating: 4 as const, reviewedAt: t0, zone },
    { id: "b", rating: 3 as const, reviewedAt: t0 + 5 * 86_400_000, zone },
  ];
  const plain = foldCard("c#", reviews, [], params);
  const reset = foldCard("c#", reviews, [{ id: "r", kind: "reset", at: t0 + 86_400_000 }], params);
  assert.equal(plain!.reps, 2);
  // After the reset the second rating is a first one.
  assert.equal(reset!.reps, 1);
  assert.deepEqual(reset, schedule(null, 3, t0 + 5 * 86_400_000, params, { zone }, "c#").memory);
  const moved = foldCard("c#", reviews.slice(0, 1), [{ id: "d", kind: "due", at: t0 + 1000, day: "2026-03-01", zone }], params);
  assert.equal(moved!.dueDay, "2026-03-01");
  assert.equal(moved!.state, 2);
  assert.equal(withDueDay(plain!, "2026-04-01", { zone }).dueDay, "2026-04-01");
  assert.equal(foldCard("c#", [], [{ id: "d", kind: "due", at: t0, day: "2026-03-01", zone }], params), null);
});

test("suspend and unsuspend: out of the queue and the counts, undone as one action", async () => {
  const pageId = await deck("Aussetzen");
  const a = await card(pageId, "uno", "eins");
  const b = await card(pageId, "dos", "zwei");
  assert.equal((await queue(owner, pageId)).counts.new, 2);
  const done = await cardAct(owner, pageId, "suspend", [a, b]);
  assert.equal(done.action.changed, 2);
  assert.equal(done.counts.new, 0);
  assert.equal(done.states.suspended, 2);
  // A new card keeps its place as a suspended new card (state 0).
  assert.deepEqual(
    { ...(await stateOf(owner, a)) },
    {
      state: 0,
      suspended: 1,
      buried_day: null,
      flag: 0,
      leech: 0,
      due_day: null,
      reps: 0,
      lapses: 0,
    },
  );
  const due = (await act({ action: "study.due", workspaceId: wid, zone })).decks.find((d: any) => d.pageId === pageId);
  assert.equal(due.new, 0);
  // Twice is skipped; one action undoes both.
  assert.equal((await cardAct(owner, pageId, "suspend", [a])).action.skipped, 1);
  const undone = await act({
    action: "study.card.undo",
    pageId,
    id: done.action.id,
    zone,
  });
  assert.equal(undone.counts.new, 2);
  assert.equal(await stateOf(owner, a), undefined);
  await assert.rejects(
    async () =>
      await act({
        action: "study.card.undo",
        pageId,
        id: done.action.id,
        zone,
      }),
    /schon rückgängig/,
  );
  // A card in review: suspended and back with its memory.
  await rate(owner, pageId, a, 4);
  await cardAct(owner, pageId, "suspend", [a]);
  assert.equal((await queue(owner, pageId)).states.review, 0);
  await cardAct(owner, pageId, "unsuspend", [a]);
  const back = await stateOf(owner, a);
  assert.equal(back!.state, 2);
  assert.equal(back!.suspended, 0);
  // Suspended again: no new card left today.
  await cardAct(owner, pageId, "suspend", [b]);
  assert.equal((await queue(owner, pageId)).counts.new, 0);
});

test("bury: the card waits until the next study day in the person's zone", async () => {
  const pageId = await deck("Zurückstellen");
  const a = await card(pageId, "tres", "drei");
  await card(pageId, "cuatro", "vier");
  const far = "Pacific/Kiritimati";
  const buried = await cardAct(owner, pageId, "bury", [a], { zone: far });
  // Buried on the study day of that zone, not the server's.
  assert.equal((await stateOf(owner, a))!.buried_day, studyDay(Date.now(), far));
  assert.equal(buried.counts.new, 1);
  assert.equal(buried.states.buried, 1);
  assert.deepEqual((await queue(owner, pageId, { zone: far })).cards.map((c: any) => c.rowId).includes(a), false);
  const due = (await act({ action: "study.due", workspaceId: wid, zone: far })).decks.find((d: any) => d.pageId === pageId);
  assert.equal(due.new, 1);
  // The next study day it comes again (the burial was yesterday's).
  await run("UPDATE card_states SET buried_day=? WHERE user_id=? AND row_id=?", addDays(studyDay(Date.now(), far), -1), owner.id, a);
  assert.equal((await queue(owner, pageId, { zone: far })).counts.new, 2);
  // Buried and unburied today: back in the queue.
  await cardAct(owner, pageId, "bury", [a]);
  const unburied = await cardAct(owner, pageId, "unbury", [a]);
  assert.equal(unburied.counts.new, 2);
  // An unmarked new card has no row.
  assert.equal(await stateOf(owner, a), undefined);
});

test("flags: per person, kept through ratings, removed with 0; the card list shows them", async () => {
  const pageId = await deck("Markieren");
  const a = await card(pageId, "cinco", "fünf");
  const b = await card(pageId, "seis", "sechs");
  await cardAct(owner, pageId, "flag", [a], { flag: 2 });
  await assert.rejects(async () => await cardAct(owner, pageId, "flag", [a]), /Markierung/);
  // A flagged new card is still new in every count.
  assert.equal((await queue(owner, pageId)).counts.new, 2);
  assert.equal((await act({ action: "study.due", workspaceId: wid, zone })).decks.find((d: any) => d.pageId === pageId).new, 2);
  assert.equal((await act({ action: "study.stats", pageId, zone })).states.new, 2);
  await rate(owner, pageId, a, 4);
  assert.equal((await stateOf(owner, a))!.flag, 2);
  const list = await act({ action: "study.cards", pageId, zone });
  assert.equal(list.total, 2);
  const listed = list.cards.find((c: any) => c.rowId === a);
  assert.equal(listed.flag, 2);
  assert.equal(listed.front, "cinco");
  assert.equal(listed.state, "review");
  assert.equal(list.cards.find((c: any) => c.rowId === b).state, "new");
  // The reader's flags are their own.
  await cardAct(reader, pageId, "flag", [b], { flag: 4 });
  assert.equal(await stateOf(owner, b), undefined);
  assert.equal((await stateOf(reader, b))!.flag, 4);
  await cardAct(reader, pageId, "flag", [b], { flag: 0 });
  assert.equal(await stateOf(reader, b), undefined);
});

test("reset: new again with the log kept; undo gives the memory back", async () => {
  const pageId = await deck("Vergessen");
  const a = await card(pageId, "siete", "sieben");
  await rate(owner, pageId, a, 3);
  await rate(owner, pageId, a, 4);
  const before = await stateOf(owner, a);
  assert.equal(before!.state, 2);
  const reset = await cardAct(owner, pageId, "reset", [a]);
  assert.equal(reset.action.changed, 1);
  assert.equal(await stateOf(owner, a), undefined);
  assert.equal(reset.states.new, 1);
  // The log stays (statistics); a new card is skipped.
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM review_log WHERE user_id=? AND row_id=? AND undone_at IS NULL", owner.id, a))!.n), 2);
  assert.equal((await cardAct(owner, pageId, "reset", [a])).action.skipped, 1);
  const undone = await act({
    action: "study.card.undo",
    pageId,
    id: reset.action.id,
    zone,
  });
  assert.equal(undone.states.review, 1);
  assert.deepEqual({ ...(await stateOf(owner, a)) }, { ...before });
  // Reset, then rated: the rating counts as a new card's, and undoing it
  // keeps the reset (the fold of the log with the reset in its place).
  await cardAct(owner, pageId, "reset", [a]);
  const first = await rate(owner, pageId, a, 3);
  assert.equal(first.review.memory.reps, 1);
  // Both first ratings of today count as new cards.
  assert.equal(first.done.new, 2);
  await act({ action: "study.undo", pageId, reviewId: first.review.id, zone });
  assert.equal(await stateOf(owner, a), undefined);
});

test("set due date: a day or in N days; learning cards graduate; new cards skipped; undo", async () => {
  const pageId = await deck("Fälligkeit", { buryReviews: false });
  const a = await card(pageId, "ocho", "acht");
  const b = await card(pageId, "nueve", "neun");
  await rate(owner, pageId, a, 3);
  assert.equal((await stateOf(owner, a))!.state, 1);
  const today = studyDay(Date.now(), zone);
  const moved = await cardAct(owner, pageId, "due", [a, b], {
    due: { days: 5 },
  });
  assert.deepEqual({ changed: moved.action.changed, skipped: moved.action.skipped }, { changed: 1, skipped: 1 });
  const s = await stateOf(owner, a);
  assert.equal(s!.state, 2);
  assert.equal(s!.due_day, addDays(today, 5));
  assert.equal(moved.counts.learning, 0);
  await cardAct(owner, pageId, "due", [a], { due: { days: 0 } });
  assert.equal((await queue(owner, pageId)).counts.review, 1);
  await cardAct(owner, pageId, "due", [a], {
    due: { date: addDays(today, 30) },
  });
  assert.equal((await stateOf(owner, a))!.due_day, addDays(today, 30));
  await assert.rejects(
    async () =>
      await cardAct(owner, pageId, "due", [a], {
        due: { date: addDays(today, -1) },
      }),
    /heute oder später/,
  );
  await assert.rejects(async () => await cardAct(owner, pageId, "due", [a]), /Datum/);
  const info = await act({
    action: "study.info",
    pageId,
    rowId: a,
    sub: "",
    zone,
  });
  assert.equal(info.due, addDays(today, 30));
  assert.deepEqual(
    info.events.map((e: any) => e.kind),
    ["due", "due", "due"],
  );
  assert.equal(info.reviews.length, 1);
  assert.equal(info.reviews[0].rating, 3);
  assert.equal(info.reviews[0].stateBefore, "new");
  const last = await cardAct(owner, pageId, "due", [a], { due: { days: 2 } });
  await act({ action: "study.card.undo", pageId, id: last.action.id, zone });
  assert.equal((await stateOf(owner, a))!.due_day, addDays(today, 30));
});

test("leeches: marked (and suspended) at the threshold, undone with the rating; tag only", async () => {
  const pageId = await deck("Lernbremse", {
    leechThreshold: 2,
    leechAction: "suspend",
  });
  const a = await card(pageId, "diez", "zehn");
  const lapse = async () => {
    await rate(owner, pageId, a, 4);
    return await rate(owner, pageId, a, 1);
  };
  const one1 = await lapse();
  assert.equal(one1.review.leech, undefined);
  const two = await lapse();
  assert.deepEqual(two.review.leech, { action: "suspend", suspended: true });
  assert.deepEqual(
    {
      leech: (await stateOf(owner, a))!.leech,
      suspended: (await stateOf(owner, a))!.suspended,
    },
    { leech: 1, suspended: 1 },
  );
  assert.equal(two.counts.learning, 0);
  const info = await act({
    action: "study.info",
    pageId,
    rowId: a,
    sub: "",
    zone,
  });
  assert.equal(info.leech, true);
  assert.equal(info.reviews.length, 4);
  // Undoing the lapse takes the leech back.
  await act({ action: "study.undo", pageId, reviewId: two.review.id, zone });
  assert.deepEqual(
    {
      leech: (await stateOf(owner, a))!.leech,
      suspended: (await stateOf(owner, a))!.suspended,
    },
    { leech: 0, suspended: 0 },
  );
  // Own options: tag only, no suspension.
  const tagged = await act({
    action: "study.prefs",
    pageId,
    zone,
    options: { leechAction: "tag" },
  });
  assert.equal(tagged.options.leechAction, "tag");
  assert.equal(tagged.deckDefaults.options.leechAction, "suspend");
  const again = await rate(owner, pageId, a, 1);
  assert.deepEqual(again.review.leech, { action: "tag", suspended: false });
  assert.equal((await stateOf(owner, a))!.suspended, 0);
  assert.equal((await act({ action: "study.cards", pageId, zone })).cards[0].leech, true);
});

test("deck options: the deck's for everyone, own overrides for one person", async () => {
  const pageId = await deck("Optionen", {
    learningSteps: [2, 20],
    buryNew: false,
  });
  const a = await card(pageId, "once", "elf");
  const q = await queue(owner, pageId);
  assert.deepEqual(q.params.learningSteps, [2, 20]);
  assert.equal(q.options.buryNew, false);
  // Own steps: Again on a new card waits five minutes for the owner only.
  const own = await act({
    action: "study.prefs",
    pageId,
    zone,
    options: {
      learningSteps: [5],
      relearningSteps: [],
      maxInterval: 100,
      buryReviews: false,
    },
  });
  assert.deepEqual(own.params.learningSteps, [5]);
  assert.deepEqual(own.params.relearningSteps, []);
  assert.equal(own.params.maxInterval, 100);
  assert.deepEqual(own.prefs.options, {
    learningSteps: [5],
    relearningSteps: [],
    maxInterval: 100,
    buryReviews: false,
  });
  assert.deepEqual((await queue(reader, pageId)).params.learningSteps, [2, 20]);
  const again = await rate(owner, pageId, a, 1);
  assert.ok(Math.abs(again.review.memory.due - Date.now() - 5 * 60_000) < 60_000);
  // Other prefs keep the options; null returns one to the deck's.
  const kept = await act({ action: "study.prefs", pageId, zone, newPerDay: 3 });
  assert.deepEqual(kept.params.learningSteps, [5]);
  const back = await act({
    action: "study.prefs",
    pageId,
    zone,
    options: { learningSteps: null },
  });
  assert.deepEqual(back.params.learningSteps, [2, 20]);
  assert.equal(back.params.maxInterval, 100);
  await assert.rejects(
    async () =>
      await act({
        action: "study.prefs",
        pageId,
        zone,
        options: { learningSteps: [0] },
      }),
  );
  await assert.rejects(
    async () =>
      await act({
        action: "study.prefs",
        pageId,
        zone,
        options: { leechAction: "delete" },
      }),
  );
  // The deck's options need write access.
  await assert.rejects(
    async () =>
      await command(reader, {
        action: "study.settings",
        pageId,
        settings: {
          version: 1,
          front: { field: "title" },
          back: { field: "back" },
          leechThreshold: 3,
        },
      }),
    /Keine Berechtigung/,
  );
  await assert.rejects(
    async () =>
      await act({
        action: "study.settings",
        pageId,
        settings: {
          version: 1,
          front: { field: "title" },
          back: { field: "back" },
          leechAction: "delete",
        },
      }),
  );
});

test("permissions: own state only, cards the person may see, actions of others not undoable", async () => {
  const pageId = await deck("Rechte");
  const a = await card(pageId, "doce", "zwölf");
  const hidden = await card(pageId, "trece", "dreizehn");
  await run("UPDATE rows SET access='private' WHERE id=?", hidden);
  // The reader may act on their own state – not on a private record of others.
  const mine = await cardAct(reader, pageId, "suspend", [a]);
  assert.equal(mine.action.changed, 1);
  assert.equal((await queue(owner, pageId)).counts.new, 2);
  await assert.rejects(async () => await cardAct(reader, pageId, "flag", [hidden], { flag: 1 }), /Karte nicht gefunden/);
  await assert.rejects(
    async () =>
      await command(reader, {
        action: "study.info",
        pageId,
        rowId: hidden,
        sub: "",
        zone,
      }),
    /Karte nicht gefunden/,
  );
  assert.equal((await as(reader)({ action: "study.cards", pageId, zone })).total, 1);
  // Someone else cannot undo it, nor reach the deck at all.
  await assert.rejects(
    async () =>
      await act({
        action: "study.card.undo",
        pageId,
        id: mine.action.id,
        zone,
      }),
    /nicht gefunden/,
  );
  await assert.rejects(async () => await cardAct(stranger, pageId, "suspend", [a]));
  await assert.rejects(async () => await command(stranger, { action: "study.cards", pageId, zone }));
  // A read token changes nothing.
  await assert.rejects(async () => await cardAct({ ...owner, apiScope: "read" }, pageId, "suspend", [a]), /nur lesen/);
  // Studying is private: no audit entry.
  assert.equal(await one("SELECT 1 FROM audit WHERE action LIKE 'study.card%' LIMIT 1"), undefined);
  // Leaving the workspace removes the marks with the learning state.
  assert.ok(await stateOf(reader, a));
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, reader.id);
  try {
    assert.equal(await stateOf(reader, a), undefined);
  } finally {
    await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, reader.id, "viewer");
  }
});

test("offline: a card buried until today waits on the device too", () => {
  const memory = null;
  const deck = {
    pageId: "p",
    title: "",
    userId: "u",
    zone,
    dayStart: 4,
    day: studyDay(Date.now(), zone),
    now: Date.now(),
    offline: true as const,
    configured: true as const,
    blocked: null,
    settings: {},
    options: { buryNew: true, buryReviews: true },
    params: {
      retention: 0.9,
      learningSteps: [1, 10],
      relearningSteps: [10],
      maxInterval: 36500,
    },
    limits: { new: 20, review: 200 },
    baseLimits: { new: 20, review: 200 },
    done: { new: 0, review: 0, all: 0 },
    studiedRows: [],
    views: {},
    total: 2,
    cards: [
      { rowId: "a", sub: "", memory, buried: studyDay(Date.now(), zone) },
      { rowId: "b", sub: "", memory },
    ],
  };
  const today = localQueue(deck, [], { now: Date.now(), zone, limit: 10 });
  assert.deepEqual(
    today.cards.map((c) => c.rowId),
    ["b"],
  );
  const tomorrow = localQueue(deck, [], {
    now: Date.now() + 86_400_000,
    zone,
    limit: 10,
  });
  assert.deepEqual(
    tomorrow.cards.map((c) => c.rowId),
    ["a", "b"],
  );
});

// New weights recompute each card's memory from its log; a reset (not
// undone) starts the card anew there too, as in the fold.
test("recomputing the memory for new weights skips the ratings before a reset", async () => {
  const { DEFAULT_WEIGHTS } = await import("../modules/study/fsrs/optimize");
  const pageId = await deck("Neu berechnen");
  const a = await card(pageId, "ocho", "acht");
  const b = await card(pageId, "nueve", "neun");
  await rate(owner, pageId, a, 1);
  await rate(owner, pageId, a, 1);
  await cardAct(owner, pageId, "reset", [a]);
  for (const rowId of [a, b]) {
    await rate(owner, pageId, rowId, 3);
    await rate(owner, pageId, rowId, 4);
  }
  const weights = DEFAULT_WEIGHTS.map((w, i) => (i === 0 ? w * 2 : w));
  await act({ action: "study.params", pageId, zone, weights });
  const memory = async (rowId: string) => {
    const s = (await one<{ stability: number; difficulty: number }>("SELECT stability, difficulty FROM card_states WHERE user_id=? AND row_id=?", owner.id, rowId))!;
    return { stability: Number(s.stability), difficulty: Number(s.difficulty) };
  };
  assert.ok((await memory(b)).stability > 0);
  assert.deepEqual(await memory(a), await memory(b));
});
