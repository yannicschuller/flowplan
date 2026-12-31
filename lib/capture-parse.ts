// Inline shorthand of quick capture: "Angebot schreiben morgen 15 Uhr
// #kunde @anna !hoch >Website" – a due date (with time), tags, a person, a
// priority and linked records (#821), in German, English, French and Korean. The
// desktop app's capture window shows them as chips under the text (POST
// /api/capture/preview) and the same parse runs again when the capture is
// saved (lib/desktop-capture.ts), so there is one parser for every client.
//
// Two steps, both plain functions without database access:
//   1. tokens(text, context)  – what the text says (a date, #tags, @names,
//      !priority, >record) with its place in the text;
//   2. mapTokens(…)           – onto the properties the target database
//      actually has (its due date property, a multi-select with that tag
//      as an option, a person property, a select with priority options).
// What the target cannot take stays in the text. A chip the person removed
// (its id in `literal`) stays in the text as typed.
//
// ">Title" (#821) links a record of a relation property's database: the
// titles to match come in the context (`relations`, looked up by the server
// with relationQueries() – only records the person may read), so the
// parser itself stays without database access. ">Projekt: 094 - Højkant"
// names the relation property first.
//
// An end (#834): a time range ("15:00-15:30", "von 15 bis 16 Uhr", "from
// 3pm to 4:30pm", "de 15h à 16h") or a duration with a start time ("for
// 30m", "für 2 Std.", "pendant 1h", "(30 min)") is an "end" token. It goes
// into the end date property that belongs to the start's property (see
// endProperty()); without one it stays text.
//
// A moment from now (#1266): "in 30 min", "in 2 Stunden", "in 1h30", "in
// an hour", "dans une demi-heure" – a date with its time, now plus that
// long in the person's time zone (`zone`, `now` in the context; without a
// zone the words stay text). "for 30 min" stays a duration.
//
// "#Heading" (#1122): into a page or the journal (no database, so "#" is
// no tag there) "#word" in the first line names an existing heading of the
// page (`headings` in the context, h1–h3 in document order): the capture
// goes to the end of that heading's section. Case, accents and the spaces of
// the heading (typed as "-" or "_") do not matter; the first match counts.
//
// Korean (#1997): "내일 15시", "다음 주 월요일", "오후 3시 30분", "12월 5일",
// "15시부터 16시까지", "30분 동안" and "2시간 후". Its own rules (KO_* below):
// they only match Hangul, so no other language reads differently.
import { guessDueField } from "./database-settings-schema";

export type CaptureTokenKind = "date" | "end" | "tag" | "person" | "priority" | "relation" | "heading";
// A record ">Title" can link: one of a relation property's database.
export type CaptureRecord = { id: string; title: string };
export type RelationMatch = { field: { id: string; name: string }; id: string; title: string };
export type HeadingMatch = { index: number; title: string };
export type CaptureToken = {
  // Stable while the text around it changes: kind and the words as typed.
  id: string;
  kind: CaptureTokenKind;
  raw: string;
  start: number;
  end: number;
  // date: { date: YYYY-MM-DD, time?: HH:MM }; end: { date, time } (the
  // next day over midnight); tag/person: the word without
  // # or @; priority: 1 (urgent) … 4 (low); relation: the records it may
  // mean (one: found; more: ambiguous, the preview offers them); heading:
  // the heading's place in `headings` and its text (#1122).
  value: { date: string; time?: string } | string | number | { matches: RelationMatch[] } | HeadingMatch;
  // A date token that is only a time ("15 Uhr": today at 15:00). A task
  // line's date suggestion (#996, lib/task-date-suggest.ts) leaves it out.
  timeOnly?: true;
};
export type ParseContext = {
  today: string;
  // "de" | "en" | "fr" | "ko": decides 12/24 (December 24 in English and
  // Korean, 12 December otherwise). Without it a text in Hangul is Korean.
  locale?: string;
  // Chip ids the person removed: kept as text.
  literal?: readonly string[];
  // Relation properties with the records ">" may link (`records`).
  relations?: readonly CaptureProperty[];
  // A page's headings (#1122): "#word" may name one of them. Only given for
  // a page or the journal's day; a database's "#" is a tag.
  headings?: readonly string[];
  // #1266: the person's time zone (IANA) and the moment (epoch ms, default
  // now) "in 30 min", "in 2 Stunden" count from. Without a zone they stay text.
  zone?: string;
  now?: number;
};

export const MAX_PARSE_TEXT = 20_000;
export const MAX_LITERAL = 50;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ---- Dates ----

const pad = (n: number) => String(n).padStart(2, "0");
function addDays(day: string, n: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
function validDay(y: number, m: number, d: number) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1000 && y <= 9999)) return null;
  const value = `${y}-${pad(m)}-${pad(d)}`;
  return new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value ? value : null;
}
// A day without a year: this year, or next year once it has passed.
function upcoming(today: string, m: number, d: number) {
  const year = Number(today.slice(0, 4));
  const value = validDay(year, m, d);
  if (value && value >= today) return value;
  return validDay(year + 1, m, d);
}

// Sunday = 0, as getUTCDay.
const WEEKDAYS: Record<string, number> = {
  sonntag: 0, montag: 1, dienstag: 2, mittwoch: 3, donnerstag: 4, freitag: 5, samstag: 6, sonnabend: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  dimanche: 0, lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6,
  so: 0, mo: 1, di: 2, mi: 3, do: 4, fr: 5, sa: 6,
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};
// Abbreviations only with a dot or as the whole English short form.
const SHORT_WEEKDAYS = new Set(["so", "mo", "di", "mi", "do", "fr", "sa"]);
// The English short forms are words elsewhere ("mon" in French): without a
// dot or a word before them ("next", "by") only in English, and "sun",
// "sat" and "wed", English words too, not even there.
const ENGLISH_SHORT = new Set(["sun", "mon", "tue", "wed", "thu", "fri", "sat"]);
const WORD_SHORT = new Set(["sun", "sat", "wed"]);
const MONTHS: Record<string, number> = {
  januar: 1, jänner: 1, februar: 2, märz: 3, april: 4, mai: 5, juni: 6, juli: 7, august: 8, september: 9, oktober: 10, november: 11, dezember: 12,
  january: 1, february: 2, march: 3, may: 5, june: 6, july: 7, october: 10, december: 12,
  janvier: 1, février: 2, mars: 3, avril: 4, juin: 6, juillet: 7, août: 8, septembre: 9, octobre: 10, novembre: 11, décembre: 12,
  jan: 1, feb: 2, fév: 2, mär: 3, mar: 3, apr: 4, avr: 4, jun: 6, jul: 7, juil: 7, aug: 8, sep: 9, sept: 9, okt: 10, oct: 10, nov: 11, dez: 12, dec: 12, déc: 12,
};
const MONTH_NAMES = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const WEEKDAY_NAMES = Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length).join("|");
const NUMBER_WORDS: Record<string, number> = {
  ein: 1, eine: 1, einem: 1, einer: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10,
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10,
};
const COUNT = `(\\d{1,3}|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")})`;
const count = (value: string) => (/^\d+$/.test(value) ? Number(value) : NUMBER_WORDS[value.toLowerCase()] || 0);

// Words in front of a date that belong to it ("bis morgen", "due friday",
// "pour demain") and go with it out of the title.
const LEAD = "(?:(?:bis\\s+(?:zum\\s+|zur\\s+)?|am\\s+|ab\\s+|fällig\\s+(?:am\\s+)?|on\\s+|by\\s+|due\\s+(?:on\\s+|by\\s+)?|until\\s+|le\\s+|pour\\s+(?:le\\s+)?|d'ici\\s+(?:le\\s+)?|avant\\s+(?:le\\s+)?)\\s*)?";
const B = "(?<![\\p{L}\\p{N}_])";
const E = "(?![\\p{L}\\p{N}_])";

// ---- Korean (#1997) ----

// A particle belongs to the date it follows ("내일까지", "월요일에"); any other
// letter after it makes another word ("오늘의", "3시간"). Dates and times are
// also written without a space between them ("내일오후 3시").
const KO_END = `(?:까지|부터|에)?(?:${E}|(?=(?:오전|오후|아침|저녁|새벽|낮|밤|정오)|\\d{1,2}시(?!간)))`;
const KO_TIME_START = "(?:(?<![\\p{L}\\p{N}_])|(?<=(?:오늘|내일|모레|요일|\\d일)))";
const KO_WEEKDAYS = "일월화수목금토";
const KO_WEEKDAY = `([${KO_WEEKDAYS}])요일`;
const KO_PART = "오전|오후|아침|저녁|새벽|낮|밤";
const KO_HOURS = ["", "한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열", "열한", "열두"];
// "3시 30분", "3시 반"; the hour also as a word after 오전/오후 ("오후 세 시").
const koClock = `(?:(${KO_PART})\\s*)?(?:(\\d{1,2})|(${KO_HOURS.slice(1).reverse().join("|")}))\\s?시(?!간)(?:\\s?(?:(\\d{1,2})\\s?분|(반)))?`;
// The hour of the day an hour with 오전, 오후, 저녁 … means; null when it
// does not say which day ("밤 12시": the midnight before or after).
function koHour(part: string | undefined, hour: number): number | null {
  if (!part || hour > 12) return hour;
  if (hour < 1) return null;
  if (part === "오전") return hour % 12;
  if (part === "오후") return (hour % 12) + 12;
  if (part === "아침") return hour >= 5 && hour <= 11 ? hour : null;
  if (part === "새벽") return hour <= 6 ? hour : null;
  if (part === "낮") return hour === 12 ? 12 : hour <= 5 ? hour + 12 : hour >= 10 ? hour : null;
  if (part === "저녁") return hour >= 5 && hour <= 11 ? hour + 12 : null;
  return hour >= 6 && hour <= 11 ? hour + 12 : null;
}
function koTime([part, digits, word, minutes, half]: (string | undefined)[], inherited?: string): string | null {
  // A bare word needs its part of the day ("한시" is a word of its own).
  if (word && !part) return null;
  const hour = koHour(part || inherited, digits ? Number(digits) : KO_HOURS.indexOf(word || ""));
  return hour === null ? null : hm(hour, half ? 30 : Number(minutes || 0));
}

type DateRule = { re: RegExp; day: (m: RegExpExecArray, today: string, locale: string) => string | null };
const rule = (source: string, day: DateRule["day"]): DateRule => ({ re: new RegExp(`${B}${LEAD}${source}${E}`, "giu"), day });
const nextWeekday = (today: string, wanted: number, skipToday = true) => {
  const delta = (wanted - weekday(today) + 7) % 7;
  return addDays(today, delta === 0 && skipToday ? 7 : delta);
};
const koRule = (source: string, day: DateRule["day"]): DateRule => ({ re: new RegExp(`${B}${source}${KO_END}`, "gu"), day });
const KO_DATE_RULES: DateRule[] = [
  koRule("(?:내일\\s?모레|모레)", (_m, t) => addDays(t, 2)),
  // "오늘 밤", but "오늘 밤 11시" leaves 밤 to the time.
  koRule("오늘(?:\\s?(?:저녁|밤)(?!\\s*\\d))?", (_m, t) => t),
  koRule("내일", (_m, t) => addDays(t, 1)),
  // The week starts on Monday: "다음 주 금요일" is the Friday of next week,
  // "다음 주" its Monday; "이번 주 금요일" and "금요일" the next one.
  koRule(`(다다음|다음|이번)\\s?주(?:\\s?${KO_WEEKDAY})?`, (m, t) => {
    const wanted = m[2] ? KO_WEEKDAYS.indexOf(m[2]) : 1;
    if (m[1] === "이번") return m[2] ? nextWeekday(t, wanted, false) : null;
    return addDays(nextWeekday(t, 1), (m[1] === "다다음" ? 7 : 0) + ((wanted + 6) % 7));
  }),
  koRule(`(?:다음\\s?)?${KO_WEEKDAY}`, (m, t) => nextWeekday(t, KO_WEEKDAYS.indexOf(m[1]))),
  // "다음 달" (its first day), "다음 달 5일"
  koRule("다음\\s?달(?:\\s?(\\d{1,2})일)?", (m, t) => {
    const [y, month] = [Number(t.slice(0, 4)), Number(t.slice(5, 7))];
    return validDay(month === 12 ? y + 1 : y, month === 12 ? 1 : month + 1, Number(m[1] || 1));
  }),
  // "3일 후", "2주 뒤", "일주일 후"
  koRule("(?:(\\d{1,3})\\s?(일|주일|주)|(일주일))\\s?(?:후|뒤)", (m, t) => {
    const n = m[3] ? 1 : Number(m[1]);
    return n && n <= 400 ? addDays(t, m[3] || m[2] !== "일" ? n * 7 : n) : null;
  }),
  // "12월 5일", "2026년 12월 5일", also with the weekday behind it: "12월 5일(토)"
  koRule(`(?:(\\d{4})년\\s?)?(\\d{1,2})월\\s?(\\d{1,2})일(?:\\s?\\([${KO_WEEKDAYS}]\\)|\\s?${KO_WEEKDAY})?`, (m, t) => (m[1] ? validDay(Number(m[1]), Number(m[2]), Number(m[3])) : upcoming(t, Number(m[2]), Number(m[3])))),
  // "2026. 12. 5."
  rule("(\\d{4})\\.\\s?(\\d{1,2})\\.\\s?(\\d{1,2})\\.?", (m, _t, locale) => (locale === "ko" ? validDay(Number(m[1]), Number(m[2]), Number(m[3])) : null)),
];
const DATE_RULES: DateRule[] = [
  rule("(?:day\\s+after\\s+tomorrow|übermorgen|après-demain|apres-demain)", (_m, t) => addDays(t, 2)),
  rule("(?:heute\\s+abend|heute|today|aujourd'hui|aujourd’hui|tonight|ce\\s+soir)", (_m, t) => t),
  rule("(?:morgen|tomorrow|demain)", (_m, t) => addDays(t, 1)),
  // Next week: its Monday.
  rule("(?:nächste\\s+woche|kommende\\s+woche|next\\s+week|(?:la\\s+)?semaine\\s+prochaine)", (_m, t) => nextWeekday(t, 1)),
  rule("(?:nächsten\\s+monat|next\\s+month|(?:le\\s+)?mois\\s+prochain)", (_m, t) => {
    const [y, m] = [Number(t.slice(0, 4)), Number(t.slice(5, 7))];
    return validDay(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1);
  }),
  rule(`(?:in|dans)\\s+${COUNT}\\s+(tagen|tag|days?|jours?|wochen|woche|weeks?|semaines?)`, (m, t) => {
    const n = count(m[1]);
    if (!n || n > 400) return null;
    return addDays(t, /^(w|s)/i.test(m[2]) ? n * 7 : n);
  }),
  // "nächsten Montag", "next friday", "vendredi prochain", "am Montag", "Mo."
  rule(`(?:(?:nächsten|nächster|kommenden|diesen|next|this|ce)\\s+)?(${WEEKDAY_NAMES})(\\.)?(?:\\s+prochain)?`, (m, t, locale) => {
    const name = m[1].toLowerCase();
    if (SHORT_WEEKDAYS.has(name) && !m[2]) return null;
    const qualified = m[0].trim().length > m[1].length;
    if (ENGLISH_SHORT.has(name) && !m[2] && !qualified && (locale !== "en" || WORD_SHORT.has(name))) return null;
    return nextWeekday(t, WEEKDAYS[name]);
  }),
  // ISO: 2026-12-24
  rule("(\\d{4})-(\\d{2})-(\\d{2})", (m) => validDay(Number(m[1]), Number(m[2]), Number(m[3]))),
  // 24.12. / 24.12.2026 / 24.12.26
  rule("(\\d{1,2})\\.(\\d{1,2})\\.(?:(\\d{4}|\\d{2})(?![.\\d]))?", (m, t, locale) => {
    // Korean: month first ("12.5.").
    if (locale === "ko") return m[3] ? null : upcoming(t, Number(m[1]), Number(m[2]));
    if (!m[3]) return upcoming(t, Number(m[2]), Number(m[1]));
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return validDay(year, Number(m[2]), Number(m[1]));
  }),
  // 24/12, 12/24 (English), with a year
  rule("(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?", (m, t, locale) => {
    // "24/7" alone means "always".
    if (m[0] === "24/7") return null;
    let [a, b] = [Number(m[1]), Number(m[2])];
    // English and Korean: month first, unless the first number cannot be a month.
    const monthFirst = locale === "en" || locale === "ko" ? a <= 12 : b > 12;
    const [month, day] = monthFirst ? [a, b] : [b, a];
    [a, b] = [month, day];
    if (!m[3]) return upcoming(t, a, b);
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return validDay(year, a, b);
  }),
  // 24. Dezember, 24 décembre, 24 Dec 2026
  rule(`(\\d{1,2})\\.?\\s+(${MONTH_NAMES})\\.?(?:\\s+(\\d{4}))?`, (m, t) => {
    const month = MONTHS[m[2].toLowerCase()];
    return m[3] ? validDay(Number(m[3]), month, Number(m[1])) : upcoming(t, month, Number(m[1]));
  }),
  // December 24, Dec 24th, 2026
  rule(`(${MONTH_NAMES})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`, (m, t) => {
    const month = MONTHS[m[1].toLowerCase()];
    return m[3] ? validDay(Number(m[3]), month, Number(m[2])) : upcoming(t, month, Number(m[2]));
  }),
  ...KO_DATE_RULES,
];

// Times: "15 Uhr", "um 15:30", "15.30 Uhr", "3pm", "at 3:30 pm", "15h", "à 15h30", "15:30".
const TIME_RULES: { re: RegExp; time: (m: RegExpExecArray) => string | null }[] = [
  {
    re: new RegExp(`${B}(?:(?:um|gegen|at|à|a|vers)\\s+)?(\\d{1,2})(?:[:.](\\d{2}))?\\s*uhr${E}`, "giu"),
    time: (m) => hm(Number(m[1]), Number(m[2] || 0)),
  },
  {
    re: new RegExp(`${B}(?:(?:at|um|by)\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s*([ap])\\.?m\\.?(?![\\p{L}\\p{N}_])`, "giu"),
    time: (m) => {
      const h = Number(m[1]);
      if (h < 1 || h > 12) return null;
      return hm((h % 12) + (m[3].toLowerCase() === "p" ? 12 : 0), Number(m[2] || 0));
    },
  },
  // "15h30", "à 15h"; a bare "15h" (also a duration: "2h") is WEAK_TIME.
  {
    re: new RegExp(`${B}(?:(?:(?:à|a|vers)\\s+)(\\d{1,2})h(\\d{2})?|(\\d{1,2})h(\\d{2}))${E}`, "giu"),
    time: (m) => (m[1] ? hm(Number(m[1]), Number(m[2] || 0)) : hm(Number(m[3]), Number(m[4]))),
  },
  {
    re: new RegExp(`${B}(?:(?:um|at|à|a|gegen|vers)\\s+)?([01]?\\d|2[0-3]):([0-5]\\d)${E}`, "giu"),
    time: (m) => hm(Number(m[1]), Number(m[2])),
  },
  // Korean: "15시", "오후 3시 30분", "오후 3시 반", "오후 3:30", "정오".
  { re: new RegExp(`${KO_TIME_START}${koClock}(?:까지|부터|에|쯤|경)?${E}`, "gu"), time: (m) => koTime(m.slice(1, 6)) },
  { re: new RegExp(`${KO_TIME_START}(오전|오후)\\s*(\\d{1,2}):([0-5]\\d)(?:까지|부터|에)?${E}`, "gu"), time: (m) => koTime([m[1], m[2], undefined, m[3]]) },
  { re: new RegExp(`${KO_TIME_START}정오(?:까지|부터|에)?${E}`, "gu"), time: () => "12:00" },
];
// "15시부터 16시까지", "오후 3시~4시": the end takes 오전/오후 of the start.
const KO_RANGE = new RegExp(`${KO_TIME_START}(${koClock})((?:\\s*[-–~〜]\\s*|부터\\s*)${koClock}(?:까지)?)${E}`, "gu");
// A bare "15h": a time only right next to a date ("demain 15h").
const WEAK_TIME = [{ re: new RegExp(`${B}(\\d{1,2})h${E}`, "giu"), time: (m: RegExpExecArray) => hm(Number(m[1]), 0) }];
function hm(h: number, m: number) {
  return h >= 0 && h <= 23 && m >= 0 && m <= 59 ? `${pad(h)}:${pad(m)}` : null;
}

type Span = { start: number; end: number; raw: string };

// ---- End times and durations (#834) ----

// One time of a range: "15:00", "15.30", "15h", "15h30", "3pm", "3:30 pm",
// "15 Uhr", or a bare "15" (a time only with a marker at either end).
const ATOM = "(\\d{1,2})(?:([:.])(\\d{2})|(h)(\\d{2})?)?(?:\\s*([ap])\\.?m\\.?)?(\\s*uhr)?";
const RANGE = new RegExp(
  `(?<![\\p{L}\\p{N}_.,:])(?:(?:von|vom|from|de|um|at|ab)\\s+)?(${ATOM})((?:\\s*[-–—]\\s*|\\s+(?:bis|to|until|till|à)\\s+)${ATOM})${E}`,
  "giu",
);
type Atom = { h: number; m: number; mer?: string; strong: boolean; dot: boolean; weak: boolean };
function atomOf([h, sep, dotMin, hMark, hMin, mer, uhr]: (string | undefined)[]): Atom | null {
  // "15.30": minutes in steps of five ("10.12" is rather a day).
  if (sep === "." && Number(dotMin) % 5) return null;
  return {
    h: Number(h),
    m: Number(dotMin || hMin || 0),
    mer: mer?.toLowerCase(),
    strong: sep === ":" || !!hMin || !!mer || !!uhr,
    dot: sep === ".",
    // "15h": a time or a duration ("2-3h").
    weak: !!hMark && !hMin,
  };
}
const to24 = (h: number, mer: string) => (h >= 1 && h <= 12 ? (h % 12) + (mer === "p" ? 12 : 0) : -1);
// The range's two times as minutes of the day, or null.
function rangeTimes(a: Atom, b: Atom): [number, number] | null {
  const hb = b.mer ? to24(b.h, b.mer) : a.mer === "p" && b.h < 12 ? b.h + 12 : b.h;
  let ha = a.mer ? to24(a.h, a.mer) : b.mer && a.h <= 12 ? to24(a.h, b.mer) : a.h;
  // "11-1pm": the start in the morning.
  if (!a.mer && b.mer && a.h <= 12 && ha * 60 + a.m >= hb * 60 + b.m) ha = to24(a.h, "a");
  if (ha < 0 || hb < 0 || ha > 23 || hb > 23 || a.m > 59 || b.m > 59) return null;
  const from = ha * 60 + a.m,
    to = hb * 60 + b.m;
  return from === to ? null : [from, to];
}
// A range: its start (with "von", "from", "de" before it) and its end
// (from the dash or "bis" on); `weak` with only a bare "16h" as marker
// ("15-16h"): a range only next to a date ("2-3h" is a duration).
type Range = { start: Span; end: Span; to: number; from: number; weak: boolean };
function ranges(text: string, taken: Span[]): Range[] {
  const out: Range[] = [];
  RANGE.lastIndex = 0;
  for (let m = RANGE.exec(text); m; m = RANGE.exec(text)) {
    const start = m.index,
      end = m.index + m[0].length;
    if (taken.some((s) => start < s.end && end > s.start)) continue;
    const a = atomOf(m.slice(2, 9)),
      b = atomOf(m.slice(10, 17));
    if (!a || !b) continue;
    const strong = a.strong || b.strong || (a.dot && b.dot);
    if (!strong && !a.weak && !b.weak) continue;
    const times = rangeTimes(a, b);
    if (!times) continue;
    const split = end - m[9].length;
    const lead = m[0].length > m[1].length + m[9].length;
    out.push({
      start: { start, end: split, raw: text.slice(start, split) },
      end: { start: split, end, raw: text.slice(split, end) },
      from: times[0],
      to: times[1],
      weak: !strong && !lead && !(a.weak && b.weak),
    });
  }
  KO_RANGE.lastIndex = 0;
  for (let m = KO_RANGE.exec(text); m; m = KO_RANGE.exec(text)) {
    const start = m.index,
      split = start + m[1].length,
      end = start + m[0].length;
    if (taken.some((s) => start < s.end && end > s.start)) continue;
    const from = koTime(m.slice(2, 7));
    // "오전 11시부터 1시까지": an end before the start is the afternoon.
    const plain = koTime(m.slice(8, 13), m[2]);
    const to = plain && from && !m[8] && m[2] && plain <= from ? koTime(m.slice(8, 13), "오후") : plain;
    if (!from || !to || from === to) continue;
    out.push({ start: { start, end: split, raw: m[1] }, end: { start: split, end, raw: m[7] }, from: minutesOf(from), to: minutesOf(to), weak: false });
  }
  return out;
}

// A duration after "for", "für", "pendant", "pour" or in brackets: "for
// 30m", "for 1.5h", "for 1h30", "für 2 Std.", "für 45 Min", "pendant 1h",
// "for an hour", "(30 min)".
const DUR_H = "(?:hours?|hrs?|h|stunden|stunde|std\\.?|heures?)";
const DUR_M = "(?:minutes?|minuten|mins|min\\.?|m)";
const DUR = `(?:(\\d{1,3}(?:[.,]\\d{1,2})?|(?:an?|one|eine?|une?)(?=\\s))\\s*(${DUR_H}|${DUR_M})(?:(\\d{2})|\\s*(\\d{1,2})\\s*${DUR_M})?|(half\\s+an\\s+hour|(?:eine\\s+)?halbe\\s+stunde|(?:une\\s+)?demi-heure))`;
const DURATION = new RegExp(
  `${B}(?:(?:for|für|fuer|während|pendant|pour|durant)\\s+(?:(?:about|approx\\.?|ca\\.?|circa|etwa|environ)\\s+)?${DUR}${E}|\\(\\s*(?:ca\\.?\\s*)?${DUR}\\s*\\))`,
  "giu",
);
const MAX_DURATION = 7 * 24 * 60;
function durationOf(m: RegExpExecArray) {
  // The groups of the form that matched (after a word or in brackets).
  const [num, unit, attached, spaced, half] = m[1] !== undefined || m[5] !== undefined ? m.slice(1, 6) : m.slice(6, 11);
  if (half) return 30;
  if (!num || !unit) return null;
  const n = /^\d/.test(num) ? Number(num.replace(",", ".")) : 1;
  const extra = Number(attached || spaced || 0);
  const hours = /^(h|st)/i.test(unit);
  if ((!hours && extra) || extra >= 60) return null;
  const minutes = Math.round(hours ? n * 60 + extra : n);
  return minutes >= 1 && minutes <= MAX_DURATION ? minutes : null;
}
function firstDuration(text: string, taken: Span[]) {
  DURATION.lastIndex = 0;
  for (let m = DURATION.exec(text); m; m = DURATION.exec(text)) {
    const start = m.index,
      end = m.index + m[0].length;
    if (taken.some((s) => start < s.end && end > s.start)) continue;
    const minutes = durationOf(m);
    if (minutes) return { start, end, raw: m[0], minutes };
  }
  return koSpan(KO_DURATION, text, taken);
}
// Korean: "30분 동안", "1시간 30분 동안", "2시간 반 동안" (a duration), "30분 후",
// "2시간 뒤" (a moment from now).
const KO_SPAN = `(?:(\\d{1,3}|${KO_HOURS.slice(1).reverse().join("|")})\\s?시간(?:\\s?(?:(\\d{1,2})\\s?분|(반)))?|(\\d{1,3})\\s?분)`;
const KO_DURATION = new RegExp(`${B}${KO_SPAN}\\s?동안${E}`, "gu");
const KO_FROM_NOW = new RegExp(`${B}${KO_SPAN}\\s?(?:후|뒤)(?:에)?${E}`, "gu");
function koSpan(re: RegExp, text: string, taken: Span[]) {
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index,
      end = m.index + m[0].length;
    if (taken.some((s) => start < s.end && end > s.start)) continue;
    const minutes = m[4] ? Number(m[4]) : (Number(m[1]) || KO_HOURS.indexOf(m[1])) * 60 + (m[3] ? 30 : Number(m[2] || 0));
    if (minutes >= 1 && minutes <= MAX_DURATION) return { start, end, raw: m[0], minutes };
  }
  return null;
}
// ---- A moment from now (#1266) ----

// "in 30 min", "in 30 Minuten", "in 2 h", "in 2 Stunden", "in 1 Std.", "in
// 1h30", "in 1,5 Stunden", "in 1 Stunde 30 Minuten", "in an hour", "in
// einer Stunde", "dans une heure", "dans 2 heures", "in einer halben
// Stunde", "in half an hour", "dans une demi-heure", "in anderthalb
// Stunden". A bare "m" only right after the number ("in 30m").
const REL_COUNT = `(\\d{1,3}(?:[.,]\\d{1,2})?|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")})`;
const RELATIVE = new RegExp(
  `${B}(?:in|dans)\\s+(?:${REL_COUNT}(\\s*)(${DUR_H}|${DUR_M})(?:(\\d{2})|\\s*(?:(?:und|and|et)\\s+)?(\\d{1,2})\\s*${DUR_M})?|(einer\\s+halben\\s+stunde|(?:a\\s+)?half\\s+(?:an\\s+)?hour|(?:une\\s+)?demi-heure)|((?:anderthalb|eineinhalb)\\s+stunden))${E}`,
  "giu",
);
function relativeMinutes(m: RegExpExecArray) {
  const [, num, space, unit, attached, spaced, half, oneHalf] = m;
  if (half) return 30;
  if (oneHalf) return 90;
  const numeric = /^\d/.test(num);
  // "in am", "in ah": a number word needs a space before its unit; "in 5 m" is rather metres.
  if ((!numeric && !space) || (unit.toLowerCase() === "m" && space)) return null;
  const n = numeric ? Number(num.replace(",", ".")) : count(num);
  const extra = Number(attached || spaced || 0);
  const hours = /^(h|st)/i.test(unit);
  if (!n || (!hours && extra) || extra >= 60 || (!hours && !Number.isInteger(n))) return null;
  const minutes = Math.round(hours ? n * 60 + extra : n);
  return minutes >= 1 && minutes <= MAX_DURATION ? minutes : null;
}
const wallFormats = new Map<string, Intl.DateTimeFormat>();
// The wall time of an instant in a zone: { date: YYYY-MM-DD, time: HH:MM }, or null for an unknown zone.
function wallTime(at: number, zone: string) {
  let format = wallFormats.get(zone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    } catch {
      return null;
    }
    if (wallFormats.size > 50) wallFormats.clear();
    wallFormats.set(zone, format);
  }
  const parts = Object.fromEntries(format.formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour === "24" ? "00" : parts.hour}:${parts.minute}` };
}
// The first "in 30 min" of the text that is free, as a date with its time.
function firstRelative(text: string, taken: Span[], zone: string, now: number) {
  RELATIVE.lastIndex = 0;
  for (let m = RELATIVE.exec(text); m; m = RELATIVE.exec(text)) {
    const start = m.index,
      end = m.index + m[0].length;
    if (taken.some((s) => start < s.end && end > s.start)) continue;
    const minutes = relativeMinutes(m);
    if (!minutes) continue;
    const value = wallTime(now + minutes * 60_000, zone);
    if (!value) return null;
    return { start, end, raw: m[0], value };
  }
  const korean = koSpan(KO_FROM_NOW, text, taken);
  const value = korean && wallTime(now + korean.minutes * 60_000, zone);
  return value ? { start: korean.start, end: korean.end, raw: korean.raw, value } : null;
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const clock = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
// The end `minutes` after a start (day and HH:MM), the next day(s) over midnight.
function endAfter(day: string, time: string, minutes: number) {
  const total = minutesOf(time) + minutes;
  return { date: addDays(day, Math.floor(total / 1440)), time: clock(total % 1440) };
}
// The end at a time of day: the next day when it is not after the start.
const endAt = (day: string, time: string, to: number) => endAfter(day, time, (to - minutesOf(time) + 1440) % 1440 || 1440);
function firstMatch<T>(text: string, rules: { re: RegExp }[], read: (index: number, m: RegExpExecArray) => T | null, taken: Span[]) {
  let best: (Span & { value: T }) | null = null;
  rules.forEach((r, index) => {
    r.re.lastIndex = 0;
    for (let m = r.re.exec(text); m; m = r.re.exec(text)) {
      const start = m.index,
        end = m.index + m[0].length;
      if (!m[0].trim() || taken.some((s) => start < s.end && end > s.start)) continue;
      const value = read(index, m);
      if (value === null) continue;
      // The earliest in the text; at the same place the longest.
      if (!best || start < best.start || (start === best.start && end > best.end)) best = { start, end, raw: m[0], value };
      break;
    }
  });
  return best as (Span & { value: T }) | null;
}

// ---- Tokens ----

// (Combining marks inside a name: the vowel signs of Hindi, #1251.)
const TAG = /(^|[\s(,;])#([\p{L}\p{N}_][\p{L}\p{M}\p{N}_\-/]*)/gu;
const PERSON = /(^|[\s(,;])@([\p{L}\p{N}_][\p{L}\p{M}\p{N}_.\-]*)/gu;
const PRIORITY_WORDS: Record<string, number> = {
  dringend: 1, urgent: 1, urgente: 1, kritisch: 1, critical: 1, critique: 1, asap: 1,
  hoch: 2, high: 2, haute: 2, haut: 2, wichtig: 2, important: 2, élevée: 2, elevee: 2,
  mittel: 3, medium: 3, moyenne: 3, moyen: 3, normal: 3, normale: 3,
  niedrig: 4, low: 4, basse: 4, bas: 4, faible: 4, gering: 4,
  "1": 1, "2": 2, "3": 3, "4": 4, p1: 1, p2: 2, p3: 3, p4: 4,
};
const PRIORITY = /(^|[\s(,;])(!{2,3}|!(\p{L}+|\d|p\d))(?=$|[\s.,;:)!?])/giu;

const tokenId = (kind: CaptureTokenKind, raw: string) => `${kind}:${raw.trim().replace(/\s+/g, " ").toLocaleLowerCase()}`;

// ---- ">Title": a linked record (#821) ----

// ">" at the start of a word, right before its first character ("a > b"
// and "->" are no records).
const RELATION = /(^|[\s(,;])>(?=[^\s>])/gu;
// Words after ">" that start something else end the title.
const RELATION_STOP = /^[>#@]/;
const MAX_RELATION_WORDS = 12;
const MIN_PARTIAL = 2;
const MAX_CANDIDATES = 8;
// "Projekt: 094 - Højkant": a property name before the colon.
const NAMED = /^([^:\n>#@]{1,80}?)\s*:\s*/u;

// What the server has to look up: per ">", the first word of the title as
// it is compared (normalised), with and without a property name before it.
// A record can only match when its title contains one of these.
export function relationQueries(raw: string) {
  const text = String(raw).slice(0, MAX_PARSE_TEXT);
  const out = new Set<string>();
  for (const m of text.matchAll(RELATION)) {
    const start = m.index! + m[1].length + 1;
    const end = text.indexOf("\n", start);
    const line = text.slice(start, end < 0 ? text.length : end);
    const named = NAMED.exec(line);
    for (const rest of named ? [line, line.slice(named[0].length)] : [line])
      for (const word of rest.split(/\s+/)) {
        if (RELATION_STOP.test(word)) break;
        const n = norm(word);
        if (n) {
          out.add(n.split(" ")[0]);
          break;
        }
      }
    if (out.size >= 20) break;
  }
  return [...out];
}

type Matched = { end: number; matches: RelationMatch[] };
// The longest run of words after ">" that names a record: an exact title
// first (the longest run that is one), then – only when no run is a title –
// the longest run that starts or is contained in titles. One record: found;
// more for that run: ambiguous (its candidates).
function matchRelation(text: string, start: number, relations: readonly CaptureProperty[]): Matched | null {
  const lineEnd = text.indexOf("\n", start);
  const line = text.slice(start, lineEnd < 0 ? text.length : lineEnd);
  const words: number[] = [];
  for (const m of line.matchAll(/\S+/g)) {
    if (RELATION_STOP.test(m[0]) || words.length >= MAX_RELATION_WORDS) break;
    // Punctuation after the title is not part of it ("…>Højkant, then").
    const word = m[0].replace(/[,.;:!?)]+$/u, "");
    words.push(start + m.index! + (word.length || m[0].length));
  }
  const pool = relations
    .flatMap((f) => (f.records || []).map((r) => ({ field: { id: f.id, name: f.name }, id: r.id, title: r.title, key: norm(r.title) })))
    .filter((r) => r.key);
  const result = (end: number, list: typeof pool): Matched => {
    const seen = new Set<string>();
    const unique = list.filter((r) => !seen.has(`${r.field.id}:${r.id}`) && !!seen.add(`${r.field.id}:${r.id}`));
    return { end, matches: unique.slice(0, MAX_CANDIDATES).map(({ field, id, title }) => ({ field, id, title })) };
  };
  const runs = words.map((end) => ({ end, key: norm(text.slice(start, end)) })).reverse();
  for (const run of runs) {
    if (!run.key) continue;
    const exact = pool.filter((r) => r.key === run.key);
    if (exact.length) return result(run.end, exact);
  }
  for (const run of runs) {
    if (run.key.length < MIN_PARTIAL) continue;
    const prefix = pool.filter((r) => r.key.startsWith(run.key));
    const partial = prefix.length ? prefix : pool.filter((r) => r.key.includes(run.key));
    if (partial.length) return result(run.end, partial);
  }
  return null;
}
// Every ">" that names a record of the target's relation properties.
function relationTokens(text: string, relations: readonly CaptureProperty[]) {
  const found: (Span & { value: { matches: RelationMatch[] } })[] = [];
  if (!relations.some((f) => f.records?.length)) return found;
  for (const m of text.matchAll(RELATION)) {
    const at = m.index! + m[1].length;
    if (found.some((f) => at < f.end)) continue;
    let start = at + 1;
    let scope = relations;
    // A property name before a colon picks that relation property.
    const named = NAMED.exec(text.slice(start, start + 120));
    if (named) {
      const wanted = norm(named[1]);
      const fields = relations.filter((f) => norm(f.name) === wanted);
      if (fields.length) {
        scope = fields;
        start += named[0].length;
      }
    }
    const matched = matchRelation(text, start, scope);
    if (matched) found.push({ start: at, end: matched.end, raw: text.slice(at, matched.end), value: { matches: matched.matches } });
  }
  return found;
}

// Everything the text says, in the order it says it. One date (the first;
// a time next to it belongs to it), every tag and person, one priority.
export function tokens(raw: string, context: ParseContext): CaptureToken[] {
  const text = String(raw).slice(0, MAX_PARSE_TEXT);
  if (!DAY.test(context.today)) return [];
  const locale = (context.locale || (/[가-힣]/.test(text) ? "ko" : "de")).slice(0, 2).toLowerCase();
  const found: CaptureToken[] = [];
  const taken: Span[] = [];
  const push = (kind: CaptureTokenKind, span: Span, value: CaptureToken["value"]) => {
    found.push({ id: tokenId(kind, span.raw), kind, raw: span.raw.trim(), start: span.start + (span.raw.length - span.raw.trimStart().length), end: span.end - (span.raw.length - span.raw.trimEnd().length), value });
    taken.push(span);
  };
  const free = (start: number, end: number) => !taken.some((s) => start < s.end && end > s.start);
  // Linked records first: their titles may hold dates, numbers or words
  // like "high" ("094 - Højkant", "Launch 24.12.").
  for (const span of relationTokens(text, context.relations || [])) push("relation", span, span.value);
  // Tags, people and the priority next: "#2026-12-24" is a tag, not a date.
  const firstLine = text.indexOf("\n") < 0 ? text.length : text.indexOf("\n");
  for (const m of text.matchAll(TAG)) {
    const start = m.index! + m[1].length;
    const word = m[2].replace(/[-/]+$/, "");
    if (/^\d+$/.test(word)) continue; // "#27" is an issue number
    // The first "#word" of the first line that names a heading of the page (#1122).
    const heading = context.headings && start < firstLine && !found.some((t) => t.kind === "heading") ? matchHeading(word, context.headings) : -1;
    if (heading >= 0 && free(start, start + 1 + word.length)) push("heading", { start, end: start + 1 + word.length, raw: `#${word}` }, { index: heading, title: context.headings![heading] });
    else if (free(start, start + 1 + word.length)) push("tag", { start, end: start + 1 + word.length, raw: `#${word}` }, word);
  }
  for (const m of text.matchAll(PERSON)) {
    const start = m.index! + m[1].length;
    const word = m[2].replace(/[.\-]+$/, "");
    if (free(start, start + 1 + word.length)) push("person", { start, end: start + 1 + word.length, raw: `@${word}` }, word);
  }
  for (const m of text.matchAll(PRIORITY)) {
    const start = m.index! + m[1].length;
    const word = m[2];
    const level = word === "!!!" ? 1 : word === "!!" ? 2 : PRIORITY_WORDS[word.slice(1).toLowerCase()];
    if (!level || !free(start, start + word.length)) continue;
    if (found.some((t) => t.kind === "priority")) break;
    push("priority", { start, end: start + word.length, raw: word }, level);
  }
  const date = firstMatch(text, DATE_RULES, (index, m) => DATE_RULES[index].day(m, context.today, locale), taken);
  // #1266: "in 2 Stunden" before any other date: that moment, a duration after it its end.
  const relative = context.zone ? firstRelative(text, taken, context.zone, context.now ?? Date.now()) : null;
  if (relative && (!date || relative.start < date.start)) {
    push("date", relative, relative.value);
    const length = firstDuration(text, taken);
    if (length) push("end", length, endAfter(relative.value.date, relative.value.time, length.minutes));
    return found.sort((a, b) => a.start - b.start);
  }
  // A time right next to the date belongs to it ("morgen 15 Uhr", "15 Uhr morgen").
  const near = (a: Span, b: Span) => /^[\s,]*(?:um|at|à)?[\s,]*$/i.test(text.slice(Math.min(a.end, b.end), Math.max(a.start, b.start)));
  const around = date ? [...taken, date] : taken;
  // An end (#834): a range ("15:00-15:30" – its start is the time) or a
  // duration ("for 30m", kept out of the times: "2h" is a weak one).
  const after = (r: Range) => !!date && date.start >= r.end.end && near(r.end, date);
  let time = firstMatch(text, TIME_RULES, (index, m) => TIME_RULES[index].time(m), around);
  let range = ranges(text, around).find((r) => !r.weak || (date && (near(date, r.start) || after(r)))) || null;
  // A time before the range is the start; the range stays text.
  if (range && time && time.start < range.start.start) range = null;
  const duration = range ? null : firstDuration(text, around);
  if (range) time = { ...range.start, value: clock(range.from) };
  else if (duration) time = firstMatch(text, TIME_RULES, (index, m) => TIME_RULES[index].time(m), [...around, duration]);
  if (!time && date) {
    const weak = firstMatch(text, WEAK_TIME, (index, m) => WEAK_TIME[index].time(m), duration ? [...around, duration] : around);
    if (weak && near(date, weak)) time = weak;
  }
  let start: { date: string; time: string } | null = null;
  let endSpan: Span | null = range && range.end;
  if (date || time) {
    if (date && time && range && after(range)) {
      // "from 3pm to 4pm tomorrow": the day goes with the end's chip.
      push("date", time, (start = { date: date.value, time: time.value }));
      endSpan = { start: range.end.start, end: date.end, raw: text.slice(range.end.start, date.end) };
    } else if (date && time && near(date, time)) {
      const from = Math.min(date.start, time.start),
        to = Math.max(date.end, time.end);
      push("date", { start: from, end: to, raw: text.slice(from, to) }, (start = { date: date.value, time: time.value }));
    } else if (date) push("date", date, { date: date.value });
    else if (time) {
      push("date", time!, (start = { date: context.today, time: time!.value }));
      found[found.length - 1].timeOnly = true;
    }
  }
  // Only with a start time; otherwise the range or duration stays text.
  if (start && range && endSpan) push("end", endSpan, endAt(start.date, start.time, range.to));
  else if (start && duration) push("end", duration, endAfter(start.date, start.time, duration.minutes));
  return found.sort((a, b) => a.start - b.start);
}

// ---- Onto the target's properties ----

// `due` marks the database's due date property (lib/database-settings-schema.ts
// dueField()): true on it, false on the other date properties; without it
// the due date is guessed by name.
// `noTime`: a date property without time (#327) – a typed time is dropped.
// "relation": `records` are the ones ">" may link (the server's lookup,
// lib/capture-fields.ts), `single` when it takes one record only.
// `end` (#834): on a date property, the id of its end date property (the
// endDateField of a calendar or timeline view starting at it).
export type CaptureProperty = { id: string; name: string; type: string; options?: string[]; due?: boolean; noTime?: boolean; end?: string; start?: string; records?: CaptureRecord[]; single?: boolean };
export type CaptureMember = { id: string; name: string; email: string };
export type CaptureChip = CaptureToken & {
  // The property it fills; null when the target has none for it (the text
  // stays as typed then, and the chip says so).
  field: { id: string; name: string } | null;
  // What is written: an option, a person's id, a date (YYYY-MM-DD or with time).
  cell: unknown;
  // What the chip shows (the option, the person's name, the record's title).
  label: string;
  // ">" with more than one record it may mean: those records (the chip
  // stays text; the person can pick one).
  candidates?: RelationMatch[];
};

// Letters without a decomposition count as their base letters too
// ("Højkant" = "hojkant", #821).
const FOLD: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
export const norm = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[øæœßłđðþı]/g, (c) => FOLD[c])
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
// "#morning-routines" → the heading "Morning routines" (#1122): compared
// as norm() compares (case and accents do not count, "-" and "_" are
// spaces), else without any spaces ("#morningroutines"). The index of the
// first heading that fits – an exact one before one without spaces – or -1.
export function matchHeading(word: string, headings: readonly string[]) {
  const key = norm(word);
  if (!key) return -1;
  const keys = headings.map((h) => norm(h));
  const exact = keys.indexOf(key);
  if (exact >= 0) return exact;
  const compact = key.replace(/ /g, "");
  return keys.findIndex((k) => !!k && k.replace(/ /g, "") === compact);
}
const PRIORITY_LEVELS: Record<number, string[]> = {
  1: ["dringend", "urgent", "urgente", "kritisch", "critical", "critique", "sehr hoch", "very high", "tres haute", "tres eleve", "tres elevee", "hochste", "highest", "p1"],
  2: ["hoch", "high", "haute", "haut", "elevee", "eleve", "wichtig", "important", "p2"],
  3: ["mittel", "medium", "moyenne", "moyen", "normal", "normale", "p3"],
  4: ["niedrig", "low", "basse", "bas", "faible", "gering", "lowest", "p4"],
};
const priorityWords = new Set(Object.values(PRIORITY_LEVELS).flat());
// The option of a select property for a level, when it has one.
function priorityOption(options: string[] = [], level: number) {
  return options.find((o) => PRIORITY_LEVELS[level].includes(norm(o)));
}
// Options of a select or multi-select the shorthand looks at: the first
// MAX_SHORTHAND_OPTIONS (captureProperties() hands no more). Matching a
// "#tag" or "!priority" normalises every option, on every keystroke of the
// preview – GET /api/capture/fields still lists up to 500 for the picker
// and says which of them the shorthand takes (shorthandUses()).
export const MAX_SHORTHAND_OPTIONS = 200;
const shorthandOptions = (f: CaptureProperty) => (f.options || []).slice(0, MAX_SHORTHAND_OPTIONS);
// A select is the priority property when it is named so or when two or more
// of its options are priority words ("Hoch", "Low", "P1", …).
function isPriorityField(f: CaptureProperty) {
  return f.type === "select" && (/prio/i.test(f.name) || shorthandOptions(f).filter((o) => priorityWords.has(norm(o))).length >= 2);
}
const TAG_NAME = /tag|schlagw|étiquette|etiquette|label|kategorie|category|catégorie/i;
export type ShorthandUse = "tag" | "priority";
// What the shorthand fills with each select and multi-select of a target
// (one decision for the parser and GET /api/capture/fields): "!priority"
// the first priority property, "#tag" every other select and multi-select
// that is not priority-like, in the order a tag is looked up – multi-selects
// first, those named like tags first. A priority-like select after the
// first takes neither.
export function shorthandUses(properties: CaptureProperty[]) {
  const priority = properties.find(isPriorityField);
  const tags = properties
    .filter((f) => (f.type === "multiselect" || f.type === "select") && !isPriorityField(f))
    .sort((a, b) => Number(b.type === "multiselect") - Number(a.type === "multiselect") || Number(TAG_NAME.test(b.name)) - Number(TAG_NAME.test(a.name)));
  return { priority, tags };
}
// The due date: the one the server marked (none when the database has "no
// due date" or the person may not write it), otherwise a property named
// so, otherwise the first date property.
function dueProperty(properties: CaptureProperty[]) {
  const dates = properties.filter((f) => f.type === "date");
  if (dates.some((f) => f.due !== undefined)) return dates.find((f) => f.due);
  return guessDueField(dates) || dates[0];
}
// The end of a start date property (#834): the one a view pairs with it
// (`end`, set by the server), else the only other date property named like
// an end ("Ende", "End date", "bis", "Date de fin", "until"); never one
// without time.
const END_NAME = /(^|\s)(end|ende|ends|enddatum|endzeit|end date|end time|bis|until|fin|date de fin|heure de fin)(\s|$)/;
export function endProperty(properties: CaptureProperty[], start: CaptureProperty) {
  const dates = properties.filter((f) => f.type === "date" && f.id !== start.id);
  const end = start.end ? dates.find((f) => f.id === start.end) : (() => {
    const named = dates.filter((f) => END_NAME.test(norm(f.name)));
    return named.length === 1 ? named[0] : undefined;
  })();
  return end && !end.noTime ? end : undefined;
}
// A day without a time in one end of a range (#1038): the other end gets the
// same day, so the record is an all-day item of that day in the calendar
// and timeline views and in the calendar sync – the way a captured time
// range fills both (#834). The pair: the end a view gives the date property
// (`end`), the start of a due date that is a range's end (`start`, #866),
// else for the due date the end named so (endProperty()). A value already
// set (the text's end, "+ Eigenschaft", a suggestion) stays; databases with
// a single date property are left as they are.
export function allDayRange(properties: CaptureProperty[], cells: Record<string, unknown>) {
  const out = { ...cells };
  const due = dueProperty(properties);
  for (const p of properties) {
    const value = cells[p.id];
    if (p.type !== "date" || typeof value !== "string" || !DAY.test(value)) continue;
    const dates = properties.filter((f) => f.type === "date" && f.id !== p.id);
    const named = () => {
      const list = dates.filter((f) => END_NAME.test(norm(f.name)));
      return list.length === 1 ? list[0] : undefined;
    };
    const other = p.end
      ? dates.find((f) => f.id === p.end)
      : p.start
        ? dates.find((f) => f.id === p.start)
        : due?.id === p.id && !END_NAME.test(norm(p.name))
          ? named()
          : undefined;
    if (other && out[other.id] === undefined) out[other.id] = value;
  }
  return out;
}
function personProperty(properties: CaptureProperty[]) {
  const people = properties.filter((f) => f.type === "person");
  return people.find((f) => /zuständig|zustaendig|verantwortlich|assignee|assigned|owner|responsable|assigné|assigne|담당/i.test(f.name)) || people[0];
}
// A tag: the multi-select (then select) property with that option, the one
// named like tags first.
function tagProperty(properties: CaptureProperty[], word: string) {
  const wanted = norm(word);
  for (const f of shorthandUses(properties).tags) {
    const option = shorthandOptions(f).find((o) => norm(o) === wanted || norm(o).replace(/ /g, "") === wanted.replace(/ /g, ""));
    if (option) return { field: f, option };
  }
  return null;
}
// A person by @name: first name, full name without spaces, e-mail name; only
// when exactly one member fits.
export function findMember(members: CaptureMember[], word: string) {
  const wanted = norm(word).replace(/ /g, "");
  if (!wanted) return null;
  const exact = members.filter((m) => {
    const name = norm(m.name);
    return name.replace(/ /g, "") === wanted || name.split(" ")[0] === wanted || norm(m.email.split("@")[0]).replace(/ /g, "") === wanted;
  });
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const prefix = members.filter((m) => norm(m.name).replace(/ /g, "").startsWith(wanted) || norm(m.email).startsWith(wanted));
  return prefix.length === 1 ? prefix[0] : null;
}

// The tokens as chips for a target: `properties` of its database (empty for
// a page or the journal, where only the date of a task counts).
export function mapTokens(list: CaptureToken[], properties: CaptureProperty[], members: CaptureMember[], options: { task?: boolean } = {}): CaptureChip[] {
  const chips: CaptureChip[] = [];
  const used = new Set<string>();
  // The end after the start, wherever it stands in the text ("for 2h tomorrow 3pm").
  for (const token of [...list.filter((t) => t.kind !== "end"), ...list.filter((t) => t.kind === "end")]) {
    let chip: CaptureChip = { ...token, field: null, cell: null, label: token.raw };
    if (token.kind === "end") {
      // Only next to a start that went into a date property with its time.
      const value = token.value as { date: string; time: string };
      const startChip = chips.find((c) => c.kind === "date" && c.field && typeof c.cell === "string" && c.cell.includes("T"));
      const startField = startChip && properties.find((p) => p.id === startChip.field!.id);
      // A start filled because the due date is its range's end (#866): that due date is the end.
      const due = dueProperty(properties);
      const f0 = startField && due?.start === startField.id && !startField.end ? properties.find((p) => p.id === due.id && !p.noTime) : undefined;
      const f = f0 || (startField && endProperty(properties, startField));
      if (f && !used.has(f.id)) chip = { ...chip, field: { id: f.id, name: f.name }, cell: `${value.date}T${value.time}`, label: `${value.date}T${value.time}` };
    } else if (token.kind === "date") {
      const value = token.value as { date: string; time?: string };
      let f = dueProperty(properties);
      // The due date is the end of a range (#866) and the text gives an end:
      // the date goes into the range's start, the end into the due date.
      const rangeStart = f?.start && value.time && list.some((t) => t.kind === "end") ? properties.find((p) => p.id === f!.start && p.type === "date" && !p.noTime) : undefined;
      if (rangeStart && !used.has(rangeStart.id)) f = { ...rangeStart, end: rangeStart.end || dueProperty(properties)!.id };
      const cell = value.time && !f?.noTime ? `${value.date}T${value.time}` : value.date;
      if (f && !used.has(f.id)) chip = { ...chip, field: { id: f.id, name: f.name }, cell };
      // A page or the journal: the due date of the task.
      else if (!properties.length && options.task) chip = { ...chip, field: { id: "task", name: "" }, cell: value.date };
      chip.label = cell;
    } else if (token.kind === "tag") {
      const found = tagProperty(properties, token.value as string);
      if (found) chip = { ...chip, field: { id: found.field.id, name: found.field.name }, cell: found.option, label: found.option };
    } else if (token.kind === "person") {
      const member = findMember(members, token.value as string);
      const f = personProperty(properties);
      if (member) chip.label = member.name || member.email;
      if (member && f && !used.has(f.id)) chip = { ...chip, field: { id: f.id, name: f.name }, cell: member.id };
      else if (member && !properties.length && options.task) chip = { ...chip, field: { id: "task", name: "" }, cell: member.id };
    } else if (token.kind === "relation") {
      const { matches } = token.value as { matches: RelationMatch[] };
      const f = matches.length === 1 ? properties.find((p) => p.id === matches[0].field.id && p.type === "relation") : undefined;
      if (f && !used.has(f.id)) chip = { ...chip, field: { id: f.id, name: f.name }, cell: [matches[0].id], label: matches[0].title };
      else if (matches.length > 1) chip.candidates = matches;
    } else if (token.kind === "heading") {
      // Where the capture goes in the page (#1122): the heading's place and text.
      const value = token.value as HeadingMatch;
      chip = { ...chip, field: { id: "heading", name: "" }, cell: value.index, label: value.title };
    } else if (token.kind === "priority") {
      const f = shorthandUses(properties).priority;
      const option = f && priorityOption(shorthandOptions(f), token.value as number);
      if (f && option && !used.has(f.id)) chip = { ...chip, field: { id: f.id, name: f.name }, cell: option, label: option };
    }
    // Single-value properties take the first; tags of one multi-select and
    // records of a relation (unless it takes one record only) gather.
    const gathers = token.kind === "tag" || (token.kind === "relation" && !properties.find((p) => p.id === chip.field?.id)?.single);
    if (chip.field && !gathers) used.add(chip.field.id);
    chips.push(chip);
  }
  return chips.sort((a, b) => a.start - b.start);
}

// The cells for the record: dates, people and priority as one value, tags
// of a multi-select as a list (a select takes the first).
export function cellsOf(chips: CaptureChip[], properties: CaptureProperty[]) {
  const cells: Record<string, unknown> = {};
  for (const chip of chips) {
    if (!chip.field || chip.field.id === "task") continue;
    const f = properties.find((p) => p.id === chip.field!.id);
    if (!f) continue;
    if (f.type === "multiselect") cells[f.id] = [...new Set([...((cells[f.id] as string[]) || []), chip.cell as string])];
    else if (f.type === "relation") cells[f.id] = [...new Set([...((cells[f.id] as string[]) || []), ...(chip.cell as string[])])];
    else if (!(f.id in cells)) cells[f.id] = chip.cell;
  }
  return cells;
}

// The text without what went into properties: spaces closed up, empty lines kept.
export function stripChips(text: string, chips: Pick<CaptureChip, "start" | "end" | "field">[]) {
  let out = text;
  for (const chip of [...chips].filter((c) => c.field).sort((a, b) => b.start - a.start)) out = out.slice(0, chip.start) + out.slice(chip.end);
  return out
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([,.;:!?])(?=\s|$)/g, "$1").replace(/^[ \t,;]+|[ \t,;]+$/g, ""))
    .join("\n")
    .trim();
}

// The whole parse for a target: chips (without the removed ones), cells,
// and title and text without the applied shorthand.
export function parseCapture(
  text: string,
  context: ParseContext & { properties?: CaptureProperty[]; members?: CaptureMember[]; task?: boolean },
) {
  const literal = new Set((context.literal || []).slice(0, MAX_LITERAL));
  const relations = context.relations || (context.properties || []).filter((p) => p.type === "relation");
  const list = tokens(text, { ...context, relations }).filter((t) => !literal.has(t.id));
  const chips = mapTokens(list, context.properties || [], context.members || [], { task: context.task });
  const cleaned = stripChips(String(text).slice(0, MAX_PARSE_TEXT), chips);
  const [first, ...rest] = cleaned.split("\n");
  const taskChip = chips.find((c) => c.field?.id === "task" && c.kind === "date");
  const assignee = chips.find((c) => c.field?.id === "task" && c.kind === "person");
  const heading = chips.find((c) => c.kind === "heading" && c.field);
  return {
    chips,
    cells: cellsOf(chips, context.properties || []),
    title: first.trim().slice(0, 300),
    text: rest.join("\n").trim(),
    due: (taskChip?.cell as string | undefined) || undefined,
    assignee: (assignee?.cell as string | undefined) || undefined,
    // #1122: the heading the capture goes under – `word` as typed (without
    // "#"), matched again against the page when it is written.
    heading: heading ? { ...(heading.value as HeadingMatch), word: heading.raw.slice(1) } : undefined,
  };
}
