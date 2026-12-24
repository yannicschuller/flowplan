// Flashcards across decks (docs/specs/flashcards.md §10.1, §11): what is due
// in all decks of a person (the screen #study, the start page's widget
// "Fällige Karten", MCP), their statistics, and the journal's line
// "32 Karten gelernt in Spanisch A1".
//
// - Due counts come from a few grouped queries over all decks at once
//   (card_states_user_due, study_cards, review_log_user_day) – never from a
//   queue per deck. They follow the daily limits and the person's own
//   settings, leave out private records of others and decks with a side
//   the person may not see; they do not apply a view's filters (a sub-deck)
//   or the burying of siblings, so a session may show a few cards less.
// - Statistics are the person's own only: review_log and card_states are
//   always read with `user_id = the person` (§13.3). Days are study days
//   (review_log.day, 04:00 local); the journal uses the calendar day
//   instead (§11.2, decided: calendar day).
// - SQL stays portable (SQLite and PostgreSQL): COUNT/SUM(CASE …), no
//   FILTER, numbers read through Number().
import { z } from "zod";
import { and, asc, count, countDistinct, eq, gt, gte, inArray, isNull, like, lt, lte, ne, notExists, or, sql, type SQL } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { activeCardStates } from "./study-indexes";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { reviewLogTable } from "@/modules/platform/db-schema/review-log";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { lockedPageIds, requireUnlocked } from "@/modules/page-locks/page-locks";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { chunks, deckSettings, drainStudyCards, isMember } from "./study-deck";
import { studyStreak } from "./study-state";
import { clockOf, dailyLimits, zoneInput } from "./study-personal";
import { studyFieldIds } from "./study-content";
import { addDays, studyClock } from "./study-day";
import { learningDayEnd } from "./study-queue";
import { STUDY_DEFAULTS, type StudySettings } from "@/modules/shared/study-schema";
import { personalWeights } from "./study-params";
import { cardStatesTable } from "./db-schema/card-states";
import { studyCardsTable } from "./db-schema/study-cards";
import { studyDirtyTable } from "./db-schema/study-dirty";
import { studyPrefsTable } from "./db-schema/study-prefs";
import type { Field, Identity, Page } from "@/modules/shared/types";

type Deck = { page: Page; settings: StudySettings; hidden: Set<string> };
// A database of the workspace with a card mapping (its settings name "study").
const studyDatabases = (workspaceId: string) =>
  and(eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at), eq(pagesTable.kind, "database"), like(databasesTable.settings, '%"study"%'));
// The card of a card state (card_states JOIN study_cards).
const stateCard = and(eq(studyCardsTable.page_id, cardStatesTable.page_id), eq(studyCardsTable.row_id, cardStatesTable.row_id), eq(studyCardsTable.sub, cardStatesTable.sub));

// The daily reminder (modules/study/study-reminders.ts), a setting of the person.
async function remindAtOf(user: Identity) {
  const [prefs] = await orm
    .select({ remind_at: studyPrefsTable.remind_at })
    .from(studyPrefsTable)
    .where(and(eq(studyPrefsTable.user_id, user.id), eq(studyPrefsTable.page_id, "")))
    .limit(1);
  return prefs?.remind_at ?? null;
}

// The decks of a workspace the person may study now: readable databases
// with a card mapping, outside journals behind a PIN, without a side the
// person may not see.
export async function readableDecks(user: Identity, workspaceId: string, only?: string[]): Promise<Deck[]> {
  const candidates = await orm
    .select({ id: pagesTable.id })
    .from(pagesTable)
    .innerJoin(databasesTable, eq(databasesTable.page_id, pagesTable.id))
    .where(studyDatabases(workspaceId))
    .orderBy(asc(pagesTable.title), asc(pagesTable.id))
    .limit(500);
  const locked = await lockedPageIds(user, workspaceId);
  const out: Deck[] = [];
  for (const { id } of candidates) {
    if (locked.has(id) || (only && !only.includes(id))) continue;
    let page: Page;
    try {
      page = await requirePage(user, id);
      await requireUnlocked(user, page);
    } catch (error) {
      if (error instanceof HttpError) continue;
      throw error;
    }
    const settings = await deckSettings(id);
    if (!settings) continue;
    const [raw] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, id)).limit(1);
    const fields: Field[] = JSON.parse(raw?.fields || "[]");
    const hiddenFields = await hiddenFieldsFor(user, page, fields);
    if (studyFieldIds(settings).some((f) => hiddenFields.has(f) || !fields.some((x) => x.id === f))) continue;
    out.push({ page, settings, hidden: await hiddenRowIds(user, page) });
  }
  // Records changed since the index was read last.
  const ids = out.map((d) => d.page.id);
  for (const part of chunks(ids, 400)) {
    if (!part.length) continue;
    for (const d of await orm.selectDistinct({ page_id: studyDirtyTable.page_id }).from(studyDirtyTable).where(inArray(studyDirtyTable.page_id, part))) await drainStudyCards(d.page_id);
  }
  return out;
}

// Counts per deck of cards in records the person may not see (private
// records of others), to take off the totals.
async function hiddenCounts(user: Identity, decks: Deck[], dayEnd: number, learningEnd: number, day: string) {
  const out = new Map<string, { new: number; learning: number; review: number; total: number }>();
  for (const deck of decks) {
    const ids = [...deck.hidden];
    if (!ids.length) continue;
    const sum = { new: 0, learning: 0, review: 0, total: 0 };
    for (const part of chunks(ids, 400)) {
      const rows = await orm
        .select({ state: cardStatesTable.state, due: cardStatesTable.due, suspended: cardStatesTable.suspended, orphaned_at: cardStatesTable.orphaned_at, buried_day: cardStatesTable.buried_day })
        .from(studyCardsTable)
        .leftJoin(cardStatesTable, and(eq(cardStatesTable.user_id, user.id), eq(cardStatesTable.row_id, studyCardsTable.row_id), eq(cardStatesTable.sub, studyCardsTable.sub)))
        .where(and(eq(studyCardsTable.page_id, deck.page.id), inArray(studyCardsTable.row_id, part)));
      for (const r of rows) {
        sum.total++;
        // A new card with a mark has a row of state 0 (#811); a buried or
        // suspended card counts nowhere today.
        const waiting = !!Number(r.suspended) || (!!r.buried_day && r.buried_day >= day);
        if (r.state === null || r.state === undefined) sum.new++;
        else if (Number(r.state) === 0) {
          if (!waiting) sum.new++;
        } else if (!waiting && r.orphaned_at === null && Number(r.due) < (Number(r.state) === 2 ? dayEnd : learningEnd)) sum[Number(r.state) === 2 ? "review" : "learning"]++;
      }
    }
    out.set(deck.page.id, sum);
  }
  return out;
}

export type DueDeck = { pageId: string; title: string; icon: string; new: number; learning: number; review: number; total: number };
const dueInput = z.object({ workspaceId: z.uuid(), zone: zoneInput, pageIds: z.array(z.uuid()).max(50).optional() });

// What is left today in each deck of a workspace, within the limits.
export async function studyDue(user: Identity, raw: Parameters<typeof dueInput.parse>[0]) {
  const input = dueInput.parse(raw);
  const clock = await clockOf(user.id, input.zone);
  const now = Date.now();
  const today = studyClock(now, clock.zone, clock.dayStart);
  const learningEnd = learningDayEnd(now, today.end);
  const decks = await readableDecks(user, input.workspaceId, input.pageIds);
  const ids = decks.map((d) => d.page.id);
  const counts = new Map<string, { new: number; learning: number; review: number; total: number; doneNew: number; doneReview: number }>();
  const entry = (id: string) => {
    if (!counts.has(id)) counts.set(id, { new: 0, learning: 0, review: 0, total: 0, doneNew: 0, doneReview: 0 });
    return counts.get(id)!;
  };
  for (const part of chunks(ids, 400)) {
    if (!part.length) continue;
    for (const r of await orm
      .select({ page_id: cardStatesTable.page_id, state: cardStatesTable.state, n: count() })
      .from(cardStatesTable)
      .innerJoin(studyCardsTable, stateCard)
      .where(
        and(
          eq(cardStatesTable.user_id, user.id),
          inArray(cardStatesTable.page_id, part),
          activeCardStates(),
          gt(cardStatesTable.state, 0),
          or(isNull(cardStatesTable.buried_day), lt(cardStatesTable.buried_day, today.day)),
          lt(cardStatesTable.due, learningEnd),
          or(ne(cardStatesTable.state, 2), lt(cardStatesTable.due, today.end)),
        ),
      )
      .groupBy(cardStatesTable.page_id, cardStatesTable.state))
      entry(r.page_id)[Number(r.state) === 2 ? "review" : "learning"] += Number(r.n);
    // Fresh: no state of the person that is studied, suspended or buried today.
    const started = orm
      .select({ one: sql`1` })
      .from(cardStatesTable)
      .where(
        and(
          eq(cardStatesTable.user_id, user.id),
          eq(cardStatesTable.row_id, studyCardsTable.row_id),
          eq(cardStatesTable.sub, studyCardsTable.sub),
          or(gt(cardStatesTable.state, 0), eq(cardStatesTable.suspended, 1), gte(cardStatesTable.buried_day, today.day)),
        ),
      );
    for (const r of await orm
      .select({ page_id: studyCardsTable.page_id, total: count(), fresh: sql<number | null>`sum(case when ${notExists(started)} then 1 else 0 end)` })
      .from(studyCardsTable)
      .where(inArray(studyCardsTable.page_id, part))
      .groupBy(studyCardsTable.page_id)) {
      const e = entry(r.page_id);
      e.total = Number(r.total);
      e.new = Number(r.fresh || 0);
    }
    for (const r of await orm
      .select({
        page_id: reviewLogTable.page_id,
        fresh: sql<number | null>`sum(case when ${reviewLogTable.state_before} = 0 then 1 else 0 end)`,
        reviewed: sql<number | null>`sum(case when ${reviewLogTable.state_before} = 2 then 1 else 0 end)`,
      })
      .from(reviewLogTable)
      .where(and(eq(reviewLogTable.user_id, user.id), eq(reviewLogTable.day, today.day), isNull(reviewLogTable.undone_at), inArray(reviewLogTable.page_id, part)))
      .groupBy(reviewLogTable.page_id)) {
      const e = entry(r.page_id);
      e.doneNew = Number(r.fresh || 0);
      e.doneReview = Number(r.reviewed || 0);
    }
  }
  const hidden = await hiddenCounts(user, decks, today.end, learningEnd, today.day);
  const prefs = new Map(
    (
      await orm
        .select({ page_id: studyPrefsTable.page_id, new_per_day: studyPrefsTable.new_per_day, reviews_per_day: studyPrefsTable.reviews_per_day, extra: studyPrefsTable.extra })
        .from(studyPrefsTable)
        .where(and(eq(studyPrefsTable.user_id, user.id), ne(studyPrefsTable.page_id, "")))
    ).map((p) => [p.page_id, p]),
  );
  const out: DueDeck[] = decks.map((deck) => {
    const c = entry(deck.page.id);
    const h = hidden.get(deck.page.id);
    const own = prefs.get(deck.page.id);
    const { limits } = dailyLimits(own, deck.settings, today.day);
    const fresh = Math.max(0, c.new - (h?.new || 0)),
      review = Math.max(0, c.review - (h?.review || 0));
    return {
      pageId: deck.page.id,
      title: deck.page.title,
      icon: deck.page.icon,
      new: Math.min(fresh, Math.max(0, limits.new - c.doneNew)),
      learning: Math.max(0, c.learning - (h?.learning || 0)),
      review: Math.min(review, Math.max(0, limits.review - c.doneReview)),
      total: Math.max(0, c.total - (h?.total || 0)),
    };
  });
  out.sort((a, b) => b.review + b.learning + b.new - (a.review + a.learning + a.new) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  const reminder = await remindAtOf(user);
  return { day: today.day, zone: clock.zone, decks: out, streak: await studyStreak(user, input.workspaceId, today.day), reminder };
}

// What is due in every workspace of the person (the app's summary and
// widget, the study reminder – modules/study/study-reminders.ts): the decks of all
// workspaces with their counts, the totals and the streak across them.
// `only`: these decks only (the app widget's choice).
type DueEverywhere = { day: string; zone: string; decks: (DueDeck & { workspaceId: string })[]; due: number; new: number; streak: number; remindAt: string | null };
export async function studyDueEverywhere(user: Identity, zone?: string, only?: string[]): Promise<DueEverywhere> {
  const clock = await clockOf(user.id, zone);
  const today = studyClock(Date.now(), clock.zone, clock.dayStart);
  const workspaces = await orm.select({ workspace_id: membersTable.workspace_id }).from(membersTable).where(eq(membersTable.user_id, user.id)).orderBy(asc(membersTable.workspace_id));
  const decks: (DueDeck & { workspaceId: string })[] = [];
  for (const { workspace_id } of workspaces) {
    // A membership without a workspace has no decks.
    if (workspace_id === null) continue;
    const [has] = await orm.select({ one: sql`1` }).from(pagesTable).innerJoin(databasesTable, eq(databasesTable.page_id, pagesTable.id)).where(studyDatabases(workspace_id)).limit(1);
    if (!has) continue;
    const due = await studyDue(user, { workspaceId: workspace_id, zone: clock.zone, ...(!!only?.length && { pageIds: only.slice(0, 50) }) });
    decks.push(...due.decks.filter((d) => d.total > 0).map((d) => ({ ...d, workspaceId: workspace_id })));
  }
  decks.sort((a, b) => b.review + b.learning + b.new - (a.review + a.learning + a.new) || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  return {
    day: today.day,
    zone: clock.zone,
    decks,
    due: decks.reduce((sum, d) => sum + d.new + d.learning + d.review, 0),
    new: decks.reduce((sum, d) => sum + d.new, 0),
    streak: decks.length ? await studyStreak(user, null, today.day) : 0,
    remindAt: await remindAtOf(user),
  };
}

// The decks for MCP (study_decks).
export async function studyDecks(user: Identity, workspaceId: string, zone?: string) {
  return (await studyDue(user, { workspaceId, zone })).decks.map(({ icon: _icon, ...d }) => d);
}

const statsInput = z.object({ workspaceId: z.uuid().optional(), pageId: z.uuid().optional(), zone: zoneInput });
const HEATMAP_DAYS = 365;
const FORECAST_DAYS = 30;
const MATURE_DAYS = 21;

// The statistics of one deck (pageId) or of all decks of a workspace:
// today, streak, ratings per study day (a year), due cards per day (30
// days), true retention (share of reviews not rated Again) over 7/30/365
// days against the target, cards by state, time per day.
export async function studyStats(user: Identity, raw: Parameters<typeof statsInput.parse>[0]) {
  const input = statsInput.parse(raw);
  let workspaceId = input.workspaceId;
  let decks: Deck[];
  if (input.pageId) {
    const page = await requirePage(user, input.pageId);
    await requireUnlocked(user, page);
    workspaceId = page.workspace_id;
    decks = await readableDecks(user, workspaceId, [page.id]);
  } else {
    if (!workspaceId) throw new HttpError(400, "Arbeitsbereich fehlt.");
    if (!(await isMember(workspaceId, user.id))) throw new HttpError(404, "Arbeitsbereich nicht gefunden.");
    decks = await readableDecks(user, workspaceId);
  }
  const clock = await clockOf(user.id, input.zone);
  const now = Date.now();
  const today = studyClock(now, clock.zone, clock.dayStart);
  const from = addDays(today.day, -(HEATMAP_DAYS - 1));
  // The log: the person's own, of decks they may still read for a deck,
  // and of the whole workspace for all (their history outlives the trash).
  const ownLog = and(
    eq(reviewLogTable.user_id, user.id),
    eq(reviewLogTable.workspace_id, workspaceId),
    isNull(reviewLogTable.undone_at),
    input.pageId ? eq(reviewLogTable.page_id, input.pageId) : undefined,
  );
  const correct = sql<number | null>`sum(case when ${reviewLogTable.rating} > 1 then 1 else 0 end)`;
  const perDay = await orm
    .select({
      day: reviewLogTable.day,
      n: count(),
      ms: sql<number | null>`sum(coalesce(${reviewLogTable.duration_ms}, 0))`,
      fresh: sql<number | null>`sum(case when ${reviewLogTable.state_before} = 0 then 1 else 0 end)`,
      correct,
    })
    .from(reviewLogTable)
    .where(and(ownLog, gte(reviewLogTable.day, from)))
    .groupBy(reviewLogTable.day)
    .orderBy(asc(reviewLogTable.day));
  const heatmap = perDay.map((d) => ({ day: d.day, reviews: Number(d.n), minutes: Math.round(Number(d.ms || 0) / 60_000) }));
  const todayRow = perDay.find((d) => d.day === today.day);
  const retention = async (days: number) => {
    const [r] = await orm
      .select({ n: count(), ok: correct })
      .from(reviewLogTable)
      .where(and(ownLog, eq(reviewLogTable.state_before, 2), gte(reviewLogTable.day, addDays(today.day, -(days - 1)))))
      .limit(1);
    const n = Number(r?.n || 0);
    return { days, reviews: n, rate: n ? Number(r?.ok || 0) / n : null };
  };
  // Cards by state and the forecast: decks the person may study now.
  const ids = decks.map((d) => d.page.id);
  const states = { new: 0, learning: 0, young: 0, mature: 0, suspended: 0 };
  const forecast = new Map<string, number>();
  let overdue = 0;
  const last = addDays(today.day, FORECAST_DAYS - 1);
  const started = orm
    .select({ one: sql`1` })
    .from(cardStatesTable)
    .where(
      and(
        eq(cardStatesTable.user_id, user.id),
        eq(cardStatesTable.row_id, studyCardsTable.row_id),
        eq(cardStatesTable.sub, studyCardsTable.sub),
        or(gt(cardStatesTable.state, 0), eq(cardStatesTable.suspended, 1)),
      ),
    );
  // The threshold is written into the SQL, not bound: PostgreSQL groups by
  // the same expression as the select only when its text is the same.
  const mature = sql<number>`case when ${cardStatesTable.stability} >= ${sql.raw(String(MATURE_DAYS))} then 1 else 0 end`;
  // Adds (sign 1) or takes off (-1) the cards of `scope` (study_cards).
  const tally = async (scope: SQL, sign: 1 | -1) => {
    const [fresh] = await orm
      .select({ n: count() })
      .from(studyCardsTable)
      .where(and(scope, notExists(started)))
      .limit(1);
    states.new += sign * Number(fresh?.n || 0);
    for (const r of await orm
      .select({ state: cardStatesTable.state, suspended: cardStatesTable.suspended, mature, n: count() })
      .from(cardStatesTable)
      .innerJoin(studyCardsTable, stateCard)
      .where(and(eq(cardStatesTable.user_id, user.id), scope, isNull(cardStatesTable.orphaned_at)))
      .groupBy(cardStatesTable.state, cardStatesTable.suspended, mature)) {
      const n = sign * Number(r.n);
      if (Number(r.suspended)) states.suspended += n;
      // A new card with a flag or burial (#811): counted as new above.
      else if (Number(r.state) === 0) continue;
      else if (Number(r.state) !== 2) states.learning += n;
      else states[Number(r.mature) ? "mature" : "young"] += n;
    }
    for (const r of await orm
      .select({
        due_day: cardStatesTable.due_day,
        state: cardStatesTable.state,
        n: count(),
        early: sql<number | null>`sum(case when ${cardStatesTable.due} < ${today.end} then 1 else 0 end)`,
      })
      .from(cardStatesTable)
      .innerJoin(studyCardsTable, stateCard)
      .where(
        and(
          eq(cardStatesTable.user_id, user.id),
          scope,
          activeCardStates(),
          gt(cardStatesTable.state, 0),
          or(ne(cardStatesTable.state, 2), lte(cardStatesTable.due_day, last)),
        ),
      )
      .groupBy(cardStatesTable.due_day, cardStatesTable.state)) {
      const n = sign * Number(r.n);
      // Learning cards: due today (or tomorrow when a step passes the day).
      if (Number(r.state) !== 2) {
        forecast.set(today.day, (forecast.get(today.day) || 0) + sign * Number(r.early || 0));
        continue;
      }
      const day = r.due_day || today.day;
      if (day < today.day) overdue += n;
      forecast.set(day < today.day ? today.day : day, (forecast.get(day < today.day ? today.day : day) || 0) + n);
    }
  };
  for (const part of chunks(ids, 400)) if (part.length) await tally(inArray(studyCardsTable.page_id, part), 1);
  // Not the cards of records the person may not see (others' private
  // records), as in studyDue.
  for (const deck of decks)
    for (const rows of chunks([...deck.hidden], 400)) await tally(and(eq(studyCardsTable.page_id, deck.page.id), inArray(studyCardsTable.row_id, rows))!, -1);
  const streak = await studyStreak(user, workspaceId!, today.day, input.pageId);
  const [studiedDays] = await orm.select({ n: countDistinct(reviewLogTable.day) }).from(reviewLogTable).where(ownLog).limit(1);
  const target = input.pageId && decks[0] ? await targetRetention(user, decks[0]) : null;
  return {
    day: today.day,
    zone: clock.zone,
    scope: input.pageId ? ("deck" as const) : ("all" as const),
    decks: decks.length,
    today: {
      reviews: Number(todayRow?.n || 0),
      new: Number(todayRow?.fresh || 0),
      minutes: Math.round(Number(todayRow?.ms || 0) / 60_000),
      correct: todayRow && Number(todayRow.n) ? Number(todayRow.correct || 0) / Number(todayRow.n) : null,
    },
    streak,
    studiedDays: Number(studiedDays?.n || 0),
    heatmap,
    forecast: Array.from({ length: FORECAST_DAYS }, (_, i) => {
      const day = addDays(today.day, i);
      return { day, due: forecast.get(day) || 0 };
    }),
    overdue,
    retention: await Promise.all([7, 30, 365].map(retention)),
    target,
    // The FSRS weights the deck uses for the person (§23): FSRS-6's defaults, or
    // optimised ones (of this deck or of all decks) with their date.
    model: input.pageId ? await modelOf(user.id, input.pageId) : null,
    states,
  };
}
async function modelOf(userId: string, pageId: string) {
  const { source, at, reviews, fit } = await personalWeights(userId, pageId);
  return { source, at, reviews, fit };
}
async function targetRetention(user: Identity, deck: Deck) {
  const [own] = await orm
    .select({ retention: studyPrefsTable.retention })
    .from(studyPrefsTable)
    .where(and(eq(studyPrefsTable.user_id, user.id), eq(studyPrefsTable.page_id, deck.page.id)))
    .limit(1);
  return own?.retention ?? deck.settings.retention ?? STUDY_DEFAULTS.retention;
}

