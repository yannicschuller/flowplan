// Catalogues of the languages beyond German and English, keyed by the
// English text (locales/en.json lists every key; `pnpm run i18n` keeps the
// catalogues in step with the code). Texts built with variables appear with
// numbered placeholders – "Group {0}" – and are matched as patterns, so
// t(`Gruppe ${name}`, `Group ${name}`) needs no change in the code. An
// empty or missing translation shows the English text.
//
// The catalogues are not part of the shared JavaScript: the server loads
// each on first use (modules/i18n/i18n-catalogs-server.ts) and a page in such a
// language loads only its own one as /i18n/<code> before the app
// (app/layout.tsx), so German and English pages carry none of them.
export type Catalog = Record<string, string>;
// The German texts of the short patterns ("Sum of {0}"), by their English
// key (locales/generated/short-texts.json, `npm run i18n`): too little text
// to recognise by itself, but every call has the German next to it.
export type ShortTexts = Record<string, string[]>;
// One registry per process or page, whichever bundle reads it.
const store: typeof globalThis & { flowplanCatalogs?: Record<string, Catalog>; flowplanShortTexts?: ShortTexts; flowplanCatalogMissing?: (locale: string) => void } = globalThis;
const catalogs = (store.flowplanCatalogs ??= {});

export function registerCatalog(locale: string, catalog: Catalog) {
  catalogs[locale] = catalog;
  compiled.delete(locale);
}
export const registeredCatalog = (locale: string): Catalog | undefined => catalogs[locale];
// Told when a text needs a catalogue that is not registered (the server
// loads it then; modules/i18n/i18n-catalogs-server.ts).
export function setCatalogMissingHandler(handler: (locale: string) => void) {
  store.flowplanCatalogMissing = handler;
}

// Before the catalogues that use them.
export function registerShortTexts(texts: ShortTexts) {
  store.flowplanShortTexts = texts;
  compiled.clear();
}

type Template = { text: string; regex: RegExp };
type Pattern = Template & { translation: string; strict: boolean; fixed: number; german: Template[] };
const compiled = new Map<string, { patterns: Pattern[]; cache: Map<string, string> }>();
const PLACEHOLDER = /\{(\d+)\}/g;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
type Values = Record<string, string | undefined>;
const fill = (text: string, values: Values) => text.replace(PLACEHOLDER, (_, n) => values[`p${n}`] ?? "");
function template(text: string): Template {
  const seen = new Set<string>();
  const source = escape(text).replace(/\\\{(\d+)\\\}/g, (_, n: string) =>
    seen.has(n) ? `\\k<p${n}>` : (seen.add(n), `(?<p${n}>[\\s\\S]*?)`),
  );
  return { text, regex: new RegExp(`^${source}$`) };
}
// The values, if the English and the German text of one call are both this
// pattern with the same values. Split by either language: a value may hold
// the other one's fixed text ("Table of contents" in "{0} of {1}").
function sameValues(pattern: Pattern, english: string, german: string): Values | null {
  const values = pattern.regex.exec(english)?.groups;
  if (!values) return null;
  for (const de of pattern.german) {
    if (fill(de.text, values) === german) return values;
    const other = de.regex.exec(german)?.groups;
    if (other && fill(pattern.text, other) === english) return other;
  }
  return null;
}

function prepare(locale: string) {
  let entry = compiled.get(locale);
  if (entry) return entry;
  const patterns: Pattern[] = [];
  for (const [key, translation] of Object.entries(catalogs[locale] || {})) {
    if (!translation || !key.includes("{0}")) continue;
    // Something to recognise besides the placeholders.
    if (!/\p{L}/u.test(key.replace(PLACEHOLDER, ""))) continue;
    // Little fixed text ("{0} of {1}") could match any sentence: such patterns
    // take any value where the German text agrees, otherwise only short ones
    // without spaces (numbers, names, dates).
    const strict = (key.replace(PLACEHOLDER, "").match(/\p{L}/gu) || []).length < 6;
    const fixed = key.replace(PLACEHOLDER, "").length;
    const german = strict ? (store.flowplanShortTexts?.[key] || []).map(template) : [];
    patterns.push({ ...template(key), translation, strict, fixed, german });
  }
  // More fixed text first: it is the more specific pattern. Counting the
  // placeholders too would put "{0} {1} of {2}" before "Open preview of “{0}”"
  // and garble the text. Equal fixed text keeps the catalogue's order: the
  // longer regex first would put "{0} until {1}" before " until {0}", whose
  // first placeholder then matches nothing.
  patterns.sort((a, b) => b.fixed - a.fixed);
  entry = { patterns, cache: new Map() };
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
  const { patterns, cache } = prepare(locale);
  const cached = `${english}\0${german}`;
  const known = cache.get(cached);
  if (known !== undefined) return known;
  let result: string | undefined, guess: string | undefined;
  for (const pattern of patterns) {
    const same = pattern.german.length && german ? sameValues(pattern, english, german) : null;
    const values = same || pattern.regex.exec(english)?.groups;
    if (!values) continue;
    if (same || !pattern.strict) {
      // A short text that fits only by its English comes first if it is the
      // more specific one.
      result = same ? fill(pattern.translation, same) : (guess ?? fill(pattern.translation, values));
      break;
    }
    if (Object.values(values).every((value) => !value || /^\S{1,30}$/.test(value))) guess ??= fill(pattern.translation, values);
  }
  result ??= guess ?? english;
  if (cache.size > 5000) cache.clear();
  cache.set(cached, result);
  return result;
}
