// Optimising a person's FSRS weights (docs/specs/flashcards.md §23).
import { z } from "zod";
import { and, asc, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import { transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { activeCardStates } from "./study-indexes";
import { reviewLogTable } from "@/modules/platform/db-schema/review-log";
import { cardEventsTable } from "./db-schema/card-events";
import { cardStatesTable } from "./db-schema/card-states";
import { studyCardsTable } from "./db-schema/study-cards";
import { studyPrefsTable } from "./db-schema/study-prefs";
import { HttpError } from "@/modules/platform/http-error";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { allow } from "@/modules/platform/action-limits";
import { clipWeights } from "./fsrs";
import { daysBetween, studyDay } from "./study-day";
import type { StudySettings } from "@/modules/shared/study-schema";
import { ALL_DECKS, GROUP_KEY, MAX_GROUPS, decksWithWeights, groupParams, personalWeights, reviewCount, scopeFilter, storedWeights, subdeckValue, type ParamsScope } from "./study-params";
import { MIN_REVIEWS, DEFAULT_WEIGHTS, DEFAULT_COSTS, OptimizeTimeout, clampWeights, evaluate, memoryOf as foldMemory, optimizeAsync, pause, workload, type ReviewCosts, type TrainingCard } from "./fsrs/optimize";
import { cardKey } from "./study-queue";
import type { Identity, Row } from "@/modules/shared/types";
import { deckOf, deckSettings, drainStudyCards, invisibleRows, requireDeck, rowsOf, type Deck } from "./study-deck";
import { cardGroups, effective, zoneFor, zoneInput, type Mine } from "./study-personal";
import { theCard } from "./study-state";
import { overviewOf } from "./study-session";

const uuid = z.string().uuid();

// The fit runs in the person's browser (modules/study/ui/optimize-
// worker.ts, modules/study/fsrs/optimize.ts): the server hands out the log in a
// compact form (study.history) and stores the 21 numbers it gets back
// (study.params). For the API and MCP the server runs the same optimiser
// itself, within limits (study.optimize, #344).
// At most this many reviews go to the browser (the cards studied last).
const MAX_HISTORY_REVIEWS = 200_000;
type HistoryRow = { row_id: string; sub: string; rating: number; state_before: number; day: string; duration_ms: number | null };
// The logs of cards as the optimiser reads them: per card the ratings in
// order and the study days since the review before. A card whose log does
// not start with its first rating (state before: new) is left out.
export function trainingCards(rows: HistoryRow[]): TrainingCard[] {
  const cards: TrainingCard[] = [];
  let key = "",
    current: TrainingCard | null = null,
    lastDay = "",
    skip = false;
  for (const row of rows) {
    const k = cardKey(row.row_id, row.sub);
    if (k !== key) {
      if (current && !skip) cards.push(current);
      key = k;
      skip = Number(row.state_before) !== 0;
      current = { t: [0], r: [Number(row.rating)] };
      lastDay = row.day;
      continue;
    }
    if (skip || !current) continue;
    current.t.push(Math.max(0, daysBetween(lastDay, row.day)));
    current.r.push(Number(row.rating));
    lastDay = row.day;
  }
  if (current && !skip) cards.push(current);
  return cards;
}
// Seconds per kind of review and the shares of ratings, for the
// recommended retention (modules/study/fsrs/optimize.ts recommendRetention); too few
// timed reviews keep the defaults.
export function reviewCosts(rows: Pick<HistoryRow, "rating" | "state_before" | "duration_ms">[]): ReviewCosts {
  const MIN = 20;
  const sum = { learn: 0, learnN: 0, cards: 0, recall: 0, recallN: 0, lapse: 0, lapseN: 0, relearn: 0 };
  const first: ReviewCosts["first"] = [0, 0, 0, 0],
    recalled: ReviewCosts["recalled"] = [0, 0, 0];
  for (const r of rows) {
    const state = Number(r.state_before),
      rating = Number(r.rating),
      ms = r.duration_ms === null ? null : Number(r.duration_ms);
    if (state === 0) {
      first[rating - 1]++;
      sum.cards++;
    }
    if (state === 2 && rating > 1) recalled[rating - 2]++;
    if (ms === null) continue;
    if (state === 0 || state === 1) {
      sum.learn += ms;
      sum.learnN++;
    } else if (state === 2 && rating > 1) {
      sum.recall += ms;
      sum.recallN++;
    } else if (state === 2) {
      sum.lapse += ms;
      sum.lapseN++;
    } else sum.relearn += ms;
  }
  const seconds = (ms: number) => Math.round(ms / 100) / 10;
  const shares = <T extends ReviewCosts["first"] | ReviewCosts["recalled"]>(counts: T, fallback: T) => {
    const n = counts.reduce((a, b) => a + b, 0);
    if (n >= MIN) {
      for (let i = 0; i < counts.length; i++) counts[i] = Math.round((counts[i] / n) * 1000) / 1000;
      return counts;
    }
    return fallback;
  };
  return {
    learn: sum.learnN >= MIN && sum.cards ? seconds(sum.learn / Math.max(1, Math.min(sum.cards, sum.learnN))) : DEFAULT_COSTS.learn,
    recall: sum.recallN >= MIN ? seconds(sum.recall / sum.recallN) : DEFAULT_COSTS.recall,
    forget: sum.lapseN >= MIN ? seconds((sum.lapse + sum.relearn) / sum.lapseN) : DEFAULT_COSTS.forget,
    first: shares(first, DEFAULT_COSTS.first),
    recalled: shares(recalled, DEFAULT_COSTS.recalled),
  };
}
const HISTORY = { row_id: reviewLogTable.row_id, sub: reviewLogTable.sub, rating: reviewLogTable.rating, state_before: reviewLogTable.state_before, day: reviewLogTable.day, duration_ms: reviewLogTable.duration_ms };
async function historyRows(userId: string, scope: ParamsScope, pageId: string): Promise<HistoryRow[]> {
  return await orm
    .select(HISTORY)
    .from(reviewLogTable)
    .where(and(eq(reviewLogTable.user_id, userId), isNull(reviewLogTable.undone_at), scopeFilter(scope, pageId)))
    .orderBy(asc(reviewLogTable.row_id), asc(reviewLogTable.sub), asc(reviewLogTable.reviewed_at), asc(reviewLogTable.id));
}
const cardsPerRow = (pageId: string) =>
  orm
    .select({ row_id: studyCardsTable.row_id, n: sql<number>`count(*)` })
    .from(studyCardsTable)
    .where(eq(studyCardsTable.page_id, pageId))
    .groupBy(studyCardsTable.row_id);
// The parts of a deck that may get weights of their own (#344): its
// sub-decks (the values of the select the mapping names as `subdeck`, if
// the person may read it) and, with more than one, its card types.
type DeckGroup = { key: string; kind: "subdeck" | "type"; value: string; cards: number };
async function deckGroups(user: Identity, deck: Deck, settings: StudySettings): Promise<DeckGroup[]> {
  const out: DeckGroup[] = [];
  // Only cards of records the person may see count (#498).
  const invisible = await invisibleRows(user, deck);
  const field = settings.subdeck?.field;
  if (field && deck.fields.some((f) => f.id === field && f.type === "select") && !(await hiddenFieldsFor(user, deck.page, deck.fields)).has(field)) {
    const counts = new Map<string, number>();
    const perRow = new Map((await cardsPerRow(deck.page.id)).map((r) => [r.row_id, Number(r.n)]));
    for (const r of await rowsOf(deck.page.id)) {
      if (!perRow.has(r.id) || invisible.has(r.id)) continue;
      let cells: Row["cells"] = {};
      try {
        cells = JSON.parse(r.cells || "{}");
      } catch {
        continue;
      }
      const value = subdeckValue(cells, field);
      if (value) counts.set(value, (counts.get(value) || 0) + perRow.get(r.id)!);
    }
    for (const [value, cards] of [...counts].sort(([a], [b]) => a.localeCompare(b))) out.push({ key: `subdeck:${value}`, kind: "subdeck", value, cards });
  }
  const perKind = new Map<string, number>();
  for (const k of await orm
    .select({ row_id: studyCardsTable.row_id, kind: studyCardsTable.kind, n: sql<number>`count(*)` })
    .from(studyCardsTable)
    .where(eq(studyCardsTable.page_id, deck.page.id))
    .groupBy(studyCardsTable.row_id, studyCardsTable.kind))
    if (!invisible.has(k.row_id)) perKind.set(k.kind, (perKind.get(k.kind) || 0) + Number(k.n));
  const kinds = [...perKind].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (kinds.length > 1) for (const [kind, n] of kinds) out.push({ key: `type:${kind}`, kind: "type", value: kind, cards: n });
  return out.slice(0, MAX_GROUPS);
}
// The deck as the workload simulation needs it (modules/study/fsrs/optimize.ts
// simulateDeck): the person's cards with a memory (stability, difficulty,
// days since the last review, due in days; learning ones due today), the
// new cards and the limits of a day (without "Heute mehr lernen").
async function simulationDeck(user: Identity, deck: Deck, mine: Mine, clock: { zone: string; dayStart: number }) {
  const today = studyDay(Date.now(), clock.zone, clock.dayStart);
  // Only cards of records the person may see count (#498).
  const invisible = await invisibleRows(user, deck);
  const states = (
    await orm
      .select({
        row_id: cardStatesTable.row_id,
        state: cardStatesTable.state,
        stability: cardStatesTable.stability,
        difficulty: cardStatesTable.difficulty,
        last_review: cardStatesTable.last_review,
        due_day: cardStatesTable.due_day,
      })
      .from(cardStatesTable)
      .innerJoin(studyCardsTable, and(eq(studyCardsTable.page_id, cardStatesTable.page_id), eq(studyCardsTable.row_id, cardStatesTable.row_id), eq(studyCardsTable.sub, cardStatesTable.sub)))
      .where(
        and(eq(cardStatesTable.user_id, user.id), eq(cardStatesTable.page_id, deck.page.id), activeCardStates(), gt(cardStatesTable.state, 0)),
      )
  ).filter((s) => !invisible.has(s.row_id));
  const visibleCount = (rows: { row_id: string; n: number }[]) => rows.reduce((sum, r) => sum + (invisible.has(r.row_id) ? 0 : Number(r.n)), 0);
  const total = visibleCount(await cardsPerRow(deck.page.id));
  const suspended = visibleCount(
    await orm
      .select({ row_id: cardStatesTable.row_id, n: sql<number>`count(*)` })
      .from(cardStatesTable)
      .where(and(eq(cardStatesTable.user_id, user.id), eq(cardStatesTable.page_id, deck.page.id), or(eq(cardStatesTable.suspended, 1), isNotNull(cardStatesTable.orphaned_at))))
      .groupBy(cardStatesTable.row_id),
  );
  const round = (x: number) => Math.round(x * 100) / 100;
  return {
    cards: states.map((s) => ({
      s: round(Number(s.stability)),
      d: round(Number(s.difficulty)),
      elapsed: Math.max(0, daysBetween(studyDay(Number(s.last_review), clock.zone, clock.dayStart), today)),
      due: Number(s.state) === 2 && s.due_day ? daysBetween(today, s.due_day) : 0,
    })),
    newCards: Math.max(0, total - states.length - suspended),
    newPerDay: mine.baseLimits.new,
    reviewsPerDay: mine.baseLimits.review,
  };
}
const groupKey = z.string().regex(GROUP_KEY);
const historyInput = z.object({ pageId: uuid, scope: z.enum(["deck", "all"]).default("deck"), group: groupKey.optional(), zone: zoneInput });
// The log of a scope (a deck, all decks, a part of a deck) for the
// optimiser, at most `cap` reviews (the longest-studied cards), and what
// the dialog and study.optimize need around it.
async function historyFor(user: Identity, input: z.infer<typeof historyInput>, cap: number) {
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  await drainStudyCards(deck.page.id);
  const clock = await zoneFor(user, input.zone);
  const mine = await effective(user, deck.page.id, settings, studyDay(Date.now(), clock.zone, clock.dayStart));
  const scope = input.group ? "deck" : input.scope;
  const groups = scope === "deck" ? await deckGroups(user, deck, settings) : [];
  if (input.group && !groups.some((g) => g.key === input.group)) throw new HttpError(404, "Diesen Teil des Stapels gibt es nicht.");
  const storedGroups = input.group ? await groupParams(user.id, deck.page.id) : null;
  const ownGroup = input.group ? storedGroups!.get(input.group) : undefined;
  const stored = input.group ? (ownGroup ? { weights: ownGroup.w, at: ownGroup.at, reviews: ownGroup.reviews } : null) : await storedWeights(user.id, deck.page.id, scope);
  // "Before": what this scope uses now.
  const current = input.group ? (mine.groups.get(input.group) ?? mine.params.weights ?? null) : scope === "deck" ? (mine.params.weights ?? null) : (stored?.weights ?? null);
  const base = {
    scope,
    group: input.group ?? null,
    groups: groups.map((g) => ({ ...g, stored: mine.groups.has(g.key) })),
    minimum: MIN_REVIEWS,
    retention: mine.params.retention,
    maxInterval: settings.maxInterval,
    model: mine.model,
    stored: stored ? { at: stored.at, reviews: stored.reviews } : null,
    current,
    defaults: [...DEFAULT_WEIGHTS],
    deck: await simulationDeck(user, deck, mine, clock),
  };
  let rows: HistoryRow[] | null = null;
  let reviews: number;
  if (input.group) {
    const deckRows = await historyRows(user.id, "deck", deck.page.id);
    const member = await cardGroups(deck.page.id, settings, new Set([input.group]), deckRows.map((r) => r.row_id));
    rows = deckRows.filter((r) => member.get(cardKey(r.row_id, r.sub)) === input.group);
    reviews = rows.length;
  } else reviews = await reviewCount(user.id, scope, deck.page.id);
  if (reviews < MIN_REVIEWS) return { ...base, reviews, cards: Array<TrainingCard>(), costs: DEFAULT_COSTS, truncated: false };
  rows ??= await historyRows(user.id, scope, deck.page.id);
  let cards = trainingCards(rows);
  const total = cards.reduce((n, c) => n + c.r.length, 0);
  const truncated = total > cap;
  if (truncated) {
    // Keep the longest-studied cards up to the cap (the order is stable).
    let n = 0;
    cards = [...cards]
      .sort((a, b) => b.r.length - a.r.length)
      .filter((c) => {
        n += c.r.length;
        return n <= cap;
      });
  }
  return { ...base, reviews, cards, costs: reviewCosts(rows), truncated };
}
// The person's own log of a deck, of a part of it or of all their decks,
// for the optimiser in the browser: below MIN_REVIEWS ratings only the
// count.
export async function studyHistory(user: Identity, raw: Parameters<typeof historyInput.parse>[0]) {
  const input = historyInput.parse(raw);
  if (!allow(`study-history:${user.id}`, 20, 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  return await historyFor(user, input, MAX_HISTORY_REVIEWS);
}
const fitInput = z.object({ logLoss: z.number().min(0).max(100), rmse: z.number().min(0).max(1), items: z.number().int().min(0) }).strict();
const paramsInput = z.object({
  pageId: uuid,
  scope: z.enum(["deck", "all"]).default("deck"),
  // A part of the deck (#344): "subdeck:<value>" or "type:<card type>".
  group: groupKey.optional(),
  // The 21 weights, clamped to FSRS-6's bounds; null: FSRS-6's defaults again.
  weights: z.array(z.number().finite()).length(21).nullable(),
  reviews: z.number().int().min(0).optional(),
  fit: z.object({ before: fitInput, after: fitInput }).strict().optional(),
  zone: zoneInput,
});
// Stores (or resets) the person's weights for a deck, a part of it or for
// all decks and computes the stability and difficulty of their cards there
// again from the log (Anki does the same); due dates stay.
export async function studyParams(user: Identity, raw: Parameters<typeof paramsInput.parse>[0]) {
  const input = paramsInput.parse(raw);
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  if (input.group && input.weights && !(await deckGroups(user, deck, settings)).some((g) => g.key === input.group)) throw new HttpError(404, "Diesen Teil des Stapels gibt es nicht.");
  const recomputed = await storeParams(user, deck.page.id, input.group ? "deck" : input.scope, input.group ?? null, input.weights, input.reviews, input.fit);
  const overview = await overviewOf(user, { pageId: input.pageId, zone: input.zone });
  return { ...overview, recomputed };
}
type StoredFit = { before: z.infer<typeof fitInput>; after: z.infer<typeof fitInput> };
async function storeParams(user: Identity, pageId: string, scope: ParamsScope, group: string | null, weights: number[] | null, reviews: number | undefined, fit: StoredFit | undefined) {
  const now = Date.now();
  const target = scope === "all" ? ALL_DECKS : pageId;
  const value = (n: number) => ({ version: 1 as const, w: clampWeights(weights!), reviews: n, ...(!!fit && { fit }) });
  if (group) {
    const groups = await groupParams(user.id, pageId);
    if (weights) groups.set(group, { ...value(reviews ?? 0), at: now });
    else groups.delete(group);
    const json = groups.size ? JSON.stringify(Object.fromEntries(groups)) : null;
    await orm
      .insert(studyPrefsTable)
      .values({ user_id: user.id, page_id: target, group_params: json, updated_at: now })
      .onConflictDoUpdate({ target: [studyPrefsTable.user_id, studyPrefsTable.page_id], set: { group_params: sql`excluded.group_params`, updated_at: sql`excluded.updated_at` } });
  } else {
    const json = weights ? JSON.stringify(value(reviews ?? (await reviewCount(user.id, scope, pageId)))) : null;
    await orm
      .insert(studyPrefsTable)
      .values({ user_id: user.id, page_id: target, params: json, params_at: json ? now : null, updated_at: now })
      .onConflictDoUpdate({
        target: [studyPrefsTable.user_id, studyPrefsTable.page_id],
        set: { params: sql`excluded.params`, params_at: sql`excluded.params_at`, updated_at: sql`excluded.updated_at` },
      });
  }
  return await recomputeMemory(user, scope, pageId);
}

// Optimising on the server (#344): the same optimiser as the browser's
// (modules/study/fsrs/optimize.ts), for the API and MCP. Kept small enough not to
// weigh on the server: at most SERVER_MAX_REVIEWS reviews (the
// longest-studied cards), one run per instance at a time, a few per person
// per ten minutes, paused every 20 ms (the event loop stays free) and
// stopped after SERVER_TIME_MS.
const SERVER_MAX_REVIEWS = 50_000;
const SERVER_TIME_MS = 30_000;
declare global {
  var flowplanOptimizing: number | undefined;
}
const optimizeInput = historyInput.extend({
  // Store the result when it predicts better than the weights in use.
  apply: z.boolean().default(false),
  // A time budget per day for the recommended retention (minutes).
  minutesPerDay: z.number().int().min(1).max(1440).optional(),
});
export async function studyOptimize(user: Identity, raw: Parameters<typeof optimizeInput.parse>[0]) {
  const input = optimizeInput.parse(raw);
  if (!allow(`study-optimize:${user.id}`, 5, 10 * 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  if ((globalThis.flowplanOptimizing ?? 0) >= 1) throw new HttpError(503, "Gerade läuft schon eine Optimierung. Bitte versuche es gleich noch einmal.");
  globalThis.flowplanOptimizing = (globalThis.flowplanOptimizing ?? 0) + 1;
  try {
    const deadline = Date.now() + SERVER_TIME_MS;
    const h = await historyFor(user, input, SERVER_MAX_REVIEWS);
    if (h.reviews < MIN_REVIEWS) throw new HttpError(409, `Zum Optimieren braucht es mindestens ${MIN_REVIEWS} Wertungen – hier sind es ${h.reviews}.`);
    const result = await optimizeAsync(h.cards, { deadline });
    const current = h.current ? evaluate(h.cards, h.current) : null;
    const better = result.after.logLoss < (current ?? result.before).logLoss - 1e-5;
    const work = await workload(result.weights, { ...h.deck, budget: input.minutesPerDay ? input.minutesPerDay * 60 : null }, h.costs, h.maxInterval, async () => {
      if (Date.now() > deadline) throw new OptimizeTimeout("timeout");
      await pause();
    });
    const fit = { before: current ?? result.before, after: result.after };
    const applied = input.apply && better;
    if (applied) await transaction(async () => await storeParams(user, input.pageId, h.scope, h.group, result.weights, h.reviews, fit), user);
    return {
      scope: h.scope,
      group: h.group,
      groups: h.groups,
      reviews: h.reviews,
      truncated: h.truncated,
      removed: result.removed,
      weights: result.weights,
      fits: { defaults: result.before, current, fitted: result.after },
      better,
      applied,
      retention: { current: h.retention, recommended: work.recommended, minutesPerDay: input.minutesPerDay ?? null, curve: work.curve },
      // What the deck used before (study.queue tells what it uses now).
      model: h.model,
    };
  } catch (error) {
    if (error instanceof OptimizeTimeout) throw new HttpError(503, "Die Optimierung hat zu lange gedauert. Optimiere im Browser („Parameter optimieren“) oder einen kleineren Teil des Stapels.");
    throw error;
  } finally {
    globalThis.flowplanOptimizing = Math.max(0, (globalThis.flowplanOptimizing ?? 1) - 1);
  }
}
// The cards of the scope get the stability and difficulty their log gives
// under the weights they now use (their part's, their deck's, those for all
// decks or FSRS-6's defaults).
async function recomputeMemory(user: Identity, scope: ParamsScope, pageId: string) {
  const own = scope === "all" ? await decksWithWeights(user.id) : new Set<string>();
  const states = await orm
    .select({ row_id: cardStatesTable.row_id, sub: cardStatesTable.sub, page_id: cardStatesTable.page_id, stability: cardStatesTable.stability, difficulty: cardStatesTable.difficulty })
    .from(cardStatesTable)
    .where(and(eq(cardStatesTable.user_id, user.id), gt(cardStatesTable.state, 0), scope === "deck" ? eq(cardStatesTable.page_id, pageId) : undefined));
  const affected = states.filter((s) => scope === "deck" || !own.has(s.page_id));
  if (!affected.length) return 0;
  const byCard = new Map(affected.map((s) => [cardKey(s.row_id, s.sub), s]));
  // A reset (not undone) starts a card anew: only the ratings after the
  // last one count, as in the fold (modules/study/study-actions.ts foldCard).
  const resets = new Map<string, number>();
  for (const e of await orm
    .select({ row_id: cardEventsTable.row_id, sub: cardEventsTable.sub, at: sql<number>`max(${cardEventsTable.at})` })
    .from(cardEventsTable)
    .where(and(eq(cardEventsTable.user_id, user.id), eq(cardEventsTable.kind, "reset"), isNull(cardEventsTable.undone_at)))
    .groupBy(cardEventsTable.row_id, cardEventsTable.sub))
    resets.set(cardKey(e.row_id, e.sub), Number(e.at));
  const rows = (
    await orm
      .select({ ...HISTORY, reviewed_at: reviewLogTable.reviewed_at })
      .from(reviewLogTable)
      .innerJoin(cardStatesTable, and(eq(cardStatesTable.user_id, reviewLogTable.user_id), eq(cardStatesTable.row_id, reviewLogTable.row_id), eq(cardStatesTable.sub, reviewLogTable.sub)))
      .where(and(eq(reviewLogTable.user_id, user.id), isNull(reviewLogTable.undone_at), scope === "deck" ? eq(cardStatesTable.page_id, pageId) : undefined))
      .orderBy(asc(reviewLogTable.row_id), asc(reviewLogTable.sub), asc(reviewLogTable.reviewed_at), asc(reviewLogTable.id))
  ).filter((r) => byCard.has(cardKey(r.row_id, r.sub)) && Number(r.reviewed_at) > (resets.get(cardKey(r.row_id, r.sub)) ?? -Infinity));
  // Weights per deck and part, clipped like the scheduler clips them
  // (modules/study/fsrs clipWeights, by the deck's relearning steps).
  const decks = new Map<string, { clip: (w: number[]) => number[]; base: number[]; groups: Map<string, number[]>; parts: Map<string, string | null> }>();
  const deckOfCard = async (deckId: string) => {
    if (!decks.has(deckId)) {
      const settings = await deckSettings(deckId);
      const steps = settings?.relearningSteps.length ?? 1;
      const groups = new Map([...(await groupParams(user.id, deckId))].map(([k, g]) => [k, g.w]));
      const ids = affected.filter((s) => s.page_id === deckId).map((s) => s.row_id);
      decks.set(deckId, {
        clip: (w) => clipWeights(w, steps),
        base: (await personalWeights(user.id, deckId)).weights ?? [...DEFAULT_WEIGHTS],
        groups,
        parts: settings ? await cardGroups(deckId, settings, groups, ids) : new Map(),
      });
    }
    return decks.get(deckId)!;
  };
  let changed = 0;
  const perCard = new Map<string, HistoryRow[]>();
  for (const r of rows) {
    const k = cardKey(r.row_id, r.sub);
    const list = perCard.get(k);
    if (list) list.push(r);
    else perCard.set(k, [r]);
  }
  for (const [k, list] of perCard) {
    const [card] = trainingCards(list);
    const state = byCard.get(k)!;
    if (!card) continue;
    const d = await deckOfCard(state.page_id);
    const part = d.parts.get(k);
    const memory = foldMemory(card, d.clip(part ? d.groups.get(part)! : d.base));
    if (!memory) continue;
    const stability = Math.round(memory.stability * 1e8) / 1e8,
      difficulty = Math.round(memory.difficulty * 1e8) / 1e8;
    if (Math.abs(stability - Number(state.stability)) < 1e-6 && Math.abs(difficulty - Number(state.difficulty)) < 1e-6) continue;
    await orm.update(cardStatesTable).set({ stability, difficulty, updated_at: Date.now() }).where(theCard(user.id, state.row_id, state.sub));
    changed++;
  }
  return changed;
}
