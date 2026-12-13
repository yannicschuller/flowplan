// The short syntax of recurring tasks (#810) in text: "Müll rausbringen
// jeden Montag", "Report every 2 weeks on friday", "Miete monatlich am
// letzten Tag", "Gießen alle 3 Tage nach Erledigung" – in German, English
// and French. Used where task text is already read for a date and a person
// (the shorthand of quick capture, modules/database-model/capture-parse.ts): "Aufgabe
// hinzufügen" in My tasks (modules/tasks/personal-tasks.ts). Also the Obsidian Tasks
// form "🔁 every week on Monday" in Markdown (modules/import-export/markdown.ts,
// modules/import-export/markdown-html.ts), which repeatPhrase() writes.
import { normalizeTaskRepeat, type TaskRepeat } from "./task-repeat";

const L = "(?<![\\p{L}\\d])";
const R = "(?![\\p{L}])";
const DAY_NAMES: [number, string][] = [
  [1, "montags?|mondays?|lundis?"],
  [2, "dienstags?|tuesdays?|mardis?"],
  [3, "mittwochs?|wednesdays?|mercredis?"],
  [4, "donnerstags?|thursdays?|jeudis?"],
  [5, "freitags?|fridays?|vendredis?"],
  [6, "samstags?|sonnabends?|saturdays?|samedis?"],
  [7, "sonntags?|sundays?|dimanches?"],
];
const DAY = `(?:${DAY_NAMES.map(([, names]) => names).join("|")})`;
const DAYS = `${DAY}(?:(?:\\s*,\\s*|\\s+(?:und|and|et)\\s+|\\s*&\\s*)${DAY})*`;
const N = "(\\d{1,2})";
const dayNumber = (word: string) => DAY_NAMES.find(([, names]) => new RegExp(`^(?:${names})$`, "iu").test(word))?.[0];
const dayList = (text: string | undefined) =>
  text ? [...new Set(text.split(/\s*,\s*|\s+(?:und|and|et)\s+|\s*&\s*/iu).map((w) => dayNumber(w.trim())).filter((d): d is number => !!d))] : undefined;

// "am 15." / "on the 15th" / "le 15" and the last day.
const MONTH_DAY = `(?:\\s+(?:am|on\\s+the|on|le)\\s+(?:(letzten|last|dernier)(?:\\s+(?:tag|day|jour))?|${N}(?:\\.|st|nd|rd|th|er)?))?`;
// "nach Erledigung", "ab Erledigung", "when done", "after completion", "après achèvement".
const DONE = "(?:,?\\s+((?:nach|ab)\\s+erledigung|when\\s+done|after\\s+completion|après\\s+(?:achèvement|réalisation)))?";

type Build = (m: RegExpExecArray) => Partial<TaskRepeat> | null;
const unit = (word: string): TaskRepeat["freq"] | null =>
  /^(tag|tage|day|days|jour|jours)$/iu.test(word)
    ? "daily"
    : /^(woche|wochen|week|weeks|semaine|semaines)$/iu.test(word)
      ? "weekly"
      : /^(monat|monate|month|months|mois)$/iu.test(word)
        ? "monthly"
        : /^(jahr|jahre|year|years|an|ans|année|années)$/iu.test(word)
          ? "yearly"
          : null;
const monthDay = (last: string | undefined, n: string | undefined) => (last ? 31 : n && Number(n) >= 1 && Number(n) <= 31 ? Number(n) : undefined);
const UNITS = "(tage?|woche|wochen|monate?|jahre?|days?|weeks?|months?|years?|jours?|semaines?|mois|ans|années?)";

// The phrases, most specific first. The group after the phrase (DONE) is
// always the last one.
const RULES: [RegExp, Build][] = [
  // "werktags", "jeden Werktag", "every weekday", "en semaine".
  [new RegExp(`${L}(?:werktags|jeden\\s+werktag|every\\s+weekday|on\\s+weekdays|en\\s+semaine|chaque\\s+jour\\s+ouvré)${R}${DONE}`, "iu"), () => ({ freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5] })],
  // "jeden Montag (und Donnerstag)", "every monday", "chaque lundi", "tous les lundis", "montags".
  [
    new RegExp(`${L}(?:(?:jeden|jede|every|chaque|tous\\s+les)\\s+)?(${DAYS})${R}${DONE}`, "iu"),
    (m) => {
      // A bare day name is a date ("Montag"), not a rule – only the
      // adverb ("montags") or a word in front makes it one.
      const words = m[0].trim().split(/\s+/);
      if (!/^(jeden|jede|every|chaque|tous)$/iu.test(words[0]) && !/^(montags|dienstags|mittwochs|donnerstags|freitags|samstags|sonnabends|sonntags)/iu.test(m[1])) return null;
      return { freq: "weekly", interval: 1, weekdays: dayList(m[1]) };
    },
  ],
  // "alle 2 Wochen (am Freitag)", "every 3 days", "tous les 2 mois (le 15)".
  [
    new RegExp(`${L}(?:alle|every|tous\\s+les|toutes\\s+les)\\s+${N}\\s+${UNITS}${R}(?:\\s+(?:am|on|le)\\s+(${DAYS})${R})?${MONTH_DAY}${DONE}`, "iu"),
    (m) => {
      const freq = unit(m[2]);
      if (!freq) return null;
      return { freq, interval: Number(m[1]), weekdays: freq === "weekly" ? dayList(m[3]) : undefined, day: monthDay(m[4], m[5]) };
    },
  ],
  // "jede Woche", "jeden Monat (am 15.)", "every month on the last day", "chaque semaine", "tous les mois".
  [
    new RegExp(`${L}(?:jeden|jede|jedes|every|chaque|tous\\s+les|toutes\\s+les)\\s+${UNITS}${R}(?:\\s+(?:am|on|le)\\s+(${DAYS})${R})?${MONTH_DAY}${DONE}`, "iu"),
    (m) => {
      const freq = unit(m[1]);
      if (!freq) return null;
      return { freq, interval: 1, weekdays: freq === "weekly" ? dayList(m[2]) : undefined, day: monthDay(m[3], m[4]) };
    },
  ],
  // "täglich", "wöchentlich (am Montag)", "monthly on the 15th", "quotidien", "mensuel".
  [
    new RegExp(
      `${L}(täglich|daily|quotidiennement|quotidien|wöchentlich|weekly|hebdomadaire|monatlich|monthly|mensuellement|mensuel|jährlich|yearly|annually|annuellement|annuel)${R}(?:\\s+(?:am|on|le)\\s+(${DAYS})${R})?${MONTH_DAY}${DONE}`,
      "iu",
    ),
    (m) => {
      const word = m[1].toLowerCase();
      const freq: TaskRepeat["freq"] = /^(täglich|daily|quotid)/.test(word) ? "daily" : /^(wöchentlich|weekly|hebdo)/.test(word) ? "weekly" : /^(monatlich|monthly|mensuel)/.test(word) ? "monthly" : "yearly";
      return { freq, interval: 1, weekdays: freq === "weekly" ? dayList(m[2]) : undefined, day: monthDay(m[3], m[4]) };
    },
  ],
];

export type RepeatPhrase = { rule: TaskRepeat; start: number; end: number; raw: string };
// The first rule the text names, with its place – null when there is none.
export function findRepeatPhrase(text: string): RepeatPhrase | null {
  let best: RepeatPhrase | null = null;
  for (const [pattern, build] of RULES) {
    const m = pattern.exec(text);
    if (!m || (best && m.index >= best.start)) continue;
    const made = build(m);
    if (!made) continue;
    const rule = normalizeTaskRepeat({ ...made, done: !!m[m.length - 1] });
    if (rule) best = { rule, start: m.index, end: m.index + m[0].length, raw: m[0] };
  }
  return best;
}
// The text without the phrase (spaces tidied).
export function withoutPhrase(text: string, phrase: RepeatPhrase) {
  return `${text.slice(0, phrase.start)} ${text.slice(phrase.end)}`.replace(/\s{2,}/g, " ").trim();
}
// The repeat a new task's text names, and the text without it – what
// "Aufgabe hinzufügen …" saves (modules/tasks/personal-tasks.ts) and what its 🔁 chip
// shows before (#978, modules/tasks/ui/my-tasks.tsx). A text that is only a
// repeat ("täglich") stays the task's text, without a rule.
export function repeatInText(text: string) {
  const phrase = findRepeatPhrase(text);
  if (!phrase) return { text, rule: null };
  const rest = withoutPhrase(text, phrase);
  return rest ? { text: rest, rule: phrase.rule } : { text, rule: null };
}

const EN_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
// The rule as Obsidian Tasks writes it after 🔁 ("every week on Monday,
// Friday", "every month on the last", "every 3 days when done"); read back
// by findRepeatPhrase.
export function repeatPhrase(rule: TaskRepeat): string {
  const n = rule.interval;
  const names = { daily: ["day", "days"], weekly: ["week", "weeks"], monthly: ["month", "months"], yearly: ["year", "years"] } satisfies Record<TaskRepeat["freq"], [string, string]>;
  let text: string;
  if (rule.freq === "weekly" && n === 1 && rule.weekdays?.join() === "1,2,3,4,5") text = "every weekday";
  else {
    text = n === 1 ? `every ${names[rule.freq][0]}` : `every ${n} ${names[rule.freq][1]}`;
    if (rule.freq === "weekly" && rule.weekdays?.length) text += ` on ${rule.weekdays.map((d) => EN_DAYS[d - 1]).join(", ")}`;
    if (rule.day) text += rule.day === 31 ? " on the last" : ` on the ${ordinal(rule.day)}`;
  }
  return rule.done ? `${text} when done` : text;
}
