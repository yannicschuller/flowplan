"use client";
// The shared month grid of the date pickers (#1137): the month's name with
// buttons to the month before and after, the weekdays in the language's
// order (modules/i18n/locale-tag.ts WEEK_START) and the days as an ARIA grid – one
// day takes the focus (roving tabindex): arrows move by a day or a week,
// Page Up/Down by a month (Shift: a year), Home/End to the start and end of
// the week, Enter or Space picks, Escape goes to `onEscape`. Today, the
// picked day and a range have their own look (modules/ui/ui/date-picker.css). Used by
// the date fields (modules/ui/ui/date-picker.tsx), the phone's date sheet
// (modules/databases/ui/database-phone-date.tsx), the journal's month picker
// (modules/journal/ui/journal-nav.tsx) and the editor's task dates. The day
// arithmetic is in modules/shared/date-grid.ts.
import { useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { useLayoutSync } from "./effects";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG, WEEK_START } from "@/modules/i18n/locale-tag";
import { addMonths, clampDay, inBounds, isDay, monthOf, monthWeeks, moveFocus, rangePart, weekdayOrder, type DayRange, type WeekStart } from "@/modules/shared/date-grid";
import "@/modules/ui/ui/date-picker.css";

export type DayState = {
  // Not pickable: still focusable, announced as unavailable.
  disabled?: boolean;
  // The day's accessible name instead of its date.
  label?: string;
  title?: string;
  className?: string;
};

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

// A grid (arrow keys move between the days), as the role says to screen readers.
const GRID = { role: "grid" } satisfies ComponentProps<"table">;

export function CalendarGrid({
  selected,
  range,
  today,
  focusDay,
  min,
  max,
  onSelect,
  dayState,
  onEscape,
  onMonthChange,
  autoFocus = false,
  label,
  headerExtra,
  outsideDays = "show",
  weekStart = WEEK_START,
  locale = LOCALE_TAG,
  className = "",
}: {
  // The picked day (single mode).
  selected?: string | null;
  // The picked range (range mode): its ends and the days between.
  range?: DayRange | null;
  today: string;
  // The day focused first (default: the picked day, the range's start, today).
  focusDay?: string | null;
  min?: string | null;
  max?: string | null;
  onSelect: (day: string) => void;
  dayState?: (day: string) => DayState | undefined;
  onEscape?: () => void;
  // The month shown changed (YYYY-MM).
  onMonthChange?: (month: string) => void;
  // The focused day takes the focus on mount.
  autoFocus?: boolean;
  // The grid's name; the month's name by default.
  label?: string;
  // Below the month's name (the journal's count of entries).
  headerExtra?: ReactNode;
  // The days of the months before and after in the first and last week.
  outsideDays?: "show" | "hide";
  weekStart?: WeekStart;
  locale?: string;
  className?: string;
}) {
  const t = useT();
  const start = () => {
    const first = [focusDay, selected, range?.from, today].find((d) => isDay(d)) ?? today;
    return clampDay(first, min, max);
  };
  const [focus, setFocusDay] = useState(start);
  // The month shown changes with the focused day: told to the caller here,
  // where the change happens.
  const setFocus = (day: string) => {
    setFocusDay(day);
    if (monthOf(day) !== monthOf(focus)) onMonthChange?.(monthOf(day));
  };
  // Only a move by keyboard (or autoFocus) moves the browser's focus; the
  // month buttons keep it where it is.
  const moveDom = useRef(autoFocus);
  const table = useRef<HTMLTableElement>(null);
  // A day picked or typed elsewhere (the date field next to the grid): the
  // grid follows it.
  const picked = isDay(selected) ? selected : isDay(range?.from) ? range!.from! : null;
  const pickedKey = `${picked ?? ""}|${min ?? ""}|${max ?? ""}`;
  const [seenPicked, setSeenPicked] = useState(pickedKey);
  if (seenPicked !== pickedKey) {
    setSeenPicked(pickedKey);
    if (picked) setFocusDay(clampDay(picked, min, max));
  }
  useLayoutSync(() => {
    if (!moveDom.current) return;
    moveDom.current = false;
    table.current?.querySelector<HTMLElement>(`[data-date="${focus}"]`)?.focus({ preventScroll: true });
  }, [focus]);

  const month = monthOf(focus);
  const weeks = useMemo(() => monthWeeks(month, weekStart), [month, weekStart]);
  const formats = useMemo(
    () => ({
      month: new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }),
      day: new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
      short: new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }),
      long: new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }),
    }),
    [locale],
  );
  const monthName = formats.month.format(utc(`${month}-01`));
  // 7 January 2024 was a Sunday.
  const weekday = (n: number) => utc(`2024-01-${String(7 + n).padStart(2, "0")}`);
  const before = addMonths(`${month}-01`, -1),
    after = addMonths(`${month}-01`, 1);
  const canBefore = !min || monthOf(before) >= monthOf(min),
    canAfter = !max || monthOf(after) <= monthOf(max);
  // The month buttons keep the day of the month where they can.
  const toMonth = (step: number) => setFocus(clampDay(addMonths(focus, step), min, max));

  const key = (e: KeyboardEvent<HTMLTableElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      if (!onEscape) return;
      e.preventDefault();
      e.stopPropagation();
      onEscape();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const next = moveFocus(focus, e.key, { weekStart, shift: e.shiftKey, min, max });
    if (next === null) return;
    e.preventDefault();
    // The table's and the page's own keys stay out of the grid.
    e.stopPropagation();
    moveDom.current = true;
    if (next === focus) table.current?.querySelector<HTMLElement>(`[data-date="${focus}"]`)?.focus({ preventScroll: true });
    else setFocus(next);
  };

  return (
    <div className={`dp-calendar${className ? ` ${className}` : ""}`}>
      <div className="dp-head">
        <button type="button" className="icon-button dp-nav" disabled={!canBefore} aria-label={t("Vorheriger Monat", "Previous month")} title={t("Vorheriger Monat", "Previous month")} onClick={() => toMonth(-1)}>
          <CaretLeft size={15} aria-hidden="true" />
        </button>
        <div className="dp-title" aria-live="polite">
          <strong>{monthName}</strong>
          {headerExtra}
        </div>
        <button type="button" className="icon-button dp-nav" disabled={!canAfter} aria-label={t("Nächster Monat", "Next month")} title={t("Nächster Monat", "Next month")} onClick={() => toMonth(1)}>
          <CaretRight size={15} aria-hidden="true" />
        </button>
      </div>
      <table ref={table} {...GRID} className="dp-grid" aria-label={label ?? monthName} onKeyDown={key}>
        <thead>
          <tr>
            {weekdayOrder(weekStart).map((n) => (
              <th key={n} scope="col" abbr={formats.long.format(weekday(n))}>
                {formats.short.format(weekday(n)).replace(/\.$/, "")}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0].day}>
              {week.map(({ day, outside }) => {
                if (outside && outsideDays === "hide") return <td key={day} className="dp-gap" />;
                const state = dayState?.(day);
                const disabled = !!state?.disabled || !inBounds(day, min, max);
                const part = range ? rangePart(day, range) : selected === day ? "single" : null;
                const chosen = part === "single" || part === "start" || part === "end";
                const classes = [
                  "dp-day",
                  outside && "outside",
                  day === today && "today",
                  chosen && "selected",
                  part && part !== "single" && `range-${part}`,
                  state?.className,
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <td key={day} aria-selected={chosen || part === "middle"} className={part === "middle" ? "in-range" : part === "start" || part === "end" ? `in-range range-${part}` : undefined}>
                    <button
                      type="button"
                      className={classes}
                      data-date={day}
                      tabIndex={day === focus ? 0 : -1}
                      aria-label={state?.label ?? formats.day.format(utc(day))}
                      aria-current={day === today ? "date" : undefined}
                      aria-disabled={disabled || undefined}
                      title={state?.title}
                      onFocus={() => day !== focus && setFocus(day)}
                      onClick={() => {
                        if (disabled) return;
                        onSelect(day);
                      }}
                    >
                      {Number(day.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
