// Custom study sessions and the search by learning state on the server
// (#814, modules/study/study-custom.ts, modules/study/study-custom-session.ts, study.cards
// `query`). The guarantee: preview and cram never reschedule – study.custom
// writes nothing, and the practice queue never computes a new memory.
// Runs on SQLite and PostgreSQL (test:db).
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-study-custom-"));
// As tests/study.test.ts: at least six hours before a study day ends.
const { DEFAULT_DAY_START, studyClock } = await import("../modules/study/study-day");
function studyZoneAt(now: number) {
  const berlin = "Europe/Berlin";
  const { end } = studyClock(now, berlin);
  if (end - now >= 6 * 3600_000) return berlin;
  const offset = (DEFAULT_DAY_START + 1 - new Date(now).getUTCHours() + 24) % 24;
  return `Etc/GMT-${offset}`;
}
const zone = studyZoneAt(Date.now());
const { id, run, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { selectCustom, sessionRate, sessionStart, reschedules, PRACTICE_GAP } = await import("../modules/study/study-custom");
const { cardKey } = await import("../modules/study/study-queue");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner");
const reader = await user("reader");
const stranger = await user("stranger");
const wid = await createWorkspace(owner.id, "Lernen"),
  boot = await bootstrap(owner, wid);
await createWorkspace(stranger.id, "Fremd");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, reader.id, "viewer");
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);

async function deck(title: string) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
  const db = await database(pageId);
  await act({
    action: "database.update",
    pageId,
    version: db.version,
    fields: [
      { id: "title", name: "Vorderseite", type: "text" },
      { id: "back", name: "Rückseite", type: "text" },
      { id: "tags", name: "Schlagwörter", type: "multiselect", options: ["bio", "chemie"] },
    ],
    views: [{ id: "study", name: "Lernen", type: "study", filters: [], sorts: [] }],
  });
  await act({ action: "study.settings", pageId, settings: { version: 1, front: { field: "title" }, back: { field: "back" }, tags: { field: "tags" } } });
  return pageId;
}
const card = async (pageId: string, front: string, back: string, tags: string[] = []) => createdResult(await act({ action: "row.create", pageId, cells: { title: front, back, tags } })).id;
const rate = async (who: Identity, pageId: string, rowId: string, rating: number) => await command(who, { action: "study.review", pageId, rowId, sub: "", rating, id: randomUUID(), zone });
type CustomOptions = { mode: string; days?: number; limit?: number; query?: string; reschedule?: boolean };
const requestCustom = async (who: Identity, pageId: string, more: CustomOptions) => await command(who, { action: "study.custom", pageId, zone, ...more });
const session = z.object({
  cards: z.array(z.object({ rowId: z.string(), sub: z.string(), memory: z.unknown() })),
  custom: z.object({ reschedule: z.boolean() }),
});
const custom = async (who: Identity, pageId: string, more: CustomOptions) => session.parse(await requestCustom(who, pageId, more));
// Everything the learning state of a person is made of.
const snapshot = async (userId: string) =>
  JSON.stringify({
    states: await all("SELECT * FROM card_states WHERE user_id=? ORDER BY row_id,sub", userId),
    log: await all("SELECT * FROM review_log WHERE user_id=? ORDER BY id", userId),
    events: await all("SELECT * FROM card_events WHERE user_id=? ORDER BY id", userId),
    prefs: await all("SELECT * FROM study_prefs WHERE user_id=? ORDER BY page_id", userId),
  });

const pageId = await deck("Zellbiologie");
const mito = await card(pageId, "Mitochondrium", "Kraftwerk der Zelle", ["bio"]);
const ribo = await card(pageId, "Ribosom", "Proteinsynthese", ["bio"]);
const atp = await card(pageId, "ATP", "Energieträger", ["chemie"]);
const fresh1 = await card(pageId, "Zellkern", "Erbgut", ["bio"]);
const fresh2 = await card(pageId, "Lysosom", "Verdauung");
// Mitochondrium and ATP in review (Easy), Ribosom forgotten (Again).
await rate(owner, pageId, mito, 4);
await rate(owner, pageId, atp, 4);
await rate(owner, pageId, ribo, 1);

test("preview and cram never reschedule: study.custom writes nothing, whatever is asked", async () => {
  const before = await snapshot(owner.id);
  const cram = await custom(owner, pageId, { mode: "cram", query: "tag:bio", reschedule: true });
  assert.equal(cram.custom.reschedule, false, "cram is practice even when rescheduling is asked for");
  assert.deepEqual(cram.cards.map((c) => c.rowId).sort(), [mito, ribo, fresh1].sort());
  const preview = await custom(owner, pageId, { mode: "preview", reschedule: true });
  assert.equal(preview.custom.reschedule, false);
  assert.deepEqual(
    preview.cards.map((c) => c.rowId),
    [fresh1, fresh2],
    "new cards in the order added",
  );
  assert.ok(preview.cards.every((c) => c.memory === null));
  await custom(owner, pageId, { mode: "forgotten", days: 2 });
  await custom(owner, pageId, { mode: "ahead", days: 365 });
  assert.equal(await snapshot(owner.id), before, "no learning state, log, event or preference changed");
});

test("the practice queue keeps each card's memory as it was", async () => {
  const { cards } = await custom(owner, pageId, { mode: "cram", query: "is:review" });
  assert.equal(cards.length, 2);
  const memories = JSON.stringify(cards.map((c) => c.memory));
  const keyOf = (c: { rowId: string; sub: string }) => cardKey(c.rowId, c.sub);
  let state = sessionStart(cards);
  // Again: back after the others (here: at the end); Hard too; Good/Easy: done.
  state = sessionRate(state, keyOf(cards[0]), keyOf, 1, { reschedule: false });
  assert.deepEqual(state.queue.map(keyOf), [keyOf(cards[1]), keyOf(cards[0])]);
  state = sessionRate(state, keyOf(cards[1]), keyOf, 2, { reschedule: false });
  assert.deepEqual(state.queue.map(keyOf), [keyOf(cards[0]), keyOf(cards[1])]);
  state = sessionRate(state, keyOf(cards[0]), keyOf, 3, { reschedule: false });
  state = sessionRate(state, keyOf(cards[1]), keyOf, 4, { reschedule: false });
  assert.equal(state.queue.length, 0);
  assert.equal(state.done, 2);
  assert.equal(JSON.stringify(cards.map((c) => c.memory)), memories, "the cards' memories are untouched");
});

test("forgotten and ahead reschedule by default, as in Anki; practice on request", async () => {
  const forgotten = await custom(owner, pageId, { mode: "forgotten", days: 1 });
  assert.equal(forgotten.custom.reschedule, true);
  assert.deepEqual(
    forgotten.cards.map((c) => c.rowId),
    [ribo],
  );
  const ahead = await custom(owner, pageId, { mode: "ahead", days: 365 });
  assert.equal(ahead.custom.reschedule, true);
  assert.deepEqual(ahead.cards.map((c) => c.rowId).sort(), [mito, atp].sort());
  assert.equal((await custom(owner, pageId, { mode: "ahead", days: 365, reschedule: false })).custom.reschedule, false);
  // Not due yet within one day: nothing (an Easy card waits several days).
  assert.equal((await custom(owner, pageId, { mode: "ahead", days: 1 })).cards.length, 0);
  // A rating of the session is an ordinary review.
  const logged = (await all("SELECT id FROM review_log WHERE user_id=?", owner.id)).length;
  await rate(owner, pageId, mito, 3);
  assert.equal((await all("SELECT id FROM review_log WHERE user_id=?", owner.id)).length, logged + 1);
});

test("suspended cards only when the search asks; buried ones may be crammed", async () => {
  await act({ action: "study.card", pageId, op: "suspend", cards: [{ rowId: atp, sub: "" }], zone });
  const plain = await custom(owner, pageId, { mode: "cram", query: "tag:chemie" });
  assert.equal(plain.cards.length, 0);
  const asked = await custom(owner, pageId, { mode: "cram", query: "tag:chemie is:suspended" });
  assert.deepEqual(asked.cards.map((c) => c.rowId), [atp]);
  await act({ action: "study.card", pageId, op: "unsuspend", cards: [{ rowId: atp, sub: "" }], zone });
});

test("study.custom: read access is enough, others are refused; limits are checked", async () => {
  const mine = await custom(reader, pageId, { mode: "preview" });
  assert.equal(mine.cards.length, 5, "the reader's own state: every card is new to them");
  await assert.rejects(requestCustom(stranger, pageId, { mode: "preview" }));
  await assert.rejects(requestCustom(owner, pageId, { mode: "cram", limit: 500 }));
  await assert.rejects(requestCustom(owner, pageId, { mode: "ahead", days: 0 }));
  await assert.rejects(requestCustom(owner, pageId, { mode: "nonsense" }));
  assert.equal((await custom(owner, pageId, { mode: "preview", limit: 1 })).cards.length, 1);
});

test("study.cards: tags, days until due and a search by learning state", async () => {
  const all = await act({ action: "study.cards", pageId, zone });
  const mitoRow = all.cards.find((c: any) => c.rowId === mito);
  assert.deepEqual(mitoRow.tags, ["bio"]);
  assert.ok(Number.isFinite(mitoRow.dueIn));
  assert.equal(all.cards.find((c: any) => c.rowId === fresh2).dueIn, null);
  const fresh = await act({ action: "study.cards", pageId, zone, query: "is:new" });
  assert.deepEqual(fresh.cards.map((c: any) => c.rowId).sort(), [fresh1, fresh2].sort());
  assert.equal(fresh.total, 5, "total still counts the whole deck");
  const forgotten = await act({ action: "study.cards", pageId, zone, query: "prop:lapses>=0 is:learning" });
  assert.deepEqual(forgotten.cards.map((c: any) => c.rowId), [ribo]);
  const words = await act({ action: "study.cards", pageId, zone, query: "kraftwerk -is:new" });
  assert.deepEqual(words.cards.map((c: any) => c.rowId), [mito]);
});

test("selectCustom (pure): modes, order and limits", () => {
  const base = { sub: "", kind: "basic", front: "", back: "", interval: null, stability: null, difficulty: null, reps: 0, lapses: 0, suspended: false, buried: false, flag: 0, leech: false, dueDay: null };
  const cards = [
    { ...base, rowId: "a", position: 3, state: "review" as const, dueIn: 4 },
    { ...base, rowId: "b", position: 1, state: "review" as const, dueIn: 2 },
    { ...base, rowId: "c", position: 2, state: "new" as const, dueIn: null },
    { ...base, rowId: "d", position: 0, state: "new" as const, dueIn: null, buried: true },
    { ...base, rowId: "e", position: 4, state: "review" as const, dueIn: 0 },
    { ...base, rowId: "f", position: 5, state: "relearning" as const, dueIn: 0 },
  ];
  const ids = (list: { rowId: string }[]) => list.map((c) => c.rowId).join("");
  const input = { days: 3, limit: 50, day: "2026-12-02" };
  assert.equal(ids(selectCustom(cards, { ...input, mode: "ahead" })), "b", "due after today, within 3 days");
  assert.equal(ids(selectCustom(cards, { ...input, mode: "ahead", days: 10 })), "ba");
  assert.equal(ids(selectCustom(cards, { ...input, mode: "preview" })), "c", "buried new cards wait");
  assert.equal(ids(selectCustom(cards, { ...input, mode: "forgotten", forgotten: new Set([cardKey("f", ""), cardKey("c", "")]) })), "f", "a new card is never forgotten");
  assert.equal(selectCustom(cards, { ...input, mode: "cram", query: "is:review" }).length, 3);
  assert.equal(selectCustom(cards, { ...input, mode: "cram", query: "" }).length, 6, "cram takes buried cards");
  assert.equal(ids(selectCustom([...cards].reverse(), { ...input, mode: "cram", query: "is:review" })), ids(selectCustom(cards, { ...input, mode: "cram", query: "is:review" })), "a random order that is the same all day, whatever order the cards come in");
  assert.equal(selectCustom(cards, { ...input, mode: "cram", query: "", limit: 2 }).length, 2);
  assert.equal(reschedules("cram", true), false);
  assert.equal(reschedules("preview", true), false);
  assert.equal(reschedules("ahead"), true);
  assert.equal(reschedules("forgotten", false), false);
});

test("the rescheduled session puts a forgotten card back with its new memory", () => {
  type C = { key: string; memory: { state: number } };
  const keyOf = (c: C) => c.key;
  const list: C[] = "abcdefg".split("").map((key) => ({ key, memory: { state: 2 } }));
  let state = sessionStart(list);
  state = sessionRate(state, "a", keyOf, 1, { reschedule: true, updated: { key: "a", memory: { state: 3 } } });
  assert.equal(state.queue[PRACTICE_GAP.again].key, "a");
  assert.equal(state.queue[PRACTICE_GAP.again].memory.state, 3, "relearning now");
  // Hard in a rescheduled session: FSRS has scheduled it, the card is done.
  state = sessionRate(state, "b", keyOf, 2, { reschedule: true });
  assert.ok(!state.queue.some((c) => c.key === "b"));
  assert.equal(state.done, 1);
});
