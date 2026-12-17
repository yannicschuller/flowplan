// Diacritics for searching (#1251): "café" finds "cafe", "Müller" finds
// "muller" – but only the accents of Latin, Greek and Cyrillic letters go.
// Arabic harakat and Hebrew niqqud are optional and usually left out when
// typing, so they go too. In Devanagari and the other Brahmic scripts, Thai
// or the kana's dakuten a combining mark is a vowel sign, a virama or part
// of the letter: "काम" (work) and "कम" (less) differ only by one, so those marks
// stay (SQLite's FTS5 trigram index keeps them as well). No dependencies:
// the server's search index (modules/platform/search-store.ts foldText) and the
// browser use it.

const MARK = /^\p{M}/u;
const MARKS = /\p{M}+/gu;
// A base whose marks stay: a letter or digit of a script other than these
// (and not Common, e.g. "1" of a keycap "1️⃣" or a space before a stray mark).
const LETTER = /^[\p{L}\p{N}]/u;
const ACCENTED = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Common}\p{Script=Inherited}]/u;
export const keepsMarks = (base: string) => LETTER.test(base) && !ACCENTED.test(base);

// One character (code point) after another, `keep` carried from the last
// base: the character in canonical decomposition (NFD), lower case unless
// `lower` is false, its marks removed where they are accents. `keep` is
// false at the start.
export type FoldStep = { folded: string; keep: boolean };
export function foldChar(ch: string, keep: boolean, lower = true): FoldStep {
  const decomposed = (lower ? ch.toLowerCase() : ch).normalize("NFD");
  if (!MARK.test(decomposed)) keep = keepsMarks(decomposed);
  return { folded: keep ? decomposed : decomposed.replace(MARKS, ""), keep };
}

// The whole text without the accents of Latin, Greek and Cyrillic letters
// (NFD; marks of other scripts kept), each character in lower case unless
// `lower` is false.
export function foldDiacritics(text: string, lower = true): string {
  let out = "";
  let keep = false;
  for (const ch of text) {
    const step = foldChar(ch, keep, lower);
    out += step.folded;
    keep = step.keep;
  }
  return out;
}
