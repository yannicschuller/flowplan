// Custom study sessions (#814, docs/specs/flashcards.md §6.7): a session
// beside the day's queue, as Anki's "Custom study".
// - forgotten: cards rated "Again" in the last N days.
// - ahead: cards in review due in the next N days (not due yet).
// - preview: new cards (beyond today's limit), in the order added.
// - cram: any cards a search selects (lib/study-search.ts), e.g. by tag or
//   state.
// Whether ratings reschedule:
// - preview and cram NEVER do: the session is practice – nothing goes to
//   the server, the FSRS state (card_states) and the log (review_log) stay
//   untouched, today's limits too. The server answers `reschedule: false`
//   whatever was asked.
// - forgotten and ahead do by default, as in Anki: each rating is an
//   ordinary review (study.review) – FSRS takes the real time since the
//   last review into account, so reviewing early grows the interval less –
//   and counts toward today's reviews. Either can be switched to practice.
// Practice (no rescheduling): Again and Hard bring the card back after a
// few others, Good and Easy finish it for this session. Pure and
// client-safe (tests/study-custom.test.ts).
import { asksForSuspended, matchesCardQuery, parseCardQuery, type SearchableCard } from "./study-search";
import { seededRank } from "./study-queue";

export const CUSTOM_MODES = ["forgotten", "ahead", "preview", "cram"] as const;
export type CustomMode = (typeof CUSTOM_MODES)[number];
export const CUSTOM_LIMITS = { days: { min: 1, max: 365, default: { forgotten: 1, ahead: 1 } }, cards: { min: 1, max: 200, default: 50 } } as const;
// Modes whose ratings may reschedule (on request; on by default).
export const MAY_RESCHEDULE: ReadonlySet<CustomMode> = new Set(["forgotten", "ahead"]);
export const reschedules = (mode: CustomMode, requested?: boolean) => MAY_RESCHEDULE.has(mode) && requested !== false;

export type CustomCandidate = SearchableCard & {
  rowId: string;
  sub: string;
  position: number;
  // The study day a card in review is due on.
  dueDay: string | null;
};
export type CustomInput = {
  mode: CustomMode;
  // forgotten: the last N days; ahead: the next N days.
  days: number;
  limit: number;
  // cram: the search.
  query?: string;
  // forgotten: the cards rated Again in those days (row \0 sub).
  forgotten?: ReadonlySet<string>;
  // For a random order that is the same all day.
  day: string;
};
export const cardKey = (c: { rowId: string; sub: string }) => `${c.rowId}\u0000${c.sub}`;

// The cards of a custom session, in the order they come.
export function selectCustom<T extends CustomCandidate>(cards: T[], input: CustomInput): T[] {
  const limit = Math.max(0, Math.min(CUSTOM_LIMITS.cards.max, Math.floor(input.limit)));
  const days = Math.max(CUSTOM_LIMITS.days.min, Math.min(CUSTOM_LIMITS.days.max, Math.floor(input.days)));
  const byPosition = (a: T, b: T) => a.position - b.position || (a.rowId < b.rowId ? -1 : a.rowId > b.rowId ? 1 : 0) || (a.sub < b.sub ? -1 : a.sub > b.sub ? 1 : 0);
  const active = (c: T) => !c.suspended && !c.buried;
  let out: T[];
  switch (input.mode) {
    case "forgotten":
      out = cards.filter((c) => active(c) && c.state !== "new" && input.forgotten?.has(cardKey(c))).sort((a, b) => (a.dueIn ?? 0) - (b.dueIn ?? 0) || byPosition(a, b));
      break;
    case "ahead":
      // Due after today, within the next `days` days; soonest first.
      out = cards.filter((c) => active(c) && c.state === "review" && c.dueIn !== null && c.dueIn > 0 && c.dueIn <= days).sort((a, b) => (a.dueIn ?? 0) - (b.dueIn ?? 0) || byPosition(a, b));
      break;
    case "preview":
      out = cards.filter((c) => active(c) && c.state === "new").sort(byPosition);
      break;
    case "cram": {
      const query = parseCardQuery(input.query || "");
      // Suspended cards only when the search asks for them; buried ones
      // are fine to practise (nothing is rescheduled).
      const withSuspended = asksForSuspended(query);
      const seed = `${input.day}\u0000${input.query || ""}`;
      out = cards.filter((c) => (withSuspended || !c.suspended) && matchesCardQuery(c, query)).sort((a, b) => seededRank(seed, cardKey(a)) - seededRank(seed, cardKey(b)));
      break;
    }
  }
  return out.slice(0, limit);
}

// ---- The session's queue ----

// How many other cards come before a card rated Again (or Hard) returns.
export const PRACTICE_GAP = { again: 3, hard: 6 } as const;
export type SessionQueue<C> = { queue: C[]; done: number; total: number };
export const sessionStart = <C>(cards: C[]): SessionQueue<C> => ({ queue: [...cards], done: 0, total: cards.length });
// The queue after rating the card `key`:
// - practice (`reschedule` false): Again and Hard put the card back further
//   on, Good and Easy take it out. The card (and its memory) is kept as it
//   is – practice never computes a new state.
// - rescheduled: Again puts it back (with the memory the server answered,
//   `updated`: now relearning, as Anki's filtered decks do); every other
//   rating takes it out – FSRS has scheduled it.
export function sessionRate<C>(state: SessionQueue<C>, key: string, keyOf: (card: C) => string, rating: 1 | 2 | 3 | 4, options: { reschedule: boolean; updated?: C }): SessionQueue<C> {
  const index = state.queue.findIndex((c) => keyOf(c) === key);
  if (index < 0) return state;
  const card = options.updated ?? state.queue[index];
  const rest = [...state.queue.slice(0, index), ...state.queue.slice(index + 1)];
  const back = rating === 1 || (rating === 2 && !options.reschedule);
  if (!back) return { queue: rest, done: state.done + 1, total: state.total };
  const at = Math.min(index + (rating === 1 ? PRACTICE_GAP.again : PRACTICE_GAP.hard), rest.length);
  return { queue: [...rest.slice(0, at), card, ...rest.slice(at)], done: state.done, total: state.total };
}
