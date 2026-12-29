// Languages of the interface. German and English sit next to each other in
// the code – t("Anmelden", "Sign in") – and every further language is a
// catalogue in locales/<code>.json keyed by the English text, maintained
// with `npm run i18n` and any translation tool (docs: Translations). A text
// missing from a catalogue shows in English. The language comes from the
// "flowplan-lang" cookie (the reader's or the profile's choice) or the
// browser; English for languages Flowplan does not speak.
import { translateCatalog } from "./i18n-catalogs";
import { zhHantAutoDetect } from "./zh-hant-auto";

// To add a language: its catalogue in locales/, an entry here and a loader
// in lib/i18n-catalogs-server.ts. `tag` formats dates and numbers; `flag` stands for
// the language in the language menus (the country of `tag`). A regional
// variant ("en-US") shows the texts of its language (textLocale) and differs
// in `tag` – dates, numbers, the first day of the week – and in spelling:
// the English texts are British, the American ones are generated from them
// (lib/american-english.mjs, `npm run i18n`) into a small catalogue with
// only the texts that differ. A script variant ("zh-Hant", #1057) is a language of its own
// with its own catalogue: its texts are not those of "zh" (Simplified). So is
// Brazilian Portuguese ("pt-BR"), a region in form only: "pt" is European.
export const LANGUAGES = {
  de: { name: "Deutsch", tag: "de-DE", flag: "🇩🇪" },
  en: { name: "English", tag: "en-GB", flag: "🇬🇧" },
  "en-US": { name: "English (US)", tag: "en-US", flag: "🇺🇸" },
  es: { name: "Español", tag: "es-ES", flag: "🇪🇸" },
  fr: { name: "Français", tag: "fr-FR", flag: "🇫🇷" },
  hi: { name: "हिन्दी", tag: "hi-IN", flag: "🇮🇳" },
  ko: { name: "한국어", tag: "ko-KR", flag: "🇰🇷" },
  pl: { name: "Polski", tag: "pl-PL", flag: "🇵🇱" },
  pt: { name: "Português (Portugal)", tag: "pt-PT", flag: "🇵🇹" },
  "pt-BR": { name: "Português (Brasil)", tag: "pt-BR", flag: "🇧🇷" },
  zh: { name: "简体中文", tag: "zh-CN", flag: "🇨🇳" },
  ru: { name: "Русский", tag: "ru-RU", flag: "🇷🇺" },
  "zh-Hant": { name: "繁體中文", tag: "zh-Hant-TW", flag: "🇹🇼" },
} as const;
export type Locale = keyof typeof LANGUAGES;
// Catalogues being translated at translate.flowplan.org that are not offered
// yet: their file in locales/ gets every new text (npm run i18n), but the
// language joins LANGUAGES only once most of it is translated (about 80 %) –
// until then nobody sees a half-English interface. Russian joined in #422.
// The exception: Traditional Chinese (zh-Hant, #1057) is offered from the
// start by the maintainer's decision, its untranslated texts in English
// (README: Translations, docs: Languages – "in progress").
export const IN_TRANSLATION: readonly string[] = [];
// The language of the texts: a regional variant shares its language's
// ("en-US" → "en"), a script variant and Brazilian Portuguese keep their
// own ("zh-Hant", "pt-BR").
export type TextLocale = Exclude<Locale, "en-US">;
// The language path of docs.flowplan.org for a UI language (#367): German,
// English, and French and Chinese (a translated first-steps page, the
// rest in English with a note); Russian and others read the English docs.
export const docsLanguage = (locale: string): "de" | "en" | "fr" | "zh" => (locale === "de" || locale === "fr" || locale === "zh" ? locale : "en");
export const textLocale = (locale: Locale) => textLanguage(locale) as TextLocale;
// The language AI features answer and label in (lib/ai/prompts.ts AiLocale):
// their prompts and fixed headings know the text languages up to Simplified
// Chinese; Traditional Chinese (#1057) gets English there until they exist –
// never the Simplified ones.
export const aiLocale = (locale: Locale) => {
  const lang = textLocale(locale);
  return lang === "zh-Hant" ? "en" : lang;
};
// The same for any tag ("zh-Hant-TW" → "zh-Hant", "fr-CA" → "fr"): a second
// subtag of four letters is a script (BCP 47) and stays, a region goes –
// except Brazil's ("pt-BR"), whose texts are its own.
export function textLanguage(tag: string): string {
  const [lang, second] = tag.split(/[-_]/);
  if (lang.toLowerCase() === "pt" && second?.toLowerCase() === "br") return "pt-BR";
  return second && /^[A-Za-z]{4}$/.test(second) ? `${lang.toLowerCase()}-${second[0].toUpperCase()}${second.slice(1).toLowerCase()}` : lang.toLowerCase();
}
export const LOCALES = Object.keys(LANGUAGES) as Locale[];
export const LOCALE_COOKIE = "flowplan-lang";

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && Object.hasOwn(LANGUAGES, value);
}
export const localeTag = (locale: Locale) => LANGUAGES[locale].tag;
// Numbers with a decimal comma (2,5) rather than a point (2.5).
export const decimalComma = (locale: Locale) => (1.5).toLocaleString(localeTag(locale)).includes(",");
// The first column of calendars: Sunday in the US, Brazil and Korea, Monday elsewhere (ISO 8601).
export const weekStart = (locale: Locale): "monday" | "sunday" => (locale === "en-US" || locale === "pt-BR" || locale === "ko" ? "sunday" : "monday");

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

// Chinese in Traditional script (#1057): an explicit "zh-Hant…", or Taiwan,
// Hong Kong and Macau without a script. "zh", "zh-CN", "zh-SG" and
// "zh-Hans…" stay Simplified ("zh"). Until the zh-Hant catalogue is
// translated these browsers get Simplified Chinese too, and zh-Hant only as
// an explicit choice (cookie or profile); the detection switches itself on
// once it is complete (lib/zh-hant-auto.ts).
const TRADITIONAL_CHINESE = /^zh-(hant|tw|hk|mo)(-|$)/;

// The first supported language of an Accept-Language header, by weight: a
// regional variant for its own region ("en-US", "pt-BR"), else the language
// ("en-AU" → "en", "pt" and "pt-AO" → "pt").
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
    if (TRADITIONAL_CHINESE.test(tag)) return zhHantAutoDetect() ? "zh-Hant" : "zh";
    const variant = LOCALES.find((l) => l.includes("-") && l.toLowerCase() === tag);
    if (variant) return variant;
    const lang = tag.slice(0, 2);
    if (isLocale(lang)) return lang;
  }
  return "en";
}

// An English text may carry a context after "||" ("Open||status"): English
// shows the part before it, the catalogues use the whole text as the key. So
// one English word with two meanings ("Open" as a state and as an action)
// gets two translations.
export const englishText = (en: string) => {
  const at = en.lastIndexOf("||");
  // Only a context at the very end: a name in the text may hold "||" too.
  return at < 1 || !/^[a-z\d][\w -]*$/i.test(en.slice(at + 2)) ? en : en.slice(0, at);
};

export const translate = (locale: Locale) => {
  // Texts missing from the American catalogue are the same in both.
  const lang = locale === "en-US" ? locale : textLocale(locale);
  return (de: string, en: string) => (lang === "de" ? de : englishText(lang === "en" ? en : translateCatalog(lang, en, de)));
};
