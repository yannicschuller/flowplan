// Finds the terms of the vocabularies in a text (#1799, lib/vocabulary.ts).
//
// Compiled once per set of terms into one trie of the folded names (no
// regular expression over thousands of words); a text is folded once and
// walked from every place a word can begin, so its cost depends on the
// text, hardly on the number of terms. Folding is that of the search and
// the aliases (lib/diacritics.ts): case and the accents of Latin, Greek and
// Cyrillic letters do not matter, vowel signs of Devanagari do.
//
// A term is found as a whole word; the longest one wins and matches never
// overlap. A name several records have belongs to the one whose title it is,
// also when another one – of this or another vocabulary – has it as an alias
// (#1877); among equals the first in the list. Scripts written without spaces (Chinese, Japanese, Thai …), and
// Korean with its attached particles, match inside a run of letters too.
//
// A vocabulary can also have its names marked with an "s" at the end (#1965,
// `plural`): "LTs" is then "LT". That form is not in the trie, it is looked
// at where a name ends; a name written like this always comes before it, of
// whichever vocabulary. `find` and `exact` share the rule (entryAt).
import { foldChar } from "./diacritics";
import type { VocabularyAnswer, VocabularyList, VocabularyTerm } from "./vocabulary-mark";
import { VOCABULARY_LIMITS } from "./vocabulary-mark";

export type VocabularyMatch = { from: number; to: number; list: VocabularyList; term: VocabularyTerm };
export type VocabularyMatcher = {
  // The marks in a text; `skip` leaves out one term's record (its own page).
  find: (text: string, options?: { skip?: string; max?: number }) => VocabularyMatch[];
  // The term with this very name, if there is one ("Zum Vokabular
  // hinzufügen" opens it instead of making a second); with `list` the one of
  // this vocabulary, whatever spaces it applies in.
  exact: (name: string, list?: string) => { list: VocabularyList; term: VocabularyTerm } | null;
  // The same for a text of this space (#1879): only the vocabularies that
  // apply there; undefined, a text of no known space: those of the whole
  // workspace. The same matcher for the same space each time.
  within: (space: string | undefined) => VocabularyMatcher;
  // Names it can find.
  size: number;
};
const appliesIn = (list: Pick<VocabularyList, "spaces">, space: string | undefined) => !list.spaces || (!!space && list.spaces.includes(space));

// Stands for text that is never part of a term but still belongs to the
// word around it (linked text, inline code): a character no text has.
export const HIDDEN_CHARACTER = "\uE0FF";
// Stands for something that is no text (a mention, a formula, a picture).
export const OBJECT_CHARACTER = "\uFFFC";

const WORD = /[\p{L}\p{M}\p{N}_\uE0FF]/u;
const MARK = /^\p{M}/u;
const SPACELESS =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}ー々]/u;
// Whether a word goes on between two neighbouring characters.
function joined(before: string, after: string) {
  if (!before || !after) return false;
  if (MARK.test(after)) return true;
  return WORD.test(before) && WORD.test(after) && !SPACELESS.test(before) && !SPACELESS.test(after);
}

type Folded = {
  // The folded text and, for each of its UTF-16 units, where its character
  // stands in the source; `start`/`end`: a source character begins/ends here.
  text: string;
  from: number[];
  to: number[];
  start: boolean[];
  end: boolean[];
};
const ASCII = /^[\x21-\x7e]$/;
const foldAscii = (ch: string) => ch.toLowerCase();
function fold(text: string): Folded {
  const out: Folded = { text: "", from: [], to: [], start: [], end: [] };
  let keep = false;
  let space = false;
  let i = 0;
  for (const ch of text) {
    const at = i;
    i += ch.length;
    let folded: string;
    if (ASCII.test(ch)) {
      folded = foldAscii(ch);
      keep = false;
      space = false;
    } else if (/^\s$/.test(ch)) {
      // Any run of white space is one space.
      if (space) continue;
      folded = " ";
      keep = false;
      space = true;
    } else {
      space = false;
      if (ch === "\u00ad") folded = "";
      else if (ch === "\u2019" || ch === "\u2018" || ch === "\u02bc") folded = "'";
      else {
        const step = foldChar(ch, keep);
        folded = step.folded === "\u03c2" ? "\u03c3" : step.folded;
        keep = step.keep;
      }
      // An accent on its own (decomposed text) belongs to its letter.
      if (!folded) {
        if (out.to.length) out.to[out.to.length - 1] = i;
        continue;
      }
    }
    for (let k = 0; k < folded.length; k++) {
      out.from.push(at);
      out.to.push(i);
      out.start.push(k === 0);
      out.end.push(k === folded.length - 1);
    }
    out.text += folded;
  }
  return out;
}
// A name as terms are compared ("Échéance" and "echeance" are the same).
export const foldTerm = (name: string) => fold(name.trim()).text;
// Whether a name is marked at all.
export const markable = (name: string) => {
  const length = [...foldTerm(name)].length;
  return length >= VOCABULARY_LIMITS.min && name.length <= VOCABULARY_LIMITS.max && /[\p{L}\p{N}]/u.test(name);
};

// Whether a (folded) name gets an "s" at the end: after a Latin letter, also
// with digits behind it ("MP3s", not "Version 3s"). Not after s, ß, x and z,
// which make no plural that way ("Boxs"), nor after a sign ("C++") or in
// another script.
const takesS = (folded: string) => /\p{Script=Latin}\p{N}*$/u.test(folded) && !/[sxzß]$/.test(folded);

// `title`: the name is the record's own title, not an alias. `plural`: it is
// also marked with an "s" at the end.
type Entry = { list: VocabularyList; term: VocabularyTerm; title: boolean; plural: boolean };
const charBefore = (text: string, at: number) => {
  if (at <= 0) return "";
  const low = text.charCodeAt(at - 1);
  return low >= 0xdc00 && low <= 0xdfff && at > 1 ? text.slice(at - 2, at) : text[at - 1];
};
const charAt = (text: string, at: number) => (at < text.length ? String.fromCodePoint(text.codePointAt(at)!) : "");

export function compileVocabulary(answer: Pick<VocabularyAnswer, "vocabularies">): VocabularyMatcher {
  // The trie in one map: node * 65536 + UTF-16 unit → next node.
  const next = new Map<number, number>();
  const ends = new Map<number, Entry[]>();
  let nodes = 1;
  const sizes = new Map<VocabularyList, number>();
  for (const list of answer.vocabularies)
    for (const term of list.terms)
      for (const [index, name] of term.names.entries()) {
        if (!markable(name)) continue;
        const folded = foldTerm(name);
        let node = 0;
        for (let i = 0; i < folded.length; i++) {
          const key = node * 65536 + folded.charCodeAt(i);
          let to = next.get(key);
          if (to === undefined) next.set(key, (to = nodes++));
          node = to;
        }
        const entry = { list, term, title: index === 0 && !term.untitled, plural: !!list.plural && takesS(folded) };
        const there = ends.get(node);
        if (!there) ends.set(node, [entry]);
        else if (!there.some((e) => e.term.id === term.id)) {
          // Titles before aliases, each in their order.
          const alias = entry.title ? there.findIndex((e) => !e.title) : -1;
          there.splice(alias < 0 ? there.length : alias, 0, entry);
        }
        sizes.set(list, (sizes.get(list) ?? 0) + 1);
      }
  const scoped = answer.vocabularies.some((list) => list.spaces);
  const known = new Map<string | undefined, VocabularyMatcher>();
  const within = (space: string | undefined): VocabularyMatcher => {
    if (!scoped) return all;
    let there = known.get(space);
    if (!there) known.set(space, (there = matcherOf((list) => appliesIn(list, space))));
    return there;
  };
  // The term of the name that ends at this node, or – `s` – of the name with
  // an "s" behind it. Only a small one: "LTS" is another abbreviation.
  const entryAt = (node: number, s: boolean, fits: (e: Entry) => boolean) => ends.get(node)?.find((e) => (!s || e.plural) && fits(e));
  const matcherOf = (applies: (list: VocabularyList) => boolean): VocabularyMatcher => {
    const usable = [...sizes].reduce((sum, [list, n]) => sum + (applies(list) ? n : 0), 0);
    return {
      size: usable,
      within,
      exact(name, wanted) {
        const nodeOf = (part: string) => {
          let node: number | undefined = 0;
          for (const unit of foldTerm(part).split("")) {
            node = next.get(node * 65536 + unit.charCodeAt(0));
            if (node === undefined) return 0;
          }
          return node;
        };
        const fits = (e: Entry) => (wanted ? e.list.id === wanted : applies(e.list));
        const whole = name.trim();
        const found = entryAt(nodeOf(whole), false, fits) ?? (/\Ss$/.test(whole) ? entryAt(nodeOf(whole.slice(0, -1)), true, fits) : undefined);
        return found ? { list: found.list, term: found.term } : null;
      },
      find(text, { skip, max = Infinity } = {}) {
        const found: VocabularyMatch[] = [];
        if (!usable || text.length < VOCABULARY_LIMITS.min) return found;
        const f = fold(text);
        const { text: s } = f;
        for (let i = 0; i < s.length && found.length < max; ) {
          // Cheap first: does any term begin with this character?
          let node = f.start[i] ? next.get(s.charCodeAt(i)) : undefined;
          if (node === undefined || joined(charBefore(s, i), charAt(s, i))) {
            i++;
            continue;
          }
          let best: { at: number; entry: Entry } | null = null;
          const fits = (e: Entry) => e.term.id !== skip && applies(e.list);
          // Whether a word ends with the character at `at`.
          const over = (at: number) => f.end[at] && !joined(charBefore(s, at + 1), charAt(s, at + 1));
          for (let j = i; ; ) {
            if (ends.has(node) && f.end[j]) {
              // A name of its own that ends with the "s" comes later in this
              // walk and takes the place of the automatic form.
              const s1 = j + 1;
              if (over(j)) {
                const entry = entryAt(node, false, fits);
                if (entry) best = { at: j, entry };
              } else if (s[s1] === "s" && text.slice(f.from[s1], f.to[s1]) === "s" && over(s1)) {
                const entry = entryAt(node, true, fits);
                if (entry) best = { at: s1, entry };
              }
            }
            if (++j >= s.length) break;
            const to: number | undefined = next.get(node * 65536 + s.charCodeAt(j));
            if (to === undefined) break;
            node = to;
          }
          if (!best) {
            i++;
            continue;
          }
          found.push({ from: f.from[i], to: f.to[best.at], list: best.entry.list, term: best.entry.term });
          i = best.at + 1;
        }
        return found;
      },
    };
  };
  const all = matcherOf(() => true);
  return all;
}
