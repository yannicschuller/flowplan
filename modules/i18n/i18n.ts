// Languages of the interface. German and English sit next to each other in
// the code – t("Anmelden", "Sign in") – and every further language is a
// catalogue in locales/<code>.json keyed by the English text, maintained
// with `pnpm run i18n` and any translation tool (docs: Translations). A text
// missing from a catalogue shows in English. The language comes from the
// "flowplan-lang" cookie (the reader's or the profile's choice) or the
// browser; DEFAULT_LOCALE (Japanese) when neither names a language Flowplan speaks.
import { translateCatalog } from "./i18n-catalogs";
import { zhHantAutoDetect } from "./zh-hant-auto";

// To add a language: its catalogue in locales/, an entry here and a loader
// in modules/i18n/i18n-catalogs-server.ts. `tag` formats dates and numbers; `flag` stands for
// the language in the language menus (the country of `tag`). A regional
// variant ("en-US") shows the texts of its language (textLocale) and differs
// in `tag` – dates, numbers, the first day of the week – and in spelling:
// the English texts are British, the American ones are generated from them
// (modules/i18n/american-english.mjs, `npm run i18n`) into a small catalogue with
// only the texts that differ. A script variant ("zh-Hant", #1057) is a language of its own
// with its own catalogue: its texts are not those of "zh" (Simplified).
export const LANGUAGES = {
  de: { name: "Deutsch", tag: "de-DE", flag: "🇩🇪" },
  en: { name: "English", tag: "en-GB", flag: "🇬🇧" },
  "en-US": { name: "English (US)", tag: "en-US", flag: "🇺🇸" },
  es: { name: "Español", tag: "es-ES", flag: "🇪🇸" },
  fr: { name: "Français", tag: "fr-FR", flag: "🇫🇷" },
  hi: { name: "हिन्दी", tag: "hi-IN", flag: "🇮🇳" },
  pl: { name: "Polski", tag: "pl-PL", flag: "🇵🇱" },
  pt: { name: "Português", tag: "pt-PT", flag: "🇵🇹" },
  zh: { name: "简体中文", tag: "zh-CN", flag: "🇨🇳" },
  ru: { name: "Русский", tag: "ru-RU", flag: "🇷🇺" },
  ja: { name: "日本語", tag: "ja-JP", flag: "🇯🇵" },
  "zh-Hant": { name: "繁體中文", tag: "zh-Hant-TW", flag: "🇹🇼" },
} as const;
export type Locale = keyof typeof LANGUAGES;
// The language when nobody chose one: no profile language, no cookie, no
// supported browser language, no stored preference (e-mails, push). The
// fork defaults to Japanese; the code stays German first – t(de, en).
export const DEFAULT_LOCALE = "ja" as const satisfies Locale;
// Catalogues being translated at translate.flowplan.org that are not offered
// yet: their file in locales/ gets every new text (pnpm run i18n), but the
// language joins LANGUAGES only once most of it is translated (about 80 %) –
// until then nobody sees a half-English interface. Russian joined in #422.
// Upstream offers Traditional Chinese from the start (#1057). The fork
// keeps its catalogue for sync and tests, like Simplified Chinese.
export const IN_TRANSLATION: readonly string[] = [];
// The language of the texts: a regional variant shares its language's
// ("en-US" → "en"), a script variant keeps its own ("zh-Hant").
export type TextLocale = Exclude<Locale, `${string}-${Uppercase<string>}`>;
// The language path of docs.flowplan.org for a UI language (#367). The fork
// offers English and Japanese only, and Japanese reads the English docs. A
// language recognised only in test builds (NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES:
// German, French) keeps its docs, so the German browser specs see /de/.
export const docsLanguage = (locale: string): "de" | "en" | "fr" | "zh" =>
  (locale === "de" || locale === "fr" || locale === "zh") && isLocale(locale) ? locale : "en";
export const textLocale = (locale: Locale): TextLocale => locale === "en-US" ? "en" : locale;
// The language AI features answer and label in (modules/shared/prompts.ts AiLocale):
// their prompts and fixed headings know the text languages up to Simplified
// Chinese; Traditional Chinese (#1057) gets English there until they exist –
// never the Simplified ones.
export const aiLocale = (locale: Locale) => {
  const lang = textLocale(locale);
  return lang === "zh-Hant" ? "en" : lang;
};
// The same for any tag ("zh-Hant-TW" → "zh-Hant", "fr-CA" → "fr"): a second
// subtag of four letters is a script (BCP 47) and stays, a region goes.
export function textLanguage(tag: string): string {
  const [lang, second] = tag.split(/[-_]/);
  return second && /^[A-Za-z]{4}$/.test(second) ? `${lang.toLowerCase()}-${second[0].toUpperCase()}${second.slice(1).toLowerCase()}` : lang.toLowerCase();
}
// Every language with a catalogue (locales/*.json stay for upstream syncs
// and `pnpm run i18n`), for code that reads content written in any of them.
export const CATALOG_LOCALES = Object.keys(LANGUAGES).filter((key): key is Locale => Object.hasOwn(LANGUAGES, key));
// The languages the fork offers: Japanese (the default) and English with its
// US variant. Only these are listed, matched from a browser, cookie or
// profile, or read back from stored settings; any other stored value counts
// as none. German stays the source language of the code (t(de, en)).
export const LOCALES: Locale[] = ["ja", "en", "en-US"];
// Test builds only (the browser specs and most unit tests run in German):
// further catalogue languages, comma-separated, that are recognised like
// offered ones – from the browser, a cookie, the profile, stored settings –
// but not listed. Never set in production. Read on each call, so a test can
// turn it off; the browser gets the value of the build.
const testLocale = (code: string) =>
  !LOCALES.some((value) => value === code) && Object.hasOwn(LANGUAGES, code) &&
  (process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES || "").split(",").some((entry) => entry.trim() === code);
export const LOCALE_COOKIE = "flowplan-lang";

export function isLocale<T>(value: T): value is T & Locale {
  return typeof value === "string" && (LOCALES.some((entry) => entry === value) || testLocale(value));
}
// A language from a request or stored setting: itself when offered, else the default.
export const offeredOr = <T extends string>(locale: T): T | typeof DEFAULT_LOCALE => (isLocale(locale) ? locale : DEFAULT_LOCALE);
export const localeTag = (locale: Locale) => LANGUAGES[locale].tag;
// Numbers with a decimal comma (2,5) rather than a point (2.5).
export const decimalComma = (locale: Locale) => (1.5).toLocaleString(localeTag(locale)).includes(",");
// The first column of calendars: Sunday in the US, Monday elsewhere (ISO 8601).
export const weekStart = (locale: Locale): "monday" | "sunday" => (localeTag(locale) === "en-US" ? "sunday" : "monday");

// Short weekday names of narrow calendar columns, Monday to Sunday. European
// Portuguese writes them in full as "short" ("segunda"), Portuguese calendars
// use the first three letters (#1573). The full stops of abbreviations go.
export const shortWeekdays = (tag: string): string[] => {
  const format = new Intl.DateTimeFormat(tag, { weekday: "short", timeZone: "UTC" });
  // 5 January 2026 was a Monday.
  return Array.from({ length: 7 }, (_, d) => {
    const name = format.format(Date.UTC(2026, 0, 5 + d)).replace(/\.$/, "");
    return tag.startsWith("pt") ? name.slice(0, 3) : name;
  });
};

// In builds that enable Chinese, Traditional script (#1057) matches an explicit "zh-Hant…", or Taiwan,
// Hong Kong and Macau without a script. "zh", "zh-CN", "zh-SG" and
// "zh-Hans…" stay Simplified ("zh"). Until the zh-Hant catalogue is
// translated these browsers get Simplified Chinese too, and zh-Hant only as
// an explicit choice (cookie or profile); the detection switches itself on
// once it is complete (modules/i18n/zh-hant-auto.ts).
const TRADITIONAL_CHINESE = /^zh-(hant|tw|hk|mo)(-|$)/;

// The first supported language of an Accept-Language header, by weight: a
// regional variant for its own region ("en-US"), else the language ("en-AU" → "en").
export function pickLocale(cookie?: string | null, acceptLanguage?: string | null): Locale {
  if (isLocale(cookie)) return cookie;
  const wanted = (acceptLanguage || "")
    .split(",")
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(";");
      const q = Number(params.find((p) => p.trim().startsWith("q="))?.split("=")[1] ?? 1);
      return { tag: tag.trim().toLowerCase(), q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((x) => x.tag && x.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const { tag: raw } of wanted) {
    const tag = raw.replaceAll("_", "-");
    if (TRADITIONAL_CHINESE.test(tag) && zhHantAutoDetect() && isLocale("zh-Hant")) return "zh-Hant";
    const variant = LOCALES.find((l) => l.includes("-") && l.toLowerCase() === tag);
    if (variant) return variant;
    const lang = tag.slice(0, 2);
    if (isLocale(lang)) return lang;
  }
  return DEFAULT_LOCALE;
}

// An English text may carry a context after "||" ("Open||status"): English
// shows the part before it, the catalogues use the whole text as the key. So
// one English word with two meanings ("Open" as a state and as an action)
// gets two translations.
export const englishText = (en: string) => {
  const at = en.indexOf("||");
  return at < 0 ? en : en.slice(0, at);
};

export const translate = (locale: Locale) => {
  // Texts missing from the American catalogue are the same in both.
  const lang = locale === "en-US" ? locale : textLocale(locale);
  return (de: string, en: string) => (lang === "de" ? de : englishText(lang === "en" ? en : translateCatalog(lang, en, de)));
};
