// Card actions of flashcards (#811, docs/specs/flashcards.md §6.6): what a
// person may do with a card besides rating it – suspend, bury until the
// next study day, flag, reset ("forget"), set its due date – and leeches.
// Pure and client-safe: the server (lib/study-cards.ts) and the focus mode
// (components/study/focus-core.tsx) share them.
// - All of it is the person's own learning state (card_states), never the
//   record: reading the deck is enough.
// - A reset and a due date are part of the card's fold (foldCard): replaying
//   its log (undo, an older rating arriving from a device that studied
//   offline) keeps them in their place in time. Suspending, burying, flags
//   and the leech mark are no part of the memory and stay as they are.
import { schedule, type FsrsParams, type LoggedReview, type Memory } from "./fsrs";
import { DEFAULT_DAY_START, addDays, studyDayStart } from "./study-day";
import { keepLoggedDue } from "./fsrs/balance";

// Flags: a colour each, as in Anki (red, orange, green, blue); 0 is none.
export const FLAGS = [1, 2, 3, 4] as const;
export type Flag = 0 | (typeof FLAGS)[number];
export const FLAG_NAMES: Record<(typeof FLAGS)[number], { de: string; en: string }> = {
  1: { de: "Rot", en: "Red" },
  2: { de: "Orange", en: "Orange" },
  3: { de: "Grün", en: "Green" },
  4: { de: "Blau", en: "Blue" },
};
export const CARD_OPS = ["suspend", "unsuspend", "bury", "unbury", "flag", "reset", "due"] as const;
export type CardOp = (typeof CARD_OPS)[number];
// Cards in one request; the card list sends more in parts.
export const MAX_CARD_ACTION = 500;

// Anki's rule: a card becomes a leech at `threshold` lapses and again every
// half threshold (rounded up) after; 0 switches leeches off.
export function isLeech(lapses: number, threshold: number) {
  if (!threshold || lapses < threshold) return false;
  return (lapses - threshold) % Math.max(1, Math.ceil(threshold / 2)) === 0;
}

// A card buried on `buriedDay` waits while that study day lasts.
export const isBuried = (buriedDay: string | null | undefined, today: string) => !!buriedDay && buriedDay >= today;

// "In N days" or a date: the study day a card is due on (today counts as 0).
export function dueDayOf(input: { days: number } | { date: string }, today: string) {
  return "date" in input ? input.date : addDays(today, input.days);
}
// A card with a memory due on `day`: a card in review there, its stability
// and difficulty kept (learning cards graduate, as in Anki).
export function withDueDay(memory: Memory, day: string, clock: { zone: string; dayStart?: number }): Memory {
  return {
    ...memory,
    state: 2,
    step: 0,
    dueDay: day,
    due: studyDayStart(day, clock.zone, clock.dayStart ?? DEFAULT_DAY_START),
  };
}

// A manual change that is part of the card's fold.
export type FoldEvent = {
  id: string;
  kind: "reset" | "due";
  at: number;
  day?: string;
  zone?: string;
};
// The state of a card from its log and its resets and due dates, in the
// order of time (a review before a change at the same instant).
export function foldCard(cardId: string, reviews: LoggedReview[], events: FoldEvent[], params: FsrsParams, dayStart = DEFAULT_DAY_START): Memory | null {
  type Item = {
    at: number;
    id: string;
    order: number;
    review?: LoggedReview;
    event?: FoldEvent;
  };
  const items: Item[] = [
    ...reviews.map((r) => ({
      at: r.reviewedAt,
      id: r.id,
      order: 0,
      review: r,
    })),
    ...events.map((e) => ({ at: e.at, id: e.id, order: 1, event: e })),
  ].sort((a, b) => a.at - b.at || a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let memory: Memory | null = null;
  for (const item of items) {
    if (item.review)
      memory = keepLoggedDue(
        schedule(memory, item.review.rating, item.review.reviewedAt, params, { zone: item.review.zone, dayStart }, cardId).memory,
        item.review.due,
        item.review.zone,
        dayStart,
      );
    else if (item.event?.kind === "reset") memory = null;
    else if (item.event?.kind === "due" && memory && item.event.day)
      memory = withDueDay(memory, item.event.day, {
        zone: item.event.zone || "UTC",
        dayStart,
      });
  }
  return memory;
}
