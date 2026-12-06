// "Eingang sortieren" (#940): where an item of the capture inbox probably
// belongs, without AI. Pure and client-safe – the server (lib/inbox-sort.ts)
// and the sort view (components/inbox-sort.tsx) share it, the tests check it.
//
// Suggestions come in tiers, the first one that knows wins:
//   1. "Regel"          – the person's own rules, in their order;
//   2. "Wie zuletzt"    – learned from where the person moved earlier items
//                         (shared keywords, no AI);
//   3. "KI"             – the optional AI suggestion (lib/ai/inbox-sort.ts);
//   4. "Zuletzt benutzt" – the destination used last.
// Every suggestion names a destination the server offered (`valid`): one
// the person may write to – never an encrypted space or a locked page.

export type SortTier = "rule" | "learned" | "ai" | "recent";
export const SORT_TIERS: readonly SortTier[] = ["rule", "learned", "ai", "recent"];

// "Wenn Titel/Inhalt … enthält → Ziel". `contains` may hold alternatives
// separated by commas ("Rechnung, invoice").
export type RuleField = "title" | "content" | "any";
export type SortRule = { id: string; field: RuleField; contains: string; target: string };
// One move the person made: the destination and the item's keywords.
export type SortHistoryEntry = { target: string; words: readonly string[]; at: number };
export type SortItemText = { title: string; content: string };
export type SortSuggestion = { target: string; tier: SortTier; ruleId?: string };

export const RULES_MAX = 50;
export const RULE_TEXT_MAX = 200;
export const HISTORY_MAX = 500;
export const WORDS_MAX = 24;
// A learned suggestion needs at least this much agreement (see learnedTarget).
export const LEARNED_MIN_SCORE = 0.15;

// Case, accents and extra spaces aside ("Über" = "uber").
export const foldText = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("de").replace(/\s+/g, " ").trim();

// Words that say nothing about where an item belongs (German, English,
// French – the languages people capture in most).
const STOP = new Set(
  (
    "und oder aber der die das den dem des ein eine einer eines einem einen ist sind war mit fur von vom zum zur auf aus bei bis nach uber unter noch nicht nur auch wie was wer wenn dass als mal mir mich dir dich sie ihr wir uns ich man hier dort heute morgen gestern bitte danke neue neuer neues notiz " +
    "and the for with from that this these those are was were not but you your our out into about have has had will would can could should just then than also some any all new note notes " +
    "les des une est pas pour par sur avec dans que qui aux mais plus vous nous ces son ses leur"
  ).split(" "),
);

// The keywords of a text: folded, without stop words, numbers and very short
// words, each once, at most WORDS_MAX (in the order they appear).
export function keywords(text: string, max = WORDS_MAX): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const word of foldText(text).split(/[^\p{L}\p{N}]+/u)) {
    if (word.length < 3 || word.length > 40 || /^\p{N}+$/u.test(word) || STOP.has(word) || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= max) break;
  }
  return out;
}

// The words of an item: its title counts first.
export const itemWords = (item: SortItemText) => keywords(`${item.title} ${item.content}`);

// The alternatives of a rule's text.
export const ruleNeedles = (contains: string) =>
  contains
    .split(",")
    .map((part) => foldText(part))
    .filter(Boolean);

export function ruleMatches(rule: Pick<SortRule, "field" | "contains">, item: SortItemText): boolean {
  const needles = ruleNeedles(rule.contains);
  if (!needles.length) return false;
  const haystack = foldText(rule.field === "title" ? item.title : rule.field === "content" ? item.content : `${item.title}\n${item.content}`);
  return needles.some((needle) => haystack.includes(needle));
}

// The first rule (in the person's order) that matches and whose destination
// is still there.
export function matchRule(rules: readonly SortRule[], item: SortItemText, valid: (target: string) => boolean): SortRule | null {
  for (const rule of rules) if (valid(rule.target) && ruleMatches(rule, item)) return rule;
  return null;
}

// Learned without AI: every earlier move votes for its destination with the
// share of keywords it has in common with the item (overlap / union), newer
// moves a little more. The best destination wins when its votes reach
// LEARNED_MIN_SCORE; nothing when no earlier item shares a word.
export function learnedScores(history: readonly SortHistoryEntry[], words: readonly string[], valid: (target: string) => boolean): Map<string, number> {
  const scores = new Map<string, number>();
  if (!words.length) return scores;
  const mine = new Set(words);
  const newest = history.reduce((max, h) => Math.max(max, h.at), 0);
  const oldest = history.reduce((min, h) => Math.min(min, h.at), newest);
  const span = Math.max(1, newest - oldest);
  for (const entry of history) {
    if (!valid(entry.target) || !entry.words.length) continue;
    let shared = 0;
    for (const w of new Set(entry.words)) if (mine.has(w)) shared++;
    if (!shared) continue;
    const union = new Set([...entry.words, ...words]).size;
    // 1.0 for the newest move, 0.75 for the oldest one kept.
    const recency = newest === oldest ? 1 : 0.75 + 0.25 * ((entry.at - oldest) / span);
    scores.set(entry.target, (scores.get(entry.target) || 0) + (shared / union) * recency);
  }
  return scores;
}

export function learnedTarget(history: readonly SortHistoryEntry[], words: readonly string[], valid: (target: string) => boolean): string | null {
  let best: string | null = null,
    score = 0;
  for (const [target, value] of learnedScores(history, words, valid))
    if (value > score + 1e-9) {
      best = target;
      score = value;
    }
  return score >= LEARNED_MIN_SCORE ? best : null;
}

// The destination moved to last that is still there.
export function recentTarget(history: readonly SortHistoryEntry[], valid: (target: string) => boolean): string | null {
  let best: SortHistoryEntry | null = null;
  for (const h of history) if (valid(h.target) && (!best || h.at > best.at)) best = h;
  return best?.target ?? null;
}

// The newest `max` entries (the history kept per person and workspace).
export function capHistory<T extends { at: number }>(history: readonly T[], max = HISTORY_MAX): T[] {
  return [...history].sort((a, b) => b.at - a.at).slice(0, max);
}

// The tiers in order: a rule beats what was learned, both beat the AI, and
// the destination used last only helps when nothing else knows.
export function chooseSuggestion(found: { rule?: SortRule | null; learned?: string | null; ai?: string | null; recent?: string | null }): SortSuggestion | null {
  if (found.rule) return { target: found.rule.target, tier: "rule", ruleId: found.rule.id };
  if (found.learned) return { target: found.learned, tier: "learned" };
  if (found.ai) return { target: found.ai, tier: "ai" };
  if (found.recent) return { target: found.recent, tier: "recent" };
  return null;
}

// Every tier without AI for one item.
export function suggestWithoutAi(input: {
  rules: readonly SortRule[];
  history: readonly SortHistoryEntry[];
  item: SortItemText;
  valid: (target: string) => boolean;
}): SortSuggestion | null {
  return chooseSuggestion({
    rule: matchRule(input.rules, input.item, input.valid),
    learned: learnedTarget(input.history, itemWords(input.item), input.valid),
    recent: recentTarget(input.history, input.valid),
  });
}

// Destinations are the values of the move picker (lib/move-targets.ts):
// "space:<id>" (its top level) or "page:<id>" (a page or a database).
export const TARGET_VALUE = /^(space|page):[0-9a-f-]{36}$/i;
