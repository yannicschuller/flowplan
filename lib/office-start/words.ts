// The texts of the office files to start from (lib/office-start/): German and
// English stand next to each other where they are used, every further language
// in texts/<code>.json, keyed by the English text like the catalogues in
// locales/ – but apart from them: only the server needs these, the browser
// loads the others. Changing or adding a text: change every texts/*.json with
// it (tests/office-start.test.ts names what is missing).
import { decimalComma, localeTag, textLocale, type Locale, type TextLocale } from "../i18n";
import es from "./texts/es.json";
import fr from "./texts/fr.json";
import hi from "./texts/hi.json";
import ko from "./texts/ko.json";
import pl from "./texts/pl.json";
import pt from "./texts/pt.json";
import ptBR from "./texts/pt-BR.json";
import ru from "./texts/ru.json";
import zh from "./texts/zh.json";
import zhHant from "./texts/zh-Hant.json";

export const OFFICE_START_TEXTS: Record<Exclude<TextLocale, "de" | "en">, Record<string, string>> = { es, fr, hi, ko, pl, pt, "pt-BR": ptBR, ru, zh, "zh-Hant": zhHant };
// Where the American text is another one, not only spelled differently.
const AMERICAN: Record<string, string> = { "[Town, postcode]": "[City, state, ZIP code]" };

// How a language writes: dates as in its country, amounts with a currency only
// where the language stands for one (a wrong one on an invoice is worse than
// none), and system fonts of Windows and Office for scripts Calibri lacks.
const DAY_FIRST = "dd/mm/yyyy",
  PLAIN = "#,##0.00";
type Way = { date: string; money: string; asian?: string; complex?: string };
const WAYS: Record<TextLocale, Way> = {
  de: { date: "dd.mm.yyyy", money: `${PLAIN}\\ "€"` },
  en: { date: "yyyy-mm-dd", money: PLAIN },
  es: { date: DAY_FIRST, money: PLAIN },
  fr: { date: DAY_FIRST, money: `${PLAIN}\\ "€"` },
  hi: { date: DAY_FIRST, money: `"₹"${PLAIN}`, complex: "Nirmala UI" },
  ko: { date: "yyyy-mm-dd", money: `"₩"#,##0`, asian: "Malgun Gothic" },
  pl: { date: "dd.mm.yyyy", money: `${PLAIN}\\ "zł"` },
  pt: { date: DAY_FIRST, money: `${PLAIN}\\ "€"` },
  "pt-BR": { date: DAY_FIRST, money: `"R$"\\ ${PLAIN}` },
  ru: { date: "dd.mm.yyyy", money: `${PLAIN}\\ "₽"` },
  zh: { date: "yyyy/mm/dd", money: `"¥"${PLAIN}`, asian: "Microsoft YaHei" },
  "zh-Hant": { date: "yyyy/mm/dd", money: PLAIN, asian: "Microsoft JhengHei" },
};
// `lang`: the tag as Office knows it ("zh-TW", without the script).
// `face`: the one font a cell of a spreadsheet has. `zero`: an amount to fill
// in. `weekdays`: from Sunday.
export type Form = Way & { lang: string; face: string; zero: string; weekdays: string[] };
// word("Betrag", "Amount"); a number to put in stands for {0}.
export type Words = ((de: string, en: string, n?: number) => string) & { form: Form };

export function wordsOf(locale: Locale): Words {
  const language = textLocale(locale),
    way = WAYS[language],
    texts = language === "de" || language === "en" ? null : OFFICE_START_TEXTS[language];
  const day = new Intl.DateTimeFormat(localeTag(locale), { weekday: "long", timeZone: "UTC" });
  const form: Form = {
    ...way,
    lang: localeTag(locale).replace(/-[A-Z][a-z]{3}(?=-)/, ""),
    face: way.asian ?? way.complex ?? "Calibri",
    zero: decimalComma(locale) ? "[0,00]" : "[0.00]",
    // 1 January 2023 was a Sunday.
    weekdays: [1, 2, 3, 4, 5, 6, 7].map((n) => day.format(Date.UTC(2023, 0, n))),
  };
  const word = (de: string, en: string, n?: number) => {
    const text = language === "de" ? de : (locale === "en-US" ? AMERICAN : texts)?.[en] ?? en;
    return n === undefined ? text : text.replace("{0}", String(n));
  };
  return Object.assign(word, { form });
}
