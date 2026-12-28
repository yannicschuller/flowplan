"use client";
// The week overview of a calendar (#1900, components/database-calendar.tsx):
// the week's days as cells that list their entries, whole days first and
// then by time, without an hour grid. Seven wide cells beside each other;
// on a phone two columns, with the next week's first day as the last cell.
// A cell grows with its list, so nothing is cut off: the page scrolls.
import type { ReactNode } from "react";
import { Plus } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { Temporal } from "@/lib/date-values";
import type { CalendarDay } from "@/lib/database-calendar";
import "@/app/calendar-overview.css";

export function CalendarOverview({
  days,
  next,
  today,
  target,
  week,
  entries,
  add,
}: {
  days: CalendarDay[];
  // The day that already belongs to the week after.
  next?: string;
  today: string;
  // The day an entry is dragged over.
  target: string | null;
  // The week number of that day, where the view shows them (#1904).
  week?: number;
  entries: (day: CalendarDay) => ReactNode[];
  // The "+" of a day: its name and what it does; none without the right.
  add: (day: string) => { label: string; run: () => void } | undefined;
}) {
  const t = useT();
  return (
    <div className="calendar-overview" data-days={next ? days.length - 1 : days.length}>
      {days.map((day) => {
        const date = Temporal.PlainDate.from(day.date);
        const plus = add(day.date);
        const list = entries(day);
        return (
          <section
            key={day.date}
            data-day={day.date}
            className={`calendar-overview-day${day.date === today ? " calendar-today" : ""}${day.date === next ? " next-week" : ""}${target === day.date ? " touch-target" : ""}`}
            aria-label={date.toLocaleString(LOCALE_TAG, { weekday: "long", day: "numeric", month: "long" })}
            aria-current={day.date === today ? "date" : undefined}
          >
            <header className="calendar-overview-head">
              <span className="calendar-overview-number">{date.day}</span>
              <span className="calendar-overview-name">
                <span>{date.toLocaleString(LOCALE_TAG, { weekday: "short" })}</span>
                {day.date === next && <small>{week === undefined ? t("Nächste Woche", "Next week") : `${t("KW", "W||calendar week")} ${week}`}</small>}
              </span>
              {plus && (
                <button type="button" className="calendar-add" aria-label={plus.label} title={plus.label} onClick={plus.run}>
                  <Plus size={16} aria-hidden />
                </button>
              )}
            </header>
            {list.length > 0 && <div className="calendar-overview-list">{list}</div>}
          </section>
        );
      })}
    </div>
  );
}
