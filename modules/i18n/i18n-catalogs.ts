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
// One registry per process or page, whichever bundle reads it.
const store: typeof globalThis & { flowplanCatalogs?: Record<string, Catalog>; flowplanCatalogMissing?: (locale: string) => void } = globalThis;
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

type Pattern = { regex: RegExp; translation: string; strict: boolean; fixed: number };
const compiled = new Map<string, { patterns: Pattern[]; cache: Map<string, string> }>();
const PLACEHOLDER = /\{(\d+)\}/g;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function prepare(locale: string) {
  let entry = compiled.get(locale);
  if (entry) return entry;
  const patterns: Pattern[] = [];
  for (const [key, translation] of Object.entries(catalogs[locale] || {})) {
    if (!translation || !key.includes("{0}")) continue;
    // Something to recognise besides the placeholders.
    if (!/\p{L}/u.test(key.replace(PLACEHOLDER, ""))) continue;
    const seen = new Set<string>();
    const source = escape(key).replace(/\\\{(\d+)\\\}/g, (_, n: string) =>
      seen.has(n) ? `\\k<p${n}>` : (seen.add(n), `(?<p${n}>[\\s\\S]*?)`),
    );
    // Little fixed text ("{0} of {1}") could match any sentence: such patterns
    // only take short values without spaces (numbers, names, dates).
    const strict = (key.replace(PLACEHOLDER, "").match(/\p{L}/gu) || []).length < 6;
    const fixed = key.replace(PLACEHOLDER, "").length;
    patterns.push({ regex: new RegExp(`^${source}$`), translation, strict, fixed });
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

export function translateCatalog(locale: string, english: string): string {
  const catalog = catalogs[locale];
  if (!catalog) {
    if (english) store.flowplanCatalogMissing?.(locale);
    return english;
  }
  if (!english) return english;
  const exact = catalog[english];
  if (exact) return exact;
  const { patterns, cache } = prepare(locale);
  const known = cache.get(english);
  if (known !== undefined) return known;
  let result = english;
  for (const { regex, translation, strict } of patterns) {
    const match = regex.exec(english);
    if (!match) continue;
    if (strict && Object.values(match.groups || {}).some((value) => value && !/^\S{1,30}$/.test(value))) continue;
    result = translation.replace(PLACEHOLDER, (_, n) => match.groups?.[`p${n}`] ?? "");
    break;
  }
  if (cache.size > 5000) cache.clear();
  cache.set(english, result);
  return result;
}
