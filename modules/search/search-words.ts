// The words of a search text (#1608): every one of them must occur, in any
// order and anywhere in the title or text; words in double quotes stay
// together as one exact expression. Shared by the search
// (modules/search/search-index.ts) and the text conditions of collections
// (modules/search/collections.ts); how the terms are looked up is modules/platform/search-store.ts.
import { foldDiacritics } from "@/modules/shared/diacritics";

// `terms`: what must occur, each a part of a word, a word or an expression.
// `phrase`: the whole text without its quotes – entries that contain it
// as it stands rank higher.
export type SearchWords = { phrase: string; terms: string[] };

// Terms looked up one by one; what a longer (pasted) text has beyond them
// is looked up as one expression.
export const MAX_TERMS = 12;

export function searchWords(input: string): SearchWords {
  const text = input.replace(/\s+/g, " ").trim();
  const phrase = text.replace(/"/g, "").replace(/\s+/g, " ").trim();
  const found: string[] = [];
  for (const [, quoted, word] of text.matchAll(/"([^"]*)(?:"|$)|([^\s"]+)/g)) {
    if (quoted !== undefined) {
      const term = quoted.trim();
      if (term) found.push(term);
      continue;
    }
    // The explicit AND of the search language means the same.
    if (word === "AND") continue;
    const term = word.replace(/^[([,;]+|[)\],;]+$/g, "");
    // A dash or an ampersand between words is no word of its own.
    if (/[\p{L}\p{N}]/u.test(term)) found.push(term);
  }
  // Nothing but signs ("%", "C-"): the text as it is.
  if (!found.length) return { phrase, terms: phrase ? [phrase] : [] };
  const list = found.length > MAX_TERMS ? [...found.slice(0, MAX_TERMS - 1), found.slice(MAX_TERMS - 1).join(" ")] : found;
  // A term inside another ("plan planung") is there with it.
  const folded = list.map((term) => foldDiacritics(term));
  const terms = list.filter((_, i) => !folded.some((other, k) => k !== i && other.includes(folded[i]) && (other !== folded[i] || k < i)));
  return { phrase, terms };
}
