// Searching cards by their learning state (#814, docs/specs/flashcards.md
// §6.7): a small query language in the spirit of Anki's search, used by
// the card list (modules/study/ui/card-list.tsx), study.cards `query` and
// the custom study session "Pauken" (modules/study/study-custom.ts). Pure and
// client-safe (tests/study-search.test.ts).
//
// Terms are separated by spaces and must all match (AND); a leading "-"
// negates a term; "…" keeps spaces in a phrase.
// - a word or phrase: in the card's front or back (any letter case)
// - is:new | learn | learning | review | relearn | due | suspended |
//   buried | flagged | leech
// - flag:0–4 (0 = no flag; red, orange, green, blue)
// - tag:name (any letter case; "tag:bio*" a prefix, "tag:none" untagged)
// - type:basic | cloze | typed | choice | occlusion
// - prop:<name><op><number> with the operators = != < <= > >= and the
//   names due (days until due; 0 today, negative overdue), ivl (interval
//   in days), lapses, reps, s (stability in days), d (difficulty 1–10)
// German words are understood too (ist:, markierung:, schlagwort:, typ:,
// eig:, and the states neu, lernen, wiederholung, fällig, ausgesetzt,
// zurückgestellt, markiert, lernbremse).
// A term that is not understood is searched as text, so nothing is lost.
import { isOneOf } from "@/modules/shared/is-one-of";
import { cardTypes } from "@/modules/shared/study-schema";

type CardStateName = "new" | "learning" | "review" | "relearning";
// What a query looks at: the card list's row (study.cards).
export type SearchableCard = {
  front: string;
  back: string;
  kind: string;
  state: CardStateName;
  // Days until due from today (0 today, negative overdue); null for a new
  // card. A learning card due today counts 0.
  dueIn: number | null;
  interval: number | null;
  stability: number | null;
  difficulty: number | null;
  reps: number;
  lapses: number;
  suspended: boolean;
  buried: boolean;
  flag: number;
  leech: boolean;
  tags?: string[];
};

const SEARCH_PROPS = ["due", "ivl", "lapses", "reps", "s", "d"] as const;
type SearchProp = (typeof SEARCH_PROPS)[number];
const SEARCH_STATES = ["new", "learning", "review", "relearning", "due", "suspended", "buried", "flagged", "leech"] as const;
type SearchState = (typeof SEARCH_STATES)[number];
const OPERATORS = ["=", "!=", "<", "<=", ">", ">="] as const;
type Op = (typeof OPERATORS)[number];
type SearchTerm =
  | { kind: "text"; text: string; not: boolean }
  | { kind: "is"; state: SearchState; not: boolean }
  | { kind: "flag"; flag: number; not: boolean }
  | { kind: "tag"; tag: string; prefix: boolean; not: boolean }
  | { kind: "type"; type: string; not: boolean }
  | { kind: "prop"; prop: SearchProp; op: Op; value: number; not: boolean };
type CardQuery = { terms: SearchTerm[] };

export const MAX_QUERY = 500;
const MAX_TERMS = 30;

const STATE_WORDS = {
  new: "new",
  neu: "new",
  learn: "learning",
  learning: "learning",
  lernen: "learning",
  lernphase: "learning",
  review: "review",
  wiederholung: "review",
  relearn: "relearning",
  relearning: "relearning",
  due: "due",
  fällig: "due",
  faellig: "due",
  suspended: "suspended",
  ausgesetzt: "suspended",
  buried: "buried",
  zurückgestellt: "buried",
  zurueckgestellt: "buried",
  flagged: "flagged",
  markiert: "flagged",
  leech: "leech",
  lernbremse: "leech",
} satisfies Record<string, SearchState>;
const PROP_WORDS = {
  due: "due",
  fällig: "due",
  faellig: "due",
  ivl: "ivl",
  interval: "ivl",
  intervall: "ivl",
  lapses: "lapses",
  vergessen: "lapses",
  reps: "reps",
  wiederholungen: "reps",
  s: "s",
  stability: "s",
  stabilität: "s",
  d: "d",
  difficulty: "d",
  schwierigkeit: "d",
} satisfies Record<string, SearchProp>;
const KEYS = {
  is: "is",
  ist: "is",
  flag: "flag",
  markierung: "flag",
  tag: "tag",
  schlagwort: "tag",
  type: "type",
  typ: "type",
  card: "type",
  prop: "prop",
  eig: "prop",
} satisfies Record<string, Exclude<SearchTerm["kind"], "text">>;
const lookup = <T>(words: Record<string, T>, key: string): T | undefined => words[key];
const TYPES: ReadonlySet<string> = new Set(cardTypes);

// The query's words: spaces separate, "…" keeps a phrase together (also
// after a key: tag:"two words").
function words(text: string): string[] {
  const out: string[] = [];
  let current = "",
    quoted = false,
    had = false;
  for (const ch of text) {
    if (ch === '"') {
      quoted = !quoted;
      had = true;
      continue;
    }
    if (!quoted && /\s/.test(ch)) {
      if (current || had) out.push(current);
      current = "";
      had = false;
      continue;
    }
    current += ch;
  }
  if (current || had) out.push(current);
  return out.filter((w) => w !== "" && w !== "-");
}

export function parseCardQuery(raw: string): CardQuery {
  const terms: SearchTerm[] = [];
  for (const word of words(String(raw || "").slice(0, MAX_QUERY))) {
    if (terms.length >= MAX_TERMS) break;
    const not = word.startsWith("-") && word.length > 1;
    const body = not ? word.slice(1) : word;
    const colon = body.indexOf(":");
    const key = colon > 0 ? lookup(KEYS, body.slice(0, colon).toLowerCase()) : undefined;
    const value = colon > 0 ? body.slice(colon + 1) : "";
    const term = key ? keyed(key, value, not) : null;
    terms.push(term ?? { kind: "text", text: body.toLocaleLowerCase(), not });
  }
  return { terms };
}
function keyed(key: "is" | "flag" | "tag" | "type" | "prop", value: string, not: boolean): SearchTerm | null {
  const lower = value.toLocaleLowerCase();
  switch (key) {
    case "is": {
      const state = lookup(STATE_WORDS, lower);
      return state ? { kind: "is", state, not } : null;
    }
    case "flag": {
      if (!/^[0-4]$/.test(lower)) return null;
      return { kind: "flag", flag: Number(lower), not };
    }
    case "tag": {
      if (!lower) return null;
      const prefix = lower.endsWith("*");
      return { kind: "tag", tag: prefix ? lower.slice(0, -1) : lower, prefix, not };
    }
    case "type":
      return TYPES.has(lower) ? { kind: "type", type: lower, not } : null;
    case "prop": {
      const m = /^([a-zäöüß]+)(<=|>=|!=|=|<|>)(-?\d+(?:[.,]\d+)?)$/i.exec(lower);
      const prop = m ? lookup(PROP_WORDS, m[1]) : undefined;
      if (!m || !prop || !isOneOf(OPERATORS, m[2])) return null;
      return { kind: "prop", prop, op: m[2], value: Number(m[3].replace(",", ".")), not };
    }
  }
}

const compare = (a: number, op: Op, b: number) => {
  switch (op) {
    case "=":
      return a === b;
    case "!=":
      return a !== b;
    case "<":
      return a < b;
    case "<=":
      return a <= b;
    case ">":
      return a > b;
    case ">=":
      return a >= b;
  }
};
// The value of a property; null when the card has none (a new card has no
// due date, interval, stability or difficulty) – then only != matches.
function propValue(card: SearchableCard, prop: SearchProp): number | null {
  switch (prop) {
    case "due":
      return card.dueIn;
    case "ivl":
      return card.interval;
    case "lapses":
      return card.lapses;
    case "reps":
      return card.reps;
    case "s":
      return card.stability;
    case "d":
      return card.difficulty;
  }
}
function isState(card: SearchableCard, state: SearchState): boolean {
  switch (state) {
    case "new":
      return card.state === "new";
    case "learning":
      return card.state === "learning" || card.state === "relearning";
    case "review":
      return card.state === "review";
    case "relearning":
      return card.state === "relearning";
    case "due":
      return card.state !== "new" && card.dueIn !== null && card.dueIn <= 0 && !card.suspended && !card.buried;
    case "suspended":
      return card.suspended;
    case "buried":
      return card.buried;
    case "flagged":
      return card.flag > 0;
    case "leech":
      return card.leech;
  }
}
function matchesTerm(card: SearchableCard, term: SearchTerm): boolean {
  switch (term.kind) {
    case "text":
      return `${card.front}\n${card.back}`.toLocaleLowerCase().includes(term.text);
    case "is":
      return isState(card, term.state);
    case "flag":
      return card.flag === term.flag;
    case "tag": {
      const tags = (card.tags || []).map((t) => t.toLocaleLowerCase());
      if (term.tag === "none" && !term.prefix) return tags.length === 0;
      return tags.some((t) => (term.prefix ? t.startsWith(term.tag) : t === term.tag));
    }
    case "type":
      return card.kind === term.type;
    case "prop": {
      const value = propValue(card, term.prop);
      if (value === null) return term.op === "!=";
      return compare(value, term.op, term.value);
    }
  }
}
export function matchesCardQuery(card: SearchableCard, query: CardQuery): boolean {
  return query.terms.every((term) => matchesTerm(card, term) !== term.not);
}
// Does the query ask for suspended cards (then a custom session takes
// them, which it otherwise leaves out)?
export const asksForSuspended = (query: CardQuery) => query.terms.some((t) => t.kind === "is" && t.state === "suspended" && !t.not);

// Sorting the card list by a column (the "virtual columns" of the learning
// state): cards without a value (new cards) always last.
const SORT_COLUMNS = ["position", "due", "interval", "stability", "difficulty", "reps", "lapses"] as const;
export type SortColumn = (typeof SORT_COLUMNS)[number];
export function sortCards<T extends SearchableCard>(cards: T[], column: SortColumn, descending = false): T[] {
  if (column === "position") return descending ? [...cards].reverse() : [...cards];
  const value = (c: T): number | null => (column === "due" ? c.dueIn : column === "interval" ? c.interval : column === "stability" ? c.stability : column === "difficulty" ? c.difficulty : column === "reps" ? c.reps : c.lapses);
  // A stable sort: equal values keep the list's order.
  return cards
    .map((card, index) => ({ card, index, v: value(card) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? a.index - b.index : a.v === null ? 1 : -1;
      return (descending ? b.v - a.v : a.v - b.v) || a.index - b.index;
    })
    .map((x) => x.card);
}
