// The catalogue of a page's language in parts (modules/i18n/catalog-parts.json,
// written by `pnpm run i18n`, scripts/i18n-parts.mjs): the page loads in its
// head the parts of its route, the code that loads later (import()) awaits
// its own parts (modules/i18n/catalog-parts-client.ts). Served as
// /i18n/<code>/<part>.js (a script that registers the texts, for the head)
// and /i18n/<code>/<part>.json (for the code), each with a version of its
// content in the address, so a new build only reloads the parts that changed.
// Server only.
//
// When the parts and the catalogue disagree (a catalogue newer than the
// parts file) or in the development server (the parts follow the code only
// after `pnpm run i18n`), the page gets the whole catalogue as before.
import { createHash } from "node:crypto";
import manifest from "./catalog-parts.json" with { type: "json" };
import { ensureCatalog, loadShortTexts, SERVER_CATALOGS } from "./i18n-catalogs-server";
import type { Catalog, ShortTexts } from "./i18n-catalogs";
import { PARTS_GLOBAL, type PartsConfig } from "./catalog-parts-client";

type Manifest = { texts: string; routes: string[][]; head: Record<string, string[]>; lazy: Record<string, string[]>; files: Record<string, string[]> };
const parts: Manifest = manifest;
export const HEAD_PARTS: readonly string[] = Object.keys(parts.head);
export const LAZY_PARTS: readonly string[] = Object.keys(parts.lazy);
const PART_NAME = /^[a-z0-9-]+$/;

// "/share/*/*" → /^\/share\/[^/]+\/[^/]+$/
const routes = parts.routes.map(([pattern, part]) => ({
  regex: new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*\*|\*/g, (m) => (m === "**" ? ".+" : "[^/]+"))}$`),
  part,
}));
// The head parts of a page address: "base" and its route's part; every
// head part when the address is unknown or matches no route (a 404 page).
export function headPartsFor(pathname: string | null | undefined): string[] {
  const route = pathname ? routes.find((r) => r.regex.test(pathname)) : undefined;
  return route ? ["base", route.part] : [...HEAD_PARTS];
}

// `short`: the German of the short patterns (modules/i18n/i18n-catalogs.ts),
// with the part every page loads first.
type Built = { body: Record<string, string>; short?: ShortTexts; version: string };
type LocaleParts = { whole: boolean; parts: Map<string, Built> };
const built = new Map<string, Promise<LocaleParts | null>>();
const version = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);

function slice(catalog: Catalog, keys: readonly string[]): Record<string, string> {
  return Object.fromEntries(keys.filter((key) => catalog[key]).map((key) => [key, catalog[key]]));
}
// Whether the parts file was written for the catalogue's texts (every
// catalogue has every key, pnpm run i18n; scripts/i18n-parts.mjs textsVersion).
// American English holds only the spellings that differ, never every key.
const PARTIAL: readonly string[] = ["en-US"];
const matches = (catalog: Catalog) =>
  createHash("sha256").update(Object.keys(catalog).sort().join("\n")).digest("hex").slice(0, 16) === parts.texts;
function build(locale: string, catalog: Catalog, texts: ShortTexts): LocaleParts {
  const base = PARTIAL.includes(locale) ? undefined : texts;
  const map = new Map<string, Built>();
  const whole = process.env.NODE_ENV === "development" || (!PARTIAL.includes(locale) && !matches(catalog));
  if (whole) {
    if (process.env.NODE_ENV !== "development")
      console.warn(`[i18n] modules/i18n/catalog-parts.json does not match the "${locale}" catalogue – pages load the whole catalogue. Run pnpm run i18n.`);
    const body = { ...catalog };
    map.set("base", { body, short: base, version: version(JSON.stringify([body, base])) });
    return { whole, parts: map };
  }
  for (const [name, keys] of [...Object.entries(parts.head), ...Object.entries(parts.lazy)]) {
    const body = slice(catalog, keys);
    const short = name === "base" ? base : undefined;
    map.set(name, { body, short, version: version(JSON.stringify(short ? [body, short] : body)) });
  }
  return { whole, parts: map };
}
// The parts of one language ("ja"), built once per process; null for
// languages without a catalogue (German, English).
export function localeParts(locale: string): Promise<LocaleParts | null> {
  if (!SERVER_CATALOGS.includes(locale)) return Promise.resolve(null);
  let pending = built.get(locale);
  if (!pending) {
    pending = ensureCatalog(locale).then(async (catalog) => (catalog ? build(locale, catalog, await loadShortTexts()) : null));
    // A catalogue that failed to load is tried again next time.
    pending.then((result) => (result ? undefined : built.delete(locale))).catch((error) => {
      throw error;
    });
    built.set(locale, pending);
  }
  return pending;
}

// What a page in `locale` at `pathname` puts in its head: the address of
// each head part and the script that tells the code where the other parts
// are (PartsConfig). null for languages without a catalogue.
export async function catalogHead(pageLocale: string, pathname: string | null | undefined) {
  // "fr-FR" shows the texts of "fr"; "en-US" and "zh-Hant" have their own.
  const locale = SERVER_CATALOGS.includes(pageLocale) ? pageLocale : pageLocale.split("-")[0];
  const result = await localeParts(locale);
  if (!result) return null;
  const at = (name: string, ext: "js" | "json") => `/i18n/${locale}/${name}.${ext}?v=${result.parts.get(name)!.version}`;
  const scripts = (result.whole ? ["base"] : headPartsFor(pathname)).map((name) => at(name, "js"));
  const config: PartsConfig = {
    locale,
    lazy: result.whole ? {} : Object.fromEntries(LAZY_PARTS.map((name) => [name, at(name, "json")])),
    // Every part, for the offline copy (modules/offline/ui/offline.ts).
    all: [...result.parts.keys()].flatMap((name) => (result.whole ? [at(name, "js")] : [at(name, "js"), ...(parts.lazy[name] ? [at(name, "json")] : [])])),
  };
  return { scripts, config: `globalThis.${PARTS_GLOBAL}=${JSON.stringify(config).replace(/</g, "\\u003c")};` };
}

// /i18n/<locale>/<part>.<js|json>: the part's text and version; null when
// there is no such part.
export async function catalogPart(locale: string, file: string) {
  const match = /^(.+)\.(js|json)$/.exec(file);
  if (!match || !PART_NAME.test(match[1])) return null;
  const result = await localeParts(locale);
  const part = result?.parts.get(match[1]);
  if (!part) return null;
  const json = JSON.stringify(part.body);
  const short = part.short ? `globalThis.flowplanShortTexts=${JSON.stringify(part.short).replace(/</g, "\\u003c")};\n` : "";
  const body =
    match[2] === "json"
      ? json
      : `${short}(function(c,l,p){var t=c[l]||(c[l]={});for(var k in p)t[k]=p[k];})(globalThis.flowplanCatalogs||(globalThis.flowplanCatalogs={}),${JSON.stringify(locale)},${json.replace(/</g, "\\u003c")});\n`;
  return { body, version: part.version, type: match[2] === "json" ? "application/json; charset=utf-8" : "text/javascript; charset=utf-8" };
}
