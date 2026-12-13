// What a person sees of a deck (docs/specs/flashcards.md §4, §10.4): the
// overview with counts, limits and settings, the next cards with their
// content, and the deck's offline copy.
// - The content of a card is derived again from its record each time it is
//   shown; a choice card's wrong options come from the backs of other cards
//   the person may study.
// - Reading the deck is enough; only the person's own state is read.
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { reviewLogTable } from "@/modules/platform/db-schema/review-log";
import { HttpError } from "@/modules/platform/http-error";
import { cleanHtml } from "@/modules/document-model/document-server";
import { effectiveFilterGroup, filterCount } from "@/modules/database-model/database-filters";
import { allow } from "@/modules/platform/action-limits";
import { studyClock } from "./study-day";
import { buildQueue, cardKey, seededRank, sessionOrder, type QueueCard } from "./study-queue";
import { MAX_CHOICES, foldChoice, hasHandwriting, sideIsEmpty, sidePlain, typedAnswer, type CardSide, type DerivedCard, type ShownCard, type ShownSide } from "./study-content";
import { clozeHtml } from "./study-cloze";
import type { StudySettings } from "@/modules/shared/study-schema";
import { isBuried } from "./study-actions";
import { groupOf, optimizerNote, subdeckValue } from "./study-params";
import type { Identity, Page, Row, View } from "@/modules/shared/types";
import { withInkPictures } from "@/modules/notebooks/ink-pictures";
import { mapAsync } from "@/modules/shared/each-async";
import { cardsOfRows, deckOf, drainStudyCards, rowsOf, studyable, type Deck, type StudyableCard } from "./study-deck";
import { effective, zoneFor, zoneInput } from "./study-personal";
import { studyStreak } from "./study-state";

const uuid = z.string().uuid();
const MAX_BATCH = 50;
// The reads of a session (the queue, the offline copy, custom study) share
// one limit per person.
export function allowSessionRead(user: Identity) {
  if (!allow(`study-queue:${user.id}`, 120, 60_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
}

async function todayOf(userId: string, pageId: string, day: string) {
  const logs = await orm
    .select({ row_id: reviewLogTable.row_id, state_before: reviewLogTable.state_before })
    .from(reviewLogTable)
    .where(and(eq(reviewLogTable.user_id, userId), eq(reviewLogTable.page_id, pageId), eq(reviewLogTable.day, day), isNull(reviewLogTable.undone_at)));
  return {
    done: { new: logs.filter((l) => Number(l.state_before) === 0).length, review: logs.filter((l) => Number(l.state_before) === 2).length, all: logs.length },
    studiedRows: new Set(logs.map((l) => l.row_id)),
  };
}
// The content of cards to show: derived again from the records now.
// - cloze: the side with the clozes twice – with card N's gaps hidden (the
//   front) and with their answers marked (the back); text sides carry the
//   number for the client (modules/study/ui/cloze.tsx), document sides are
//   rewritten here and cleaned again. The other side comes along: the
//   front as context above, a back as a note after revealing.
// - typed: the expected answer as text.
// - choice: the right option first (the client shuffles them with the
//   review's id as seed, stable while the card is shown) and wrong ones –
//   the record's own, filled up from the backs of other cards of `pool`:
//   only cards this person may study (readable records, the view's
//   filters, no hidden properties – §17.9), never others'.
const clean = (side: CardSide | undefined): CardSide | undefined => (side && "html" in side ? { html: cleanHtml(side.html) } : side);
// Handwriting on a card (#812): the drawing blocks of the record's document
// as pictures, drawn here from the record's own ink (modules/notebooks/ink-pictures.ts) –
// read-only, the same in focus mode, offline copies and public links.
const INK_SIDES = ["front", "back", "hint", "extra", "context", "note"] as const;
export async function withCardInk<T extends Pick<ShownCard, "rowId" | (typeof INK_SIDES)[number]>>(card: T, page: Pick<Page, "id" | "kind" | "title">): Promise<T> {
  let out = card;
  for (const key of INK_SIDES) {
    const side = card[key];
    if (side && "html" in side && side.html.includes("data-ink-block"))
      out = { ...out, [key]: { html: await withInkPictures(side.html, page, { row: card.rowId, strict: true }) } };
  }
  return out;
}
const POOL_ROWS = 80;
const WRONG_OPTIONS = 3;
export type Candidate = { rowId: string; text: string; key: string; tags: string[] };
// The records whose backs may fill a choice card's options: at most 80 of
// the pool, picked at random but the same all day.
export const poolRows = (rowIds: Iterable<string>, day: string) =>
  [...new Set(rowIds)].sort((a, b) => seededRank(day, a) - seededRank(day, b)).slice(0, POOL_ROWS);
async function distractorPool(deck: Deck, settings: StudySettings, pool: QueueCard[], day: string): Promise<Candidate[]> {
  const ids = poolRows(pool.map((c) => c.rowId), day);
  if (!ids.length) return [];
  return choiceCandidates(await cardsOfRows(settings, deck.fields, await rowsOf(deck.page.id, ids)));
}
// The backs of the records' first cards as options (pure).
export function choiceCandidates(derived: Map<string, DerivedCard[]>): Candidate[] {
  const out: Candidate[] = [];
  for (const [rowId, cards] of derived) {
    const card = cards.find((c) => c.sub === "" && c.kind !== "cloze" && !hasHandwriting(c.back));
    const text = card ? sidePlain(card.back).replace(/\s+/g, " ").slice(0, 300) : "";
    if (text) out.push({ rowId, text, key: foldChoice(text), tags: card?.tags || [] });
  }
  return out;
}
function choiceOptions(card: DerivedCard, rowId: string, candidates: Candidate[]) {
  const correct = sidePlain(card.back).replace(/\s+/g, " ").slice(0, 300);
  const wrong = [...(card.choices || [])];
  const seen = new Set([foldChoice(correct), ...wrong.map(foldChoice)]);
  if (wrong.length < WRONG_OPTIONS) {
    const length = correct.length;
    const tags = new Set(card.tags || []);
    const ranked = candidates
      .filter((c) => c.rowId !== rowId && !seen.has(c.key))
      .map((c) => ({ c, score: (c.tags.some((t) => tags.has(t)) ? 2 : 0) + 1 - Math.abs(c.text.length - length) / Math.max(c.text.length, length, 1) }))
      .sort((a, b) => b.score - a.score || seededRank(rowId, a.c.rowId) - seededRank(rowId, b.c.rowId));
    for (const { c } of ranked) {
      if (wrong.length >= WRONG_OPTIONS) break;
      if (seen.has(c.key)) continue;
      seen.add(c.key);
      wrong.push(c.text);
    }
  }
  return { options: [correct, ...wrong.slice(0, MAX_CHOICES - 1)], correct: 0 };
}
// Also for the cards of a public link (modules/publishing/shared-study.ts).
export function present(card: DerivedCard, c: Pick<QueueCard, "rowId" | "sub" | "memory">, candidates: Candidate[]): ShownCard {
  const base = { rowId: c.rowId, sub: c.sub, kind: card.kind, memory: c.memory, ...(!!card.hint && { hint: clean(card.hint) }), ...(!!card.extra && { extra: clean(card.extra) }) };
  if (card.cloze) {
    const { n, on } = card.cloze;
    const side = on === "front" ? card.front : card.back,
      other = on === "front" ? card.back : card.front;
    const view = (reveal: boolean): ShownSide => ("html" in side ? { html: cleanHtml(clozeHtml(side.html, n, reveal)) } : { ...side, cloze: { n, reveal } });
    const rest = sideIsEmpty(other) ? undefined : clean(other);
    return { ...base, front: view(false), back: view(true), ...(!!rest && (on === "back" ? { context: rest } : { note: rest })) };
  }
  if (card.occlusion) {
    // The picture is the card; the record's sides come with it – the front
    // above, the back after revealing – and the back itself is the labels
    // of the masks asked.
    const { masks, target } = card.occlusion;
    const labels = [...new Set(masks.filter((m) => target.includes(m.id) && m.label).map((m) => m.label!))];
    return {
      ...base,
      front: { text: "" },
      back: { text: labels.join(" · ") },
      ...(!sideIsEmpty(card.front) && { context: clean(card.front) }),
      ...(!sideIsEmpty(card.back) && { note: clean(card.back) }),
      occlusion: card.occlusion,
    };
  }
  const shown: ShownCard = { ...base, front: clean(card.front)!, back: clean(card.back)! };
  if (card.kind === "typed") return { ...shown, typed: { answer: typedAnswer(card.back) } };
  if (card.kind === "choice") {
    const choice = choiceOptions(card, c.rowId, candidates);
    // Fewer than two options: the card is asked like a basic one.
    return choice.options.length > 1 ? { ...shown, choice } : shown;
  }
  return shown;
}
// `groups`: the person's weights of parts of the deck – a card in one
// carries its weights (the buttons' intervals, the offline copy).
type SessionCard = QueueCard & Partial<Pick<StudyableCard, "flag" | "leech">>;
export async function contentOf(deck: Deck, settings: StudySettings, cards: SessionCard[], pool: QueueCard[], day: string, groups?: ReadonlyMap<string, number[]>): Promise<ShownCard[]> {
  const rows = await rowsOf(deck.page.id, [...new Set(cards.map((c) => c.rowId))]);
  const cellsOf = new Map(rows.map((r) => [r.id, r.cells]));
  const derived = await cardsOfRows(settings, deck.fields, rows);
  const needsPool = cards.some((c) => {
    const card = derived.get(c.rowId)?.find((d) => d.sub === c.sub);
    return card?.kind === "choice" && (card.choices?.length || 0) < WRONG_OPTIONS;
  });
  const candidates = needsPool ? await distractorPool(deck, settings, pool, day) : [];
  const shownCards = cards.flatMap((c) => {
    const card = derived.get(c.rowId)?.find((d) => d.sub === c.sub);
    if (!card) return [];
    // The person's flag and leech mark (#811) come with the card.
    const shown: ShownCard = { ...present(card, c, candidates), ...(!!c.flag && { flag: c.flag }), ...(c.leech && { leech: true }) };
    if (!groups?.size) return [shown];
    let cells: Row["cells"] = {};
    try {
      cells = JSON.parse(cellsOf.get(c.rowId) || "{}");
    } catch (error) {
      // No cells: no sub-deck.
      console.warn("study: unreadable cells of record", c.rowId, error);
    }
    const group = groupOf(groups, { kind: card.kind, subdeck: subdeckValue(cells, settings.subdeck?.field) });
    return [group ? { ...shown, weights: groups.get(group)!, group } : shown];
  });
  return await mapAsync(shownCards, (card) => withCardInk(card, deck.page));
}
const queueInput = z.object({
  pageId: uuid,
  viewId: z.string().max(100).optional(),
  zone: zoneInput,
  limit: z.number().int().min(0).max(MAX_BATCH).optional(),
  // "Früher zeigen": learning cards due later today come now.
  ahead: z.boolean().optional(),
});
// The deck's state for the person: counts, limits, settings and the next
// cards with their content (up to 50; 0 for the overview only).
export async function studyQueue(user: Identity, raw: Parameters<typeof queueInput.parse>[0]) {
  const input = queueInput.parse(raw);
  allowSessionRead(user);
  return await queueOf(user, input);
}
// The overview a command that changed the person's state answers with
// (a rating, an undo, settings, card actions): not counted as a read.
export const overviewOf = async (user: Identity, input: { pageId: string; viewId?: string; zone?: string }) => await queueOf(user, { ...input, limit: 0 });
async function queueOf(user: Identity, input: z.infer<typeof queueInput>) {
  const deck = await deckOf(user, input.pageId);
  const now = Date.now();
  const clock = await zoneFor(user, input.zone);
  const today = studyClock(now, clock.zone, clock.dayStart);
  const base = { pageId: deck.page.id, title: deck.page.title, userId: user.id, zone: clock.zone, dayStart: clock.dayStart, day: today.day, dayEnd: today.end, now };
  await drainStudyCards(deck.page.id);
  if (!deck.settings) return { ...base, configured: false as const };
  const settings = deck.settings;
  const mine = await effective(user, deck.page.id, settings, today.day);
  const { cards: withSuspended, blocked } = await studyable(user, deck, settings, input.viewId, true);
  const cards = withSuspended.filter((c) => !c.suspended);
  const { done, studiedRows } = await todayOf(user.id, deck.page.id, today.day);
  const view = input.viewId ? deck.views.find((v) => v.id === input.viewId)?.study : undefined;
  const queue = buildQueue({
    // Cards buried today wait for the next study day (#811).
    cards: cards.filter((c) => !isBuried(c.buried, today.day)),
    now,
    day: today.day,
    dayEnd: today.end,
    done,
    limits: mine.limits,
    studiedRows,
    bury: { new: mine.options.buryNew, review: mine.options.buryReviews },
    view,
    ...(input.ahead && { learnAhead: Math.max(0, today.end - now) }),
  });
  const batch = sessionOrder(queue, view?.mixNew).slice(0, input.limit ?? MAX_BATCH);
  const states = { new: 0, learning: 0, review: 0, suspended: 0, buried: 0 };
  for (const c of cards) {
    states[!c.memory ? "new" : c.memory.state === 2 ? "review" : "learning"]++;
    if (isBuried(c.buried, today.day)) states.buried++;
  }
  states.suspended = withSuspended.length - cards.length;
  return {
    ...base,
    configured: true as const,
    blocked,
    settings,
    params: mine.params,
    model: mine.model,
    // The overview only: the note "Parameter optimieren" (§23).
    ...(input.limit === 0 && { optimizer: await optimizerNote(user.id, deck.page.id, mine.model, now) }),
    limits: mine.limits,
    prefs: mine.prefs,
    deckDefaults: mine.deck,
    // The deck options that apply to the person (#811).
    options: mine.options,
    done,
    counts: queue.counts,
    nextDue: queue.nextDue,
    total: cards.length,
    states,
    // Tomorrow's reviews (the summary's "Morgen fällig").
    tomorrow: cards.filter((c) => c.memory && c.memory.due >= today.end && c.memory.due < today.end + 86_400_000).length,
    cards: batch.length ? await contentOf(deck, settings, batch, cards, today.day, mine.groups) : [],
    // A session's batch with nothing left: the summary shows the streak.
    ...(input.limit !== 0 && !batch.length && { streak: await studyStreak(user, deck.page.workspace_id, today.day) }),
  };
}

// ---- Offline (§10.4) ----

// At most this many cards go into a deck's offline copy: the ones due
// soonest first, then the new ones in the order added.
const OFFLINE_CARDS = 5000;
const offlineInput = z.object({ pageId: uuid, zone: zoneInput });
// A deck for studying without a connection (GET /api/pages/{id}/study
// ?offline=1, stored by the offline copy for decks studied in the last 14
// days – modules/offline/offline-plan.ts): every card the person may study with its
// content and own state, today's ratings, the limits (today's and those
// of any other day), the parameters, and per study view with filters the
// records it selects. The device builds its queue from it with the same
// functions (modules/study/study-queue.ts, modules/study/fsrs – modules/study/study-offline.ts).
export async function studyOffline(user: Identity, raw: Parameters<typeof offlineInput.parse>[0]) {
  const input = offlineInput.parse(raw);
  allowSessionRead(user);
  const deck = await deckOf(user, input.pageId);
  const now = Date.now();
  const clock = await zoneFor(user, input.zone);
  const today = studyClock(now, clock.zone, clock.dayStart);
  const base = { pageId: deck.page.id, title: deck.page.title, userId: user.id, zone: clock.zone, dayStart: clock.dayStart, day: today.day, dayEnd: today.end, now, offline: true as const };
  await drainStudyCards(deck.page.id);
  if (!deck.settings) return { ...base, configured: false as const };
  const settings = deck.settings;
  const mine = await effective(user, deck.page.id, settings, today.day);
  const { cards, blocked } = await studyable(user, deck, settings);
  const { done, studiedRows } = await todayOf(user.id, deck.page.id, today.day);
  const views: Record<string, { rows?: string[]; study?: View["study"] }> = {};
  for (const view of deck.views.filter((v) => v.type === "study")) {
    const group = effectiveFilterGroup(view);
    views[view.id] = {
      ...(!!view.study && { study: view.study }),
      ...(!!group && filterCount(group) > 0 && { rows: [...new Set((await studyable(user, deck, settings, view.id)).cards.map((c) => c.rowId))] }),
    };
  }
  const kept = [...cards]
    .sort((a, b) => (a.memory ? a.memory.due : Infinity) - (b.memory ? b.memory.due : Infinity) || a.position - b.position || (a.rowId < b.rowId ? -1 : a.rowId > b.rowId ? 1 : 0))
    .slice(0, OFFLINE_CARDS);
  // Cards buried today or later carry that day: the device leaves them out
  // while it lasts (modules/study/study-offline.ts).
  const buried = new Map(kept.filter((c) => isBuried(c.buried, today.day)).map((c) => [cardKey(c.rowId, c.sub), c.buried!]));
  return {
    ...base,
    configured: true as const,
    blocked,
    settings,
    params: mine.params,
    model: mine.model,
    limits: mine.limits,
    // The limits of a later study day (without today's "Heute mehr lernen").
    baseLimits: mine.baseLimits,
    prefs: mine.prefs,
    deckDefaults: mine.deck,
    options: mine.options,
    done,
    studiedRows: [...studiedRows],
    views,
    total: cards.length,
    truncated: kept.length < cards.length,
    cards: kept.length
      ? (await contentOf(deck, settings, kept, cards, today.day, mine.groups)).map((c) => {
          const day = buried.get(cardKey(c.rowId, c.sub));
          return day ? { ...c, buried: day } : c;
        })
      : [],
  };
}
