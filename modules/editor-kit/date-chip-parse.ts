// What the mention dialog offers as a date chip (#983, modules/document-model/date-chip.ts)
// for the text after "@": "heute", "morgen", "übermorgen", "nächsten
// Freitag", "Freitag 14 Uhr", "in 3 Tagen", "today", "tomorrow", "next
// friday 2pm", "in 3 days", "24.12.", "2026-12-24" … The words are those of
// quick capture's shorthand (modules/database-model/capture-parse.ts tokens(), also behind
// the add bar of My tasks) – one parser for dates typed anywhere. Only a
// text that is a date as a whole counts ("morgen Einkauf" is not one).
// While a word is still being typed ("mor", "übermo", "fre", from three
// letters) its date is offered too, after the other hits. "gestern" and
// "yesterday" as well, which a due date never needs.
import { z } from "zod";
import { tokens } from "@/modules/database-model/capture-parse";
import { cleanDateChip, type DateChipValue } from "@/modules/document-model/date-chip";

export type DateChipContext = {
  // The writer's day ("2026-12-07"), language ("de", "en", "en-US") and zone.
  today: string;
  locale?: string;
  zone: string;
  // The moment "in 2 Stunden" counts from (#1266; default now).
  now?: number;
};
export const MAX_DATE_QUERY = 60;

function addDays(day: string, n: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}
// Words completed while being typed (from three letters): the word the
// parser then reads. In the order they are offered.
const COMPLETIONS = [
  "heute", "morgen", "übermorgen", "gestern",
  "today", "tomorrow", "yesterday",
  "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "nächste woche", "next week",
];
const PAST = { gestern: -1, vorgestern: -2, yesterday: -1, hier: -1, "avant-hier": -2 };
const isPastWord = (word: string): word is keyof typeof PAST => Object.hasOwn(PAST, word);

// The date the whole text stands for, or null.
function whole(text: string, context: DateChipContext): DateChipValue | null {
  const lower = text.toLocaleLowerCase();
  const past = isPastWord(lower) ? PAST[lower] : 0;
  if (past) return { date: addDays(context.today, past), time: "", zone: "" };
  const found = tokens(text, { today: context.today, locale: context.locale, zone: context.zone, now: context.now });
  if (found.length !== 1) return null;
  const [token] = found;
  if (token.kind !== "date" || token.start !== 0 || token.end !== text.length) return null;
  const value = z.object({ date: z.string(), time: z.string().optional() }).parse(token.value);
  return cleanDateChip({ date: value.date, time: value.time || "", zone: context.zone });
}

// Where the dates go in the mention dialog: first when the text is a date;
// "@heute"/"@today" (also while typed) keep the link to today's journal day
// first (#983, the maintainer's choice: "@heute" + Enter links the journal
// as before), the date chip right below; a word being typed after the pages.
export function dateChipPlace(found: { exact: boolean; journalToday: boolean }): "first" | "after-journal" | "after-pages" {
  if (found.journalToday) return "after-journal";
  return found.exact ? "first" : "after-pages";
}

// The dates to offer for `query`: the date it says (`exact`), else those of
// the words it starts (without repeats), at most three.
export function dateChipSuggestions(query: string, context: DateChipContext) {
  const text = query.trim().replace(/^@/, "").replace(/\s+/g, " ");
  if (!text || text.length > MAX_DATE_QUERY) return { exact: false, dates: [] };
  const out: DateChipValue[] = [];
  const add = (value: DateChipValue | null) => {
    if (value && !out.some((v) => v.date === value.date && v.time === value.time)) out.push(value);
  };
  add(whole(text, context));
  const exact = out.length > 0;
  const lower = text.toLocaleLowerCase();
  if (lower.length >= 3)
    for (const word of COMPLETIONS) if (word !== lower && word.startsWith(lower)) add(whole(word, context));
  return { exact, dates: out.slice(0, 3) };
}
