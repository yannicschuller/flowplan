// Catalogues of the languages beyond German and English, keyed by the
// English text (locales/en.json lists every key; `npm run i18n` keeps the
// catalogues in step with the code). Texts built with variables appear with
// numbered placeholders – "Group {0}" – and are matched as patterns, so
// t(`Gruppe ${name}`, `Group ${name}`) needs no change in the code. An
// empty or missing translation shows the English text.
//
// The catalogues are not part of the shared JavaScript: the server loads
// each on first use (lib/i18n-catalogs-server.ts) and a page in such a
// language loads only its own one as /i18n/<code> before the app
// (app/layout.tsx), so German and English pages carry none of them.
export type Catalog = Record<string, string>;
// The German texts of the short patterns ("Sum of {0}"), by their English
// key (locales/generated/short-texts.json, `npm run i18n`): too little text
// to recognise by itself, but every call has the German next to it.
export type ShortTexts = Record<string, string[]>;
// One registry per process or page, whichever bundle reads it.
const store = globalThis as unknown as { flowplanCatalogs?: Record<string, Catalog>; flowplanShortTexts?: ShortTexts; flowplanCatalogMissing?: (locale: string) => void; flowplanWholeCatalog?: object };
const catalogs = (store.flowplanCatalogs ??= {});

export function registerCatalog(locale: string, catalog: Catalog) {
  catalogs[locale] = catalog;
  compiled.delete(locale);
}
export const registeredCatalog = (locale: string): Catalog | undefined => catalogs[locale];
// Told when a text needs a catalogue that is not registered (the server
// loads it then; lib/i18n-catalogs-server.ts).
export function setCatalogMissingHandler(handler: (locale: string) => void) {
  store.flowplanCatalogMissing = handler;
}

// Before the catalogues that use them.
export function registerShortTexts(texts: ShortTexts) {
  store.flowplanShortTexts = texts;
  compiled.clear();
}

// `valuesIn`: the values of a text of this form; the expression is built when
// a text first comes near it (a catalogue has some 4,000 of them).
type Template = { text: string; size: number; valuesIn: (text: string) => Values | undefined };
type Pattern = Template & { translation: string; strict: boolean; fixed: number; german: Template[]; rank: number };
// `byWord`: the patterns by one word each of their fixed text, `others`: those
// without such a word (indexed()).
type Prepared = { byWord: Map<string, Pattern[]>; others: Pattern[]; cache: Map<string, string> };
const compiled = new Map<string, Prepared>();
const CACHED_TEXTS = 5000;
const PLACEHOLDER = /\{(\d+)\}/g;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
type Values = Record<string, string | undefined>;
const fill = (text: string, values: Values) => text.replace(PLACEHOLDER, (_, n) => values[`p${n}`] ?? "");
function template(text: string): Template {
  const seen = new Set<string>();
  const source = escape(text).replace(/\\\{(\d+)\\\}/g, (_, n: string) =>
    seen.has(n) ? `\\k<p${n}>` : (seen.add(n), `(?<p${n}>[\\s\\S]*?)`),
  );
  let regex: RegExp | undefined;
  // The length of the expression as RegExp.source writes it ("/" escaped).
  return { text, size: source.length + source.split("/").length, valuesIn: (value) => (regex ??= new RegExp(`^${source}$`)).exec(value)?.groups };
}
// The values, if the English and the German text of one call are both this
// pattern with the same values. Split by either language: a value may hold
// the other one's fixed text ("Table of contents" in "{0} of {1}").
function sameValues(pattern: Pattern, english: string, german: string): Values | null {
  const values = pattern.valuesIn(english);
  if (!values) return null;
  for (const de of pattern.german) {
    if (fill(de.text, values) === german) return values;
    const other = de.valuesIn(german);
    if (other && fill(pattern.text, other) === english) return other;
  }
  return null;
}

// The words of the fixed text that are words of every text of this form as
// well: those a value cannot run into ("Drag" and "to" in "Drag {0} to {1}",
// not "th" in "{0}th place").
const WORD = /[\p{L}\p{N}]+/gu;
const WORD_OR_VALUE = /[\p{L}\p{N}\0]+/gu;
const fixedWords = (key: string) => (key.replace(PLACEHOLDER, "\0").match(WORD_OR_VALUE) ?? []).filter((word) => !word.includes("\0"));
// Each pattern under the word the fewest others have, so that a text is held
// against the few patterns it has a word in common with instead of all.
function indexed(patterns: Pattern[]): Prepared {
  const uses = new Map<string, number>();
  const words = patterns.map((p) => fixedWords(p.text));
  for (const list of words) for (const word of list) uses.set(word, (uses.get(word) ?? 0) + 1);
  const byWord = new Map<string, Pattern[]>(),
    others: Pattern[] = [];
  patterns.forEach((pattern, i) => {
    let rarest: string | undefined;
    for (const word of words[i]) if (rarest === undefined || uses.get(word)! < uses.get(rarest)!) rarest = word;
    const group = rarest === undefined ? others : byWord.get(rarest);
    if (group) group.push(pattern);
    else byWord.set(rarest!, [pattern]);
  });
  return { byWord, others, cache: new Map() };
}

function prepare(locale: string) {
  let entry = compiled.get(locale);
  if (entry) return entry;
  const patterns: Pattern[] = [];
  const catalog = catalogs[locale] || {};
  for (const key of Object.keys(catalog)) {
    const translation = key.includes("{0}") && catalog[key];
    if (!translation) continue;
    // Something to recognise besides the placeholders.
    if (!/\p{L}/u.test(key.replace(PLACEHOLDER, ""))) continue;
    // Little fixed text ("{0} of {1}") could match any sentence: such patterns
    // take any value where the German text agrees, otherwise only short ones
    // without spaces (numbers, names, dates).
    const strict = (key.replace(PLACEHOLDER, "").match(/\p{L}/gu) || []).length < 6;
    const fixed = key.replace(PLACEHOLDER, "").length;
    const german = strict ? (store.flowplanShortTexts?.[key] || []).map(template) : [];
    patterns.push({ ...template(key), translation, strict, fixed, german, rank: 0 });
  }
  // More fixed text first: it is the more specific pattern. (By the regex's
  // length, every placeholder counted as ~15 characters, so "{0} {1} of {2}"
  // won over "The beginning of #{0}." and turned it into "The beginning / …".)
  patterns.sort((a, b) => b.fixed - a.fixed || b.size - a.size);
  patterns.forEach((pattern, rank) => (pattern.rank = rank));
  entry = indexed(patterns);
  compiled.set(locale, entry);
  return entry;
}

// `german`: the German text of the same call; it tells short patterns apart.
export function translateCatalog(locale: string, english: string, german = ""): string {
  const catalog = catalogs[locale];
  if (!catalog) {
    if (english) store.flowplanCatalogMissing?.(locale);
    return english;
  }
  if (!english) return english;
  const exact = catalog[english];
  if (exact) return exact;
  const { byWord, others, cache } = prepare(locale);
  const cached = `${english}\0${german}`;
  const known = cache.get(cached);
  if (known !== undefined) return known;
  const near = [...others];
  for (const word of new Set(english.match(WORD))) near.push(...(byWord.get(word) ?? []));
  near.sort((a, b) => a.rank - b.rank);
  let result: string | undefined, guess: string | undefined;
  for (const pattern of near) {
    const same = pattern.german.length && german ? sameValues(pattern, english, german) : null;
    const values = same || pattern.valuesIn(english);
    if (!values) continue;
    if (same || !pattern.strict) {
      // A short text that fits only by its English comes first if it is the
      // more specific one.
      result = same ? fill(pattern.translation, same) : (guess ?? fill(pattern.translation, values));
      break;
    }
    if (Object.values(values).every((value) => !value || /^\S{1,30}$/.test(value))) guess ??= fill(pattern.translation, values);
  }
  // A page that started with the public texts (lib/public-texts.ts) does not
  // know this one: it gets the whole catalogue (lib/i18n-whole.ts).
  if (result === undefined && guess === undefined && exact === undefined && store.flowplanWholeCatalog) store.flowplanCatalogMissing?.(locale);
  result ??= guess ?? english;
  // The oldest text makes room, not all of them: a long page tree would
  // otherwise start over again and again.
  if (cache.size >= CACHED_TEXTS) cache.delete(cache.keys().next().value!);
  cache.set(cached, result);
  return result;
}
