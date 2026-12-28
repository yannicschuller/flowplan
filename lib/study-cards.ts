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
//   card the fold of its log again (lib/study-actions.ts foldCard).
// - Leeches: a lapse that reaches the deck's threshold marks the card (and
//   suspends it when the options say so) – undone with the rating.
// - Study data is private: only `user_id = the person` is ever read.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { all, one, run, sql } from "./db";
import { HttpError } from "./auth";
import { allow } from "./action-limits";
import { fsrsCardId, retrievability, type Memory, type StudyRating } from "./fsrs";
import { CARD_OPS, dueDayOf, foldCard, isBuried, isLeech, withDueDay } from "./study-actions";
import { addDays, daysBetween, studyClock, studyDay } from "./study-day";
import { MAX_QUERY, matchesCardQuery, parseCardQuery, type SearchableCard } from "./study-search";
import { hiddenFieldsFor } from "./field-access";
import { sidePlain } from "./study-content";
import type { DeckOptions } from "./study-schema";
import type { Identity, Page } from "./types";
import { UNDO_WINDOW, cardParams, cardsOfRows, deckOf, effective, foldEvents, memoryOf, requireCard, requireDeck, rowsOf, storeState, studyQueue, studyable, zoneFor, drainStudyCards } from "./study";

const uuid = z.string().uuid();
const zoneInput = z.string().max(100).optional();
const cardRef = z.object({ rowId: uuid, sub: z.string().max(40) });
export const MAX_CARD_ACTION = 500;
// At most this many cards in the list (like the offline copy).
export const MAX_CARD_LIST = 5000;

type StateRow = {
  state: number;
  step: number;
  due: number;
  due_day: string | null;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  last_review: number;
  suspended: number;
  buried_day: string | null;
  flag: number;
  leech: number;
  orphaned_at: number | null;
};
const COLUMNS = "state,step,due,due_day,stability,difficulty,reps,lapses,last_review,suspended,buried_day,flag,leech,orphaned_at";
const MARKED = "(suspended=1 OR flag<>0 OR leech<>0 OR buried_day IS NOT NULL)";
const stateOf = async (userId: string, rowId: string, sub: string) =>
  (await one<StateRow>(`SELECT ${COLUMNS} FROM card_states WHERE user_id=? AND row_id=? AND sub=?${sql.forUpdate()}`, userId, rowId, sub)) ?? null;
// A plain copy of the row (numbers as numbers) for card_events.before.
const snapshot = (s: StateRow | null) =>
  s
    ? {
        state: Number(s.state),
        step: Number(s.step),
        due: Number(s.due),
        due_day: s.due_day,
        stability: Number(s.stability),
        difficulty: Number(s.difficulty),
        reps: Number(s.reps),
        lapses: Number(s.lapses),
        last_review: Number(s.last_review),
        suspended: Number(s.suspended),
        buried_day: s.buried_day,
        flag: Number(s.flag || 0),
        leech: Number(s.leech || 0),
      }
    : null;
type Snapshot = ReturnType<typeof snapshot>;

// A row of state 0 (a new card) so a mark has a place.
async function ensureRow(user: Identity, page: Page, rowId: string, sub: string) {
  await run(
    `INSERT INTO card_states(user_id,workspace_id,page_id,row_id,sub,state,step,due,due_day,stability,difficulty,reps,lapses,last_review,suspended,updated_at)
     VALUES(?,?,?,?,?,0,0,0,NULL,0,0,0,0,0,0,?) ON CONFLICT(user_id,row_id,sub) DO NOTHING`,
    user.id,
    page.workspace_id,
    page.id,
    rowId,
    sub,
    Date.now(),
  );
}
// A new card without any mark needs no row ("no row = new").
const tidy = async (userId: string, rowId: string, sub: string) => await run(`DELETE FROM card_states WHERE user_id=? AND row_id=? AND sub=? AND state=0 AND NOT ${MARKED}`, userId, rowId, sub);
async function setMark(user: Identity, page: Page, rowId: string, sub: string, column: "suspended" | "buried_day" | "flag" | "leech", value: number | string | null) {
  await ensureRow(user, page, rowId, sub);
  await run(`UPDATE card_states SET ${column}=?,version=version+1,updated_at=? WHERE user_id=? AND row_id=? AND sub=?`, value, Date.now(), user.id, rowId, sub);
  await tidy(user.id, rowId, sub);
}
async function logEvent(user: Identity, page: Page, rowId: string, sub: string, batch: string, kind: string, value: unknown, before: Snapshot, day: string) {
  await run(
    "INSERT INTO card_events(id,user_id,workspace_id,page_id,row_id,sub,batch,kind,value,before,at,day) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    randomUUID(),
    user.id,
    page.workspace_id,
    page.id,
    rowId,
    sub,
    batch,
    kind,
    value === undefined || value === null ? null : typeof value === "string" ? value : JSON.stringify(value),
    JSON.stringify(before),
    Date.now(),
    day,
  );
}

// ---- The list ----

const listInput = z.object({
  pageId: uuid,
  viewId: z.string().max(100).optional(),
  zone: zoneInput,
  // A search by text and learning state (#814, lib/study-search.ts).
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
type StudyDeck = Awaited<ReturnType<typeof deckOf>>;
// The cards of the deck (or view) the person may study – suspended ones
// too – with their front and back as plain text, their tags and the
// person's own state as the card list and the search see it (#811, #814).
// `text: false` leaves out the content (custom sessions that need none).
export async function listedCards(
  user: Identity,
  deck: StudyDeck,
  settings: NonNullable<StudyDeck["settings"]>,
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
    const derived = options.text === false ? null : await cardsOfRows(settings, deck.fields, await rowsOf(deck.page.id, [...new Set(part.map((c) => c.rowId))]), deck.reader);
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
// `query` only the cards the search finds (lib/study-search.ts).
export async function studyCards(user: Identity, raw: unknown) {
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
    ...(query ? { query: input.query!.trim() } : {}),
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
export async function studyCardAction(user: Identity, raw: unknown) {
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
  const known = new Set(cards.map((c) => `${c.rowId}\u0000${c.sub}`));
  const wanted = [...new Map(input.cards.map((c) => [`${c.rowId}\u0000${c.sub}`, c])).values()];
  if (wanted.some((c) => !known.has(`${c.rowId}\u0000${c.sub}`))) throw new HttpError(404, "Karte nicht gefunden.");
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
      value: unknown = null;
    switch (input.op) {
      case "suspend":
      case "unsuspend": {
        const on = input.op === "suspend" ? 1 : 0;
        if (Number(before?.suspended || 0) === on) {
          skipped++;
          continue;
        }
        await setMark(user, deck.page, c.rowId, c.sub, "suspended", on);
        break;
      }
      case "bury":
      case "unbury": {
        const on = input.op === "bury";
        if (isBuried(before?.buried_day, today.day) === on) {
          skipped++;
          continue;
        }
        await setMark(user, deck.page, c.rowId, c.sub, "buried_day", on ? today.day : null);
        value = on ? today.day : null;
        break;
      }
      case "flag": {
        if (Number(before?.flag || 0) === input.flag) {
          skipped++;
          continue;
        }
        await setMark(user, deck.page, c.rowId, c.sub, "flag", input.flag!);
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
  const overview = await studyQueue(user, {
    pageId: input.pageId,
    viewId: input.viewId,
    zone: input.zone,
    limit: 0,
  });
  return {
    ...overview,
    action: { id: changed ? batch : null, op: input.op, changed, skipped },
  };
}

// ---- Leeches ----

// After a lapse: a leech by the options' rule – marked, and suspended with
// the action "suspend". Logged with the rating's id (undone with it).
export async function markLeech(user: Identity, page: Page, rowId: string, sub: string, lapses: number, options: DeckOptions, reviewId: string, day: string) {
  if (!isLeech(lapses, options.leechThreshold)) return null;
  const before = await stateOf(user.id, rowId, sub);
  if (!before) return null;
  const suspend = options.leechAction === "suspend";
  await run(`UPDATE card_states SET leech=1${suspend ? ",suspended=1" : ""},version=version+1,updated_at=? WHERE user_id=? AND row_id=? AND sub=?`, Date.now(), user.id, rowId, sub);
  await logEvent(user, page, rowId, sub, reviewId, "leech", options.leechAction, snapshot(before), day);
  return { action: options.leechAction, suspended: suspend };
}
export async function undoLeech(user: Identity, reviewId: string) {
  for (const e of await all<{
    id: string;
    row_id: string;
    sub: string;
    before: string;
  }>("SELECT id,row_id,sub,before FROM card_events WHERE user_id=? AND batch=? AND kind='leech' AND undone_at IS NULL", user.id, reviewId)) {
    const before = JSON.parse(e.before || "null") as Snapshot;
    await run("UPDATE card_states SET leech=?,suspended=?,updated_at=? WHERE user_id=? AND row_id=? AND sub=?", before?.leech ?? 0, before?.suspended ?? 0, Date.now(), user.id, e.row_id, e.sub);
    await tidy(user.id, e.row_id, e.sub);
    await run("UPDATE card_events SET undone_at=? WHERE id=?", Date.now(), e.id);
  }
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
export async function studyCardUndo(user: Identity, raw: unknown) {
  const input = undoInput.parse(raw);
  const events = await all<EventRow>("SELECT id,page_id,row_id,sub,kind,value,before,at,undone_at FROM card_events WHERE user_id=? AND batch=? AND kind<>'leech'", user.id, input.id);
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
    const before = JSON.parse(e.before || "null") as Snapshot;
    await run("UPDATE card_events SET undone_at=? WHERE id=?", now, e.id);
    cards.push({ rowId: e.row_id, sub: e.sub });
    if (e.kind === "suspend" || e.kind === "unsuspend") await setMark(user, deck.page, e.row_id, e.sub, "suspended", before?.suspended ?? 0);
    else if (e.kind === "bury" || e.kind === "unbury") await setMark(user, deck.page, e.row_id, e.sub, "buried_day", before?.buried_day ?? null);
    else if (e.kind === "flag") await setMark(user, deck.page, e.row_id, e.sub, "flag", before?.flag ?? 0);
    else {
      // reset, due: nothing since – the state before; else the fold.
      await stateOf(user.id, e.row_id, e.sub);
      const later =
        (await one("SELECT 1 FROM review_log WHERE user_id=? AND row_id=? AND sub=? AND undone_at IS NULL AND reviewed_at>?", user.id, e.row_id, e.sub, Number(e.at))) ||
        (await one("SELECT 1 FROM card_events WHERE user_id=? AND row_id=? AND sub=? AND kind IN ('reset','due') AND undone_at IS NULL AND at>?", user.id, e.row_id, e.sub, Number(e.at)));
      let memory: Memory | null;
      if (!later && before) memory = before.state ? memoryOf(before) : null;
      else if (!later) memory = null;
      else {
        const history = (
          await all<{
            id: string;
            rating: number;
            reviewed_at: number;
            zone: string;
            due: number | null;
          }>("SELECT id,rating,reviewed_at,zone,due FROM review_log WHERE user_id=? AND row_id=? AND sub=? AND undone_at IS NULL", user.id, e.row_id, e.sub)
        ).map((l) => ({
          id: l.id,
          rating: Number(l.rating) as StudyRating,
          reviewedAt: Number(l.reviewed_at),
          zone: l.zone,
          due: l.due == null ? null : Number(l.due),
        }));
        memory = foldCard(fsrsCardId(e.row_id, e.sub), history, await foldEvents(user.id, e.row_id, e.sub), await cardParams(deck.page.id, settings, mine, e.row_id, e.sub), clock.dayStart);
      }
      await storeState(user, deck.page, e.row_id, e.sub, memory);
    }
  }
  const overview = await studyQueue(user, {
    pageId: input.pageId,
    viewId: input.viewId,
    zone: input.zone,
    limit: 0,
  });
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
export async function studyCardInfo(user: Identity, raw: unknown) {
  const input = infoInput.parse(raw);
  if (!allow(`study-cards:${user.id}`, 60, 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  await requireCard(user, deck, settings, input.rowId, input.sub);
  const clock = await zoneFor(user, input.zone);
  const now = Date.now();
  const today = studyClock(now, clock.zone, clock.dayStart);
  const [card] = (await cardsOfRows(settings, deck.fields, await rowsOf(deck.page.id, [input.rowId]), deck.reader)).get(input.rowId)?.filter((d) => d.sub === input.sub) ?? [];
  const state = await one<StateRow>(`SELECT ${COLUMNS} FROM card_states WHERE user_id=? AND row_id=? AND sub=?`, user.id, input.rowId, input.sub);
  const memory = state ? memoryOf(state) : null;
  const added = await one<{ created_at: number }>("SELECT created_at FROM study_cards WHERE page_id=? AND row_id=? AND sub=?", deck.page.id, input.rowId, input.sub);
  const mine = await effective(user, deck.page.id, settings, today.day);
  const reviews = await all<{
    id: string;
    rating: number;
    state_before: number;
    reviewed_at: number;
    day: string;
    scheduled_days: number;
    stability: number;
    difficulty: number;
    duration_ms: number | null;
    source: string;
  }>(
    `SELECT id,rating,state_before,reviewed_at,day,scheduled_days,stability,difficulty,duration_ms,source FROM review_log WHERE user_id=? AND row_id=? AND sub=? AND undone_at IS NULL ORDER BY reviewed_at DESC,id DESC LIMIT ${MAX_INFO_REVIEWS}`,
    user.id,
    input.rowId,
    input.sub,
  );
  const events = await all<{ kind: string; value: string | null; at: number }>(
    "SELECT kind,value,at FROM card_events WHERE user_id=? AND row_id=? AND sub=? AND undone_at IS NULL ORDER BY at DESC LIMIT 200",
    user.id,
    input.rowId,
    input.sub,
  );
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
