// Card actions and the card list of flashcards (#811, docs/specs/
// flashcards.md §6.6): what a person may do with their cards besides
// rating them, the list of a deck's cards with their own state, and the
// information of one card with its history.
//
// - Everything here is the person's own learning state (card_states,
//   card_events) – reading the deck is enough, as for studying; the record
//   is never changed (editing a card opens the record, with the record's
//   own permissions).
// - study.card applies one action to up to 500 cards: suspend, unsuspend,
//   bury (until the next study day in the person's zone), unbury, flag
//   (0 none, 1–4 a colour), reset (new again – the log is kept) and due (a
//   date or in N days; cards with a memory only). Each change is logged in
//   card_events with the state before it; study.card.undo takes back one
//   action (its `id`) within 24 hours. A reset or due date undone gives the
//   card the fold of its log again (modules/study/study-actions.ts foldCard).
// - Leeches: a lapse that reaches the deck's threshold marks the card (and
//   suspends it when the options say so) – undone with the rating.
// - Study data is private: only `user_id = the person` is ever read.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { orm } from "@/modules/platform/orm";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { fsrsCardId, retrievability, type Memory } from "./fsrs";
import { CARD_OPS, dueDayOf, foldCard, isBuried, withDueDay } from "./study-actions";
import { addDays, daysBetween, studyClock, studyDay } from "./study-day";
import { MAX_QUERY, matchesCardQuery, parseCardQuery, type SearchableCard } from "./study-search";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { sidePlain } from "./study-content";
import { cardKey } from "./study-queue";
import type { Identity, Page } from "@/modules/shared/types";
import { cardsOfRows, deckOf, drainStudyCards, requireCard, requireDeck, rowsOf, studyable, type Deck } from "./study-deck";
import { cardParams, effective, zoneFor, zoneInput } from "./study-personal";
import { STATE_COLUMNS, UNDO_WINDOW, VERSION_UP, ensureRow, foldEvents, logEvent, memoryOf, ratingsOf, snapshot, stateOf, storeState, theCard, tidy, type Snapshot } from "./study-state";
import { overviewOf } from "./study-session";
import { cardEventsTable } from "./db-schema/card-events";
import { cardStatesTable } from "./db-schema/card-states";
import { reviewLogTable } from "@/modules/platform/db-schema/review-log";
import { studyCardsTable } from "./db-schema/study-cards";

const uuid = z.string().uuid();
const cardRef = z.object({ rowId: uuid, sub: z.string().max(40) });
const MAX_CARD_ACTION = 500;
// At most this many cards in the list (like the offline copy).
const MAX_CARD_LIST = 5000;

async function setMark(user: Identity, page: Page, rowId: string, sub: string, mark: { suspended: number } | { buried_day: string | null } | { flag: number }) {
  await ensureRow(user, page, rowId, sub);
  await orm
    .update(cardStatesTable)
    .set({ ...mark, version: VERSION_UP, updated_at: Date.now() })
    .where(theCard(user.id, rowId, sub));
  await tidy(user.id, rowId, sub);
}
// ---- The list ----

const listInput = z.object({
  pageId: uuid,
  viewId: z.string().max(100).optional(),
  zone: zoneInput,
  // A search by text and learning state (#814, modules/study/study-search.ts).
  query: z.string().max(MAX_QUERY).optional(),
});
const STATE_NAMES = ["new", "learning", "review", "relearning"] as const;
export type ListedCard = SearchableCard & {
  rowId: string;
  sub: string;
  position: number;
  // A study day for a card in review, else ms; null for a new card.
  due: string | number | null;
  // The study day it is due on (null for a new card).
  dueDay: string | null;
  tags: string[];
  memory: Memory | null;
};
// The cards of the deck (or view) the person may study – suspended ones
// too – with their front and back as plain text, their tags and the
// person's own state as the card list and the search see it (#811, #814).
// `text: false` leaves out the content (custom sessions that need none).
export async function listedCards(
  user: Identity,
  deck: Deck,
  settings: NonNullable<Deck["settings"]>,
  options: { viewId?: string; today: { day: string; end: number }; clock: { zone: string; dayStart: number }; limit?: number; text?: boolean },
) {
  const { cards, blocked } = await studyable(user, deck, settings, options.viewId, true);
  const sorted = [...cards].sort((a, b) => a.position - b.position || (a.rowId < b.rowId ? -1 : a.rowId > b.rowId ? 1 : 0) || (a.sub < b.sub ? -1 : 1));
  const kept = options.limit ? sorted.slice(0, options.limit) : sorted;
  // A tags property hidden from the person: no tags.
  const tagsHidden = !!settings.tags && (await hiddenFieldsFor(user, deck.page, deck.fields)).has(settings.tags.field);
  const { today, clock } = options;
  const out: ListedCard[] = [];
  for (let i = 0; i < kept.length; i += 500) {
    const part = kept.slice(i, i + 500);
    const derived = options.text === false ? null : await cardsOfRows(settings, deck.fields, await rowsOf(deck.page.id, [...new Set(part.map((c) => c.rowId))]));
    for (const c of part) {
      const card = derived?.get(c.rowId)?.find((d) => d.sub === c.sub);
      if (derived && !card) continue;
      const m = c.memory;
      const dueDay = m ? (m.state === 2 && m.dueDay ? m.dueDay : studyDay(m.due, clock.zone, clock.dayStart)) : null;
      out.push({
        rowId: c.rowId,
        sub: c.sub,
        position: c.position,
        memory: m,
        kind: card?.kind ?? "basic",
        front: card ? sidePlain(card.front).replace(/\s+/g, " ").slice(0, 160) : "",
        back: card ? sidePlain(card.back).replace(/\s+/g, " ").slice(0, 160) : "",
        tags: tagsHidden ? [] : (card?.tags ?? []),
        state: STATE_NAMES[m?.state ?? 0],
        due: m ? (m.state === 2 && m.dueDay ? m.dueDay : m.due) : null,
        dueDay,
        // Days until due: a learning card due within today counts 0.
        dueIn: m && dueDay ? (m.state !== 2 && m.due < today.end ? Math.min(0, daysBetween(today.day, dueDay)) : daysBetween(today.day, dueDay)) : null,
        interval: m && m.state === 2 && m.dueDay ? Math.max(0, daysBetween(today.day, m.dueDay)) : null,
        stability: m ? Math.round(m.stability * 100) / 100 : null,
        difficulty: m ? Math.round(m.difficulty * 100) / 100 : null,
        reps: m?.reps ?? 0,
        lapses: m?.lapses ?? 0,
        suspended: c.suspended,
        buried: isBuried(c.buried, today.day),
        flag: c.flag,
        leech: c.leech,
      });
    }
  }
  return { cards: out, total: cards.length, truncated: kept.length < sorted.length, blocked };
}
// Every card of the deck (or view) the person may study – suspended ones
// too – with its front as plain text and the person's own state; with
// `query` only the cards the search finds (modules/study/study-search.ts).
export async function studyCards(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const input = listInput.parse(raw);
  if (!allow(`study-cards:${user.id}`, 60, 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  await drainStudyCards(deck.page.id);
  const clock = await zoneFor(user, input.zone);
  const today = studyClock(Date.now(), clock.zone, clock.dayStart);
  const listed = await listedCards(user, deck, settings, { viewId: input.viewId, today, clock, limit: MAX_CARD_LIST });
  const query = input.query?.trim() ? parseCardQuery(input.query) : null;
  const cards = (query ? listed.cards.filter((c) => matchesCardQuery(c, query)) : listed.cards).map(({ position: _position, dueDay: _dueDay, memory: _memory, ...card }) => card);
  return {
    pageId: deck.page.id,
    day: today.day,
    zone: clock.zone,
    blocked: listed.blocked,
    total: listed.total,
    truncated: listed.truncated,
    ...(!!query && { query: input.query!.trim() }),
    cards,
  };
}

// ---- Actions ----

const actionInput = z.object({
  pageId: uuid,
  op: z.enum(CARD_OPS),
  cards: z.array(cardRef).min(1).max(MAX_CARD_ACTION),
  flag: z.number().int().min(0).max(4).optional(),
  due: z.union([z.object({ days: z.number().int().min(0).max(36500) }).strict(), z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict()]).optional(),
  zone: zoneInput,
  viewId: z.string().max(100).optional(),
});
export async function studyCardAction(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const input = actionInput.parse(raw);
  if (!allow(`study-card:${user.id}`, 120, 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  if (input.op === "flag" && input.flag === undefined) throw new HttpError(400, "Welche Markierung? Gib eine Farbe an.");
  if (input.op === "due" && !input.due) throw new HttpError(400, "Gib ein Datum oder eine Zahl von Tagen an.");
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  await drainStudyCards(deck.page.id);
  const clock = await zoneFor(user, input.zone);
  const today = studyClock(Date.now(), clock.zone, clock.dayStart);
  // Only cards the person may study (readable records, no hidden sides).
  const { cards } = await studyable(user, deck, settings, undefined, true);
  const known = new Set(cards.map((c) => cardKey(c.rowId, c.sub)));
  const wanted = [...new Map(input.cards.map((c) => [cardKey(c.rowId, c.sub), c])).values()];
  if (wanted.some((c) => !known.has(cardKey(c.rowId, c.sub)))) throw new HttpError(404, "Karte nicht gefunden.");
  let dueDay: string | null = null;
  if (input.op === "due") {
    dueDay = dueDayOf(input.due!, today.day);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDay) || Number.isNaN(Date.parse(`${dueDay}T00:00:00Z`)) || dueDay < today.day || dueDay > addDays(today.day, 36500))
      throw new HttpError(400, "Das Fälligkeitsdatum muss heute oder später liegen.");
  }
  const batch = randomUUID();
  let changed = 0,
    skipped = 0;
  for (const c of wanted) {
    const before = await stateOf(user.id, c.rowId, c.sub);
    const snap = snapshot(before);
    const memory = before ? memoryOf(before) : null;
    let kind: string = input.op,
      value: string | { day: string | null; zone: string } | null = null;
    switch (input.op) {
      case "suspend":
      case "unsuspend": {
        const on = input.op === "suspend" ? 1 : 0;
        if (Number(before?.suspended || 0) === on) {
          skipped++;
          continue;
        }
        await setMark(user, deck.page, c.rowId, c.sub, { suspended: on });
        break;
      }
      case "bury":
      case "unbury": {
        const on = input.op === "bury";
        if (isBuried(before?.buried_day, today.day) === on) {
          skipped++;
          continue;
        }
        await setMark(user, deck.page, c.rowId, c.sub, { buried_day: on ? today.day : null });
        value = on ? today.day : null;
        break;
      }
      case "flag": {
        if (Number(before?.flag || 0) === input.flag) {
          skipped++;
          continue;
        }
        await setMark(user, deck.page, c.rowId, c.sub, { flag: input.flag! });
        value = String(input.flag);
        break;
      }
      case "reset": {
        if (!memory) {
          skipped++;
          continue;
        }
        await storeState(user, deck.page, c.rowId, c.sub, null);
        break;
      }
      case "due": {
        // A new card has no memory to schedule from: study it first.
        if (!memory) {
          skipped++;
          continue;
        }
        await storeState(user, deck.page, c.rowId, c.sub, withDueDay(memory, dueDay!, clock));
        kind = "due";
        value = { day: dueDay, zone: clock.zone };
        break;
      }
    }
    await logEvent(user, deck.page, c.rowId, c.sub, batch, kind, value, snap, today.day);
    changed++;
  }
  const overview = await overviewOf(user, { pageId: input.pageId, viewId: input.viewId, zone: input.zone });
  return {
    ...overview,
    action: { id: changed ? batch : null, op: input.op, changed, skipped },
  };
}

// ---- Undo ----

const undoInput = z.object({
  pageId: uuid,
  id: uuid,
  zone: zoneInput,
  viewId: z.string().max(100).optional(),
});
type EventRow = {
  id: string;
  page_id: string;
  row_id: string;
  sub: string;
  kind: string;
  value: string | null;
  before: string;
  at: number;
  undone_at: number | null;
};
// Takes back one action (all its cards): marks return to what they were; a
// reset or due date gives the card its state before – or, when the card
// was rated or changed since, the fold of its log without it.
export async function studyCardUndo(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const input = undoInput.parse(raw);
  const events: EventRow[] = await orm
    .select({
      id: cardEventsTable.id,
      page_id: cardEventsTable.page_id,
      row_id: cardEventsTable.row_id,
      sub: cardEventsTable.sub,
      kind: cardEventsTable.kind,
      value: cardEventsTable.value,
      before: cardEventsTable.before,
      at: cardEventsTable.at,
      undone_at: cardEventsTable.undone_at,
    })
    .from(cardEventsTable)
    .where(and(eq(cardEventsTable.user_id, user.id), eq(cardEventsTable.batch, input.id), ne(cardEventsTable.kind, "leech")));
  if (!events.length || events.some((e) => e.page_id !== input.pageId)) throw new HttpError(404, "Aktion nicht gefunden.");
  if (events.every((e) => e.undone_at)) throw new HttpError(409, "Diese Aktion ist schon rückgängig gemacht.");
  if (events.some((e) => Number(e.at) < Date.now() - UNDO_WINDOW)) throw new HttpError(409, "Nur Aktionen der letzten 24 Stunden lassen sich rückgängig machen.");
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  const clock = await zoneFor(user, input.zone);
  const mine = await effective(user, deck.page.id, settings, studyClock(Date.now(), clock.zone, clock.dayStart).day);
  const now = Date.now();
  const cards: { rowId: string; sub: string }[] = [];
  for (const e of events) {
    if (e.undone_at) continue;
    const before: Snapshot = JSON.parse(e.before || "null");
    await orm.update(cardEventsTable).set({ undone_at: now }).where(eq(cardEventsTable.id, e.id));
    cards.push({ rowId: e.row_id, sub: e.sub });
    if (e.kind === "suspend" || e.kind === "unsuspend") await setMark(user, deck.page, e.row_id, e.sub, { suspended: before?.suspended ?? 0 });
    else if (e.kind === "bury" || e.kind === "unbury") await setMark(user, deck.page, e.row_id, e.sub, { buried_day: before?.buried_day ?? null });
    else if (e.kind === "flag") await setMark(user, deck.page, e.row_id, e.sub, { flag: before?.flag ?? 0 });
    else {
      // reset, due: nothing since – the state before; else the fold.
      await stateOf(user.id, e.row_id, e.sub);
      const later =
        (
          await orm
            .select({ one: sql`1` })
            .from(reviewLogTable)
            .where(and(eq(reviewLogTable.user_id, user.id), eq(reviewLogTable.row_id, e.row_id), eq(reviewLogTable.sub, e.sub), isNull(reviewLogTable.undone_at), gt(reviewLogTable.reviewed_at, Number(e.at))))
            .limit(1)
        ).length > 0 ||
        (
          await orm
            .select({ one: sql`1` })
            .from(cardEventsTable)
            .where(
              and(
                eq(cardEventsTable.user_id, user.id),
                eq(cardEventsTable.row_id, e.row_id),
                eq(cardEventsTable.sub, e.sub),
                inArray(cardEventsTable.kind, ["reset", "due"]),
                isNull(cardEventsTable.undone_at),
                gt(cardEventsTable.at, Number(e.at)),
              ),
            )
            .limit(1)
        ).length > 0;
      let memory: Memory | null;
      if (!later && before) memory = before.state ? memoryOf(before) : null;
      else if (!later) memory = null;
      else {
        const history = await ratingsOf(user.id, e.row_id, e.sub);
        memory = foldCard(fsrsCardId(e.row_id, e.sub), history, await foldEvents(user.id, e.row_id, e.sub), await cardParams(deck.page.id, settings, mine, e.row_id, e.sub), clock.dayStart);
      }
      await storeState(user, deck.page, e.row_id, e.sub, memory);
    }
  }
  const overview = await overviewOf(user, { pageId: input.pageId, viewId: input.viewId, zone: input.zone });
  return { ...overview, undone: input.id, cards };
}

// ---- Card info ----

const infoInput = z.object({
  pageId: uuid,
  rowId: uuid,
  sub: z.string().max(40),
  zone: zoneInput,
});
const MAX_INFO_REVIEWS = 500;
// One card: its sides, the person's state (due, interval, stability,
// difficulty, retrievability, lapses, marks) and history – the ratings
// (undone ones left out) and the manual changes, newest first.
export async function studyCardInfo(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const input = infoInput.parse(raw);
  if (!allow(`study-cards:${user.id}`, 60, 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  await requireCard(user, deck, settings, input.rowId, input.sub);
  const clock = await zoneFor(user, input.zone);
  const now = Date.now();
  const today = studyClock(now, clock.zone, clock.dayStart);
  const [card] = (await cardsOfRows(settings, deck.fields, await rowsOf(deck.page.id, [input.rowId]))).get(input.rowId)?.filter((d) => d.sub === input.sub) ?? [];
  const [state] = await orm.select(STATE_COLUMNS).from(cardStatesTable).where(theCard(user.id, input.rowId, input.sub)).limit(1);
  const memory = state ? memoryOf(state) : null;
  const [added] = await orm
    .select({ created_at: studyCardsTable.created_at })
    .from(studyCardsTable)
    .where(and(eq(studyCardsTable.page_id, deck.page.id), eq(studyCardsTable.row_id, input.rowId), eq(studyCardsTable.sub, input.sub)))
    .limit(1);
  const mine = await effective(user, deck.page.id, settings, today.day);
  const reviews = await orm
    .select({
      id: reviewLogTable.id,
      rating: reviewLogTable.rating,
      state_before: reviewLogTable.state_before,
      reviewed_at: reviewLogTable.reviewed_at,
      day: reviewLogTable.day,
      scheduled_days: reviewLogTable.scheduled_days,
      stability: reviewLogTable.stability,
      difficulty: reviewLogTable.difficulty,
      duration_ms: reviewLogTable.duration_ms,
      source: reviewLogTable.source,
    })
    .from(reviewLogTable)
    .where(and(eq(reviewLogTable.user_id, user.id), eq(reviewLogTable.row_id, input.rowId), eq(reviewLogTable.sub, input.sub), isNull(reviewLogTable.undone_at)))
    .orderBy(desc(reviewLogTable.reviewed_at), desc(reviewLogTable.id))
    .limit(MAX_INFO_REVIEWS);
  const events = await orm
    .select({ kind: cardEventsTable.kind, value: cardEventsTable.value, at: cardEventsTable.at })
    .from(cardEventsTable)
    .where(and(eq(cardEventsTable.user_id, user.id), eq(cardEventsTable.row_id, input.rowId), eq(cardEventsTable.sub, input.sub), isNull(cardEventsTable.undone_at)))
    .orderBy(desc(cardEventsTable.at))
    .limit(200);
  const weights = mine.params.weights ?? undefined;
  return {
    pageId: deck.page.id,
    rowId: input.rowId,
    sub: input.sub,
    kind: card?.kind ?? null,
    front: card ? sidePlain(card.front).replace(/\s+/g, " ").slice(0, 400) : "",
    back: card ? sidePlain(card.back).replace(/\s+/g, " ").slice(0, 400) : "",
    added: added ? Number(added.created_at) : null,
    state: STATE_NAMES[memory?.state ?? 0],
    memory,
    due: memory ? (memory.state === 2 && memory.dueDay ? memory.dueDay : memory.due) : null,
    interval: memory && memory.state === 2 && memory.dueDay ? Math.max(0, daysBetween(studyClock(memory.lastReview, clock.zone, clock.dayStart).day, memory.dueDay)) : null,
    retrievability: memory && memory.state === 2 ? Math.round(retrievability(memory, now, clock, weights ?? undefined) * 1000) / 1000 : null,
    suspended: !!Number(state?.suspended || 0),
    buried: isBuried(state?.buried_day, today.day),
    flag: Number(state?.flag || 0),
    leech: !!Number(state?.leech || 0),
    reviews: reviews.map((r) => ({
      id: r.id,
      at: Number(r.reviewed_at),
      day: r.day,
      rating: Number(r.rating),
      stateBefore: STATE_NAMES[Number(r.state_before)] ?? "new",
      interval: Math.round(Number(r.scheduled_days) * 100) / 100,
      stability: Math.round(Number(r.stability) * 100) / 100,
      difficulty: Math.round(Number(r.difficulty) * 100) / 100,
      durationMs: r.duration_ms === null ? null : Number(r.duration_ms),
      source: r.source,
    })),
    events: events.map((e) => {
      let value: unknown = e.value;
      try {
        value = e.value && (e.value.startsWith("{") || e.value.startsWith('"')) ? JSON.parse(e.value) : e.value;
      } catch {
        value = e.value;
      }
      return { kind: e.kind, at: Number(e.at), value };
    }),
  };
}
