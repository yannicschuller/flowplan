// Moving values of the date comparisons (#1863): "Due is before today" shows
// what is overdue, every day anew. A condition (is, is not, before, after,
// on or before, on or after, between) holds one of these tokens in place of
// a calendar date:
//
//   @today, @yesterday, @tomorrow
//   @today+N, @today-N           N days from today (1 to 36600)
//   @week_start, @week_end       this week's Monday and Sunday, and the
//   @month_start, @month_end     same for this month and this year – the
//   @year_start, @year_end       periods of lib/relative-dates.ts
//
// Worked out where the condition is evaluated, in its time zone, never
// stored as a date. A version that does not know the tokens reads them as
// no date: the comparison matches nothing and the filter stays as it is.
// Pure and client-safe, like lib/me-filter.ts.
import { dayText, relativeDateWindow } from "./relative-dates";

export const MOVING_DATES = [
  "@today",
  "@yesterday",
  "@tomorrow",
  "@week_start",
  "@week_end",
  "@month_start",
  "@month_end",
  "@year_start",
  "@year_end",
] as const;
export const MAX_MOVING_DAYS = 36600;
const NAMED = new Set<string>(MOVING_DATES);
const OFFSET = /^@today([+-])([1-9]\d{0,4})$/;

// The days of "@today+7" (7) and "@today-7" (-7); null for other values.
export function movingOffset(value: unknown): number | null {
  const match = typeof value === "string" ? OFFSET.exec(value) : null;
  if (!match || Number(match[2]) > MAX_MOVING_DAYS) return null;
  return match[1] === "-" ? -Number(match[2]) : Number(match[2]);
}
export const withMovingOffset = (days: number) => `@today${days < 0 ? "-" : "+"}${Math.abs(days)}`;

export const isMovingDate = (value: unknown): value is string => typeof value === "string" && (NAMED.has(value) || movingOffset(value) !== null);

// The calendar day a moving value stands for at `now` ("2026-12-28"); null
// for anything else, or without a valid time zone.
export function movingDate(value: string, timeZone: string, now: Date): string | null {
  if (!isMovingDate(value)) return null;
  const offset = movingOffset(value);
  const period = /^@(week|month|year)_(start|end)$/.exec(value);
  const window = relativeDateWindow(period ? `this_${period[1]}` : offset !== null ? "today" : value.slice(1), timeZone, undefined, now);
  if (!window) return null;
  return dayText(period?.[2] === "end" ? window.end - 1 : window.start + (offset ?? 0));
}

// The value of a comparison that takes over from a relative period
// ("within this week" → "before the start of the week").
export function movingFromPeriod(range: string, op: string): { value: string; to?: string } | null {
  if (["today", "yesterday", "tomorrow"].includes(range)) return { value: `@${range}` };
  const period = /^this_(week|month|year)$/.exec(range)?.[1];
  if (!period) return null;
  const start = `@${period}_start`,
    end = `@${period}_end`;
  if (op === "between") return { value: start, to: end };
  if (op === "before" || op === "on_or_after") return { value: start };
  return op === "after" || op === "on_or_before" ? { value: end } : null;
}
// And the other way round.
export function periodFromMoving(value: string): { value: string; days?: number } | null {
  if (!isMovingDate(value)) return null;
  const offset = movingOffset(value);
  if (offset !== null) return { value: offset < 0 ? "past_days" : "next_days", days: Math.abs(offset) };
  const period = /^@(week|month|year)_/.exec(value)?.[1];
  return { value: period ? `this_${period}` : value.slice(1) };
}

// A moving value inside a sentence or a chip ("Due is before today"), with
// literal calls, so the catalogues collect them; null for other values.
export function movingDateText(value: string, t: (de: string, en: string) => string): string | null {
  const offset = movingOffset(value);
  if (offset === 1) return t("heute + 1 Tag", "today + 1 day");
  if (offset === -1) return t("heute − 1 Tag", "today − 1 day");
  if (offset !== null) return offset > 0 ? t(`heute + ${offset} Tage`, `today + ${offset} days`) : t(`heute − ${-offset} Tage`, `today − ${-offset} days`);
  switch (value) {
    case "@today":
      return t("heute", "today||in a sentence");
    case "@yesterday":
      return t("gestern", "yesterday||in a sentence");
    case "@tomorrow":
      return t("morgen", "tomorrow||in a sentence");
    case "@week_start":
      return t("Anfang der Woche", "the start of the week");
    case "@week_end":
      return t("Ende der Woche", "the end of the week");
    case "@month_start":
      return t("Anfang des Monats", "the start of the month");
    case "@month_end":
      return t("Ende des Monats", "the end of the month");
    case "@year_start":
      return t("Anfang des Jahres", "the start of the year");
    case "@year_end":
      return t("Ende des Jahres", "the end of the year");
    default:
      return null;
  }
}
