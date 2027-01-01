"use client";
// What a calendar (components/database-calendar.tsx) reads of its entries on
// every render, and so on every step of a drag: which ones a day shows and
// the words of their periods. Worked out once, not per day and render.
import { useMemo } from "react";
import { calendarClock, rangeOnDay, type CalendarDay, type CalendarRange } from "@/lib/database-calendar";
import { formatFieldDate } from "@/lib/field-format";
import { useClockVersion } from "@/lib/use-clock";
import type { Field, Row } from "@/lib/types";

// The entries of each shown day, in the order of `rows`.
export function entriesByDay(rows: Row[], ranges: Map<string, CalendarRange | null>, days: CalendarDay[]) {
  const shown = new Map<string, Row[]>(days.map((day) => [day.date, []]));
  for (const row of rows) {
    const range = ranges.get(row.id);
    if (!range) continue;
    // The first day that is not over before the entry begins; the days
    // ascend (hidden weekends leave gaps).
    let first = 0,
      after = days.length;
    while (first < after) {
      const middle = (first + after) >> 1;
      if (range.timed ? days[middle].end > range.startMs : days[middle].date >= range.start) after = middle;
      else first = middle + 1;
    }
    for (let i = first; i < days.length && rangeOnDay(range, days[i]); i++) shown.get(days[i].date)!.push(row);
  }
  return shown;
}

// The start and end of a period in words, written once per period. Times of
// properties without their own format follow the clock (#1276).
export function usePeriodTexts(start: Field | undefined, end: Field | undefined, zone: string) {
  const clock = useClockVersion();
  return useMemo(() => {
    const written = new WeakMap<CalendarRange, Record<string, string>>();
    const once = (range: CalendarRange, name: string, write: () => string) => {
      let texts = written.get(range);
      if (!texts) written.set(range, (texts = {}));
      return (texts[name] ??= write());
    };
    return {
      from: (range: CalendarRange) => once(range, "from", () => formatFieldDate(range.start, start, zone)),
      to: (range: CalendarRange) => once(range, "to", () => formatFieldDate(range.end, end ?? start, zone)),
      fromTime: (range: CalendarRange) => once(range, "fromTime", () => calendarClock(range.start, zone, start?.timeFormat)),
      toTime: (range: CalendarRange) => once(range, "toTime", () => calendarClock(range.end, zone, (end ?? start)?.timeFormat)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `clock` stands for the clock the texts read
  }, [start, end, zone, clock]);
}
