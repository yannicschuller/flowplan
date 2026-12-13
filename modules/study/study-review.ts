// Rating a card, undoing a rating, ratings made offline and learning states
// brought from elsewhere (docs/specs/flashcards.md §6, §8.1, §10.4).
// - A rating changes only the person's own state, never the database: no
//   edit (modules/api/api.ts editActions) and not audited.
// - The state of a card is the fold of its log (modules/study/study-state.ts).
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { activeCardStates } from "./study-indexes";
import { reviewLogTable } from "@/modules/platform/db-schema/review-log";
import { cardStatesTable } from "./db-schema/card-states";
import { studyCardsTable } from "./db-schema/study-cards";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { allow } from "@/modules/platform/action-limits";
import { fsrsCardId, ratings, schedule, type FsrsParams, type Memory, type Scheduled, type StudyRating } from "./fsrs";
import { balanceDays, balanceMemory, balanceWindow } from "./fsrs/balance";
import { addDays, daysBetween, studyDay, studyDayStart, studyZone } from "./study-day";
import { DEFAULT_DECK_OPTIONS, STUDY_DEFAULTS, type DeckOptions } from "@/modules/shared/study-schema";
import { foldCard } from "./study-actions";
import { cardKey } from "./study-queue";
import type { Identity, Page } from "@/modules/shared/types";
import { deckOf, deckSettings, drainStudyCards, isCard, isMember, requireCard, requireDeck, studyable, type Deck } from "./study-deck";
import { cardGroups, cardParams, clockOf, effective, paramsWith, zoneFor, zoneInput } from "./study-personal";
import { UNDO_WINDOW, ensureRow, foldEvents, markLeech, memoryOf, ratingsOf, storeState, theCard, undoLeech } from "./study-state";
import { contentOf, overviewOf } from "./study-session";
import { MAX_DURATION_MS, REVIEWS_PER_CALL } from "./study-offline";

const uuid = z.string().uuid();
// A device's clock may run ahead of the server's by this much; a later
// time is taken as now plus this.
const MAX_CLOCK_AHEAD = 5 * 60_000;
// The parameters of a rating whose deck has no card mapping any more: it is
// only logged (statistics).
const UNMAPPED_PARAMS: FsrsParams = {
  retention: STUDY_DEFAULTS.retention,
  learningSteps: DEFAULT_DECK_OPTIONS.learningSteps,
  relearningSteps: DEFAULT_DECK_OPTIONS.relearningSteps,
  maxInterval: DEFAULT_DECK_OPTIONS.maxInterval,
};

// ---- Rating, undo ----

const ratingInput = z.number().int().min(1).max(4).transform((rating) => ratings[rating - 1]);
const reviewInput = z.object({
  pageId: uuid,
  rowId: uuid,
  sub: z.string().max(40),
  rating: ratingInput,
  // Made by the client when the card is shown: idempotent. (The interval's
  // fuzz is seeded with the card and its count of reviews, modules/study/fsrs – the
  // same the buttons showed.)
  id: uuid,
  zone: zoneInput,
  viewId: z.string().max(100).optional(),
  durationMs: z.number().int().min(0).max(3_600_000).optional(),
  reviewedAt: z.number().int().positive().optional(),
});
// Load balancing and easy days (#815, modules/study/fsrs/balance.ts): the due day of
// a card in review moved within its window – toward days with fewer of the
// person's reviews due (all their decks), away from easy days. Only the
// due date changes; the memory stays as FSRS gave it.
async function balanced(userId: string, scheduled: Scheduled, options: DeckOptions, clock: { zone: string; dayStart: number }, today: string, cardId: string): Promise<Scheduled> {
  const m = scheduled.memory;
  if (m.state !== 2 || !m.dueDay || (!options.loadBalance && !options.easyDays.length)) return scheduled;
  const interval = daysBetween(today, m.dueDay);
  const days = balanceDays(today, interval, options.maxInterval);
  if (!balanceWindow(interval) || !days.length) return scheduled;
  const load = new Map<string, number>();
  if (options.loadBalance) {
    const rows = await orm
      .select({ due_day: cardStatesTable.due_day, n: sql<number>`count(*)` })
      .from(cardStatesTable)
      .where(
        and(
          eq(cardStatesTable.user_id, userId),
          eq(cardStatesTable.state, 2),
          activeCardStates(),
          gte(cardStatesTable.due, studyDayStart(days[0], clock.zone, clock.dayStart)),
          lt(cardStatesTable.due, studyDayStart(addDays(days[days.length - 1], 1), clock.zone, clock.dayStart)),
        ),
      )
      .groupBy(cardStatesTable.due_day);
    for (const r of rows) if (r.due_day) load.set(r.due_day, Number(r.n) || 0);
  }
  const memory = balanceMemory(m, today, (d) => load.get(d) ?? 0, options, { cardId, zone: clock.zone, dayStart: clock.dayStart, maxInterval: options.maxInterval });
  return memory === m ? scheduled : { ...scheduled, memory, scheduledDays: daysBetween(today, memory.dueDay!) };
}
// A learning state brought from elsewhere (the Anki import, §8.1): each
// card's reviews replayed through FSRS with the deck's parameters and
// logged as the person's (source "import"), for the person importing only.
// Cards that are not (or no longer) cards of the deck are skipped; Anki's
// own FSRS memory, when it has one, replaces stability and difficulty of
// the result. A suspended card stays suspended – one without reviews that
// count (none, or all in the future) as a suspended new card (state 0).
// Returns the reviews logged.
type ImportedHistory = {
  rowId: string;
  sub: string;
  reviews: { at: number; rating: StudyRating }[];
  suspended?: boolean;
  memory?: { stability: number; difficulty: number };
};
export async function importStudyHistory(user: Identity, pageId: string, cards: ImportedHistory[], zoneName: string) {
  const page = await requirePage(user, pageId);
  const settings = await deckSettings(pageId);
  if (!settings) return 0;
  await drainStudyCards(pageId);
  const existing = new Set(
    (await orm.select({ row_id: studyCardsTable.row_id, sub: studyCardsTable.sub }).from(studyCardsTable).where(eq(studyCardsTable.page_id, pageId))).map((c) => cardKey(c.row_id, c.sub)),
  );
  const clock = await zoneFor(user, zoneName);
  const mine = await effective(user, pageId, settings, studyDay(Date.now(), clock.zone, clock.dayStart));
  const parts = await cardGroups(pageId, settings, mine.groups, cards.map((c) => c.rowId));
  const now = Date.now();
  let logged = 0;
  for (const card of cards) {
    if (!existing.has(cardKey(card.rowId, card.sub))) continue;
    const params = paramsWith(mine, parts.get(cardKey(card.rowId, card.sub)) ?? null);
    let memory: Memory | null = null;
    const reviews = card.reviews.filter((r) => r.at <= now + MAX_CLOCK_AHEAD).sort((a, b) => a.at - b.at);
    for (const review of reviews) {
      const reviewId = randomUUID();
      const reviewedAt = Math.max(review.at, memory?.lastReview ?? 0);
      const next = schedule(memory, review.rating, reviewedAt, params, clock, fsrsCardId(card.rowId, card.sub));
      await orm.insert(reviewLogTable).values({
        id: reviewId,
        user_id: user.id,
        workspace_id: page.workspace_id,
        page_id: pageId,
        row_id: card.rowId,
        sub: card.sub,
        rating: review.rating,
        state_before: memory ? memory.state : 0,
        reviewed_at: reviewedAt,
        day: studyDay(reviewedAt, clock.zone, clock.dayStart),
        zone: clock.zone,
        elapsed_days: next.elapsedDays,
        scheduled_days: next.scheduledDays,
        duration_ms: null,
        stability: next.memory.stability,
        difficulty: next.memory.difficulty,
        due: next.memory.due,
        source: "import",
        received_at: now,
      });
      memory = next.memory;
      logged++;
    }
    if (!memory) {
      if (card.suspended) await ensureRow(user, page, card.rowId, card.sub, 1);
      continue;
    }
    if (card.memory && memory.state === 2) memory = { ...memory, stability: card.memory.stability, difficulty: card.memory.difficulty };
    await storeState(user, page, card.rowId, card.sub, memory);
    if (card.suspended) await orm.update(cardStatesTable).set({ suspended: 1 }).where(theCard(user.id, card.rowId, card.sub));
  }
  return logged;
}

export async function studyReview(user: Identity, raw: Parameters<typeof reviewInput.parse>[0]) {
  const input = reviewInput.parse(raw);
  if (!allow(`study-review:${user.id}`, 600, 60_000)) throw new HttpError(429, "Zu viele Wertungen in kurzer Zeit. Bitte später erneut versuchen.");
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  const [known] = await orm.select().from(reviewLogTable).where(eq(reviewLogTable.id, input.id)).limit(1);
  // The same rating sent twice (a retry): answered, not counted again.
  if (known) {
    if (known.user_id !== user.id) throw new HttpError(409, "Diese Wertung gibt es schon.");
    return { duplicate: true, ...(await overviewOf(user, { pageId: input.pageId, viewId: input.viewId, zone: input.zone })) };
  }
  await requireCard(user, deck, settings, input.rowId, input.sub);
  const clock = await zoneFor(user, input.zone);
  const [state] = await orm.select().from(cardStatesTable).where(theCard(user.id, input.rowId, input.sub)).for("update");
  const before = state ? memoryOf(state) : null;
  const now = Date.now();
  // The device's time, but never before the card's last rating nor in the
  // future (§10.4).
  const reviewedAt = Math.min(Math.max(input.reviewedAt ?? now, before?.lastReview ?? 0), now + MAX_CLOCK_AHEAD);
  const day = studyDay(reviewedAt, clock.zone, clock.dayStart);
  const mine = await effective(user, deck.page.id, settings, day);
  const next = await balanced(
    user.id,
    schedule(before, input.rating, reviewedAt, await cardParams(deck.page.id, settings, mine, input.rowId, input.sub), clock, fsrsCardId(input.rowId, input.sub)),
    mine.options,
    clock,
    day,
    fsrsCardId(input.rowId, input.sub),
  );
  await orm.insert(reviewLogTable).values({
    id: input.id,
    user_id: user.id,
    workspace_id: deck.page.workspace_id,
    page_id: deck.page.id,
    row_id: input.rowId,
    sub: input.sub,
    rating: input.rating,
    state_before: before ? before.state : 0,
    reviewed_at: reviewedAt,
    day,
    zone: clock.zone,
    elapsed_days: next.elapsedDays,
    scheduled_days: next.scheduledDays,
    duration_ms: input.durationMs === undefined ? null : Math.min(input.durationMs, MAX_DURATION_MS),
    stability: next.memory.stability,
    difficulty: next.memory.difficulty,
    due: next.memory.due,
    source: user.apiScope ? "api" : "web",
    received_at: now,
  });
  await storeState(user, deck.page, input.rowId, input.sub, next.memory);
  // Forgotten once too often: a leech (#811).
  const leech = await leechAfter(user, deck.page, input.rowId, input.sub, before, next.memory, mine.options, input.id, day);
  const overview = await overviewOf(user, { pageId: input.pageId, viewId: input.viewId, zone: input.zone });
  return { ...overview, review: { id: input.id, rowId: input.rowId, sub: input.sub, memory: next.memory, ...(!!leech && { leech }) } };
}
// A lapse (Again on a card in review) that makes the card a leech: marked,
// and suspended when the options say so – undone with the rating.
async function leechAfter(user: Identity, page: Page, rowId: string, sub: string, before: Memory | null, after: Memory, options: DeckOptions, reviewId: string, day: string) {
  if (!before || before.state !== 2 || after.lapses <= before.lapses) return null;
  return await markLeech(user, page, rowId, sub, after.lapses, options, reviewId, day);
}
// Ratings made without a connection (§10.4), sent by the device's own
// queue (modules/study/study-offline.ts) once it is back – up to 500 at a time, in
// any order:
// - Idempotent by the review's id (the primary key of review_log), with no
//   time limit: a rating that is there already is skipped ("duplicate").
// - "The log wins": a card's state is the fold of its log. A rating newer
//   than the card's last one is scheduled from its state as online; an
//   older one (two devices, one of them offline) is put in its place and
//   the card's log replayed (modules/study/fsrs replay) – deterministic, as the fuzz
//   is seeded with the card and its count of reviews. Two ratings of the
//   same card on the same day both count, as in Anki after a sync.
// - The device's clock: never later than five minutes from now (no lower
//   bound – an older rating is ordered, not moved); a rating older than 30
//   days is accepted but marked source "offline".
// - A card that is gone or that the person may no longer study: the rating
//   is kept in the log (statistics), the state is left alone ("orphaned").
//   A deck that does not exist any more keeps nothing.
const OFFLINE_AGE = 30 * 86_400_000;
const reviewsInput = z.object({
  reviews: z
    .array(
      z.object({
        id: uuid,
        pageId: uuid,
        rowId: uuid,
        sub: z.string().max(40),
        rating: ratingInput,
        reviewedAt: z.number().int().positive(),
        zone: zoneInput,
        durationMs: z.number().int().min(0).max(3_600_000).optional(),
        // The card's number of reviews the device knew (informational).
        baseReps: z.number().int().min(0).optional(),
      }),
    )
    .min(1)
    .max(REVIEWS_PER_CALL),
  // Where the ratings were made (the app or the browser).
  source: z.enum(["web", "app"]).optional(),
});
type OfflineReviewResult = { id: string; status: "ok" | "replayed" | "duplicate" | "orphaned" | "conflict" };
export async function studyReviews(user: Identity, raw: Parameters<typeof reviewsInput.parse>[0]) {
  const input = reviewsInput.parse(raw);
  if (!allow(`study-reviews:${user.id}`, 30, 60_000)) throw new HttpError(429, "Zu viele Wertungen in kurzer Zeit. Bitte später erneut versuchen.");
  const now = Date.now();
  const { dayStart, remembered } = await clockOf(user.id, undefined);
  const decks = new Map<string, Deck | null>();
  const deckFor = async (pageId: string) => {
    if (!decks.has(pageId))
      decks.set(
        pageId,
        await deckOf(user, pageId).catch((error) => {
          if (error instanceof HttpError) return null;
          throw error;
        }),
      );
    return decks.get(pageId)!;
  };
  const sorted = [...input.reviews].sort((a, b) => a.reviewedAt - b.reviewedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const results: OfflineReviewResult[] = [];
  const touched = new Set<string>();
  for (const r of sorted) {
    const [known] = await orm.select({ user_id: reviewLogTable.user_id }).from(reviewLogTable).where(eq(reviewLogTable.id, r.id)).limit(1);
    if (known) {
      results.push({ id: r.id, status: known.user_id === user.id ? "duplicate" : "conflict" });
      continue;
    }
    const deck = await deckFor(r.pageId);
    // Raw SQL: the row is read as a Page (modules/shared/types), a shape the table's schema does not give.
    const page = deck?.page ?? (await one<Page>("SELECT * FROM pages WHERE id=?", r.pageId));
    if (!page || !(await isMember(page.workspace_id, user.id))) {
      results.push({ id: r.id, status: "orphaned" });
      continue;
    }
    const zone = studyZone(r.zone, remembered);
    const clock = { zone, dayStart };
    const reviewedAt = Math.min(r.reviewedAt, now + MAX_CLOCK_AHEAD);
    const day = studyDay(reviewedAt, zone, dayStart);
    const settings = deck?.settings;
    const mineHere = settings ? await effective(user, page.id, settings, day) : null;
    const params = settings && mineHere
      ? await cardParams(page.id, settings, mineHere, r.rowId, r.sub)
      : UNMAPPED_PARAMS;
    let usable = !!(deck && settings);
    if (usable)
      await requireCard(user, deck!, settings!, r.rowId, r.sub).catch((error) => {
        if (!(error instanceof HttpError)) throw error;
        usable = false;
      });
    const [state] = await orm.select().from(cardStatesTable).where(theCard(user.id, r.rowId, r.sub)).for("update");
    const history = await ratingsOf(user.id, r.rowId, r.sub);
    const later = (h: { id: string; reviewedAt: number }) => h.reviewedAt > reviewedAt || (h.reviewedAt === reviewedAt && h.id > r.id);
    const replayed = usable && history.some(later);
    // The state before this rating: the card's now, or the fold of the
    // ratings before it.
    const events = replayed ? await foldEvents(user.id, r.rowId, r.sub) : [];
    const before = replayed
      ? foldCard(fsrsCardId(r.rowId, r.sub), history.filter((h) => !later(h)), events.filter((e) => e.at <= reviewedAt), params, dayStart)
      : state
        ? memoryOf(state)
        : null;
    const scheduledNow = schedule(before, r.rating, reviewedAt, params, clock, fsrsCardId(r.rowId, r.sub));
    const next = usable && mineHere ? await balanced(user.id, scheduledNow, mineHere.options, clock, day, fsrsCardId(r.rowId, r.sub)) : scheduledNow;
    await orm.insert(reviewLogTable).values({
      id: r.id,
      user_id: user.id,
      workspace_id: page.workspace_id,
      page_id: page.id,
      row_id: r.rowId,
      sub: r.sub,
      rating: r.rating,
      state_before: before ? before.state : 0,
      reviewed_at: reviewedAt,
      day,
      zone,
      elapsed_days: next.elapsedDays,
      scheduled_days: next.scheduledDays,
      duration_ms: r.durationMs === undefined ? null : Math.min(r.durationMs, MAX_DURATION_MS),
      stability: next.memory.stability,
      difficulty: next.memory.difficulty,
      due: next.memory.due,
      source: reviewedAt < now - OFFLINE_AGE ? "offline" : user.apiScope ? "api" : (input.source ?? "web"),
      received_at: now,
    });
    if (!usable) {
      results.push({ id: r.id, status: "orphaned" });
      continue;
    }
    const after = replayed
      ? foldCard(fsrsCardId(r.rowId, r.sub), [...history, { id: r.id, rating: r.rating, reviewedAt, zone, due: next.memory.due }], events, params, dayStart)
      : next.memory;
    await storeState(user, page, r.rowId, r.sub, after);
    if (settings && after && mineHere) await leechAfter(user, page, r.rowId, r.sub, before, next.memory, mineHere.options, r.id, day);
    touched.add(page.id);
    results.push({ id: r.id, status: replayed ? "replayed" : "ok" });
  }
  return { results, decks: [...touched] };
}
const undoInput = z.object({ pageId: uuid, reviewId: uuid, zone: zoneInput, viewId: z.string().max(100).optional() });
// Undoes the person's last rating of a card (§6.4): marked undone, the
// card's state replayed from the rest of its log. Answers with the card,
// to be shown again.
export async function studyUndo(user: Identity, raw: Parameters<typeof undoInput.parse>[0]) {
  const input = undoInput.parse(raw);
  const [log] = await orm
    .select()
    .from(reviewLogTable)
    .where(and(eq(reviewLogTable.id, input.reviewId), eq(reviewLogTable.user_id, user.id)))
    .limit(1);
  if (!log || log.page_id !== input.pageId) throw new HttpError(404, "Wertung nicht gefunden.");
  if (log.undone_at) throw new HttpError(409, "Diese Wertung ist schon rückgängig gemacht.");
  if (Number(log.received_at) < Date.now() - UNDO_WINDOW) throw new HttpError(409, "Nur Wertungen der letzten 24 Stunden lassen sich rückgängig machen.");
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  await orm.select({ sub: cardStatesTable.sub }).from(cardStatesTable).where(theCard(user.id, log.row_id, log.sub)).for("update");
  const history = await ratingsOf(user.id, log.row_id, log.sub);
  const last = [...history].sort((a, b) => b.reviewedAt - a.reviewedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))[0];
  if (last?.id !== log.id) throw new HttpError(409, "Nur die letzte Wertung einer Karte lässt sich rückgängig machen.");
  await orm.update(reviewLogTable).set({ undone_at: Date.now() }).where(eq(reviewLogTable.id, log.id));
  const clock = await zoneFor(user, input.zone);
  const mine = await effective(user, deck.page.id, settings, studyDay(Date.now(), clock.zone, clock.dayStart));
  const memory = foldCard(
    fsrsCardId(log.row_id, log.sub),
    history.filter((h) => h.id !== log.id),
    await foldEvents(user.id, log.row_id, log.sub),
    await cardParams(deck.page.id, settings, mine, log.row_id, log.sub),
    clock.dayStart,
  );
  await storeState(user, deck.page, log.row_id, log.sub, memory);
  // A leech the rating made goes with it (#811).
  await undoLeech(user, log.id);
  const overview = await overviewOf(user, { pageId: input.pageId, viewId: input.viewId, zone: input.zone });
  const [marks] = await orm.select({ flag: cardStatesTable.flag, leech: cardStatesTable.leech }).from(cardStatesTable).where(theCard(user.id, log.row_id, log.sub)).limit(1);
  const [card] = (await isCard(deck.page.id, log.row_id, log.sub))
    ? await contentOf(
        deck,
        settings,
        [{ rowId: log.row_id, sub: log.sub, position: 0, memory, flag: Number(marks?.flag || 0), leech: !!Number(marks?.leech || 0) }],
        (await studyable(user, deck, settings, input.viewId)).cards,
        overview.day,
        mine.groups,
      )
    : [];
  return { ...overview, undone: log.id, card: card ?? null };
}
